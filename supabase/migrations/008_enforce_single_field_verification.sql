-- =============================================================================
-- Migration 008 — Enforce single-decision immutability for extracted fields
-- =============================================================================
--
-- PROBLEM (migration 007 / 006 gap)
-- ──────────────────────────────────
-- fn_verify_extracted_field did not read or check the field's current
-- verification_status before writing. A field already in a terminal state
-- (CONFIRMED, CORRECTED, REJECTED, NOT_APPLICABLE) could be re-verified,
-- silently overwriting a completed human decision and appending a second
-- history row.
--
-- Confirmed test result (rollback-safe RPC test):
--   field issuer_name (v10), status NOT_APPLICABLE, history_rows = 1
--   Attempted: NOT_APPLICABLE → CONFIRMED
--   Function accepted the call — control gap confirmed.
--   Test transaction rolled back; field state unchanged.
--
-- ROOT CAUSE
-- ──────────
-- Two independent defects:
--
--   1. STRUCTURAL: f.verification_status was absent from the SELECT … FOR UPDATE
--      column list, so v_field.verification_status was NULL in every execution
--      path regardless of the committed row value.
--
--   2. LOGICAL: No guard existed anywhere in the function body that tested the
--      current field status. All existing guards validated the caller identity,
--      firm ownership, extraction staleness, or the consistency of the
--      requested new status with its own parameters — never the current state.
--
-- FIX (this migration)
-- ─────────────────────
-- CREATE OR REPLACE FUNCTION with exactly two additions to the migration 007
-- function body. Everything else is verbatim from migration 007.
--
-- CHANGE 1 — f.verification_status added to the FOR UPDATE column list.
--
--   Before:
--     SELECT f.id, f.firm_id, f.case_id, f.document_id, f.extraction_id,
--            f.field_name, f.candidate_value
--
--   After:
--     SELECT f.id, f.firm_id, f.case_id, f.document_id, f.extraction_id,
--            f.field_name, f.candidate_value, f.verification_status
--
-- CHANGE 2 — Immutability guard inserted after the stale-extraction check
--   and before the CONFIRMED null-candidate check:
--
--   IF v_field.verification_status <> 'PENDING' THEN
--     RAISE EXCEPTION ...;
--   END IF;
--
-- REQUIRED RESULT
-- ────────────────
-- Only fields whose committed database status is PENDING may be acted on by
-- fn_verify_extracted_field. A field in any terminal status is immutable
-- through this function. Amendment requires a new extraction version.
--
-- CONCURRENCY GUARANTEE
-- ──────────────────────
-- Locking sequence preserved and extended:
--   1. pg_advisory_xact_lock(44587, hashtext(document_id)) — document-level
--   2. SELECT … FOR UPDATE                                 — row-level
--   3. firm ownership + stale-extraction check             — identity/version
--   4. verification_status = PENDING guard (NEW)           — immutability
--   5. CONFIRMED / CORRECTED value validation              — consistency
--   6. UPDATE document_extracted_fields
--   7. INSERT document_field_verification_history
--   8. INSERT audit_events
--
-- For two concurrent reviewers on the same PENDING field:
--   - T1 acquires advisory lock, acquires FOR UPDATE, reads PENDING, proceeds,
--     commits (field → terminal status, 1 history row, 1 audit row).
--   - T2 acquires advisory lock, acquires FOR UPDATE, reads terminal status
--     (committed by T1 — FOR UPDATE forces a fresh read), hits guard → RAISE
--     EXCEPTION → rollback. T2 writes nothing.
--   - Result: exactly one decision recorded, exactly one history row.
--
-- SCOPE
-- ──────
-- Prospective only. No DML on any user-data table.
-- Does not touch: document_extracted_fields rows, document_field_verification_history,
-- audit_events, security_events, documents, document_extractions, or v1–v10 data.
--
-- VERIFICATION QUERIES
-- ─────────────────────
-- After applying, run:
--
--   -- 1. Confirm SECURITY DEFINER + empty search_path
--   SELECT proname, prosecdef, proconfig
--     FROM pg_proc
--    WHERE proname = 'fn_verify_extracted_field'
--      AND pronamespace = 'public'::regnamespace;
--   Expected: prosecdef = true, proconfig = '{search_path=}'
--
--   -- 2. Confirm service_role-only EXECUTE privilege
--   SELECT routine_name, grantee, privilege_type
--     FROM information_schema.routine_privileges
--    WHERE routine_schema = 'public'
--      AND routine_name   = 'fn_verify_extracted_field';
--   Expected: exactly one row — grantee = service_role, privilege_type = EXECUTE
--
--   -- 3. Confirm both changes are present in function body
--   SELECT prosrc FROM pg_proc
--    WHERE proname = 'fn_verify_extracted_field'
--      AND pronamespace = 'public'::regnamespace;
--   Inspect:
--     'f.verification_status' present in SELECT column list
--     'verification_status <> ''PENDING''' present
--     'DOCUMENT_FIELD_NOT_APPLICABLE' present (migration 007 fix retained)
-- =============================================================================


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
  -- verification_status is included so the immutability guard (step 7b) reads
  -- the authoritative committed value from the locked row.
  SELECT f.id, f.firm_id, f.case_id, f.document_id, f.extraction_id, f.field_name,
         f.candidate_value, f.verification_status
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

  -- ── 7b. Immutability guard: only PENDING fields may be verified ───────────
  -- Checked after advisory lock + FOR UPDATE, so v_field.verification_status
  -- reflects the latest committed value, serialised against concurrent
  -- verification attempts.
  -- For two concurrent reviewers on the same PENDING field:
  --   T1 acquires locks, passes this guard (PENDING), commits (field → terminal).
  --   T2 acquires locks, reads terminal status, is rejected here. T2 writes nothing.
  -- Exactly one decision is ever recorded per extraction field.
  IF v_field.verification_status <> 'PENDING' THEN
    RAISE EXCEPTION
      'fn_verify_extracted_field: field % has already been reviewed (current status: ''%''). Only PENDING fields may be verified. To amend a completed decision, reprocess the document to create a new extraction version.',
      p_field_id,
      v_field.verification_status;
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
    WHEN 'NOT_APPLICABLE' THEN 'DOCUMENT_FIELD_NOT_APPLICABLE'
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
