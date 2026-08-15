-- =============================================================================
-- MIGRATION 013 — Fix pg_advisory_xact_lock signature in PI write RPCs
-- =============================================================================
--
-- BUG
-- ───
-- Migration 012 called:
--
--   pg_advisory_xact_lock(bigint, bigint)
--
-- PostgreSQL does not provide a two-BIGINT overload.  The valid overloads are:
--
--   pg_advisory_xact_lock(bigint)          -- single 64-bit key
--   pg_advisory_xact_lock(integer, integer) -- two 32-bit keys
--
-- This caused the live error:
--   "function pg_advisory_xact_lock(bigint, bigint) does not exist"
--
-- FIX
-- ───
-- Replace every two-argument call with a single BIGINT key derived via
-- pg_catalog.hashtextextended(text, bigint) which returns INT8 (= BIGINT).
-- A distinct namespace per action plus the relevant scope UUID ensures the
-- lock key is globally unique within a PostgreSQL instance.
--
--   Namespace                  Scope UUID
--   PI_CASE_CLASSIFICATION     p_case_id
--   PI_ELIGIBILITY_ASSESSMENT  p_pi_financial_evidence_id
--   PI_FX_CONVERSION           p_pi_financial_evidence_id
--
-- SCOPE
-- ─────
-- Only the three affected RPC functions are replaced.  No tables, indexes,
-- policies, seeds, or other objects from migrations 001–012 are touched.
-- All existing SECURITY DEFINER behaviour, auth gates, audit events, and
-- privilege grants are preserved verbatim.
--
-- APPLICATION
-- ───────────
-- Apply this migration in the Supabase SQL Editor AFTER Migration 012.
-- No verification queries are required beyond confirming no error on apply.
-- =============================================================================


-- =============================================================================
-- 1.  fn_set_pi_case_classification
-- =============================================================================

CREATE OR REPLACE FUNCTION public.fn_set_pi_case_classification(
  p_case_id             UUID,
  p_classification_code TEXT,
  p_note                TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id       UUID;
  v_profile       RECORD;
  v_aal           TEXT;
  v_case          RECORD;
  v_config        RECORD;
  v_old_id        UUID;
  v_new_id        UUID;
  v_now           TIMESTAMPTZ;
BEGIN
  v_now := now();

  -- ── 1. Authenticated caller ────────────────────────────────────────────────
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'fn_set_pi_case_classification: unauthenticated call'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- ── 2. Active profile ──────────────────────────────────────────────────────
  SELECT id, firm_id, role, is_active INTO v_profile
  FROM public.profiles WHERE id = v_user_id;
  IF NOT FOUND OR NOT v_profile.is_active THEN
    RAISE EXCEPTION 'fn_set_pi_case_classification: no active profile for caller'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- ── 3. AAL2 ───────────────────────────────────────────────────────────────
  v_aal := (auth.jwt() ->> 'aal');
  IF v_aal IS DISTINCT FROM 'aal2' THEN
    RAISE EXCEPTION 'fn_set_pi_case_classification: AAL2 MFA verification required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- ── 4. Permitted role ──────────────────────────────────────────────────────
  IF v_profile.role NOT IN ('ADMIN', 'COMPLIANCE_OFFICER') THEN
    RAISE EXCEPTION 'fn_set_pi_case_classification: role % is not permitted; requires ADMIN or COMPLIANCE_OFFICER',
      v_profile.role
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- ── 5. Case belongs to caller's firm ──────────────────────────────────────
  SELECT id, firm_id INTO v_case
  FROM public.cases
  WHERE id = p_case_id AND firm_id = v_profile.firm_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_set_pi_case_classification: case not found or does not belong to caller firm'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- ── 6. Classification code must exist and be active for this firm ──────────
  SELECT id, classification_code INTO v_config
  FROM public.pi_classification_config
  WHERE firm_id = v_profile.firm_id
    AND classification_code = p_classification_code
    AND is_active = true;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_set_pi_case_classification: classification_code ''%'' not found or inactive for this firm',
      p_classification_code;
  END IF;

  -- ── 7. Acquire advisory lock (covers first-record case) ───────────────────
  -- FIX (Migration 013): replaced two-BIGINT call (unsupported overload) with
  -- a single BIGINT key produced by hashtextextended.  The namespace prefix
  -- PI_CASE_CLASSIFICATION plus firm_id and case_id makes the key unique.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'PI_CASE_CLASSIFICATION:' || v_profile.firm_id::TEXT || ':' || p_case_id::TEXT,
      0
    )
  );

  -- ── 8. Supersede existing active classification if present ─────────────────
  v_new_id := gen_random_uuid();

  SELECT id INTO v_old_id
  FROM public.pi_case_classifications
  WHERE firm_id = v_profile.firm_id
    AND case_id = p_case_id
    AND superseded_at IS NULL
  FOR UPDATE;                          -- row-level lock on existing active row

  IF FOUND AND v_old_id IS NOT NULL THEN
    -- Step 1: remove from partial unique index BEFORE inserting new row
    UPDATE public.pi_case_classifications
    SET superseded_at = v_now,
        superseded_by = v_new_id
    WHERE id = v_old_id;
  END IF;

  -- ── 9. Insert new active classification ───────────────────────────────────
  INSERT INTO public.pi_case_classifications (
    id, firm_id, case_id, classification_config_id, classification_code,
    selected_by, selected_at, note, superseded_at, superseded_by, created_at
  ) VALUES (
    v_new_id, v_profile.firm_id, p_case_id, v_config.id, v_config.classification_code,
    v_user_id, v_now, p_note, NULL, NULL, v_now
  );

  -- ── 10. Audit event ────────────────────────────────────────────────────────
  -- Safe fields only: case_id, classification codes, actor_id
  -- No financial values, no note content
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type, entity_type, entity_id,
    description, new_value, created_at
  ) VALUES (
    v_profile.firm_id, p_case_id, v_user_id,
    'PI_CASE_CLASSIFICATION_SET',
    'PI_CLASSIFICATION', v_new_id::TEXT,
    'PI case classification set to ' || v_config.classification_code,
    jsonb_build_object(
      'case_id',                p_case_id,
      'new_classification_code', v_config.classification_code,
      'old_classification_id',   v_old_id,
      'actor_id',                v_user_id
    ),
    v_now
  );

  RETURN jsonb_build_object(
    'ok',                  true,
    'pi_classification_id', v_new_id,
    'classification_code', v_config.classification_code
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_set_pi_case_classification(UUID, TEXT, TEXT)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.fn_set_pi_case_classification(UUID, TEXT, TEXT)
  TO authenticated;


-- =============================================================================
-- 2.  fn_record_pi_eligibility_assessment
-- =============================================================================

CREATE OR REPLACE FUNCTION public.fn_record_pi_eligibility_assessment(
  p_pi_financial_evidence_id UUID,
  p_is_qualifying            BOOLEAN,
  p_eligibility_basis        TEXT,
  p_note                     TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id  UUID;
  v_profile  RECORD;
  v_aal      TEXT;
  v_evidence RECORD;
  v_old_id   UUID;
  v_new_id   UUID;
  v_now      TIMESTAMPTZ;
BEGIN
  v_now := now();

  -- ── 1. Authenticated caller ────────────────────────────────────────────────
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'fn_record_pi_eligibility_assessment: unauthenticated call'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- ── 2. Active profile ──────────────────────────────────────────────────────
  SELECT id, firm_id, role, is_active INTO v_profile
  FROM public.profiles WHERE id = v_user_id;
  IF NOT FOUND OR NOT v_profile.is_active THEN
    RAISE EXCEPTION 'fn_record_pi_eligibility_assessment: no active profile for caller'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- ── 3. AAL2 ───────────────────────────────────────────────────────────────
  v_aal := (auth.jwt() ->> 'aal');
  IF v_aal IS DISTINCT FROM 'aal2' THEN
    RAISE EXCEPTION 'fn_record_pi_eligibility_assessment: AAL2 MFA verification required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- ── 4. Permitted role ──────────────────────────────────────────────────────
  IF v_profile.role NOT IN ('ADMIN', 'COMPLIANCE_OFFICER') THEN
    RAISE EXCEPTION 'fn_record_pi_eligibility_assessment: role % is not permitted; requires ADMIN or COMPLIANCE_OFFICER',
      v_profile.role
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- ── 5. Evidence exists and belongs to caller's firm ───────────────────────
  SELECT id, case_id INTO v_evidence
  FROM public.pi_financial_evidence
  WHERE id = p_pi_financial_evidence_id AND firm_id = v_profile.firm_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_record_pi_eligibility_assessment: evidence not found or does not belong to caller firm'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- ── 6. Advisory lock ──────────────────────────────────────────────────────
  -- FIX (Migration 013): replaced two-BIGINT call (unsupported overload) with
  -- a single BIGINT key produced by hashtextextended.  The namespace prefix
  -- PI_ELIGIBILITY_ASSESSMENT plus firm_id and evidence_id makes the key unique.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'PI_ELIGIBILITY_ASSESSMENT:' || v_profile.firm_id::TEXT || ':' || p_pi_financial_evidence_id::TEXT,
      0
    )
  );

  -- ── 7. Supersede existing active assessment if present ────────────────────
  v_new_id := gen_random_uuid();

  SELECT id INTO v_old_id
  FROM public.pi_eligibility_assessments
  WHERE firm_id                = v_profile.firm_id
    AND pi_financial_evidence_id = p_pi_financial_evidence_id
    AND superseded_at IS NULL
  FOR UPDATE;

  IF FOUND AND v_old_id IS NOT NULL THEN
    UPDATE public.pi_eligibility_assessments
    SET superseded_at = v_now,
        superseded_by = v_new_id
    WHERE id = v_old_id;
  END IF;

  -- ── 8. Insert new active assessment ───────────────────────────────────────
  INSERT INTO public.pi_eligibility_assessments (
    id, firm_id, pi_financial_evidence_id,
    is_qualifying, eligibility_basis, note,
    assessed_by, assessed_at, superseded_at, superseded_by, created_at
  ) VALUES (
    v_new_id, v_profile.firm_id, p_pi_financial_evidence_id,
    p_is_qualifying, p_eligibility_basis, p_note,
    v_user_id, v_now, NULL, NULL, v_now
  );

  -- ── 9. Audit event ────────────────────────────────────────────────────────
  -- is_qualifying is intentionally EXCLUDED — it is a compliance conclusion.
  -- Log the action only; the assessment row is the authoritative record.
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type, entity_type, entity_id,
    description, new_value, created_at
  ) VALUES (
    v_profile.firm_id, v_evidence.case_id, v_user_id,
    'PI_ELIGIBILITY_ASSESSED',
    'PI_ELIGIBILITY_ASSESSMENT', v_new_id::TEXT,
    'PI eligibility assessment recorded for evidence ' || p_pi_financial_evidence_id,
    jsonb_build_object(
      'case_id',                 v_evidence.case_id,
      'pi_financial_evidence_id', p_pi_financial_evidence_id,
      'eligibility_basis',        p_eligibility_basis,
      'actor_id',                 v_user_id
      -- is_qualifying deliberately excluded
    ),
    v_now
  );

  RETURN jsonb_build_object(
    'ok',                         true,
    'eligibility_assessment_id',  v_new_id
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_record_pi_eligibility_assessment(UUID, BOOLEAN, TEXT, TEXT)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.fn_record_pi_eligibility_assessment(UUID, BOOLEAN, TEXT, TEXT)
  TO authenticated;


-- =============================================================================
-- 3.  fn_record_pi_fx_conversion
-- =============================================================================

CREATE OR REPLACE FUNCTION public.fn_record_pi_fx_conversion(
  p_pi_financial_evidence_id UUID,
  p_hkd_equivalent           NUMERIC,
  p_fx_rate                  NUMERIC,
  p_fx_rate_source           TEXT,
  p_fx_rate_date             DATE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id  UUID;
  v_profile  RECORD;
  v_aal      TEXT;
  v_evidence RECORD;
  v_old_id   UUID;
  v_new_id   UUID;
  v_now      TIMESTAMPTZ;
BEGIN
  v_now := now();

  -- ── 1. Authenticated caller ────────────────────────────────────────────────
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'fn_record_pi_fx_conversion: unauthenticated call'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- ── 2. Active profile ──────────────────────────────────────────────────────
  SELECT id, firm_id, role, is_active INTO v_profile
  FROM public.profiles WHERE id = v_user_id;
  IF NOT FOUND OR NOT v_profile.is_active THEN
    RAISE EXCEPTION 'fn_record_pi_fx_conversion: no active profile for caller'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- ── 3. AAL2 ───────────────────────────────────────────────────────────────
  v_aal := (auth.jwt() ->> 'aal');
  IF v_aal IS DISTINCT FROM 'aal2' THEN
    RAISE EXCEPTION 'fn_record_pi_fx_conversion: AAL2 MFA verification required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- ── 4. Permitted role ──────────────────────────────────────────────────────
  IF v_profile.role NOT IN ('ADMIN', 'COMPLIANCE_OFFICER') THEN
    RAISE EXCEPTION 'fn_record_pi_fx_conversion: role % is not permitted; requires ADMIN or COMPLIANCE_OFFICER',
      v_profile.role
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- ── 5. Evidence exists and belongs to caller's firm ───────────────────────
  SELECT id, case_id, original_currency INTO v_evidence
  FROM public.pi_financial_evidence
  WHERE id = p_pi_financial_evidence_id AND firm_id = v_profile.firm_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_record_pi_fx_conversion: evidence not found or does not belong to caller firm'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- ── 6. Validate inputs ────────────────────────────────────────────────────
  IF p_hkd_equivalent <= 0 THEN
    RAISE EXCEPTION 'fn_record_pi_fx_conversion: hkd_equivalent must be positive'
      USING ERRCODE = 'check_violation';
  END IF;
  IF p_fx_rate <= 0 THEN
    RAISE EXCEPTION 'fn_record_pi_fx_conversion: fx_rate must be positive'
      USING ERRCODE = 'check_violation';
  END IF;
  IF p_fx_rate_source IS NULL OR length(trim(p_fx_rate_source)) = 0 THEN
    RAISE EXCEPTION 'fn_record_pi_fx_conversion: fx_rate_source is required'
      USING ERRCODE = 'check_violation';
  END IF;
  IF p_fx_rate_date IS NULL THEN
    RAISE EXCEPTION 'fn_record_pi_fx_conversion: fx_rate_date is required'
      USING ERRCODE = 'check_violation';
  END IF;

  -- ── 7. Advisory lock ──────────────────────────────────────────────────────
  -- FIX (Migration 013): replaced two-BIGINT call (unsupported overload) with
  -- a single BIGINT key produced by hashtextextended.  The namespace prefix
  -- PI_FX_CONVERSION plus firm_id and evidence_id makes the key unique.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'PI_FX_CONVERSION:' || v_profile.firm_id::TEXT || ':' || p_pi_financial_evidence_id::TEXT,
      0
    )
  );

  -- ── 8. Supersede existing active FX conversion if present ─────────────────
  v_new_id := gen_random_uuid();

  SELECT id INTO v_old_id
  FROM public.pi_fx_conversions
  WHERE firm_id                = v_profile.firm_id
    AND pi_financial_evidence_id = p_pi_financial_evidence_id
    AND superseded_at IS NULL
  FOR UPDATE;

  IF FOUND AND v_old_id IS NOT NULL THEN
    UPDATE public.pi_fx_conversions
    SET superseded_at = v_now,
        superseded_by = v_new_id
    WHERE id = v_old_id;
  END IF;

  -- ── 9. Insert new FX conversion ───────────────────────────────────────────
  INSERT INTO public.pi_fx_conversions (
    id, firm_id, pi_financial_evidence_id,
    hkd_equivalent, fx_rate, fx_rate_source, fx_rate_date,
    converted_by, converted_at, superseded_at, superseded_by, created_at
  ) VALUES (
    v_new_id, v_profile.firm_id, p_pi_financial_evidence_id,
    p_hkd_equivalent, p_fx_rate, p_fx_rate_source, p_fx_rate_date,
    v_user_id, v_now, NULL, NULL, v_now
  );

  -- ── 10. Audit event ───────────────────────────────────────────────────────
  -- hkd_equivalent, fx_rate, original amounts intentionally EXCLUDED.
  -- FX rate source and date are metadata (not financial amounts); safe to log.
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type, entity_type, entity_id,
    description, new_value, created_at
  ) VALUES (
    v_profile.firm_id, v_evidence.case_id, v_user_id,
    'PI_FX_CONVERSION_RECORDED',
    'PI_FX_CONVERSION', v_new_id::TEXT,
    'PI FX conversion recorded for evidence ' || p_pi_financial_evidence_id,
    jsonb_build_object(
      'case_id',                 v_evidence.case_id,
      'pi_financial_evidence_id', p_pi_financial_evidence_id,
      'fx_rate_source',           p_fx_rate_source,
      'fx_rate_date',             p_fx_rate_date::TEXT,
      'actor_id',                 v_user_id
      -- hkd_equivalent, fx_rate, original_amount, original_currency: deliberately excluded
    ),
    v_now
  );

  RETURN jsonb_build_object(
    'ok',               true,
    'fx_conversion_id', v_new_id
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_record_pi_fx_conversion(UUID, NUMERIC, NUMERIC, TEXT, DATE)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.fn_record_pi_fx_conversion(UUID, NUMERIC, NUMERIC, TEXT, DATE)
  TO authenticated;


-- =============================================================================
-- MIGRATION 013 COMPLETE
-- =============================================================================
--
-- CHANGES
-- ───────
-- fn_set_pi_case_classification        advisory lock fixed (single BIGINT)
-- fn_record_pi_eligibility_assessment  advisory lock fixed (single BIGINT)
-- fn_record_pi_fx_conversion           advisory lock fixed (single BIGINT)
--
-- NO OTHER OBJECTS CHANGED.
--
-- INVARIANTS (POST-MIGRATION)
-- ────────────────────────────
-- All invariants from Migration 012 remain in force.
-- Next migration: 014
-- =============================================================================
