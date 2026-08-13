-- =============================================================================
-- TEN Asset AML Workbench — V1 Phase 2B — Document Extraction & Human Verification
-- Run this in Supabase SQL Editor (Settings → SQL Editor → New query)
--
-- ⚠  DO NOT apply automatically. Review fully before execution.
-- ⚠  Migration 005 must be applied before this migration.
-- ⚠  This is a versioned one-way migration. Do not re-run on a live database.
--
-- REVISION HISTORY (pre-deployment; migration not yet applied)
-- ─────────────────────────────────────────────────────────────
-- Rev 2 changes (accepted):
--   1. DB-level role enforcement in fn_record_extraction + fn_verify_extracted_field.
--   2. fn_record_extraction: rejects documents not in 'Uploaded' status.
--   3. fn_verify_extracted_field: rejects CONFIRMED when candidate_value is NULL.
--   4. fn_verify_extracted_field: rejects stale (non-latest) extraction versions.
--   5. New append-only table: public.document_field_verification_history.
--
-- Rev 3 changes (this file):
--   6. Column-level SELECT privileges on document_extractions:
--      authenticated receives SELECT on all non-sensitive columns only.
--      extracted_text is NOT granted to authenticated — column-level block.
--      service_role retains full table SELECT.
--   7. Verification-history PERMISSIVE SELECT policy tightened:
--      authenticated must be ADMIN or COMPLIANCE_OFFICER (same firm + AAL2).
--      RELATIONSHIP_MANAGER and VIEWER receive no rows from the history table.
--   8. Unified document advisory lock in both fn_record_extraction and
--      fn_verify_extracted_field: pg_advisory_xact_lock(44587, hashtext(doc_id)).
--      44587 = decimal form of the existing 0xAE2B namespace.
--      fn_verify_extracted_field acquires the lock BEFORE determining latest
--      extraction version, guaranteeing no concurrent reprocess can slip in.
--   9. Row-level field lock (SELECT ... FOR UPDATE) in fn_verify_extracted_field,
--      acquired after the document advisory lock, before any validation or writes.
--      Lock order: (1) advisory lock on document → (2) FOR UPDATE on field row.
--      Serialises concurrent verification of the same field without deadlock risk.
-- =============================================================================
--
-- WHAT THIS MIGRATION DOES
-- ────────────────────────
-- 1.  Creates public.document_extractions — versioned extraction records.
-- 2.  Creates public.document_extracted_fields — per-field candidates.
-- 3.  Creates public.document_field_verification_history — append-only
--     evidentiary history (sensitive snapshots, restricted read access).
-- 4.  RLS on all three tables. document_extractions + extracted_fields: AAL2 +
--     firm. Verification history: AAL2 + firm + ADMIN/CO role.
-- 5.  Column-level privilege: authenticated has SELECT on all document_extractions
--     columns EXCEPT extracted_text. service_role retains full SELECT.
-- 6.  fn_record_extraction — atomic extraction record + field INSERT + audit.
--     Enforces: ADMIN/CO/RM role, document in 'Uploaded' status,
--     document advisory lock pg_advisory_xact_lock(44587, hashtext(document_id)).
-- 7.  fn_verify_extracted_field — atomic field UPDATE + history INSERT + audit.
--     Enforces: ADMIN/CO role, null-candidate CONFIRMED rejection,
--     document advisory lock (same key), latest-extraction check after lock,
--     SELECT ... FOR UPDATE row lock on field.
-- 8.  Extends fn_log_security_event with Phase 2B security event types.
-- 9.  Re-asserts fn_log_security_event privileges.
--
-- PRIVACY RULES (enforced by function design and column-level grants)
-- ────────────────────────────────────────────────────────────────────
-- • extracted_text: stored in document_extractions; authenticated role has NO
--   column-level SELECT privilege — cannot be accessed via PostgREST/Data API
--   even by AAL2 same-firm users. service_role only.
-- • candidate_value / verified_value: never in audit_events or security_events.
-- • candidate_value_snapshot / verified_value_snapshot: never in audit_events,
--   security_events, console, URL, or toast. Readable only by ADMIN/CO (AAL2).
--
-- WRITE PATHS (no direct application role writes to any of these tables)
-- ───────────────────────────────────────────────────────────────────────
-- document_extractions:          INSERT only via fn_record_extraction (SECURITY DEFINER)
-- document_extracted_fields:     INSERT only via fn_record_extraction (SECURITY DEFINER)
--                                UPDATE only via fn_verify_extracted_field (SECURITY DEFINER)
-- document_field_verification_history:
--                                INSERT only via fn_verify_extracted_field (SECURITY DEFINER)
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
  -- authenticated role has NO column-level SELECT on this column.
  -- service_role only. NEVER copy into audit_events, security_events,
  -- console logs, or API responses.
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
  'RAW extracted text. SENSITIVE. authenticated has NO column-level SELECT. '
  'service_role only. Never copy to audit_events, security_events, or API responses.';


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
-- Append-only evidentiary record of human verification decisions.
-- Read access restricted to ADMIN and COMPLIANCE_OFFICER (AAL2 + same firm).
-- RELATIONSHIP_MANAGER and VIEWER receive no rows (enforced by PERMISSIVE policy).
--
-- SNAPSHOT LOGIC (enforced inside fn_verify_extracted_field):
--   CONFIRMED:      candidate_value_snapshot = candidate_value
--                   verified_value_snapshot  = candidate_value
--   CORRECTED:      candidate_value_snapshot = candidate_value
--                   verified_value_snapshot  = trimmed human-supplied value
--   REJECTED:       candidate_value_snapshot = candidate_value
--                   verified_value_snapshot  = NULL
--   NOT_APPLICABLE: candidate_value_snapshot = candidate_value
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
  -- Readable by ADMIN/CO (AAL2 + same firm) only
  candidate_value_snapshot  TEXT        NULL,
  verified_value_snapshot   TEXT        NULL,

  verified_by               UUID        NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  verified_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX dfvh_field_id_idx    ON public.document_field_verification_history (field_id, verified_at DESC);
CREATE INDEX dfvh_document_id_idx ON public.document_field_verification_history (document_id, verified_at DESC);
CREATE INDEX dfvh_firm_id_idx     ON public.document_field_verification_history (firm_id, case_id);

COMMENT ON TABLE public.document_field_verification_history IS
  'Append-only evidentiary record. SENSITIVE snapshots. Readable by ADMIN/CO only (AAL2 + same firm). '
  'RELATIONSHIP_MANAGER and VIEWER receive no rows.';
COMMENT ON COLUMN public.document_field_verification_history.candidate_value_snapshot IS
  'SENSITIVE. Never in audit_events, security_events, console, URLs, or toast.';
COMMENT ON COLUMN public.document_field_verification_history.verified_value_snapshot IS
  'SENSITIVE. Never in audit_events, security_events, console, URLs, or toast.';


-- =============================================================================
-- SECTION 4: Row Level Security — document_extractions
-- =============================================================================

ALTER TABLE public.document_extractions ENABLE ROW LEVEL SECURITY;

-- Lock down all access first
REVOKE ALL ON TABLE public.document_extractions FROM PUBLIC, anon, authenticated, service_role;

-- service_role: full table SELECT (trusted server processing requires extracted_text)
GRANT SELECT ON public.document_extractions TO service_role;

-- authenticated: column-level SELECT — extracted_text intentionally excluded.
-- This prevents any AAL2 same-firm authenticated user from reading extracted_text
-- directly through PostgREST/Data API, even though RLS would otherwise allow the row.
-- RLS alone cannot protect individual columns; column-level privileges do.
GRANT SELECT (
  id, firm_id, case_id, document_id, version,
  extraction_status, extractor_name, extractor_version,
  page_count, character_count,
  failure_code, failure_message_safe,
  created_by, created_at, completed_at
) ON public.document_extractions TO authenticated;

-- RESTRICTIVE: AAL2 required at DB level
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
--
-- Rev 3 change: PERMISSIVE policy additionally requires
-- role IN ('ADMIN', 'COMPLIANCE_OFFICER').
-- RELATIONSHIP_MANAGER and VIEWER are blocked at the policy level — they receive
-- no rows regardless of firm membership or AAL2 status.
-- Both the RESTRICTIVE (AAL2) and the PERMISSIVE (firm + role) must pass.

ALTER TABLE public.document_field_verification_history ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.document_field_verification_history
  FROM PUBLIC, anon, authenticated, service_role;

-- service_role: full SELECT (compliance review tooling, admin queries)
GRANT SELECT ON public.document_field_verification_history TO service_role;

-- authenticated: row-level access subject to RESTRICTIVE + PERMISSIVE policies below
GRANT SELECT ON public.document_field_verification_history TO authenticated;

-- RESTRICTIVE: AAL2 required
CREATE POLICY "dfvh_require_aal2"
  ON public.document_field_verification_history
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT auth.jwt()->>'aal') = 'aal2');

-- PERMISSIVE: active profile, same firm, AND ADMIN or COMPLIANCE_OFFICER.
-- RELATIONSHIP_MANAGER and VIEWER do not satisfy the role condition → zero rows.
-- Cross-firm ADMIN/CO also receive zero rows: the outer row's firm_id must equal
-- the caller's firm_id, which is fetched unambiguously via a scalar subquery.
--
-- The previous EXISTS form used `p.firm_id = firm_id` where both identifiers
-- resolved to columns of alias `p`, making the condition a tautology and
-- bypassing tenant isolation. The scalar subquery below eliminates that ambiguity:
-- `firm_id` on the left refers to the outer history row's column; the subquery
-- returns the caller's firm_id only when the caller is an active ADMIN/CO.
CREATE POLICY "dfvh_select_admin_co_only"
  ON public.document_field_verification_history
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id
      FROM public.profiles p
      WHERE p.id        = auth.uid()
        AND p.is_active = true
        AND p.role      IN ('ADMIN', 'COMPLIANCE_OFFICER')
    )
  );


-- =============================================================================
-- SECTION 7: fn_record_extraction — SECURITY DEFINER
-- =============================================================================
--
-- Rev 3 change: advisory lock uses the portable two-argument form
-- pg_advisory_xact_lock(44587, hashtext(p_document_id::text))
-- where 44587 = decimal(0xAE2B), the same namespace used in Rev 2.
-- This form matches the lock acquired inside fn_verify_extracted_field,
-- guaranteeing mutual exclusion between concurrent reprocess and verify calls
-- on the same document.
--
-- All other behaviour from Rev 2 is unchanged.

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

  -- ── Validate caller profile: active, correct firm, permitted role ──────────
  -- DB-level role enforcement — defence-in-depth alongside the API route check.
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
  IF v_user_role IS NULL OR NOT (v_user_role = ANY(v_allowed_roles)) THEN
    RAISE EXCEPTION
      'fn_record_extraction: role ''%'' is not permitted to process documents. '
      'Allowed: ADMIN, COMPLIANCE_OFFICER, RELATIONSHIP_MANAGER', v_user_role;
  END IF;

  -- ── Validate document: ownership and eligible status ──────────────────────
  SELECT d.document_type, d.status
    INTO v_document_type, v_document_status
    FROM public.documents d
   WHERE d.id = p_document_id AND d.firm_id = p_firm_id AND d.case_id = p_case_id;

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

  -- ── Advisory lock on document (Rev 3: portable two-argument form) ──────────
  -- Key: (44587 [= 0xAE2B namespace], hashtext(document_id)).
  -- This is the SAME lock key used in fn_verify_extracted_field, ensuring that
  -- a concurrent reprocess cannot create a newer extraction version between a
  -- verify call's latest-version check and its commit.
  -- The lock is held for the duration of the transaction.
  PERFORM pg_advisory_xact_lock(44587, hashtext(p_document_id::text));

  -- ── Compute next version ───────────────────────────────────────────────────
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
        THEN (f->>'confidence')::NUMERIC ELSE NULL
      END,
      CASE
        WHEN (f->>'source_page') IS NOT NULL
         AND (f->>'source_page')::INTEGER >= 1
        THEN (f->>'source_page')::INTEGER ELSE NULL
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

  RETURN jsonb_build_object('extraction_id', v_extraction_id, 'version', v_version);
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
-- Rev 3 changes:
--
--   8a. UNIFIED ADVISORY LOCK — same key as fn_record_extraction:
--       pg_advisory_xact_lock(44587, hashtext(document_id::text))
--       Acquired AFTER a lightweight, non-locking SELECT to identify the
--       document_id, BEFORE re-reading the field and checking latest version.
--       Guarantees: no concurrent fn_record_extraction can insert a newer
--       extraction version between the latest-version check and the commit.
--
--   8b. ROW-LEVEL FIELD LOCK (SELECT ... FOR UPDATE):
--       After acquiring the advisory lock, the field row is re-read using
--       SELECT ... FOR UPDATE, which acquires an exclusive row lock.
--       This serialises concurrent verification of the same field by two
--       ADMIN/CO users — the second caller blocks until the first commits.
--       Lock ordering: advisory lock first → FOR UPDATE second (consistent
--       with any other future row-level locks, preventing deadlock).
--
-- ATOMIC SEQUENCE (all within a single transaction):
--   1. Validate inputs (verification_status, required params)
--   2. Validate caller profile: active + firm + role (ADMIN/CO only)
--   3. Light SELECT: get document_id from field (no lock, no firm check)
--   4. Acquire document advisory lock pg_advisory_xact_lock(44587, hashtext(doc_id))
--   5. SELECT field FOR UPDATE (row lock; re-read all columns atomically)
--   6. Validate firm ownership from locked row
--   7. Validate latest extraction version (after advisory lock — safe from race)
--   8. NULL-candidate CONFIRMED rejection
--   9. CORRECTED: trim and validate verified_value
--  10. INSERT document_field_verification_history (sensitive snapshots)
--  11. UPDATE document_extracted_fields (current state)
--  12. INSERT privacy-safe audit_events row
--  13. Return updated field JSONB

CREATE OR REPLACE FUNCTION public.fn_verify_extracted_field(
  p_field_id            UUID,
  p_user_id             UUID,
  p_firm_id             UUID,
  p_verification_status TEXT,
  p_verified_value      TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_allowed_statuses     TEXT[] := ARRAY['CONFIRMED','CORRECTED','REJECTED','NOT_APPLICABLE'];
  v_allowed_roles        TEXT[] := ARRAY['ADMIN','COMPLIANCE_OFFICER'];
  v_profile_active       BOOLEAN;
  v_profile_firm         UUID;
  v_user_role            TEXT;
  v_document_id          UUID;
  v_field                RECORD;
  v_candidate_value      TEXT;
  v_latest_extraction_id UUID;
  v_verified_value_trim  TEXT;
  v_snapshot_verified    TEXT;
  v_audit_event_type     TEXT;
  v_doc_type             TEXT;
BEGIN
  -- ── 1. Validate verification_status ───────────────────────────────────────
  IF p_verification_status IS NULL OR NOT (p_verification_status = ANY(v_allowed_statuses)) THEN
    RAISE EXCEPTION
      'fn_verify_extracted_field: invalid verification_status ''%''. Allowed: %',
      p_verification_status, array_to_string(v_allowed_statuses, ', ');
  END IF;

  IF p_field_id IS NULL OR p_user_id IS NULL OR p_firm_id IS NULL THEN
    RAISE EXCEPTION 'fn_verify_extracted_field: field_id, user_id, firm_id are all required';
  END IF;

  -- ── 2. Validate caller profile: active + firm + role ──────────────────────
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
  IF v_user_role IS NULL OR NOT (v_user_role = ANY(v_allowed_roles)) THEN
    RAISE EXCEPTION
      'fn_verify_extracted_field: role ''%'' is not permitted to verify extracted fields. '
      'Allowed: ADMIN, COMPLIANCE_OFFICER', v_user_role;
  END IF;

  -- ── 3. Light SELECT: identify document_id (no lock, no firm check yet) ────
  -- Purpose: we need document_id to compute the advisory lock key before
  -- acquiring any row locks, keeping lock ordering consistent.
  SELECT f.document_id INTO v_document_id
    FROM public.document_extracted_fields f
   WHERE f.id = p_field_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_verify_extracted_field: field % not found', p_field_id;
  END IF;

  -- ── 4. Acquire document advisory lock ─────────────────────────────────────
  -- Key: (44587 [= 0xAE2B namespace], hashtext(document_id)).
  -- SAME key as fn_record_extraction — guarantees mutual exclusion.
  -- A concurrent reprocess cannot create a new extraction version between
  -- this point and the commit of the verification transaction.
  -- Lock is held for the full transaction duration.
  PERFORM pg_advisory_xact_lock(44587, hashtext(v_document_id::text));

  -- ── 5. SELECT field FOR UPDATE (row-level lock, acquired after advisory lock) ──
  -- Re-reads the row with a row-exclusive lock, serialising concurrent verification
  -- attempts on the same field by two ADMIN/CO users.
  -- Lock ordering: advisory lock → FOR UPDATE (consistent; no deadlock risk).
  SELECT f.id, f.firm_id, f.case_id, f.document_id, f.extraction_id, f.field_name,
         f.candidate_value
    INTO v_field
    FROM public.document_extracted_fields f
   WHERE f.id = p_field_id
     FOR UPDATE;

  IF NOT FOUND THEN
    -- Should not happen after the light SELECT found the row; guards against
    -- a deletion race (not possible under normal schema constraints but defensive).
    RAISE EXCEPTION 'fn_verify_extracted_field: field % disappeared after lock', p_field_id;
  END IF;

  -- ── 6. Validate firm ownership from locked row ────────────────────────────
  IF v_field.firm_id IS DISTINCT FROM p_firm_id THEN
    RAISE EXCEPTION 'fn_verify_extracted_field: firm_id mismatch for field %', p_field_id;
  END IF;

  v_candidate_value := v_field.candidate_value;

  -- ── 7. Stale-extraction check (safe because advisory lock is held) ─────────
  -- No concurrent fn_record_extraction can insert a new version between here
  -- and the commit — the advisory lock on (44587, hashtext(document_id)) ensures it.
  SELECT e.id
    INTO v_latest_extraction_id
    FROM public.document_extractions e
   WHERE e.document_id = v_field.document_id
   ORDER BY e.version DESC
   LIMIT 1;

  IF v_field.extraction_id IS DISTINCT FROM v_latest_extraction_id THEN
    RAISE EXCEPTION
      'fn_verify_extracted_field: field % belongs to a superseded extraction version. '
      'Only fields from the latest extraction may be verified. '
      'Reprocess the document to create a new extraction, then verify its fields.',
      p_field_id;
  END IF;

  -- ── 8. CONFIRMED: reject if candidate_value is null or blank ──────────────
  IF p_verification_status = 'CONFIRMED' THEN
    IF v_candidate_value IS NULL OR trim(v_candidate_value) = '' THEN
      RAISE EXCEPTION
        'fn_verify_extracted_field: cannot CONFIRM field % because it has no machine-extracted '
        'candidate value. Use CORRECTED with an explicit value, REJECTED, or NOT_APPLICABLE.',
        p_field_id;
    END IF;
  END IF;

  -- ── 9. CORRECTED: trim and require non-empty verified_value ───────────────
  IF p_verification_status = 'CORRECTED' THEN
    v_verified_value_trim := trim(coalesce(p_verified_value, ''));
    IF v_verified_value_trim = '' THEN
      RAISE EXCEPTION
        'fn_verify_extracted_field: verified_value is required and must be non-empty for CORRECTED status';
    END IF;
  END IF;

  -- ── Derive snapshot verified_value and audit event type ───────────────────
  v_snapshot_verified := CASE p_verification_status
    WHEN 'CONFIRMED' THEN v_candidate_value
    WHEN 'CORRECTED' THEN v_verified_value_trim
    ELSE NULL
  END;

  v_audit_event_type := CASE p_verification_status
    WHEN 'CONFIRMED'      THEN 'DOCUMENT_FIELD_CONFIRMED'
    WHEN 'CORRECTED'      THEN 'DOCUMENT_FIELD_CORRECTED'
    WHEN 'REJECTED'       THEN 'DOCUMENT_FIELD_REJECTED'
    WHEN 'NOT_APPLICABLE' THEN 'DOCUMENT_FIELD_REJECTED'
    ELSE                       'DOCUMENT_FIELD_REJECTED'
  END;

  SELECT document_type INTO v_doc_type
    FROM public.documents WHERE id = v_field.document_id;

  -- ── 10. INSERT append-only verification history ───────────────────────────
  -- Permanent evidentiary record — never updated or deleted.
  -- snapshot values are SENSITIVE: never in audit_events, security_events, or logs.
  INSERT INTO public.document_field_verification_history (
    firm_id, case_id, document_id, extraction_id, field_id,
    verification_action,
    candidate_value_snapshot,
    verified_value_snapshot,
    verified_by
  ) VALUES (
    p_firm_id, v_field.case_id, v_field.document_id, v_field.extraction_id, p_field_id,
    p_verification_status,
    v_candidate_value,
    v_snapshot_verified,
    p_user_id
  );

  -- ── 11. UPDATE current field state ────────────────────────────────────────
  UPDATE public.document_extracted_fields
     SET verification_status = p_verification_status,
         verified_value       = v_snapshot_verified,
         verified_by          = p_user_id,
         verified_at          = now()
   WHERE id = p_field_id;

  -- ── 12. Write privacy-safe audit event ────────────────────────────────────
  -- IDs + field_name + verification_action only. No values, no text, no PII.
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
    )
  );

  -- ── 13. Return updated field ───────────────────────────────────────────────
  RETURN (
    SELECT to_jsonb(f) FROM public.document_extracted_fields f WHERE f.id = p_field_id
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
-- VERIFICATION QUERIES (Rev 3)
-- Run these after applying the migration to confirm correct setup.
-- All queries below are commented out — copy and run individually.
-- =============================================================================

-- ─────────────────────────────────────────────────────────────────────────────
-- A. authenticated has NO SELECT on document_extractions.extracted_text
-- ─────────────────────────────────────────────────────────────────────────────
-- SELECT grantee, column_name, privilege_type
--   FROM information_schema.column_privileges
--   WHERE table_schema   = 'public'
--     AND table_name     = 'document_extractions'
--     AND grantee        = 'authenticated'
--     AND column_name    = 'extracted_text'
--     AND privilege_type = 'SELECT';
-- Expected: ZERO rows.
-- (If any row appears, the column-level grant is misconfigured.)

-- ─────────────────────────────────────────────────────────────────────────────
-- B. authenticated safe-column SELECT exists for document_extractions
-- ─────────────────────────────────────────────────────────────────────────────
-- SELECT column_name, privilege_type
--   FROM information_schema.column_privileges
--   WHERE table_schema   = 'public'
--     AND table_name     = 'document_extractions'
--     AND grantee        = 'authenticated'
--     AND privilege_type = 'SELECT'
--   ORDER BY column_name;
-- Expected: rows for id, firm_id, case_id, document_id, version,
--   extraction_status, extractor_name, extractor_version, page_count,
--   character_count, failure_code, failure_message_safe, created_by,
--   created_at, completed_at.
-- extracted_text must NOT appear.

-- ─────────────────────────────────────────────────────────────────────────────
-- C. Verification-history RLS requires ADMIN or COMPLIANCE_OFFICER
-- ─────────────────────────────────────────────────────────────────────────────
-- SELECT tablename, policyname, permissive, cmd, qual
--   FROM pg_policies
--   WHERE schemaname = 'public'
--     AND tablename  = 'document_field_verification_history'
--   ORDER BY policyname;
-- Expected:
--   dfvh_require_aal2      — RESTRICTIVE, FOR SELECT, checks aal = 'aal2'
--   dfvh_select_admin_co_only — PERMISSIVE, FOR SELECT, checks firm + active + role IN (ADMIN, CO)

-- ─────────────────────────────────────────────────────────────────────────────
-- D. Tenant-isolation + role-restriction test matrix for verification history
-- ─────────────────────────────────────────────────────────────────────────────
-- All tests require a real authenticated Supabase session — PostgREST with a
-- valid JWT, or an @supabase/ssr client. SET ROLE alone cannot simulate
-- auth.uid() or AAL JWT claims and MUST NOT be used as a substitute.
--
-- Query under test (run as each actor below):
--   SELECT * FROM public.document_field_verification_history LIMIT 1;
--
-- Test matrix — RESTRICTIVE (aal2) AND PERMISSIVE (firm + role) must both pass:
--
--  # | Actor                              | AAL  | Expected
-- ───┼────────────────────────────────────┼──────┼──────────────────────────────
--  1 | same-firm ADMIN                    | aal2 | rows visible
--  2 | same-firm COMPLIANCE_OFFICER       | aal2 | rows visible
--  3 | same-firm RELATIONSHIP_MANAGER     | aal2 | zero rows  (role not in ADMIN/CO)
--  4 | same-firm VIEWER                   | aal2 | zero rows  (role not in ADMIN/CO)
--  5 | DIFFERENT-FIRM ADMIN               | aal2 | zero rows  (firm_id mismatch)
--  6 | DIFFERENT-FIRM COMPLIANCE_OFFICER  | aal2 | zero rows  (firm_id mismatch)
--  7 | same-firm ADMIN                    | aal1 | zero rows  (RESTRICTIVE aal2 fails)
--
-- Cases 5 and 6 prove the tenant-isolation fix. The scalar subquery:
--   firm_id = (SELECT p.firm_id FROM profiles p
--              WHERE p.id = auth.uid()
--                AND p.is_active = true
--                AND p.role IN ('ADMIN','COMPLIANCE_OFFICER'))
-- returns NULL for a different-firm actor (their profile row exists but the
-- outer row's firm_id ≠ their firm_id → the equality evaluates to NULL → FALSE).
-- The previous EXISTS form with `p.firm_id = firm_id` resolved both sides to
-- the profiles alias, making the condition a tautology and breaking this check.

-- ─────────────────────────────────────────────────────────────────────────────
-- E. Same advisory lock key in both fn_record_extraction and fn_verify_extracted_field
-- ─────────────────────────────────────────────────────────────────────────────
-- SELECT proname, prosrc
--   FROM pg_proc
--   WHERE proname IN ('fn_record_extraction', 'fn_verify_extracted_field')
--     AND pronamespace = 'public'::regnamespace;
-- Inspect prosrc for both functions.
-- Expected: both contain pg_advisory_xact_lock(44587, hashtext(
--   fn_record_extraction: hashtext(p_document_id::text)
--   fn_verify_extracted_field: hashtext(v_document_id::text)
-- The lock key is identical in structure: namespace=44587, key=hashtext(document_id::text).

-- ─────────────────────────────────────────────────────────────────────────────
-- F. Field verification uses SELECT ... FOR UPDATE row locking
-- ─────────────────────────────────────────────────────────────────────────────
-- SELECT prosrc FROM pg_proc
--   WHERE proname = 'fn_verify_extracted_field'
--     AND pronamespace = 'public'::regnamespace;
-- Expected: prosrc contains 'FOR UPDATE' after the advisory lock acquisition.
-- Confirm the ordering: pg_advisory_xact_lock appears before FOR UPDATE.

-- ─────────────────────────────────────────────────────────────────────────────
-- G. No direct INSERT/UPDATE/DELETE/TRUNCATE on any of the three tables
-- ─────────────────────────────────────────────────────────────────────────────
-- SELECT grantee, table_name, privilege_type
--   FROM information_schema.role_table_grants
--   WHERE table_schema = 'public'
--     AND table_name IN (
--       'document_extractions',
--       'document_extracted_fields',
--       'document_field_verification_history'
--     )
--     AND privilege_type IN ('INSERT','UPDATE','DELETE','TRUNCATE')
--   ORDER BY grantee, table_name;
-- Expected: ZERO rows.

-- ─────────────────────────────────────────────────────────────────────────────
-- H. service_role-only EXECUTE on both SECURITY DEFINER functions
-- ─────────────────────────────────────────────────────────────────────────────
-- SELECT routine_name, grantee, privilege_type
--   FROM information_schema.routine_privileges
--   WHERE routine_schema = 'public'
--     AND routine_name IN ('fn_record_extraction', 'fn_verify_extracted_field')
--   ORDER BY routine_name, grantee;
-- Expected: exactly two rows, both grantee=service_role, privilege_type=EXECUTE.
-- No rows for PUBLIC, anon, or authenticated.

-- ─────────────────────────────────────────────────────────────────────────────
-- Additional integrity checks (unchanged from Rev 2)
-- ─────────────────────────────────────────────────────────────────────────────

-- RLS enabled on all three tables:
-- SELECT relname, relrowsecurity FROM pg_class
--   WHERE relname IN (
--     'document_extractions','document_extracted_fields',
--     'document_field_verification_history'
--   ) AND relnamespace = 'public'::regnamespace;
-- Expected: relrowsecurity = true for all three.

-- SECURITY DEFINER + empty search_path on both functions:
-- SELECT proname, prosecdef, proconfig FROM pg_proc
--   WHERE proname IN ('fn_record_extraction','fn_verify_extracted_field')
--     AND pronamespace = 'public'::regnamespace;
-- Expected: prosecdef = true, proconfig = '{search_path=}' for both.

-- Role enforcement — fn_record_extraction rejects VIEWER:
-- SELECT fn_record_extraction('<doc>'::UUID,'<viewer>'::UUID,'<firm>'::UUID,'<case>'::UUID,
--   'pdf-parse','3.x','EXTRACTED',1,500,NULL,NULL,NULL,'[]'::JSONB);
-- Expected: raises "role 'VIEWER' is not permitted to process documents"

-- Role enforcement — fn_verify_extracted_field rejects RELATIONSHIP_MANAGER:
-- SELECT fn_verify_extracted_field('<field>'::UUID,'<rm_user>'::UUID,'<firm>'::UUID,'CONFIRMED',NULL);
-- Expected: raises "role 'RELATIONSHIP_MANAGER' is not permitted to verify extracted fields"

-- Document status check:
-- (Set document to status='Verified', then call fn_record_extraction.)
-- Expected: raises "must be in 'Uploaded' status to be processed"

-- NULL-candidate CONFIRMED:
-- (field with candidate_value=NULL; call fn_verify_extracted_field with 'CONFIRMED')
-- Expected: raises "cannot CONFIRM field ... because it has no machine-extracted candidate value"

-- Stale-extraction check:
-- (Process document twice → v1, v2; attempt to verify a field from v1)
-- Expected: raises "belongs to a superseded extraction version"

-- Versioning — reprocess creates new version alongside old:
-- SELECT document_id, version, extraction_status FROM public.document_extractions
--   ORDER BY document_id, version;
-- Expected: v1 and v2 both present after two process calls on the same document.

-- Verification history populated:
-- SELECT verification_action, verified_at FROM public.document_field_verification_history
--   WHERE field_id = '<field_id>' ORDER BY verified_at DESC;
-- Expected: one row per verify action.
