-- ============================================================
-- Migration 022 — Phase 3E-1
-- Exceptions, Case Holds, and Multi-Role Foundation
-- ============================================================
--
-- DRAFT / UNACCEPTED
-- NOT APPLIED
-- Supabase not changed
--
-- BASELINE: POST-PHASE-3D3-PASS (commit f1c1d211)
-- Migrations 001–021: APPLIED / ACCEPTED / IMMUTABLE
-- Next migration slot: 022
-- DO NOT APPLY without manual review.
--
-- TABLES CREATED (4)
-- ──────────────────
-- 1. public.profile_additional_roles  — historical additional-role grants per profile
-- 2. public.case_exceptions           — human-controlled exception records (current state)
-- 3. public.case_exception_events     — immutable chronological exception history
-- 4. public.case_holds                — one historical row per case-hold episode
--
-- INTERNAL HELPER (1)
-- ───────────────────
-- fn_profile_has_effective_role(profile_id, firm_id, role) → BOOLEAN
--   SECURITY DEFINER, STABLE; REVOKE from PUBLIC, anon, authenticated, service_role
--
-- WRITE RPCs (8, SECURITY DEFINER, REVOKE from PUBLIC/anon/service_role)
-- ───────────────────────────────────────────────────────────────────────
-- fn_grant_profile_additional_role(UUID, user_role)     — ADMIN only
-- fn_revoke_profile_additional_role(UUID, user_role)    — ADMIN only
-- fn_raise_case_exception(UUID, TEXT, TEXT, TEXT, TEXT, TEXT) — ADMIN, CO
-- fn_add_case_exception_note(UUID, TEXT, TEXT)          — ADMIN, CO, RM
-- fn_resolve_case_exception(UUID, TEXT)                 — ADMIN, CO
-- fn_reopen_case_exception(UUID, TEXT)                  — ADMIN, CO
-- fn_place_case_on_hold(UUID, TEXT, UUID)               — ADMIN, CO
-- fn_release_case_hold(UUID, TEXT)                      — ADMIN, CO
--
-- REPLACEMENT DEFINITION (1)
-- ──────────────────────────
-- fn_record_aml_ro_final_decision(UUID, TEXT, BOOL, BOOL, BOOL, TEXT)
--   Role check amended to use fn_profile_has_effective_role.
--   All other behaviour, validation, locks, audits, and security properties
--   preserved exactly from Migration 021.
--
-- VALIDATION / IMMUTABILITY TRIGGER FUNCTIONS (7, trigger-only)
-- ──────────────────────────────────────────────────────────────
-- fn_trg_validate_profile_additional_role
-- fn_trg_prevent_role_duplication_on_primary_change
-- fn_trg_validate_case_exception
-- fn_trg_validate_case_exception_event   (also enforces append-only immutability)
-- fn_trg_validate_case_hold
-- fn_trg_enforce_hold_on_case_status     (fires on public.cases)
-- fn_trg_block_aml_approval_while_held   (fires on public.aml_ro_final_decisions)
--
-- SECURITY MODEL
-- ──────────────
-- All 4 tables: AAL2 RESTRICTIVE + same-firm PERMISSIVE SELECT only
-- All 4 tables: REVOKE INSERT/UPDATE/DELETE/TRUNCATE from authenticated; REVOKE ALL from anon, service_role
-- public.profiles: REVOKE UPDATE from PUBLIC, anon, authenticated, service_role
--   (Migration 001 own-profile UPDATE policy remains but is inert; future edits via narrow RPC)
-- Write RPCs: REVOKE from PUBLIC, anon, service_role; GRANT EXECUTE to authenticated
-- Helper + trigger functions: REVOKE from PUBLIC, anon, authenticated, service_role
-- AAL2: JWT pattern (auth.jwt() -> 'aal')::text — no direct session-table queries
-- Audit: direct INSERT INTO public.audit_events; sensitive text excluded from all payloads
--
-- GOVERNANCE HOLDS (unchanged from Phase 3D-3)
-- ─────────────────────────────────────────────
-- Q13 HIGH-trigger direction         — awaiting TAML Compliance
-- TRUST Section C/D applicability    — awaiting TAML Compliance
-- March 2023 Annex D version         — awaiting TAML Compliance
-- 19+9 CDD requirement labels        — regulatory review pending
-- Production security gate           — external penetration test required
--
-- EXPLICITLY DEFERRED (see spec §14)
-- ────────────────────────────────────
-- Application APIs, UI screens, AML UI integration, case queues, role-switching UI,
-- user impersonation, assignments/severity/priority/SLAs, notifications, client messages,
-- automatic exception creation/resolution, automatic holds/releases, automatic approvals,
-- AI decisions, screening integrations, production data, Migration 023.
-- ============================================================

BEGIN;

-- ============================================================
-- SECTION 1 — public.profile_additional_roles
-- ============================================================
--
-- Purpose: historical additional-role grants for an existing profile.
-- An active grant has revoked_at IS NULL.
-- Regranting a previously revoked role inserts a new row.
-- The additional role cannot equal the profile's current primary role
-- (enforced by fn_trg_validate_profile_additional_role and
--  fn_trg_prevent_role_duplication_on_primary_change).
-- One active grant per (profile_id, role) enforced by partial unique index.

CREATE TABLE public.profile_additional_roles (
  id           UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id      UUID         NOT NULL REFERENCES public.firms(id)    ON DELETE RESTRICT,
  profile_id   UUID         NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  role         public.user_role NOT NULL,
  granted_by   UUID         NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  granted_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
  revoked_by   UUID         NULL     REFERENCES public.profiles(id) ON DELETE RESTRICT,
  revoked_at   TIMESTAMPTZ  NULL,
  created_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),

  -- Revoke fields must be both null (active) or both populated (revoked).
  CONSTRAINT chk_par_revoke_consistency
    CHECK ((revoked_by IS NULL) = (revoked_at IS NULL))
);

-- One active grant per profile and role.
CREATE UNIQUE INDEX uix_profile_additional_roles_active
  ON public.profile_additional_roles (profile_id, role)
  WHERE revoked_at IS NULL;

CREATE INDEX idx_profile_additional_roles_firm
  ON public.profile_additional_roles (firm_id);

CREATE INDEX idx_profile_additional_roles_profile
  ON public.profile_additional_roles (profile_id);

ALTER TABLE public.profile_additional_roles ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.profile_additional_roles FROM PUBLIC, anon, service_role;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.profile_additional_roles FROM authenticated;
GRANT SELECT ON public.profile_additional_roles TO authenticated;

CREATE POLICY profile_additional_roles_aal2
  ON public.profile_additional_roles
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT (auth.jwt() -> 'aal')::text) = '"aal2"');

CREATE POLICY profile_additional_roles_select
  ON public.profile_additional_roles
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
       WHERE p.id = auth.uid() AND p.is_active = true
    )
  );


-- ── Trigger function: validate profile_additional_roles invariants ─────────────

CREATE OR REPLACE FUNCTION public.fn_trg_validate_profile_additional_role()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_target_role   public.user_role;
  v_target_firm   UUID;
  v_grantor_firm  UUID;
  v_revoker_firm  UUID;
BEGIN
  -- ── INSERT: validate grant ─────────────────────────────────────────────────
  IF TG_OP = 'INSERT' THEN
    -- Acquire effective-role advisory lock FIRST — the primary-role value must be
    -- read after the lock so it cannot be stale relative to a concurrent grant,
    -- revoke, or primary-role change, even for a database-owner direct INSERT.
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(
        'PROFILE_EFFECTIVE_ROLE:' || NEW.firm_id::text || ':' || NEW.profile_id::text, 0
      )
    );

    -- Read target profile after advisory synchronization.
    SELECT p.role, p.firm_id INTO v_target_role, v_target_firm
      FROM public.profiles p
     WHERE p.id = NEW.profile_id AND p.is_active = true;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'profile_additional_roles: target profile % is not found or not active', NEW.profile_id;
    END IF;
    IF v_target_firm <> NEW.firm_id THEN
      RAISE EXCEPTION 'profile_additional_roles: target profile % does not belong to firm %', NEW.profile_id, NEW.firm_id;
    END IF;

    -- Additional role cannot equal the profile's current primary role.
    IF v_target_role = NEW.role THEN
      RAISE EXCEPTION 'profile_additional_roles: additional role % cannot equal the profile''s current primary role', NEW.role;
    END IF;

    -- Validate grantor profile is active and belongs to the same firm.
    SELECT p.firm_id INTO v_grantor_firm
      FROM public.profiles p
     WHERE p.id = NEW.granted_by AND p.is_active = true;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'profile_additional_roles: granting profile % is not found or not active', NEW.granted_by;
    END IF;
    IF v_grantor_firm <> NEW.firm_id THEN
      RAISE EXCEPTION 'profile_additional_roles: granting profile % does not belong to firm %', NEW.granted_by, NEW.firm_id;
    END IF;

    -- On insert, revoke fields must be null.
    IF NEW.revoked_by IS NOT NULL OR NEW.revoked_at IS NOT NULL THEN
      RAISE EXCEPTION 'profile_additional_roles: new grants must not have revocation fields set';
    END IF;

    RETURN NEW;
  END IF;

  -- ── UPDATE: only permit setting the revocation fields ────────────────────
  IF TG_OP = 'UPDATE' THEN
    -- Acquire effective-role advisory lock (revocation changes effective-role composition).
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(
        'PROFILE_EFFECTIVE_ROLE:' || OLD.firm_id::text || ':' || OLD.profile_id::text, 0
      )
    );

    -- Once revoked, the row is fully immutable — no further UPDATE is permitted.
    IF OLD.revoked_at IS NOT NULL THEN
      RAISE EXCEPTION 'profile_additional_roles: a revoked grant is immutable and cannot be updated';
    END IF;

    -- Immutability: core fields cannot change.
    IF NEW.firm_id     IS DISTINCT FROM OLD.firm_id
    OR NEW.profile_id  IS DISTINCT FROM OLD.profile_id
    OR NEW.role        IS DISTINCT FROM OLD.role
    OR NEW.granted_by  IS DISTINCT FROM OLD.granted_by
    OR NEW.granted_at  IS DISTINCT FROM OLD.granted_at THEN
      RAISE EXCEPTION 'profile_additional_roles: core grant fields are immutable';
    END IF;

    -- Cannot unrevoke (set revoked_at back to NULL once set).
    IF OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS NULL THEN
      RAISE EXCEPTION 'profile_additional_roles: a revoked grant cannot be reactivated; insert a new row instead';
    END IF;

    -- Validate revoker if revocation is being recorded.
    IF NEW.revoked_by IS NOT NULL THEN
      SELECT p.firm_id INTO v_revoker_firm
        FROM public.profiles p
       WHERE p.id = NEW.revoked_by AND p.is_active = true;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'profile_additional_roles: revoking profile % is not found or not active', NEW.revoked_by;
      END IF;
      IF v_revoker_firm <> NEW.firm_id THEN
        RAISE EXCEPTION 'profile_additional_roles: revoking profile % does not belong to firm %', NEW.revoked_by, NEW.firm_id;
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'profile_additional_roles: DELETE is not permitted';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_trg_validate_profile_additional_role()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_validate_profile_additional_role
  BEFORE INSERT OR UPDATE OR DELETE ON public.profile_additional_roles
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_validate_profile_additional_role();


-- ── Trigger function: prevent primary role duplicating an active additional role ──
-- Fires BEFORE UPDATE on public.profiles when role changes.

CREATE OR REPLACE FUNCTION public.fn_trg_prevent_role_duplication_on_primary_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
BEGIN
  -- Only relevant when the primary role actually changes.
  IF NEW.role IS NOT DISTINCT FROM OLD.role THEN
    RETURN NEW;
  END IF;

  -- Acquire effective-role advisory lock before querying active additional roles.
  -- Synchronise with concurrent grant/revoke operations on this profile.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'PROFILE_EFFECTIVE_ROLE:' || NEW.firm_id::text || ':' || NEW.id::text, 0
    )
  );

  -- Reject if the new primary role is already an active additional role for this profile.
  IF EXISTS (
    SELECT 1 FROM public.profile_additional_roles par
     WHERE par.profile_id = NEW.id
       AND par.role = NEW.role
       AND par.revoked_at IS NULL
  ) THEN
    RAISE EXCEPTION
      'profiles: cannot change primary role to % — an active additional-role grant already exists for this profile; revoke it first',
      NEW.role;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_trg_prevent_role_duplication_on_primary_change()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_prevent_role_duplication_on_primary_change
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_prevent_role_duplication_on_primary_change();


-- ============================================================
-- SECTION 2 — public.case_exceptions
-- ============================================================
--
-- Purpose: the current human-controlled exception record.
-- subject and details are SENSITIVE: never include in audit payloads.
-- Phase 3B output (KycCompletenessResponse) is a suggestion only.
-- Phase 3B must never automatically create, resolve, reopen, or update exceptions.
-- Resolving and reopening preserve the same exception UUID.

CREATE TABLE public.case_exceptions (
  id                    UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id               UUID         NOT NULL REFERENCES public.firms(id)    ON DELETE RESTRICT,
  case_id               UUID         NOT NULL REFERENCES public.cases(id)    ON DELETE RESTRICT,

  category              TEXT         NOT NULL
    CHECK (category IN (
      'MISSING_DOCUMENT', 'MISSING_EVIDENCE',
      'INFORMATION_REQUEST', 'COMPLIANCE_CONCERN', 'OTHER'
    )),

  source_type           TEXT         NOT NULL
    CHECK (source_type IN ('MANUAL', 'KYC_REQUIREMENT', 'KYC_CONSISTENCY')),

  -- MANUAL: must be NULL. KYC_REQUIREMENT / KYC_CONSISTENCY: nonblank stable Phase 3B code.
  source_reference_code TEXT         NULL,

  -- SENSITIVE: never copy to audit_events or generic logs.
  subject               TEXT         NOT NULL,
  -- SENSITIVE: never copy to audit_events or generic logs.
  details               TEXT         NULL,

  status                TEXT         NOT NULL DEFAULT 'OPEN'
    CHECK (status IN ('OPEN', 'RESOLVED')),

  raised_by             UUID         NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  raised_as_role        TEXT         NOT NULL
    CHECK (raised_as_role IN ('ADMIN', 'COMPLIANCE_OFFICER')),
  raised_at             TIMESTAMPTZ  NOT NULL DEFAULT now(),

  -- All three resolution fields must be all NULL (OPEN) or all populated (RESOLVED).
  resolved_by           UUID         NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  resolved_as_role      TEXT         NULL
    CHECK (resolved_as_role IS NULL OR resolved_as_role IN ('ADMIN', 'COMPLIANCE_OFFICER')),
  resolved_at           TIMESTAMPTZ  NULL,

  created_at            TIMESTAMPTZ  NOT NULL DEFAULT now(),

  -- MANUAL: source_reference_code must be NULL.
  -- KYC_REQUIREMENT / KYC_CONSISTENCY: source_reference_code must be nonblank.
  CONSTRAINT chk_exception_source_ref CHECK (
    CASE source_type
      WHEN 'MANUAL'           THEN source_reference_code IS NULL
      WHEN 'KYC_REQUIREMENT'  THEN source_reference_code IS NOT NULL AND btrim(source_reference_code) <> ''
      WHEN 'KYC_CONSISTENCY'  THEN source_reference_code IS NOT NULL AND btrim(source_reference_code) <> ''
      ELSE false
    END
  ),

  -- Subject must be nonblank.
  CONSTRAINT chk_exception_subject_nonblank CHECK (btrim(subject) <> ''),

  -- Resolution fields: all null while OPEN, all populated while RESOLVED.
  CONSTRAINT chk_exception_resolution_consistency CHECK (
    (status = 'OPEN'
       AND resolved_by IS NULL
       AND resolved_as_role IS NULL
       AND resolved_at IS NULL)
    OR
    (status = 'RESOLVED'
       AND resolved_by IS NOT NULL
       AND resolved_as_role IS NOT NULL
       AND resolved_at IS NOT NULL)
  )
);

-- One active non-manual exception per (firm, case, source_type, source_reference_code).
CREATE UNIQUE INDEX uix_case_exceptions_active_source
  ON public.case_exceptions (firm_id, case_id, source_type, source_reference_code)
  WHERE status = 'OPEN' AND source_type <> 'MANUAL';

CREATE INDEX idx_case_exceptions_firm
  ON public.case_exceptions (firm_id);

CREATE INDEX idx_case_exceptions_case
  ON public.case_exceptions (case_id);

CREATE INDEX idx_case_exceptions_status
  ON public.case_exceptions (firm_id, status);

CREATE INDEX idx_case_exceptions_active_source_lookup
  ON public.case_exceptions (firm_id, case_id, source_type)
  WHERE status = 'OPEN';

ALTER TABLE public.case_exceptions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.case_exceptions FROM PUBLIC, anon, service_role;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.case_exceptions FROM authenticated;
GRANT SELECT ON public.case_exceptions TO authenticated;

CREATE POLICY case_exceptions_aal2
  ON public.case_exceptions
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT (auth.jwt() -> 'aal')::text) = '"aal2"');

CREATE POLICY case_exceptions_select
  ON public.case_exceptions
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
       WHERE p.id = auth.uid() AND p.is_active = true
    )
  );


-- ── Trigger function: validate case_exception invariants ──────────────────────

CREATE OR REPLACE FUNCTION public.fn_trg_validate_case_exception()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_case_firm   UUID;
  v_raiser_firm UUID;
  v_resolver_firm UUID;
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- Validate case belongs to stated firm.
    SELECT c.firm_id INTO v_case_firm
      FROM public.cases c WHERE c.id = NEW.case_id;
    IF NOT FOUND OR v_case_firm <> NEW.firm_id THEN
      RAISE EXCEPTION 'case_exceptions: case_id % does not belong to firm_id %', NEW.case_id, NEW.firm_id;
    END IF;

    -- Validate raised_by profile is active and belongs to the firm.
    SELECT p.firm_id INTO v_raiser_firm
      FROM public.profiles p WHERE p.id = NEW.raised_by AND p.is_active = true;
    IF NOT FOUND OR v_raiser_firm <> NEW.firm_id THEN
      RAISE EXCEPTION 'case_exceptions: raised_by profile % is not active or does not belong to firm %', NEW.raised_by, NEW.firm_id;
    END IF;

    -- On insert, status must be OPEN and resolution fields must be null.
    IF NEW.status <> 'OPEN' THEN
      RAISE EXCEPTION 'case_exceptions: new exceptions must have status OPEN';
    END IF;
    IF NEW.resolved_by IS NOT NULL OR NEW.resolved_at IS NOT NULL OR NEW.resolved_as_role IS NOT NULL THEN
      RAISE EXCEPTION 'case_exceptions: new exceptions must have no resolution fields set';
    END IF;

    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    -- Immutable core fields.
    IF NEW.firm_id    IS DISTINCT FROM OLD.firm_id
    OR NEW.case_id    IS DISTINCT FROM OLD.case_id
    OR NEW.category   IS DISTINCT FROM OLD.category
    OR NEW.source_type IS DISTINCT FROM OLD.source_type
    OR NEW.source_reference_code IS DISTINCT FROM OLD.source_reference_code
    OR NEW.subject    IS DISTINCT FROM OLD.subject
    OR NEW.details    IS DISTINCT FROM OLD.details
    OR NEW.raised_by  IS DISTINCT FROM OLD.raised_by
    OR NEW.raised_as_role IS DISTINCT FROM OLD.raised_as_role
    OR NEW.raised_at  IS DISTINCT FROM OLD.raised_at
    OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'case_exceptions: immutable fields (firm, case, category, source, subject, details, raiser, timestamps) cannot be changed';
    END IF;

    -- Validate resolved_by profile if resolution is being set.
    IF NEW.resolved_by IS NOT NULL AND NEW.resolved_by IS DISTINCT FROM OLD.resolved_by THEN
      SELECT p.firm_id INTO v_resolver_firm
        FROM public.profiles p WHERE p.id = NEW.resolved_by AND p.is_active = true;
      IF NOT FOUND OR v_resolver_firm <> NEW.firm_id THEN
        RAISE EXCEPTION 'case_exceptions: resolved_by profile % is not active or does not belong to firm %', NEW.resolved_by, NEW.firm_id;
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'case_exceptions: DELETE is not permitted';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_trg_validate_case_exception()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_validate_case_exception
  BEFORE INSERT OR UPDATE OR DELETE ON public.case_exceptions
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_validate_case_exception();


-- ============================================================
-- SECTION 3 — public.case_exception_events
-- ============================================================
--
-- Purpose: immutable chronological exception history.
-- Records are append-only; UPDATE and DELETE are rejected.
-- seq_no is the deterministic tie-breaker and canonical append order.
-- event_text is SENSITIVE: never include in audit payloads.
-- RAISED may have null event_text (subject/details on the exception record).
-- All other event types require nonblank event_text.

CREATE TABLE public.case_exception_events (
  id             UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  seq_no         BIGSERIAL    NOT NULL,
  firm_id        UUID         NOT NULL REFERENCES public.firms(id)            ON DELETE RESTRICT,
  exception_id   UUID         NOT NULL REFERENCES public.case_exceptions(id)  ON DELETE RESTRICT,

  event_type     TEXT         NOT NULL
    CHECK (event_type IN (
      'RAISED', 'NOTE_ADDED', 'FOLLOW_UP_RECORDED', 'RESOLVED', 'REOPENED'
    )),

  -- SENSITIVE: never copy to audit_events or generic logs.
  -- NULL only permitted for RAISED; all other event types require nonblank text.
  event_text     TEXT         NULL,

  actor          UUID         NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  acted_as_role  TEXT         NOT NULL
    CHECK (acted_as_role IN ('ADMIN', 'COMPLIANCE_OFFICER', 'RELATIONSHIP_MANAGER')),

  event_at       TIMESTAMPTZ  NOT NULL DEFAULT clock_timestamp(),
  created_at     TIMESTAMPTZ  NOT NULL DEFAULT now(),

  -- RAISED: event_text may be null. All other types: event_text must be nonblank.
  CONSTRAINT chk_exception_event_text CHECK (
    event_type = 'RAISED'
    OR (event_text IS NOT NULL AND btrim(event_text) <> '')
  )
);

CREATE INDEX idx_case_exception_events_exception_seq
  ON public.case_exception_events (exception_id, seq_no);

CREATE INDEX idx_case_exception_events_firm
  ON public.case_exception_events (firm_id);

ALTER TABLE public.case_exception_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.case_exception_events FROM PUBLIC, anon, service_role;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.case_exception_events FROM authenticated;
GRANT SELECT ON public.case_exception_events TO authenticated;

CREATE POLICY case_exception_events_aal2
  ON public.case_exception_events
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT (auth.jwt() -> 'aal')::text) = '"aal2"');

CREATE POLICY case_exception_events_select
  ON public.case_exception_events
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
       WHERE p.id = auth.uid() AND p.is_active = true
    )
  );


-- ── Trigger function: validate and enforce immutability of exception events ────

CREATE OR REPLACE FUNCTION public.fn_trg_validate_case_exception_event()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_exception_firm UUID;
  v_actor_firm     UUID;
BEGIN
  -- Append-only: reject UPDATE and DELETE.
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    RAISE EXCEPTION 'case_exception_events: records are append-only and cannot be %', TG_OP;
  END IF;

  -- INSERT: validate exception belongs to stated firm.
  SELECT ce.firm_id INTO v_exception_firm
    FROM public.case_exceptions ce WHERE ce.id = NEW.exception_id;
  IF NOT FOUND OR v_exception_firm <> NEW.firm_id THEN
    RAISE EXCEPTION 'case_exception_events: exception_id % does not belong to firm_id %', NEW.exception_id, NEW.firm_id;
  END IF;

  -- Validate actor profile is active and belongs to the firm.
  SELECT p.firm_id INTO v_actor_firm
    FROM public.profiles p WHERE p.id = NEW.actor AND p.is_active = true;
  IF NOT FOUND OR v_actor_firm <> NEW.firm_id THEN
    RAISE EXCEPTION 'case_exception_events: actor profile % is not active or does not belong to firm %', NEW.actor, NEW.firm_id;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_trg_validate_case_exception_event()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_validate_case_exception_event
  BEFORE INSERT OR UPDATE OR DELETE ON public.case_exception_events
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_validate_case_exception_event();


-- ============================================================
-- SECTION 4 — public.case_holds
-- ============================================================
--
-- Purpose: one historical row per case-hold episode.
-- Active hold: released_at IS NULL.
-- Approved, Rejected, or On Hold cases cannot be placed on hold.
-- Releasing a hold restores previous_status.
-- Resolving an exception must never release a hold automatically.
-- No workflow action may automatically place or release a hold.
-- hold_reason and release_reason are SENSITIVE: never include in audit payloads.

CREATE TABLE public.case_holds (
  id               UUID              PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id          UUID              NOT NULL REFERENCES public.firms(id)            ON DELETE RESTRICT,
  case_id          UUID              NOT NULL REFERENCES public.cases(id)            ON DELETE RESTRICT,
  exception_id     UUID              NULL     REFERENCES public.case_exceptions(id)  ON DELETE RESTRICT,
  previous_status  public.case_status NOT NULL,

  -- SENSITIVE: never copy to audit_events or generic logs.
  hold_reason      TEXT              NOT NULL,

  placed_by        UUID              NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  placed_as_role   TEXT              NOT NULL
    CHECK (placed_as_role IN ('ADMIN', 'COMPLIANCE_OFFICER')),
  placed_at        TIMESTAMPTZ       NOT NULL DEFAULT now(),

  -- All four release fields must be all NULL (active) or all populated (released).
  released_by      UUID              NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  released_as_role TEXT              NULL
    CHECK (released_as_role IS NULL OR released_as_role IN ('ADMIN', 'COMPLIANCE_OFFICER')),
  released_at      TIMESTAMPTZ       NULL,
  -- SENSITIVE: never copy to audit_events or generic logs.
  release_reason   TEXT              NULL,

  created_at       TIMESTAMPTZ       NOT NULL DEFAULT now(),

  -- hold_reason must be nonblank.
  CONSTRAINT chk_hold_reason_nonblank CHECK (btrim(hold_reason) <> ''),

  -- release_reason, if set, must be nonblank.
  CONSTRAINT chk_hold_release_reason_nonblank
    CHECK (release_reason IS NULL OR btrim(release_reason) <> ''),

  -- Release fields: all null (active) or all populated (released).
  CONSTRAINT chk_hold_release_consistency CHECK (
    (released_by IS NULL)
    = (released_at IS NULL)
    AND (released_by IS NULL)
    = (released_as_role IS NULL)
    AND (released_by IS NULL)
    = (release_reason IS NULL)
  )
);

-- One active hold per case (active = released_at IS NULL).
CREATE UNIQUE INDEX uix_case_holds_active
  ON public.case_holds (case_id)
  WHERE released_at IS NULL;

CREATE INDEX idx_case_holds_firm
  ON public.case_holds (firm_id);

CREATE INDEX idx_case_holds_case
  ON public.case_holds (case_id);

CREATE INDEX idx_case_holds_exception
  ON public.case_holds (exception_id)
  WHERE exception_id IS NOT NULL;

ALTER TABLE public.case_holds ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.case_holds FROM PUBLIC, anon, service_role;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.case_holds FROM authenticated;
GRANT SELECT ON public.case_holds TO authenticated;

CREATE POLICY case_holds_aal2
  ON public.case_holds
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT (auth.jwt() -> 'aal')::text) = '"aal2"');

CREATE POLICY case_holds_select
  ON public.case_holds
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
       WHERE p.id = auth.uid() AND p.is_active = true
    )
  );


-- ── Trigger function: validate case_holds invariants ──────────────────────────

CREATE OR REPLACE FUNCTION public.fn_trg_validate_case_hold()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_case_firm        UUID;
  v_case_status      public.case_status;
  v_exception_firm   UUID;
  v_exception_case   UUID;
  v_placer_firm      UUID;
  v_releaser_firm    UUID;
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- Validate case belongs to stated firm and fetch current status.
    SELECT c.firm_id, c.status INTO v_case_firm, v_case_status
      FROM public.cases c WHERE c.id = NEW.case_id;
    IF NOT FOUND OR v_case_firm <> NEW.firm_id THEN
      RAISE EXCEPTION 'case_holds: case_id % does not belong to firm_id %', NEW.case_id, NEW.firm_id;
    END IF;

    -- Cannot place hold on Approved, Rejected, or already On Hold cases.
    IF v_case_status IN ('Approved', 'Rejected', 'On Hold') THEN
      RAISE EXCEPTION 'case_holds: cannot place hold on a case with status ''%''', v_case_status;
    END IF;

    -- The captured previous_status must match the actual current case status.
    IF NEW.previous_status IS DISTINCT FROM v_case_status THEN
      RAISE EXCEPTION 'case_holds: previous_status % does not match current case status %',
        NEW.previous_status, v_case_status;
    END IF;

    -- Validate placed_by profile is active and belongs to the firm.
    SELECT p.firm_id INTO v_placer_firm
      FROM public.profiles p WHERE p.id = NEW.placed_by AND p.is_active = true;
    IF NOT FOUND OR v_placer_firm <> NEW.firm_id THEN
      RAISE EXCEPTION 'case_holds: placed_by profile % is not active or does not belong to firm %', NEW.placed_by, NEW.firm_id;
    END IF;

    -- Validate linked exception belongs to same case and firm (if provided).
    IF NEW.exception_id IS NOT NULL THEN
      SELECT ce.firm_id, ce.case_id INTO v_exception_firm, v_exception_case
        FROM public.case_exceptions ce WHERE ce.id = NEW.exception_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'case_holds: exception_id % does not exist', NEW.exception_id;
      END IF;
      IF v_exception_firm <> NEW.firm_id OR v_exception_case <> NEW.case_id THEN
        RAISE EXCEPTION 'case_holds: exception_id % does not belong to the same firm and case', NEW.exception_id;
      END IF;
    END IF;

    -- On insert, release fields must be null.
    IF NEW.released_by IS NOT NULL OR NEW.released_at IS NOT NULL THEN
      RAISE EXCEPTION 'case_holds: new holds must not have release fields set';
    END IF;

    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    -- Once released, the hold row is fully immutable — no further UPDATE is permitted.
    IF OLD.released_at IS NOT NULL THEN
      RAISE EXCEPTION 'case_holds: a released hold is immutable and cannot be updated';
    END IF;

    -- Immutable core fields.
    IF NEW.firm_id          IS DISTINCT FROM OLD.firm_id
    OR NEW.case_id          IS DISTINCT FROM OLD.case_id
    OR NEW.exception_id     IS DISTINCT FROM OLD.exception_id
    OR NEW.previous_status  IS DISTINCT FROM OLD.previous_status
    OR NEW.hold_reason      IS DISTINCT FROM OLD.hold_reason
    OR NEW.placed_by        IS DISTINCT FROM OLD.placed_by
    OR NEW.placed_as_role   IS DISTINCT FROM OLD.placed_as_role
    OR NEW.placed_at        IS DISTINCT FROM OLD.placed_at
    OR NEW.created_at       IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'case_holds: core hold fields are immutable';
    END IF;

    -- Validate releaser profile if release is being recorded.
    IF NEW.released_by IS NOT NULL AND NEW.released_by IS DISTINCT FROM OLD.released_by THEN
      SELECT p.firm_id INTO v_releaser_firm
        FROM public.profiles p WHERE p.id = NEW.released_by AND p.is_active = true;
      IF NOT FOUND OR v_releaser_firm <> NEW.firm_id THEN
        RAISE EXCEPTION 'case_holds: released_by profile % is not active or does not belong to firm %', NEW.released_by, NEW.firm_id;
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'case_holds: DELETE is not permitted';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_trg_validate_case_hold()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_validate_case_hold
  BEFORE INSERT OR UPDATE OR DELETE ON public.case_holds
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_validate_case_hold();


-- ============================================================
-- SECTION 5 — Hold-enforcement trigger on public.cases
-- ============================================================
--
-- Entering 'On Hold' requires an active case_holds row.
-- Leaving 'On Hold' is rejected while an active hold remains.
-- Direct case PATCH operations are therefore unable to bypass the hold ledger.
-- The place-hold RPC inserts the hold row before updating the case.
-- The release-hold RPC closes the active hold before restoring the previous case status.

CREATE OR REPLACE FUNCTION public.fn_trg_enforce_hold_on_case_status()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
BEGIN
  -- Only relevant when status changes.
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  -- Entering 'On Hold': requires an active hold row.
  IF NEW.status = 'On Hold' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.case_holds ch
       WHERE ch.case_id = NEW.id AND ch.released_at IS NULL
    ) THEN
      RAISE EXCEPTION
        'cases: status cannot be set to ''On Hold'' without an active case_holds row; use fn_place_case_on_hold';
    END IF;
  END IF;

  -- Leaving 'On Hold': reject if an active hold still exists.
  IF OLD.status = 'On Hold' AND NEW.status <> 'On Hold' THEN
    IF EXISTS (
      SELECT 1 FROM public.case_holds ch
       WHERE ch.case_id = NEW.id AND ch.released_at IS NULL
    ) THEN
      RAISE EXCEPTION
        'cases: cannot leave ''On Hold'' status while an active case_holds row exists; use fn_release_case_hold';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_trg_enforce_hold_on_case_status()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_enforce_hold_on_case_status
  BEFORE UPDATE ON public.cases
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_enforce_hold_on_case_status();


-- ============================================================
-- SECTION 6 — AML approval blocking trigger on aml_ro_final_decisions
-- ============================================================
--
-- A new APPROVED RO decision is rejected when the case has an active hold.
-- RETURNED_FOR_REMEDIATION is not blocked.
-- Resolving an exception does not automatically release a hold.
-- The assessment-to-case relationship is resolved via aml_ro_final_decisions.case_id
-- (the case_id column present on the table since Migration 021).

CREATE OR REPLACE FUNCTION public.fn_trg_block_aml_approval_while_held()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
BEGIN
  -- RETURNED_FOR_REMEDIATION is never blocked by a hold.
  -- Only APPROVED decisions are checked.
  IF NEW.decision <> 'APPROVED' THEN
    RETURN NEW;
  END IF;

  -- Serialize APPROVED decisions against concurrent hold placement.
  -- Acquire the same CASE_HOLD advisory lock used by fn_place_case_on_hold and
  -- fn_release_case_hold — whichever transaction obtains the lock first wins.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'CASE_HOLD:' || NEW.firm_id::text || ':' || NEW.case_id::text, 0
    )
  );

  -- Reject APPROVED if the case has an active hold.
  IF EXISTS (
    SELECT 1 FROM public.case_holds ch
     WHERE ch.case_id = NEW.case_id AND ch.released_at IS NULL
  ) THEN
    RAISE EXCEPTION
      'aml_ro_final_decisions: cannot record APPROVED decision — case % has an active hold; release the hold before approving',
      NEW.case_id;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_trg_block_aml_approval_while_held()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_block_aml_approval_while_held
  BEFORE INSERT ON public.aml_ro_final_decisions
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_block_aml_approval_while_held();


-- ============================================================
-- SECTION 7 — fn_profile_has_effective_role (internal helper)
-- ============================================================
--
-- Returns TRUE if the profile holds the requested role as either:
--   (a) their active primary role (profiles.role), or
--   (b) an active additional role (profile_additional_roles).
--
-- SECURITY DEFINER, STABLE — reads only from stable profile/role tables.
-- Not directly callable by PUBLIC, anon, authenticated, or service_role.
-- Called exclusively from SECURITY DEFINER write RPCs within this migration.

CREATE OR REPLACE FUNCTION public.fn_profile_has_effective_role(
  p_profile_id UUID,
  p_firm_id    UUID,
  p_role       public.user_role
)
  RETURNS BOOLEAN
  LANGUAGE plpgsql
  SECURITY DEFINER
  STABLE
  SET search_path = ''
AS $$
BEGIN
  -- Check primary role.
  IF EXISTS (
    SELECT 1 FROM public.profiles p
     WHERE p.id        = p_profile_id
       AND p.firm_id   = p_firm_id
       AND p.is_active = true
       AND p.role      = p_role
  ) THEN
    RETURN true;
  END IF;

  -- Check active additional roles.
  IF EXISTS (
    SELECT 1 FROM public.profile_additional_roles par
     WHERE par.profile_id = p_profile_id
       AND par.firm_id    = p_firm_id
       AND par.role       = p_role
       AND par.revoked_at IS NULL
  ) THEN
    RETURN true;
  END IF;

  RETURN false;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_profile_has_effective_role(UUID, UUID, public.user_role)
  FROM PUBLIC, anon, authenticated, service_role;


-- ============================================================
-- SECTION 8 — fn_grant_profile_additional_role (SECURITY DEFINER)
-- ============================================================
--
-- Grants an additional role to a profile in the same firm.
-- ADMIN effective role only.
-- Regranting a previously revoked role inserts a new row.
-- Returns the UUID of the new profile_additional_roles row.

CREATE OR REPLACE FUNCTION public.fn_grant_profile_additional_role(
  p_profile_id UUID,
  p_role       public.user_role
)
  RETURNS UUID
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_profile  RECORD;
  v_target   RECORD;
  v_new_id   UUID;
BEGIN
  -- ── 1. Auth ───────────────────────────────────────────────────────────────
  SELECT p.id, p.firm_id, p.role, p.is_active
    INTO v_profile
    FROM public.profiles p
   WHERE p.id = auth.uid() AND p.is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_grant_profile_additional_role: not authenticated or profile inactive';
  END IF;

  -- ── 2. AAL2 ───────────────────────────────────────────────────────────────
  IF (SELECT (auth.jwt() -> 'aal')::text) IS DISTINCT FROM '"aal2"' THEN
    RAISE EXCEPTION 'fn_grant_profile_additional_role: AAL2 MFA required';
  END IF;

  -- ── 3. Role: ADMIN effective role only ────────────────────────────────────
  IF NOT public.fn_profile_has_effective_role(v_profile.id, v_profile.firm_id, 'ADMIN') THEN
    RAISE EXCEPTION 'fn_grant_profile_additional_role: ADMIN role required';
  END IF;

  -- ── 4. Acquire effective-role advisory lock, then re-read target profile ──
  -- Synchronise with concurrent grant/revoke and primary-role changes on this profile.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'PROFILE_EFFECTIVE_ROLE:' || v_profile.firm_id::text || ':' || p_profile_id::text, 0
    )
  );

  SELECT p.id, p.firm_id, p.role, p.is_active
    INTO v_target
    FROM public.profiles p
   WHERE p.id = p_profile_id AND p.is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_grant_profile_additional_role: target profile % not found or not active', p_profile_id;
  END IF;
  IF v_target.firm_id <> v_profile.firm_id THEN
    RAISE EXCEPTION 'fn_grant_profile_additional_role: target profile % belongs to a different firm', p_profile_id;
  END IF;

  -- ── 5. Guard: additional role cannot equal primary role ───────────────────
  IF v_target.role = p_role THEN
    RAISE EXCEPTION 'fn_grant_profile_additional_role: additional role % cannot equal the target profile''s primary role', p_role;
  END IF;

  -- ── 6. Guard: no active grant already exists ──────────────────────────────
  IF EXISTS (
    SELECT 1 FROM public.profile_additional_roles par
     WHERE par.profile_id  = p_profile_id
       AND par.role        = p_role
       AND par.revoked_at IS NULL
  ) THEN
    RAISE EXCEPTION 'fn_grant_profile_additional_role: an active additional-role grant for % already exists for profile %', p_role, p_profile_id;
  END IF;

  -- ── 7. Insert grant ───────────────────────────────────────────────────────
  v_new_id := gen_random_uuid();
  INSERT INTO public.profile_additional_roles (
    id, firm_id, profile_id, role,
    granted_by, granted_at
  ) VALUES (
    v_new_id, v_profile.firm_id, p_profile_id, p_role,
    auth.uid(), now()
  );

  -- ── 8. Audit event — identifiers and role code only ───────────────────────
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type,
    entity_type, entity_id, description, new_value
  ) VALUES (
    v_profile.firm_id, NULL, auth.uid(),
    'ADDITIONAL_ROLE_GRANTED',
    'PROFILE_ADDITIONAL_ROLE', v_new_id::TEXT,
    'Additional role granted',
    jsonb_build_object(
      'grant_id',   v_new_id,
      'profile_id', p_profile_id,
      'role',       p_role
    )
  );

  RETURN v_new_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_grant_profile_additional_role(UUID, public.user_role)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.fn_grant_profile_additional_role(UUID, public.user_role)
  TO authenticated;


-- ============================================================
-- SECTION 9 — fn_revoke_profile_additional_role (SECURITY DEFINER)
-- ============================================================
--
-- Revokes an active additional-role grant for a profile in the same firm.
-- ADMIN effective role only.
-- Returns the UUID of the (now revoked) profile_additional_roles row.

CREATE OR REPLACE FUNCTION public.fn_revoke_profile_additional_role(
  p_profile_id UUID,
  p_role       public.user_role
)
  RETURNS UUID
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_profile  RECORD;
  v_target   RECORD;
  v_grant_id UUID;
BEGIN
  -- ── 1. Auth ───────────────────────────────────────────────────────────────
  SELECT p.id, p.firm_id, p.role, p.is_active
    INTO v_profile
    FROM public.profiles p
   WHERE p.id = auth.uid() AND p.is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_revoke_profile_additional_role: not authenticated or profile inactive';
  END IF;

  -- ── 2. AAL2 ───────────────────────────────────────────────────────────────
  IF (SELECT (auth.jwt() -> 'aal')::text) IS DISTINCT FROM '"aal2"' THEN
    RAISE EXCEPTION 'fn_revoke_profile_additional_role: AAL2 MFA required';
  END IF;

  -- ── 3. Role: ADMIN effective role only ────────────────────────────────────
  IF NOT public.fn_profile_has_effective_role(v_profile.id, v_profile.firm_id, 'ADMIN') THEN
    RAISE EXCEPTION 'fn_revoke_profile_additional_role: ADMIN role required';
  END IF;

  -- ── 4. Validate target profile belongs to same firm ───────────────────────
  SELECT p.id, p.firm_id INTO v_target
    FROM public.profiles p WHERE p.id = p_profile_id AND p.is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_revoke_profile_additional_role: target profile % not found or not active', p_profile_id;
  END IF;
  IF v_target.firm_id <> v_profile.firm_id THEN
    RAISE EXCEPTION 'fn_revoke_profile_additional_role: target profile % belongs to a different firm', p_profile_id;
  END IF;

  -- ── 5. Acquire effective-role advisory lock, then find and lock the grant ─
  -- Synchronise with concurrent grant operations and primary-role changes.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'PROFILE_EFFECTIVE_ROLE:' || v_profile.firm_id::text || ':' || p_profile_id::text, 0
    )
  );

  SELECT par.id INTO v_grant_id
    FROM public.profile_additional_roles par
   WHERE par.profile_id  = p_profile_id
     AND par.firm_id     = v_profile.firm_id
     AND par.role        = p_role
     AND par.revoked_at IS NULL
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_revoke_profile_additional_role: no active additional-role grant of % for profile %', p_role, p_profile_id;
  END IF;

  -- ── 6. Record revocation ──────────────────────────────────────────────────
  UPDATE public.profile_additional_roles
     SET revoked_by = auth.uid(),
         revoked_at = now()
   WHERE id = v_grant_id;

  -- ── 7. Audit event ────────────────────────────────────────────────────────
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type,
    entity_type, entity_id, description, new_value
  ) VALUES (
    v_profile.firm_id, NULL, auth.uid(),
    'ADDITIONAL_ROLE_REVOKED',
    'PROFILE_ADDITIONAL_ROLE', v_grant_id::TEXT,
    'Additional role revoked',
    jsonb_build_object(
      'grant_id',   v_grant_id,
      'profile_id', p_profile_id,
      'role',       p_role
    )
  );

  RETURN v_grant_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_revoke_profile_additional_role(UUID, public.user_role)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.fn_revoke_profile_additional_role(UUID, public.user_role)
  TO authenticated;


-- ============================================================
-- SECTION 10 — fn_raise_case_exception (SECURITY DEFINER)
-- ============================================================
--
-- Raises a new exception on a case.
-- Permitted roles: ADMIN or COMPLIANCE_OFFICER (effective).
-- Acting role: COMPLIANCE_OFFICER if held; otherwise ADMIN.
-- Phase 3B output (KycCompletenessResponse) may inform the subject and reference code,
-- but must never automatically invoke this RPC.
-- subject and details are SENSITIVE: never included in audit payloads.
-- Returns the new exception UUID.

CREATE OR REPLACE FUNCTION public.fn_raise_case_exception(
  p_case_id               UUID,
  p_category              TEXT,
  p_source_type           TEXT,
  p_source_reference_code TEXT    DEFAULT NULL,
  p_subject               TEXT    DEFAULT NULL,
  p_details               TEXT    DEFAULT NULL
)
  RETURNS UUID
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_profile      RECORD;
  v_case         RECORD;
  v_acting_role  TEXT;
  v_new_id       UUID;
BEGIN
  -- ── 1. Auth ───────────────────────────────────────────────────────────────
  SELECT p.id, p.firm_id, p.role, p.is_active
    INTO v_profile
    FROM public.profiles p
   WHERE p.id = auth.uid() AND p.is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_raise_case_exception: not authenticated or profile inactive';
  END IF;

  -- ── 2. AAL2 ───────────────────────────────────────────────────────────────
  IF (SELECT (auth.jwt() -> 'aal')::text) IS DISTINCT FROM '"aal2"' THEN
    RAISE EXCEPTION 'fn_raise_case_exception: AAL2 MFA required';
  END IF;

  -- ── 3. Role: ADMIN or COMPLIANCE_OFFICER (effective) ─────────────────────
  IF NOT (
    public.fn_profile_has_effective_role(v_profile.id, v_profile.firm_id, 'COMPLIANCE_OFFICER')
    OR public.fn_profile_has_effective_role(v_profile.id, v_profile.firm_id, 'ADMIN')
  ) THEN
    RAISE EXCEPTION 'fn_raise_case_exception: ADMIN or COMPLIANCE_OFFICER role required';
  END IF;

  -- Acting role: COMPLIANCE_OFFICER takes precedence.
  IF public.fn_profile_has_effective_role(v_profile.id, v_profile.firm_id, 'COMPLIANCE_OFFICER') THEN
    v_acting_role := 'COMPLIANCE_OFFICER';
  ELSE
    v_acting_role := 'ADMIN';
  END IF;

  -- ── 4. Validate parameters ────────────────────────────────────────────────
  IF p_category NOT IN (
    'MISSING_DOCUMENT', 'MISSING_EVIDENCE',
    'INFORMATION_REQUEST', 'COMPLIANCE_CONCERN', 'OTHER'
  ) THEN
    RAISE EXCEPTION 'fn_raise_case_exception: invalid category ''%''', p_category;
  END IF;

  IF p_source_type NOT IN ('MANUAL', 'KYC_REQUIREMENT', 'KYC_CONSISTENCY') THEN
    RAISE EXCEPTION 'fn_raise_case_exception: invalid source_type ''%''', p_source_type;
  END IF;

  IF p_source_type = 'MANUAL' AND p_source_reference_code IS NOT NULL THEN
    RAISE EXCEPTION 'fn_raise_case_exception: MANUAL exceptions must not have a source_reference_code';
  END IF;

  IF p_source_type IN ('KYC_REQUIREMENT', 'KYC_CONSISTENCY')
    AND (p_source_reference_code IS NULL OR btrim(p_source_reference_code) = '')
  THEN
    RAISE EXCEPTION 'fn_raise_case_exception: source_type % requires a nonblank source_reference_code', p_source_type;
  END IF;

  IF p_subject IS NULL OR btrim(p_subject) = '' THEN
    RAISE EXCEPTION 'fn_raise_case_exception: subject must be nonblank';
  END IF;

  -- ── 5. Validate case (same firm) — row lock ───────────────────────────────
  SELECT c.id, c.firm_id INTO v_case
    FROM public.cases c
   WHERE c.id = p_case_id AND c.firm_id = v_profile.firm_id
   FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_raise_case_exception: case % not found or belongs to a different firm', p_case_id;
  END IF;

  -- ── 6. Advisory lock: (firm × case) ──────────────────────────────────────
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'CASE_EXCEPTION:' || v_profile.firm_id::text || ':' || p_case_id::text, 0
    )
  );

  -- ── 7. Insert exception ───────────────────────────────────────────────────
  v_new_id := gen_random_uuid();

  INSERT INTO public.case_exceptions (
    id, firm_id, case_id,
    category, source_type, source_reference_code,
    subject, details,
    status,
    raised_by, raised_as_role, raised_at
  ) VALUES (
    v_new_id, v_profile.firm_id, p_case_id,
    p_category, p_source_type, p_source_reference_code,
    p_subject, p_details,
    'OPEN',
    auth.uid(), v_acting_role, now()
  );

  -- ── 8. Insert RAISED event — event_text may be NULL (subject on exception) ─
  INSERT INTO public.case_exception_events (
    firm_id, exception_id,
    event_type, event_text,
    actor, acted_as_role, event_at
  ) VALUES (
    v_profile.firm_id, v_new_id,
    'RAISED', NULL,
    auth.uid(), v_acting_role, clock_timestamp()
  );

  -- ── 9. Audit event — identifiers and codes only; subject/details NOT logged ─
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type,
    entity_type, entity_id, description, new_value
  ) VALUES (
    v_profile.firm_id, p_case_id, auth.uid(),
    'EXCEPTION_RAISED',
    'CASE_EXCEPTION', v_new_id::TEXT,
    'Exception raised on case',
    jsonb_build_object(
      'exception_id',           v_new_id,
      'category',               p_category,
      'source_type',            p_source_type,
      'source_reference_code',  p_source_reference_code,
      'acting_role',            v_acting_role
      -- subject, details NOT included (SENSITIVE)
    )
  );

  RETURN v_new_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_raise_case_exception(UUID, TEXT, TEXT, TEXT, TEXT, TEXT)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.fn_raise_case_exception(UUID, TEXT, TEXT, TEXT, TEXT, TEXT)
  TO authenticated;


-- ============================================================
-- SECTION 11 — fn_add_case_exception_note (SECURITY DEFINER)
-- ============================================================
--
-- Adds a NOTE_ADDED or FOLLOW_UP_RECORDED event to an open exception.
-- Permitted roles: ADMIN, COMPLIANCE_OFFICER, RELATIONSHIP_MANAGER (effective).
-- Acting role priority: COMPLIANCE_OFFICER → ADMIN → RELATIONSHIP_MANAGER.
-- event_text is SENSITIVE: never included in audit payloads.
-- Returns the new case_exception_events UUID.

CREATE OR REPLACE FUNCTION public.fn_add_case_exception_note(
  p_exception_id UUID,
  p_event_type   TEXT,
  p_event_text   TEXT
)
  RETURNS UUID
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_profile      RECORD;
  v_exception    RECORD;
  v_acting_role  TEXT;
  v_new_id       UUID;
BEGIN
  -- ── 1. Auth ───────────────────────────────────────────────────────────────
  SELECT p.id, p.firm_id, p.role, p.is_active
    INTO v_profile
    FROM public.profiles p
   WHERE p.id = auth.uid() AND p.is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_add_case_exception_note: not authenticated or profile inactive';
  END IF;

  -- ── 2. AAL2 ───────────────────────────────────────────────────────────────
  IF (SELECT (auth.jwt() -> 'aal')::text) IS DISTINCT FROM '"aal2"' THEN
    RAISE EXCEPTION 'fn_add_case_exception_note: AAL2 MFA required';
  END IF;

  -- ── 3. Role: ADMIN, CO, or RM (effective) ────────────────────────────────
  IF NOT (
    public.fn_profile_has_effective_role(v_profile.id, v_profile.firm_id, 'ADMIN')
    OR public.fn_profile_has_effective_role(v_profile.id, v_profile.firm_id, 'COMPLIANCE_OFFICER')
    OR public.fn_profile_has_effective_role(v_profile.id, v_profile.firm_id, 'RELATIONSHIP_MANAGER')
  ) THEN
    RAISE EXCEPTION 'fn_add_case_exception_note: ADMIN, COMPLIANCE_OFFICER, or RELATIONSHIP_MANAGER role required';
  END IF;

  -- Acting role: CO > ADMIN > RM.
  IF public.fn_profile_has_effective_role(v_profile.id, v_profile.firm_id, 'COMPLIANCE_OFFICER') THEN
    v_acting_role := 'COMPLIANCE_OFFICER';
  ELSIF public.fn_profile_has_effective_role(v_profile.id, v_profile.firm_id, 'ADMIN') THEN
    v_acting_role := 'ADMIN';
  ELSE
    v_acting_role := 'RELATIONSHIP_MANAGER';
  END IF;

  -- ── 4. Validate event type ────────────────────────────────────────────────
  IF p_event_type NOT IN ('NOTE_ADDED', 'FOLLOW_UP_RECORDED') THEN
    RAISE EXCEPTION 'fn_add_case_exception_note: invalid event_type ''%''; must be NOTE_ADDED or FOLLOW_UP_RECORDED', p_event_type;
  END IF;

  IF p_event_text IS NULL OR btrim(p_event_text) = '' THEN
    RAISE EXCEPTION 'fn_add_case_exception_note: event_text must be nonblank';
  END IF;

  -- ── 5. Validate exception (same firm, open) — row lock ───────────────────
  SELECT ce.id, ce.firm_id, ce.case_id, ce.status
    INTO v_exception
    FROM public.case_exceptions ce
   WHERE ce.id = p_exception_id AND ce.firm_id = v_profile.firm_id
   FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_add_case_exception_note: exception % not found or belongs to a different firm', p_exception_id;
  END IF;
  IF v_exception.status <> 'OPEN' THEN
    RAISE EXCEPTION 'fn_add_case_exception_note: exception % is not OPEN (status: %)', p_exception_id, v_exception.status;
  END IF;

  -- ── 6. Advisory lock: (firm × exception) ─────────────────────────────────
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'CASE_EXCEPTION_EVENT:' || v_profile.firm_id::text || ':' || p_exception_id::text, 0
    )
  );

  -- ── 7. Insert event ───────────────────────────────────────────────────────
  v_new_id := gen_random_uuid();

  INSERT INTO public.case_exception_events (
    id, firm_id, exception_id,
    event_type, event_text,
    actor, acted_as_role, event_at
  ) VALUES (
    v_new_id, v_profile.firm_id, p_exception_id,
    p_event_type, p_event_text,
    auth.uid(), v_acting_role, clock_timestamp()
  );

  -- ── 8. Audit event — identifiers and event type only; event_text NOT logged ─
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type,
    entity_type, entity_id, description, new_value
  ) VALUES (
    v_profile.firm_id, v_exception.case_id, auth.uid(),
    'EXCEPTION_NOTE_ADDED',
    'CASE_EXCEPTION_EVENT', v_new_id::TEXT,
    'Exception note or follow-up recorded',
    jsonb_build_object(
      'event_id',      v_new_id,
      'exception_id',  p_exception_id,
      'event_type',    p_event_type,
      'acting_role',   v_acting_role
      -- event_text NOT included (SENSITIVE)
    )
  );

  RETURN v_new_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_add_case_exception_note(UUID, TEXT, TEXT)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.fn_add_case_exception_note(UUID, TEXT, TEXT)
  TO authenticated;


-- ============================================================
-- SECTION 12 — fn_resolve_case_exception (SECURITY DEFINER)
-- ============================================================
--
-- Resolves an OPEN exception. Preserves the same exception UUID.
-- Permitted roles: ADMIN or COMPLIANCE_OFFICER (effective).
-- Acting role: COMPLIANCE_OFFICER takes precedence; otherwise ADMIN.
-- Resolving an exception does NOT automatically release a case hold.
-- resolution_rationale is SENSITIVE: never included in audit payloads.
-- Returns the exception UUID.

CREATE OR REPLACE FUNCTION public.fn_resolve_case_exception(
  p_exception_id        UUID,
  p_resolution_rationale TEXT
)
  RETURNS UUID
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_profile      RECORD;
  v_exception    RECORD;
  v_acting_role  TEXT;
  v_new_event_id UUID;
BEGIN
  -- ── 1. Auth ───────────────────────────────────────────────────────────────
  SELECT p.id, p.firm_id, p.role, p.is_active
    INTO v_profile
    FROM public.profiles p
   WHERE p.id = auth.uid() AND p.is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_resolve_case_exception: not authenticated or profile inactive';
  END IF;

  -- ── 2. AAL2 ───────────────────────────────────────────────────────────────
  IF (SELECT (auth.jwt() -> 'aal')::text) IS DISTINCT FROM '"aal2"' THEN
    RAISE EXCEPTION 'fn_resolve_case_exception: AAL2 MFA required';
  END IF;

  -- ── 3. Role: ADMIN or CO (effective) ─────────────────────────────────────
  IF NOT (
    public.fn_profile_has_effective_role(v_profile.id, v_profile.firm_id, 'COMPLIANCE_OFFICER')
    OR public.fn_profile_has_effective_role(v_profile.id, v_profile.firm_id, 'ADMIN')
  ) THEN
    RAISE EXCEPTION 'fn_resolve_case_exception: ADMIN or COMPLIANCE_OFFICER role required';
  END IF;

  IF public.fn_profile_has_effective_role(v_profile.id, v_profile.firm_id, 'COMPLIANCE_OFFICER') THEN
    v_acting_role := 'COMPLIANCE_OFFICER';
  ELSE
    v_acting_role := 'ADMIN';
  END IF;

  -- ── 4. Validate resolution rationale ─────────────────────────────────────
  IF p_resolution_rationale IS NULL OR btrim(p_resolution_rationale) = '' THEN
    RAISE EXCEPTION 'fn_resolve_case_exception: resolution_rationale must be nonblank';
  END IF;

  -- ── 5. Validate exception (same firm, open) — row lock ───────────────────
  SELECT ce.id, ce.firm_id, ce.case_id, ce.status
    INTO v_exception
    FROM public.case_exceptions ce
   WHERE ce.id = p_exception_id AND ce.firm_id = v_profile.firm_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_resolve_case_exception: exception % not found or belongs to a different firm', p_exception_id;
  END IF;
  IF v_exception.status <> 'OPEN' THEN
    RAISE EXCEPTION 'fn_resolve_case_exception: exception % is not OPEN (status: %)', p_exception_id, v_exception.status;
  END IF;

  -- ── 6. Advisory lock ──────────────────────────────────────────────────────
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'CASE_EXCEPTION_EVENT:' || v_profile.firm_id::text || ':' || p_exception_id::text, 0
    )
  );

  -- ── 7. Update exception status ────────────────────────────────────────────
  UPDATE public.case_exceptions
     SET status          = 'RESOLVED',
         resolved_by     = auth.uid(),
         resolved_as_role = v_acting_role,
         resolved_at     = now()
   WHERE id = p_exception_id;

  -- ── 8. Insert RESOLVED event — resolution_rationale NOT in audit ───────────
  v_new_event_id := gen_random_uuid();
  INSERT INTO public.case_exception_events (
    id, firm_id, exception_id,
    event_type, event_text,
    actor, acted_as_role, event_at
  ) VALUES (
    v_new_event_id, v_profile.firm_id, p_exception_id,
    'RESOLVED', p_resolution_rationale,
    auth.uid(), v_acting_role, clock_timestamp()
  );

  -- ── 9. Audit event — identifiers only; rationale NOT logged ──────────────
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type,
    entity_type, entity_id, description, new_value
  ) VALUES (
    v_profile.firm_id, v_exception.case_id, auth.uid(),
    'EXCEPTION_RESOLVED',
    'CASE_EXCEPTION', p_exception_id::TEXT,
    'Exception resolved',
    jsonb_build_object(
      'exception_id',  p_exception_id,
      'event_id',      v_new_event_id,
      'acting_role',   v_acting_role
      -- resolution_rationale NOT included (SENSITIVE)
    )
  );

  RETURN p_exception_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_resolve_case_exception(UUID, TEXT)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.fn_resolve_case_exception(UUID, TEXT)
  TO authenticated;


-- ============================================================
-- SECTION 13 — fn_reopen_case_exception (SECURITY DEFINER)
-- ============================================================
--
-- Reopens a RESOLVED exception. Preserves the same exception UUID.
-- Permitted roles: ADMIN or COMPLIANCE_OFFICER (effective).
-- reopening_reason is SENSITIVE: never included in audit payloads.
-- Returns the exception UUID.

CREATE OR REPLACE FUNCTION public.fn_reopen_case_exception(
  p_exception_id   UUID,
  p_reopening_reason TEXT
)
  RETURNS UUID
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_profile      RECORD;
  v_exception    RECORD;
  v_acting_role  TEXT;
  v_new_event_id UUID;
BEGIN
  -- ── 1. Auth ───────────────────────────────────────────────────────────────
  SELECT p.id, p.firm_id, p.role, p.is_active
    INTO v_profile
    FROM public.profiles p
   WHERE p.id = auth.uid() AND p.is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_reopen_case_exception: not authenticated or profile inactive';
  END IF;

  -- ── 2. AAL2 ───────────────────────────────────────────────────────────────
  IF (SELECT (auth.jwt() -> 'aal')::text) IS DISTINCT FROM '"aal2"' THEN
    RAISE EXCEPTION 'fn_reopen_case_exception: AAL2 MFA required';
  END IF;

  -- ── 3. Role: ADMIN or CO (effective) ─────────────────────────────────────
  IF NOT (
    public.fn_profile_has_effective_role(v_profile.id, v_profile.firm_id, 'COMPLIANCE_OFFICER')
    OR public.fn_profile_has_effective_role(v_profile.id, v_profile.firm_id, 'ADMIN')
  ) THEN
    RAISE EXCEPTION 'fn_reopen_case_exception: ADMIN or COMPLIANCE_OFFICER role required';
  END IF;

  IF public.fn_profile_has_effective_role(v_profile.id, v_profile.firm_id, 'COMPLIANCE_OFFICER') THEN
    v_acting_role := 'COMPLIANCE_OFFICER';
  ELSE
    v_acting_role := 'ADMIN';
  END IF;

  -- ── 4. Validate reopening reason ──────────────────────────────────────────
  IF p_reopening_reason IS NULL OR btrim(p_reopening_reason) = '' THEN
    RAISE EXCEPTION 'fn_reopen_case_exception: reopening_reason must be nonblank';
  END IF;

  -- ── 5. Validate exception (same firm, resolved) — row lock ───────────────
  SELECT ce.id, ce.firm_id, ce.case_id, ce.status, ce.source_type, ce.source_reference_code
    INTO v_exception
    FROM public.case_exceptions ce
   WHERE ce.id = p_exception_id AND ce.firm_id = v_profile.firm_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_reopen_case_exception: exception % not found or belongs to a different firm', p_exception_id;
  END IF;
  IF v_exception.status <> 'RESOLVED' THEN
    RAISE EXCEPTION 'fn_reopen_case_exception: exception % is not RESOLVED (status: %)', p_exception_id, v_exception.status;
  END IF;

  -- ── 6. Case-level advisory lock + non-MANUAL source duplicate check ───────
  -- Acquire the same CASE_EXCEPTION case-level lock used by fn_raise_case_exception
  -- to make reopening and concurrent raises on the same case serializable.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'CASE_EXCEPTION:' || v_profile.firm_id::text || ':' || v_exception.case_id::text, 0
    )
  );

  -- For non-MANUAL exceptions, explicitly check that no other OPEN exception already
  -- exists with the same source — the partial unique index covers INSERT; this guards reopen.
  IF v_exception.source_type IS DISTINCT FROM 'MANUAL' THEN
    IF EXISTS (
      SELECT 1 FROM public.case_exceptions ce2
       WHERE ce2.firm_id               = v_exception.firm_id
         AND ce2.case_id               = v_exception.case_id
         AND ce2.source_type           = v_exception.source_type
         AND ce2.source_reference_code = v_exception.source_reference_code
         AND ce2.status                = 'OPEN'
         AND ce2.id                   <> p_exception_id
    ) THEN
      RAISE EXCEPTION
        'fn_reopen_case_exception: cannot reopen — an OPEN exception with the same source already exists for this case (source_type=%, code=%)',
        v_exception.source_type, v_exception.source_reference_code;
    END IF;
  END IF;

  -- ── 7. Exception-event advisory lock (event ordering) ────────────────────
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'CASE_EXCEPTION_EVENT:' || v_profile.firm_id::text || ':' || p_exception_id::text, 0
    )
  );

  -- ── 8. Update exception — clear resolution fields, restore OPEN ───────────
  UPDATE public.case_exceptions
     SET status           = 'OPEN',
         resolved_by      = NULL,
         resolved_as_role = NULL,
         resolved_at      = NULL
   WHERE id = p_exception_id;

  -- ── 9. Insert REOPENED event — reopening_reason NOT in audit ─────────────
  v_new_event_id := gen_random_uuid();
  INSERT INTO public.case_exception_events (
    id, firm_id, exception_id,
    event_type, event_text,
    actor, acted_as_role, event_at
  ) VALUES (
    v_new_event_id, v_profile.firm_id, p_exception_id,
    'REOPENED', p_reopening_reason,
    auth.uid(), v_acting_role, clock_timestamp()
  );

  -- ── 10. Audit event — identifiers only; reopening reason NOT logged ───────
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type,
    entity_type, entity_id, description, new_value
  ) VALUES (
    v_profile.firm_id, v_exception.case_id, auth.uid(),
    'EXCEPTION_REOPENED',
    'CASE_EXCEPTION', p_exception_id::TEXT,
    'Exception reopened',
    jsonb_build_object(
      'exception_id',  p_exception_id,
      'event_id',      v_new_event_id,
      'acting_role',   v_acting_role
      -- reopening_reason NOT included (SENSITIVE)
    )
  );

  RETURN p_exception_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_reopen_case_exception(UUID, TEXT)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.fn_reopen_case_exception(UUID, TEXT)
  TO authenticated;


-- ============================================================
-- SECTION 14 — fn_place_case_on_hold (SECURITY DEFINER)
-- ============================================================
--
-- Places a case on hold. Inserts a case_holds row, then updates cases.status
-- to 'On Hold'. The hold-enforcement trigger validates the active hold row
-- exists before permitting the status change.
-- Permitted roles: ADMIN or COMPLIANCE_OFFICER (effective).
-- Rejected for cases with status Approved, Rejected, or On Hold.
-- hold_reason is SENSITIVE: never included in audit payloads.
-- Returns the new case_holds UUID.

CREATE OR REPLACE FUNCTION public.fn_place_case_on_hold(
  p_case_id      UUID,
  p_hold_reason  TEXT,
  p_exception_id UUID    DEFAULT NULL
)
  RETURNS UUID
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_profile       RECORD;
  v_case          RECORD;
  v_exception     RECORD;
  v_acting_role   TEXT;
  v_new_hold_id   UUID;
BEGIN
  -- ── 1. Auth ───────────────────────────────────────────────────────────────
  SELECT p.id, p.firm_id, p.role, p.is_active
    INTO v_profile
    FROM public.profiles p
   WHERE p.id = auth.uid() AND p.is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_place_case_on_hold: not authenticated or profile inactive';
  END IF;

  -- ── 2. AAL2 ───────────────────────────────────────────────────────────────
  IF (SELECT (auth.jwt() -> 'aal')::text) IS DISTINCT FROM '"aal2"' THEN
    RAISE EXCEPTION 'fn_place_case_on_hold: AAL2 MFA required';
  END IF;

  -- ── 3. Role: ADMIN or CO (effective) ─────────────────────────────────────
  IF NOT (
    public.fn_profile_has_effective_role(v_profile.id, v_profile.firm_id, 'COMPLIANCE_OFFICER')
    OR public.fn_profile_has_effective_role(v_profile.id, v_profile.firm_id, 'ADMIN')
  ) THEN
    RAISE EXCEPTION 'fn_place_case_on_hold: ADMIN or COMPLIANCE_OFFICER role required';
  END IF;

  IF public.fn_profile_has_effective_role(v_profile.id, v_profile.firm_id, 'COMPLIANCE_OFFICER') THEN
    v_acting_role := 'COMPLIANCE_OFFICER';
  ELSE
    v_acting_role := 'ADMIN';
  END IF;

  -- ── 4. Validate hold reason ───────────────────────────────────────────────
  IF p_hold_reason IS NULL OR btrim(p_hold_reason) = '' THEN
    RAISE EXCEPTION 'fn_place_case_on_hold: hold_reason must be nonblank';
  END IF;

  -- ── 5. Advisory lock: (firm × case) ──────────────────────────────────────
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'CASE_HOLD:' || v_profile.firm_id::text || ':' || p_case_id::text, 0
    )
  );

  -- ── 6. Validate and lock case ─────────────────────────────────────────────
  SELECT c.id, c.firm_id, c.status INTO v_case
    FROM public.cases c
   WHERE c.id = p_case_id AND c.firm_id = v_profile.firm_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_place_case_on_hold: case % not found or belongs to a different firm', p_case_id;
  END IF;
  IF v_case.status IN ('Approved', 'Rejected', 'On Hold') THEN
    RAISE EXCEPTION 'fn_place_case_on_hold: cannot place hold on a case with status ''%''', v_case.status;
  END IF;

  -- ── 7. Validate linked exception if provided ──────────────────────────────
  IF p_exception_id IS NOT NULL THEN
    SELECT ce.id, ce.firm_id, ce.case_id, ce.status INTO v_exception
      FROM public.case_exceptions ce
     WHERE ce.id = p_exception_id AND ce.firm_id = v_profile.firm_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'fn_place_case_on_hold: exception % not found or belongs to a different firm', p_exception_id;
    END IF;
    IF v_exception.case_id <> p_case_id THEN
      RAISE EXCEPTION 'fn_place_case_on_hold: exception % does not belong to case %', p_exception_id, p_case_id;
    END IF;
  END IF;

  -- ── 8. Insert hold row (before updating case status) ─────────────────────
  v_new_hold_id := gen_random_uuid();
  INSERT INTO public.case_holds (
    id, firm_id, case_id, exception_id,
    previous_status, hold_reason,
    placed_by, placed_as_role, placed_at
  ) VALUES (
    v_new_hold_id, v_profile.firm_id, p_case_id, p_exception_id,
    v_case.status, p_hold_reason,
    auth.uid(), v_acting_role, now()
  );

  -- ── 9. Update case status to On Hold (hold-enforcement trigger validates) ──
  UPDATE public.cases
     SET status = 'On Hold'
   WHERE id = p_case_id;

  -- ── 10. Audit event — identifiers and status transition; hold_reason NOT logged ─
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type,
    entity_type, entity_id, description, new_value, old_value
  ) VALUES (
    v_profile.firm_id, p_case_id, auth.uid(),
    'HOLD_PLACED',
    'CASE_HOLD', v_new_hold_id::TEXT,
    'Case placed on hold',
    jsonb_build_object(
      'hold_id',          v_new_hold_id,
      'new_status',       'On Hold',
      'exception_id',     p_exception_id,
      'acting_role',      v_acting_role
      -- hold_reason NOT included (SENSITIVE)
    ),
    jsonb_build_object('status', v_case.status::text)
  );

  RETURN v_new_hold_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_place_case_on_hold(UUID, TEXT, UUID)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.fn_place_case_on_hold(UUID, TEXT, UUID)
  TO authenticated;


-- ============================================================
-- SECTION 15 — fn_release_case_hold (SECURITY DEFINER)
-- ============================================================
--
-- Releases the active hold on a case and restores the previous case status.
-- The release-hold RPC closes the active hold before restoring the previous status.
-- The hold-enforcement trigger validates no active hold remains before permitting
-- the status transition away from On Hold.
-- Permitted roles: ADMIN or COMPLIANCE_OFFICER (effective).
-- release_reason is SENSITIVE: never included in audit payloads.
-- Returns the case_holds UUID of the (now released) hold.

CREATE OR REPLACE FUNCTION public.fn_release_case_hold(
  p_case_id       UUID,
  p_release_reason TEXT
)
  RETURNS UUID
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_profile        RECORD;
  v_case           RECORD;
  v_hold           RECORD;
  v_acting_role    TEXT;
BEGIN
  -- ── 1. Auth ───────────────────────────────────────────────────────────────
  SELECT p.id, p.firm_id, p.role, p.is_active
    INTO v_profile
    FROM public.profiles p
   WHERE p.id = auth.uid() AND p.is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_release_case_hold: not authenticated or profile inactive';
  END IF;

  -- ── 2. AAL2 ───────────────────────────────────────────────────────────────
  IF (SELECT (auth.jwt() -> 'aal')::text) IS DISTINCT FROM '"aal2"' THEN
    RAISE EXCEPTION 'fn_release_case_hold: AAL2 MFA required';
  END IF;

  -- ── 3. Role: ADMIN or CO (effective) ─────────────────────────────────────
  IF NOT (
    public.fn_profile_has_effective_role(v_profile.id, v_profile.firm_id, 'COMPLIANCE_OFFICER')
    OR public.fn_profile_has_effective_role(v_profile.id, v_profile.firm_id, 'ADMIN')
  ) THEN
    RAISE EXCEPTION 'fn_release_case_hold: ADMIN or COMPLIANCE_OFFICER role required';
  END IF;

  IF public.fn_profile_has_effective_role(v_profile.id, v_profile.firm_id, 'COMPLIANCE_OFFICER') THEN
    v_acting_role := 'COMPLIANCE_OFFICER';
  ELSE
    v_acting_role := 'ADMIN';
  END IF;

  -- ── 4. Validate release reason ────────────────────────────────────────────
  IF p_release_reason IS NULL OR btrim(p_release_reason) = '' THEN
    RAISE EXCEPTION 'fn_release_case_hold: release_reason must be nonblank';
  END IF;

  -- ── 5. Advisory lock: (firm × case) ──────────────────────────────────────
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'CASE_HOLD:' || v_profile.firm_id::text || ':' || p_case_id::text, 0
    )
  );

  -- ── 6. Validate case is On Hold and belongs to firm ───────────────────────
  SELECT c.id, c.firm_id, c.status INTO v_case
    FROM public.cases c
   WHERE c.id = p_case_id AND c.firm_id = v_profile.firm_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_release_case_hold: case % not found or belongs to a different firm', p_case_id;
  END IF;
  IF v_case.status <> 'On Hold' THEN
    RAISE EXCEPTION 'fn_release_case_hold: case % is not currently On Hold (status: %)', p_case_id, v_case.status;
  END IF;

  -- ── 7. Find and lock the active hold ─────────────────────────────────────
  SELECT ch.id, ch.firm_id, ch.previous_status INTO v_hold
    FROM public.case_holds ch
   WHERE ch.case_id = p_case_id AND ch.released_at IS NULL
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_release_case_hold: no active hold found for case %', p_case_id;
  END IF;
  IF v_hold.firm_id <> v_profile.firm_id THEN
    RAISE EXCEPTION 'fn_release_case_hold: active hold belongs to a different firm';
  END IF;

  -- ── 8. Close the hold (before restoring case status) ─────────────────────
  UPDATE public.case_holds
     SET released_by      = auth.uid(),
         released_as_role = v_acting_role,
         released_at      = now(),
         release_reason   = p_release_reason
   WHERE id = v_hold.id;

  -- ── 9. Restore previous case status (hold-enforcement trigger validates) ──
  UPDATE public.cases
     SET status = v_hold.previous_status
   WHERE id = p_case_id;

  -- ── 10. Audit event — identifiers and status transition; release_reason NOT logged ─
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type,
    entity_type, entity_id, description, new_value, old_value
  ) VALUES (
    v_profile.firm_id, p_case_id, auth.uid(),
    'HOLD_RELEASED',
    'CASE_HOLD', v_hold.id::TEXT,
    'Case hold released',
    jsonb_build_object(
      'hold_id',       v_hold.id,
      'new_status',    v_hold.previous_status::text,
      'acting_role',   v_acting_role
      -- release_reason NOT included (SENSITIVE)
    ),
    jsonb_build_object('status', 'On Hold')
  );

  RETURN v_hold.id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_release_case_hold(UUID, TEXT)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.fn_release_case_hold(UUID, TEXT)
  TO authenticated;


-- ============================================================
-- SECTION 16 — fn_record_aml_ro_final_decision (CREATE OR REPLACE)
-- ============================================================
--
-- Replaces the Migration 021 definition to recognize effective RESPONSIBLE_OFFICER
-- role through fn_profile_has_effective_role. Only the authorization check (step 3)
-- is changed. Every other validation, lock, write, audit, return value, exception,
-- and security property is preserved exactly from Migration 021.
--
-- Strict-return (RETURNED_FOR_REMEDIATION) behaviour is fully preserved:
--   RETURNED_FOR_REMEDIATION does NOT require match resolution, CDD completion,
--   or attestation. It causes no automatic downstream action. Remarks are SENSITIVE
--   and must not appear in audit payloads.
--
-- TRUST compliance hold remains active:
--   TRUST assessments cannot be APPROVED until TAML Compliance confirms
--   Section C/D questionnaire applicability (compliance hold unchanged).
--
-- The responsible-officer decision remains a separate action recorded in the
-- responsible-officer capacity, even when the same person previously acted as
-- compliance officer. Do not bypass any attestation or workflow step.
--
-- Migration 021 is not modified.

CREATE OR REPLACE FUNCTION public.fn_record_aml_ro_final_decision(
  p_aml_assessment_id               UUID,
  p_decision                        TEXT,     -- 'APPROVED' | 'RETURNED_FOR_REMEDIATION'
  p_management_approval_attested    BOOLEAN,
  p_compliance_review_attested      BOOLEAN,
  p_senior_mgmt_approval_attested   BOOLEAN   DEFAULT false,
  p_remarks                         TEXT      DEFAULT NULL
)
  RETURNS UUID
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_profile          RECORD;
  v_assessment       RECORD;
  v_determination    RECORD;
  v_screening        RECORD;
  v_new_id           UUID;
  v_match_count      INT;
  v_unresolved       INT;
  v_confirmed        INT;
  v_required_pend    INT;
  v_cond_unevaled    INT;
  v_cond_pend        INT;
  v_required_q_count INT;
  v_answered_q_count INT;
  v_applicable_cdd   INT;
  v_actual_cdd       INT;
  v_risk_cat_id      UUID;
  v_current_snapshot JSONB;
BEGIN
  -- ── 1. Auth ───────────────────────────────────────────────────────────────
  SELECT p.id, p.firm_id, p.role, p.is_active
    INTO v_profile
    FROM public.profiles p
   WHERE p.id = auth.uid() AND p.is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_record_aml_ro_final_decision: not authenticated or profile inactive';
  END IF;

  -- ── 2. AAL2 ───────────────────────────────────────────────────────────────
  IF (SELECT (auth.jwt() -> 'aal')::text) IS DISTINCT FROM '"aal2"' THEN
    RAISE EXCEPTION 'fn_record_aml_ro_final_decision: AAL2 MFA required';
  END IF;

  -- ── 3. Role: RESPONSIBLE_OFFICER effective role ONLY ──────────────────────
  -- ADMIN and COMPLIANCE_OFFICER are explicitly not authorized for RO decisions.
  -- Effective role is the union of primary role and active additional roles.
  -- Same-person CO/RO combination does not bypass any attestation or workflow step.
  IF NOT public.fn_profile_has_effective_role(v_profile.id, v_profile.firm_id, 'RESPONSIBLE_OFFICER') THEN
    RAISE EXCEPTION 'fn_record_aml_ro_final_decision: RESPONSIBLE_OFFICER role required; ADMIN and COMPLIANCE_OFFICER are not authorized for RO decisions';
  END IF;

  -- ── 4. Validate parameters ────────────────────────────────────────────────
  IF p_decision NOT IN ('APPROVED', 'RETURNED_FOR_REMEDIATION') THEN
    RAISE EXCEPTION 'fn_record_aml_ro_final_decision: invalid p_decision ''%''', p_decision;
  END IF;

  -- ── 5. Advisory lock: (firm × assessment) ────────────────────────────────
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'AML_RO_DECISION:' || v_profile.firm_id::text || ':' || p_aml_assessment_id::text, 0
    )
  );

  -- ── 6. Validate assessment (active, same firm) — row lock ─────────────────
  SELECT id, firm_id, case_id, client_type_snapshot,
         questionnaire_version_id, superseded_at
    INTO v_assessment
    FROM public.aml_assessments
   WHERE id = p_aml_assessment_id AND firm_id = v_profile.firm_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_record_aml_ro_final_decision: assessment not found or belongs to different firm';
  END IF;
  IF v_assessment.superseded_at IS NOT NULL THEN
    RAISE EXCEPTION 'fn_record_aml_ro_final_decision: assessment is superseded';
  END IF;

  -- ── 7. R1: Fetch current risk determination (required for BOTH decisions) ──
  SELECT id, human_category, questionnaire_response_snapshot
    INTO v_determination
    FROM public.aml_risk_determinations
   WHERE firm_id = v_profile.firm_id
     AND aml_assessment_id = p_aml_assessment_id
     AND superseded_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_record_aml_ro_final_decision: no current human risk determination — a determination is required for both APPROVED and RETURNED_FOR_REMEDIATION decisions';
  END IF;

  -- ── 8. APPROVED: readiness gates (fail-closed) ────────────────────────────
  IF p_decision = 'APPROVED' THEN

    -- R12: TRUST compliance hold — cannot APPROVE a TRUST assessment.
    IF v_assessment.client_type_snapshot = 'TRUST' THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: compliance hold TRUST_QUESTIONNAIRE_APPLICABILITY_UNCONFIRMED — TRUST assessments cannot be APPROVED until TAML Compliance confirms Section C/D questionnaire applicability';
    END IF;

    -- Gate 1: Current finalized screening — also acquire advisory lock to prevent race with match recording.
    SELECT id, overall_result INTO v_screening
      FROM public.aml_screening_records
     WHERE firm_id = v_profile.firm_id
       AND aml_assessment_id = p_aml_assessment_id
       AND superseded_at IS NULL
       AND finalized_at IS NOT NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot APPROVE — no current finalized Refinitiv screening';
    END IF;

    -- R7: Acquire screening-match advisory lock to prevent race.
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(
        'AML_SCREENING_MATCH:' || v_profile.firm_id::text || ':' || v_screening.id::text, 0
      )
    );

    -- R2, Gate 2: POTENTIAL_MATCH must have at least one match row (fail-closed).
    IF v_screening.overall_result = 'POTENTIAL_MATCH' THEN
      SELECT COUNT(*) INTO v_match_count
        FROM public.aml_screening_potential_matches m
       WHERE m.firm_id = v_profile.firm_id
         AND m.aml_screening_record_id = v_screening.id;
      IF v_match_count = 0 THEN
        RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot APPROVE — POTENTIAL_MATCH screening has zero match rows; correct the screening record';
      END IF;
    END IF;

    -- Gate 3: No unresolved potential matches.
    SELECT COUNT(*) INTO v_unresolved
      FROM public.aml_screening_potential_matches m
     WHERE m.firm_id = v_profile.firm_id
       AND m.aml_screening_record_id = v_screening.id
       AND m.match_status = 'PENDING_HUMAN_REVIEW';
    IF v_unresolved > 0 THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot APPROVE — % unresolved potential match(es) on current screening',
        v_unresolved;
    END IF;

    -- Gate 4: No confirmed-match compliance hold.
    SELECT COUNT(*) INTO v_confirmed
      FROM public.aml_screening_potential_matches m
     WHERE m.firm_id = v_profile.firm_id
       AND m.aml_screening_record_id = v_screening.id
       AND m.match_status = 'CONFIRMED_MATCH';
    IF v_confirmed > 0 THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot APPROVE — % confirmed match(es) create a compliance hold',
        v_confirmed;
    END IF;

    -- Gate 5 (determination already validated above at step 7).

    -- Gate 6: R4: Questionnaire state currency — all required applicable questions answered.
    SELECT COUNT(*) INTO v_required_q_count
      FROM public.aml_question_config qc
     WHERE qc.firm_id = v_profile.firm_id
       AND qc.questionnaire_version_id = v_assessment.questionnaire_version_id
       AND qc.is_required = true
       AND qc.is_active = true
       AND (
         qc.client_applicability = 'ALL'
         OR (qc.client_applicability = 'CORPORATE_ONLY'
             AND v_assessment.client_type_snapshot = 'CORPORATE_PARTNERSHIP')
         OR (qc.client_applicability = 'INDIVIDUAL_ONLY'
             AND v_assessment.client_type_snapshot = 'INDIVIDUAL')
       );

    SELECT COUNT(*) INTO v_answered_q_count
      FROM public.aml_responses r
      JOIN public.aml_question_config qc ON qc.id = r.question_config_id
     WHERE r.firm_id = v_profile.firm_id
       AND r.aml_assessment_id = p_aml_assessment_id
       AND r.superseded_at IS NULL
       AND qc.firm_id = v_profile.firm_id
       AND qc.questionnaire_version_id = v_assessment.questionnaire_version_id
       AND qc.is_required = true
       AND qc.is_active = true
       AND (
         qc.client_applicability = 'ALL'
         OR (qc.client_applicability = 'CORPORATE_ONLY'
             AND v_assessment.client_type_snapshot = 'CORPORATE_PARTNERSHIP')
         OR (qc.client_applicability = 'INDIVIDUAL_ONLY'
             AND v_assessment.client_type_snapshot = 'INDIVIDUAL')
       );

    IF v_required_q_count = 0 OR v_answered_q_count < v_required_q_count THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot APPROVE — questionnaire state is not current (% of % required applicable questions answered)',
        v_answered_q_count, v_required_q_count;
    END IF;

    -- Gate 7: R13: Expected CDD count from aml_cdd_requirement_config.
    SELECT rc.id INTO v_risk_cat_id
      FROM public.aml_risk_category_config rc
     WHERE rc.firm_id = v_profile.firm_id
       AND rc.questionnaire_version_id = v_assessment.questionnaire_version_id
       AND rc.risk_level = v_determination.human_category
       AND rc.is_active = true;

    IF v_risk_cat_id IS NULL THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot APPROVE — risk category config not found for %; cannot verify CDD count',
        v_determination.human_category;
    END IF;

    SELECT COUNT(*) INTO v_applicable_cdd
      FROM public.aml_cdd_requirement_config rc
     WHERE rc.firm_id = v_profile.firm_id
       AND rc.questionnaire_version_id = v_assessment.questionnaire_version_id
       AND rc.risk_category_config_id = v_risk_cat_id
       AND rc.is_active = true
       AND (
         rc.client_applicability = 'ALL'
         OR (rc.client_applicability = 'CORPORATE_PARTNERSHIP_TRUST'
             AND v_assessment.client_type_snapshot <> 'INDIVIDUAL')
       );

    IF v_applicable_cdd = 0 THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot APPROVE — no applicable CDD config rows found for %',
        v_determination.human_category;
    END IF;

    -- Gate 8: R13: Actual instance count must equal config-derived expected count.
    SELECT COUNT(*) INTO v_actual_cdd
      FROM public.aml_cdd_requirement_instances ci
     WHERE ci.firm_id = v_profile.firm_id
       AND ci.aml_risk_determination_id = v_determination.id;

    IF v_actual_cdd = 0 THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot APPROVE — no CDD instances exist for the current determination';
    END IF;

    IF v_actual_cdd <> v_applicable_cdd THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot APPROVE — CDD instance count (%) does not match applicable config count (%) — a new risk determination is required',
        v_actual_cdd, v_applicable_cdd;
    END IF;

    -- Gate 8b: R16: Questionnaire response snapshot equality.
    SELECT COALESCE(
             jsonb_agg(
               jsonb_build_object('r', r.id, 'q', r.question_config_id)
               ORDER BY r.id
             ),
             '[]'::jsonb
           )
      INTO v_current_snapshot
      FROM public.aml_responses r
      JOIN public.aml_question_config qc ON qc.id = r.question_config_id
     WHERE r.firm_id = v_profile.firm_id
       AND r.aml_assessment_id = p_aml_assessment_id
       AND r.superseded_at IS NULL
       AND qc.firm_id = v_profile.firm_id
       AND qc.questionnaire_version_id = v_assessment.questionnaire_version_id
       AND qc.is_required = true
       AND qc.is_active = true
       AND (
         qc.client_applicability = 'ALL'
         OR (qc.client_applicability = 'CORPORATE_ONLY'
             AND v_assessment.client_type_snapshot = 'CORPORATE_PARTNERSHIP')
         OR (qc.client_applicability = 'INDIVIDUAL_ONLY'
             AND v_assessment.client_type_snapshot = 'INDIVIDUAL')
       );

    IF v_determination.questionnaire_response_snapshot IS DISTINCT FROM v_current_snapshot THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot APPROVE — questionnaire responses have changed since the risk determination was recorded; record a new risk determination before approving';
    END IF;

    -- Gate 9: All REQUIRED CDD instances completed.
    SELECT COUNT(*) INTO v_required_pend
      FROM public.aml_cdd_requirement_instances ci
     WHERE ci.firm_id = v_profile.firm_id
       AND ci.aml_risk_determination_id = v_determination.id
       AND ci.requirement_mode_snapshot = 'REQUIRED'
       AND ci.completion_status <> 'COMPLETED';
    IF v_required_pend > 0 THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot APPROVE — % REQUIRED CDD requirement(s) not yet completed',
        v_required_pend;
    END IF;

    -- Gate 10: All CONDITIONAL applicability resolved (none in NOT_EVALUATED).
    SELECT COUNT(*) INTO v_cond_unevaled
      FROM public.aml_cdd_requirement_instances ci
     WHERE ci.firm_id = v_profile.firm_id
       AND ci.aml_risk_determination_id = v_determination.id
       AND ci.requirement_mode_snapshot = 'CONDITIONAL'
       AND ci.applicability_status = 'NOT_EVALUATED';
    IF v_cond_unevaled > 0 THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot APPROVE — % CONDITIONAL CDD requirement(s) have unresolved applicability',
        v_cond_unevaled;
    END IF;

    -- Gate 11: All applicable CONDITIONAL CDD completed (APPLIES → COMPLETED).
    SELECT COUNT(*) INTO v_cond_pend
      FROM public.aml_cdd_requirement_instances ci
     WHERE ci.firm_id = v_profile.firm_id
       AND ci.aml_risk_determination_id = v_determination.id
       AND ci.requirement_mode_snapshot = 'CONDITIONAL'
       AND ci.applicability_status = 'APPLIES'
       AND ci.completion_status <> 'COMPLETED';
    IF v_cond_pend > 0 THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot APPROVE — % CONDITIONAL CDD requirement(s) with APPLIES status not yet completed',
        v_cond_pend;
    END IF;

    -- Gate 12: management_approval_attested.
    IF p_management_approval_attested IS NOT TRUE THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot APPROVE — management_approval_attested must be true';
    END IF;

    -- Gate 13: compliance_review_attested.
    IF p_compliance_review_attested IS NOT TRUE THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot APPROVE — compliance_review_attested must be true';
    END IF;

    -- Gate 14: HIGH risk requires senior_mgmt_approval_attested = true.
    IF v_determination.human_category = 'HIGH' AND p_senior_mgmt_approval_attested IS NOT TRUE THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot APPROVE HIGH-risk case — senior_mgmt_approval_attested must be true';
    END IF;

  END IF; -- end APPROVED gates

  -- RETURNED_FOR_REMEDIATION: Requires active assessment + current finalized screening.
  -- No match-resolution, CDD-completion, or attestation gate.
  -- The screening record is required (FK NOT NULL) and must be current and finalized.
  -- Does NOT require: all matches cleared, no CONFIRMED_MATCH, completed CDD,
  -- resolved conditional CDD, or any attestation value.
  -- Causes no automatic downstream action (no rejection, no case closure).
  IF p_decision = 'RETURNED_FOR_REMEDIATION' THEN
    SELECT id INTO v_screening
      FROM public.aml_screening_records
     WHERE firm_id = v_profile.firm_id
       AND aml_assessment_id = p_aml_assessment_id
       AND superseded_at IS NULL
       AND finalized_at IS NOT NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot record RETURNED_FOR_REMEDIATION — no current finalized screening record exists; aml_screening_record_id is required';
    END IF;
  END IF;

  -- ── 8b. R18: Explicit duplicate APPROVED guard ────────────────────────────
  IF p_decision = 'APPROVED' THEN
    IF EXISTS (
      SELECT 1 FROM public.aml_ro_final_decisions rod
       WHERE rod.firm_id = v_profile.firm_id
         AND rod.aml_assessment_id = p_aml_assessment_id
         AND rod.aml_screening_record_id = v_screening.id
         AND rod.aml_risk_determination_id = v_determination.id
         AND rod.decision = 'APPROVED'
    ) THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: an APPROVED decision already exists for this exact screening and determination; supersession required before a new approval';
    END IF;
  END IF;

  -- ── 9. Insert decision ────────────────────────────────────────────────────
  v_new_id := gen_random_uuid();

  INSERT INTO public.aml_ro_final_decisions (
    id,
    firm_id, case_id, aml_assessment_id,
    aml_risk_determination_id,
    aml_screening_record_id,
    decision,
    management_approval_attested,
    compliance_review_attested,
    senior_mgmt_approval_attested,
    ro_actor, decided_at,
    remarks
  ) VALUES (
    v_new_id,
    v_profile.firm_id, v_assessment.case_id, p_aml_assessment_id,
    v_determination.id,
    v_screening.id,
    p_decision,
    COALESCE(p_management_approval_attested, false),
    COALESCE(p_compliance_review_attested, false),
    COALESCE(p_senior_mgmt_approval_attested, false),
    auth.uid(), now(),
    p_remarks
  );

  -- ── 10. Audit event — decision content NOT logged ─────────────────────────
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type,
    entity_type, entity_id, description, new_value
  ) VALUES (
    v_profile.firm_id, v_assessment.case_id, auth.uid(),
    'AML_RO_DECISION_RECORDED',
    'AML_RO_DECISION', v_new_id::TEXT,
    'AML RO decision recorded',
    jsonb_build_object(
      'decision_id',          v_new_id,
      'assessment_id',        p_aml_assessment_id,
      'determination_id',     v_determination.id,
      'screening_record_id',  v_screening.id
      -- decision value, remarks, attestation details NOT included (SENSITIVE)
    )
  );

  RETURN v_new_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_record_aml_ro_final_decision(UUID, TEXT, BOOLEAN, BOOLEAN, BOOLEAN, TEXT)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.fn_record_aml_ro_final_decision(UUID, TEXT, BOOLEAN, BOOLEAN, BOOLEAN, TEXT)
  TO authenticated;


-- ============================================================
-- SECTION 17 — Close direct UPDATE privilege on public.profiles
-- ============================================================
--
-- Migration 001 granted UPDATE on public.profiles to authenticated and created
-- an own-profile UPDATE RLS policy, which was appropriate for the Phase 1 model
-- where no role-management RPCs existed.
--
-- Migration 022 introduces ADMIN-only RPCs for managing effective roles.  Direct
-- UPDATE access to profiles.role, profiles.firm_id, and other security-sensitive
-- columns must therefore be removed from all non-owner principals.
--
-- The legacy Migration 001 RLS policy remains present in the database (it is not
-- dropped here and must not be dropped or modified).  It becomes inert once the
-- underlying UPDATE privilege is revoked.  Any future safe profile-edit operation
-- (display name, preferences, etc.) must use a dedicated narrow RPC; that work
-- is deferred to a later migration.
--
-- Database-owner administrative SQL continues to operate normally.  service_role
-- no longer holds a direct UPDATE privilege on public.profiles; bypassing RLS
-- does not override a missing table-level privilege, so service_role cannot
-- directly UPDATE profiles either.  Any initial provisioning or operational
-- task that requires profile mutation must be performed by the database owner
-- or a future dedicated narrow RPC.
--
-- No column-level UPDATE grants are introduced as a replacement.

REVOKE UPDATE ON TABLE public.profiles
  FROM PUBLIC, anon, authenticated, service_role;


COMMIT;

-- ============================================================
-- END OF MIGRATION 022 — DRAFT / UNACCEPTED
-- ============================================================
--
-- SUMMARY
-- ───────
-- No ENUM additions (RESPONSIBLE_OFFICER added in Migration 021).
--
-- Tables created (4):
--   profile_additional_roles  — historical additional-role grants, partial unique index on active grants
--   case_exceptions           — current exception record, OPEN/RESOLVED, partial unique on active non-manual
--   case_exception_events     — append-only event log, BIGSERIAL seq_no, UPDATE/DELETE rejected
--   case_holds                — one row per hold episode, partial unique index on active holds
--
-- Validation / immutability trigger functions (7, trigger-only):
--   fn_trg_validate_profile_additional_role      — additional-role INSERT/UPDATE invariants
--   fn_trg_prevent_role_duplication_on_primary_change — BEFORE UPDATE on profiles, role-change check
--   fn_trg_validate_case_exception               — INSERT/UPDATE cross-table consistency
--   fn_trg_validate_case_exception_event         — INSERT validation + UPDATE/DELETE rejection
--   fn_trg_validate_case_hold                    — INSERT/UPDATE cross-table consistency
--   fn_trg_enforce_hold_on_case_status           — BEFORE UPDATE on cases, hold-ledger enforcement
--   fn_trg_block_aml_approval_while_held         — BEFORE INSERT on aml_ro_final_decisions, APPROVED gate
--
-- Internal helper (1):
--   fn_profile_has_effective_role(UUID, UUID, user_role) → BOOLEAN
--   SECURITY DEFINER STABLE; REVOKE from PUBLIC, anon, authenticated, service_role
--
-- Write RPCs (8, SECURITY DEFINER):
--   fn_grant_profile_additional_role             — ADMIN; returns grant UUID
--   fn_revoke_profile_additional_role            — ADMIN; returns grant UUID
--   fn_raise_case_exception                      — ADMIN/CO; returns exception UUID
--   fn_add_case_exception_note                   — ADMIN/CO/RM; returns event UUID
--   fn_resolve_case_exception                    — ADMIN/CO; returns exception UUID
--   fn_reopen_case_exception                     — ADMIN/CO; returns exception UUID
--   fn_place_case_on_hold                        — ADMIN/CO; inserts hold then updates case; returns hold UUID
--   fn_release_case_hold                         — ADMIN/CO; closes hold then restores case status; returns hold UUID
--
-- Replacement definition (1):
--   fn_record_aml_ro_final_decision — role check now uses fn_profile_has_effective_role;
--     all other logic, locks, audits, and security properties identical to Migration 021.
--
-- Security model:
--   All 4 tables: AAL2 RESTRICTIVE + same-firm PERMISSIVE SELECT; REVOKE DML from authenticated;
--     REVOKE ALL from anon and service_role; no DML from browser layer
--   public.profiles: REVOKE UPDATE from PUBLIC, anon, authenticated, service_role;
--     Migration 001 own-profile UPDATE policy remains but is inert; future edits via narrow RPC
--   Write RPCs: REVOKE from PUBLIC, anon, service_role; GRANT EXECUTE to authenticated
--   Helper + trigger fns: REVOKE from PUBLIC, anon, authenticated, service_role
--   AAL2: (SELECT (auth.jwt() -> 'aal')::text) IS DISTINCT FROM '"aal2"' — JWT only, no session table
--   Audit: direct INSERT INTO public.audit_events; all sensitive text excluded from payloads
--
-- Compliance holds (unchanged):
--   Q13 HIGH-trigger direction — awaiting TAML Compliance
--   TRUST Section C/D — awaiting TAML Compliance
--   March 2023 Annex D version — awaiting TAML Compliance
--   19+9 CDD labels — regulatory review pending
--   Production security gate — external penetration test required
--
-- Not applied to Supabase.
-- No application UI changed.
-- No real data used.
-- DO NOT APPLY without manual review.
-- ============================================================
