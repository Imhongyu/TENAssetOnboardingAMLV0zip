-- =============================================================================
-- TEN Asset AML Workbench — V1 Phase 2B — Document Extraction & Human Verification
-- Run this in Supabase SQL Editor (Settings → SQL Editor → New query)
--
-- ⚠  DO NOT apply automatically. Review fully before execution.
-- ⚠  Migration 005 must be applied before this migration.
-- ⚠  This is a versioned one-way migration. Do not re-run on a live database.
-- =============================================================================
--
-- WHAT THIS MIGRATION DOES
-- ────────────────────────
-- 1. Creates public.document_extractions — versioned extraction records.
-- 2. Creates public.document_extracted_fields — per-field candidates.
-- 3. Enables RLS on both tables (RESTRICTIVE AAL2 + PERMISSIVE firm SELECT).
-- 4. Privileges: service_role SELECT only; all writes via SECURITY DEFINER fns.
-- 5. fn_record_extraction — atomic extraction record + field INSERT + audit.
-- 6. fn_verify_extracted_field — controlled field UPDATE + audit (ADMIN/CO only).
-- 7. Extends fn_log_security_event with Phase 2B security event types.
-- 8. Re-asserts fn_log_security_event privileges.
--
-- PRIVACY RULES (enforced by function design)
-- ────────────────────────────────────────────
-- • extracted_text may contain personal/confidential information.
-- • extracted_text is stored in document_extractions but is NEVER copied into:
--     audit_events, security_events, console logs, URLs, toast messages.
-- • candidate_value / verified_value are NEVER stored in audit_events or
--     security_events metadata.
-- • Audit event new_value contains only: document_id, document_type,
--     extraction_id, version, extraction_status / field_name, verification_action.
-- • Security event metadata contains only: document_id, extraction_id,
--     extraction_status (for COMPLETED) or failure_code (for FAILED).
--
-- VERSIONING — NO DESTRUCTIVE OVERWRITE
-- ──────────────────────────────────────
-- Each call to fn_record_extraction inserts a new extraction row with
-- version = MAX(version) + 1. Prior versions are never deleted or updated.
-- This is enforced by UNIQUE(document_id, version) + a sequence within the fn.
--
-- WRITE PATHS
-- ───────────
-- document_extractions: INSERT only via fn_record_extraction (SECURITY DEFINER)
-- document_extracted_fields:
--   INSERT only via fn_record_extraction (SECURITY DEFINER)
--   UPDATE only via fn_verify_extracted_field (SECURITY DEFINER)
-- No role (including service_role) has direct INSERT/UPDATE/DELETE on either table.
-- =============================================================================


-- =============================================================================
-- SECTION 1: public.document_extractions
-- =============================================================================

CREATE TABLE public.document_extractions (
  id                   UUID        PRIMARY KEY DEFAULT gen_random_uuid(),

  -- Multi-tenant binding — always verified in fn_record_extraction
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

  -- ⚠ SENSITIVE: may contain personal/confidential information in production.
  -- NEVER copy into audit_events, security_events, console logs, or API responses.
  extracted_text       TEXT        NULL,

  failure_code         TEXT        NULL
    CHECK (failure_code IS NULL OR length(failure_code) <= 100),

  failure_message_safe TEXT        NULL
    CHECK (failure_message_safe IS NULL OR length(failure_message_safe) <= 500),

  created_by           UUID        NOT NULL REFERENCES public.profiles(id)  ON DELETE RESTRICT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at         TIMESTAMPTZ NULL,

  -- Uniqueness: one extraction record per (document, version) — enforces monotonic versioning
  UNIQUE (document_id, version)
);

-- Indexes for common query patterns
CREATE INDEX document_extractions_document_id_idx ON public.document_extractions (document_id, version DESC);
CREATE INDEX document_extractions_firm_id_idx     ON public.document_extractions (firm_id, case_id);

COMMENT ON COLUMN public.document_extractions.extracted_text IS
  'RAW extracted text. SENSITIVE: may contain PII. Never copy to audit_events, security_events, or API responses.';


-- =============================================================================
-- SECTION 2: public.document_extracted_fields
-- =============================================================================

CREATE TABLE public.document_extracted_fields (
  id                   UUID        PRIMARY KEY DEFAULT gen_random_uuid(),

  -- Denormalised for RLS efficiency — must match the parent extraction row
  firm_id              UUID        NOT NULL REFERENCES public.firms(id)                 ON DELETE RESTRICT,
  case_id              UUID        NOT NULL REFERENCES public.cases(id)                 ON DELETE RESTRICT,
  document_id          UUID        NOT NULL REFERENCES public.documents(id)             ON DELETE RESTRICT,
  extraction_id        UUID        NOT NULL REFERENCES public.document_extractions(id)  ON DELETE RESTRICT,

  -- Field identity
  field_name           TEXT        NOT NULL
    CHECK (length(field_name) > 0 AND length(field_name) <= 100),

  -- Extracted values — SENSITIVE
  -- NEVER copy candidate_value / verified_value into audit_events or security_events
  candidate_value      TEXT        NULL,
  normalized_value     TEXT        NULL,

  -- Confidence: 0–1 heuristic score (labeled=0.85, context=0.65, loose=0.45)
  confidence           NUMERIC(4,2) NULL CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),

  -- Source context — capped at 200 chars in fn_record_extraction
  source_page          INTEGER      NULL CHECK (source_page IS NULL OR source_page >= 1),
  source_snippet       TEXT         NULL
    CHECK (source_snippet IS NULL OR length(source_snippet) <= 200),

  -- Human verification
  verification_status  TEXT         NOT NULL DEFAULT 'PENDING'
    CHECK (verification_status IN ('PENDING','CONFIRMED','CORRECTED','REJECTED','NOT_APPLICABLE')),

  -- verified_value is SENSITIVE — never log
  verified_value       TEXT         NULL,
  verified_by          UUID         NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  verified_at          TIMESTAMPTZ  NULL,

  created_at           TIMESTAMPTZ  NOT NULL DEFAULT now(),

  -- Enforce: verified_by and verified_at must be set together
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
-- SECTION 3: Row Level Security — document_extractions
-- =============================================================================

ALTER TABLE public.document_extractions ENABLE ROW LEVEL SECURITY;

-- Lock down all direct access paths first
REVOKE ALL
  ON TABLE public.document_extractions
  FROM PUBLIC, anon, authenticated, service_role;

-- service_role may SELECT (for admin queries / monitoring)
-- All INSERTs go through fn_record_extraction (SECURITY DEFINER)
GRANT SELECT ON public.document_extractions TO service_role;

-- authenticated users may SELECT under RLS
GRANT SELECT ON public.document_extractions TO authenticated;

-- POLICY 1 — RESTRICTIVE: AAL2 required at DB level
-- Mirrors "documents_require_aal2" from migration 005.
-- A RESTRICTIVE policy is ANDed with all permissive policies — both must pass.
-- This ensures that even if a future permissive policy is added incorrectly,
-- AAL2 is still enforced at the database layer independently of application code.
CREATE POLICY "extractions_require_aal2"
  ON public.document_extractions
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.jwt()->>'aal') = 'aal2');

-- POLICY 2 — PERMISSIVE: firm membership check
-- Must pass alongside the RESTRICTIVE policy above.
-- Also checks active profile to prevent deactivated accounts from reading.
CREATE POLICY "extractions_select_firm_members"
  ON public.document_extractions
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id
        FROM public.profiles p
       WHERE p.id = auth.uid()
         AND p.is_active = true
    )
  );


-- =============================================================================
-- SECTION 4: Row Level Security — document_extracted_fields
-- =============================================================================

ALTER TABLE public.document_extracted_fields ENABLE ROW LEVEL SECURITY;

REVOKE ALL
  ON TABLE public.document_extracted_fields
  FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT ON public.document_extracted_fields TO service_role;
GRANT SELECT ON public.document_extracted_fields TO authenticated;

-- RESTRICTIVE: AAL2 required
CREATE POLICY "extracted_fields_require_aal2"
  ON public.document_extracted_fields
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.jwt()->>'aal') = 'aal2');

-- PERMISSIVE: firm membership
CREATE POLICY "extracted_fields_select_firm_members"
  ON public.document_extracted_fields
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id
        FROM public.profiles p
       WHERE p.id = auth.uid()
         AND p.is_active = true
    )
  );


-- =============================================================================
-- SECTION 5: fn_record_extraction — SECURITY DEFINER
-- =============================================================================
--
-- Called by POST /api/documents/[id]/process via the service-role admin client.
-- Atomically:
--   a. Validates document belongs to stated firm + case
--   b. Computes next version (SELECT MAX(version)+1 with advisory lock on document_id)
--   c. INSERTs document_extractions row
--   d. Batch-INSERTs document_extracted_fields rows from p_fields JSONB
--   e. Writes DOCUMENT_PROCESSED audit event (privacy-safe: no extracted_text/values)
--   f. Returns { extraction_id, version }
--
-- EXECUTE granted to service_role only.
-- The postgres owner (SECURITY DEFINER) performs all INSERTs.
-- No INSERT grant is needed on these tables for service_role.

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
  p_fields                JSONB     -- array of field objects (may be empty array or null)
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_allowed_statuses TEXT[] := ARRAY['PENDING','PROCESSING','EXTRACTED','OCR_REQUIRED','FAILED'];
  v_extraction_id    UUID;
  v_version          INTEGER;
  v_document_type    TEXT;
BEGIN
  -- ── Validate extraction_status ─────────────────────────────────────────────
  IF p_extraction_status IS NULL OR NOT (p_extraction_status = ANY(v_allowed_statuses)) THEN
    RAISE EXCEPTION 'fn_record_extraction: invalid extraction_status ''%''', p_extraction_status;
  END IF;

  -- ── Validate required identity params ─────────────────────────────────────
  IF p_document_id IS NULL OR p_user_id IS NULL OR p_firm_id IS NULL OR p_case_id IS NULL THEN
    RAISE EXCEPTION 'fn_record_extraction: document_id, user_id, firm_id, case_id are all required';
  END IF;

  -- ── Validate document belongs to stated firm + case ────────────────────────
  SELECT d.document_type
    INTO v_document_type
    FROM public.documents d
   WHERE d.id      = p_document_id
     AND d.firm_id = p_firm_id
     AND d.case_id = p_case_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION
      'fn_record_extraction: document % not found for firm %/case %',
      p_document_id, p_firm_id, p_case_id;
  END IF;

  -- ── Validate caller profile is active and belongs to the stated firm ───────
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles
     WHERE id      = p_user_id
       AND firm_id = p_firm_id
       AND is_active = true
  ) THEN
    RAISE EXCEPTION
      'fn_record_extraction: user % not found, inactive, or firm mismatch', p_user_id;
  END IF;

  -- ── Compute next version with advisory lock ────────────────────────────────
  -- pg_advisory_xact_lock serialises concurrent process calls for the same document.
  -- Lock key: high 32 bits = 0xAE2B (namespace), low 32 bits = lower 32 bits of document_id.
  PERFORM pg_advisory_xact_lock(
    0xAE2B::BIGINT << 32 | (('x' || right(p_document_id::TEXT, 8))::BIT(32)::BIGINT)
  );

  SELECT COALESCE(MAX(version), 0) + 1
    INTO v_version
    FROM public.document_extractions
   WHERE document_id = p_document_id;

  -- ── Insert extraction record ───────────────────────────────────────────────
  -- extracted_text is stored here but NEVER returned in the JSONB result.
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
    -- completed_at = now() for any terminal status; NULL for PENDING/PROCESSING
    CASE WHEN p_extraction_status IN ('EXTRACTED', 'OCR_REQUIRED', 'FAILED')
         THEN now() ELSE NULL END
  )
  RETURNING id INTO v_extraction_id;

  -- ── Batch-insert candidate fields ─────────────────────────────────────────
  -- Only for EXTRACTED status with a non-empty fields array.
  -- source_snippet is hard-capped at 200 chars regardless of caller input.
  -- candidate_value and verified_value are NEVER logged or included in audit events.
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
      p_firm_id,
      p_case_id,
      p_document_id,
      v_extraction_id,
      -- field_name: required, non-empty, max 100 chars
      left(nullif(trim(f->>'field_name'), ''), 100),
      -- candidate_value: may be NULL; stored as-is (SENSITIVE — never in audit)
      nullif(trim(coalesce(f->>'candidate_value', '')), ''),
      -- normalized_value: may be NULL
      nullif(trim(coalesce(f->>'normalized_value', '')), ''),
      -- confidence: validated 0–1 range
      CASE
        WHEN (f->>'confidence') IS NOT NULL
         AND (f->>'confidence')::NUMERIC >= 0
         AND (f->>'confidence')::NUMERIC <= 1
        THEN (f->>'confidence')::NUMERIC
        ELSE NULL
      END,
      -- source_page: positive integer or NULL
      CASE
        WHEN (f->>'source_page') IS NOT NULL
         AND (f->>'source_page')::INTEGER >= 1
        THEN (f->>'source_page')::INTEGER
        ELSE NULL
      END,
      -- source_snippet: hard-capped at 200 chars
      left(nullif(trim(coalesce(f->>'source_snippet', '')), ''), 200),
      'PENDING'
    FROM jsonb_array_elements(p_fields) AS f
    -- Only insert rows with a valid field_name
    WHERE nullif(trim(coalesce(f->>'field_name', '')), '') IS NOT NULL;
  END IF;

  -- ── Write privacy-safe DOCUMENT_PROCESSED audit event ─────────────────────
  -- MUST NOT contain: extracted_text, candidate_value, original_filename,
  -- storage_path, sha256, any PII from the document.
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
      -- intentionally omitting: extracted_text, candidate values, filename, path, sha256
    )
  );

  -- ── Return extraction id + version only (no extracted_text) ───────────────
  RETURN jsonb_build_object(
    'extraction_id', v_extraction_id,
    'version',       v_version
  );
END;
$$;

-- Privileges: EXECUTE for service_role only
REVOKE EXECUTE
  ON FUNCTION public.fn_record_extraction(UUID,UUID,UUID,UUID,TEXT,TEXT,TEXT,INTEGER,INTEGER,TEXT,TEXT,TEXT,JSONB)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE
  ON FUNCTION public.fn_record_extraction(UUID,UUID,UUID,UUID,TEXT,TEXT,TEXT,INTEGER,INTEGER,TEXT,TEXT,TEXT,JSONB)
  TO service_role;


-- =============================================================================
-- SECTION 6: fn_verify_extracted_field — SECURITY DEFINER
-- =============================================================================
--
-- Called by POST /api/documents/fields/[fieldId]/verify (ADMIN/CO roles only).
-- The API route verifies role before calling this function; the function
-- verifies firm membership independently.
--
-- Atomically:
--   a. Validates field exists and belongs to p_firm_id
--   b. Validates verification_status is in allowed set
--   c. For CORRECTED: enforces non-empty p_verified_value
--   d. UPDATEs document_extracted_fields
--   e. Writes privacy-safe audit event (no candidate_value / verified_value)
--   f. Returns updated field as JSONB
--
-- EXECUTE granted to service_role only.
-- No UPDATE grant is needed on document_extracted_fields for service_role.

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
  v_allowed_statuses TEXT[] := ARRAY['CONFIRMED','CORRECTED','REJECTED','NOT_APPLICABLE'];
  v_audit_event_type TEXT;
  v_field            RECORD;
  v_doc_type         TEXT;
BEGIN
  -- ── Validate verification_status ───────────────────────────────────────────
  IF p_verification_status IS NULL OR NOT (p_verification_status = ANY(v_allowed_statuses)) THEN
    RAISE EXCEPTION
      'fn_verify_extracted_field: invalid verification_status ''%''. Allowed: %',
      p_verification_status, array_to_string(v_allowed_statuses, ', ');
  END IF;

  -- ── CORRECTED requires a non-empty verified_value ─────────────────────────
  IF p_verification_status = 'CORRECTED'
     AND (p_verified_value IS NULL OR trim(p_verified_value) = '')
  THEN
    RAISE EXCEPTION
      'fn_verify_extracted_field: verified_value is required and must be non-empty for CORRECTED status';
  END IF;

  -- ── Load field and verify firm ownership ───────────────────────────────────
  SELECT f.id, f.firm_id, f.case_id, f.document_id, f.extraction_id, f.field_name
    INTO v_field
    FROM public.document_extracted_fields f
   WHERE f.id = p_field_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_verify_extracted_field: field % not found', p_field_id;
  END IF;

  IF v_field.firm_id IS DISTINCT FROM p_firm_id THEN
    RAISE EXCEPTION
      'fn_verify_extracted_field: firm_id mismatch for field %', p_field_id;
  END IF;

  -- ── Validate caller profile is active and in the same firm ────────────────
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles
     WHERE id      = p_user_id
       AND firm_id = p_firm_id
       AND is_active = true
  ) THEN
    RAISE EXCEPTION
      'fn_verify_extracted_field: user % not found, inactive, or firm mismatch', p_user_id;
  END IF;

  -- ── Fetch document_type for audit description ──────────────────────────────
  SELECT document_type INTO v_doc_type
    FROM public.documents WHERE id = v_field.document_id;

  -- ── Update the field ───────────────────────────────────────────────────────
  UPDATE public.document_extracted_fields
     SET verification_status = p_verification_status,
         -- For CONFIRMED: set verified_value = candidate_value (explicit confirmation)
         -- For CORRECTED: set verified_value = p_verified_value (human correction)
         -- For REJECTED / NOT_APPLICABLE: clear any prior verified_value
         verified_value = CASE
           WHEN p_verification_status = 'CORRECTED' THEN p_verified_value
           WHEN p_verification_status = 'CONFIRMED' THEN
             (SELECT candidate_value FROM public.document_extracted_fields WHERE id = p_field_id)
           ELSE NULL
         END,
         verified_by = p_user_id,
         verified_at = now()
   WHERE id = p_field_id;

  -- ── Determine audit event type ─────────────────────────────────────────────
  -- NOT_APPLICABLE uses DOCUMENT_FIELD_REJECTED event type; the verification_action
  -- field in new_value distinguishes the two cases for reviewers.
  v_audit_event_type := CASE p_verification_status
    WHEN 'CONFIRMED'      THEN 'DOCUMENT_FIELD_CONFIRMED'
    WHEN 'CORRECTED'      THEN 'DOCUMENT_FIELD_CORRECTED'
    WHEN 'REJECTED'       THEN 'DOCUMENT_FIELD_REJECTED'
    WHEN 'NOT_APPLICABLE' THEN 'DOCUMENT_FIELD_REJECTED'
    ELSE                       'DOCUMENT_FIELD_REJECTED'
  END;

  -- ── Write privacy-safe audit event ─────────────────────────────────────────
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

  -- ── Return updated field (all columns except any future sensitive additions) ──
  RETURN (
    SELECT to_jsonb(f) - 'candidate_value' || jsonb_build_object('candidate_value', f.candidate_value)
    FROM public.document_extracted_fields f
    WHERE f.id = p_field_id
  );
END;
$$;

-- Privileges: EXECUTE for service_role only
REVOKE EXECUTE
  ON FUNCTION public.fn_verify_extracted_field(UUID, UUID, UUID, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE
  ON FUNCTION public.fn_verify_extracted_field(UUID, UUID, UUID, TEXT, TEXT)
  TO service_role;


-- =============================================================================
-- SECTION 7: Extend fn_log_security_event — Phase 2B extraction events
-- =============================================================================
--
-- Full CREATE OR REPLACE. Signature unchanged: (UUID, UUID, TEXT, UUID, JSONB).
-- The EXECUTE grant from migrations 003/005 is in effect; re-asserted at end.
--
-- NEW EVENT TYPES (changes from migration 005):
--
--   DOCUMENT_PROCESSING_COMPLETED:
--     Logged when extraction finishes with status EXTRACTED or OCR_REQUIRED.
--     p_case_id required. p_metadata must contain document_id (UUID) and
--     extraction_id (UUID). Both are validated against their respective tables.
--     Stored metadata: { document_id, extraction_id, extraction_status }.
--     success = TRUE.
--
--   DOCUMENT_PROCESSING_FAILED:
--     Logged when extraction finishes with status FAILED (system error).
--     p_case_id required. Same document_id + extraction_id validation.
--     Stored metadata: { document_id, extraction_id, failure_code }.
--     success = FALSE.
--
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
    -- Phase 1: Auth
    'PRIMARY_AUTH_SUCCESS', 'LOGIN_SUCCESS', 'MFA_ENROLLED', 'MFA_VERIFIED',
    'MFA_FAILURE', 'LOGOUT', 'CASE_VIEWED', 'PERMISSION_DENIED', 'SESSION_EXPIRED',
    -- Phase 2A: Documents
    'DOCUMENT_UPLOADED', 'DOCUMENT_VIEWED', 'DOCUMENT_DOWNLOADED',
    'DOCUMENT_UPLOAD_REJECTED',
    -- Phase 2B: Extraction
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

  -- ── Identity ───────────────────────────────────────────────────────────────
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'fn_log_security_event: p_user_id is required';
  END IF;
  IF p_firm_id IS NULL THEN
    RAISE EXCEPTION 'fn_log_security_event: p_firm_id is required';
  END IF;

  -- ── Active profile check ───────────────────────────────────────────────────
  SELECT is_active, firm_id
    INTO v_profile_active, v_profile_firm
    FROM public.profiles
   WHERE id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_log_security_event: no profile for user_id %', p_user_id;
  END IF;
  IF v_profile_active IS NOT TRUE THEN
    RAISE EXCEPTION 'fn_log_security_event: profile for user_id % is inactive', p_user_id;
  END IF;
  IF v_profile_firm IS DISTINCT FROM p_firm_id THEN
    RAISE EXCEPTION 'fn_log_security_event: firm_id mismatch for user_id %', p_user_id;
  END IF;

  -- ── Event-specific logic ───────────────────────────────────────────────────
  CASE p_event_type

    -- ── Phase 1: Auth events (unchanged from migration 005) ──────────────────

    WHEN 'CASE_VIEWED' THEN
      IF p_case_id IS NULL THEN
        RAISE EXCEPTION 'fn_log_security_event: CASE_VIEWED requires p_case_id';
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM public.cases WHERE id = p_case_id AND firm_id = p_firm_id
      ) THEN
        RAISE EXCEPTION 'fn_log_security_event: case % not in firm %', p_case_id, p_firm_id;
      END IF;
      v_resource_type   := 'CASE';
      v_resource_id     := p_case_id::TEXT;
      v_success         := TRUE;
      v_stored_metadata := p_metadata;

    WHEN 'MFA_VERIFIED' THEN
      IF p_case_id IS NOT NULL THEN
        RAISE EXCEPTION 'fn_log_security_event: MFA_VERIFIED must not include a case_id';
      END IF;
      v_resource_type   := 'AUTH'; v_resource_id := NULL;
      v_success         := TRUE;   v_stored_metadata := p_metadata;

    WHEN 'MFA_FAILURE' THEN
      v_resource_type   := 'AUTH'; v_resource_id := NULL;
      v_success         := FALSE;  v_stored_metadata := p_metadata;

    WHEN 'MFA_ENROLLED' THEN
      v_resource_type   := 'AUTH'; v_resource_id := NULL;
      v_success         := TRUE;   v_stored_metadata := p_metadata;

    WHEN 'PRIMARY_AUTH_SUCCESS' THEN
      IF p_case_id IS NOT NULL THEN
        RAISE EXCEPTION 'fn_log_security_event: PRIMARY_AUTH_SUCCESS must not include a case_id';
      END IF;
      v_resource_type   := 'AUTH'; v_resource_id := NULL;
      v_success         := TRUE;   v_stored_metadata := p_metadata;

    WHEN 'LOGIN_SUCCESS' THEN
      IF p_case_id IS NOT NULL THEN
        RAISE EXCEPTION 'fn_log_security_event: LOGIN_SUCCESS must not include a case_id';
      END IF;
      v_resource_type   := 'AUTH'; v_resource_id := NULL;
      v_success         := TRUE;   v_stored_metadata := p_metadata;

    WHEN 'LOGOUT' THEN
      IF p_case_id IS NOT NULL THEN
        RAISE EXCEPTION 'fn_log_security_event: LOGOUT must not include a case_id';
      END IF;
      v_resource_type   := 'AUTH'; v_resource_id := NULL;
      v_success         := TRUE;   v_stored_metadata := p_metadata;

    WHEN 'PERMISSION_DENIED' THEN
      v_resource_type   := 'AUTH'; v_resource_id := NULL;
      v_success         := FALSE;  v_stored_metadata := p_metadata;

    WHEN 'SESSION_EXPIRED' THEN
      v_resource_type   := 'AUTH'; v_resource_id := NULL;
      v_success         := FALSE;  v_stored_metadata := p_metadata;

    -- ── Phase 2A: Document access events (unchanged from migration 005) ───────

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
      v_resource_type := 'DOCUMENT';
      v_resource_id   := v_document_id::TEXT;
      v_success       := TRUE;
      IF p_event_type = 'DOCUMENT_UPLOADED' THEN
        v_stored_metadata := jsonb_build_object('document_id', v_document_id);
      ELSE
        v_stored_metadata := jsonb_build_object('document_id', v_document_id, 'access_granted', TRUE);
      END IF;

    WHEN 'DOCUMENT_UPLOAD_REJECTED' THEN
      IF p_case_id IS NULL THEN
        RAISE EXCEPTION 'fn_log_security_event: DOCUMENT_UPLOAD_REJECTED requires p_case_id';
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM public.cases WHERE id = p_case_id AND firm_id = p_firm_id
      ) THEN
        RAISE EXCEPTION 'fn_log_security_event: case % not in firm %', p_case_id, p_firm_id;
      END IF;
      v_reason_code := COALESCE(p_metadata->>'reason_code', '');
      IF NOT (v_reason_code = ANY(v_allowed_reason_codes)) THEN
        v_reason_code := 'UNKNOWN';
      END IF;
      v_resource_type   := 'DOCUMENT';
      v_resource_id     := p_case_id::TEXT;
      v_success         := FALSE;
      v_stored_metadata := jsonb_build_object('reason_code', v_reason_code);

    -- ── Phase 2B: Extraction events ───────────────────────────────────────────

    WHEN 'DOCUMENT_PROCESSING_COMPLETED', 'DOCUMENT_PROCESSING_FAILED' THEN
      IF p_case_id IS NULL THEN
        RAISE EXCEPTION 'fn_log_security_event: % requires p_case_id', p_event_type;
      END IF;
      -- Validate document_id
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
      -- Validate extraction_id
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
         WHERE e.id          = v_extraction_id
           AND e.document_id = v_document_id
           AND e.firm_id     = p_firm_id
      ) THEN
        RAISE EXCEPTION
          'fn_log_security_event: extraction % not found for document %',
          v_extraction_id, v_document_id;
      END IF;

      v_resource_type := 'DOCUMENT';
      v_resource_id   := v_document_id::TEXT;

      IF p_event_type = 'DOCUMENT_PROCESSING_COMPLETED' THEN
        v_success    := TRUE;
        -- extraction_status: EXTRACTED or OCR_REQUIRED
        v_ext_status := coalesce(p_metadata->>'extraction_status', 'EXTRACTED');
        IF v_ext_status NOT IN ('EXTRACTED', 'OCR_REQUIRED') THEN
          v_ext_status := 'EXTRACTED';
        END IF;
        -- Constructed metadata — never includes extracted_text, candidate values, PII
        v_stored_metadata := jsonb_build_object(
          'document_id',      v_document_id,
          'extraction_id',    v_extraction_id,
          'extraction_status', v_ext_status
        );
      ELSE -- DOCUMENT_PROCESSING_FAILED
        v_success    := FALSE;
        -- failure_code: whitelisted against a simple set of safe codes
        v_failure_code := coalesce(p_metadata->>'failure_code', 'PROCESSING_ERROR');
        IF v_failure_code NOT IN (
          'PDF_PARSE_ERROR', 'PDF_INVALID_OR_ENCRYPTED', 'UNSUPPORTED_MIME',
          'PROCESSING_ERROR', 'STORAGE_DOWNLOAD_FAILED'
        ) THEN
          v_failure_code := 'PROCESSING_ERROR';
        END IF;
        v_stored_metadata := jsonb_build_object(
          'document_id',   v_document_id,
          'extraction_id', v_extraction_id,
          'failure_code',  v_failure_code
        );
      END IF;

    ELSE
      RAISE EXCEPTION 'fn_log_security_event: unhandled event_type ''%''', p_event_type;

  END CASE;

  -- ── Insert ─────────────────────────────────────────────────────────────────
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
-- SECTION 8: Re-assert fn_log_security_event privileges
-- =============================================================================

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

-- 1. Confirm tables exist with correct structure:
-- SELECT column_name, data_type, is_nullable
--   FROM information_schema.columns
--   WHERE table_name IN ('document_extractions', 'document_extracted_fields')
--     AND table_schema = 'public'
--   ORDER BY table_name, ordinal_position;

-- 2. Confirm RLS enabled on both tables:
-- SELECT relname, relrowsecurity
--   FROM pg_class
--   WHERE relname IN ('document_extractions', 'document_extracted_fields')
--     AND relnamespace = 'public'::regnamespace;
-- Expected: relrowsecurity = true for both

-- 3. Confirm RESTRICTIVE AAL2 policies exist:
-- SELECT tablename, policyname, cmd, permissive
--   FROM pg_policies
--   WHERE tablename IN ('document_extractions', 'document_extracted_fields')
--     AND schemaname = 'public'
--   ORDER BY tablename, policyname;
-- Expected: extractions_require_aal2 (RESTRICTIVE), extractions_select_firm_members (PERMISSIVE),
--           extracted_fields_require_aal2 (RESTRICTIVE), extracted_fields_select_firm_members (PERMISSIVE)

-- 4. Confirm no direct INSERT/UPDATE/DELETE on new tables for any role:
-- SELECT grantee, table_name, privilege_type
--   FROM information_schema.role_table_grants
--   WHERE table_name IN ('document_extractions', 'document_extracted_fields')
--     AND privilege_type IN ('INSERT','UPDATE','DELETE','TRUNCATE')
--   ORDER BY grantee, table_name;
-- Expected: zero rows

-- 5. Confirm SECURITY DEFINER functions exist:
-- SELECT proname, prosecdef, proconfig
--   FROM pg_proc
--   WHERE proname IN ('fn_record_extraction', 'fn_verify_extracted_field')
--     AND pronamespace = 'public'::regnamespace;
-- Expected: prosecdef = true, proconfig = '{search_path=}'

-- 6. Confirm EXECUTE grants:
-- SELECT grantee, privilege_type
--   FROM information_schema.routine_privileges
--   WHERE routine_name IN ('fn_record_extraction', 'fn_verify_extracted_field')
--     AND routine_schema = 'public'
--   ORDER BY routine_name, grantee;
-- Expected: service_role (EXECUTE) for each. No rows for PUBLIC/anon/authenticated.

-- 7. Confirm fn_log_security_event now accepts Phase 2B event types:
-- SELECT fn_log_security_event will fail at runtime if event types are unknown.
-- Test manually after running a process action.

-- 8. Test extraction versioning (after running at least one process):
-- SELECT document_id, version, extraction_status, created_at
--   FROM public.document_extractions
--   ORDER BY document_id, version;
-- Reprocess the same document and confirm version 2 appears alongside version 1.
