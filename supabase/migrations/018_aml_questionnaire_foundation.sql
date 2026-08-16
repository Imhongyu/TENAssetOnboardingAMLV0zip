-- ============================================================
-- Migration 018 — Phase 3D-1: AML Questionnaire Foundation
-- ============================================================
--
-- PURPOSE
-- ───────
-- Implements the AML Risk Assessment questionnaire foundation for
-- TAML's AML/CFT Policy and Procedures, Annex D (March 2023).
-- Provides structured storage and controlled write access for
-- AML questionnaire responses on a per-case basis.
--
-- CRITICAL BOUNDARIES
-- ───────────────────
-- This migration does NOT implement:
--   • Source of Wealth / Source of Funds evidence model (Phase 3D-2)
--   • Adverse media / screening records (Phase 3D-3)
--   • Human AML risk determination (future phase)
--   • Automated presumptive-risk evaluation (TypeScript application layer)
--   • Any final AML risk rating stored to the DB in this migration
--
-- TABLES CREATED (8)
-- ──────────────────
-- 1. aml_questionnaire_versions   (config — seeded: TAML_AML_ANNEX_D_2023_03)
-- 2. aml_question_config          (config — seeded: 19 questions, sections A–F)
-- 3. aml_question_sub_options     (config — seeded: 13 sub-options for Q6/Q10/Q11)
-- 4. aml_risk_categories          (config — seeded: HIGH/MEDIUM/LOW with CDD labels)
-- 5. aml_presumptive_risk_rules   (config — seeded: 9 HIGH rules; 0 rows for Q13)
-- 6. aml_firm_response_rules      (config — seeded: 1 row, TAML-AML-F16-001)
-- 7. aml_assessments              (case data — one active per case)
-- 8. aml_responses                (case data — per-question responses, append/supersede)
--
-- WRITE RPCs (2)
-- ──────────────
-- fn_create_aml_assessment    — creates assessment + auto-creates F16 firm-rule response
-- fn_save_aml_response        — saves or supersedes a response for one question
--
-- SECURITY MODEL
-- ──────────────
-- Identical to Phase 3C-2 (Migration 014/015):
--   • AAL2 RESTRICTIVE RLS on all tables
--   • firm-membership PERMISSIVE SELECT
--   • REVOKE INSERT/UPDATE/DELETE/TRUNCATE from authenticated + service_role
--   • SECURITY DEFINER RPCs with SET search_path = ''
--   • REVOKE EXECUTE FROM PUBLIC, anon, service_role
--   • GRANT EXECUTE TO authenticated (ADMIN/CO gate enforced inside RPCs)
--   • Advisory locks: single-BIGINT pg_catalog.hashtextextended pattern
--
-- ADVISORY LOCK NAMESPACES
-- ────────────────────────
--   AML_ASSESSMENT_CREATE : fn_create_aml_assessment
--   AML_RESPONSE          : fn_save_aml_response
--
-- APPLICABILITY MAPPING (client_type_snapshot)
-- ──────────────────────────────────────────────
--   Section A (Q1–Q5)   → ALL
--   Section B (Q6–Q8)   → ALL
--   Section C (Q9–Q11)  → CORPORATE_ONLY  (maps to client_type_snapshot = 'CORPORATE_PARTNERSHIP')
--   Section D (Q12–Q13) → INDIVIDUAL_ONLY (maps to client_type_snapshot = 'INDIVIDUAL')
--   Section E (Q14–Q15) → ALL
--   Section F (Q16–Q19) → ALL
--
--   TRUST clients: Sections C and D are derived NOT_APPLICABLE (no physical rows stored).
--   TAML must confirm TRUST applicability for Sections C and D before any rule is added.
--
-- client_type_snapshot valid values: 'INDIVIDUAL', 'CORPORATE_PARTNERSHIP', 'TRUST'
-- Mapping from cases.client_type enum:
--   'Individual'              → 'INDIVIDUAL'
--   'Corporate / Institutional' → 'CORPORATE_PARTNERSHIP' or 'TRUST' (caller specifies)
--
-- Q13 ANOMALY
-- ───────────
-- Q13 (Section D, INDIVIDUAL_ONLY) has a source anomaly: YES appears in the HIGH
-- column of the source matrix but is semantically inverted for the question context.
-- By design, no presumptive_risk_rule row is seeded for Q13 (fail-closed).
-- TAML Compliance must confirm the correct direction before any rule is added.
-- The anomaly is documented in aml_question_config.notes for Q13.
--
-- F16 FIRM RULE
-- ─────────────
-- Q16 (Section F): "Does Ten Asset Management Limited hold client money or
-- client assets in respect of this client?" → forced answer: NO.
-- Rule code: TAML-AML-F16-001. Auto-created by fn_create_aml_assessment with
-- response_origin = 'FIRM_RULE', recorded_by = NULL. Cannot be overridden by officers.
--
-- SEED COUNTS (for verification)
-- ───────────────────────────────
--   Questionnaire versions   : 1  (TAML_AML_ANNEX_D_2023_03)
--   Questions                : 19
--   Sub-options              : 13 (Q6: 9, Q10: 2, Q11: 2)
--   Risk categories          : 3  (HIGH, MEDIUM, LOW)
--   Presumptive HIGH rules   : 9  (Q2, Q3, Q4, Q5, Q7, Q8, Q15, Q17, Q18 → YES)
--   Q13 rule rows            : 0  (anomaly — awaiting TAML Compliance direction)
--   Firm response rules      : 1  (TAML-AML-F16-001 → Q16 forced NO)
--
-- LEGAL NOTICE
-- ────────────
-- Questionnaire structure and risk trigger mappings reflect the architecture-level
-- reading of TAML AML/CFT Policy and Procedures, Annex D (March 2023).
-- They are NOT a legal opinion. TAML Compliance must validate all content,
-- including presumptive-HIGH triggers, firm rules, and client_type applicability
-- boundaries, before production use.
--
-- DO NOT APPLY without manual review.
-- ============================================================


-- ============================================================
-- SECTION 1 — aml_questionnaire_versions
-- ============================================================
-- Firm-specific AML questionnaire version registry.
-- firm_id is NOT NULL and NOT global: all versions are TAML-specific.
-- Ensures assessments are evaluated against the questionnaire version in
-- force when they were created — not a later, potentially amended version.
-- Write path: postgres owner via SQL Editor only.

CREATE TABLE public.aml_questionnaire_versions (
  id              UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id         UUID         NOT NULL REFERENCES public.firms(id) ON DELETE RESTRICT,
  version_code    TEXT         NOT NULL,
  label           TEXT         NOT NULL,
  source_document TEXT,        -- free-text reference to originating policy document
  effective_from  DATE         NOT NULL,
  effective_to    DATE,        -- NULL = currently in force
  is_active       BOOLEAN      NOT NULL DEFAULT true,
  created_at      TIMESTAMPTZ  NOT NULL DEFAULT now(),
  UNIQUE (firm_id, version_code)
);

CREATE INDEX aml_questionnaire_versions_firm_id_idx
  ON public.aml_questionnaire_versions (firm_id);

ALTER TABLE public.aml_questionnaire_versions ENABLE ROW LEVEL SECURITY;

CREATE POLICY aml_questionnaire_versions_aal2
  ON public.aml_questionnaire_versions
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT (auth.jwt() -> 'aal')::text) = '"aal2"');

CREATE POLICY aml_questionnaire_versions_select
  ON public.aml_questionnaire_versions
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
       WHERE p.id = auth.uid() AND p.is_active = true
    )
  );

REVOKE ALL ON public.aml_questionnaire_versions FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.aml_questionnaire_versions
  FROM authenticated, service_role;
GRANT SELECT ON public.aml_questionnaire_versions TO authenticated, service_role;

-- Seed: TAML AML/CFT Annex D questionnaire (March 2023)
DO $$
DECLARE
  v_firm_id UUID;
BEGIN
  SELECT id INTO v_firm_id
    FROM public.firms
    WHERE id = 'f1000000-0000-0000-0000-000000000001'::uuid;

  IF v_firm_id IS NULL THEN
    RAISE NOTICE 'aml_questionnaire_versions seed: TAML firm not found; skipping';
    RETURN;
  END IF;

  INSERT INTO public.aml_questionnaire_versions
    (firm_id, version_code, label, source_document, effective_from, is_active)
  VALUES
    (v_firm_id,
     'TAML_AML_ANNEX_D_2023_03',
     'TAML AML/CFT Policy — Annex D Risk Assessment Questionnaire (March 2023)',
     'TAML AML/CFT Policy and Procedures, Annex D, AML Risk Assessment Questionnaire, March 2023',
     '2023-03-01',
     true)
  ON CONFLICT (firm_id, version_code) DO NOTHING;
END;
$$;


-- ============================================================
-- SECTION 2 — aml_question_config
-- ============================================================
-- Per-question configuration for the Annex D questionnaire.
-- Sections A–F, questions numbered 1–19 sequentially.
-- client_applicability gates which client types must answer each question.
-- Derived NOT_APPLICABLE (no stored rows) for out-of-scope client types.
-- notes column used to document anomalies (e.g., Q13 HIGH trigger direction).
-- Write path: postgres owner via SQL Editor only.

CREATE TABLE public.aml_question_config (
  id                        UUID     PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id                   UUID     NOT NULL REFERENCES public.firms(id) ON DELETE RESTRICT,
  questionnaire_version_id  UUID     NOT NULL REFERENCES public.aml_questionnaire_versions(id) ON DELETE RESTRICT,
  question_code             TEXT     NOT NULL,   -- e.g. 'AML-A-Q1', 'AML-F-Q16'
  section                   TEXT     NOT NULL
    CHECK (section IN ('A', 'B', 'C', 'D', 'E', 'F')),
  question_number           INT      NOT NULL    -- sequential 1–19 across sections
    CHECK (question_number BETWEEN 1 AND 99),
  label                     TEXT     NOT NULL,   -- short display label
  question_text             TEXT     NOT NULL,   -- full question text as per source document
  response_type             TEXT     NOT NULL
    CHECK (response_type IN ('YES_NO', 'MULTI_SELECT', 'TEXT')),
  client_applicability      TEXT     NOT NULL DEFAULT 'ALL'
    CHECK (client_applicability IN ('ALL', 'CORPORATE_ONLY', 'INDIVIDUAL_ONLY')),
  is_required               BOOLEAN  NOT NULL DEFAULT true,
  notes                     TEXT,    -- anomaly notes, compliance flags, and other documentation
  sort_order                INT      NOT NULL DEFAULT 0,
  is_active                 BOOLEAN  NOT NULL DEFAULT true
);

-- One active question per (firm, version, question_code)
CREATE UNIQUE INDEX uq_aml_question_config_active
  ON public.aml_question_config (firm_id, questionnaire_version_id, question_code)
  WHERE is_active = true;

-- One active question per (firm, version, question_number) — prevents duplicate numbering
CREATE UNIQUE INDEX uq_aml_question_number_active
  ON public.aml_question_config (firm_id, questionnaire_version_id, question_number)
  WHERE is_active = true;

CREATE INDEX aml_question_config_firm_version_idx
  ON public.aml_question_config (firm_id, questionnaire_version_id, section, sort_order);

ALTER TABLE public.aml_question_config ENABLE ROW LEVEL SECURITY;

CREATE POLICY aml_question_config_aal2
  ON public.aml_question_config
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT (auth.jwt() -> 'aal')::text) = '"aal2"');

CREATE POLICY aml_question_config_select
  ON public.aml_question_config
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
       WHERE p.id = auth.uid() AND p.is_active = true
    )
  );

REVOKE ALL ON public.aml_question_config FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.aml_question_config
  FROM authenticated, service_role;
GRANT SELECT ON public.aml_question_config TO authenticated, service_role;

-- Seed: 19 questions, sections A–F
DO $$
DECLARE
  v_firm_id     UUID;
  v_version_id  UUID;
BEGIN
  SELECT id INTO v_firm_id
    FROM public.firms
    WHERE id = 'f1000000-0000-0000-0000-000000000001'::uuid;

  IF v_firm_id IS NULL THEN
    RAISE NOTICE 'aml_question_config seed: TAML firm not found; skipping';
    RETURN;
  END IF;

  SELECT id INTO v_version_id
    FROM public.aml_questionnaire_versions
    WHERE firm_id = v_firm_id AND version_code = 'TAML_AML_ANNEX_D_2023_03';

  IF v_version_id IS NULL THEN
    RAISE NOTICE 'aml_question_config seed: TAML_AML_ANNEX_D_2023_03 not found; skipping';
    RETURN;
  END IF;

  -- ── Section A — Client Background (Q1–Q5, ALL) ───────────────────────────

  INSERT INTO public.aml_question_config
    (firm_id, questionnaire_version_id, question_code, section, question_number,
     label, question_text, response_type, client_applicability, is_required, sort_order, is_active)
  VALUES
    (v_firm_id, v_version_id,
     'AML-A-Q1', 'A', 1,
     'Nature of Business / Occupation',
     'What is the nature of the client''s principal business activities or occupation? Does the stated business activity appear consistent with the client''s profile and the proposed relationship with TAML?',
     'YES_NO', 'ALL', true, 10, true),

    (v_firm_id, v_version_id,
     'AML-A-Q2', 'A', 2,
     'PEP Exposure',
     'Is the client, or any beneficial owner, director, key controller, or closely associated person, a Politically Exposed Person (PEP), a family member of a PEP, or a known close associate of a PEP?',
     'YES_NO', 'ALL', true, 20, true),

    (v_firm_id, v_version_id,
     'AML-A-Q3', 'A', 3,
     'Complex Ownership or Control Structure',
     'Does the client have a complex ownership or control structure, such as multiple holding layers, nominee shareholders or directors, bearer instruments, or opaque arrangements that make it difficult to identify the ultimate beneficial owner(s)?',
     'YES_NO', 'ALL', true, 30, true),

    (v_firm_id, v_version_id,
     'AML-A-Q4', 'A', 4,
     'Adverse Media or Regulatory Action',
     'Has the client, or any beneficial owner, director, key controller, or closely associated person, been the subject of adverse media coverage, regulatory investigations, sanctions listings, criminal proceedings, or enforcement actions in any jurisdiction?',
     'YES_NO', 'ALL', true, 40, true),

    (v_firm_id, v_version_id,
     'AML-A-Q5', 'A', 5,
     'High-Risk Industry Sector',
     'Is the client engaged in, or does the client''s business have material exposure to, an industry sector that is classified as higher-risk for money laundering or terrorist financing purposes (e.g., real estate, gaming, cash-intensive retail, virtual assets, precious metals and stones)?',
     'YES_NO', 'ALL', true, 50, true)
  ON CONFLICT DO NOTHING;

  -- ── Section B — Beneficial Ownership & Source of Funds (Q6–Q8, ALL) ──────

  INSERT INTO public.aml_question_config
    (firm_id, questionnaire_version_id, question_code, section, question_number,
     label, question_text, response_type, client_applicability, is_required, sort_order, is_active)
  VALUES
    (v_firm_id, v_version_id,
     'AML-B-Q6', 'B', 6,
     'Ownership and Control Structure Type',
     'What is the nature of the client''s ownership and control structure? Select all descriptions that apply to this client''s beneficial ownership profile.',
     'MULTI_SELECT', 'ALL', true, 10, true),

    (v_firm_id, v_version_id,
     'AML-B-Q7', 'B', 7,
     'Source of Funds / Source of Wealth Clarity',
     'Is the source of funds or source of wealth of the client or any material beneficial owner unclear, difficult to verify from documentary evidence, or inconsistent with the client''s declared financial profile?',
     'YES_NO', 'ALL', true, 20, true),

    (v_firm_id, v_version_id,
     'AML-B-Q8', 'B', 8,
     'High-Risk Jurisdiction Connections',
     'Does the client or any material beneficial owner have material connections to, or does the client conduct significant business in, a jurisdiction classified as high-risk for AML/CFT purposes by the FATF, relevant regulatory guidance, or TAML''s internal jurisdiction risk assessment?',
     'YES_NO', 'ALL', true, 30, true)
  ON CONFLICT DO NOTHING;

  -- ── Section C — Corporate Client Factors (Q9–Q11, CORPORATE_ONLY) ────────
  -- Applicable to client_type_snapshot = 'CORPORATE_PARTNERSHIP' only.
  -- TRUST clients: Section C is derived NOT_APPLICABLE — no rows stored.
  -- TAML must confirm whether Section C applies to TRUST clients.

  INSERT INTO public.aml_question_config
    (firm_id, questionnaire_version_id, question_code, section, question_number,
     label, question_text, response_type, client_applicability, is_required, sort_order, is_active)
  VALUES
    (v_firm_id, v_version_id,
     'AML-C-Q9', 'C', 9,
     'Corporate Identity and Authorisation Verification',
     'Has the client provided satisfactory and complete documentary evidence of its corporate existence, its constitutional documents, and the authority of its appointed signatories or representatives to act on its behalf?',
     'YES_NO', 'CORPORATE_ONLY', true, 10, true),

    (v_firm_id, v_version_id,
     'AML-C-Q10', 'C', 10,
     'Beneficial Ownership Concentration',
     'What is the nature of the beneficial ownership concentration of the corporate client? Select the description that best applies.',
     'MULTI_SELECT', 'CORPORATE_ONLY', true, 20, true),

    (v_firm_id, v_version_id,
     'AML-C-Q11', 'C', 11,
     'Corporate Decision-Making and Control Type',
     'What is the nature of day-to-day decision-making and control of the corporate client? Select the description that best applies.',
     'MULTI_SELECT', 'CORPORATE_ONLY', true, 30, true)
  ON CONFLICT DO NOTHING;

  -- ── Section D — Individual Client Factors (Q12–Q13, INDIVIDUAL_ONLY) ─────
  -- Applicable to client_type_snapshot = 'INDIVIDUAL' only.
  -- TRUST clients: Section D is derived NOT_APPLICABLE — no rows stored.
  -- TAML must confirm whether Section D applies to TRUST clients.

  INSERT INTO public.aml_question_config
    (firm_id, questionnaire_version_id, question_code, section, question_number,
     label, question_text, response_type, client_applicability, is_required, sort_order, is_active)
  VALUES
    (v_firm_id, v_version_id,
     'AML-D-Q12', 'D', 12,
     'Individual Identity Verification',
     'Has the client provided satisfactory identity and residential address verification documents meeting TAML''s CDD requirements, and have these been independently verified to the standard required by TAML''s AML/CFT Policy?',
     'YES_NO', 'INDIVIDUAL_ONLY', true, 10, true),

    (v_firm_id, v_version_id,
     'AML-D-Q13', 'D', 13,
     'Financial Profile Consistency',
     'Is the client''s proposed investment activity, transaction size, and frequency consistent with their declared income, declared assets, stated occupation, and overall financial profile as collected during the onboarding process?',
     'YES_NO', 'INDIVIDUAL_ONLY', true, 20, true)
  ON CONFLICT DO NOTHING;

  -- Update Q13 with anomaly notes (cannot use INSERT ... notes due to DO NOTHING pattern —
  -- update separately to avoid overwriting an existing row if re-run)
  UPDATE public.aml_question_config
     SET notes = 'Q13 ANOMALY (2023-03): In the source document (TAML AML/CFT Policy Annex D March 2023), '
              || 'a YES response appears in the HIGH-risk trigger column for this question. However, the '
              || 'question is framed in the affirmative (consistency = YES = low concern), making YES in '
              || 'the HIGH column semantically inconsistent. By design, no presumptive_risk_rule row is '
              || 'seeded for Q13. TAML Compliance must confirm the intended trigger direction before any '
              || 'rule is added. Until then, Q13 responses are collected but do not contribute to the '
              || 'presumptive risk evaluation.'
   WHERE firm_id = v_firm_id
     AND questionnaire_version_id = v_version_id
     AND question_code = 'AML-D-Q13';

  -- ── Section E — Product and Transaction Risk (Q14–Q15, ALL) ──────────────

  INSERT INTO public.aml_question_config
    (firm_id, questionnaire_version_id, question_code, section, question_number,
     label, question_text, response_type, client_applicability, is_required, sort_order, is_active)
  VALUES
    (v_firm_id, v_version_id,
     'AML-E-Q14', 'E', 14,
     'Transaction Profile Consistency',
     'Does the client''s expected transaction profile (including investment amounts, frequency, and product types) appear consistent with their stated investment purpose, financial profile, and the nature of their relationship with TAML?',
     'YES_NO', 'ALL', true, 10, true),

    (v_firm_id, v_version_id,
     'AML-E-Q15', 'E', 15,
     'Unusual Transaction Patterns or Structuring',
     'Does the proposed transaction or the client''s transaction history involve structuring, unusual payment routes, round-tripping through multiple jurisdictions, unexplained third-party payments, or other patterns that may indicate placement, layering, or other money laundering activity?',
     'YES_NO', 'ALL', true, 20, true)
  ON CONFLICT DO NOTHING;

  -- ── Section F — Firm-Specific Factors (Q16–Q19, ALL) ─────────────────────
  -- Q16 is governed by firm rule TAML-AML-F16-001 (forced NO).
  -- fn_create_aml_assessment auto-creates the Q16 response; officers cannot override it.

  INSERT INTO public.aml_question_config
    (firm_id, questionnaire_version_id, question_code, section, question_number,
     label, question_text, response_type, client_applicability, is_required, notes, sort_order, is_active)
  VALUES
    (v_firm_id, v_version_id,
     'AML-F-Q16', 'F', 16,
     'TAML Holds Client Money or Assets',
     'Does Ten Asset Management Limited hold client money or client assets in respect of this client relationship?',
     'YES_NO', 'ALL', true,
     'FIRM RULE TAML-AML-F16-001: TAML does not hold client money or client assets. '
     || 'Fund assets are held by custodians, brokers, banks, or administrators. '
     || 'This question is answered automatically as NO at assessment creation. '
     || 'Officers cannot override this response.',
     10, true),

    (v_firm_id, v_version_id,
     'AML-F-Q17', 'F', 17,
     'Unverified Introducers or Third Parties',
     'Does the client relationship involve any introducer, agent, or other third party whose identity, regulatory status, or AML/CFT controls cannot be independently verified to TAML''s required standard?',
     'YES_NO', 'ALL', true, NULL, 20, true),

    (v_firm_id, v_version_id,
     'AML-F-Q18', 'F', 18,
     'Overall Profile Indicates Enhanced Due Diligence Required',
     'Having considered all of the above factors in aggregate, does the overall risk profile of this client indicate that Enhanced Due Diligence (EDD) measures should be applied to this client relationship?',
     'YES_NO', 'ALL', true, NULL, 30, true),

    (v_firm_id, v_version_id,
     'AML-F-Q19', 'F', 19,
     'Compliance Officer / MLRO Review Completed',
     'Has the completed AML Risk Assessment for this client been reviewed and approved by the Compliance Officer or Money Laundering Reporting Officer (MLRO)?',
     'YES_NO', 'ALL', true, NULL, 40, true)
  ON CONFLICT DO NOTHING;

END;
$$;


-- ============================================================
-- SECTION 3 — aml_question_sub_options
-- ============================================================
-- Sub-options for MULTI_SELECT questions.
-- Q6 (AML-B-Q6): 9 sub-options — beneficial ownership structure types
-- Q10 (AML-C-Q10): 2 sub-options — ownership concentration categories
-- Q11 (AML-C-Q11): 2 sub-options — corporate control type categories
-- Total: 13 sub-options (matches architectural seed count).
-- Write path: postgres owner via SQL Editor only.

CREATE TABLE public.aml_question_sub_options (
  id                  UUID     PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id             UUID     NOT NULL REFERENCES public.firms(id) ON DELETE RESTRICT,
  question_config_id  UUID     NOT NULL REFERENCES public.aml_question_config(id) ON DELETE RESTRICT,
  option_code         TEXT     NOT NULL,   -- stable machine-readable code
  option_text         TEXT     NOT NULL,
  sort_order          INT      NOT NULL DEFAULT 0,
  is_active           BOOLEAN  NOT NULL DEFAULT true
);

-- One active option per (firm, question, option_code)
CREATE UNIQUE INDEX uq_aml_sub_option_active
  ON public.aml_question_sub_options (firm_id, question_config_id, option_code)
  WHERE is_active = true;

CREATE INDEX aml_question_sub_options_question_idx
  ON public.aml_question_sub_options (firm_id, question_config_id, sort_order);

ALTER TABLE public.aml_question_sub_options ENABLE ROW LEVEL SECURITY;

CREATE POLICY aml_question_sub_options_aal2
  ON public.aml_question_sub_options
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT (auth.jwt() -> 'aal')::text) = '"aal2"');

CREATE POLICY aml_question_sub_options_select
  ON public.aml_question_sub_options
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
       WHERE p.id = auth.uid() AND p.is_active = true
    )
  );

REVOKE ALL ON public.aml_question_sub_options FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.aml_question_sub_options
  FROM authenticated, service_role;
GRANT SELECT ON public.aml_question_sub_options TO authenticated, service_role;

-- Seed: sub-options for Q6, Q10, Q11
DO $$
DECLARE
  v_firm_id       UUID;
  v_version_id    UUID;
  v_q6_id         UUID;
  v_q10_id        UUID;
  v_q11_id        UUID;
BEGIN
  SELECT id INTO v_firm_id
    FROM public.firms
    WHERE id = 'f1000000-0000-0000-0000-000000000001'::uuid;

  IF v_firm_id IS NULL THEN
    RAISE NOTICE 'aml_question_sub_options seed: TAML firm not found; skipping';
    RETURN;
  END IF;

  SELECT id INTO v_version_id
    FROM public.aml_questionnaire_versions
    WHERE firm_id = v_firm_id AND version_code = 'TAML_AML_ANNEX_D_2023_03';

  IF v_version_id IS NULL THEN
    RAISE NOTICE 'aml_question_sub_options seed: version not found; skipping';
    RETURN;
  END IF;

  SELECT id INTO v_q6_id
    FROM public.aml_question_config
    WHERE firm_id = v_firm_id AND questionnaire_version_id = v_version_id
      AND question_code = 'AML-B-Q6' AND is_active = true;

  SELECT id INTO v_q10_id
    FROM public.aml_question_config
    WHERE firm_id = v_firm_id AND questionnaire_version_id = v_version_id
      AND question_code = 'AML-C-Q10' AND is_active = true;

  SELECT id INTO v_q11_id
    FROM public.aml_question_config
    WHERE firm_id = v_firm_id AND questionnaire_version_id = v_version_id
      AND question_code = 'AML-C-Q11' AND is_active = true;

  IF v_q6_id IS NULL OR v_q10_id IS NULL OR v_q11_id IS NULL THEN
    RAISE NOTICE 'aml_question_sub_options seed: one or more target questions not found; skipping';
    RETURN;
  END IF;

  -- ── Q6 sub-options (9): beneficial ownership structure types ─────────────

  INSERT INTO public.aml_question_sub_options
    (firm_id, question_config_id, option_code, option_text, sort_order, is_active)
  VALUES
    (v_firm_id, v_q6_id,
     'SOLE_INDIVIDUAL',
     'Sole individual ownership — single natural person holds 100% beneficially',
     10, true),

    (v_firm_id, v_q6_id,
     'LISTED_CORPORATE',
     'Listed corporate entity — shares listed on a recognised stock exchange',
     20, true),

    (v_firm_id, v_q6_id,
     'PRIVATE_CORPORATE',
     'Private corporate entity — unlisted company with identified beneficial owners',
     30, true),

    (v_firm_id, v_q6_id,
     'TRUST_STRUCTURE',
     'Trust structure — assets held by trustee(s) for identified beneficiaries',
     40, true),

    (v_firm_id, v_q6_id,
     'PARTNERSHIP',
     'Partnership or limited partnership — two or more partners with identified interests',
     50, true),

    (v_firm_id, v_q6_id,
     'FOUNDATION',
     'Foundation or similar civil law entity — assets managed by a council or board',
     60, true),

    (v_firm_id, v_q6_id,
     'NOMINEE_ARRANGEMENT',
     'Nominee arrangement — shares or interests held by nominee on behalf of undisclosed principal',
     70, true),

    (v_firm_id, v_q6_id,
     'MULTI_LAYERED',
     'Multi-layered holding structure — two or more corporate or trust layers above UBOs',
     80, true),

    (v_firm_id, v_q6_id,
     'OTHER_OR_UNKNOWN',
     'Other or ownership structure cannot be fully determined from available documentation',
     90, true)
  ON CONFLICT DO NOTHING;

  -- ── Q10 sub-options (2): ownership concentration ─────────────────────────

  INSERT INTO public.aml_question_sub_options
    (firm_id, question_config_id, option_code, option_text, sort_order, is_active)
  VALUES
    (v_firm_id, v_q10_id,
     'CONCENTRATED',
     'Concentrated ownership — one or more persons each hold 25% or more of shares or voting rights',
     10, true),

    (v_firm_id, v_q10_id,
     'DISPERSED',
     'Dispersed ownership — no single person holds 25% or more; effective control through other means',
     20, true)
  ON CONFLICT DO NOTHING;

  -- ── Q11 sub-options (2): corporate control type ───────────────────────────

  INSERT INTO public.aml_question_sub_options
    (firm_id, question_config_id, option_code, option_text, sort_order, is_active)
  VALUES
    (v_firm_id, v_q11_id,
     'BOARD_OF_DIRECTORS',
     'Managed by a formally constituted board of directors with documented governance arrangements',
     10, true),

    (v_firm_id, v_q11_id,
     'APPOINTED_MANAGER',
     'Managed by appointed manager(s) or equivalent — control exercised outside a formal board structure',
     20, true)
  ON CONFLICT DO NOTHING;

END;
$$;


-- ============================================================
-- SECTION 4 — aml_risk_categories
-- ============================================================
-- Risk level registry: links risk_level to CDD requirement label.
-- Used by the TypeScript presumptive-risk evaluator and UI rendering.
-- Write path: postgres owner via SQL Editor only.

CREATE TABLE public.aml_risk_categories (
  id                        UUID     PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id                   UUID     NOT NULL REFERENCES public.firms(id) ON DELETE RESTRICT,
  questionnaire_version_id  UUID     NOT NULL REFERENCES public.aml_questionnaire_versions(id) ON DELETE RESTRICT,
  risk_level                TEXT     NOT NULL
    CHECK (risk_level IN ('HIGH', 'MEDIUM', 'LOW')),
  cdd_requirement           TEXT     NOT NULL
    CHECK (cdd_requirement IN ('ENHANCED_CDD', 'STANDARD_CDD', 'SIMPLIFIED_CDD')),
  label                     TEXT     NOT NULL,
  sort_order                INT      NOT NULL DEFAULT 0,
  is_active                 BOOLEAN  NOT NULL DEFAULT true,
  UNIQUE (firm_id, questionnaire_version_id, risk_level)
);

CREATE INDEX aml_risk_categories_firm_version_idx
  ON public.aml_risk_categories (firm_id, questionnaire_version_id, sort_order);

ALTER TABLE public.aml_risk_categories ENABLE ROW LEVEL SECURITY;

CREATE POLICY aml_risk_categories_aal2
  ON public.aml_risk_categories
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT (auth.jwt() -> 'aal')::text) = '"aal2"');

CREATE POLICY aml_risk_categories_select
  ON public.aml_risk_categories
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
       WHERE p.id = auth.uid() AND p.is_active = true
    )
  );

REVOKE ALL ON public.aml_risk_categories FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.aml_risk_categories
  FROM authenticated, service_role;
GRANT SELECT ON public.aml_risk_categories TO authenticated, service_role;

-- Seed: 3 risk categories
DO $$
DECLARE
  v_firm_id     UUID;
  v_version_id  UUID;
BEGIN
  SELECT id INTO v_firm_id
    FROM public.firms
    WHERE id = 'f1000000-0000-0000-0000-000000000001'::uuid;

  IF v_firm_id IS NULL THEN
    RAISE NOTICE 'aml_risk_categories seed: TAML firm not found; skipping';
    RETURN;
  END IF;

  SELECT id INTO v_version_id
    FROM public.aml_questionnaire_versions
    WHERE firm_id = v_firm_id AND version_code = 'TAML_AML_ANNEX_D_2023_03';

  IF v_version_id IS NULL THEN
    RAISE NOTICE 'aml_risk_categories seed: version not found; skipping';
    RETURN;
  END IF;

  INSERT INTO public.aml_risk_categories
    (firm_id, questionnaire_version_id, risk_level, cdd_requirement, label, sort_order, is_active)
  VALUES
    (v_firm_id, v_version_id,
     'HIGH', 'ENHANCED_CDD',
     'High Risk — Enhanced Customer Due Diligence Required',
     10, true),

    (v_firm_id, v_version_id,
     'MEDIUM', 'STANDARD_CDD',
     'Medium Risk — Standard Customer Due Diligence',
     20, true),

    (v_firm_id, v_version_id,
     'LOW', 'SIMPLIFIED_CDD',
     'Low Risk — Simplified Customer Due Diligence Permitted',
     30, true)
  ON CONFLICT (firm_id, questionnaire_version_id, risk_level) DO NOTHING;
END;
$$;


-- ============================================================
-- SECTION 5 — aml_presumptive_risk_rules
-- ============================================================
-- Presumptive risk trigger rules for the TypeScript evaluator.
-- A rule fires when question_config_id's response_value = trigger_response_value.
-- The evaluator reads all active rules for the assessment's questionnaire version
-- and applies them to the recorded responses.
--
-- 9 active rules seeded: Q2, Q3, Q4, Q5, Q7, Q8, Q15, Q17, Q18 → YES → HIGH.
-- Q13 rule rows: 0 (source anomaly — TAML Compliance direction required).
-- Write path: postgres owner via SQL Editor only.

CREATE TABLE public.aml_presumptive_risk_rules (
  id                        UUID     PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id                   UUID     NOT NULL REFERENCES public.firms(id) ON DELETE RESTRICT,
  questionnaire_version_id  UUID     NOT NULL REFERENCES public.aml_questionnaire_versions(id) ON DELETE RESTRICT,
  rule_code                 TEXT     NOT NULL,
  question_config_id        UUID     NOT NULL REFERENCES public.aml_question_config(id) ON DELETE RESTRICT,
  trigger_response_value    TEXT     NOT NULL,   -- 'YES' or 'NO' for YES_NO questions
  risk_outcome              TEXT     NOT NULL
    CHECK (risk_outcome IN ('HIGH', 'MEDIUM', 'LOW')),
  is_active                 BOOLEAN  NOT NULL DEFAULT true,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (firm_id, rule_code)
);

CREATE INDEX aml_presumptive_risk_rules_firm_version_idx
  ON public.aml_presumptive_risk_rules (firm_id, questionnaire_version_id)
  WHERE is_active = true;

ALTER TABLE public.aml_presumptive_risk_rules ENABLE ROW LEVEL SECURITY;

CREATE POLICY aml_presumptive_risk_rules_aal2
  ON public.aml_presumptive_risk_rules
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT (auth.jwt() -> 'aal')::text) = '"aal2"');

CREATE POLICY aml_presumptive_risk_rules_select
  ON public.aml_presumptive_risk_rules
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
       WHERE p.id = auth.uid() AND p.is_active = true
    )
  );

REVOKE ALL ON public.aml_presumptive_risk_rules FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.aml_presumptive_risk_rules
  FROM authenticated, service_role;
GRANT SELECT ON public.aml_presumptive_risk_rules TO authenticated, service_role;

-- Seed: 9 presumptive HIGH rules (no Q13 rule — source anomaly)
DO $$
DECLARE
  v_firm_id     UUID;
  v_version_id  UUID;
  v_q_id        UUID;

  -- question codes that trigger HIGH on YES
  v_high_yes_codes TEXT[] := ARRAY[
    'AML-A-Q2',   -- Q2: PEP Exposure
    'AML-A-Q3',   -- Q3: Complex Ownership Structure
    'AML-A-Q4',   -- Q4: Adverse Media or Regulatory Action
    'AML-A-Q5',   -- Q5: High-Risk Industry Sector
    'AML-B-Q7',   -- Q7: Source of Funds / Source of Wealth Clarity
    'AML-B-Q8',   -- Q8: High-Risk Jurisdiction Connections
    'AML-E-Q15',  -- Q15: Unusual Transaction Patterns
    'AML-F-Q17',  -- Q17: Unverified Introducers or Third Parties
    'AML-F-Q18'   -- Q18: Overall Profile Indicates EDD Required
  ];

  -- corresponding rule codes in the same order
  v_high_yes_rule_codes TEXT[] := ARRAY[
    'TAML-AML-Q2-HIGH-001',
    'TAML-AML-Q3-HIGH-001',
    'TAML-AML-Q4-HIGH-001',
    'TAML-AML-Q5-HIGH-001',
    'TAML-AML-Q7-HIGH-001',
    'TAML-AML-Q8-HIGH-001',
    'TAML-AML-Q15-HIGH-001',
    'TAML-AML-Q17-HIGH-001',
    'TAML-AML-Q18-HIGH-001'
  ];

  v_i INT;

BEGIN
  SELECT id INTO v_firm_id
    FROM public.firms
    WHERE id = 'f1000000-0000-0000-0000-000000000001'::uuid;

  IF v_firm_id IS NULL THEN
    RAISE NOTICE 'aml_presumptive_risk_rules seed: TAML firm not found; skipping';
    RETURN;
  END IF;

  SELECT id INTO v_version_id
    FROM public.aml_questionnaire_versions
    WHERE firm_id = v_firm_id AND version_code = 'TAML_AML_ANNEX_D_2023_03';

  IF v_version_id IS NULL THEN
    RAISE NOTICE 'aml_presumptive_risk_rules seed: version not found; skipping';
    RETURN;
  END IF;

  FOR v_i IN 1 .. array_length(v_high_yes_codes, 1) LOOP
    SELECT id INTO v_q_id
      FROM public.aml_question_config
      WHERE firm_id = v_firm_id
        AND questionnaire_version_id = v_version_id
        AND question_code = v_high_yes_codes[v_i]
        AND is_active = true;

    IF v_q_id IS NULL THEN
      RAISE NOTICE 'aml_presumptive_risk_rules seed: question % not found; skipping rule %',
        v_high_yes_codes[v_i], v_high_yes_rule_codes[v_i];
      CONTINUE;
    END IF;

    INSERT INTO public.aml_presumptive_risk_rules
      (firm_id, questionnaire_version_id, rule_code,
       question_config_id, trigger_response_value, risk_outcome, is_active)
    VALUES
      (v_firm_id, v_version_id, v_high_yes_rule_codes[v_i],
       v_q_id, 'YES', 'HIGH', true)
    ON CONFLICT (firm_id, rule_code) DO NOTHING;
  END LOOP;

  -- Q13: NO rule seeded — source anomaly documented in aml_question_config.notes.
  -- TAML Compliance must confirm the intended trigger direction before any rule is added.
  RAISE NOTICE 'aml_presumptive_risk_rules seed: Q13 intentionally excluded (source anomaly — awaiting TAML Compliance direction)';

END;
$$;


-- ============================================================
-- SECTION 6 — aml_firm_response_rules
-- ============================================================
-- Firm-specific rules that force automatic responses at assessment creation.
-- The forced response is created by fn_create_aml_assessment with
-- response_origin = 'FIRM_RULE' and recorded_by = NULL.
-- Officers cannot override a FIRM_RULE response via fn_save_aml_response.
--
-- 1 rule seeded: TAML-AML-F16-001 → Q16 forced NO.
-- Write path: postgres owner via SQL Editor only.

CREATE TABLE public.aml_firm_response_rules (
  id                        UUID     PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id                   UUID     NOT NULL REFERENCES public.firms(id) ON DELETE RESTRICT,
  questionnaire_version_id  UUID     NOT NULL REFERENCES public.aml_questionnaire_versions(id) ON DELETE RESTRICT,
  rule_code                 TEXT     NOT NULL,
  question_config_id        UUID     NOT NULL REFERENCES public.aml_question_config(id) ON DELETE RESTRICT,
  forced_response_value     TEXT     NOT NULL,
  rule_rationale            TEXT     NOT NULL,
  is_active                 BOOLEAN  NOT NULL DEFAULT true,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (firm_id, rule_code),
  -- One active forced-response rule per question per version (prevents conflicts)
  UNIQUE (firm_id, questionnaire_version_id, question_config_id)
);

CREATE INDEX aml_firm_response_rules_firm_version_idx
  ON public.aml_firm_response_rules (firm_id, questionnaire_version_id)
  WHERE is_active = true;

ALTER TABLE public.aml_firm_response_rules ENABLE ROW LEVEL SECURITY;

CREATE POLICY aml_firm_response_rules_aal2
  ON public.aml_firm_response_rules
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT (auth.jwt() -> 'aal')::text) = '"aal2"');

CREATE POLICY aml_firm_response_rules_select
  ON public.aml_firm_response_rules
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
       WHERE p.id = auth.uid() AND p.is_active = true
    )
  );

REVOKE ALL ON public.aml_firm_response_rules FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.aml_firm_response_rules
  FROM authenticated, service_role;
GRANT SELECT ON public.aml_firm_response_rules TO authenticated, service_role;

-- Seed: TAML-AML-F16-001 — Q16 forced NO
DO $$
DECLARE
  v_firm_id     UUID;
  v_version_id  UUID;
  v_q16_id      UUID;
BEGIN
  SELECT id INTO v_firm_id
    FROM public.firms
    WHERE id = 'f1000000-0000-0000-0000-000000000001'::uuid;

  IF v_firm_id IS NULL THEN
    RAISE NOTICE 'aml_firm_response_rules seed: TAML firm not found; skipping';
    RETURN;
  END IF;

  SELECT id INTO v_version_id
    FROM public.aml_questionnaire_versions
    WHERE firm_id = v_firm_id AND version_code = 'TAML_AML_ANNEX_D_2023_03';

  IF v_version_id IS NULL THEN
    RAISE NOTICE 'aml_firm_response_rules seed: version not found; skipping';
    RETURN;
  END IF;

  SELECT id INTO v_q16_id
    FROM public.aml_question_config
    WHERE firm_id = v_firm_id
      AND questionnaire_version_id = v_version_id
      AND question_code = 'AML-F-Q16'
      AND is_active = true;

  IF v_q16_id IS NULL THEN
    RAISE NOTICE 'aml_firm_response_rules seed: AML-F-Q16 not found; skipping';
    RETURN;
  END IF;

  INSERT INTO public.aml_firm_response_rules
    (firm_id, questionnaire_version_id, rule_code,
     question_config_id, forced_response_value, rule_rationale, is_active)
  VALUES
    (v_firm_id, v_version_id,
     'TAML-AML-F16-001',
     v_q16_id,
     'NO',
     'Ten Asset Management Limited is a licensed corporation under the SFO that does not hold client money '
     || 'or client assets. Fund assets are held by custodians, brokers, banks, or fund administrators, '
     || 'not by TAML. This question is therefore answered NO as a matter of firm-level fact. '
     || 'The answer cannot be overridden by individual officers.',
     true)
  ON CONFLICT DO NOTHING;
END;
$$;


-- ============================================================
-- SECTION 7 — aml_assessments
-- ============================================================
-- Parent record: one active AML assessment per case.
-- Anchors all responses for a case at a point in time.
-- Supersede pattern (superseded_at IS NULL = active) matches Migration 014.
-- assessment_key provides cross-version identity (stable across superseded versions).
-- client_type_snapshot is TEXT (not the DB enum) — three valid values:
--   'INDIVIDUAL', 'CORPORATE_PARTNERSHIP', 'TRUST'

CREATE TABLE public.aml_assessments (
  id                        UUID     PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id                   UUID     NOT NULL REFERENCES public.firms(id) ON DELETE RESTRICT,
  case_id                   UUID     NOT NULL REFERENCES public.cases(id) ON DELETE RESTRICT,
  -- Snapshot of client type at assessment creation — drives section applicability.
  -- Valid values: 'INDIVIDUAL', 'CORPORATE_PARTNERSHIP', 'TRUST'
  client_type_snapshot      TEXT     NOT NULL
    CHECK (client_type_snapshot IN ('INDIVIDUAL', 'CORPORATE_PARTNERSHIP', 'TRUST')),
  questionnaire_version_id  UUID     NOT NULL REFERENCES public.aml_questionnaire_versions(id) ON DELETE RESTRICT,
  -- Stable cross-version identity: shared across superseded versions of the same case assessment
  assessment_key            UUID     NOT NULL DEFAULT gen_random_uuid(),
  effective_date            DATE     NOT NULL,
  review_date               DATE,
  created_by                UUID     NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  superseded_at             TIMESTAMPTZ,
  superseded_by             UUID     REFERENCES public.aml_assessments(id)
);

-- One active assessment per (firm, case) — only one active AML assessment per case at a time
CREATE UNIQUE INDEX uq_aml_assessment_active
  ON public.aml_assessments (firm_id, case_id)
  WHERE superseded_at IS NULL;

-- Cross-version grouping by assessment_key
CREATE INDEX aml_assessment_key_idx
  ON public.aml_assessments (firm_id, assessment_key);

CREATE INDEX aml_assessments_case_idx
  ON public.aml_assessments (firm_id, case_id, created_at DESC);

ALTER TABLE public.aml_assessments ENABLE ROW LEVEL SECURITY;

CREATE POLICY aml_assessments_aal2
  ON public.aml_assessments
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT (auth.jwt() -> 'aal')::text) = '"aal2"');

CREATE POLICY aml_assessments_select
  ON public.aml_assessments
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
       WHERE p.id = auth.uid() AND p.is_active = true
    )
  );

REVOKE ALL ON public.aml_assessments FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.aml_assessments
  FROM authenticated, service_role;
GRANT SELECT ON public.aml_assessments TO authenticated, service_role;


-- ============================================================
-- SECTION 8 — aml_responses
-- ============================================================
-- One response per (active assessment × question).
-- Append-only with supersede: one active row per (assessment, question).
-- NOT_APPLICABLE responses are NOT stored — applicability is derived from
-- client_type_snapshot vs. question client_applicability at query time.
-- response_origin discriminates officer-recorded vs. firm-rule auto-created responses.
-- recorded_by is NULL for FIRM_RULE responses (no human actor).
-- response_value: 'YES'/'NO' for YES_NO; JSON array of option_codes for MULTI_SELECT.
-- Privacy: response_value is NEVER logged to audit_events.

CREATE TABLE public.aml_responses (
  id                        UUID     PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id                   UUID     NOT NULL REFERENCES public.firms(id) ON DELETE RESTRICT,
  aml_assessment_id         UUID     NOT NULL REFERENCES public.aml_assessments(id) ON DELETE RESTRICT,
  question_config_id        UUID     NOT NULL REFERENCES public.aml_question_config(id) ON DELETE RESTRICT,
  question_code_snapshot    TEXT     NOT NULL,   -- copied at record time for audit/readability
  section_snapshot          TEXT     NOT NULL,   -- copied for grouping without re-join
  response_value            TEXT,               -- 'YES'/'NO' for YES_NO; JSON array for MULTI_SELECT; NULL if not provided
  response_origin           TEXT     NOT NULL DEFAULT 'OFFICER'
    CHECK (response_origin IN ('OFFICER', 'FIRM_RULE')),
  recorded_by               UUID     REFERENCES public.profiles(id) ON DELETE RESTRICT,
                                                 -- NULL for FIRM_RULE responses
  recorded_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  superseded_at             TIMESTAMPTZ          -- NULL = active
);

-- One active response per (assessment × question)
CREATE UNIQUE INDEX uq_aml_response_active
  ON public.aml_responses (firm_id, aml_assessment_id, question_config_id)
  WHERE superseded_at IS NULL;

CREATE INDEX aml_responses_assessment_idx
  ON public.aml_responses (firm_id, aml_assessment_id, superseded_at);

ALTER TABLE public.aml_responses ENABLE ROW LEVEL SECURITY;

CREATE POLICY aml_responses_aal2
  ON public.aml_responses
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT (auth.jwt() -> 'aal')::text) = '"aal2"');

CREATE POLICY aml_responses_select
  ON public.aml_responses
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
       WHERE p.id = auth.uid() AND p.is_active = true
    )
  );

REVOKE ALL ON public.aml_responses FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.aml_responses
  FROM authenticated, service_role;
GRANT SELECT ON public.aml_responses TO authenticated, service_role;


-- ============================================================
-- SECTION 9 — fn_create_aml_assessment
-- ============================================================
-- Creates a new AML assessment for a case.
-- Only one active AML assessment per case is permitted.
-- After creating the assessment, auto-creates responses for all active
-- firm_response_rules (e.g., Q16 forced NO) with response_origin = 'FIRM_RULE'.
--
-- Validates:
--   • ADMIN or COMPLIANCE_OFFICER role
--   • AAL2 MFA
--   • case belongs to caller's firm
--   • no active AML assessment already exists for this case
--   • client_type_snapshot is one of: INDIVIDUAL, CORPORATE_PARTNERSHIP, TRUST
--   • active questionnaire version exists for this firm
--
-- Returns: UUID of new aml_assessment row.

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
  v_profile       RECORD;
  v_version       RECORD;
  v_new_id        UUID;
  v_firm_rule     RECORD;
  v_firm_rule_ref REFCURSOR;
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

  -- ── 6. Case belongs to this firm ──────────────────────────────────────────
  IF NOT EXISTS (
    SELECT 1 FROM public.cases
     WHERE id = p_case_id AND firm_id = v_profile.firm_id
  ) THEN
    RAISE EXCEPTION 'fn_create_aml_assessment: case not found or does not belong to firm';
  END IF;

  -- ── 7. No active assessment already exists for this case ──────────────────
  IF EXISTS (
    SELECT 1 FROM public.aml_assessments
     WHERE firm_id = v_profile.firm_id
       AND case_id  = p_case_id
       AND superseded_at IS NULL
  ) THEN
    RAISE EXCEPTION 'fn_create_aml_assessment: an active AML assessment already exists for this case; supersede the existing assessment before creating a new one';
  END IF;

  -- ── 8. Active questionnaire version for this firm ─────────────────────────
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

  -- ── 9. Insert new assessment ───────────────────────────────────────────────
  INSERT INTO public.aml_assessments (
    firm_id, case_id,
    client_type_snapshot,
    questionnaire_version_id,
    assessment_key,
    effective_date, review_date,
    created_by
  ) VALUES (
    v_profile.firm_id, p_case_id,
    p_client_type_snapshot,
    v_version.id,
    gen_random_uuid(),
    p_effective_date, p_review_date,
    auth.uid()
  )
  RETURNING id INTO v_new_id;

  -- ── 10. Auto-create firm-rule responses ───────────────────────────────────
  -- For each active firm response rule matching the assessment's questionnaire version,
  -- insert a response row with response_origin = 'FIRM_RULE' and recorded_by = NULL.
  FOR v_firm_rule IN
    SELECT frr.id            AS rule_id,
           frr.rule_code,
           frr.question_config_id,
           qc.question_code,
           qc.section,
           frr.forced_response_value
      FROM public.aml_firm_response_rules frr
      JOIN public.aml_question_config qc
        ON qc.id = frr.question_config_id
     WHERE frr.firm_id                  = v_profile.firm_id
       AND frr.questionnaire_version_id = v_version.id
       AND frr.is_active                = true
       AND qc.is_active                 = true
  LOOP
    INSERT INTO public.aml_responses (
      firm_id, aml_assessment_id,
      question_config_id,
      question_code_snapshot, section_snapshot,
      response_value,
      response_origin, recorded_by
    ) VALUES (
      v_profile.firm_id, v_new_id,
      v_firm_rule.question_config_id,
      v_firm_rule.question_code, v_firm_rule.section,
      v_firm_rule.forced_response_value,
      'FIRM_RULE', NULL
    )
    ON CONFLICT DO NOTHING;  -- idempotent: skip if a response already exists (re-run safety)
  END LOOP;

  -- ── 11. Audit event ───────────────────────────────────────────────────────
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
      -- response_value NOT included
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
-- SECTION 10 — fn_save_aml_response
-- ============================================================
-- Saves or supersedes a response for one question in an active AML assessment.
-- Officers cannot save responses for FIRM_RULE questions — those are auto-created.
-- Validates question applicability against client_type_snapshot.
-- Supersedes the previous active response for this (assessment × question),
-- then inserts a new response row.
-- Privacy: response_value is NEVER logged to audit_events.
--
-- Validates:
--   • ADMIN or COMPLIANCE_OFFICER role
--   • AAL2 MFA
--   • assessment exists, is active, belongs to caller's firm
--   • question is active, belongs to same firm and questionnaire version
--   • question is applicable to the assessment's client_type_snapshot
--   • question is NOT governed by a firm response rule (FIRM_RULE questions are locked)
--   • response_value is valid for the question's response_type:
--       YES_NO        → 'YES' or 'NO' (required)
--       MULTI_SELECT  → non-empty JSON array of strings (required)
--       TEXT          → non-empty string (required)
--
-- Returns: UUID of new aml_response row.

CREATE OR REPLACE FUNCTION public.fn_save_aml_response(
  p_assessment_id      UUID,
  p_question_config_id UUID,
  p_response_value     TEXT DEFAULT NULL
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
  v_parsed_json  JSONB;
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
  -- Officers cannot override a question that is governed by a firm response rule.
  IF EXISTS (
    SELECT 1
      FROM public.aml_firm_response_rules
     WHERE firm_id                  = v_profile.firm_id
       AND questionnaire_version_id = v_assessment.questionnaire_version_id
       AND question_config_id       = p_question_config_id
       AND is_active                = true
  ) THEN
    RAISE EXCEPTION 'fn_save_aml_response: question ''%'' is governed by a firm response rule and cannot be overridden by an officer',
      v_question.question_code;
  END IF;

  -- ── 9. Validate response_value per response_type ──────────────────────────
  CASE v_question.response_type
    WHEN 'YES_NO' THEN
      IF p_response_value NOT IN ('YES', 'NO') THEN
        RAISE EXCEPTION 'fn_save_aml_response: YES_NO question ''%'' requires response_value of ''YES'' or ''NO''; got ''%''',
          v_question.question_code, p_response_value;
      END IF;

    WHEN 'MULTI_SELECT' THEN
      -- Must be a non-empty valid JSON array
      IF p_response_value IS NULL OR length(trim(p_response_value)) = 0 THEN
        RAISE EXCEPTION 'fn_save_aml_response: MULTI_SELECT question ''%'' requires a non-empty JSON array as response_value',
          v_question.question_code;
      END IF;
      BEGIN
        v_parsed_json := p_response_value::jsonb;
      EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION 'fn_save_aml_response: MULTI_SELECT question ''%'' response_value is not valid JSON: %',
          v_question.question_code, p_response_value;
      END;
      IF jsonb_typeof(v_parsed_json) <> 'array' THEN
        RAISE EXCEPTION 'fn_save_aml_response: MULTI_SELECT question ''%'' response_value must be a JSON array; got JSON type ''%''',
          v_question.question_code, jsonb_typeof(v_parsed_json);
      END IF;
      IF jsonb_array_length(v_parsed_json) = 0 THEN
        RAISE EXCEPTION 'fn_save_aml_response: MULTI_SELECT question ''%'' response_value array must contain at least one option',
          v_question.question_code;
      END IF;

    WHEN 'TEXT' THEN
      IF p_response_value IS NULL OR length(trim(p_response_value)) = 0 THEN
        RAISE EXCEPTION 'fn_save_aml_response: TEXT question ''%'' requires a non-empty response_value',
          v_question.question_code;
      END IF;
  END CASE;

  -- ── 10. Supersede previous active response (if any) ───────────────────────
  UPDATE public.aml_responses
     SET superseded_at = now()
   WHERE firm_id              = v_profile.firm_id
     AND aml_assessment_id   = p_assessment_id
     AND question_config_id  = p_question_config_id
     AND superseded_at        IS NULL;

  -- ── 11. Insert new response ───────────────────────────────────────────────
  INSERT INTO public.aml_responses (
    firm_id, aml_assessment_id,
    question_config_id,
    question_code_snapshot, section_snapshot,
    response_value,
    response_origin, recorded_by
  ) VALUES (
    v_profile.firm_id, p_assessment_id,
    p_question_config_id,
    v_question.question_code, v_question.section,
    p_response_value,
    'OFFICER', auth.uid()
  )
  RETURNING id INTO v_new_id;

  -- ── 12. Audit event (response_value NOT logged) ───────────────────────────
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

REVOKE EXECUTE ON FUNCTION public.fn_save_aml_response(UUID, UUID, TEXT)
  FROM PUBLIC, anon, service_role;
GRANT  EXECUTE ON FUNCTION public.fn_save_aml_response(UUID, UUID, TEXT)
  TO authenticated;


-- ============================================================
-- END OF MIGRATION 018
-- ============================================================
-- Summary:
--   Tables created (8):
--     aml_questionnaire_versions
--     aml_question_config
--     aml_question_sub_options
--     aml_risk_categories
--     aml_presumptive_risk_rules
--     aml_firm_response_rules
--     aml_assessments
--     aml_responses
--
--   RPCs created (2):
--     fn_create_aml_assessment(UUID, TEXT, DATE, DATE) → UUID
--     fn_save_aml_response(UUID, UUID, TEXT) → UUID
--
--   Seed counts:
--     Questionnaire versions   : 1  (TAML_AML_ANNEX_D_2023_03)
--     Questions                : 19
--     Sub-options              : 13 (Q6: 9, Q10: 2, Q11: 2)
--     Risk categories          : 3
--     Presumptive HIGH rules   : 9  (Q2, Q3, Q4, Q5, Q7, Q8, Q15, Q17, Q18)
--     Q13 rule rows            : 0  (anomaly — awaiting TAML Compliance direction)
--     Firm response rules      : 1  (TAML-AML-F16-001 → Q16 forced NO)
--
--   Security:
--     All tables: AAL2 RESTRICTIVE + firm-membership SELECT
--     All tables: REVOKE INSERT/UPDATE/DELETE/TRUNCATE from authenticated + service_role
--     RPCs: REVOKE EXECUTE from PUBLIC, anon, service_role; GRANT EXECUTE to authenticated
--     Internal role gate: ADMIN or COMPLIANCE_OFFICER only
--
--   Audit events emitted:
--     AML_ASSESSMENT_CREATED  (fn_create_aml_assessment)
--     AML_RESPONSE_SAVED      (fn_save_aml_response; response_value NOT logged)
--
--   TAML Compliance actions required before production:
--     1. Confirm Q13 HIGH trigger direction (YES-in-HIGH anomaly)
--     2. Confirm Section C applicability for TRUST clients
--     3. Confirm Section D applicability for TRUST clients
--     4. Validate all 19 question texts against current Annex D policy document
--     5. Confirm March 2023 questionnaire is the current operative version
--     6. Confirm the mapping of 'Corporate / Institutional' to CORPORATE_PARTNERSHIP vs TRUST
--
-- DO NOT APPLY without manual review.
-- ============================================================
