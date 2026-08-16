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
-- 4. aml_risk_category_config     (config — seeded: HIGH/MEDIUM/LOW with CDD labels)
-- 5. aml_presumptive_high_rules   (config — seeded: 9 HIGH rules; 0 rows for Q13)
-- 6. aml_firm_rules               (config — seeded: 1 row, TAML-AML-F16-001)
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
--   Section A (Q1–Q3)   → ALL
--   Section B (Q4–Q8)   → ALL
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
--   'Individual'                → 'INDIVIDUAL'
--   'Corporate / Institutional' → 'CORPORATE_PARTNERSHIP' or 'TRUST' (caller specifies explicitly)
--
-- Q13 ANOMALY
-- ───────────
-- Q13 (Section D, INDIVIDUAL_ONLY) has a source anomaly: YES appears in the HIGH
-- column of the source matrix but is semantically inverted for the question context.
-- By design, no aml_presumptive_high_rules row is seeded for Q13 (fail-closed).
-- TAML Compliance must confirm the correct direction before any rule is added.
-- The anomaly is documented in aml_question_config.notes for Q13.
--
-- F16 FIRM RULE
-- ─────────────
-- Q16 (Section F): "Does the service provided to the client by the Company involve
-- holding cash or assets on behalf of the client?" → forced answer: {"yes_no": false}.
-- Rule code: TAML-AML-F16-001. Auto-created by fn_create_aml_assessment with
-- response_origin = 'FIRM_RULE', recorded_by = NULL, firm_rule_id = rule UUID.
-- Cannot be overridden by officers (fn_save_aml_response raises FIRM_RULE_VIOLATION).
--
-- SEED COUNTS (for verification)
-- ───────────────────────────────
--   Questionnaire versions   : 1  (TAML_AML_ANNEX_D_2023_03)
--   Questions                : 19
--   Sub-options              : 13 (Q6: 9, Q10: 2, Q11: 2)
--   Risk categories          : 3  (HIGH, MEDIUM, LOW)
--   Presumptive HIGH rules   : 9  (Q2, Q3, Q4, Q5, Q7, Q8, Q15, Q17, Q18 → YES)
--   Q13 rule rows            : 0  (anomaly — awaiting TAML Compliance direction)
--   Firm rules               : 1  (TAML-AML-F16-001 → Q16 forced {"yes_no": false})
--
-- LEGAL NOTICE
-- ────────────
-- Questionnaire structure and risk trigger mappings reflect the architecture-level
-- reading of TAML AML/CFT Policy and Procedures, Annex D (March 2023).
-- They are NOT a legal opinion. TAML Compliance must validate all content,
-- including presumptive-HIGH triggers, firm rules, and client_type applicability
-- boundaries, before production use.
--
-- TAML COMPLIANCE ACTIONS REQUIRED BEFORE PRODUCTION
-- ────────────────────────────────────────────────────
-- 1. Confirm Q13 HIGH trigger direction (YES-in-HIGH anomaly — no rule seeded until confirmed)
-- 2. Confirm Section C (CORPORATE_ONLY) applicability to Partnership and Trust clients
-- 3. Confirm Section D (INDIVIDUAL_ONLY) applicability to Trust clients
-- 4. Confirm March 2023 Annex D is still the current operative questionnaire version
--    (SOURCE_REVISION_TO_BE_CONFIRMED_BEFORE_PRODUCTION)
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
     'TAML AML/CFT Policy and Procedures, Annex D, AML Risk Assessment Questionnaire, March 2023'
     || ' — SOURCE_REVISION_TO_BE_CONFIRMED_BEFORE_PRODUCTION',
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
-- Section A = Q1–Q3 (Country Risk)
-- Section B = Q4–Q8 (Customer Risk — General)
-- Section C = Q9–Q11 (Customer Risk — Corporate Only)
-- Section D = Q12–Q13 (Customer Risk — Individual Only)
-- Section E = Q14–Q15 (Delivery/Distribution Channel Risk)
-- Section F = Q16–Q19 (Product/Service/Transactions Risk)
-- client_applicability gates which client types must answer each question.
-- Derived NOT_APPLICABLE (no stored rows) for out-of-scope client types.
-- notes column used to document anomalies (e.g., Q13 HIGH trigger direction).
-- response_type values: YES_NO, YES_NO_WITH_DETAILS,
--   YES_NO_WITH_MULTI_SELECT, YES_NO_WITH_MULTI_SELECT_AND_OTHER.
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
    CHECK (response_type IN (
      'YES_NO',
      'YES_NO_WITH_DETAILS',
      'YES_NO_WITH_MULTI_SELECT',
      'YES_NO_WITH_MULTI_SELECT_AND_OTHER'
    )),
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
-- Question texts are source-locked from TAML AML/CFT Policy and Procedures, Annex D,
-- March 2023 (SOURCE_REVISION_TO_BE_CONFIRMED_BEFORE_PRODUCTION).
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

  -- ── Section A — Country Risk (Q1–Q3, ALL) ────────────────────────────────

  INSERT INTO public.aml_question_config
    (firm_id, questionnaire_version_id, question_code, section, question_number,
     label, question_text, response_type, client_applicability, is_required, sort_order, is_active)
  VALUES
    (v_firm_id, v_version_id,
     'AML-A-Q1', 'A', 1,
     'FATF Member Country',
     'Is the client residing/located in a Financial Action Task Force ("FATF") member country?',
     'YES_NO', 'ALL', true, 10, true),

    (v_firm_id, v_version_id,
     'AML-A-Q2', 'A', 2,
     'FATF High-Risk / Monitored Jurisdiction',
     'Is the client residing/located in a country that is classified by the FATF as a high-risk and other monitored jurisdiction?',
     'YES_NO', 'ALL', true, 20, true),

    (v_firm_id, v_version_id,
     'AML-A-Q3', 'A', 3,
     'Corruption Perception Index Below 40',
     'Is the client residing/located in a country that scores below 40 in the Corruptions Perception Index issued by Transparency International?',
     'YES_NO', 'ALL', true, 30, true)
  ON CONFLICT DO NOTHING;

  -- ── Section B — Customer Risk (General) (Q4–Q8, ALL) ─────────────────────
  -- Q4 is YES_NO_WITH_DETAILS: source states "If YES, please provide details:"
  -- Q6 is YES_NO_WITH_MULTI_SELECT_AND_OTHER: source says "(please tick where applicable)"

  INSERT INTO public.aml_question_config
    (firm_id, questionnaire_version_id, question_code, section, question_number,
     label, question_text, response_type, client_applicability, is_required, notes, sort_order, is_active)
  VALUES
    (v_firm_id, v_version_id,
     'AML-B-Q4', 'B', 4,
     'PEP Status',
     'Is the client a Politically Exposed Person (PEP) or connected to PEP?',
     'YES_NO_WITH_DETAILS', 'ALL', true,
     'Source instruction: If YES, please provide details.',
     10, true),

    (v_firm_id, v_version_id,
     'AML-B-Q5', 'B', 5,
     'Rejected by Other Financial Institutions',
     'Has the client been rejected by other financial institutions for account opening?',
     'YES_NO', 'ALL', true, NULL, 20, true),

    (v_firm_id, v_version_id,
     'AML-B-Q6', 'B', 6,
     'Cash-Intensive Business or Employment',
     'Does the business/employment of the client involve handling large amount of cash or is cash intensive (please tick where applicable)',
     'YES_NO_WITH_MULTI_SELECT_AND_OTHER', 'ALL', true, NULL, 30, true),

    (v_firm_id, v_version_id,
     'AML-B-Q7', 'B', 7,
     'Criminal / Civil Enforcement History',
     'Has the client ever been the subject of any criminal or civil enforcement action/ proceedings/ investigations or any violations in relation to AML/CFT laws or regulations?',
     'YES_NO', 'ALL', true, NULL, 40, true),

    (v_firm_id, v_version_id,
     'AML-B-Q8', 'B', 8,
     'Sanctions List',
     'Has the client been on any sanctions lists?',
     'YES_NO', 'ALL', true, NULL, 50, true)
  ON CONFLICT DO NOTHING;

  -- ── Section C — Customer Risk (Corporate Only) (Q9–Q11, CORPORATE_ONLY) ──
  -- Applicable to client_type_snapshot = 'CORPORATE_PARTNERSHIP' only.
  -- TRUST clients: Section C is derived NOT_APPLICABLE — no rows stored.
  -- TAML must confirm whether Section C applies to TRUST clients.
  -- Q10 and Q11 are YES_NO_WITH_MULTI_SELECT: source says "(please tick where applicable)"

  INSERT INTO public.aml_question_config
    (firm_id, questionnaire_version_id, question_code, section, question_number,
     label, question_text, response_type, client_applicability, is_required, sort_order, is_active)
  VALUES
    (v_firm_id, v_version_id,
     'AML-C-Q9', 'C', 9,
     'Shell Company or Complex Shareholding',
     'Is the client set up as a shell company or has complex shareholding structure (e.g. involving at least 3 layers of shareholding, different jurisdictions) without any obvious commercial purpose?',
     'YES_NO', 'CORPORATE_ONLY', true, 10, true),

    (v_firm_id, v_version_id,
     'AML-C-Q10', 'C', 10,
     'Beneficial Owner Description',
     'Does the client or its beneficial owner satisfy one or more of the following descriptions (please tick where applicable):',
     'YES_NO_WITH_MULTI_SELECT', 'CORPORATE_ONLY', true, 20, true),

    (v_firm_id, v_version_id,
     'AML-C-Q11', 'C', 11,
     'Client Description',
     'Does the client satisfy one or more of the following descriptions (please tick where applicable):',
     'YES_NO_WITH_MULTI_SELECT', 'CORPORATE_ONLY', true, 30, true)
  ON CONFLICT DO NOTHING;

  -- ── Section D — Customer Risk (Individual Only) (Q12–Q13, INDIVIDUAL_ONLY) ─
  -- Applicable to client_type_snapshot = 'INDIVIDUAL' only.
  -- TRUST clients: Section D is derived NOT_APPLICABLE — no rows stored.
  -- TAML must confirm whether Section D applies to TRUST clients.

  INSERT INTO public.aml_question_config
    (firm_id, questionnaire_version_id, question_code, section, question_number,
     label, question_text, response_type, client_applicability, is_required, sort_order, is_active)
  VALUES
    (v_firm_id, v_version_id,
     'AML-D-Q12', 'D', 12,
     'Regular Legitimate Income',
     'Does the client have an employment with regular legitimate source of income?',
     'YES_NO', 'INDIVIDUAL_ONLY', true, 10, true),

    (v_firm_id, v_version_id,
     'AML-D-Q13', 'D', 13,
     'Net Worth Corresponds with Background',
     'Do the amount of net worth/ net assets/ source of fund alleged by the client correspond with the client''s background/ occupation/ age?',
     'YES_NO', 'INDIVIDUAL_ONLY', true, 20, true)
  ON CONFLICT DO NOTHING;

  -- Update Q13 with anomaly notes (update separately to avoid overwriting existing row on re-run)
  UPDATE public.aml_question_config
     SET notes = 'Q13 ANOMALY (2023-03): In the source document (TAML AML/CFT Policy Annex D March 2023), '
               || 'a YES response appears in the HIGH-risk trigger column for this question. However, the '
               || 'question is framed in the affirmative (correspondence = YES = low concern), making YES in '
               || 'the HIGH column semantically inconsistent. By design, no aml_presumptive_high_rules row is '
               || 'seeded for Q13 (fail-closed). TAML Compliance must confirm the intended trigger direction '
               || 'before any rule is added. Until confirmed, Q13 responses are collected but do not contribute '
               || 'to the presumptive risk evaluation.'
   WHERE firm_id = v_firm_id
     AND questionnaire_version_id = v_version_id
     AND question_code = 'AML-D-Q13';

  -- ── Section E — Delivery / Distribution Channel Risk (Q14–Q15, ALL) ──────
  -- Q15 is YES_NO_WITH_DETAILS: source states "If YES, please specify relationship
  -- between client and the third party:"

  INSERT INTO public.aml_question_config
    (firm_id, questionnaire_version_id, question_code, section, question_number,
     label, question_text, response_type, client_applicability, is_required, notes, sort_order, is_active)
  VALUES
    (v_firm_id, v_version_id,
     'AML-E-Q14', 'E', 14,
     'Non-Face-to-Face Account Opening',
     'Is the account opening process conducted in a non-face-to-face approach? (online/ offline)',
     'YES_NO', 'ALL', true, NULL, 10, true),

    (v_firm_id, v_version_id,
     'AML-E-Q15', 'E', 15,
     'Third Party Instruction / Authorisation',
     'Does the client apply for "Third Party Instruction/ Authorization" for the account?',
     'YES_NO_WITH_DETAILS', 'ALL', true,
     'Source instruction: If YES, please specify relationship between client and the third party.',
     20, true)
  ON CONFLICT DO NOTHING;

  -- ── Section F — Product / Service / Transactions Risk (Q16–Q19, ALL) ─────
  -- Q16 is governed by firm rule TAML-AML-F16-001 (forced {"yes_no": false}).
  -- fn_create_aml_assessment auto-creates the Q16 response; officers cannot override it.

  INSERT INTO public.aml_question_config
    (firm_id, questionnaire_version_id, question_code, section, question_number,
     label, question_text, response_type, client_applicability, is_required, notes, sort_order, is_active)
  VALUES
    (v_firm_id, v_version_id,
     'AML-F-Q16', 'F', 16,
     'Company Holds Cash or Assets for Client',
     'Does the service provided to the client by the Company involve holding cash or assets on behalf of the client?',
     'YES_NO', 'ALL', true,
     'FIRM RULE TAML-AML-F16-001: TAML is a licensed corporation under the SFO that does not hold client '
     || 'money or client assets. Fund assets are held by custodians, brokers, banks, or fund administrators. '
     || 'This question is answered automatically as {"yes_no": false} at assessment creation. '
     || 'Officers cannot override this response (fn_save_aml_response raises FIRM_RULE_VIOLATION).',
     10, true),

    (v_firm_id, v_version_id,
     'AML-F-Q17', 'F', 17,
     'Third-Party Payments Permitted',
     'Does the Company allow the client to make/ receive payment in the name of third parties?',
     'YES_NO', 'ALL', true, NULL, 20, true),

    (v_firm_id, v_version_id,
     'AML-F-Q18', 'F', 18,
     'Service Provides Anonymity',
     'Does the service provided to the client provide anonymity?',
     'YES_NO', 'ALL', true, NULL, 30, true),

    (v_firm_id, v_version_id,
     'AML-F-Q19', 'F', 19,
     'Pooling of Funds or Assets',
     'Does the service provided to the client involve pooling of funds/ assets of underlying customers?',
     'YES_NO', 'ALL', true, NULL, 40, true)
  ON CONFLICT DO NOTHING;

END;
$$;


-- ============================================================
-- SECTION 3 — aml_question_sub_options
-- ============================================================
-- Sub-options for multi-select questions.
-- Q6  (AML-B-Q6):  9 sub-options — cash-intensive business types (source-confirmed labels)
-- Q10 (AML-C-Q10): 2 sub-options — beneficial owner descriptions (source-confirmed labels)
-- Q11 (AML-C-Q11): 2 sub-options — client descriptions (source-confirmed labels)
-- Total: 13 sub-options (matches architectural seed count).
-- option_code values are SYSTEM-DESIGNED for machine use.
-- option_text labels are SOURCE-CONFIRMED from Annex D.
-- Write path: postgres owner via SQL Editor only.

CREATE TABLE public.aml_question_sub_options (
  id                  UUID     PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id             UUID     NOT NULL REFERENCES public.firms(id) ON DELETE RESTRICT,
  question_config_id  UUID     NOT NULL REFERENCES public.aml_question_config(id) ON DELETE RESTRICT,
  option_code         TEXT     NOT NULL,   -- stable machine-readable code
  option_text         TEXT     NOT NULL,   -- source-confirmed display label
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

-- Seed: sub-options for Q6 (9), Q10 (2), Q11 (2) — total 13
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

  -- ── Q6 sub-options (9): cash-intensive business types (source-confirmed) ──

  INSERT INTO public.aml_question_sub_options
    (firm_id, question_config_id, option_code, option_text, sort_order, is_active)
  VALUES
    (v_firm_id, v_q6_id,
     'REMITTANCE_AGENT',
     'Remittance agent/ money transfer/ money exchange',
     10, true),

    (v_firm_id, v_q6_id,
     'CASINO_GAMBLING',
     'Casino or gambling operations',
     20, true),

    (v_firm_id, v_q6_id,
     'JEWELLERY',
     'Jewellery',
     30, true),

    (v_firm_id, v_q6_id,
     'CRYPTOCURRENCY',
     'Cryptocurrency',
     40, true),

    (v_firm_id, v_q6_id,
     'ARMS_MILITARY',
     'Production or distribution of arms/ military products',
     50, true),

    (v_firm_id, v_q6_id,
     'NIGHTCLUB_SAUNA_MASSAGE',
     'Night club/ sauna/ massage parlor',
     60, true),

    (v_firm_id, v_q6_id,
     'PAWN_SHOP',
     'Pawn shop',
     70, true),

    (v_firm_id, v_q6_id,
     'CHARITY_RELIGIOUS',
     'Charity/ religious organization',
     80, true),

    (v_firm_id, v_q6_id,
     'OTHERS',
     'Others',
     90, true)
  ON CONFLICT DO NOTHING;

  -- ── Q10 sub-options (2): beneficial owner descriptions (source-confirmed) ─

  INSERT INTO public.aml_question_sub_options
    (firm_id, question_config_id, option_code, option_text, sort_order, is_active)
  VALUES
    (v_firm_id, v_q10_id,
     'LISTED_COMPANY',
     'Listed Company on any stock exchange',
     10, true),

    (v_firm_id, v_q10_id,
     'GOVERNMENT_PUBLIC_BODY_HK',
     'Government or any public body in Hong Kong',
     20, true)
  ON CONFLICT DO NOTHING;

  -- ── Q11 sub-options (2): client descriptions (source-confirmed) ───────────

  INSERT INTO public.aml_question_sub_options
    (firm_id, question_config_id, option_code, option_text, sort_order, is_active)
  VALUES
    (v_firm_id, v_q11_id,
     'FINANCIAL_INSTITUTION',
     'Financial Institution (FI)',
     10, true),

    (v_firm_id, v_q11_id,
     'INCORPORATED_EQUIVALENT_JURISDICTION',
     'Incorporated/ established in Hong Kong or an equivalent jurisdiction that:'
     || E'\n' || '- Has measures in place to ensure compliance with requirements similar'
     || E'\n' || '  to those imposed under Sch. 2 to AMLO; and'
     || E'\n' || '- Is supervised for compliance with those requirements',
     20, true)
  ON CONFLICT DO NOTHING;

END;
$$;


-- ============================================================
-- SECTION 4 — aml_risk_category_config
-- ============================================================
-- Risk level registry: links risk_level to CDD requirement label.
-- Used by the TypeScript presumptive-risk evaluator and UI rendering.
-- No numerical scores, no point thresholds, no AML-CDD-001 identifiers.
-- Write path: postgres owner via SQL Editor only.

CREATE TABLE public.aml_risk_category_config (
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

CREATE INDEX aml_risk_category_config_firm_version_idx
  ON public.aml_risk_category_config (firm_id, questionnaire_version_id, sort_order);

ALTER TABLE public.aml_risk_category_config ENABLE ROW LEVEL SECURITY;

CREATE POLICY aml_risk_category_config_aal2
  ON public.aml_risk_category_config
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT (auth.jwt() -> 'aal')::text) = '"aal2"');

CREATE POLICY aml_risk_category_config_select
  ON public.aml_risk_category_config
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
       WHERE p.id = auth.uid() AND p.is_active = true
    )
  );

REVOKE ALL ON public.aml_risk_category_config FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.aml_risk_category_config
  FROM authenticated, service_role;
GRANT SELECT ON public.aml_risk_category_config TO authenticated, service_role;

-- Seed: 3 risk categories (no scores, no thresholds, no AML-CDD-001)
DO $$
DECLARE
  v_firm_id     UUID;
  v_version_id  UUID;
BEGIN
  SELECT id INTO v_firm_id
    FROM public.firms
    WHERE id = 'f1000000-0000-0000-0000-000000000001'::uuid;

  IF v_firm_id IS NULL THEN
    RAISE NOTICE 'aml_risk_category_config seed: TAML firm not found; skipping';
    RETURN;
  END IF;

  SELECT id INTO v_version_id
    FROM public.aml_questionnaire_versions
    WHERE firm_id = v_firm_id AND version_code = 'TAML_AML_ANNEX_D_2023_03';

  IF v_version_id IS NULL THEN
    RAISE NOTICE 'aml_risk_category_config seed: version not found; skipping';
    RETURN;
  END IF;

  INSERT INTO public.aml_risk_category_config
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
-- SECTION 5 — aml_presumptive_high_rules
-- ============================================================
-- Presumptive risk trigger rules for the TypeScript evaluator.
-- A rule fires when question_config_id's response includes yes_no = true
-- and trigger_response_value = 'YES'.
-- The evaluator reads all active rules for the assessment's questionnaire version
-- and applies them to the recorded responses.
--
-- Exactly 9 active rules seeded:
--   AML-A-Q2, AML-A-Q3, AML-B-Q4, AML-B-Q5, AML-B-Q7, AML-B-Q8,
--   AML-E-Q15, AML-F-Q17, AML-F-Q18 → YES → HIGH.
-- Q13 rule rows: 0 (source anomaly — TAML Compliance direction required).
-- No inactive rows, no disabled rows, no placeholder rows for Q13.
-- Write path: postgres owner via SQL Editor only.

CREATE TABLE public.aml_presumptive_high_rules (
  id                        UUID     PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id                   UUID     NOT NULL REFERENCES public.firms(id) ON DELETE RESTRICT,
  questionnaire_version_id  UUID     NOT NULL REFERENCES public.aml_questionnaire_versions(id) ON DELETE RESTRICT,
  rule_code                 TEXT     NOT NULL,
  question_config_id        UUID     NOT NULL REFERENCES public.aml_question_config(id) ON DELETE RESTRICT,
  trigger_response_value    TEXT     NOT NULL,   -- 'YES' or 'NO' (semantic; TypeScript evaluator checks yes_no boolean)
  risk_outcome              TEXT     NOT NULL
    CHECK (risk_outcome IN ('HIGH', 'MEDIUM', 'LOW')),
  is_active                 BOOLEAN  NOT NULL DEFAULT true,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (firm_id, rule_code)
);

CREATE INDEX aml_presumptive_high_rules_firm_version_idx
  ON public.aml_presumptive_high_rules (firm_id, questionnaire_version_id)
  WHERE is_active = true;

ALTER TABLE public.aml_presumptive_high_rules ENABLE ROW LEVEL SECURITY;

CREATE POLICY aml_presumptive_high_rules_aal2
  ON public.aml_presumptive_high_rules
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT (auth.jwt() -> 'aal')::text) = '"aal2"');

CREATE POLICY aml_presumptive_high_rules_select
  ON public.aml_presumptive_high_rules
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
       WHERE p.id = auth.uid() AND p.is_active = true
    )
  );

REVOKE ALL ON public.aml_presumptive_high_rules FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.aml_presumptive_high_rules
  FROM authenticated, service_role;
GRANT SELECT ON public.aml_presumptive_high_rules TO authenticated, service_role;

-- Seed: 9 presumptive HIGH rules (no Q13 rule — source anomaly)
DO $$
DECLARE
  v_firm_id     UUID;
  v_version_id  UUID;
  v_q_id        UUID;

  -- Exactly 9 question codes that trigger HIGH on YES (Q13 excluded — source anomaly)
  v_high_yes_codes TEXT[] := ARRAY[
    'AML-A-Q2',   -- Q2: FATF high-risk / monitored jurisdiction
    'AML-A-Q3',   -- Q3: CPI below 40
    'AML-B-Q4',   -- Q4: PEP status
    'AML-B-Q5',   -- Q5: Rejected by other financial institutions
    'AML-B-Q7',   -- Q7: Criminal / civil enforcement history
    'AML-B-Q8',   -- Q8: Sanctions list
    'AML-E-Q15',  -- Q15: Third Party Instruction / Authorisation
    'AML-F-Q17',  -- Q17: Third-party payments permitted
    'AML-F-Q18'   -- Q18: Service provides anonymity
  ];

  -- Corresponding rule codes in the same order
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
    RAISE NOTICE 'aml_presumptive_high_rules seed: TAML firm not found; skipping';
    RETURN;
  END IF;

  SELECT id INTO v_version_id
    FROM public.aml_questionnaire_versions
    WHERE firm_id = v_firm_id AND version_code = 'TAML_AML_ANNEX_D_2023_03';

  IF v_version_id IS NULL THEN
    RAISE NOTICE 'aml_presumptive_high_rules seed: version not found; skipping';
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
      RAISE NOTICE 'aml_presumptive_high_rules seed: question % not found; skipping rule %',
        v_high_yes_codes[v_i], v_high_yes_rule_codes[v_i];
      CONTINUE;
    END IF;

    INSERT INTO public.aml_presumptive_high_rules
      (firm_id, questionnaire_version_id, rule_code,
       question_config_id, trigger_response_value, risk_outcome, is_active)
    VALUES
      (v_firm_id, v_version_id, v_high_yes_rule_codes[v_i],
       v_q_id, 'YES', 'HIGH', true)
    ON CONFLICT (firm_id, rule_code) DO NOTHING;
  END LOOP;

  -- Q13: ZERO rule rows seeded — source anomaly documented in aml_question_config.notes.
  -- TAML Compliance must confirm the intended trigger direction before any rule is added.
  RAISE NOTICE 'aml_presumptive_high_rules seed: Q13 intentionally excluded (source anomaly — awaiting TAML Compliance direction)';

END;
$$;


-- ============================================================
-- SECTION 6 — aml_firm_rules
-- ============================================================
-- Firm-specific rules that force automatic responses at assessment creation.
-- The forced response is created by fn_create_aml_assessment with
-- response_origin = 'FIRM_RULE', recorded_by = NULL, firm_rule_id = this row's id.
-- Officers cannot override a FIRM_RULE response via fn_save_aml_response
-- (raises FIRM_RULE_VIOLATION exception).
-- override_allowed and ai_override_allowed are always FALSE for Phase 3D-1.
-- forced_response_value is JSONB — same shape as aml_responses.response_value.
--
-- 1 rule seeded: TAML-AML-F16-001 → Q16 forced {"yes_no": false}.
-- Write path: postgres owner via SQL Editor only.

CREATE TABLE public.aml_firm_rules (
  id                     UUID     PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id                UUID     NOT NULL REFERENCES public.firms(id) ON DELETE RESTRICT,
  question_config_id     UUID     NOT NULL REFERENCES public.aml_question_config(id) ON DELETE RESTRICT,
  rule_code              TEXT     NOT NULL,
  rule_type              TEXT     NOT NULL,     -- e.g. 'FORCED_RESPONSE'
  forced_response_value  JSONB    NOT NULL,     -- e.g. {"yes_no": false}
  override_allowed       BOOLEAN  NOT NULL DEFAULT false,
  ai_override_allowed    BOOLEAN  NOT NULL DEFAULT false,
  rule_rationale         TEXT     NOT NULL,
  is_active              BOOLEAN  NOT NULL DEFAULT true,
  created_by             UUID     NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (firm_id, rule_code)
);

-- Only one active rule per (firm, question) — prevents conflicts
CREATE UNIQUE INDEX uq_aml_firm_rules_active_question
  ON public.aml_firm_rules (firm_id, question_config_id)
  WHERE is_active = true;

CREATE INDEX aml_firm_rules_firm_idx
  ON public.aml_firm_rules (firm_id)
  WHERE is_active = true;

ALTER TABLE public.aml_firm_rules ENABLE ROW LEVEL SECURITY;

CREATE POLICY aml_firm_rules_aal2
  ON public.aml_firm_rules
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT (auth.jwt() -> 'aal')::text) = '"aal2"');

CREATE POLICY aml_firm_rules_select
  ON public.aml_firm_rules
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
       WHERE p.id = auth.uid() AND p.is_active = true
    )
  );

REVOKE ALL ON public.aml_firm_rules FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.aml_firm_rules
  FROM authenticated, service_role;
GRANT SELECT ON public.aml_firm_rules TO authenticated, service_role;

-- Seed: TAML-AML-F16-001 — Q16 forced {"yes_no": false}
DO $$
DECLARE
  v_firm_id    UUID;
  v_version_id UUID;
  v_q16_id     UUID;
BEGIN
  SELECT id INTO v_firm_id
    FROM public.firms
    WHERE id = 'f1000000-0000-0000-0000-000000000001'::uuid;

  IF v_firm_id IS NULL THEN
    RAISE NOTICE 'aml_firm_rules seed: TAML firm not found; skipping';
    RETURN;
  END IF;

  SELECT id INTO v_version_id
    FROM public.aml_questionnaire_versions
    WHERE firm_id = v_firm_id AND version_code = 'TAML_AML_ANNEX_D_2023_03';

  IF v_version_id IS NULL THEN
    RAISE NOTICE 'aml_firm_rules seed: version not found; skipping';
    RETURN;
  END IF;

  SELECT id INTO v_q16_id
    FROM public.aml_question_config
    WHERE firm_id = v_firm_id
      AND questionnaire_version_id = v_version_id
      AND question_code = 'AML-F-Q16'
      AND is_active = true;

  IF v_q16_id IS NULL THEN
    RAISE NOTICE 'aml_firm_rules seed: AML-F-Q16 not found; skipping';
    RETURN;
  END IF;

  INSERT INTO public.aml_firm_rules
    (firm_id, question_config_id, rule_code, rule_type,
     forced_response_value, override_allowed, ai_override_allowed,
     rule_rationale, is_active, created_by)
  VALUES
    (v_firm_id, v_q16_id,
     'TAML-AML-F16-001',
     'FORCED_RESPONSE',
     '{"yes_no": false}'::jsonb,
     false,
     false,
     'Ten Asset Management Limited is a licensed corporation under the SFO that does not hold client money '
     || 'or client assets. Fund assets are held by custodians, brokers, banks, or fund administrators, '
     || 'not by TAML. This question is therefore answered {"yes_no": false} as a matter of firm-level fact. '
     || 'The answer cannot be overridden by individual officers.',
     true,
     NULL)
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
-- New assessment creation atomically supersedes any prior active assessment
-- (fn_create_aml_assessment handles this; no EXCEPTION is raised for existing assessments).

CREATE TABLE public.aml_assessments (
  id                        UUID     PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id                   UUID     NOT NULL REFERENCES public.firms(id) ON DELETE RESTRICT,
  case_id                   UUID     NOT NULL REFERENCES public.cases(id) ON DELETE RESTRICT,
  -- Snapshot of client type at assessment creation — drives section applicability.
  -- Valid values: 'INDIVIDUAL', 'CORPORATE_PARTNERSHIP', 'TRUST'
  client_type_snapshot      TEXT     NOT NULL
    CHECK (client_type_snapshot IN ('INDIVIDUAL', 'CORPORATE_PARTNERSHIP', 'TRUST')),
  questionnaire_version_id  UUID     NOT NULL REFERENCES public.aml_questionnaire_versions(id) ON DELETE RESTRICT,
  -- Stable cross-version identity: inherited by new assessment when superseding;
  -- generated fresh when this is the first assessment for the case.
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
-- response_origin discriminates human-recorded vs. firm-rule auto-created responses.
-- recorded_by is NULL for FIRM_RULE responses (no human actor).
-- firm_rule_id is NULL for HUMAN responses; carries the aml_firm_rules UUID for FIRM_RULE.
-- response_value: JSONB shape matches response_type:
--   YES_NO                           → {"yes_no": <bool>}
--   YES_NO_WITH_DETAILS              → {"yes_no": <bool>, "details_text": "<string when yes_no=true>"}
--   YES_NO_WITH_MULTI_SELECT         → {"yes_no": <bool>, "selected_options": [<codes>] when yes_no=true}
--   YES_NO_WITH_MULTI_SELECT_AND_OTHER → {"yes_no": <bool>, "selected_options": [<codes>],
--                                         "others_detail": "<string when OTHERS selected>"}
-- Privacy: response_value is NEVER logged to audit_events.

CREATE TABLE public.aml_responses (
  id                     UUID     PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id                UUID     NOT NULL REFERENCES public.firms(id) ON DELETE RESTRICT,
  aml_assessment_id      UUID     NOT NULL REFERENCES public.aml_assessments(id) ON DELETE RESTRICT,
  question_config_id     UUID     NOT NULL REFERENCES public.aml_question_config(id) ON DELETE RESTRICT,
  question_code_snapshot TEXT     NOT NULL,   -- copied at record time for audit/readability
  section_snapshot       TEXT     NOT NULL,   -- copied for grouping without re-join
  response_value         JSONB    NOT NULL,   -- JSONB; shape matches response_type
  response_status        TEXT     NOT NULL
    CHECK (response_status IN ('ANSWERED')),
  response_origin        TEXT     NOT NULL DEFAULT 'HUMAN'
    CHECK (response_origin IN ('HUMAN', 'FIRM_RULE')),
  firm_rule_id           UUID     NULL REFERENCES public.aml_firm_rules(id) ON DELETE RESTRICT,
                                              -- NULL for HUMAN responses
  recorded_by            UUID     REFERENCES public.profiles(id) ON DELETE RESTRICT,
                                              -- NULL for FIRM_RULE responses
  recorded_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  superseded_at          TIMESTAMPTZ,         -- NULL = active
  superseded_by          UUID     REFERENCES public.aml_responses(id) ON DELETE SET NULL,
  -- Consistency: FIRM_RULE rows must have firm_rule_id set and recorded_by NULL;
  -- HUMAN rows must have recorded_by set and firm_rule_id NULL.
  CONSTRAINT chk_aml_responses_firm_rule_consistency CHECK (
    (response_origin = 'FIRM_RULE' AND firm_rule_id IS NOT NULL AND recorded_by IS NULL)
    OR
    (response_origin = 'HUMAN' AND firm_rule_id IS NULL AND recorded_by IS NOT NULL)
  )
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
-- If an active assessment already exists for the case, it is atomically
-- superseded (superseded_at = now(), superseded_by = new id).
-- The new assessment inherits assessment_key from the superseded assessment,
-- preserving cross-version identity.
-- After creating the assessment, auto-creates responses for all active
-- aml_firm_rules matching the questionnaire version (e.g., Q16 forced
-- {"yes_no": false}) with response_origin = 'FIRM_RULE'.
--
-- Validates:
--   • ADMIN or COMPLIANCE_OFFICER role
--   • AAL2 MFA
--   • case belongs to caller's firm
--   • client_type_snapshot is one of: INDIVIDUAL, CORPORATE_PARTNERSHIP, TRUST
--   • cases.client_type consistency:
--       'Individual' → p_client_type_snapshot MUST = 'INDIVIDUAL'
--       'Corporate / Institutional' → p_client_type_snapshot must NOT = 'INDIVIDUAL'
--   • active questionnaire version exists for this firm
--
-- All steps execute in ONE transaction (SECURITY DEFINER, same transaction as the call).
-- If any step fails, the entire transaction rolls back.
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

  -- ── 9. Check for existing active assessment and atomically supersede it ───
  SELECT id, assessment_key INTO v_existing_id, v_inherited_key
    FROM public.aml_assessments
   WHERE firm_id = v_profile.firm_id
     AND case_id = p_case_id
     AND superseded_at IS NULL;

  IF FOUND THEN
    -- Atomically supersede the prior active assessment
    UPDATE public.aml_assessments
       SET superseded_at = now(),
           superseded_by = v_new_id
     WHERE id = v_existing_id;

    -- Emit supersede audit event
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

  -- ── 10. Insert new assessment with inherited assessment_key ───────────────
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

  -- ── 11. Auto-create firm-rule responses ───────────────────────────────────
  -- For each active firm rule whose question belongs to the assessment's questionnaire
  -- version, insert a response row with response_origin = 'FIRM_RULE', firm_rule_id set.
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

  -- ── 12. Audit event ───────────────────────────────────────────────────────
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
-- SECTION 10 — fn_save_aml_response
-- ============================================================
-- Saves or supersedes a response for one question in an active AML assessment.
-- Officers cannot save responses for FIRM_RULE questions — raises FIRM_RULE_VIOLATION.
-- Validates question applicability against client_type_snapshot.
-- Supersedes the previous active response for this (assessment × question),
-- then inserts a new response row.
-- Privacy: response_value is NEVER logged to audit_events.
--
-- p_response_value is JSONB. Required shapes by response_type:
--
--   YES_NO:
--     {"yes_no": <bool>}
--
--   YES_NO_WITH_DETAILS:
--     {"yes_no": <bool>}
--     If yes_no = true: "details_text" must be a non-empty string.
--
--   YES_NO_WITH_MULTI_SELECT:
--     {"yes_no": <bool>}
--     If yes_no = true: "selected_options" must be a non-empty JSON array.
--     Every option code must exist in aml_question_sub_options and be is_active = true.
--
--   YES_NO_WITH_MULTI_SELECT_AND_OTHER:
--     {"yes_no": <bool>}
--     If yes_no = true: "selected_options" must be a non-empty JSON array.
--     Every option code must be a valid active sub-option for this question.
--     If "OTHERS" is in selected_options: "others_detail" must be a non-empty string.
--
-- Validates:
--   • ADMIN or COMPLIANCE_OFFICER role
--   • AAL2 MFA
--   • assessment exists, is active, belongs to caller's firm
--   • question is active, belongs to same firm and questionnaire version
--   • question is applicable to the assessment's client_type_snapshot
--   • question is NOT governed by a firm rule (FIRM_RULE questions raise FIRM_RULE_VIOLATION)
--   • response_value is valid for the question's response_type
--
-- Returns: UUID of new aml_response row.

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
     WHERE firm_id          = v_profile.firm_id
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

  -- ── 11. Supersede previous active response (if any) with superseded_by link ─
  UPDATE public.aml_responses
     SET superseded_at = now(),
         superseded_by = v_new_id
   WHERE firm_id             = v_profile.firm_id
     AND aml_assessment_id   = p_assessment_id
     AND question_config_id  = p_question_config_id
     AND superseded_at        IS NULL;

  -- ── 12. Insert new response ───────────────────────────────────────────────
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
-- END OF MIGRATION 018
-- ============================================================
-- Summary:
--   Tables created (8):
--     aml_questionnaire_versions
--     aml_question_config
--     aml_question_sub_options
--     aml_risk_category_config
--     aml_presumptive_high_rules
--     aml_firm_rules
--     aml_assessments
--     aml_responses
--
--   RPCs created (2):
--     fn_create_aml_assessment(UUID, TEXT, DATE, DATE) → UUID
--     fn_save_aml_response(UUID, UUID, JSONB) → UUID
--
--   Seed counts:
--     Questionnaire versions   : 1  (TAML_AML_ANNEX_D_2023_03)
--     Questions                : 19
--     Sub-options              : 13 (Q6: 9, Q10: 2, Q11: 2)
--     Risk categories          : 3
--     Presumptive HIGH rules   : 9  (Q2, Q3, Q4, Q5, Q7, Q8, Q15, Q17, Q18 → YES)
--     Q13 rule rows            : 0  (anomaly — awaiting TAML Compliance direction)
--     Firm rules               : 1  (TAML-AML-F16-001 → Q16 forced {"yes_no": false})
--
--   Section/code mapping:
--     A: AML-A-Q1, AML-A-Q2, AML-A-Q3
--     B: AML-B-Q4, AML-B-Q5, AML-B-Q6, AML-B-Q7, AML-B-Q8
--     C: AML-C-Q9, AML-C-Q10, AML-C-Q11
--     D: AML-D-Q12, AML-D-Q13
--     E: AML-E-Q14, AML-E-Q15
--     F: AML-F-Q16, AML-F-Q17, AML-F-Q18, AML-F-Q19
--
--   Response type mapping:
--     Q4  YES_NO_WITH_DETAILS
--     Q6  YES_NO_WITH_MULTI_SELECT_AND_OTHER
--     Q10 YES_NO_WITH_MULTI_SELECT
--     Q11 YES_NO_WITH_MULTI_SELECT
--     Q15 YES_NO_WITH_DETAILS
--     All others: YES_NO
--
--   Security:
--     All tables: AAL2 RESTRICTIVE + firm-membership SELECT
--     All tables: REVOKE INSERT/UPDATE/DELETE/TRUNCATE from authenticated + service_role
--     RPCs: REVOKE EXECUTE from PUBLIC, anon, service_role; GRANT EXECUTE to authenticated
--     Internal role gate: ADMIN or COMPLIANCE_OFFICER only
--
--   Audit events emitted:
--     AML_ASSESSMENT_SUPERSEDED  (fn_create_aml_assessment — when prior active assessment exists)
--     AML_ASSESSMENT_CREATED     (fn_create_aml_assessment)
--     AML_RESPONSE_SAVED         (fn_save_aml_response; response_value NOT logged)
--
--   TAML Compliance actions required before production:
--     1. Confirm Q13 HIGH trigger direction (YES-in-HIGH anomaly)
--     2. Confirm Section C applicability for TRUST clients
--     3. Confirm Section D applicability for TRUST clients
--     4. Confirm March 2023 Annex D is still the current operative version
--
-- DO NOT APPLY without manual review.
-- ============================================================
