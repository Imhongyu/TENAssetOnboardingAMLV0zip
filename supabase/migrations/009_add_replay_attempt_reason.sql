-- =============================================================================
-- TEN Asset AML Workbench — Phase 2D — Add REPLAY_ATTEMPT rejection reason
-- Run in Supabase SQL Editor after migration 008.
--
-- ⚠  DO NOT apply automatically. Review fully before execution.
-- =============================================================================
--
-- WHAT THIS MIGRATION DOES
-- ────────────────────────
-- Adds 'REPLAY_ATTEMPT' to the v_allowed_reason_codes whitelist inside
-- fn_log_security_event so that the finalize route can log a distinct
-- DOCUMENT_UPLOAD_REJECTED event when an already-consumed upload intent is
-- re-submitted.
--
-- WHY A SEPARATE CODE (NOT 'FINALIZATION_FAILED')
-- ─────────────────────────────────────────────────
-- 'FINALIZATION_FAILED' already represents two technical failures:
--   (a) Storage download error during finalize, and
--   (b) fn_finalize_document_upload DB call failure.
-- Overloading it with replay/double-finalization attempts would prevent a
-- security analyst from distinguishing automated replay attacks from
-- transient infrastructure failures in security_events queries.
-- For an AML workbench, these are materially distinct signals.
--
-- WHAT IS UNCHANGED
-- ─────────────────
-- • All other event types and their constraints are verbatim from migration 006.
-- • The function signature (UUID, UUID, TEXT, UUID, JSONB) is unchanged.
-- • SECURITY DEFINER, search_path = '', and all privilege grants are unchanged.
-- • No other migrations (001–008) are modified.
-- • No application tables, RLS policies, or triggers are changed.
-- • No historical rows in security_events are modified.
--
-- VERIFICATION QUERIES (run after applying)
-- ─────────────────────────────────────────
-- 1. Confirm the function exists and is SECURITY DEFINER:
--    SELECT proname, prosecdef FROM pg_proc
--     WHERE proname = 'fn_log_security_event'
--       AND pronamespace = 'public'::regnamespace;
--    Expected: prosecdef = true
--
-- 2. Confirm REPLAY_ATTEMPT is now accepted (should log without error):
--    SELECT public.fn_log_security_event(
--      '<valid_user_uuid>',
--      '<valid_firm_uuid>',
--      'DOCUMENT_UPLOAD_REJECTED',
--      '<valid_case_uuid_belonging_to_firm>',
--      '{"reason_code": "REPLAY_ATTEMPT"}'::jsonb
--    );
--    Then verify in security_events:
--    SELECT metadata FROM public.security_events
--     WHERE event_type = 'DOCUMENT_UPLOAD_REJECTED'
--     ORDER BY created_at DESC LIMIT 1;
--    Expected: {"reason_code": "REPLAY_ATTEMPT"}
--
-- 3. Confirm EXECUTE privilege — service_role granted, others denied:
--    SELECT grantee, privilege_type
--      FROM information_schema.routine_privileges
--     WHERE routine_name = 'fn_log_security_event'
--       AND routine_schema = 'public'
--     ORDER BY grantee;
-- =============================================================================

-- ── Re-create fn_log_security_event with REPLAY_ATTEMPT in reason whitelist ──
-- Full CREATE OR REPLACE. Signature unchanged: (UUID, UUID, TEXT, UUID, JSONB).
-- Only change from migration 006: 'REPLAY_ATTEMPT' added to v_allowed_reason_codes.
-- All other event types, constraints, and logic are verbatim from migration 006.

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
  -- Phase 2D: REPLAY_ATTEMPT added. All others are verbatim from migration 006.
  v_allowed_reason_codes TEXT[] := ARRAY[
    'INVALID_MIME', 'INVALID_EXTENSION', 'INVALID_SIGNATURE',
    'FILE_TOO_LARGE', 'ZERO_BYTE_FILE', 'INTENT_EXPIRED',
    'HASH_FAILED', 'FINALIZATION_FAILED',
    'REPLAY_ATTEMPT'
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


-- ── Re-assert privileges (unchanged from migration 006) ───────────────────────

REVOKE EXECUTE
  ON FUNCTION public.fn_log_security_event(UUID, UUID, TEXT, UUID, JSONB)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE
  ON FUNCTION public.fn_log_security_event(UUID, UUID, TEXT, UUID, JSONB)
  TO service_role;
