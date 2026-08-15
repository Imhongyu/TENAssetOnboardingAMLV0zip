-- ============================================================
-- Migration 015 — Fix CPI audit_events actor column mismatch
-- ============================================================
--
-- Root cause: all 6 Phase 3C-2 RPCs (Migration 014) inserted into
-- audit_events using column name "actor_id", which does not exist.
-- The correct column, established in Migration 001, is "user_id".
-- Additionally, the "description" column (NOT NULL) was omitted from
-- all 6 audit INSERTs, which would fail as the next error after the
-- actor_id fix.
--
-- This migration CREATE OR REPLACE the 6 affected functions with:
--   1. actor_id  →  user_id
--   2. description added (non-sensitive text; no biographical/financial values)
--
-- All other logic is UNCHANGED:
--   • SECURITY DEFINER + SET search_path = ''
--   • AAL2 checks
--   • active-profile + role gates (ADMIN / COMPLIANCE_OFFICER)
--   • same-firm checks
--   • advisory locks (single BIGINT hashtextextended)
--   • append/supersede behaviour
--   • audit privacy restrictions (response_value, person_reference,
--     role narratives, link_note, document values NOT logged)
--   • return values
--   • REVOKE / GRANT
--
-- DO NOT APPLY this migration until review is complete.
-- ============================================================

-- ============================================================
-- SECTION 1 — fn_create_cpi_assessment (fixed)
-- ============================================================

CREATE OR REPLACE FUNCTION public.fn_create_cpi_assessment(
  p_case_id                    UUID,
  p_pi_case_classification_id  UUID,
  p_cpi_scope_config_id        UUID,
  p_effective_date             DATE,
  p_review_date                DATE DEFAULT NULL
)
  RETURNS UUID
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_profile          RECORD;
  v_classification   RECORD;
  v_scope            RECORD;
  v_version          RECORD;
  v_new_id           UUID;
BEGIN
  -- ── 1. Auth: profile must exist, be active ────────────────────────────────
  SELECT p.id, p.firm_id, p.role, p.is_active
    INTO v_profile
    FROM public.profiles p
   WHERE p.id = auth.uid() AND p.is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_create_cpi_assessment: not authenticated or profile inactive';
  END IF;

  -- ── 2. AAL2 ───────────────────────────────────────────────────────────────
  IF (SELECT (auth.jwt() -> 'aal')::text) IS DISTINCT FROM '"aal2"' THEN
    RAISE EXCEPTION 'fn_create_cpi_assessment: AAL2 MFA required';
  END IF;

  -- ── 3. Role: ADMIN or COMPLIANCE_OFFICER only ─────────────────────────────
  IF v_profile.role NOT IN ('ADMIN', 'COMPLIANCE_OFFICER') THEN
    RAISE EXCEPTION 'fn_create_cpi_assessment: ADMIN or COMPLIANCE_OFFICER role required';
  END IF;

  -- ── 4. Advisory lock: (firm × case × scope) ──────────────────────────────
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'CPI_ASSESSMENT:' || v_profile.firm_id::text || ':' ||
      p_case_id::text || ':' || p_cpi_scope_config_id::text,
      0
    )
  );

  -- ── 5. Case belongs to this firm ──────────────────────────────────────────
  IF NOT EXISTS (
    SELECT 1 FROM public.cases
     WHERE id = p_case_id AND firm_id = v_profile.firm_id
  ) THEN
    RAISE EXCEPTION 'fn_create_cpi_assessment: case not found or does not belong to firm';
  END IF;

  -- ── 6. PI classification: active, same case, same firm, CPI_APPLICABLE ────
  SELECT pcc.id, pcc.firm_id, pcc.case_id, pcc.superseded_at,
         pcc.classification_code,
         cfg.cpi_status
    INTO v_classification
    FROM public.pi_case_classifications pcc
    JOIN public.pi_classification_config cfg
      ON cfg.id = pcc.classification_config_id
   WHERE pcc.id = p_pi_case_classification_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_create_cpi_assessment: pi_case_classification_id not found';
  END IF;
  IF v_classification.firm_id <> v_profile.firm_id THEN
    RAISE EXCEPTION 'fn_create_cpi_assessment: classification belongs to a different firm';
  END IF;
  IF v_classification.case_id <> p_case_id THEN
    RAISE EXCEPTION 'fn_create_cpi_assessment: classification belongs to a different case';
  END IF;
  IF v_classification.superseded_at IS NOT NULL THEN
    RAISE EXCEPTION 'fn_create_cpi_assessment: referenced PI classification is superseded; use the active classification';
  END IF;
  IF v_classification.cpi_status <> 'CPI_APPLICABLE' THEN
    RAISE EXCEPTION 'fn_create_cpi_assessment: classification cpi_status is ''%''; only CPI_APPLICABLE classifications may have a CPI assessment created',
      v_classification.cpi_status;
  END IF;

  -- ── 7. Scope config: active, same firm ────────────────────────────────────
  SELECT id, firm_id, scope_code, label,
         product_scope_description, market_scope_description, is_active
    INTO v_scope
    FROM public.cpi_scope_config
   WHERE id = p_cpi_scope_config_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_create_cpi_assessment: cpi_scope_config not found';
  END IF;
  IF v_scope.firm_id <> v_profile.firm_id THEN
    RAISE EXCEPTION 'fn_create_cpi_assessment: scope config belongs to a different firm';
  END IF;
  IF NOT v_scope.is_active THEN
    RAISE EXCEPTION 'fn_create_cpi_assessment: scope config is inactive';
  END IF;

  -- ── 8. Active questionnaire version for this firm ─────────────────────────
  SELECT id, version_code INTO v_version
    FROM public.cpi_questionnaire_versions
   WHERE firm_id = v_profile.firm_id
     AND is_active = true
     AND effective_to IS NULL
   ORDER BY effective_from DESC
   LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_create_cpi_assessment: no active questionnaire version found for firm';
  END IF;

  -- ── 9. Insert new assessment ───────────────────────────────────────────────
  INSERT INTO public.cpi_assessments (
    firm_id, case_id,
    pi_case_classification_id, classification_code_snapshot,
    cpi_scope_config_id,
    scope_code_snapshot, scope_label_snapshot,
    product_scope_description_snapshot, market_scope_description_snapshot,
    questionnaire_version_id,
    assessment_key,
    effective_date, review_date,
    created_by
  ) VALUES (
    v_profile.firm_id, p_case_id,
    p_pi_case_classification_id, v_classification.classification_code,
    p_cpi_scope_config_id,
    v_scope.scope_code, v_scope.label,
    v_scope.product_scope_description, v_scope.market_scope_description,
    v_version.id,
    gen_random_uuid(),   -- new assessment_key for first version
    p_effective_date, p_review_date,
    auth.uid()
  )
  RETURNING id INTO v_new_id;

  -- ── 10. Audit event ───────────────────────────────────────────────────────
  -- FIX: actor_id → user_id; added description (NOT NULL)
  -- scope label/description NOT included per audit privacy policy
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type,
    entity_type, entity_id,
    description, new_value
  ) VALUES (
    v_profile.firm_id, p_case_id, auth.uid(),
    'CPI_ASSESSMENT_CREATED',
    'CPI_ASSESSMENT', v_new_id::TEXT,
    'CPI assessment created for scope ' || v_scope.scope_code,
    jsonb_build_object(
      'assessment_id',               v_new_id,
      'scope_code',                  v_scope.scope_code,
      'classification_code',         v_classification.classification_code,
      'questionnaire_version_code',  v_version.version_code
      -- scope description NOT included in audit metadata
    )
  );

  RETURN v_new_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_create_cpi_assessment(UUID, UUID, UUID, DATE, DATE)
  FROM PUBLIC, anon, service_role;
GRANT  EXECUTE ON FUNCTION public.fn_create_cpi_assessment(UUID, UUID, UUID, DATE, DATE)
  TO authenticated;

-- ============================================================
-- SECTION 2 — fn_supersede_cpi_assessment (fixed)
-- ============================================================

CREATE OR REPLACE FUNCTION public.fn_supersede_cpi_assessment(
  p_old_assessment_id  UUID,
  p_effective_date     DATE,
  p_review_date        DATE DEFAULT NULL
)
  RETURNS UUID
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_profile     RECORD;
  v_old         RECORD;
  v_version     RECORD;
  v_new_id      UUID;
BEGIN
  -- ── 1–3. Auth / AAL2 / Role ───────────────────────────────────────────────
  SELECT p.id, p.firm_id, p.role, p.is_active
    INTO v_profile
    FROM public.profiles p
   WHERE p.id = auth.uid() AND p.is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_supersede_cpi_assessment: not authenticated or profile inactive';
  END IF;
  IF (SELECT (auth.jwt() -> 'aal')::text) IS DISTINCT FROM '"aal2"' THEN
    RAISE EXCEPTION 'fn_supersede_cpi_assessment: AAL2 MFA required';
  END IF;
  IF v_profile.role NOT IN ('ADMIN', 'COMPLIANCE_OFFICER') THEN
    RAISE EXCEPTION 'fn_supersede_cpi_assessment: ADMIN or COMPLIANCE_OFFICER role required';
  END IF;

  -- ── 4. Fetch old assessment ───────────────────────────────────────────────
  SELECT * INTO v_old
    FROM public.cpi_assessments
   WHERE id = p_old_assessment_id
     AND firm_id = v_profile.firm_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_supersede_cpi_assessment: assessment not found or belongs to different firm';
  END IF;
  IF v_old.superseded_at IS NOT NULL THEN
    RAISE EXCEPTION 'fn_supersede_cpi_assessment: assessment is already superseded';
  END IF;

  -- ── 5. Advisory lock ──────────────────────────────────────────────────────
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'CPI_ASSESSMENT:' || v_profile.firm_id::text || ':' ||
      v_old.case_id::text || ':' || v_old.cpi_scope_config_id::text,
      0
    )
  );

  -- ── 6. Active questionnaire version ───────────────────────────────────────
  SELECT id, version_code INTO v_version
    FROM public.cpi_questionnaire_versions
   WHERE firm_id = v_profile.firm_id
     AND is_active = true
     AND effective_to IS NULL
   ORDER BY effective_from DESC
   LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_supersede_cpi_assessment: no active questionnaire version found for firm';
  END IF;

  -- ── 7. Insert replacement (same assessment_key) ───────────────────────────
  INSERT INTO public.cpi_assessments (
    firm_id, case_id,
    pi_case_classification_id, classification_code_snapshot,
    cpi_scope_config_id,
    scope_code_snapshot, scope_label_snapshot,
    product_scope_description_snapshot, market_scope_description_snapshot,
    questionnaire_version_id,
    assessment_key,
    effective_date, review_date,
    created_by
  ) VALUES (
    v_old.firm_id, v_old.case_id,
    v_old.pi_case_classification_id, v_old.classification_code_snapshot,
    v_old.cpi_scope_config_id,
    v_old.scope_code_snapshot, v_old.scope_label_snapshot,
    v_old.product_scope_description_snapshot, v_old.market_scope_description_snapshot,
    v_version.id,
    v_old.assessment_key,   -- ← same key; inherited from old assessment
    p_effective_date, p_review_date,
    auth.uid()
  )
  RETURNING id INTO v_new_id;

  -- ── 8. Supersede old assessment ───────────────────────────────────────────
  UPDATE public.cpi_assessments
     SET superseded_at = now(), superseded_by = v_new_id
   WHERE id = p_old_assessment_id;

  -- ── 9. Audit ──────────────────────────────────────────────────────────────
  -- FIX: actor_id → user_id; added description (NOT NULL)
  -- scope description NOT included per audit privacy policy
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type,
    entity_type, entity_id,
    description, new_value
  ) VALUES (
    v_profile.firm_id, v_old.case_id, auth.uid(),
    'CPI_ASSESSMENT_SUPERSEDED',
    'CPI_ASSESSMENT', v_new_id::TEXT,
    'CPI assessment superseded for scope ' || v_old.scope_code_snapshot,
    jsonb_build_object(
      'old_assessment_id',  p_old_assessment_id,
      'new_assessment_id',  v_new_id,
      'assessment_key',     v_old.assessment_key,
      'scope_code',         v_old.scope_code_snapshot
    )
  );

  RETURN v_new_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_supersede_cpi_assessment(UUID, DATE, DATE)
  FROM PUBLIC, anon, service_role;
GRANT  EXECUTE ON FUNCTION public.fn_supersede_cpi_assessment(UUID, DATE, DATE)
  TO authenticated;

-- ============================================================
-- SECTION 3 — fn_record_cpi_readiness_response (fixed)
-- ============================================================

CREATE OR REPLACE FUNCTION public.fn_record_cpi_readiness_response(
  p_cpi_assessment_id  UUID,
  p_config_item_id     UUID,
  p_response_status    TEXT,   -- 'ANSWERED' | 'NOT_APPLICABLE'
  p_response_value     TEXT DEFAULT NULL
)
  RETURNS UUID
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_profile     RECORD;
  v_assessment  RECORD;
  v_config_item RECORD;
  v_new_id      UUID;
BEGIN
  -- ── 1–3. Auth / AAL2 / Role ───────────────────────────────────────────────
  SELECT p.id, p.firm_id, p.role, p.is_active
    INTO v_profile
    FROM public.profiles p
   WHERE p.id = auth.uid() AND p.is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_record_cpi_readiness_response: not authenticated or profile inactive';
  END IF;
  IF (SELECT (auth.jwt() -> 'aal')::text) IS DISTINCT FROM '"aal2"' THEN
    RAISE EXCEPTION 'fn_record_cpi_readiness_response: AAL2 MFA required';
  END IF;
  IF v_profile.role NOT IN ('ADMIN', 'COMPLIANCE_OFFICER') THEN
    RAISE EXCEPTION 'fn_record_cpi_readiness_response: ADMIN or COMPLIANCE_OFFICER role required';
  END IF;

  -- ── 4. Fetch assessment (must be active, same firm) ───────────────────────
  SELECT id, firm_id, case_id, questionnaire_version_id, assessment_key,
         scope_code_snapshot, superseded_at
    INTO v_assessment
    FROM public.cpi_assessments
   WHERE id = p_cpi_assessment_id
     AND firm_id = v_profile.firm_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_record_cpi_readiness_response: assessment not found or belongs to different firm';
  END IF;
  IF v_assessment.superseded_at IS NOT NULL THEN
    RAISE EXCEPTION 'fn_record_cpi_readiness_response: assessment is superseded; cannot add responses';
  END IF;

  -- ── 5. Advisory lock ──────────────────────────────────────────────────────
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'CPI_RESPONSE:' || v_profile.firm_id::text || ':' ||
      p_cpi_assessment_id::text || ':' || p_config_item_id::text,
      0
    )
  );

  -- ── 6. Fetch config item (must be active, same firm, same version) ─────────
  SELECT id, firm_id, questionnaire_version_id, item_code, area,
         response_type, is_required, allow_not_applicable, is_active
    INTO v_config_item
    FROM public.cpi_readiness_item_config
   WHERE id = p_config_item_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_record_cpi_readiness_response: config_item_id not found';
  END IF;
  IF v_config_item.firm_id <> v_profile.firm_id THEN
    RAISE EXCEPTION 'fn_record_cpi_readiness_response: config item belongs to different firm';
  END IF;
  IF v_config_item.questionnaire_version_id <> v_assessment.questionnaire_version_id THEN
    RAISE EXCEPTION 'fn_record_cpi_readiness_response: config item version does not match assessment questionnaire version';
  END IF;
  IF NOT v_config_item.is_active THEN
    RAISE EXCEPTION 'fn_record_cpi_readiness_response: config item is inactive';
  END IF;

  -- ── 7. Validate response_status ───────────────────────────────────────────
  IF p_response_status NOT IN ('ANSWERED', 'NOT_APPLICABLE') THEN
    RAISE EXCEPTION 'fn_record_cpi_readiness_response: response_status must be ANSWERED or NOT_APPLICABLE; got ''%''',
      p_response_status;
  END IF;

  -- ── 8. Validate NOT_APPLICABLE gate ───────────────────────────────────────
  IF p_response_status = 'NOT_APPLICABLE' AND NOT v_config_item.allow_not_applicable THEN
    RAISE EXCEPTION 'fn_record_cpi_readiness_response: NOT_APPLICABLE is not permitted for item ''%''',
      v_config_item.item_code;
  END IF;

  -- ── 9. Validate response_value per response_type ──────────────────────────
  IF p_response_status = 'NOT_APPLICABLE' THEN
    IF p_response_value IS NOT NULL THEN
      RAISE EXCEPTION 'fn_record_cpi_readiness_response: response_value must be NULL when response_status = NOT_APPLICABLE';
    END IF;
  ELSIF p_response_status = 'ANSWERED' THEN
    CASE v_config_item.response_type
      WHEN 'YES_NO' THEN
        IF p_response_value NOT IN ('YES', 'NO') THEN
          RAISE EXCEPTION 'fn_record_cpi_readiness_response: YES_NO item requires response_value of ''YES'' or ''NO''; got ''%''',
            p_response_value;
        END IF;
      WHEN 'TEXT' THEN
        IF p_response_value IS NULL OR length(trim(p_response_value)) = 0 THEN
          RAISE EXCEPTION 'fn_record_cpi_readiness_response: TEXT item requires non-empty response_value';
        END IF;
      WHEN 'EVIDENCE_REFERENCE' THEN
        IF p_response_value IS NOT NULL THEN
          RAISE EXCEPTION 'fn_record_cpi_readiness_response: EVIDENCE_REFERENCE item must have NULL response_value; completeness is derived from active evidence links';
        END IF;
    END CASE;
  END IF;

  -- ── 10. Supersede previous active response (if any) ───────────────────────
  UPDATE public.cpi_readiness_responses
     SET superseded_at = now()
   WHERE firm_id = v_profile.firm_id
     AND cpi_assessment_id = p_cpi_assessment_id
     AND config_item_id = p_config_item_id
     AND superseded_at IS NULL;

  -- ── 11. Insert new response ───────────────────────────────────────────────
  INSERT INTO public.cpi_readiness_responses (
    firm_id, cpi_assessment_id, config_item_id,
    item_code_snapshot, area_snapshot,
    response_status, response_value,
    responded_by
  ) VALUES (
    v_profile.firm_id, p_cpi_assessment_id, p_config_item_id,
    v_config_item.item_code, v_config_item.area,
    p_response_status, p_response_value,
    auth.uid()
  )
  RETURNING id INTO v_new_id;

  -- ── 12. Audit (response_value NOT logged) ─────────────────────────────────
  -- FIX: actor_id → user_id; added description (NOT NULL)
  -- response_value NOT included per audit privacy policy
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type,
    entity_type, entity_id,
    description, new_value
  ) VALUES (
    v_profile.firm_id, v_assessment.case_id, auth.uid(),
    'CPI_READINESS_RESPONSE_RECORDED',
    'CPI_READINESS_RESPONSE', v_new_id::TEXT,
    'CPI readiness response recorded for item ' || v_config_item.item_code,
    jsonb_build_object(
      'response_id',       v_new_id,
      'assessment_id',     p_cpi_assessment_id,
      'config_item_id',    p_config_item_id,
      'item_code',         v_config_item.item_code,
      'area',              v_config_item.area,
      'response_status',   p_response_status
      -- response_value NOT included
    )
  );

  RETURN v_new_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_record_cpi_readiness_response(UUID, UUID, TEXT, TEXT)
  FROM PUBLIC, anon, service_role;
GRANT  EXECUTE ON FUNCTION public.fn_record_cpi_readiness_response(UUID, UUID, TEXT, TEXT)
  TO authenticated;

-- ============================================================
-- SECTION 4 — fn_manage_cpi_decision_maker (fixed)
-- ============================================================
-- Biographical fields NEVER appear in audit_events metadata.

CREATE OR REPLACE FUNCTION public.fn_manage_cpi_decision_maker(
  p_operation                           TEXT,    -- 'ADD_NEW' | 'REVISE' | 'REMOVE'
  p_cpi_assessment_id                   UUID,
  p_decision_maker_key                  UUID     DEFAULT NULL,
  p_person_reference                    TEXT     DEFAULT NULL,
  p_role_title                          TEXT     DEFAULT NULL,
  p_responsibility_description          TEXT     DEFAULT NULL,
  p_investment_experience_summary       TEXT     DEFAULT NULL,
  p_financial_sector_experience_summary TEXT     DEFAULT NULL,
  p_experience_duration_years           NUMERIC  DEFAULT NULL,
  p_academic_qualifications_summary     TEXT     DEFAULT NULL,
  p_professional_qualifications_summary TEXT     DEFAULT NULL,
  p_products_markets_in_scope           TEXT     DEFAULT NULL
)
  RETURNS UUID    -- returns new row id (NULL for REMOVE)
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_profile         RECORD;
  v_assessment      RECORD;
  v_existing        RECORD;
  v_maker_key       UUID;
  v_new_id          UUID;
  v_audit_event     TEXT;
BEGIN
  -- ── 1–3. Auth / AAL2 / Role ───────────────────────────────────────────────
  SELECT p.id, p.firm_id, p.role, p.is_active
    INTO v_profile
    FROM public.profiles p
   WHERE p.id = auth.uid() AND p.is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_manage_cpi_decision_maker: not authenticated or profile inactive';
  END IF;
  IF (SELECT (auth.jwt() -> 'aal')::text) IS DISTINCT FROM '"aal2"' THEN
    RAISE EXCEPTION 'fn_manage_cpi_decision_maker: AAL2 MFA required';
  END IF;
  IF v_profile.role NOT IN ('ADMIN', 'COMPLIANCE_OFFICER') THEN
    RAISE EXCEPTION 'fn_manage_cpi_decision_maker: ADMIN or COMPLIANCE_OFFICER role required';
  END IF;

  -- ── 4. Validate operation ─────────────────────────────────────────────────
  IF p_operation NOT IN ('ADD_NEW', 'REVISE', 'REMOVE') THEN
    RAISE EXCEPTION 'fn_manage_cpi_decision_maker: p_operation must be ADD_NEW, REVISE, or REMOVE; got ''%''', p_operation;
  END IF;

  -- ── 5. Fetch assessment ───────────────────────────────────────────────────
  SELECT id, firm_id, case_id, superseded_at, assessment_key
    INTO v_assessment
    FROM public.cpi_assessments
   WHERE id = p_cpi_assessment_id
     AND firm_id = v_profile.firm_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_manage_cpi_decision_maker: assessment not found or belongs to different firm';
  END IF;
  IF v_assessment.superseded_at IS NOT NULL THEN
    RAISE EXCEPTION 'fn_manage_cpi_decision_maker: assessment is superseded; cannot modify decision makers';
  END IF;

  -- ── 6. Advisory lock ──────────────────────────────────────────────────────
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'CPI_DECISION_MAKER:' || v_profile.firm_id::text || ':' ||
      p_cpi_assessment_id::text,
      0
    )
  );

  -- ── 7. Operation-specific logic ───────────────────────────────────────────
  IF p_operation = 'ADD_NEW' THEN
    -- Required fields for new person
    IF p_person_reference IS NULL OR length(trim(p_person_reference)) = 0 THEN
      RAISE EXCEPTION 'fn_manage_cpi_decision_maker: ADD_NEW requires person_reference';
    END IF;
    IF p_role_title IS NULL OR length(trim(p_role_title)) = 0 THEN
      RAISE EXCEPTION 'fn_manage_cpi_decision_maker: ADD_NEW requires role_title';
    END IF;

    v_maker_key := gen_random_uuid();   -- new stable key for this person

    INSERT INTO public.cpi_decision_makers (
      firm_id, cpi_assessment_id, decision_maker_key,
      person_reference, role_title, responsibility_description,
      investment_experience_summary, financial_sector_experience_summary,
      experience_duration_years,
      academic_qualifications_summary, professional_qualifications_summary,
      products_markets_in_scope, added_by
    ) VALUES (
      v_profile.firm_id, p_cpi_assessment_id, v_maker_key,
      trim(p_person_reference), trim(p_role_title), p_responsibility_description,
      p_investment_experience_summary, p_financial_sector_experience_summary,
      p_experience_duration_years,
      p_academic_qualifications_summary, p_professional_qualifications_summary,
      p_products_markets_in_scope, auth.uid()
    )
    RETURNING id INTO v_new_id;

    v_audit_event := 'CPI_DECISION_MAKER_ADDED';

  ELSIF p_operation IN ('REVISE', 'REMOVE') THEN
    IF p_decision_maker_key IS NULL THEN
      RAISE EXCEPTION 'fn_manage_cpi_decision_maker: REVISE/REMOVE requires p_decision_maker_key';
    END IF;

    -- Fetch and lock existing active row for this key
    SELECT * INTO v_existing
      FROM public.cpi_decision_makers
     WHERE firm_id = v_profile.firm_id
       AND cpi_assessment_id = p_cpi_assessment_id
       AND decision_maker_key = p_decision_maker_key
       AND superseded_at IS NULL
     FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'fn_manage_cpi_decision_maker: no active decision maker found for key %', p_decision_maker_key;
    END IF;

    -- Supersede existing row
    UPDATE public.cpi_decision_makers
       SET superseded_at = now()
     WHERE id = v_existing.id;

    v_maker_key := p_decision_maker_key;  -- same key

    IF p_operation = 'REVISE' THEN
      IF p_person_reference IS NULL OR length(trim(p_person_reference)) = 0 THEN
        RAISE EXCEPTION 'fn_manage_cpi_decision_maker: REVISE requires person_reference';
      END IF;
      IF p_role_title IS NULL OR length(trim(p_role_title)) = 0 THEN
        RAISE EXCEPTION 'fn_manage_cpi_decision_maker: REVISE requires role_title';
      END IF;

      INSERT INTO public.cpi_decision_makers (
        firm_id, cpi_assessment_id, decision_maker_key,
        person_reference, role_title, responsibility_description,
        investment_experience_summary, financial_sector_experience_summary,
        experience_duration_years,
        academic_qualifications_summary, professional_qualifications_summary,
        products_markets_in_scope, added_by
      ) VALUES (
        v_profile.firm_id, p_cpi_assessment_id, v_maker_key,
        trim(p_person_reference), trim(p_role_title), p_responsibility_description,
        p_investment_experience_summary, p_financial_sector_experience_summary,
        p_experience_duration_years,
        p_academic_qualifications_summary, p_professional_qualifications_summary,
        p_products_markets_in_scope, auth.uid()
      )
      RETURNING id INTO v_new_id;

      v_audit_event := 'CPI_DECISION_MAKER_REVISED';
    ELSE
      -- REMOVE: no new row; v_new_id remains NULL
      v_new_id := NULL;
      v_audit_event := 'CPI_DECISION_MAKER_REMOVED';
    END IF;
  END IF;

  -- ── 8. Audit (no biographical fields) ────────────────────────────────────
  -- FIX: actor_id → user_id; added description (NOT NULL)
  -- NO biographical fields: person_reference, role, experience, qualifications
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type,
    entity_type, entity_id,
    description, new_value
  ) VALUES (
    v_profile.firm_id, v_assessment.case_id, auth.uid(),
    v_audit_event,
    'CPI_DECISION_MAKER', COALESCE(v_new_id::TEXT, v_existing.id::TEXT),
    'CPI decision maker ' || p_operation || ' on assessment ' || p_cpi_assessment_id,
    jsonb_build_object(
      'decision_maker_key',  v_maker_key,
      'assessment_id',       p_cpi_assessment_id,
      'operation',           p_operation
      -- NO biographical fields: person_reference, role, experience, qualifications
    )
  );

  RETURN v_new_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_manage_cpi_decision_maker(TEXT,UUID,UUID,TEXT,TEXT,TEXT,TEXT,TEXT,NUMERIC,TEXT,TEXT,TEXT)
  FROM PUBLIC, anon, service_role;
GRANT  EXECUTE ON FUNCTION public.fn_manage_cpi_decision_maker(TEXT,UUID,UUID,TEXT,TEXT,TEXT,TEXT,TEXT,NUMERIC,TEXT,TEXT,TEXT)
  TO authenticated;

-- ============================================================
-- SECTION 5 — fn_link_cpi_evidence (fixed)
-- ============================================================
-- link_note is NEVER logged to audit_events.

CREATE OR REPLACE FUNCTION public.fn_link_cpi_evidence(
  p_cpi_assessment_id  UUID,
  p_config_item_id     UUID,
  p_source_type        TEXT,    -- 'DOCUMENT' | 'KYC_FACT' | 'PI_EVIDENCE'
  p_source_id          UUID,
  p_link_note          TEXT DEFAULT NULL
)
  RETURNS UUID
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_profile     RECORD;
  v_assessment  RECORD;
  v_config_item RECORD;
  v_new_id      UUID;
  v_doc_id      UUID := NULL;
  v_kyc_id      UUID := NULL;
  v_pi_id       UUID := NULL;
BEGIN
  -- ── 1–3. Auth / AAL2 / Role ───────────────────────────────────────────────
  SELECT p.id, p.firm_id, p.role, p.is_active
    INTO v_profile
    FROM public.profiles p
   WHERE p.id = auth.uid() AND p.is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_link_cpi_evidence: not authenticated or profile inactive';
  END IF;
  IF (SELECT (auth.jwt() -> 'aal')::text) IS DISTINCT FROM '"aal2"' THEN
    RAISE EXCEPTION 'fn_link_cpi_evidence: AAL2 MFA required';
  END IF;
  IF v_profile.role NOT IN ('ADMIN', 'COMPLIANCE_OFFICER') THEN
    RAISE EXCEPTION 'fn_link_cpi_evidence: ADMIN or COMPLIANCE_OFFICER role required';
  END IF;

  -- ── 4. Validate source_type ───────────────────────────────────────────────
  IF p_source_type NOT IN ('DOCUMENT', 'KYC_FACT', 'PI_EVIDENCE') THEN
    RAISE EXCEPTION 'fn_link_cpi_evidence: source_type must be DOCUMENT, KYC_FACT, or PI_EVIDENCE; got ''%''', p_source_type;
  END IF;

  -- ── 5. Fetch assessment ───────────────────────────────────────────────────
  SELECT id, firm_id, case_id, superseded_at
    INTO v_assessment
    FROM public.cpi_assessments
   WHERE id = p_cpi_assessment_id
     AND firm_id = v_profile.firm_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_link_cpi_evidence: assessment not found or belongs to different firm';
  END IF;
  IF v_assessment.superseded_at IS NOT NULL THEN
    RAISE EXCEPTION 'fn_link_cpi_evidence: assessment is superseded; cannot add evidence links';
  END IF;

  -- ── 6. Advisory lock ──────────────────────────────────────────────────────
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'CPI_EVIDENCE_LINK:' || v_profile.firm_id::text || ':' ||
      p_cpi_assessment_id::text || ':' || p_config_item_id::text,
      0
    )
  );

  -- ── 7. Validate config item ───────────────────────────────────────────────
  SELECT id, firm_id, item_code, area, response_type, is_active
    INTO v_config_item
    FROM public.cpi_readiness_item_config
   WHERE id = p_config_item_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_link_cpi_evidence: config_item_id not found';
  END IF;
  IF v_config_item.firm_id <> v_profile.firm_id THEN
    RAISE EXCEPTION 'fn_link_cpi_evidence: config item belongs to different firm';
  END IF;

  -- ── 8. Validate source exists and belongs to same firm ────────────────────
  CASE p_source_type
    WHEN 'DOCUMENT' THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.documents
         WHERE id = p_source_id AND firm_id = v_profile.firm_id
      ) THEN
        RAISE EXCEPTION 'fn_link_cpi_evidence: DOCUMENT % not found for this firm', p_source_id;
      END IF;
      v_doc_id := p_source_id;

    WHEN 'KYC_FACT' THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.kyc_evidence_facts
         WHERE id = p_source_id AND firm_id = v_profile.firm_id
      ) THEN
        RAISE EXCEPTION 'fn_link_cpi_evidence: KYC_FACT % not found for this firm', p_source_id;
      END IF;
      v_kyc_id := p_source_id;

    WHEN 'PI_EVIDENCE' THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.pi_financial_evidence
         WHERE id = p_source_id AND firm_id = v_profile.firm_id
      ) THEN
        RAISE EXCEPTION 'fn_link_cpi_evidence: PI_EVIDENCE % not found for this firm', p_source_id;
      END IF;
      v_pi_id := p_source_id;
  END CASE;

  -- ── 9. Insert link ────────────────────────────────────────────────────────
  INSERT INTO public.cpi_evidence_links (
    firm_id, cpi_assessment_id, config_item_id,
    source_type,
    source_document_id, source_kyc_evidence_fact_id, source_pi_financial_evidence_id,
    link_note, linked_by
  ) VALUES (
    v_profile.firm_id, p_cpi_assessment_id, p_config_item_id,
    p_source_type,
    v_doc_id, v_kyc_id, v_pi_id,
    p_link_note, auth.uid()
  )
  RETURNING id INTO v_new_id;

  -- ── 10. Audit (link_note NOT logged) ──────────────────────────────────────
  -- FIX: actor_id → user_id; added description (NOT NULL)
  -- link_note NOT included per audit privacy policy
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type,
    entity_type, entity_id,
    description, new_value
  ) VALUES (
    v_profile.firm_id, v_assessment.case_id, auth.uid(),
    'CPI_EVIDENCE_LINKED',
    'CPI_EVIDENCE_LINK', v_new_id::TEXT,
    'CPI evidence linked to item ' || v_config_item.item_code,
    jsonb_build_object(
      'evidence_link_id',   v_new_id,
      'assessment_id',      p_cpi_assessment_id,
      'config_item_id',     p_config_item_id,
      'item_code',          v_config_item.item_code,
      'source_type',        p_source_type,
      'source_id',          p_source_id
      -- link_note NOT included
    )
  );

  RETURN v_new_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_link_cpi_evidence(UUID, UUID, TEXT, UUID, TEXT)
  FROM PUBLIC, anon, service_role;
GRANT  EXECUTE ON FUNCTION public.fn_link_cpi_evidence(UUID, UUID, TEXT, UUID, TEXT)
  TO authenticated;

-- ============================================================
-- SECTION 6 — fn_remove_cpi_evidence_link (fixed)
-- ============================================================
-- link_note NOT logged to audit_events.

CREATE OR REPLACE FUNCTION public.fn_remove_cpi_evidence_link(
  p_cpi_evidence_link_id  UUID
)
  RETURNS VOID
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_profile  RECORD;
  v_link     RECORD;
  v_case_id  UUID;
BEGIN
  -- ── 1–3. Auth / AAL2 / Role ───────────────────────────────────────────────
  SELECT p.id, p.firm_id, p.role, p.is_active
    INTO v_profile
    FROM public.profiles p
   WHERE p.id = auth.uid() AND p.is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_remove_cpi_evidence_link: not authenticated or profile inactive';
  END IF;
  IF (SELECT (auth.jwt() -> 'aal')::text) IS DISTINCT FROM '"aal2"' THEN
    RAISE EXCEPTION 'fn_remove_cpi_evidence_link: AAL2 MFA required';
  END IF;
  IF v_profile.role NOT IN ('ADMIN', 'COMPLIANCE_OFFICER') THEN
    RAISE EXCEPTION 'fn_remove_cpi_evidence_link: ADMIN or COMPLIANCE_OFFICER role required';
  END IF;

  -- ── 4. Fetch link ─────────────────────────────────────────────────────────
  SELECT l.*, c.firm_id AS assessment_firm_id, c.case_id
    INTO v_link
    FROM public.cpi_evidence_links l
    JOIN public.cpi_assessments c ON c.id = l.cpi_assessment_id
   WHERE l.id = p_cpi_evidence_link_id
     AND l.firm_id = v_profile.firm_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_remove_cpi_evidence_link: link not found or belongs to different firm';
  END IF;
  IF v_link.removed_at IS NOT NULL THEN
    RAISE EXCEPTION 'fn_remove_cpi_evidence_link: link is already removed';
  END IF;

  v_case_id := v_link.case_id;

  -- ── 5. Advisory lock ──────────────────────────────────────────────────────
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'CPI_EVIDENCE_LINK:' || v_profile.firm_id::text || ':' ||
      v_link.cpi_assessment_id::text || ':' || v_link.config_item_id::text,
      0
    )
  );

  -- ── 6. Soft-delete ────────────────────────────────────────────────────────
  UPDATE public.cpi_evidence_links
     SET removed_at = now(), removed_by = auth.uid()
   WHERE id = p_cpi_evidence_link_id;

  -- ── 7. Audit ──────────────────────────────────────────────────────────────
  -- FIX: actor_id → user_id; added description (NOT NULL)
  -- link_note NOT included per audit privacy policy
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type,
    entity_type, entity_id,
    description, new_value
  ) VALUES (
    v_profile.firm_id, v_case_id, auth.uid(),
    'CPI_EVIDENCE_UNLINKED',
    'CPI_EVIDENCE_LINK', p_cpi_evidence_link_id::TEXT,
    'CPI evidence unlinked from assessment ' || v_link.cpi_assessment_id,
    jsonb_build_object(
      'evidence_link_id',   p_cpi_evidence_link_id,
      'assessment_id',      v_link.cpi_assessment_id,
      'config_item_id',     v_link.config_item_id,
      'source_type',        v_link.source_type,
      'source_id',          COALESCE(
        v_link.source_document_id,
        v_link.source_kyc_evidence_fact_id,
        v_link.source_pi_financial_evidence_id
      )
      -- link_note NOT included
    )
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_remove_cpi_evidence_link(UUID)
  FROM PUBLIC, anon, service_role;
GRANT  EXECUTE ON FUNCTION public.fn_remove_cpi_evidence_link(UUID)
  TO authenticated;

-- ============================================================
-- END OF MIGRATION 015
-- ============================================================
-- Summary of changes:
--   All 6 Phase 3C-2 RPCs updated:
--     fn_create_cpi_assessment
--     fn_supersede_cpi_assessment
--     fn_record_cpi_readiness_response
--     fn_manage_cpi_decision_maker
--     fn_link_cpi_evidence
--     fn_remove_cpi_evidence_link
--
--   In each RPC's audit INSERT:
--     actor_id  →  user_id      (column did not exist; correct column is user_id)
--     description added         (NOT NULL constraint; omitted in migration 014)
--
--   No other logic changed.
--   No tables altered.
--   No new columns created.
--   DO NOT APPLY until review is complete.
-- ============================================================
