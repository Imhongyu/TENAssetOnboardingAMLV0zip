-- ============================================================
-- Migration 016 — Fix fn_manage_cpi_decision_maker ADD_NEW
--                 reference to unassigned v_existing RECORD
-- ============================================================
--
-- Root cause: the common audit INSERT at the end of the function
-- uses the expression:
--
--   COALESCE(v_new_id::TEXT, v_existing.id::TEXT)
--
-- For p_operation = 'ADD_NEW', v_existing is never assigned
-- (SELECT ... INTO v_existing only runs in the REVISE/REMOVE branch).
-- PostgreSQL must dereference the RECORD field v_existing.id to
-- resolve the expression even though COALESCE would not use it at
-- runtime, because PL/pgSQL raises "record is not assigned yet"
-- when any field of an uninitialized RECORD variable is accessed.
--
-- Fix: introduce a TEXT variable v_entity_id, set it in each
-- operation branch (never from v_existing for ADD_NEW), and use
-- v_entity_id in the audit INSERT instead of the COALESCE.
--
--   ADD_NEW  → v_entity_id := v_new_id::TEXT     (newly inserted row)
--   REVISE   → v_entity_id := v_new_id::TEXT     (newly inserted row)
--   REMOVE   → v_entity_id := v_existing.id::TEXT (superseded row)
--
-- No other logic is changed:
--   • SECURITY DEFINER + SET search_path = ''
--   • AAL2 check
--   • active-profile + role gates (ADMIN / COMPLIANCE_OFFICER)
--   • same-firm check
--   • single-BIGINT advisory lock (pg_advisory_xact_lock + hashtextextended)
--   • ADD_NEW / REVISE / REMOVE semantics
--   • decision_maker_key versioning (stable key across revisions)
--   • append/supersede history
--   • audit privacy (biographical fields never logged)
--   • canonical audit_events columns: firm_id, case_id, user_id,
--     event_type, entity_type, entity_id, description, new_value
--   • REVOKE / GRANT
--   • return type and value
--
-- DO NOT APPLY until review is complete.
-- ============================================================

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
  v_entity_id       TEXT;   -- FIX: replaces COALESCE(v_new_id, v_existing.id)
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
    -- FIX: set entity_id from the newly inserted row; v_existing never assigned here
    v_entity_id   := v_new_id::TEXT;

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
      -- FIX: entity_id = newly inserted revision row
      v_entity_id   := v_new_id::TEXT;

    ELSE
      -- REMOVE: no new row; v_new_id remains NULL
      v_new_id := NULL;
      v_audit_event := 'CPI_DECISION_MAKER_REMOVED';
      -- FIX: entity_id = the superseded (removed) row; v_existing IS assigned here
      v_entity_id   := v_existing.id::TEXT;
    END IF;
  END IF;

  -- ── 8. Audit (no biographical fields) ────────────────────────────────────
  -- FIX: v_entity_id replaces COALESCE(v_new_id::TEXT, v_existing.id::TEXT).
  --      v_existing is only safe to reference in the REVISE/REMOVE branch;
  --      using it in common code caused "record not assigned yet" for ADD_NEW.
  -- NO biographical fields: person_reference, role, experience, qualifications.
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type,
    entity_type, entity_id,
    description, new_value
  ) VALUES (
    v_profile.firm_id, v_assessment.case_id, auth.uid(),
    v_audit_event,
    'CPI_DECISION_MAKER', v_entity_id,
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
-- END OF MIGRATION 016
-- ============================================================
-- Summary: fn_manage_cpi_decision_maker only.
--
-- Change: introduced v_entity_id TEXT variable; set in each branch:
--   ADD_NEW  → v_entity_id := v_new_id::TEXT
--   REVISE   → v_entity_id := v_new_id::TEXT
--   REMOVE   → v_entity_id := v_existing.id::TEXT
-- Audit INSERT uses v_entity_id instead of COALESCE(v_new_id, v_existing.id).
--
-- All other functions from Migration 015 are UNCHANGED.
-- DO NOT APPLY until review is complete.
-- ============================================================
