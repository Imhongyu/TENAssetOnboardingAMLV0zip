-- ============================================================
-- Migration 014 — Phase 3C-2: CPI Assessment Readiness
-- ============================================================
--
-- PURPOSE
-- ───────
-- Corporate Professional Investor Assessment Readiness layer.
-- Structured information collection for TAML Annex 3 Areas A–D.
--
-- CRITICAL BOUNDARY
-- ─────────────────
-- This migration does NOT implement:
--   • CPI_PASS or CPI_FAIL
--   • human_determination
--   • Area E final assessment
--   • PI Exemption / Regulatory Consequences Engine
-- Phase 3C-2 output is READINESS status only (machine-derived).
-- Human CPI determination remains a separate future phase.
--
-- TABLES CREATED (7)
-- ──────────────────
-- 1. cpi_scope_config              (configuration — empty; TAML to populate)
-- 2. cpi_questionnaire_versions    (configuration — seeded: TAML_ANNEX3_V1)
-- 3. cpi_assessments               (case data — parent per case × scope)
-- 4. cpi_readiness_item_config     (configuration — seeded: TAML Annex 3 A–D)
-- 5. cpi_readiness_responses       (case data — one per assessment × item)
-- 6. cpi_decision_makers           (case data — Area B persons)
-- 7. cpi_evidence_links            (evidence links — anchored to assessment × item)
--
-- PHASE 3C-1 ALTER
-- ────────────────
-- pi_classification_config gains: cpi_status TEXT
--   CPI_APPLICABLE | CPI_NOT_APPLICABLE | CPI_MANUAL_MAPPING_REQUIRED
--
-- WRITE RPCs (6)
-- ──────────────
-- fn_create_cpi_assessment
-- fn_supersede_cpi_assessment
-- fn_record_cpi_readiness_response
-- fn_manage_cpi_decision_maker
-- fn_link_cpi_evidence
-- fn_remove_cpi_evidence_link
--
-- SECURITY MODEL
-- ──────────────
-- Identical to Phase 3C-1:
--   • AAL2 RESTRICTIVE RLS on all tables
--   • firm-membership PERMISSIVE SELECT
--   • REVOKE INSERT/UPDATE/DELETE from authenticated + service_role
--   • SECURITY DEFINER RPCs with SET search_path = ''
--   • REVOKE EXECUTE FROM PUBLIC, anon, service_role
--   • GRANT EXECUTE TO authenticated (ADMIN/CO gate enforced inside RPC)
--   • Advisory locks: single-BIGINT pg_catalog.hashtextextended pattern (Migration 013)
--
-- ADVISORY LOCK NAMESPACES
-- ────────────────────────
--   CPI_ASSESSMENT      : fn_create_cpi_assessment, fn_supersede_cpi_assessment
--   CPI_RESPONSE        : fn_record_cpi_readiness_response
--   CPI_DECISION_MAKER  : fn_manage_cpi_decision_maker
--   CPI_EVIDENCE_LINK   : fn_link_cpi_evidence, fn_remove_cpi_evidence_link
--
-- LEGAL NOTICE
-- ────────────
-- CPI applicability mappings reflect the architecture-level reading of
-- HK SFO / SFC PI rules. They are NOT a legal opinion. TAML must validate
-- all CPI_APPLICABLE mappings with qualified legal counsel before production.
-- INDIVIDUAL_WHOLLY_OWNED_CORP remains CPI_MANUAL_MAPPING_REQUIRED pending
-- TAML/legal confirmation.
--
-- DO NOT APPLY without manual review.
-- ============================================================

-- ============================================================
-- SECTION 0 — ALTER pi_classification_config
-- ============================================================

-- Add cpi_status to the existing Phase 3C-1 classification config table.
-- Default: CPI_MANUAL_MAPPING_REQUIRED (conservative — prevents inadvertent
-- CPI scope creation for ambiguous classifications).

ALTER TABLE public.pi_classification_config
  ADD COLUMN cpi_status TEXT NOT NULL DEFAULT 'CPI_MANUAL_MAPPING_REQUIRED'
  CHECK (cpi_status IN ('CPI_APPLICABLE', 'CPI_NOT_APPLICABLE', 'CPI_MANUAL_MAPPING_REQUIRED'));

-- Individual routes: CPI is not applicable
UPDATE public.pi_classification_config
  SET cpi_status = 'CPI_NOT_APPLICABLE'
  WHERE classification_code IN (
    'INDIVIDUAL_SOLE',
    'INDIVIDUAL_JOINT_NON_ASSOCIATE',
    'INSTITUTIONAL_PI'
  );

-- Corporate / partnership / trust / investment-holding: CPI applies
-- LEGAL NOTICE: Requires TAML/legal validation before production use.
UPDATE public.pi_classification_config
  SET cpi_status = 'CPI_APPLICABLE'
  WHERE classification_code IN (
    'CORPORATE_STANDARD',
    'CORPORATE_WHOLLY_OWNING',
    'PARTNERSHIP',
    'TRUST_CORPORATION',
    'INVESTMENT_HOLDING_CORP'
  );

-- INDIVIDUAL_WHOLLY_OWNED_CORP: genuinely ambiguous — the entity is a
-- corporation but qualifies through individual PI ownership route.
-- Retains DEFAULT 'CPI_MANUAL_MAPPING_REQUIRED'.
-- Do NOT update until TAML/legal confirmation is received.

-- Verify: all 9 codes should now have an explicit cpi_status.
-- SELECT classification_code, cpi_status FROM public.pi_classification_config ORDER BY sort_order;

-- ============================================================
-- SECTION 1 — cpi_scope_config
-- ============================================================
-- Stable product/market scope registry.
-- Provides machine-readable scope_code and UUID id for CPI assessments,
-- future CPI determinations, 15.3B consent, and exemption engine joins.
--
-- INTENTIONALLY EMPTY AT MIGRATION TIME.
-- TAML must define product/market scope categories via SQL Editor.
-- Rows are semantically immutable: scope_code must not change meaning.
-- Deactivation (is_active = false) is the only permitted operation.
-- Do NOT seed invented TAML product categories.

CREATE TABLE public.cpi_scope_config (
  id                        UUID    PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id                   UUID    NOT NULL REFERENCES public.firms(id) ON DELETE RESTRICT,
  scope_code                TEXT    NOT NULL,   -- stable machine-readable code
  label                     TEXT    NOT NULL,
  product_scope_description TEXT,
  market_scope_description  TEXT,
  sort_order                INT     NOT NULL DEFAULT 0,
  is_active                 BOOLEAN NOT NULL DEFAULT true,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (firm_id, scope_code)
);

CREATE INDEX cpi_scope_config_firm_id_idx ON public.cpi_scope_config (firm_id);

ALTER TABLE public.cpi_scope_config ENABLE ROW LEVEL SECURITY;

CREATE POLICY cpi_scope_config_aal2
  ON public.cpi_scope_config
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT (auth.jwt() -> 'aal')::text) = '"aal2"');

CREATE POLICY cpi_scope_config_select
  ON public.cpi_scope_config
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
      WHERE p.id = auth.uid() AND p.is_active = true
    )
  );

REVOKE ALL ON public.cpi_scope_config FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.cpi_scope_config
  FROM authenticated, service_role;
GRANT SELECT ON public.cpi_scope_config TO authenticated, service_role;

-- No application write RPC. Write path: postgres owner via SQL Editor only.

-- ============================================================
-- SECTION 2 — cpi_questionnaire_versions
-- ============================================================
-- Version registry for Annex 3 questionnaire configurations.
-- Ensures assessments are evaluated against the questionnaire version
-- in force when they were created — not the current active version.
--
-- Write path: postgres owner via SQL Editor only.

CREATE TABLE public.cpi_questionnaire_versions (
  id            UUID    PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id       UUID    NOT NULL REFERENCES public.firms(id) ON DELETE RESTRICT,
  version_code  TEXT    NOT NULL,
  label         TEXT    NOT NULL,
  effective_from DATE   NOT NULL,
  effective_to  DATE,             -- NULL = currently in force
  is_active     BOOLEAN NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (firm_id, version_code)
);

CREATE INDEX cpi_questionnaire_versions_firm_id_idx
  ON public.cpi_questionnaire_versions (firm_id);

ALTER TABLE public.cpi_questionnaire_versions ENABLE ROW LEVEL SECURITY;

CREATE POLICY cpi_questionnaire_versions_aal2
  ON public.cpi_questionnaire_versions
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT (auth.jwt() -> 'aal')::text) = '"aal2"');

CREATE POLICY cpi_questionnaire_versions_select
  ON public.cpi_questionnaire_versions
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
      WHERE p.id = auth.uid() AND p.is_active = true
    )
  );

REVOKE ALL ON public.cpi_questionnaire_versions FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.cpi_questionnaire_versions
  FROM authenticated, service_role;
GRANT SELECT ON public.cpi_questionnaire_versions TO authenticated, service_role;

-- Seed: TAML Annex 3 initial questionnaire version
DO $$
DECLARE
  v_firm_id UUID;
BEGIN
  SELECT id INTO v_firm_id FROM public.firms LIMIT 1;
  IF v_firm_id IS NULL THEN
    RAISE NOTICE 'cpi_questionnaire_versions seed: no firm found; skipping';
    RETURN;
  END IF;

  INSERT INTO public.cpi_questionnaire_versions
    (firm_id, version_code, label, effective_from, is_active)
  VALUES
    (v_firm_id,
     'TAML_ANNEX3_V1',
     'TAML Corporate PI — Annex 3 Questionnaire (Initial)',
     CURRENT_DATE,
     true)
  ON CONFLICT (firm_id, version_code) DO NOTHING;
END;
$$;

-- ============================================================
-- SECTION 3 — cpi_assessments
-- ============================================================
-- Parent record: one per (case × cpi_scope_config).
-- Anchors all responses, decision makers, evidence links.
-- Multiple active rows per case are permitted (different scopes).
--
-- NO readiness_status column — readiness is derived live.
-- NO human_determination column — deferred to future CPI Determination phase.

CREATE TABLE public.cpi_assessments (
  id                                  UUID    PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id                             UUID    NOT NULL REFERENCES public.firms(id) ON DELETE RESTRICT,
  case_id                             UUID    NOT NULL REFERENCES public.cases(id) ON DELETE RESTRICT,
  -- Provenance anchor: the actual human PI classification action
  pi_case_classification_id           UUID    NOT NULL REFERENCES public.pi_case_classifications(id) ON DELETE RESTRICT,
  classification_code_snapshot        TEXT    NOT NULL,  -- copied at creation for readability/history
  -- Scope: stable reference + full snapshot for historical fidelity
  cpi_scope_config_id                 UUID    NOT NULL REFERENCES public.cpi_scope_config(id) ON DELETE RESTRICT,
  scope_code_snapshot                 TEXT    NOT NULL,
  scope_label_snapshot                TEXT    NOT NULL,
  product_scope_description_snapshot  TEXT,
  market_scope_description_snapshot   TEXT,
  -- Questionnaire version locked at creation time
  questionnaire_version_id            UUID    NOT NULL REFERENCES public.cpi_questionnaire_versions(id) ON DELETE RESTRICT,
  -- Stable cross-version identity: shared across superseded versions of the same (case × scope)
  assessment_key                      UUID    NOT NULL DEFAULT gen_random_uuid(),
  effective_date                      DATE    NOT NULL,
  review_date                         DATE,
  created_by                          UUID    NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at                          TIMESTAMPTZ NOT NULL DEFAULT now(),
  superseded_at                       TIMESTAMPTZ,
  superseded_by                       UUID    REFERENCES public.cpi_assessments(id)
);

-- One active assessment per (firm, case, scope) — multiple scopes allowed
CREATE UNIQUE INDEX uq_cpi_assessment_active_scope
  ON public.cpi_assessments (firm_id, case_id, cpi_scope_config_id)
  WHERE superseded_at IS NULL;

-- Cross-version grouping by assessment_key
CREATE INDEX cpi_assessment_key_idx
  ON public.cpi_assessments (firm_id, assessment_key);

CREATE INDEX cpi_assessments_case_idx
  ON public.cpi_assessments (firm_id, case_id, created_at DESC);

ALTER TABLE public.cpi_assessments ENABLE ROW LEVEL SECURITY;

CREATE POLICY cpi_assessments_aal2
  ON public.cpi_assessments
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT (auth.jwt() -> 'aal')::text) = '"aal2"');

CREATE POLICY cpi_assessments_select
  ON public.cpi_assessments
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
      WHERE p.id = auth.uid() AND p.is_active = true
    )
  );

REVOKE ALL ON public.cpi_assessments FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.cpi_assessments
  FROM authenticated, service_role;
GRANT SELECT ON public.cpi_assessments TO authenticated, service_role;

-- ============================================================
-- SECTION 4 — cpi_readiness_item_config
-- ============================================================
-- Firm-configurable Annex 3 questionnaire items for Areas A–D.
-- Area E is intentionally excluded from Phase 3C-2.
-- Conditional parent/child via parent_item_id UUID FK + show_when_value.

CREATE TABLE public.cpi_readiness_item_config (
  id                    UUID    PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id               UUID    NOT NULL REFERENCES public.firms(id) ON DELETE RESTRICT,
  questionnaire_version_id UUID NOT NULL REFERENCES public.cpi_questionnaire_versions(id) ON DELETE RESTRICT,
  item_code             TEXT    NOT NULL,
  area                  TEXT    NOT NULL CHECK (area IN ('A', 'B', 'C', 'D')),
  label                 TEXT    NOT NULL,
  description           TEXT,
  response_type         TEXT    NOT NULL
    CHECK (response_type IN ('YES_NO', 'TEXT', 'EVIDENCE_REFERENCE')),
  is_required           BOOLEAN NOT NULL DEFAULT true,
  allow_not_applicable  BOOLEAN NOT NULL DEFAULT false,
  -- Conditional parent/child (one level deep is sufficient for Annex 3)
  parent_item_id        UUID    REFERENCES public.cpi_readiness_item_config(id) ON DELETE RESTRICT,
  show_when_value       TEXT,   -- parent response_value that activates this child item
  sort_order            INT     NOT NULL DEFAULT 0,
  is_active             BOOLEAN NOT NULL DEFAULT true
);

-- Partial unique: one active item per (firm, item_code) per questionnaire version
-- Allows old inactive row to coexist with new active row of same item_code
CREATE UNIQUE INDEX uq_cpi_item_config_active
  ON public.cpi_readiness_item_config (firm_id, questionnaire_version_id, item_code)
  WHERE is_active = true;

CREATE INDEX cpi_readiness_item_config_firm_version_idx
  ON public.cpi_readiness_item_config (firm_id, questionnaire_version_id, area, sort_order);

ALTER TABLE public.cpi_readiness_item_config ENABLE ROW LEVEL SECURITY;

CREATE POLICY cpi_readiness_item_config_aal2
  ON public.cpi_readiness_item_config
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT (auth.jwt() -> 'aal')::text) = '"aal2"');

CREATE POLICY cpi_readiness_item_config_select
  ON public.cpi_readiness_item_config
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
      WHERE p.id = auth.uid() AND p.is_active = true
    )
  );

REVOKE ALL ON public.cpi_readiness_item_config FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.cpi_readiness_item_config
  FROM authenticated, service_role;
GRANT SELECT ON public.cpi_readiness_item_config TO authenticated, service_role;

-- Seed: TAML Annex 3 Areas A–D items under TAML_ANNEX3_V1
DO $$
DECLARE
  v_firm_id       UUID;
  v_version_id    UUID;
  v_ext_team_id   UUID;  -- ID of AREA_A_EXTERNAL_TEAM for parent FK
BEGIN
  SELECT id INTO v_firm_id FROM public.firms LIMIT 1;
  IF v_firm_id IS NULL THEN
    RAISE NOTICE 'cpi_readiness_item_config seed: no firm found; skipping';
    RETURN;
  END IF;

  SELECT id INTO v_version_id
    FROM public.cpi_questionnaire_versions
   WHERE firm_id = v_firm_id AND version_code = 'TAML_ANNEX3_V1';

  IF v_version_id IS NULL THEN
    RAISE NOTICE 'cpi_readiness_item_config seed: TAML_ANNEX3_V1 version not found; skipping';
    RETURN;
  END IF;

  -- ── Area A — Corporate Structure / Investment Process and Controls ──────────

  INSERT INTO public.cpi_readiness_item_config
    (firm_id, questionnaire_version_id, item_code, area, label, description,
     response_type, is_required, allow_not_applicable, sort_order, is_active)
  VALUES
    (v_firm_id, v_version_id,
     'AREA_A_TREASURY_FUNCTION', 'A',
     'In-house treasury / investment / similar function',
     'Does the corporate maintain an in-house treasury, investment function, or similar internal capability responsible for managing investments?',
     'YES_NO', true, false, 10, true),

    (v_firm_id, v_version_id,
     'AREA_A_INVESTMENT_COMMITTEE', 'A',
     'Designated investment committee',
     'Does the corporate have a formally designated investment committee responsible for overseeing investment decisions?',
     'YES_NO', true, false, 20, true),

    (v_firm_id, v_version_id,
     'AREA_A_EXTERNAL_TEAM', 'A',
     'External investment advisory team',
     'Does the corporate engage an external investment advisory team to advise on or manage investments?',
     'YES_NO', true, false, 30, true)
  ON CONFLICT DO NOTHING;

  -- Capture the ID of AREA_A_EXTERNAL_TEAM for parent FK on conditional items
  SELECT id INTO v_ext_team_id
    FROM public.cpi_readiness_item_config
   WHERE firm_id = v_firm_id
     AND questionnaire_version_id = v_version_id
     AND item_code = 'AREA_A_EXTERNAL_TEAM';

  -- Conditional Area A items (shown only when AREA_A_EXTERNAL_TEAM = YES)
  INSERT INTO public.cpi_readiness_item_config
    (firm_id, questionnaire_version_id, item_code, area, label, description,
     response_type, is_required, allow_not_applicable,
     parent_item_id, show_when_value, sort_order, is_active)
  VALUES
    (v_firm_id, v_version_id,
     'AREA_A_EXTERNAL_RELATED', 'A',
     'External advisory team is related to the corporate',
     'Is the external investment advisory team a related corporation or otherwise related party of the client corporate?',
     'YES_NO', true, false,
     v_ext_team_id, 'YES', 40, true),

    (v_firm_id, v_version_id,
     'AREA_A_EXTERNAL_REGULATED', 'A',
     'External advisory team is subject to regulatory oversight',
     'Is the external investment advisory team subject to regulatory oversight by a recognised financial regulatory authority?',
     'YES_NO', true, false,
     v_ext_team_id, 'YES', 50, true),

    (v_firm_id, v_version_id,
     'AREA_A_EXTERNAL_ADVISORY_CAPACITY', 'A',
     'External advisory team acts in investment advisory capacity',
     'Does the external team act in a formal investment advisory capacity (as opposed to purely execution or administrative functions)?',
     'YES_NO', true, false,
     v_ext_team_id, 'YES', 60, true)
  ON CONFLICT DO NOTHING;

  -- Final unconditional Area A item
  INSERT INTO public.cpi_readiness_item_config
    (firm_id, questionnaire_version_id, item_code, area, label, description,
     response_type, is_required, allow_not_applicable, sort_order, is_active)
  VALUES
    (v_firm_id, v_version_id,
     'AREA_A_RELATED_CORP_RELIANCE', 'A',
     'Reliance on related corporation''s investment strategies, advice or recommendations',
     'Does the corporate rely on the investment strategies, advice or recommendations of a related corporation for its investment decisions?',
     'YES_NO', true, true, 70, true)
  ON CONFLICT DO NOTHING;

  -- ── Area C — Risk Awareness ────────────────────────────────────────────────
  -- Note: Area B is handled by cpi_decision_makers table, not config items.

  INSERT INTO public.cpi_readiness_item_config
    (firm_id, questionnaire_version_id, item_code, area, label, description,
     response_type, is_required, allow_not_applicable, sort_order, is_active)
  VALUES
    (v_firm_id, v_version_id,
     'AREA_C_RISK_AWARENESS', 'C',
     'Client demonstrates awareness of risks associated with relevant products and markets',
     'Has the client demonstrated awareness and understanding of the material risks associated with the relevant products and markets in the scope of this CPI assessment?',
     'YES_NO', true, false, 10, true)
  ON CONFLICT DO NOTHING;

  -- ── Area D — Supporting Information ───────────────────────────────────────

  INSERT INTO public.cpi_readiness_item_config
    (firm_id, questionnaire_version_id, item_code, area, label, description,
     response_type, is_required, allow_not_applicable, sort_order, is_active)
  VALUES
    (v_firm_id, v_version_id,
     'AREA_D_SUPPORTING_DOCUMENTS', 'D',
     'Supporting documentary and written information for this CPI assessment',
     'Link supporting documentary evidence (constitutional documents, regulatory licences, financial statements, board resolutions, or other relevant materials) that substantiate this Corporate PI assessment.',
     'EVIDENCE_REFERENCE', true, false, 10, true)
  ON CONFLICT DO NOTHING;

END;
$$;

-- ============================================================
-- SECTION 5 — cpi_readiness_responses
-- ============================================================
-- One response per (active assessment × config item).
-- Append-only with supersede. One active response per (assessment, config_item).
-- Anchors to config item by UUID FK; item_code_snapshot for readability.
-- response_value validation enforced by write RPC.

CREATE TABLE public.cpi_readiness_responses (
  id                  UUID    PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id             UUID    NOT NULL REFERENCES public.firms(id) ON DELETE RESTRICT,
  cpi_assessment_id   UUID    NOT NULL REFERENCES public.cpi_assessments(id) ON DELETE RESTRICT,
  config_item_id      UUID    NOT NULL REFERENCES public.cpi_readiness_item_config(id) ON DELETE RESTRICT,
  item_code_snapshot  TEXT    NOT NULL,  -- copied at response time for audit/readability
  area_snapshot       TEXT    NOT NULL,  -- copied for grouping without re-join
  response_status     TEXT    NOT NULL
    CHECK (response_status IN ('ANSWERED', 'NOT_APPLICABLE')),
  response_value      TEXT,              -- NULL for NOT_APPLICABLE and EVIDENCE_REFERENCE
                                         -- 'YES'/'NO' for YES_NO; non-empty text for TEXT
  responded_by        UUID    NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  responded_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  superseded_at       TIMESTAMPTZ        -- NULL = active
);

-- One active response per (assessment × config_item)
CREATE UNIQUE INDEX uq_cpi_response_active
  ON public.cpi_readiness_responses (firm_id, cpi_assessment_id, config_item_id)
  WHERE superseded_at IS NULL;

CREATE INDEX cpi_readiness_responses_assessment_idx
  ON public.cpi_readiness_responses (firm_id, cpi_assessment_id, superseded_at);

ALTER TABLE public.cpi_readiness_responses ENABLE ROW LEVEL SECURITY;

CREATE POLICY cpi_readiness_responses_aal2
  ON public.cpi_readiness_responses
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT (auth.jwt() -> 'aal')::text) = '"aal2"');

CREATE POLICY cpi_readiness_responses_select
  ON public.cpi_readiness_responses
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
      WHERE p.id = auth.uid() AND p.is_active = true
    )
  );

REVOKE ALL ON public.cpi_readiness_responses FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.cpi_readiness_responses
  FROM authenticated, service_role;
GRANT SELECT ON public.cpi_readiness_responses TO authenticated, service_role;

-- ============================================================
-- SECTION 6 — cpi_decision_makers
-- ============================================================
-- Area B persons responsible for investment decisions.
-- Multiple persons per assessment via decision_maker_key stable identity.
-- decision_maker_key is shared across superseded versions of the same person.
-- Three operations: ADD_NEW (new key), REVISE (same key, new row), REMOVE (no new row).
--
-- PRIVACY: biographical fields must NEVER appear in audit_events metadata.

CREATE TABLE public.cpi_decision_makers (
  id                                    UUID    PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id                               UUID    NOT NULL REFERENCES public.firms(id) ON DELETE RESTRICT,
  cpi_assessment_id                     UUID    NOT NULL REFERENCES public.cpi_assessments(id) ON DELETE RESTRICT,
  decision_maker_key                    UUID    NOT NULL,  -- stable across versions
  person_reference                      TEXT    NOT NULL,  -- synthetic identifier in dev; real name in prod
  role_title                            TEXT    NOT NULL,
  responsibility_description            TEXT,
  investment_experience_summary         TEXT,   -- NEVER log to audit_events
  financial_sector_experience_summary   TEXT,   -- NEVER log
  experience_duration_years             NUMERIC(5,1),
  academic_qualifications_summary       TEXT,   -- NEVER log
  professional_qualifications_summary   TEXT,   -- NEVER log
  products_markets_in_scope             TEXT,
  added_by                              UUID    NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  added_at                              TIMESTAMPTZ NOT NULL DEFAULT now(),
  superseded_at                         TIMESTAMPTZ
);

-- One active row per decision_maker_key per assessment
CREATE UNIQUE INDEX uq_cpi_decision_maker_active
  ON public.cpi_decision_makers (firm_id, cpi_assessment_id, decision_maker_key)
  WHERE superseded_at IS NULL;

CREATE INDEX cpi_decision_makers_assessment_idx
  ON public.cpi_decision_makers (firm_id, cpi_assessment_id, superseded_at);

ALTER TABLE public.cpi_decision_makers ENABLE ROW LEVEL SECURITY;

CREATE POLICY cpi_decision_makers_aal2
  ON public.cpi_decision_makers
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT (auth.jwt() -> 'aal')::text) = '"aal2"');

CREATE POLICY cpi_decision_makers_select
  ON public.cpi_decision_makers
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
      WHERE p.id = auth.uid() AND p.is_active = true
    )
  );

REVOKE ALL ON public.cpi_decision_makers FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.cpi_decision_makers
  FROM authenticated, service_role;
GRANT SELECT ON public.cpi_decision_makers TO authenticated, service_role;

-- ============================================================
-- SECTION 7 — cpi_evidence_links
-- ============================================================
-- Many-to-many: (assessment × config_item) → existing evidence.
-- Anchored to assessment+item, NOT to response version:
--   evidence supports the item regardless of which response version is active.
-- Source types: DOCUMENT, KYC_FACT, PI_EVIDENCE (EXTRACTION excluded).
-- Exactly one source FK must be populated (enforced by CHECK constraint).
-- Soft-delete via removed_at/removed_by preserves historical links.
-- Active link: removed_at IS NULL.

CREATE TABLE public.cpi_evidence_links (
  id                              UUID    PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id                         UUID    NOT NULL REFERENCES public.firms(id) ON DELETE RESTRICT,
  cpi_assessment_id               UUID    NOT NULL REFERENCES public.cpi_assessments(id) ON DELETE RESTRICT,
  config_item_id                  UUID    NOT NULL REFERENCES public.cpi_readiness_item_config(id) ON DELETE RESTRICT,
  source_type                     TEXT    NOT NULL
    CHECK (source_type IN ('DOCUMENT', 'KYC_FACT', 'PI_EVIDENCE')),
  source_document_id              UUID    REFERENCES public.documents(id) ON DELETE RESTRICT,
  source_kyc_evidence_fact_id     UUID    REFERENCES public.kyc_evidence_facts(id) ON DELETE RESTRICT,
  source_pi_financial_evidence_id UUID    REFERENCES public.pi_financial_evidence(id) ON DELETE RESTRICT,
  link_note                       TEXT,   -- brief label; NEVER logged to audit_events
  linked_by                       UUID    NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  linked_at                       TIMESTAMPTZ NOT NULL DEFAULT now(),
  removed_at                      TIMESTAMPTZ,
  removed_by                      UUID    REFERENCES public.profiles(id) ON DELETE RESTRICT,
  -- Exactly one source FK must be populated
  CONSTRAINT cpi_evidence_links_exactly_one_source CHECK (
    (CASE WHEN source_document_id IS NOT NULL THEN 1 ELSE 0 END +
     CASE WHEN source_kyc_evidence_fact_id IS NOT NULL THEN 1 ELSE 0 END +
     CASE WHEN source_pi_financial_evidence_id IS NOT NULL THEN 1 ELSE 0 END) = 1
  )
);

CREATE INDEX cpi_evidence_links_assessment_item_idx
  ON public.cpi_evidence_links (firm_id, cpi_assessment_id, config_item_id)
  WHERE removed_at IS NULL;

ALTER TABLE public.cpi_evidence_links ENABLE ROW LEVEL SECURITY;

CREATE POLICY cpi_evidence_links_aal2
  ON public.cpi_evidence_links
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT (auth.jwt() -> 'aal')::text) = '"aal2"');

CREATE POLICY cpi_evidence_links_select
  ON public.cpi_evidence_links
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
      WHERE p.id = auth.uid() AND p.is_active = true
    )
  );

REVOKE ALL ON public.cpi_evidence_links FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.cpi_evidence_links
  FROM authenticated, service_role;
GRANT SELECT ON public.cpi_evidence_links TO authenticated, service_role;

-- ============================================================
-- SECTION 8 — fn_create_cpi_assessment
-- ============================================================
-- Creates a new CPI assessment scope for a case.
-- Validates: ADMIN/CO role, AAL2, firm ownership, active PI classification,
--   cpi_status = CPI_APPLICABLE, active scope config, active questionnaire version.
-- Copies snapshots from scope and classification config at creation time.
-- Generates assessment_key for cross-version identity.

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
  INSERT INTO public.audit_events (
    firm_id, case_id, actor_id, event_type,
    entity_type, entity_id, new_value
  ) VALUES (
    v_profile.firm_id, p_case_id, auth.uid(),
    'CPI_ASSESSMENT_CREATED',
    'CPI_ASSESSMENT', v_new_id::TEXT,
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
-- SECTION 9 — fn_supersede_cpi_assessment
-- ============================================================
-- Supersedes an existing assessment and creates a replacement.
-- The replacement inherits the same assessment_key (cross-version identity).
-- All responses/decision-makers/evidence-links on old assessment are preserved
-- as historical record; the new assessment starts fresh.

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
  INSERT INTO public.audit_events (
    firm_id, case_id, actor_id, event_type,
    entity_type, entity_id, new_value
  ) VALUES (
    v_profile.firm_id, v_old.case_id, auth.uid(),
    'CPI_ASSESSMENT_SUPERSEDED',
    'CPI_ASSESSMENT', v_new_id::TEXT,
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
-- SECTION 10 — fn_record_cpi_readiness_response
-- ============================================================
-- Records or supersedes a readiness response for a questionnaire item.
-- Validates response_value per response_type.
-- Validates NOT_APPLICABLE only when allow_not_applicable = true.
-- Validates config item belongs to the assessment's questionnaire version.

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
  INSERT INTO public.audit_events (
    firm_id, case_id, actor_id, event_type,
    entity_type, entity_id, new_value
  ) VALUES (
    v_profile.firm_id, v_assessment.case_id, auth.uid(),
    'CPI_READINESS_RESPONSE_RECORDED',
    'CPI_READINESS_RESPONSE', v_new_id::TEXT,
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
-- SECTION 11 — fn_manage_cpi_decision_maker
-- ============================================================
-- Three-operation RPC for Area B decision makers.
-- p_operation: 'ADD_NEW' | 'REVISE' | 'REMOVE'
-- ADD_NEW: new decision_maker_key generated; new row inserted.
-- REVISE: existing key required; old row superseded; new row inserted with same key.
-- REMOVE: existing key required; old row superseded; no new row inserted.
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
  INSERT INTO public.audit_events (
    firm_id, case_id, actor_id, event_type,
    entity_type, entity_id, new_value
  ) VALUES (
    v_profile.firm_id, v_assessment.case_id, auth.uid(),
    v_audit_event,
    'CPI_DECISION_MAKER', COALESCE(v_new_id::TEXT, v_existing.id::TEXT),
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
-- SECTION 12 — fn_link_cpi_evidence
-- ============================================================
-- Links an existing evidence record to a (cpi_assessment × config_item).
-- Anchored to assessment+item, not to a specific response version.
-- Source types: DOCUMENT, KYC_FACT, PI_EVIDENCE only.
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
  INSERT INTO public.audit_events (
    firm_id, case_id, actor_id, event_type,
    entity_type, entity_id, new_value
  ) VALUES (
    v_profile.firm_id, v_assessment.case_id, auth.uid(),
    'CPI_EVIDENCE_LINKED',
    'CPI_EVIDENCE_LINK', v_new_id::TEXT,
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
-- SECTION 13 — fn_remove_cpi_evidence_link
-- ============================================================
-- Soft-deletes an active evidence link.
-- Sets removed_at / removed_by. Historical link preserved in table.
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
  INSERT INTO public.audit_events (
    firm_id, case_id, actor_id, event_type,
    entity_type, entity_id, new_value
  ) VALUES (
    v_profile.firm_id, v_case_id, auth.uid(),
    'CPI_EVIDENCE_UNLINKED',
    'CPI_EVIDENCE_LINK', p_cpi_evidence_link_id::TEXT,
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
-- SUMMARY
-- ============================================================
-- Phase 3C-2 schema complete.
-- Tables created: 7
-- RPCs created: 6
-- Phase 3C-1 tables altered: 1 (pi_classification_config + cpi_status)
--
-- DO NOT APPLY until manual review is complete.
--
-- Post-application verification queries:
-- SELECT classification_code, cpi_status FROM public.pi_classification_config ORDER BY sort_order;
-- SELECT COUNT(*) FROM public.cpi_scope_config;        -- expected: 0 (empty; TAML to populate)
-- SELECT version_code, is_active FROM public.cpi_questionnaire_versions;  -- expected: TAML_ANNEX3_V1 active
-- SELECT item_code, area, response_type, is_required FROM public.cpi_readiness_item_config ORDER BY area, sort_order;
-- -- expected: AREA_A_*(7), AREA_C_*(1), AREA_D_*(1) = 9 items
--
-- Phase 3C-2 readiness is DERIVED LIVE — no readiness_status stored column.
-- Phase 3C-2 has NO human_determination — deferred to future CPI Determination phase.
-- Area E items are NOT seeded. area CHECK constraint prevents insertion of area='E'.
-- ============================================================
