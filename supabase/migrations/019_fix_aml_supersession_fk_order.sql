-- ============================================================
-- MIGRATION 019 — FIX AML SUPERSESSION FK ORDERING
-- ============================================================
-- Migration 018 is applied and immutable.
--
-- ROOT CAUSE
-- ----------
-- Both fn_create_aml_assessment and fn_save_aml_response used a two-step
-- supersession pattern:
--
--   1. UPDATE old row  SET superseded_by = <new UUID>   ← FK violation:
--   2. INSERT new row  id = <new UUID>                    new row absent
--
-- aml_assessments.superseded_by and aml_responses.superseded_by are
-- immediate (non-DEFERRABLE) self-referencing foreign keys.  Assigning
-- a UUID that does not yet exist in the same table raises:
--
--   ERROR: 23503 — insert or update on table "aml_responses" violates
--   foreign key constraint "aml_responses_superseded_by_fkey"
--
-- FIX — THREE-STEP SUPERSESSION
-- ------------------------------
-- A. Generate v_new_id.
-- B. Identify / lock existing active row.
-- C. UPDATE old row:  superseded_at = now(), superseded_by = NULL
--      (deactivates old row; no invalid FK reference yet)
-- D. INSERT new row with id = v_new_id.
-- E. UPDATE old row:  superseded_by = v_new_id
--      (back-fill now that the referenced row exists)
--
-- The FK is NEVER weakened or removed.  All three steps run inside the
-- existing RPC transaction, so the committed state is always:
--
--   OLD ROW : superseded_at IS NOT NULL, superseded_by = new row id
--   NEW ROW : superseded_at IS NULL,     superseded_by IS NULL
--
-- NO OTHER CHANGES
-- ----------------
-- No tables created or dropped.
-- No seed data changed.
-- All security, validation, applicability, audit, and advisory-lock
-- behaviour from Migration 018 is preserved unchanged.
-- ============================================================


-- ============================================================
-- SECTION 1 — fn_create_aml_assessment (REPLACEMENT)
-- ============================================================
-- Replaces the version created in Migration 018.
-- Only the assessment-supersession block changes (steps C→E).
-- All other logic, security gates, and audit events are identical.

CREATE OR REPLACE FUNCTION public.fn_create_aml_assessment(
  p_case_id               UUID,
  p_client_type_snapshot  TEXT,
  p_effective_date        DATE,
  p_review_date           DATE DEFAULT NULL
)
  RETURNS UUID
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_profile        RECORD;
  v_case           RECORD;
  v_version        RECORD;
  v_new_id         UUID;
  v_existing_id    UUID;
  v_inherited_key  UUID;
  v_firm_rule      RECORD;
BEGIN
  -- ── 1. Auth: profile must exist, be active ────────────────────────────────
  SELECT p.id, p.firm_id, p.role, p.is_active
    INTO v_profile
    FROM public.profiles p
   WHERE p.id = auth.uid() AND p.is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_create_aml_assessment: not authenticated or profile inactive';
  END IF;

  -- ── 2. AAL2 ───────────────────────────────────────────────────────────────
  IF (SELECT (auth.jwt() -> 'aal')::text) IS DISTINCT FROM '"aal2"' THEN
    RAISE EXCEPTION 'fn_create_aml_assessment: AAL2 MFA required';
  END IF;

  -- ── 3. Role: ADMIN or COMPLIANCE_OFFICER only ─────────────────────────────
  IF v_profile.role NOT IN ('ADMIN', 'COMPLIANCE_OFFICER') THEN
    RAISE EXCEPTION 'fn_create_aml_assessment: ADMIN or COMPLIANCE_OFFICER role required';
  END IF;

  -- ── 4. Validate client_type_snapshot ─────────────────────────────────────
  IF p_client_type_snapshot NOT IN ('INDIVIDUAL', 'CORPORATE_PARTNERSHIP', 'TRUST') THEN
    RAISE EXCEPTION 'fn_create_aml_assessment: client_type_snapshot must be INDIVIDUAL, CORPORATE_PARTNERSHIP, or TRUST; got ''%''',
      p_client_type_snapshot;
  END IF;

  -- ── 5. Advisory lock: (firm × case) ──────────────────────────────────────
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'AML_ASSESSMENT_CREATE:' || v_profile.firm_id::text || ':' || p_case_id::text,
      0
    )
  );

  -- ── 6. Case belongs to this firm; validate client_type consistency ─────────
  SELECT id, firm_id, client_type INTO v_case
    FROM public.cases
   WHERE id = p_case_id AND firm_id = v_profile.firm_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_create_aml_assessment: case not found or does not belong to firm';
  END IF;

  -- Snapshot consistency: Individual → INDIVIDUAL; Corporate/Institutional → not INDIVIDUAL
  IF v_case.client_type = 'Individual' AND p_client_type_snapshot <> 'INDIVIDUAL' THEN
    RAISE EXCEPTION 'fn_create_aml_assessment: case client_type is Individual; p_client_type_snapshot must be INDIVIDUAL, got ''%''',
      p_client_type_snapshot;
  END IF;
  IF v_case.client_type = 'Corporate / Institutional' AND p_client_type_snapshot = 'INDIVIDUAL' THEN
    RAISE EXCEPTION 'fn_create_aml_assessment: case client_type is Corporate / Institutional; p_client_type_snapshot must be CORPORATE_PARTNERSHIP or TRUST, not INDIVIDUAL';
  END IF;

  -- ── 7. Active questionnaire version for this firm ─────────────────────────
  SELECT id, version_code INTO v_version
    FROM public.aml_questionnaire_versions
   WHERE firm_id  = v_profile.firm_id
     AND is_active = true
     AND effective_to IS NULL
   ORDER BY effective_from DESC
   LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_create_aml_assessment: no active questionnaire version found for firm';
  END IF;

  -- ── 8. Pre-generate new assessment ID ────────────────────────────────────
  v_new_id := gen_random_uuid();

  -- ── 9. Check for existing active assessment ───────────────────────────────
  SELECT id, assessment_key INTO v_existing_id, v_inherited_key
    FROM public.aml_assessments
   WHERE firm_id = v_profile.firm_id
     AND case_id = p_case_id
     AND superseded_at IS NULL;

  IF FOUND THEN
    -- ── 9a. Step C: deactivate old assessment; defer superseded_by ───────────
    -- Sets superseded_at so the partial unique index (WHERE superseded_at IS NULL)
    -- releases the active slot.  superseded_by stays NULL until the new row exists.
    UPDATE public.aml_assessments
       SET superseded_at = now(),
           superseded_by = NULL      -- back-filled in step 9c after INSERT
     WHERE id = v_existing_id;

    -- Emit supersede audit event (metadata only; no response content)
    INSERT INTO public.audit_events (
      firm_id, case_id, user_id, event_type,
      entity_type, entity_id,
      description, old_value
    ) VALUES (
      v_profile.firm_id, p_case_id, auth.uid(),
      'AML_ASSESSMENT_SUPERSEDED',
      'AML_ASSESSMENT', v_existing_id::TEXT,
      'AML assessment superseded by new assessment',
      jsonb_build_object(
        'superseded_assessment_id', v_existing_id,
        'new_assessment_id',        v_new_id
      )
    );
  ELSE
    -- First assessment for this case: generate a fresh assessment_key
    v_inherited_key := gen_random_uuid();
  END IF;

  -- ── 9b. Step D: Insert new assessment ────────────────────────────────────
  -- (assessment_key inherited from prior active assessment, or fresh UUID above)
  INSERT INTO public.aml_assessments (
    id,
    firm_id, case_id,
    client_type_snapshot,
    questionnaire_version_id,
    assessment_key,
    effective_date, review_date,
    created_by
  ) VALUES (
    v_new_id,
    v_profile.firm_id, p_case_id,
    p_client_type_snapshot,
    v_version.id,
    v_inherited_key,
    p_effective_date, p_review_date,
    auth.uid()
  );

  -- ── 9c. Step E: Back-fill superseded_by on old assessment ────────────────
  -- The new row now exists, so the self-referencing FK is satisfiable.
  IF v_existing_id IS NOT NULL THEN
    UPDATE public.aml_assessments
       SET superseded_by = v_new_id
     WHERE id = v_existing_id;
  END IF;

  -- ── 10. Auto-create firm-rule responses ───────────────────────────────────
  -- For each active firm rule whose question belongs to the assessment's
  -- questionnaire version, insert a FIRM_RULE response row.
  FOR v_firm_rule IN
    SELECT fr.id            AS rule_id,
           fr.rule_code,
           fr.question_config_id,
           qc.question_code,
           qc.section,
           fr.forced_response_value
      FROM public.aml_firm_rules fr
      JOIN public.aml_question_config qc
        ON qc.id = fr.question_config_id
     WHERE fr.firm_id                    = v_profile.firm_id
       AND qc.questionnaire_version_id   = v_version.id
       AND fr.is_active                  = true
       AND qc.is_active                  = true
  LOOP
    INSERT INTO public.aml_responses (
      firm_id, aml_assessment_id,
      question_config_id,
      question_code_snapshot, section_snapshot,
      response_value,
      response_status,
      response_origin,
      firm_rule_id,
      recorded_by
    ) VALUES (
      v_profile.firm_id, v_new_id,
      v_firm_rule.question_config_id,
      v_firm_rule.question_code, v_firm_rule.section,
      v_firm_rule.forced_response_value,
      'ANSWERED',
      'FIRM_RULE',
      v_firm_rule.rule_id,
      NULL   -- no human actor for firm-rule responses
    )
    ON CONFLICT DO NOTHING;  -- idempotent: skip if response already exists (re-run safety)
  END LOOP;

  -- ── 11. Audit event — assessment created ──────────────────────────────────
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type,
    entity_type, entity_id,
    description, new_value
  ) VALUES (
    v_profile.firm_id, p_case_id, auth.uid(),
    'AML_ASSESSMENT_CREATED',
    'AML_ASSESSMENT', v_new_id::TEXT,
    'AML assessment created for case',
    jsonb_build_object(
      'assessment_id',               v_new_id,
      'client_type_snapshot',        p_client_type_snapshot,
      'questionnaire_version_code',  v_version.version_code,
      'effective_date',              p_effective_date
      -- response_value NOT included — privacy
    )
  );

  RETURN v_new_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_create_aml_assessment(UUID, TEXT, DATE, DATE)
  FROM PUBLIC, anon, service_role;
GRANT  EXECUTE ON FUNCTION public.fn_create_aml_assessment(UUID, TEXT, DATE, DATE)
  TO authenticated;


-- ============================================================
-- SECTION 2 — fn_save_aml_response (REPLACEMENT)
-- ============================================================
-- Replaces the version created in Migration 018.
-- Only the response-supersession block changes (steps 11a–11c).
-- All validation, applicability, firm-rule gate, audit, and security
-- logic is identical to Migration 018.

CREATE OR REPLACE FUNCTION public.fn_save_aml_response(
  p_assessment_id      UUID,
  p_question_config_id UUID,
  p_response_value     JSONB
)
  RETURNS UUID
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_profile      RECORD;
  v_assessment   RECORD;
  v_question     RECORD;
  v_new_id       UUID;
  v_old_id       UUID;      -- ID of the existing active response, if any
  v_yes_no       BOOLEAN;
  v_selected     JSONB;
  v_opt_code     TEXT;
  v_arr_idx      INT;
  v_others_found BOOLEAN;
BEGIN
  -- ── 1. Auth: profile must exist, be active ────────────────────────────────
  SELECT p.id, p.firm_id, p.role, p.is_active
    INTO v_profile
    FROM public.profiles p
   WHERE p.id = auth.uid() AND p.is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_save_aml_response: not authenticated or profile inactive';
  END IF;

  -- ── 2. AAL2 ───────────────────────────────────────────────────────────────
  IF (SELECT (auth.jwt() -> 'aal')::text) IS DISTINCT FROM '"aal2"' THEN
    RAISE EXCEPTION 'fn_save_aml_response: AAL2 MFA required';
  END IF;

  -- ── 3. Role: ADMIN or COMPLIANCE_OFFICER only ─────────────────────────────
  IF v_profile.role NOT IN ('ADMIN', 'COMPLIANCE_OFFICER') THEN
    RAISE EXCEPTION 'fn_save_aml_response: ADMIN or COMPLIANCE_OFFICER role required';
  END IF;

  -- ── 4. Fetch assessment (must be active, same firm) ───────────────────────
  SELECT id, firm_id, case_id, client_type_snapshot,
         questionnaire_version_id, superseded_at
    INTO v_assessment
    FROM public.aml_assessments
   WHERE id       = p_assessment_id
     AND firm_id  = v_profile.firm_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_save_aml_response: assessment not found or belongs to different firm';
  END IF;
  IF v_assessment.superseded_at IS NOT NULL THEN
    RAISE EXCEPTION 'fn_save_aml_response: assessment is superseded; cannot add responses to a superseded assessment';
  END IF;

  -- ── 5. Advisory lock: (firm × assessment × question) ─────────────────────
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'AML_RESPONSE:' || v_profile.firm_id::text || ':' ||
      p_assessment_id::text || ':' || p_question_config_id::text,
      0
    )
  );

  -- ── 6. Fetch question config ──────────────────────────────────────────────
  SELECT id, firm_id, questionnaire_version_id, question_code, section,
         response_type, client_applicability, is_required, is_active
    INTO v_question
    FROM public.aml_question_config
   WHERE id = p_question_config_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_save_aml_response: question_config_id not found';
  END IF;
  IF v_question.firm_id <> v_profile.firm_id THEN
    RAISE EXCEPTION 'fn_save_aml_response: question config belongs to a different firm';
  END IF;
  IF v_question.questionnaire_version_id <> v_assessment.questionnaire_version_id THEN
    RAISE EXCEPTION 'fn_save_aml_response: question config version does not match assessment questionnaire version';
  END IF;
  IF NOT v_question.is_active THEN
    RAISE EXCEPTION 'fn_save_aml_response: question config is inactive';
  END IF;

  -- ── 7. Client type applicability gate ─────────────────────────────────────
  IF v_question.client_applicability = 'CORPORATE_ONLY'
    AND v_assessment.client_type_snapshot <> 'CORPORATE_PARTNERSHIP'
  THEN
    RAISE EXCEPTION 'fn_save_aml_response: question ''%'' is CORPORATE_ONLY and does not apply to client_type_snapshot ''%''',
      v_question.question_code, v_assessment.client_type_snapshot;
  END IF;

  IF v_question.client_applicability = 'INDIVIDUAL_ONLY'
    AND v_assessment.client_type_snapshot <> 'INDIVIDUAL'
  THEN
    RAISE EXCEPTION 'fn_save_aml_response: question ''%'' is INDIVIDUAL_ONLY and does not apply to client_type_snapshot ''%''',
      v_question.question_code, v_assessment.client_type_snapshot;
  END IF;

  -- ── 8. Firm-rule locked gate ───────────────────────────────────────────────
  -- Officers cannot override a question that is governed by an active firm rule.
  IF EXISTS (
    SELECT 1
      FROM public.aml_firm_rules
     WHERE firm_id            = v_profile.firm_id
       AND question_config_id = p_question_config_id
       AND is_active          = true
  ) THEN
    RAISE EXCEPTION 'FIRM_RULE_VIOLATION: question ''%'' is governed by a firm rule and cannot be overridden by an officer',
      v_question.question_code;
  END IF;

  -- ── 9. Validate p_response_value per response_type ────────────────────────
  IF p_response_value IS NULL THEN
    RAISE EXCEPTION 'fn_save_aml_response: p_response_value must not be NULL';
  END IF;
  IF jsonb_typeof(p_response_value) <> 'object' THEN
    RAISE EXCEPTION 'fn_save_aml_response: p_response_value must be a JSON object; got type ''%''',
      jsonb_typeof(p_response_value);
  END IF;

  -- Extract and validate yes_no (required for all response types)
  IF (p_response_value -> 'yes_no') IS NULL THEN
    RAISE EXCEPTION 'fn_save_aml_response: p_response_value must contain key ''yes_no''';
  END IF;
  IF jsonb_typeof(p_response_value -> 'yes_no') <> 'boolean' THEN
    RAISE EXCEPTION 'fn_save_aml_response: p_response_value.yes_no must be a JSON boolean; got type ''%''',
      jsonb_typeof(p_response_value -> 'yes_no');
  END IF;
  v_yes_no := (p_response_value ->> 'yes_no')::boolean;

  CASE v_question.response_type

    WHEN 'YES_NO' THEN
      -- Only yes_no boolean required; no additional keys needed
      NULL;

    WHEN 'YES_NO_WITH_DETAILS' THEN
      -- If yes_no = true, details_text must be a non-empty string
      IF v_yes_no THEN
        IF (p_response_value ->> 'details_text') IS NULL
           OR trim(p_response_value ->> 'details_text') = ''
        THEN
          RAISE EXCEPTION 'fn_save_aml_response: question ''%'' (YES_NO_WITH_DETAILS) requires non-empty details_text when yes_no is true',
            v_question.question_code;
        END IF;
      END IF;

    WHEN 'YES_NO_WITH_MULTI_SELECT' THEN
      -- If yes_no = true, selected_options must be a non-empty array of valid active codes
      IF v_yes_no THEN
        v_selected := p_response_value -> 'selected_options';
        IF v_selected IS NULL OR jsonb_typeof(v_selected) <> 'array' THEN
          RAISE EXCEPTION 'fn_save_aml_response: question ''%'' (YES_NO_WITH_MULTI_SELECT) requires selected_options JSON array when yes_no is true',
            v_question.question_code;
        END IF;
        IF jsonb_array_length(v_selected) = 0 THEN
          RAISE EXCEPTION 'fn_save_aml_response: question ''%'' (YES_NO_WITH_MULTI_SELECT) selected_options must not be empty when yes_no is true',
            v_question.question_code;
        END IF;
        -- Validate each selected option code exists and is active
        FOR v_arr_idx IN 0 .. jsonb_array_length(v_selected) - 1 LOOP
          v_opt_code := v_selected ->> v_arr_idx;
          IF v_opt_code IS NULL THEN
            RAISE EXCEPTION 'fn_save_aml_response: question ''%'' selected_options[%] is not a string',
              v_question.question_code, v_arr_idx;
          END IF;
          IF NOT EXISTS (
            SELECT 1 FROM public.aml_question_sub_options
             WHERE question_config_id = p_question_config_id
               AND option_code        = v_opt_code
               AND is_active          = true
          ) THEN
            RAISE EXCEPTION 'fn_save_aml_response: question ''%'' option code ''%'' is not a valid active sub-option',
              v_question.question_code, v_opt_code;
          END IF;
        END LOOP;
      END IF;

    WHEN 'YES_NO_WITH_MULTI_SELECT_AND_OTHER' THEN
      -- If yes_no = true, selected_options must be a non-empty array of valid active codes.
      -- If OTHERS is among the selected options, others_detail must be a non-empty string.
      IF v_yes_no THEN
        v_selected := p_response_value -> 'selected_options';
        IF v_selected IS NULL OR jsonb_typeof(v_selected) <> 'array' THEN
          RAISE EXCEPTION 'fn_save_aml_response: question ''%'' (YES_NO_WITH_MULTI_SELECT_AND_OTHER) requires selected_options JSON array when yes_no is true',
            v_question.question_code;
        END IF;
        IF jsonb_array_length(v_selected) = 0 THEN
          RAISE EXCEPTION 'fn_save_aml_response: question ''%'' (YES_NO_WITH_MULTI_SELECT_AND_OTHER) selected_options must not be empty when yes_no is true',
            v_question.question_code;
        END IF;
        v_others_found := false;
        FOR v_arr_idx IN 0 .. jsonb_array_length(v_selected) - 1 LOOP
          v_opt_code := v_selected ->> v_arr_idx;
          IF v_opt_code IS NULL THEN
            RAISE EXCEPTION 'fn_save_aml_response: question ''%'' selected_options[%] is not a string',
              v_question.question_code, v_arr_idx;
          END IF;
          IF NOT EXISTS (
            SELECT 1 FROM public.aml_question_sub_options
             WHERE question_config_id = p_question_config_id
               AND option_code        = v_opt_code
               AND is_active          = true
          ) THEN
            RAISE EXCEPTION 'fn_save_aml_response: question ''%'' option code ''%'' is not a valid active sub-option',
              v_question.question_code, v_opt_code;
          END IF;
          IF v_opt_code = 'OTHERS' THEN
            v_others_found := true;
          END IF;
        END LOOP;
        IF v_others_found THEN
          IF (p_response_value ->> 'others_detail') IS NULL
             OR trim(p_response_value ->> 'others_detail') = ''
          THEN
            RAISE EXCEPTION 'fn_save_aml_response: question ''%'' requires non-empty others_detail when OTHERS is selected',
              v_question.question_code;
          END IF;
        END IF;
      END IF;

  END CASE;

  -- ── 10. Pre-generate new response ID ─────────────────────────────────────
  v_new_id := gen_random_uuid();

  -- ── 11a. Step B: Identify existing active response ────────────────────────
  SELECT id INTO v_old_id
    FROM public.aml_responses
   WHERE firm_id            = v_profile.firm_id
     AND aml_assessment_id  = p_assessment_id
     AND question_config_id = p_question_config_id
     AND superseded_at      IS NULL;

  -- ── 11b. Step C: Deactivate old response; defer superseded_by ─────────────
  -- Sets superseded_at so the partial unique index (WHERE superseded_at IS NULL)
  -- releases the active slot.  superseded_by stays NULL until step 11d.
  IF v_old_id IS NOT NULL THEN
    UPDATE public.aml_responses
       SET superseded_at = now(),
           superseded_by = NULL    -- back-filled in step 11d after INSERT
     WHERE id = v_old_id;
  END IF;

  -- ── 12. Step D: Insert new response ──────────────────────────────────────
  INSERT INTO public.aml_responses (
    id,
    firm_id, aml_assessment_id,
    question_config_id,
    question_code_snapshot, section_snapshot,
    response_value,
    response_status,
    response_origin,
    firm_rule_id,
    recorded_by
  ) VALUES (
    v_new_id,
    v_profile.firm_id, p_assessment_id,
    p_question_config_id,
    v_question.question_code, v_question.section,
    p_response_value,
    'ANSWERED',
    'HUMAN',
    NULL,
    auth.uid()
  );

  -- ── 11c. Step E: Back-fill superseded_by on old response ─────────────────
  -- The new row now exists, so the self-referencing FK is satisfiable.
  IF v_old_id IS NOT NULL THEN
    UPDATE public.aml_responses
       SET superseded_by = v_new_id
     WHERE id = v_old_id;
  END IF;

  -- ── 13. Audit event (response_value NOT logged) ───────────────────────────
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type,
    entity_type, entity_id,
    description, new_value
  ) VALUES (
    v_profile.firm_id, v_assessment.case_id, auth.uid(),
    'AML_RESPONSE_SAVED',
    'AML_RESPONSE', v_new_id::TEXT,
    'AML response saved for question ' || v_question.question_code,
    jsonb_build_object(
      'response_id',       v_new_id,
      'assessment_id',     p_assessment_id,
      'question_code',     v_question.question_code,
      'section',           v_question.section,
      'question_number',   (
        SELECT question_number
          FROM public.aml_question_config
         WHERE id = p_question_config_id
      )
      -- response_value NOT included — privacy
    )
  );

  RETURN v_new_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_save_aml_response(UUID, UUID, JSONB)
  FROM PUBLIC, anon, service_role;
GRANT  EXECUTE ON FUNCTION public.fn_save_aml_response(UUID, UUID, JSONB)
  TO authenticated;


-- ============================================================
-- END OF MIGRATION 019
-- ============================================================
-- Summary:
--   Functions replaced (2):
--     fn_create_aml_assessment(UUID, TEXT, DATE, DATE) → UUID
--     fn_save_aml_response(UUID, UUID, JSONB) → UUID
--
--   Root cause fixed:
--     Both functions assigned superseded_by = <new UUID> before the
--     new row existed, violating the immediate self-referencing FK.
--
--   Fix applied:
--     Three-step supersession in both functions:
--       C. UPDATE old row: superseded_at = now(), superseded_by = NULL
--       D. INSERT new row
--       E. UPDATE old row: superseded_by = v_new_id
--
--   Tables changed: NONE
--   Seed data changed: NONE
--   Business rules changed: NONE
--   Security model changed: NONE
--
-- DO NOT APPLY without manual review.
-- ============================================================
