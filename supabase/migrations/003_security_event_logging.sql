-- =============================================================================
-- TEN Asset AML Workbench — V1 Phase 1 — Security Event Logging Migration
-- Run this in Supabase SQL Editor (Settings → SQL Editor → New query)
-- =============================================================================
--
-- What this does:
--   Creates public.fn_log_security_event() — a tightly scoped, SECURITY DEFINER
--   stored procedure that is the ONLY authorised mechanism for inserting into
--   public.security_events from application code.
--
-- Security model:
--   • SECURITY DEFINER — runs as postgres (superuser) so it can INSERT into
--     security_events regardless of the calling role or RLS policies.
--   • SET search_path = '' — all references are fully schema-qualified;
--     prevents search_path injection attacks.
--   • Whitelisted event types — any unlisted type raises an exception.
--   • Identity derived from auth.uid() ONLY — the function ignores any
--     caller-supplied user_id or firm_id; these are always derived server-side.
--   • Case isolation — if case_id is supplied, the function verifies it belongs
--     to the calling user's firm before recording the event.
--   • Anonymous restriction — callers with no authenticated session (auth.uid()
--     IS NULL) may ONLY log LOGIN_FAILURE. All other event types require an
--     authenticated JWT.
--   • Normal authenticated users still have no direct INSERT/UPDATE/DELETE
--     privilege on public.security_events (no such RLS policies or GRANTs).
--
-- Supported event types:
--   LOGIN_SUCCESS    — email/password authentication succeeded
--   LOGIN_FAILURE    — authentication failed (also allowed for anon callers)
--   MFA_ENROLLED     — TOTP factor enrolled and verified for first time
--   MFA_VERIFIED     — TOTP MFA challenge passed (regular login)
--   MFA_FAILURE      — TOTP code rejected
--   LOGOUT           — user deliberately signed out
--   CASE_VIEWED      — authenticated user opened a live case workspace
--   PERMISSION_DENIED — application-level authorisation was denied
--   SESSION_EXPIRED  — session token expired
-- =============================================================================

-- ── Security event logger function ───────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.fn_log_security_event(
  p_event_type     TEXT,
  p_case_id        UUID    DEFAULT NULL,
  p_resource_type  TEXT    DEFAULT NULL,
  p_resource_id    TEXT    DEFAULT NULL,
  p_success        BOOLEAN DEFAULT TRUE,
  p_metadata       JSONB   DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_allowed_types  TEXT[] := ARRAY[
    'LOGIN_SUCCESS',
    'LOGIN_FAILURE',
    'MFA_ENROLLED',
    'MFA_VERIFIED',
    'MFA_FAILURE',
    'LOGOUT',
    'CASE_VIEWED',
    'PERMISSION_DENIED',
    'SESSION_EXPIRED'
  ];
  v_user_id  UUID;
  v_firm_id  UUID;
BEGIN
  -- ── 1. Whitelist check ───────────────────────────────────────────────────
  IF p_event_type != ALL(v_allowed_types) THEN
    RAISE EXCEPTION 'fn_log_security_event: unsupported event_type ''%''', p_event_type;
  END IF;

  -- ── 2. Derive identity from JWT — never from caller-supplied params ──────
  -- auth.uid() reads request.jwt.claims (session setting) — works in SECURITY
  -- DEFINER context. Returns NULL for anonymous/unauthenticated callers.
  v_user_id := auth.uid();

  IF v_user_id IS NOT NULL THEN
    -- Authenticated caller: resolve firm_id from the profile table
    SELECT firm_id
      INTO v_firm_id
      FROM public.profiles
      WHERE id = v_user_id;
  END IF;

  -- ── 3. Anonymous restriction ─────────────────────────────────────────────
  -- Unauthenticated callers (failed login) may only log LOGIN_FAILURE.
  -- Any other event type from an unauthenticated context is rejected.
  IF v_user_id IS NULL AND p_event_type <> 'LOGIN_FAILURE' THEN
    RAISE EXCEPTION
      'fn_log_security_event: unauthenticated callers may only log LOGIN_FAILURE, got ''%''',
      p_event_type;
  END IF;

  -- ── 4. Case isolation ─────────────────────────────────────────────────────
  -- If case_id is supplied and the caller's firm is known, validate the case
  -- belongs to that firm. Prevents cross-tenant event fabrication.
  IF p_case_id IS NOT NULL AND v_firm_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.cases
       WHERE id = p_case_id AND firm_id = v_firm_id
    ) THEN
      RAISE EXCEPTION
        'fn_log_security_event: case_id % does not belong to the caller''s firm', p_case_id;
    END IF;
  END IF;

  -- ── 5. Insert the security event ─────────────────────────────────────────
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
    v_firm_id,
    v_user_id,
    p_case_id,
    p_event_type,
    p_resource_type,
    p_resource_id,
    p_success,
    p_metadata
  );
END;
$$;

-- ── Grant execute ─────────────────────────────────────────────────────────────
-- 'authenticated': for LOGIN_SUCCESS, MFA_*, LOGOUT, CASE_VIEWED, PERMISSION_DENIED
-- 'anon': for LOGIN_FAILURE only (enforced inside the function above)
GRANT EXECUTE ON FUNCTION public.fn_log_security_event(TEXT, UUID, TEXT, TEXT, BOOLEAN, JSONB)
  TO authenticated, anon;

-- ── Confirm no direct INSERT/UPDATE/DELETE on security_events ─────────────────
-- The existing RLS on security_events has only a SELECT policy for ADMIN users.
-- No INSERT/UPDATE/DELETE policies exist for authenticated or anon users.
-- This remains true after this migration — the SECURITY DEFINER function is the
-- only authorised insertion path.

-- =============================================================================
-- VERIFICATION QUERIES
-- Run these after applying the migration to confirm correct setup.
-- =============================================================================

-- 1. Confirm function exists with correct signature
-- SELECT proname, prosecdef, proconfig
--   FROM pg_proc
--   WHERE proname = 'fn_log_security_event' AND pronamespace = 'public'::regnamespace;

-- 2. Test LOGIN_FAILURE from anon context (no user session required):
-- SELECT public.fn_log_security_event('LOGIN_FAILURE', NULL, NULL, NULL, FALSE,
--   '{"email_hint": "tes***", "reason": "invalid_credentials"}'::jsonb);
-- SELECT * FROM public.security_events ORDER BY created_at DESC LIMIT 3;

-- 3. Confirm security_events RLS has no INSERT/UPDATE/DELETE policies:
-- SELECT policyname, cmd FROM pg_policies WHERE tablename = 'security_events';
