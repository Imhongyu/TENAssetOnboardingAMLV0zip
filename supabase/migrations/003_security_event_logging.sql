-- =============================================================================
-- TEN Asset AML Workbench — V1 Phase 1 — Security Event Logging Migration
-- Run this in Supabase SQL Editor (Settings → SQL Editor → New query)
--
-- ⚠  DO NOT apply automatically. Review fully before execution.
-- =============================================================================
--
-- TRUST BOUNDARY
-- ──────────────
-- security_events is an institutional audit record. The ONLY authorised insert
-- path is:
--
--   1. Trusted server code (Next.js Server Actions / API Routes) resolves the
--      real user session via supabase.auth.getUser() — never from browser form
--      data.
--   2. That trusted server code calls public.fn_log_security_event() using a
--      dedicated service-role client (lib/supabase/admin.ts).
--   3. The function validates the resolved user_id + firm_id against the active
--      profiles table before inserting.
--
-- Normal browser code (anon or authenticated JWT) has NO path to insert into
-- security_events — not via RLS policies, not via direct table access, and not
-- via this function (EXECUTE is revoked from anon + authenticated; only
-- service_role is explicitly granted EXECUTE).
--
-- SECURITY MODEL
-- ──────────────
--   • SECURITY DEFINER — runs as postgres; can INSERT into security_events
--     regardless of calling role's own privileges or RLS policies.
--   • SET search_path = '' — all object references are fully schema-qualified;
--     prevents search_path injection attacks.
--   • Whitelisted event types — NULL or unknown type raises an exception.
--   • Explicit parameters for user_id / firm_id — resolved by trusted server
--     code from the verified session; the function independently validates
--     them against the active profiles table.
--   • Profile validation — rejects any insert where the profile is missing,
--     inactive, or whose firm_id does not match p_firm_id.
--   • Event-specific constraints — success, resource_type, and case_id
--     requirements are enforced per event type; callers cannot freely override
--     security semantics.
--   • EXECUTE granted to service_role only — anon and authenticated cannot
--     execute this function.
--
-- SUPPORTED EVENT TYPES
-- ─────────────────────
--   PRIMARY_AUTH_SUCCESS — password stage of login succeeded (AAL1 only)
--   LOGIN_SUCCESS        — full mandatory auth flow complete; AAL2 reached
--   MFA_ENROLLED         — TOTP factor enrolled and verified for first time
--   MFA_VERIFIED         — TOTP challenge passed; AAL2 confirmed (login flow)
--   MFA_FAILURE          — TOTP code rejected
--   LOGOUT               — user deliberately signed out
--   CASE_VIEWED          — authenticated AAL2 user opened a case workspace
--   PERMISSION_DENIED    — whitelisted; no active call sites in V1 Phase 1
--   SESSION_EXPIRED      — whitelisted; no active call sites in V1 Phase 1
--
-- NOTE: LOGIN_FAILURE is intentionally absent. Unauthenticated failed-login
-- evidence is captured by Supabase native Auth logs. No anon-callable RPC is
-- exposed for this purpose in V1 Phase 1.
-- =============================================================================

-- ── 1. Table privilege hardening ─────────────────────────────────────────────
-- No role — including service_role — may directly INSERT, UPDATE, DELETE, or
-- TRUNCATE security_events. All writes must go through the SECURITY DEFINER
-- function below, which is owned by postgres and runs as postgres regardless
-- of the caller's role. service_role retains EXECUTE on the function; it does
-- NOT need or receive direct table write privileges.
-- RLS remains enabled; the existing SELECT policy for ADMIN users is unchanged.

REVOKE INSERT, UPDATE, DELETE, TRUNCATE
  ON TABLE public.security_events
  FROM PUBLIC, anon, authenticated, service_role;

-- ── 2. Security event logger function ────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.fn_log_security_event(
  p_user_id        UUID,
  p_firm_id        UUID,
  p_event_type     TEXT,
  p_case_id        UUID    DEFAULT NULL,
  p_metadata       JSONB   DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_allowed_types  TEXT[] := ARRAY[
    'PRIMARY_AUTH_SUCCESS',
    'LOGIN_SUCCESS',
    'MFA_ENROLLED',
    'MFA_VERIFIED',
    'MFA_FAILURE',
    'LOGOUT',
    'CASE_VIEWED',
    'PERMISSION_DENIED',
    'SESSION_EXPIRED'
  ];
  v_profile_active BOOLEAN;
  v_profile_firm   UUID;
  v_resource_type  TEXT;
  v_success        BOOLEAN;
BEGIN
  -- ── 2a. Event type whitelist (NULL-safe) ──────────────────────────────────
  IF p_event_type IS NULL OR NOT (p_event_type = ANY(v_allowed_types)) THEN
    RAISE EXCEPTION
      'fn_log_security_event: unsupported event_type ''%''', p_event_type;
  END IF;

  -- ── 2b. Caller identity validation ────────────────────────────────────────
  -- p_user_id and p_firm_id are resolved by trusted server code from the
  -- verified Supabase session. Both are required — anonymous events are not
  -- supported by this function.
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION
      'fn_log_security_event: p_user_id is required; anonymous events are not supported';
  END IF;

  IF p_firm_id IS NULL THEN
    RAISE EXCEPTION
      'fn_log_security_event: p_firm_id is required; events without a firm are not supported';
  END IF;

  -- ── 2c. Active profile check ──────────────────────────────────────────────
  -- The profile must exist, be active, and its recorded firm_id must match the
  -- p_firm_id supplied by the trusted server. This prevents stale or
  -- deactivated accounts from generating audit records, and prevents the
  -- trusted server from accidentally supplying a mismatched firm.
  SELECT is_active, firm_id
    INTO v_profile_active, v_profile_firm
    FROM public.profiles
    WHERE id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION
      'fn_log_security_event: no profile found for user_id %', p_user_id;
  END IF;

  IF v_profile_active IS NOT TRUE THEN
    RAISE EXCEPTION
      'fn_log_security_event: profile for user_id % is inactive', p_user_id;
  END IF;

  IF v_profile_firm IS DISTINCT FROM p_firm_id THEN
    RAISE EXCEPTION
      'fn_log_security_event: firm_id mismatch for user_id %', p_user_id;
  END IF;

  -- ── 2d. Event-specific constraints ───────────────────────────────────────
  -- success and resource_type are determined entirely by event semantics.
  -- Callers (including the trusted server) cannot supply or override them.
  -- case_id requirements and cross-firm checks are enforced here.
  CASE p_event_type

    WHEN 'CASE_VIEWED' THEN
      -- case_id is mandatory; the case must belong to the caller's firm.
      IF p_case_id IS NULL THEN
        RAISE EXCEPTION
          'fn_log_security_event: CASE_VIEWED requires p_case_id';
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM public.cases
         WHERE id = p_case_id
           AND firm_id = p_firm_id
      ) THEN
        RAISE EXCEPTION
          'fn_log_security_event: case_id % does not belong to firm %',
          p_case_id, p_firm_id;
      END IF;
      v_resource_type := 'CASE';
      v_success       := TRUE;

    WHEN 'MFA_VERIFIED' THEN
      -- Purely an auth event; must not be associated with a case.
      IF p_case_id IS NOT NULL THEN
        RAISE EXCEPTION
          'fn_log_security_event: MFA_VERIFIED must not include a case_id';
      END IF;
      v_resource_type := 'AUTH';
      v_success       := TRUE;

    WHEN 'MFA_FAILURE' THEN
      -- Always a failure; callers cannot claim success on a rejected code.
      v_resource_type := 'AUTH';
      v_success       := FALSE;

    WHEN 'MFA_ENROLLED' THEN
      v_resource_type := 'AUTH';
      v_success       := TRUE;

    WHEN 'PRIMARY_AUTH_SUCCESS' THEN
      -- Password stage only (AAL1). Full login (AAL2) is LOGIN_SUCCESS.
      IF p_case_id IS NOT NULL THEN
        RAISE EXCEPTION
          'fn_log_security_event: PRIMARY_AUTH_SUCCESS must not include a case_id';
      END IF;
      v_resource_type := 'AUTH';
      v_success       := TRUE;

    WHEN 'LOGIN_SUCCESS' THEN
      -- Full AAL2 login complete. AAL verification is enforced in the trusted
      -- server action before this function is called; the function does not
      -- have access to the session token to re-verify independently.
      IF p_case_id IS NOT NULL THEN
        RAISE EXCEPTION
          'fn_log_security_event: LOGIN_SUCCESS must not include a case_id';
      END IF;
      v_resource_type := 'AUTH';
      v_success       := TRUE;

    WHEN 'LOGOUT' THEN
      IF p_case_id IS NOT NULL THEN
        RAISE EXCEPTION
          'fn_log_security_event: LOGOUT must not include a case_id';
      END IF;
      v_resource_type := 'AUTH';
      v_success       := TRUE;

    WHEN 'PERMISSION_DENIED' THEN
      -- Whitelisted but no V1 Phase 1 call sites are wired yet.
      v_resource_type := 'AUTH';
      v_success       := FALSE;

    WHEN 'SESSION_EXPIRED' THEN
      -- Whitelisted but no V1 Phase 1 call sites are wired yet.
      v_resource_type := 'AUTH';
      v_success       := FALSE;

    ELSE
      -- Unreachable after the whitelist check above; kept as a safety net.
      RAISE EXCEPTION
        'fn_log_security_event: unhandled event_type ''%''', p_event_type;

  END CASE;

  -- ── 2e. Metadata note ─────────────────────────────────────────────────────
  -- p_metadata is accepted as an opaque JSONB blob supplied by trusted server
  -- code. lib/security/logger.ts is responsible for ensuring that no passwords,
  -- TOTP codes, TOTP secrets, QR payloads, JWTs, refresh tokens, Supabase
  -- keys, cookies, or authentication headers are included. This function does
  -- not parse or validate metadata contents.

  -- ── 2f. Insert the security event ────────────────────────────────────────
  INSERT INTO public.security_events (
    firm_id,
    user_id,
    case_id,
    event_type,
    resource_type,
    resource_id,
    success,
    metadata
  ) VALUES (
    p_firm_id,
    p_user_id,
    p_case_id,
    p_event_type,
    v_resource_type,
    CASE WHEN p_case_id IS NOT NULL THEN p_case_id::TEXT ELSE NULL END,
    v_success,
    p_metadata
  );
END;
$$;

-- ── 3. Revoke EXECUTE from all roles, then grant only to service_role ────────
-- anon and authenticated PostgREST roles cannot execute this function at all.
-- service_role is the trusted backend role (used by the admin client in
-- lib/supabase/admin.ts). The EXECUTE privilege is made explicit here rather
-- than relying on superuser bypass, so the grant is visible and auditable.

REVOKE EXECUTE
  ON FUNCTION public.fn_log_security_event(UUID, UUID, TEXT, UUID, JSONB)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE
  ON FUNCTION public.fn_log_security_event(UUID, UUID, TEXT, UUID, JSONB)
  TO service_role;

-- =============================================================================
-- VERIFICATION QUERIES
-- Run these after applying the migration to confirm correct setup.
-- =============================================================================

-- 1. Confirm function exists, is SECURITY DEFINER, and has correct search_path:
-- SELECT proname, prosecdef, proconfig
--   FROM pg_proc
--   WHERE proname = 'fn_log_security_event'
--     AND pronamespace = 'public'::regnamespace;
-- Expected: prosecdef = true, proconfig = '{search_path=}'

-- 2. Confirm EXECUTE privilege — service_role granted, PUBLIC/anon/authenticated denied.
-- The function owner (postgres) may also appear in this view; that is expected.
-- Confirm NO row exists for grantee IN ('PUBLIC', 'anon', 'authenticated').
-- SELECT grantee, privilege_type
--   FROM information_schema.routine_privileges
--   WHERE routine_name = 'fn_log_security_event'
--     AND routine_schema = 'public'
--   ORDER BY grantee;
-- Expected: a row for 'service_role' (EXECUTE). Possibly a row for the function
--           owner 'postgres'. No rows for 'PUBLIC', 'anon', or 'authenticated'.

-- 3. Confirm direct table write privileges revoked for ALL roles including service_role:
-- SELECT grantee, privilege_type
--   FROM information_schema.role_table_grants
--   WHERE table_name = 'security_events'
--     AND table_schema = 'public'
--     AND privilege_type IN ('INSERT','UPDATE','DELETE','TRUNCATE');
-- Expected: zero rows — no grantee (including service_role) has direct write
--           access. All writes go through fn_log_security_event (SECURITY DEFINER).

-- 4. Confirm RLS remains enabled:
-- SELECT relname, relrowsecurity
--   FROM pg_class
--   WHERE relname = 'security_events'
--     AND relnamespace = 'public'::regnamespace;
-- Expected: relrowsecurity = true

-- 5. Spot-check events after a test login:
-- SELECT event_type, user_id, firm_id, case_id, resource_type, success, created_at
--   FROM public.security_events
--   ORDER BY created_at DESC
--   LIMIT 10;
