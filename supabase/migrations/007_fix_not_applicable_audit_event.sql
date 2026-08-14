-- =============================================================================
-- Migration 007 — Fix NOT_APPLICABLE audit-event classification
-- =============================================================================
--
-- PROBLEM (migration 006 defect)
-- ─────────────────────────────
-- fn_verify_extracted_field contained a copy-paste error in the CASE expression
-- that maps p_verification_status → v_audit_event_type:
--
--   WHEN 'NOT_APPLICABLE' THEN 'DOCUMENT_FIELD_REJECTED'   ← wrong
--
-- When a human reviewer selected NOT_APPLICABLE for an extracted field, the
-- business audit event written to public.audit_events received:
--
--   event_type = 'DOCUMENT_FIELD_REJECTED'
--
-- instead of the semantically correct:
--
--   event_type = 'DOCUMENT_FIELD_NOT_APPLICABLE'
--
-- The description column was already correct ('Document field not_applicable: <field>')
-- and the new_value JSONB already contained '"verification_action":"NOT_APPLICABLE"'.
-- Only event_type was misclassified.
--
-- FIX (this migration)
-- ────────────────────
-- CREATE OR REPLACE FUNCTION replaces the function in-place.
-- The ENTIRE function body is reproduced verbatim from migration 006 with
-- ONE token changed:
--
--   WHEN 'NOT_APPLICABLE' THEN 'DOCUMENT_FIELD_REJECTED'
-- →  WHEN 'NOT_APPLICABLE' THEN 'DOCUMENT_FIELD_NOT_APPLICABLE'
--
-- All security properties, lock semantics, parameter types, return type, and
-- grant/revoke statements are preserved exactly.
--
-- SCOPE
-- ─────
-- • Prospective only — existing audit_events rows are historical records and
--   must not be retroactively updated (audit tables are append-only).
-- • No enum or CHECK constraint change required — audit_events.event_type is
--   TEXT NOT NULL (no constraint on allowed values).
-- • No application TypeScript change required.
-- • No UI change required.
-- • No RLS, privilege, or schema change required.
--
-- VERIFICATION
-- ────────────
-- After applying, run:
--
--   SELECT proname, prosecdef, proconfig
--     FROM pg_proc
--    WHERE proname = 'fn_verify_extracted_field'
--      AND pronamespace = 'public'::regnamespace;
--   Expected: prosecdef = true, proconfig = '{search_path=}'
--
--   SELECT routine_name, grantee, privilege_type
--     FROM information_schema.routine_privileges
--    WHERE routine_schema = 'public'
--      AND routine_name   = 'fn_verify_extracted_field';
--   Expected: exactly one row — grantee = service_role, privilege_type = EXECUTE
--
--   SELECT prosrc FROM pg_proc
--    WHERE proname = 'fn_verify_extracted_field'
--      AND pronamespace = 'public'::regnamespace;
--   Inspect: confirm 'DOCUMENT_FIELD_NOT_APPLICABLE' present,
--            confirm 'NOT_APPLICABLE' THEN 'DOCUMENT_FIELD_REJECTED' absent.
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
