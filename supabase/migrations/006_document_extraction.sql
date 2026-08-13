-- =============================================================================
-- TEN Asset AML Workbench — V1 Phase 2B — Document Extraction & Human Verification
-- Run this in Supabase SQL Editor (Settings → SQL Editor → New query)
--
-- ⚠  DO NOT apply automatically. Review fully before execution.
-- ⚠  Migration 005 must be applied before this migration.
-- ⚠  This is a versioned one-way migration. Do not re-run on a live database.
--
-- REVISION HISTORY (pre-deployment hardening — migration not yet applied)
-- ────────────────────────────────────────────────────────────────────────
-- Rev 2 changes (all within this file; no migration 007):
--   1. DB-level role enforcement in fn_record_extraction (ADMIN/CO/RM)
--      and fn_verify_extracted_field (ADMIN/CO only) — defence-in-depth.
--   2. fn_record_extraction: rejects documents not in 'Uploaded' status.
--   3. fn_verify_extracted_field: rejects CONFIRMED when candidate_value is NULL.
--   4. fn_verify_extracted_field: rejects verification of superseded (non-latest)
--      extraction versions.
--   5. New append-only table: public.document_field_verification_history
--      with RESTRICTIVE AAL2 + PERMISSIVE firm RLS; INSERT-only via
--      fn_verify_extracted_field (SECURITY DEFINER).
-- =============================================================================
--
-- WHAT THIS MIGRATION DOES
-- ────────────────────────
-- 1.  Creates public.document_extractions — versioned extraction records.
-- 2.  Creates public.document_extracted_fields — per-field candidates.
-- 3.  Creates public.document_field_verification_history — append-only
--     evidentiary history of human verification actions (sensitive snapshots).
-- 4.  Enables RLS on all three tables (RESTRICTIVE AAL2 + PERMISSIVE firm).
-- 5.  Privileges: service_role SELECT only; all writes via SECURITY DEFINER fns.
-- 6.  fn_record_extraction — atomic extraction record + field INSERT + audit.
--     Enforces: ADMIN/CO/RM role, document in 'Uploaded' status.
-- 7.  fn_verify_extracted_field — controlled field UPDATE + audit + history INSERT.
--     Enforces: ADMIN/CO role, non-null candidate for CONFIRMED, latest-version only.
-- 8.  Extends fn_log_security_event with Phase 2B security event types.
-- 9.  Re-asserts fn_log_security_event privileges.
--
-- PRIVACY RULES (enforced by function design)
-- ────────────────────────────────────────────
-- • extracted_text may contain personal/confidential information.
--   Stored in document_extractions — NEVER copied into audit_events,
--   security_events, console logs, API responses, or URLs.
-- • candidate_value / verified_value are NEVER stored in audit_events or
--   security_events metadata.
-- • document_field_verification_history.candidate_value_snapshot and
--   verified_value_snapshot ARE sensitive. Never include in audit_events,
--   security_events, console, URL, or toast.
-- • The normal field-list API does NOT expose verification history rows.
--
-- WRITE PATHS
-- ───────────
-- document_extractions:          INSERT only via fn_record_extraction (SECURITY DEFINER)
-- document_extracted_fields:     INSERT only via fn_record_extraction (SECURITY DEFINER)
--                                UPDATE only via fn_verify_extracted_field (SECURITY DEFINER)
-- document_field_verification_history:
--                                INSERT only via fn_verify_extracted_field (SECURITY DEFINER)
-- No role has direct INSERT/UPDATE/DELETE on any of these three tables.
-- =============================================================================


-- =============================================================================
-- SECTION 1: public.document_extractions
-- =============================================================================

CREATE TABLE public.document_extractions (
  id                   UUID        PRIMARY KEY DEFAULT gen_random_uuid(),

  firm_id              UUID        NOT NULL REFERENCES public.firms(id)     ON DELETE RESTRICT,
  case_id              UUID        NOT NULL REFERENCES public.cases(id)     ON DELETE RESTRICT,
  document_id          UUID        NOT NULL REFERENCES public.documents(id) ON DELETE RESTRICT,

  -- Monotonically increasing version per document; never gaps or overwrites
  version              INTEGER     NOT NULL CHECK (version >= 1),

  extraction_status    TEXT        NOT NULL
    CHECK (extraction_status IN ('PENDING', 'PROCESSING', 'EXTRACTED', 'OCR_REQUIRED', 'FAILED')),

  extractor_name       TEXT        NOT NULL
    CHECK (length(extractor_name) > 0 AND length(extractor_name) <= 100),

  extractor_version    TEXT        NULL
    CHECK (extractor_version IS NULL OR length(extractor_version) <= 50),

  page_count           INTEGER     NULL CHECK (page_count IS NULL OR page_count >= 0),
  character_count      INTEGER     NULL CHECK (character_count IS NULL OR character_count >= 0),

  -- ⚠ SENSITIVE: may contain personal/confidential information.
  -- NEVER copy into audit_events, security_events, console logs, or API responses.
  extracted_text       TEXT        NULL,

  failure_code         TEXT        NULL
    CHECK (failure_code IS NULL OR length(failure_code) <= 100),

  failure_message_safe TEXT        NULL
    CHECK (failure_message_safe IS NULL OR length(failure_message_safe) <= 500),

  created_by           UUID        NOT NULL REFERENCES public.profiles(id)  ON DELETE RESTRICT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at         TIMESTAMPTZ NULL,

  UNIQUE (document_id, version)
);

CREATE INDEX document_extractions_document_id_idx ON public.document_extractions (document_id, version DESC);
CREATE INDEX document_extractions_firm_id_idx     ON public.document_extractions (firm_id, case_id);

COMMENT ON COLUMN public.document_extractions.extracted_text IS
  'RAW extracted text. SENSITIVE: may contain PII. Never copy to audit_events, security_events, or API responses.';


-- =============================================================================
-- SECTION 2: public.document_extracted_fields
-- =============================================================================

CREATE TABLE public.document_extracted_fields (
  id                   UUID        PRIMARY KEY DEFAULT gen_random_uuid(),

  firm_id              UUID        NOT NULL REFERENCES public.firms(id)                 ON DELETE RESTRICT,
  case_id              UUID        NOT NULL REFERENCES public.cases(id)                 ON DELETE RESTRICT,
  document_id          UUID        NOT NULL REFERENCES public.documents(id)             ON DELETE RESTRICT,
  extraction_id        UUID        NOT NULL REFERENCES public.document_extractions(id)  ON DELETE RESTRICT,

  field_name           TEXT        NOT NULL
    CHECK (length(field_name) > 0 AND length(field_name) <= 100),

  -- ⚠ SENSITIVE — NEVER copy into audit_events or security_events
  candidate_value      TEXT        NULL,
  normalized_value     TEXT        NULL,

  -- Confidence: 0–1 heuristic score (labeled=0.85, context=0.65, loose=0.45)
  confidence           NUMERIC(4,2) NULL CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),

  source_page          INTEGER      NULL CHECK (source_page IS NULL OR source_page >= 1),
  source_snippet       TEXT         NULL
    CHECK (source_snippet IS NULL OR length(source_snippet) <= 200),

  verification_status  TEXT         NOT NULL DEFAULT 'PENDING'
    CHECK (verification_status IN ('PENDING','CONFIRMED','CORRECTED','REJECTED','NOT_APPLICABLE')),

  -- ⚠ SENSITIVE — NEVER copy into audit_events or security_events
  verified_value       TEXT         NULL,
  verified_by          UUID         NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  verified_at          TIMESTAMPTZ  NULL,

  created_at           TIMESTAMPTZ  NOT NULL DEFAULT now(),

  CONSTRAINT chk_verified_consistency
    CHECK (
      (verified_by IS NULL AND verified_at IS NULL)
      OR
      (verified_by IS NOT NULL AND verified_at IS NOT NULL)
    )
);

CREATE INDEX document_extracted_fields_extraction_id_idx ON public.document_extracted_fields (extraction_id);
CREATE INDEX document_extracted_fields_document_id_idx   ON public.document_extracted_fields (document_id);
CREATE INDEX document_extracted_fields_firm_id_idx       ON public.document_extracted_fields (firm_id, case_id);

COMMENT ON COLUMN public.document_extracted_fields.candidate_value IS
  'Machine-extracted candidate. SENSITIVE. Never copy to audit_events or security_events.';
COMMENT ON COLUMN public.document_extracted_fields.verified_value IS
  'Human-corrected value. SENSITIVE. Never copy to audit_events or security_events.';


-- =============================================================================
-- SECTION 3: public.document_field_verification_history
-- =============================================================================
--
-- PURPOSE
-- ───────
-- Preserves the protected, append-only evidentiary record of human verification
-- decisions. audit_events deliberately contains no sensitive values; this table
-- fills that gap for compliance review under controlled access (AAL2 + same firm).
--
-- APPEND-ONLY CONTRACT
-- ────────────────────
-- • No application role has UPDATE or DELETE on this table.
-- • No application role has direct INSERT — the only write path is
--   fn_verify_extracted_field (SECURITY DEFINER).
-- • Rows written here are permanent. A subsequent re-verification of the same
--   field (after a re-process) produces a new row — never overwrites an old one.
--
-- SNAPSHOT VALUES
-- ───────────────
-- candidate_value_snapshot / verified_value_snapshot are SENSITIVE.
-- NEVER include in audit_events, security_events, console, URL, or toast.
-- The normal GET /api/documents/[id]/extractions endpoint does NOT return these rows.
--
-- SNAPSHOT LOGIC (enforced inside fn_verify_extracted_field):
--   CONFIRMED:      candidate_value_snapshot = existing candidate_value
--                   verified_value_snapshot  = existing candidate_value
--   CORRECTED:      candidate_value_snapshot = existing candidate_value
--                   verified_value_snapshot  = human corrected value (trimmed)
--   REJECTED:       candidate_value_snapshot = existing candidate_value
--                   verified_value_snapshot  = NULL
--   NOT_APPLICABLE: candidate_value_snapshot = existing candidate_value
--                   verified_value_snapshot  = NULL

CREATE TABLE public.document_field_verification_history (
  id                        UUID        PRIMARY KEY DEFAULT gen_random_uuid(),

  firm_id                   UUID        NOT NULL REFERENCES public.firms(id)                    ON DELETE RESTRICT,
  case_id                   UUID        NOT NULL REFERENCES public.cases(id)                    ON DELETE RESTRICT,
  document_id               UUID        NOT NULL REFERENCES public.documents(id)                ON DELETE RESTRICT,
  extraction_id             UUID        NOT NULL REFERENCES public.document_extractions(id)     ON DELETE RESTRICT,
  field_id                  UUID        NOT NULL REFERENCES public.document_extracted_fields(id) ON DELETE RESTRICT,

  verification_action       TEXT        NOT NULL
    CHECK (verification_action IN ('CONFIRMED', 'CORRECTED', 'REJECTED', 'NOT_APPLICABLE')),

  -- ⚠ SENSITIVE snapshot values
  -- NEVER include in audit_events, security_events, console, URL, or toast
  candidate_value_snapshot  TEXT        NULL,
  verified_value_snapshot   TEXT        NULL,

  verified_by               UUID        NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  verified_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX dfvh_field_id_idx    ON public.document_field_verification_history (field_id, verified_at DESC);
CREATE INDEX dfvh_document_id_idx ON public.document_field_verification_history (document_id, verified_at DESC);
CREATE INDEX dfvh_firm_id_idx     ON public.document_field_verification_history (firm_id, case_id);

COMMENT ON TABLE public.document_field_verification_history IS
  'Append-only evidentiary record of human verification decisions. Sensitive: snapshot values never in audit/security logs.';
COMMENT ON COLUMN public.document_field_verification_history.candidate_value_snapshot IS
  'SENSITIVE snapshot. Never include in audit_events, security_events, console, URLs, or toast messages.';
COMMENT ON COLUMN public.document_field_verification_history.verified_value_snapshot IS
  'SENSITIVE snapshot. Never include in audit_events, security_events, console, URLs, or toast messages.';


-- =============================================================================
-- SECTION 4: Row Level Security — document_extractions
-- =============================================================================

ALTER TABLE public.document_extractions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.document_extractions FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.document_extractions TO service_role;
GRANT SELECT ON public.document_extractions TO authenticated;

-- RESTRICTIVE: AAL2 required at DB level (ANDed with all permissive policies)
CREATE POLICY "extractions_require_aal2"
  ON public.document_extractions
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT auth.jwt()->>'aal') = 'aal2');

-- PERMISSIVE: firm membership + active profile
CREATE POLICY "extractions_select_firm_members"
  ON public.document_extractions
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
       WHERE p.id = auth.uid() AND p.is_active = true
    )
  );


-- =============================================================================
-- SECTION 5: Row Level Security — document_extracted_fields
-- =============================================================================

ALTER TABLE public.document_extracted_fields ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.document_extracted_fields FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.document_extracted_fields TO service_role;
GRANT SELECT ON public.document_extracted_fields TO authenticated;

CREATE POLICY "extracted_fields_require_aal2"
  ON public.document_extracted_fields
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT auth.jwt()->>'aal') = 'aal2');

CREATE POLICY "extracted_fields_select_firm_members"
  ON public.document_extracted_fields
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
       WHERE p.id = auth.uid() AND p.is_active = true
    )
  );


-- =============================================================================
-- SECTION 6: Row Level Security — document_field_verification_history
-- =============================================================================

ALTER TABLE public.document_field_verification_history ENABLE ROW LEVEL SECURITY;

-- Lock down all access paths — no direct writes from any role
REVOKE ALL ON TABLE public.document_field_verification_history
  FROM PUBLIC, anon, authenticated, service_role;

-- service_role may SELECT (for admin queries / compliance review tools)
-- All INSERTs go through fn_verify_extracted_field (SECURITY DEFINER)
GRANT SELECT ON public.document_field_verification_history TO service_role;
GRANT SELECT ON public.document_field_verification_history TO authenticated;

-- RESTRICTIVE: AAL2 required
CREATE POLICY "dfvh_require_aal2"
  ON public.document_field_verification_history
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT auth.jwt()->>'aal') = 'aal2');

-- PERMISSIVE: same firm + active profile
CREATE POLICY "dfvh_select_firm_members"
  ON public.document_field_verification_history
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
       WHERE p.id = auth.uid() AND p.is_active = true
    )
  );


-- =============================================================================
-- SECTION 7: fn_record_extraction — SECURITY DEFINER
-- =============================================================================
--
-- HARDENING (Rev 2):
--   • DB-level role check: ADMIN / COMPLIANCE_OFFICER / RELATIONSHIP_MANAGER only.
--     Rejects VIEWER and any unknown role. The API route role check is retained;
--     this is defence-in-depth.
--   • Document status check: requires document.status = 'Uploaded'.
--     Prevents processing of incomplete or unfinalized documents.
--
-- (All other behaviour from Rev 1 is unchanged.)

CREATE OR REPLACE FUNCTION public.fn_record_extraction(
  p_document_id           UUID,
  p_user_id               UUID,
  p_firm_id               UUID,
  p_case_id               UUID,
  p_extractor_name        TEXT,
  p_extractor_version     TEXT,
  p_extraction_status     TEXT,
  p_page_count            INTEGER,
  p_character_count       INTEGER,
  p_extracted_text        TEXT,     -- stored in DB; NEVER reflected in return value
  p_failure_code          TEXT,
  p_failure_message_safe  TEXT,
  p_fields                JSONB     -- array of field objects (may be empty or null)
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_allowed_statuses  TEXT[] := ARRAY['PENDING','PROCESSING','EXTRACTED','OCR_REQUIRED','FAILED'];
  v_allowed_roles     TEXT[] := ARRAY['ADMIN','COMPLIANCE_OFFICER','RELATIONSHIP_MANAGER'];
  v_extraction_id     UUID;
  v_version           INTEGER;
  v_document_type     TEXT;
  v_document_status   TEXT;
  v_profile_active    BOOLEAN;
  v_profile_firm      UUID;
  v_user_role         TEXT;
BEGIN
  -- ── Validate required identity params ─────────────────────────────────────
  IF p_document_id IS NULL OR p_user_id IS NULL OR p_firm_id IS NULL OR p_case_id IS NULL THEN
    RAISE EXCEPTION 'fn_record_extraction: document_id, user_id, firm_id, case_id are all required';
  END IF;

  -- ── Validate extraction_status ─────────────────────────────────────────────
  IF p_extraction_status IS NULL OR NOT (p_extraction_status = ANY(v_allowed_statuses)) THEN
    RAISE EXCEPTION 'fn_record_extraction: invalid extraction_status ''%''', p_extraction_status;
  END IF;

  -- ── Validate caller profile: active, correct firm, and permitted role ──────
  -- DB-level role enforcement — defence-in-depth alongside the API route check.
  -- Rejects VIEWER and any role not explicitly in the allow-list.
  SELECT is_active, firm_id, role
    INTO v_profile_active, v_profile_firm, v_user_role
    FROM public.profiles
   WHERE id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_record_extraction: no profile found for user_id %', p_user_id;
  END IF;
  IF v_profile_active IS NOT TRUE THEN
    RAISE EXCEPTION 'fn_record_extraction: profile for user_id % is inactive', p_user_id;
  END IF;
  IF v_profile_firm IS DISTINCT FROM p_firm_id THEN
    RAISE EXCEPTION 'fn_record_extraction: firm_id mismatch for user_id %', p_user_id;
  END IF;
  -- Role check — DB-level
  IF v_user_role IS NULL OR NOT (v_user_role = ANY(v_allowed_roles)) THEN
    RAISE EXCEPTION
      'fn_record_extraction: role ''%'' is not permitted to process documents. '
      'Allowed: ADMIN, COMPLIANCE_OFFICER, RELATIONSHIP_MANAGER', v_user_role;
  END IF;

  -- ── Validate document: firm + case ownership and eligible status ───────────
  -- document.status must be 'Uploaded' — do not process incomplete/unfinalized docs.
  SELECT d.document_type, d.status
    INTO v_document_type, v_document_status
    FROM public.documents d
   WHERE d.id      = p_document_id
     AND d.firm_id = p_firm_id
     AND d.case_id = p_case_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION
      'fn_record_extraction: document % not found for firm %/case %',
      p_document_id, p_firm_id, p_case_id;
  END IF;
  IF v_document_status IS DISTINCT FROM 'Uploaded' THEN
    RAISE EXCEPTION
      'fn_record_extraction: document % must be in ''Uploaded'' status to be processed '
      '(current status: ''%''). Re-upload the document or contact an administrator.',
      p_document_id, v_document_status;
  END IF;

  -- ── Compute next version with advisory lock ────────────────────────────────
  -- Serialises concurrent process calls for the same document.
  -- Lock key namespace: 0xAE2B (arbitrary reserved namespace for this workbench).
  PERFORM pg_advisory_xact_lock(
    0xAE2B::BIGINT << 32 | (('x' || right(p_document_id::TEXT, 8))::BIT(32)::BIGINT)
  );

  SELECT COALESCE(MAX(version), 0) + 1
    INTO v_version
    FROM public.document_extractions
   WHERE document_id = p_document_id;

  -- ── Insert extraction record ───────────────────────────────────────────────
  INSERT INTO public.document_extractions (
    firm_id, case_id, document_id, version,
    extraction_status, extractor_name, extractor_version,
    page_count, character_count, extracted_text,
    failure_code, failure_message_safe,
    created_by, completed_at
  ) VALUES (
    p_firm_id, p_case_id, p_document_id, v_version,
    p_extraction_status, p_extractor_name, p_extractor_version,
    p_page_count, p_character_count, p_extracted_text,
    p_failure_code, p_failure_message_safe,
    p_user_id,
    CASE WHEN p_extraction_status IN ('EXTRACTED', 'OCR_REQUIRED', 'FAILED')
         THEN now() ELSE NULL END
  )
  RETURNING id INTO v_extraction_id;

  -- ── Batch-insert candidate fields ─────────────────────────────────────────
  IF p_extraction_status = 'EXTRACTED'
     AND p_fields IS NOT NULL
     AND jsonb_typeof(p_fields) = 'array'
     AND jsonb_array_length(p_fields) > 0
  THEN
    INSERT INTO public.document_extracted_fields (
      firm_id, case_id, document_id, extraction_id,
      field_name, candidate_value, normalized_value,
      confidence, source_page, source_snippet,
      verification_status
    )
    SELECT
      p_firm_id, p_case_id, p_document_id, v_extraction_id,
      left(nullif(trim(f->>'field_name'), ''), 100),
      nullif(trim(coalesce(f->>'candidate_value', '')), ''),
      nullif(trim(coalesce(f->>'normalized_value', '')), ''),
      CASE
        WHEN (f->>'confidence') IS NOT NULL
         AND (f->>'confidence')::NUMERIC >= 0
         AND (f->>'confidence')::NUMERIC <= 1
        THEN (f->>'confidence')::NUMERIC
        ELSE NULL
      END,
      CASE
        WHEN (f->>'source_page') IS NOT NULL
         AND (f->>'source_page')::INTEGER >= 1
        THEN (f->>'source_page')::INTEGER
        ELSE NULL
      END,
      left(nullif(trim(coalesce(f->>'source_snippet', '')), ''), 200),
      'PENDING'
    FROM jsonb_array_elements(p_fields) AS f
    WHERE nullif(trim(coalesce(f->>'field_name', '')), '') IS NOT NULL;
  END IF;

  -- ── Write privacy-safe DOCUMENT_PROCESSED audit event ─────────────────────
  -- MUST NOT contain: extracted_text, candidate_value, original_filename,
  -- storage_path, sha256, or any PII from the document.
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id,
    event_type, entity_type, entity_id,
    description, new_value
  ) VALUES (
    p_firm_id, p_case_id, p_user_id,
    'DOCUMENT_PROCESSED', 'DOCUMENT', p_document_id,
    'Document processed: ' || v_document_type,
    jsonb_build_object(
      'document_id',       p_document_id,
      'document_type',     v_document_type,
      'extraction_id',     v_extraction_id,
      'version',           v_version,
      'extraction_status', p_extraction_status
    )
  );

  -- ── Return extraction id + version only (no extracted_text) ───────────────
  RETURN jsonb_build_object(
    'extraction_id', v_extraction_id,
    'version',       v_version
  );
END;
$$;

REVOKE EXECUTE
  ON FUNCTION public.fn_record_extraction(UUID,UUID,UUID,UUID,TEXT,TEXT,TEXT,INTEGER,INTEGER,TEXT,TEXT,TEXT,JSONB)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE
  ON FUNCTION public.fn_record_extraction(UUID,UUID,UUID,UUID,TEXT,TEXT,TEXT,INTEGER,INTEGER,TEXT,TEXT,TEXT,JSONB)
  TO service_role;


-- =============================================================================
-- SECTION 8: fn_verify_extracted_field — SECURITY DEFINER
-- =============================================================================
--
-- HARDENING (Rev 2):
--
--   1. DB-level role check: ADMIN / COMPLIANCE_OFFICER only.
--      Rejects RELATIONSHIP_MANAGER, VIEWER, and any unknown role.
--      The API route role check is retained; this is defence-in-depth.
--
--   2. NULL-candidate CONFIRMED rejection:
--      If candidate_value IS NULL or trim(candidate_value) = '' and the requested
--      action is CONFIRMED, raises a safe exception. A field with no machine
--      candidate cannot be CONFIRMED. Use CORRECTED, REJECTED, or NOT_APPLICABLE.
--
--   3. Stale-extraction rejection:
--      Verifies that the field's extraction_id is the MAX(version) extraction for
--      that document. Rejects with a safe error if the field belongs to a
--      superseded version. Historical versions remain readable via RLS/history;
--      only newly-requested verification of stale fields is blocked.
--
--   4. Append-only verification history:
--      Before updating the field, atomically INSERTs a row into
--      document_field_verification_history capturing candidate_value_snapshot and
--      verified_value_snapshot. This is the evidentiary record; audit_events
--      continues to contain only privacy-safe IDs and the verification action.
--
-- ATOMIC SEQUENCE (within single transaction):
--   a. Validate user / firm / active / role
--   b. Load field + candidate_value; validate firm ownership
--   c. Validate latest extraction (stale-version check)
--   d. Validate verification_status; enforce null-candidate rule
--   e. INSERT document_field_verification_history (snapshot)
--   f. UPDATE document_extracted_fields (current state)
--   g. INSERT privacy-safe audit_events row
--   h. Return updated field JSONB
--
-- EXECUTE granted to service_role only.

CREATE OR REPLACE FUNCTION public.fn_verify_extracted_field(
  p_field_id            UUID,
  p_user_id             UUID,
  p_firm_id             UUID,
  p_verification_status TEXT,
  p_verified_value      TEXT    -- required for CORRECTED; NULL for others
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_allowed_statuses    TEXT[] := ARRAY['CONFIRMED','CORRECTED','REJECTED','NOT_APPLICABLE'];
  v_allowed_roles       TEXT[] := ARRAY['ADMIN','COMPLIANCE_OFFICER'];
  v_profile_active      BOOLEAN;
  v_profile_firm        UUID;
  v_user_role           TEXT;
  v_field               RECORD;
  v_doc_type            TEXT;
  v_candidate_value     TEXT;
  v_latest_extraction_id UUID;
  v_verified_value_trim TEXT;
  v_audit_event_type    TEXT;
  v_snapshot_verified   TEXT;
BEGIN
  -- ── a. Validate verification_status ───────────────────────────────────────
  IF p_verification_status IS NULL OR NOT (p_verification_status = ANY(v_allowed_statuses)) THEN
    RAISE EXCEPTION
      'fn_verify_extracted_field: invalid verification_status ''%''. Allowed: %',
      p_verification_status, array_to_string(v_allowed_statuses, ', ');
  END IF;

  -- ── a. Validate required identity params ──────────────────────────────────
  IF p_field_id IS NULL OR p_user_id IS NULL OR p_firm_id IS NULL THEN
    RAISE EXCEPTION 'fn_verify_extracted_field: field_id, user_id, firm_id are all required';
  END IF;

  -- ── a. Validate caller profile: active, correct firm, and permitted role ───
  -- DB-level role enforcement — defence-in-depth alongside the API route check.
  -- Rejects RELATIONSHIP_MANAGER, VIEWER, and any unknown role.
  SELECT is_active, firm_id, role
    INTO v_profile_active, v_profile_firm, v_user_role
    FROM public.profiles
   WHERE id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_verify_extracted_field: no profile found for user_id %', p_user_id;
  END IF;
  IF v_profile_active IS NOT TRUE THEN
    RAISE EXCEPTION 'fn_verify_extracted_field: profile for user_id % is inactive', p_user_id;
  END IF;
  IF v_profile_firm IS DISTINCT FROM p_firm_id THEN
    RAISE EXCEPTION 'fn_verify_extracted_field: firm_id mismatch for user_id %', p_user_id;
  END IF;
  -- Role check — DB-level
  IF v_user_role IS NULL OR NOT (v_user_role = ANY(v_allowed_roles)) THEN
    RAISE EXCEPTION
      'fn_verify_extracted_field: role ''%'' is not permitted to verify extracted fields. '
      'Allowed: ADMIN, COMPLIANCE_OFFICER', v_user_role;
  END IF;

  -- ── b. Load field, candidate_value, and verify firm ownership ─────────────
  SELECT f.id, f.firm_id, f.case_id, f.document_id, f.extraction_id, f.field_name,
         f.candidate_value
    INTO v_field
    FROM public.document_extracted_fields f
   WHERE f.id = p_field_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_verify_extracted_field: field % not found', p_field_id;
  END IF;
  IF v_field.firm_id IS DISTINCT FROM p_firm_id THEN
    RAISE EXCEPTION 'fn_verify_extracted_field: firm_id mismatch for field %', p_field_id;
  END IF;

  v_candidate_value := v_field.candidate_value;

  -- ── c. Stale-extraction check ─────────────────────────────────────────────
  -- The field's extraction_id must belong to the latest (MAX version) extraction
  -- for this document. Verification of superseded extraction versions is rejected.
  -- Historical versions remain fully readable via RLS; only new verification is blocked.
  SELECT e.id
    INTO v_latest_extraction_id
    FROM public.document_extractions e
   WHERE e.document_id = v_field.document_id
   ORDER BY e.version DESC
   LIMIT 1;

  IF v_field.extraction_id IS DISTINCT FROM v_latest_extraction_id THEN
    RAISE EXCEPTION
      'fn_verify_extracted_field: field % belongs to a superseded extraction version. '
      'Only fields from the latest extraction version may be verified. '
      'Reprocess the document to create a new extraction, then verify its fields.',
      p_field_id;
  END IF;

  -- ── d. CORRECTED: trim and require non-empty verified_value ───────────────
  IF p_verification_status = 'CORRECTED' THEN
    v_verified_value_trim := trim(coalesce(p_verified_value, ''));
    IF v_verified_value_trim = '' THEN
      RAISE EXCEPTION
        'fn_verify_extracted_field: verified_value is required and must be non-empty for CORRECTED status';
    END IF;
  END IF;

  -- ── d. CONFIRMED: reject if candidate_value is null or blank ──────────────
  -- A field with no machine-extracted candidate cannot be CONFIRMED.
  -- Use CORRECTED with an explicit value, REJECTED, or NOT_APPLICABLE instead.
  IF p_verification_status = 'CONFIRMED' THEN
    IF v_candidate_value IS NULL OR trim(v_candidate_value) = '' THEN
      RAISE EXCEPTION
        'fn_verify_extracted_field: cannot CONFIRM field % because it has no machine-extracted '
        'candidate value. Use CORRECTED with an explicit value, REJECTED, or NOT_APPLICABLE.',
        p_field_id;
    END IF;
  END IF;

  -- ── Determine snapshot verified_value and audit event type ────────────────
  v_snapshot_verified := CASE p_verification_status
    WHEN 'CONFIRMED' THEN v_candidate_value           -- confirmation = candidate is correct
    WHEN 'CORRECTED' THEN v_verified_value_trim       -- corrected = human-supplied value
    ELSE NULL                                          -- REJECTED / NOT_APPLICABLE = no value
  END;

  v_audit_event_type := CASE p_verification_status
    WHEN 'CONFIRMED'      THEN 'DOCUMENT_FIELD_CONFIRMED'
    WHEN 'CORRECTED'      THEN 'DOCUMENT_FIELD_CORRECTED'
    WHEN 'REJECTED'       THEN 'DOCUMENT_FIELD_REJECTED'
    WHEN 'NOT_APPLICABLE' THEN 'DOCUMENT_FIELD_REJECTED'  -- same bucket; action field distinguishes
    ELSE                       'DOCUMENT_FIELD_REJECTED'
  END;

  -- ── Fetch document_type for audit description ──────────────────────────────
  SELECT document_type INTO v_doc_type
    FROM public.documents WHERE id = v_field.document_id;

  -- ── e. INSERT append-only verification history (sensitive snapshots) ───────
  -- This row is the permanent evidentiary record. It is never updated or deleted.
  -- NEVER include snapshot values in audit_events, security_events, or logs.
  INSERT INTO public.document_field_verification_history (
    firm_id, case_id, document_id, extraction_id, field_id,
    verification_action,
    candidate_value_snapshot,   -- sensitive: current candidate before any change
    verified_value_snapshot,    -- sensitive: value accepted/corrected by the human
    verified_by
  ) VALUES (
    p_firm_id, v_field.case_id, v_field.document_id, v_field.extraction_id, p_field_id,
    p_verification_status,
    v_candidate_value,         -- always snapshot the original candidate as-is
    v_snapshot_verified,       -- see CASE above
    p_user_id
  );

  -- ── f. UPDATE current field state ─────────────────────────────────────────
  UPDATE public.document_extracted_fields
     SET verification_status = p_verification_status,
         verified_value       = v_snapshot_verified,
         verified_by          = p_user_id,
         verified_at          = now()
   WHERE id = p_field_id;

  -- ── g. Write privacy-safe audit event ─────────────────────────────────────
  -- MUST NOT contain: candidate_value, verified_value, extracted_text,
  -- original_filename, storage_path, sha256, or any PII.
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id,
    event_type, entity_type, entity_id,
    description, new_value
  ) VALUES (
    p_firm_id, v_field.case_id, p_user_id,
    v_audit_event_type, 'DOCUMENT', v_field.document_id,
    'Document field ' || lower(p_verification_status) || ': ' || v_field.field_name,
    jsonb_build_object(
      'document_id',         v_field.document_id,
      'document_type',       coalesce(v_doc_type, 'Unknown'),
      'extraction_id',       v_field.extraction_id,
      'field_name',          v_field.field_name,
      'verification_action', p_verification_status
      -- intentionally omitting: candidate_value, verified_value, any extracted content
    )
  );

  -- ── h. Return updated field ────────────────────────────────────────────────
  RETURN (
    SELECT to_jsonb(f)
    FROM public.document_extracted_fields f
    WHERE f.id = p_field_id
  );
END;
$$;

REVOKE EXECUTE
  ON FUNCTION public.fn_verify_extracted_field(UUID, UUID, UUID, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE
  ON FUNCTION public.fn_verify_extracted_field(UUID, UUID, UUID, TEXT, TEXT)
  TO service_role;


-- =============================================================================
-- SECTION 9: Extend fn_log_security_event — Phase 2B extraction events
-- =============================================================================
--
-- Full CREATE OR REPLACE. Signature unchanged: (UUID, UUID, TEXT, UUID, JSONB).
-- Adds: DOCUMENT_PROCESSING_COMPLETED, DOCUMENT_PROCESSING_FAILED.
-- All other event types are unchanged from migration 005.

CREATE OR REPLACE FUNCTION public.fn_log_security_event(
  p_user_id    UUID,
  p_firm_id    UUID,
  p_event_type TEXT,
  p_case_id    UUID  DEFAULT NULL,
  p_metadata   JSONB DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_allowed_types TEXT[] := ARRAY[
    'PRIMARY_AUTH_SUCCESS', 'LOGIN_SUCCESS', 'MFA_ENROLLED', 'MFA_VERIFIED',
    'MFA_FAILURE', 'LOGOUT', 'CASE_VIEWED', 'PERMISSION_DENIED', 'SESSION_EXPIRED',
    'DOCUMENT_UPLOADED', 'DOCUMENT_VIEWED', 'DOCUMENT_DOWNLOADED',
    'DOCUMENT_UPLOAD_REJECTED',
    'DOCUMENT_PROCESSING_COMPLETED', 'DOCUMENT_PROCESSING_FAILED'
  ];
  v_allowed_reason_codes TEXT[] := ARRAY[
    'INVALID_MIME', 'INVALID_EXTENSION', 'INVALID_SIGNATURE',
    'FILE_TOO_LARGE', 'ZERO_BYTE_FILE', 'INTENT_EXPIRED',
    'HASH_FAILED', 'FINALIZATION_FAILED'
  ];
  v_profile_active  BOOLEAN;
  v_profile_firm    UUID;
  v_resource_type   TEXT;
  v_success         BOOLEAN;
  v_resource_id     TEXT;
  v_document_id     UUID;
  v_extraction_id   UUID;
  v_reason_code     TEXT;
  v_ext_status      TEXT;
  v_failure_code    TEXT;
  v_stored_metadata JSONB;
BEGIN
  -- ── Whitelist check ────────────────────────────────────────────────────────
  IF p_event_type IS NULL OR NOT (p_event_type = ANY(v_allowed_types)) THEN
    RAISE EXCEPTION 'fn_log_security_event: unsupported event_type ''%''', p_event_type;
  END IF;

  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'fn_log_security_event: p_user_id is required';
  END IF;
  IF p_firm_id IS NULL THEN
    RAISE EXCEPTION 'fn_log_security_event: p_firm_id is required';
  END IF;

  SELECT is_active, firm_id INTO v_profile_active, v_profile_firm
    FROM public.profiles WHERE id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_log_security_event: no profile for user_id %', p_user_id;
  END IF;
  IF v_profile_active IS NOT TRUE THEN
    RAISE EXCEPTION 'fn_log_security_event: profile for user_id % is inactive', p_user_id;
  END IF;
  IF v_profile_firm IS DISTINCT FROM p_firm_id THEN
    RAISE EXCEPTION 'fn_log_security_event: firm_id mismatch for user_id %', p_user_id;
  END IF;

  CASE p_event_type

    WHEN 'CASE_VIEWED' THEN
      IF p_case_id IS NULL THEN
        RAISE EXCEPTION 'fn_log_security_event: CASE_VIEWED requires p_case_id';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.cases WHERE id = p_case_id AND firm_id = p_firm_id) THEN
        RAISE EXCEPTION 'fn_log_security_event: case % not in firm %', p_case_id, p_firm_id;
      END IF;
      v_resource_type := 'CASE'; v_resource_id := p_case_id::TEXT;
      v_success := TRUE; v_stored_metadata := p_metadata;

    WHEN 'MFA_VERIFIED' THEN
      IF p_case_id IS NOT NULL THEN
        RAISE EXCEPTION 'fn_log_security_event: MFA_VERIFIED must not include a case_id';
      END IF;
      v_resource_type := 'AUTH'; v_resource_id := NULL;
      v_success := TRUE; v_stored_metadata := p_metadata;

    WHEN 'MFA_FAILURE' THEN
      v_resource_type := 'AUTH'; v_resource_id := NULL;
      v_success := FALSE; v_stored_metadata := p_metadata;

    WHEN 'MFA_ENROLLED' THEN
      v_resource_type := 'AUTH'; v_resource_id := NULL;
      v_success := TRUE; v_stored_metadata := p_metadata;

    WHEN 'PRIMARY_AUTH_SUCCESS' THEN
      IF p_case_id IS NOT NULL THEN
        RAISE EXCEPTION 'fn_log_security_event: PRIMARY_AUTH_SUCCESS must not include a case_id';
      END IF;
      v_resource_type := 'AUTH'; v_resource_id := NULL;
      v_success := TRUE; v_stored_metadata := p_metadata;

    WHEN 'LOGIN_SUCCESS' THEN
      IF p_case_id IS NOT NULL THEN
        RAISE EXCEPTION 'fn_log_security_event: LOGIN_SUCCESS must not include a case_id';
      END IF;
      v_resource_type := 'AUTH'; v_resource_id := NULL;
      v_success := TRUE; v_stored_metadata := p_metadata;

    WHEN 'LOGOUT' THEN
      IF p_case_id IS NOT NULL THEN
        RAISE EXCEPTION 'fn_log_security_event: LOGOUT must not include a case_id';
      END IF;
      v_resource_type := 'AUTH'; v_resource_id := NULL;
      v_success := TRUE; v_stored_metadata := p_metadata;

    WHEN 'PERMISSION_DENIED' THEN
      v_resource_type := 'AUTH'; v_resource_id := NULL;
      v_success := FALSE; v_stored_metadata := p_metadata;

    WHEN 'SESSION_EXPIRED' THEN
      v_resource_type := 'AUTH'; v_resource_id := NULL;
      v_success := FALSE; v_stored_metadata := p_metadata;

    WHEN 'DOCUMENT_UPLOADED', 'DOCUMENT_VIEWED', 'DOCUMENT_DOWNLOADED' THEN
      IF p_case_id IS NULL THEN
        RAISE EXCEPTION 'fn_log_security_event: % requires p_case_id', p_event_type;
      END IF;
      IF p_metadata IS NULL OR (p_metadata->>'document_id') IS NULL THEN
        RAISE EXCEPTION 'fn_log_security_event: % requires p_metadata.document_id', p_event_type;
      END IF;
      BEGIN
        v_document_id := (p_metadata->>'document_id')::UUID;
      EXCEPTION WHEN others THEN
        RAISE EXCEPTION 'fn_log_security_event: p_metadata.document_id is not a valid UUID';
      END;
      IF NOT EXISTS (
        SELECT 1 FROM public.documents d
         WHERE d.id = v_document_id AND d.firm_id = p_firm_id AND d.case_id = p_case_id
      ) THEN
        RAISE EXCEPTION
          'fn_log_security_event: document % not found for firm %/case %',
          v_document_id, p_firm_id, p_case_id;
      END IF;
      v_resource_type := 'DOCUMENT'; v_resource_id := v_document_id::TEXT;
      v_success := TRUE;
      IF p_event_type = 'DOCUMENT_UPLOADED' THEN
        v_stored_metadata := jsonb_build_object('document_id', v_document_id);
      ELSE
        v_stored_metadata := jsonb_build_object('document_id', v_document_id, 'access_granted', TRUE);
      END IF;

    WHEN 'DOCUMENT_UPLOAD_REJECTED' THEN
      IF p_case_id IS NULL THEN
        RAISE EXCEPTION 'fn_log_security_event: DOCUMENT_UPLOAD_REJECTED requires p_case_id';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.cases WHERE id = p_case_id AND firm_id = p_firm_id) THEN
        RAISE EXCEPTION 'fn_log_security_event: case % not in firm %', p_case_id, p_firm_id;
      END IF;
      v_reason_code := COALESCE(p_metadata->>'reason_code', '');
      IF NOT (v_reason_code = ANY(v_allowed_reason_codes)) THEN v_reason_code := 'UNKNOWN'; END IF;
      v_resource_type := 'DOCUMENT'; v_resource_id := p_case_id::TEXT;
      v_success := FALSE;
      v_stored_metadata := jsonb_build_object('reason_code', v_reason_code);

    WHEN 'DOCUMENT_PROCESSING_COMPLETED', 'DOCUMENT_PROCESSING_FAILED' THEN
      IF p_case_id IS NULL THEN
        RAISE EXCEPTION 'fn_log_security_event: % requires p_case_id', p_event_type;
      END IF;
      IF p_metadata IS NULL OR (p_metadata->>'document_id') IS NULL THEN
        RAISE EXCEPTION 'fn_log_security_event: % requires p_metadata.document_id', p_event_type;
      END IF;
      BEGIN
        v_document_id := (p_metadata->>'document_id')::UUID;
      EXCEPTION WHEN others THEN
        RAISE EXCEPTION 'fn_log_security_event: p_metadata.document_id is not a valid UUID';
      END;
      IF NOT EXISTS (
        SELECT 1 FROM public.documents d
         WHERE d.id = v_document_id AND d.firm_id = p_firm_id AND d.case_id = p_case_id
      ) THEN
        RAISE EXCEPTION
          'fn_log_security_event: document % not found for firm %/case %',
          v_document_id, p_firm_id, p_case_id;
      END IF;
      IF (p_metadata->>'extraction_id') IS NULL THEN
        RAISE EXCEPTION 'fn_log_security_event: % requires p_metadata.extraction_id', p_event_type;
      END IF;
      BEGIN
        v_extraction_id := (p_metadata->>'extraction_id')::UUID;
      EXCEPTION WHEN others THEN
        RAISE EXCEPTION 'fn_log_security_event: p_metadata.extraction_id is not a valid UUID';
      END;
      IF NOT EXISTS (
        SELECT 1 FROM public.document_extractions e
         WHERE e.id = v_extraction_id AND e.document_id = v_document_id AND e.firm_id = p_firm_id
      ) THEN
        RAISE EXCEPTION
          'fn_log_security_event: extraction % not found for document %',
          v_extraction_id, v_document_id;
      END IF;
      v_resource_type := 'DOCUMENT'; v_resource_id := v_document_id::TEXT;
      IF p_event_type = 'DOCUMENT_PROCESSING_COMPLETED' THEN
        v_success := TRUE;
        v_ext_status := coalesce(p_metadata->>'extraction_status', 'EXTRACTED');
        IF v_ext_status NOT IN ('EXTRACTED', 'OCR_REQUIRED') THEN v_ext_status := 'EXTRACTED'; END IF;
        v_stored_metadata := jsonb_build_object(
          'document_id', v_document_id, 'extraction_id', v_extraction_id,
          'extraction_status', v_ext_status
        );
      ELSE
        v_success := FALSE;
        v_failure_code := coalesce(p_metadata->>'failure_code', 'PROCESSING_ERROR');
        IF v_failure_code NOT IN (
          'PDF_PARSE_ERROR', 'PDF_INVALID_OR_ENCRYPTED', 'UNSUPPORTED_MIME',
          'PROCESSING_ERROR', 'STORAGE_DOWNLOAD_FAILED'
        ) THEN v_failure_code := 'PROCESSING_ERROR'; END IF;
        v_stored_metadata := jsonb_build_object(
          'document_id', v_document_id, 'extraction_id', v_extraction_id,
          'failure_code', v_failure_code
        );
      END IF;

    ELSE
      RAISE EXCEPTION 'fn_log_security_event: unhandled event_type ''%''', p_event_type;

  END CASE;

  INSERT INTO public.security_events (
    firm_id, user_id, case_id,
    event_type, resource_type, resource_id,
    success, metadata
  ) VALUES (
    p_firm_id, p_user_id, p_case_id,
    p_event_type, v_resource_type, v_resource_id,
    v_success, v_stored_metadata
  );
END;
$$;


-- =============================================================================
-- SECTION 10: Re-assert fn_log_security_event privileges
-- =============================================================================

REVOKE EXECUTE ON FUNCTION public.fn_log_security_event(UUID, UUID, TEXT, UUID, JSONB)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.fn_log_security_event(UUID, UUID, TEXT, UUID, JSONB)
  TO service_role;


-- =============================================================================
-- VERIFICATION QUERIES
-- Run these after applying the migration to confirm correct setup.
-- =============================================================================

-- 1. All three tables exist with expected column sets:
-- SELECT table_name, column_name, data_type, is_nullable
--   FROM information_schema.columns
--   WHERE table_name IN (
--     'document_extractions', 'document_extracted_fields',
--     'document_field_verification_history'
--   ) AND table_schema = 'public'
--   ORDER BY table_name, ordinal_position;

-- 2. RLS enabled on all three tables:
-- SELECT relname, relrowsecurity
--   FROM pg_class
--   WHERE relname IN (
--     'document_extractions', 'document_extracted_fields',
--     'document_field_verification_history'
--   ) AND relnamespace = 'public'::regnamespace;
-- Expected: relrowsecurity = true for all three.

-- 3. All RLS policies exist (RESTRICTIVE AAL2 + PERMISSIVE firm):
-- SELECT tablename, policyname, cmd, permissive
--   FROM pg_policies
--   WHERE tablename IN (
--     'document_extractions', 'document_extracted_fields',
--     'document_field_verification_history'
--   ) AND schemaname = 'public'
--   ORDER BY tablename, policyname;
-- Expected 6 rows:
--   extractions_require_aal2 (RESTRICTIVE), extractions_select_firm_members (PERMISSIVE)
--   extracted_fields_require_aal2 (RESTRICTIVE), extracted_fields_select_firm_members (PERMISSIVE)
--   dfvh_require_aal2 (RESTRICTIVE), dfvh_select_firm_members (PERMISSIVE)

-- 4. No direct INSERT/UPDATE/DELETE/TRUNCATE on any of the three tables for any role:
-- SELECT grantee, table_name, privilege_type
--   FROM information_schema.role_table_grants
--   WHERE table_name IN (
--     'document_extractions', 'document_extracted_fields',
--     'document_field_verification_history'
--   ) AND privilege_type IN ('INSERT','UPDATE','DELETE','TRUNCATE')
--   ORDER BY grantee, table_name;
-- Expected: zero rows.

-- 5. Both SECURITY DEFINER functions exist with search_path = '':
-- SELECT proname, prosecdef, proconfig
--   FROM pg_proc
--   WHERE proname IN ('fn_record_extraction', 'fn_verify_extracted_field')
--     AND pronamespace = 'public'::regnamespace;
-- Expected: prosecdef = true, proconfig = '{search_path=}' for both.

-- 6. EXECUTE granted to service_role only:
-- SELECT routine_name, grantee, privilege_type
--   FROM information_schema.routine_privileges
--   WHERE routine_name IN ('fn_record_extraction', 'fn_verify_extracted_field')
--     AND routine_schema = 'public'
--   ORDER BY routine_name, grantee;
-- Expected: service_role (EXECUTE) only. No rows for PUBLIC/anon/authenticated.

-- 7. Role enforcement — fn_record_extraction rejects VIEWER:
-- SELECT fn_record_extraction(
--   '<some_doc_id>'::UUID, '<viewer_user_id>'::UUID, '<firm_id>'::UUID, '<case_id>'::UUID,
--   'pdf-parse', '3.x', 'EXTRACTED', 1, 500, NULL, NULL, NULL, '[]'::JSONB
-- );
-- Expected: raises "role 'VIEWER' is not permitted to process documents"

-- 8. Role enforcement — fn_verify_extracted_field rejects RELATIONSHIP_MANAGER:
-- SELECT fn_verify_extracted_field(
--   '<field_id>'::UUID, '<rm_user_id>'::UUID, '<firm_id>'::UUID, 'CONFIRMED', NULL
-- );
-- Expected: raises "role 'RELATIONSHIP_MANAGER' is not permitted to verify extracted fields"

-- 9. Document status check — fn_record_extraction rejects non-Uploaded docs:
-- (Update a test document to status='Verified', then attempt to process it.)
-- Expected: raises "must be in 'Uploaded' status to be processed"

-- 10. NULL-candidate CONFIRMED rejection:
-- (Insert a test field with candidate_value = NULL, then call fn_verify_extracted_field with CONFIRMED.)
-- Expected: raises "cannot CONFIRM field ... because it has no machine-extracted candidate value"

-- 11. Stale-extraction rejection:
-- (Process a document twice to create v1 and v2; attempt to verify a field from v1.)
-- Expected: raises "belongs to a superseded extraction version"

-- 12. Verification history append-only — confirm no UPDATE/DELETE path:
-- SELECT grantee, privilege_type
--   FROM information_schema.role_table_grants
--   WHERE table_name = 'document_field_verification_history'
--     AND privilege_type IN ('INSERT','UPDATE','DELETE');
-- Expected: zero rows.

-- 13. Versioning — reprocess creates new version alongside old:
-- SELECT document_id, version, extraction_status, created_at
--   FROM public.document_extractions
--   ORDER BY document_id, version;
-- Process same document twice; expect version 1 and version 2 both present.

-- 14. Verification history populated after a verify action:
-- SELECT verification_action, verified_at
--   FROM public.document_field_verification_history
--   WHERE field_id = '<field_id>'
--   ORDER BY verified_at DESC;
-- Expect one row per verification action (including re-verifications on re-processed docs).
