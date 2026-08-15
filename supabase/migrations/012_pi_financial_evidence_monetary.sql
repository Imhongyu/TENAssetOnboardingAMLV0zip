-- =============================================================================
-- Migration 012 — Professional Investor Financial Evidence &
--                 Monetary Threshold Engine (Phase 3C-1)
-- =============================================================================
--
-- DO NOT APPLY AUTOMATICALLY.
-- Review then run manually in the Supabase SQL Editor.
--
-- SCOPE
-- ─────
-- • Expands DocumentType to include 'Financial Statement'
-- • Creates 9 Phase 3C-1 tables
-- • Creates 3 SECURITY DEFINER RPCS + 2 SECURITY DEFINER trigger functions
-- • Seeds regulatory baselines, TAML firm thresholds, policy config,
--   PI classification catalogue, and field mappings
--
-- REGULATORY BOUNDARY
-- ───────────────────
-- Phase 3C-1 produces financial evidence and monetary threshold calculations.
-- It does NOT produce PI approval, PI qualification, CPI assessment,
-- suitability determination, compliance approval, or regulatory sign-off.
-- Human determination remains separate.
--
-- MONETARY THRESHOLDS
-- ───────────────────
-- Source: Securities and Futures (Professional Investor) Rules (Cap. 571D)
-- with the PI framework under Schedule 1 to the SFO.
-- Thresholds must be verified against current law before production/real-client use.
--
-- MIGRATIONS 001–011: IMMUTABLE — NOT MODIFIED BY THIS MIGRATION
-- =============================================================================


-- =============================================================================
-- SECTION 0 — Expand DocumentType: add 'Financial Statement'
-- =============================================================================
-- Migration 005 enforces document_type in two places:
--   1. public.documents column CHECK constraint
--   2. fn_validate_intent_insert v_allowed_doc_types (trigger on document_upload_intents)
-- Both are expanded here without modifying migration 005.

-- 0a. Expand public.documents CHECK constraint
-- PostgreSQL auto-names an inline column CHECK as <table>_<column>_check.
DO $$
BEGIN
  ALTER TABLE public.documents
    DROP CONSTRAINT IF EXISTS documents_document_type_check;
EXCEPTION WHEN OTHERS THEN
  NULL; -- constraint may have a different auto-generated name; ALTER below will catch it
END;
$$;

ALTER TABLE public.documents
  ADD CONSTRAINT documents_document_type_check
  CHECK (document_type IN (
    'Identity Document', 'Address Proof', 'Bank Statement',
    'Portfolio Statement', 'Corporate Document', 'Source of Wealth',
    'Source of Funds', 'Subscription Document', 'Financial Statement', 'Other'
  ));

-- 0b. Replace fn_validate_intent_insert to add 'Financial Statement'
-- The trigger on public.document_upload_intents remains unchanged —
-- it references this function by name, so CREATE OR REPLACE suffices.
-- Confirmed: the upload intent table is public.document_upload_intents.
-- DO NOT reference public.upload_intents (that table does not exist).

CREATE OR REPLACE FUNCTION public.fn_validate_intent_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_allowed_doc_types TEXT[] := ARRAY[
    'Identity Document', 'Address Proof', 'Bank Statement',
    'Portfolio Statement', 'Corporate Document', 'Source of Wealth',
    'Source of Funds', 'Subscription Document', 'Financial Statement', 'Other'
  ];
  v_allowed_roles TEXT[] := ARRAY['ADMIN', 'COMPLIANCE_OFFICER', 'RELATIONSHIP_MANAGER'];
  v_path_parts    TEXT[];
  v_filename      TEXT;
  v_profile_role  TEXT;
BEGIN
  -- 1. Uploader profile must exist, be active, and belong to NEW.firm_id
  SELECT role INTO v_profile_role
    FROM public.profiles
   WHERE id        = NEW.uploaded_by
     AND is_active = TRUE
     AND firm_id   = NEW.firm_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION
      'fn_validate_intent_insert: uploaded_by profile missing, inactive, or firm mismatch';
  END IF;

  -- 2. Role must permit uploads (VIEWER is excluded)
  IF NOT (v_profile_role = ANY(v_allowed_roles)) THEN
    RAISE EXCEPTION
      'fn_validate_intent_insert: role ''%'' is not permitted to upload documents',
      v_profile_role;
  END IF;

  -- 3. Case must exist and belong to NEW.firm_id
  IF NOT EXISTS (
    SELECT 1 FROM public.cases
     WHERE id      = NEW.case_id
       AND firm_id = NEW.firm_id
  ) THEN
    RAISE EXCEPTION
      'fn_validate_intent_insert: case_id does not exist or does not belong to firm_id';
  END IF;

  -- 4. Document type must be in the allowed list
  IF NEW.document_type IS NULL OR NOT (NEW.document_type = ANY(v_allowed_doc_types)) THEN
    RAISE EXCEPTION
      'fn_validate_intent_insert: document_type ''%'' is not permitted',
      NEW.document_type;
  END IF;

  -- 5. document_id must be non-null (belt-and-braces; column is NOT NULL)
  IF NEW.document_id IS NULL THEN
    RAISE EXCEPTION
      'fn_validate_intent_insert: document_id must not be null';
  END IF;

  -- 6. Storage path: EXACTLY 4 segments
  v_path_parts := string_to_array(NEW.storage_path, '/');

  IF array_length(v_path_parts, 1) <> 4 THEN
    RAISE EXCEPTION
      'fn_validate_intent_insert: storage_path must have exactly 4 segments (firm/case/document/filename), got %',
      array_length(v_path_parts, 1);
  END IF;

  IF v_path_parts[1] <> NEW.firm_id::TEXT THEN
    RAISE EXCEPTION
      'fn_validate_intent_insert: storage_path segment 1 must equal firm_id';
  END IF;

  IF v_path_parts[2] <> NEW.case_id::TEXT THEN
    RAISE EXCEPTION
      'fn_validate_intent_insert: storage_path segment 2 must equal case_id';
  END IF;

  IF v_path_parts[3] <> NEW.document_id::TEXT THEN
    RAISE EXCEPTION
      'fn_validate_intent_insert: storage_path segment 3 must equal document_id';
  END IF;

  -- 7. Segment 4 (sanitized_filename)
  v_filename := v_path_parts[4];

  IF length(v_filename) = 0 THEN
    RAISE EXCEPTION
      'fn_validate_intent_insert: storage_path segment 4 (filename) must not be empty';
  END IF;

  IF v_filename = '.' OR v_filename = '..' THEN
    RAISE EXCEPTION
      'fn_validate_intent_insert: storage_path segment 4 must not be "." or ".."';
  END IF;

  IF v_filename ~ '[/\\\x00-\x1f\x7f]' THEN
    RAISE EXCEPTION
      'fn_validate_intent_insert: storage_path segment 4 contains illegal characters (slashes, backslashes, or control characters)';
  END IF;

  -- 8. Declared MIME type
  IF NEW.declared_mime_type NOT IN ('application/pdf', 'image/jpeg', 'image/png') THEN
    RAISE EXCEPTION
      'fn_validate_intent_insert: declared_mime_type ''%'' is not permitted',
      NEW.declared_mime_type;
  END IF;

  -- 9. Declared file size: >0 and ≤10 MB
  IF NEW.declared_size_bytes <= 0 OR NEW.declared_size_bytes > 10485760 THEN
    RAISE EXCEPTION
      'fn_validate_intent_insert: declared_size_bytes % is out of range (must be 1–10485760)',
      NEW.declared_size_bytes;
  END IF;

  -- 10. Expiry: must be in the future relative to created_at
  IF NEW.expires_at <= NEW.created_at THEN
    RAISE EXCEPTION
      'fn_validate_intent_insert: expires_at must be after created_at';
  END IF;

  -- 11. Expiry guard: must not exceed 30 minutes from created_at
  IF NEW.expires_at > NEW.created_at + INTERVAL '30 minutes' THEN
    RAISE EXCEPTION
      'fn_validate_intent_insert: expires_at is unreasonably far in the future (max 30 minutes from created_at)';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_validate_intent_insert()
  FROM PUBLIC, anon, authenticated;


-- =============================================================================
-- SECTION 1 — pi_regulatory_baselines
-- =============================================================================
-- Global statutory threshold reference table.
-- No firm_id — applies across all tenants.
-- No application DML: only postgres-owner writes during migrations.
-- Source: Securities and Futures (Professional Investor) Rules (Cap. 571D)
-- =============================================================================

CREATE TABLE public.pi_regulatory_baselines (
  id                 UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  jurisdiction       TEXT          NOT NULL,
  client_tier        TEXT          NOT NULL
    CHECK (client_tier IN ('INDIVIDUAL', 'CORPORATE')),
  test_route         TEXT          NOT NULL
    CHECK (test_route IN ('PORTFOLIO', 'TOTAL_ASSETS')),
  threshold_hkd      NUMERIC       NOT NULL
    CHECK (threshold_hkd > 0),
  effective_date     DATE          NOT NULL,
  superseded_date    DATE          NULL,
  source_legislation TEXT          NOT NULL,
  source_notes       TEXT          NULL,
  created_at         TIMESTAMPTZ   NOT NULL DEFAULT now()
);

-- Only one active baseline per (jurisdiction, client_tier, test_route)
CREATE UNIQUE INDEX uq_pi_regulatory_baselines_active
  ON public.pi_regulatory_baselines(jurisdiction, client_tier, test_route)
  WHERE superseded_date IS NULL;

-- Global table: enable RLS with simple USING(true) for authenticated SELECT
ALTER TABLE public.pi_regulatory_baselines ENABLE ROW LEVEL SECURITY;

CREATE POLICY pi_regulatory_baselines_select
  ON public.pi_regulatory_baselines
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (true);

-- Revoke all DML from application roles; SELECT only
REVOKE ALL ON public.pi_regulatory_baselines FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.pi_regulatory_baselines
  FROM authenticated, service_role;
GRANT SELECT ON public.pi_regulatory_baselines TO authenticated, service_role;

-- Seed: 3 baseline rows
-- Thresholds per Securities and Futures (Professional Investor) Rules (Cap. 571D).
-- Effective date: SFO commencement 2003-04-01.
-- Thresholds must be verified against current Cap. 571D before production use.
INSERT INTO public.pi_regulatory_baselines
  (jurisdiction, client_tier, test_route, threshold_hkd, effective_date,
   superseded_date, source_legislation, source_notes)
VALUES
  ('HK', 'INDIVIDUAL', 'PORTFOLIO', 8000000, '2003-04-01', NULL,
   'Securities and Futures (Professional Investor) Rules (Cap. 571D)',
   'Regulatory baseline for individual PI portfolio test. Effective date reflects SFO commencement (2003-04-01). '
   'The PI Rules may have been amended without changing these monetary amounts. '
   'If a subsequent legislative amendment alters the threshold, insert a new row with the new effective_date '
   'and set superseded_date on this row. Threshold values shown are as understood at August 2026; '
   'verify against current Cap. 571D before production or real-client use. This is a regulatory baseline; '
   'firm policy is stored separately in pi_threshold_config.'),

  ('HK', 'CORPORATE', 'PORTFOLIO', 8000000, '2003-04-01', NULL,
   'Securities and Futures (Professional Investor) Rules (Cap. 571D)',
   'Regulatory baseline for corporate PI portfolio test. Effective date reflects SFO commencement (2003-04-01). '
   'The PI Rules may have been amended without changing these monetary amounts. '
   'If a subsequent legislative amendment alters the threshold, insert a new row with the new effective_date '
   'and set superseded_date on this row. Threshold values shown are as understood at August 2026; '
   'verify against current Cap. 571D before production or real-client use. This is a regulatory baseline; '
   'firm policy is stored separately in pi_threshold_config.'),

  ('HK', 'CORPORATE', 'TOTAL_ASSETS', 40000000, '2003-04-01', NULL,
   'Securities and Futures (Professional Investor) Rules (Cap. 571D)',
   'Regulatory baseline for corporate PI total assets test. Effective date reflects SFO commencement (2003-04-01). '
   'The PI Rules may have been amended without changing these monetary amounts. '
   'If a subsequent legislative amendment alters the threshold, insert a new row with the new effective_date '
   'and set superseded_date on this row. Threshold values shown are as understood at August 2026; '
   'verify against current Cap. 571D before production or real-client use. This is a regulatory baseline; '
   'firm policy is stored separately in pi_threshold_config.');


-- =============================================================================
-- SECTION 2 — pi_threshold_config + fn_check_pi_threshold_floor
-- =============================================================================

-- 2a. Trigger function: enforce regulatory floor on firm threshold
-- Fires BEFORE INSERT OR UPDATE OF firm_threshold_hkd, regulatory_baseline_id, is_active
-- on pi_threshold_config.
-- SECURITY DEFINER: runs as postgres owner to read pi_regulatory_baselines.

CREATE OR REPLACE FUNCTION public.fn_check_pi_threshold_floor()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_baseline RECORD;
BEGIN
  -- Fetch the referenced regulatory baseline
  SELECT threshold_hkd, superseded_date
  INTO v_baseline
  FROM public.pi_regulatory_baselines
  WHERE id = NEW.regulatory_baseline_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION
      'fn_check_pi_threshold_floor: regulatory_baseline_id % not found',
      NEW.regulatory_baseline_id
    USING ERRCODE = 'foreign_key_violation';
  END IF;

  -- Active firm config must reference a currently-in-force baseline
  IF NEW.is_active AND v_baseline.superseded_date IS NOT NULL THEN
    RAISE EXCEPTION
      'fn_check_pi_threshold_floor: active firm config may not reference a superseded regulatory baseline (superseded_date: %)',
      v_baseline.superseded_date
    USING ERRCODE = 'check_violation';
  END IF;

  -- Firm threshold must not be below the regulatory floor
  IF NEW.firm_threshold_hkd < v_baseline.threshold_hkd THEN
    RAISE EXCEPTION
      'fn_check_pi_threshold_floor: firm_threshold_hkd (%) is below regulatory floor (%) for baseline %',
      NEW.firm_threshold_hkd, v_baseline.threshold_hkd, NEW.regulatory_baseline_id
    USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

-- Trigger-only function: revoke EXECUTE from all application roles
REVOKE EXECUTE ON FUNCTION public.fn_check_pi_threshold_floor()
  FROM PUBLIC, anon, authenticated, service_role;

-- 2b. Firm-specific threshold configuration
CREATE TABLE public.pi_threshold_config (
  id                     UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id                UUID          NOT NULL REFERENCES public.firms(id)                  ON DELETE RESTRICT,
  regulatory_baseline_id UUID          NOT NULL REFERENCES public.pi_regulatory_baselines(id) ON DELETE RESTRICT,
  firm_threshold_hkd     NUMERIC       NOT NULL
    CHECK (firm_threshold_hkd > 0),
  effective_date         DATE          NOT NULL,
  is_active              BOOLEAN       NOT NULL DEFAULT true,
  notes                  TEXT          NULL,
  created_at             TIMESTAMPTZ   NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ   NOT NULL DEFAULT now()
);

CREATE INDEX pi_threshold_config_firm_id_idx ON public.pi_threshold_config (firm_id);

-- Floor enforcement trigger
CREATE TRIGGER trg_pi_threshold_floor
  BEFORE INSERT OR UPDATE OF firm_threshold_hkd, regulatory_baseline_id, is_active
  ON public.pi_threshold_config
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_check_pi_threshold_floor();

-- RLS
ALTER TABLE public.pi_threshold_config ENABLE ROW LEVEL SECURITY;

CREATE POLICY pi_threshold_config_aal2
  ON public.pi_threshold_config
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((auth.jwt() ->> 'aal') = 'aal2');

CREATE POLICY pi_threshold_config_select
  ON public.pi_threshold_config
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
      WHERE p.id = auth.uid() AND p.is_active = true
      LIMIT 1
    )
  );

-- No authenticated or service_role DML
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.pi_threshold_config
  FROM authenticated, service_role;
GRANT SELECT ON public.pi_threshold_config TO authenticated, service_role;

-- Seed: TAML firm thresholds (one per regulatory baseline)
DO $$
DECLARE
  v_firm_id           UUID;
  v_baseline_ind_port UUID;
  v_baseline_corp_port UUID;
  v_baseline_corp_ta   UUID;
BEGIN
  SELECT id INTO v_firm_id FROM public.firms LIMIT 1;
  IF v_firm_id IS NULL THEN
    RAISE NOTICE 'pi_threshold_config seed: no firm found; skipping';
    RETURN;
  END IF;

  SELECT id INTO v_baseline_ind_port
  FROM public.pi_regulatory_baselines
  WHERE jurisdiction = 'HK' AND client_tier = 'INDIVIDUAL' AND test_route = 'PORTFOLIO'
    AND superseded_date IS NULL;

  SELECT id INTO v_baseline_corp_port
  FROM public.pi_regulatory_baselines
  WHERE jurisdiction = 'HK' AND client_tier = 'CORPORATE' AND test_route = 'PORTFOLIO'
    AND superseded_date IS NULL;

  SELECT id INTO v_baseline_corp_ta
  FROM public.pi_regulatory_baselines
  WHERE jurisdiction = 'HK' AND client_tier = 'CORPORATE' AND test_route = 'TOTAL_ASSETS'
    AND superseded_date IS NULL;

  INSERT INTO public.pi_threshold_config
    (firm_id, regulatory_baseline_id, firm_threshold_hkd, effective_date, is_active, notes)
  VALUES
    (v_firm_id, v_baseline_ind_port, 8000000,  '2003-04-01', true, 'TAML firm threshold — Individual / Portfolio'),
    (v_firm_id, v_baseline_corp_port, 8000000, '2003-04-01', true, 'TAML firm threshold — Corporate / Portfolio'),
    (v_firm_id, v_baseline_corp_ta,  40000000, '2003-04-01', true, 'TAML firm threshold — Corporate / Total Assets')
  ON CONFLICT DO NOTHING;
END;
$$;


-- =============================================================================
-- SECTION 3 — pi_evidence_policy_config
-- =============================================================================
-- Firm evidence-staleness policy.
-- This is FIRM POLICY, not statutory law.
-- TAML policy: maximum evidence age 6 months (ROLLING_CALENDAR_MONTHS),
--   and multi-statement aggregation requires the same calendar month.

CREATE TABLE public.pi_evidence_policy_config (
  id                      UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id                 UUID          NOT NULL REFERENCES public.firms(id) ON DELETE RESTRICT,
  policy_code             TEXT          NOT NULL,
  policy_value_months     INT           NULL,
  policy_value_boolean    BOOLEAN       NULL,
  policy_mode             TEXT          NOT NULL,
  applies_to_metric_types TEXT[]        NOT NULL DEFAULT '{}',
  is_active               BOOLEAN       NOT NULL DEFAULT true,
  created_at              TIMESTAMPTZ   NOT NULL DEFAULT now(),
  updated_at              TIMESTAMPTZ   NOT NULL DEFAULT now(),
  UNIQUE (firm_id, policy_code)
);

CREATE INDEX pi_evidence_policy_config_firm_id_idx
  ON public.pi_evidence_policy_config (firm_id);

COMMENT ON COLUMN public.pi_evidence_policy_config.policy_mode IS
  'ROLLING_CALENDAR_MONTHS: as_of_date >= assessment_date - N months (exact date arithmetic). '
  'CALENDAR_MONTH_GROUPING: all aggregated facts must share the same date_trunc(month, as_of_date).';

-- RLS
ALTER TABLE public.pi_evidence_policy_config ENABLE ROW LEVEL SECURITY;

CREATE POLICY pi_evidence_policy_config_aal2
  ON public.pi_evidence_policy_config
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((auth.jwt() ->> 'aal') = 'aal2');

CREATE POLICY pi_evidence_policy_config_select
  ON public.pi_evidence_policy_config
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
      WHERE p.id = auth.uid() AND p.is_active = true
      LIMIT 1
    )
  );

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.pi_evidence_policy_config
  FROM authenticated, service_role;
GRANT SELECT ON public.pi_evidence_policy_config TO authenticated, service_role;

-- Seed: TAML firm evidence policy
DO $$
DECLARE
  v_firm_id UUID;
BEGIN
  SELECT id INTO v_firm_id FROM public.firms LIMIT 1;
  IF v_firm_id IS NULL THEN
    RAISE NOTICE 'pi_evidence_policy_config seed: no firm found; skipping';
    RETURN;
  END IF;

  INSERT INTO public.pi_evidence_policy_config
    (firm_id, policy_code, policy_value_months, policy_value_boolean,
     policy_mode, applies_to_metric_types, is_active)
  VALUES
    -- TAML firm policy: evidence must be within the past 6 months (rolling)
    -- as_of_date >= assessment_date - INTERVAL '6 months'
    (v_firm_id, 'MAX_EVIDENCE_AGE', 6, NULL, 'ROLLING_CALENDAR_MONTHS', '{}', true),
    -- TAML firm policy: when multiple statements contribute, they must relate
    -- to the same calendar month (same YYYY-MM)
    (v_firm_id, 'MULTI_STATEMENT_CALENDAR_MONTH', NULL, true, 'CALENDAR_MONTH_GROUPING', '{}', true)
  ON CONFLICT (firm_id, policy_code) DO NOTHING;
END;
$$;


-- =============================================================================
-- SECTION 4 — pi_classification_config
-- =============================================================================
-- Firm PI classification catalogue.
-- Exactly NINE selectable TAML classifications — UNDETERMINED is not seeded.
-- No active case classification → evaluator returns CLASSIFICATION_REQUIRED.

CREATE TABLE public.pi_classification_config (
  id                       UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id                  UUID          NOT NULL REFERENCES public.firms(id) ON DELETE RESTRICT,
  classification_code      TEXT          NOT NULL,
  label                    TEXT          NOT NULL,
  pi_tier                  TEXT          NOT NULL
    CHECK (pi_tier IN ('INDIVIDUAL', 'CORPORATE', 'INSTITUTIONAL')),
  monetary_routes_supported TEXT[]       NOT NULL DEFAULT '{}',
  phase3c1_supported       BOOLEAN       NOT NULL DEFAULT false,
  requires_manual_review   BOOLEAN       NOT NULL DEFAULT false,
  sort_order               INT           NOT NULL DEFAULT 0,
  is_active                BOOLEAN       NOT NULL DEFAULT true,
  created_at               TIMESTAMPTZ   NOT NULL DEFAULT now(),
  UNIQUE (firm_id, classification_code)
);

CREATE INDEX pi_classification_config_firm_id_idx
  ON public.pi_classification_config (firm_id);

-- RLS
ALTER TABLE public.pi_classification_config ENABLE ROW LEVEL SECURITY;

CREATE POLICY pi_classification_config_aal2
  ON public.pi_classification_config
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((auth.jwt() ->> 'aal') = 'aal2');

CREATE POLICY pi_classification_config_select
  ON public.pi_classification_config
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
      WHERE p.id = auth.uid() AND p.is_active = true
      LIMIT 1
    )
  );

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.pi_classification_config
  FROM authenticated, service_role;
GRANT SELECT ON public.pi_classification_config TO authenticated, service_role;

-- Seed: exactly 9 TAML selectable classification codes
-- UNDETERMINED is deliberately excluded — see evaluator: no classification = CLASSIFICATION_REQUIRED
DO $$
DECLARE
  v_firm_id UUID;
BEGIN
  SELECT id INTO v_firm_id FROM public.firms LIMIT 1;
  IF v_firm_id IS NULL THEN
    RAISE NOTICE 'pi_classification_config seed: no firm found; skipping';
    RETURN;
  END IF;

  INSERT INTO public.pi_classification_config
    (firm_id, classification_code, label, pi_tier,
     monetary_routes_supported, phase3c1_supported, requires_manual_review, sort_order)
  VALUES
    (v_firm_id, 'INDIVIDUAL_SOLE',
     'Individual (Sole)',
     'INDIVIDUAL', ARRAY['PORTFOLIO'], true, false, 10),

    (v_firm_id, 'INDIVIDUAL_JOINT_NON_ASSOCIATE',
     'Individual (Joint – Non-Associate)',
     'INDIVIDUAL', ARRAY['PORTFOLIO'], false, true, 20),

    (v_firm_id, 'INDIVIDUAL_WHOLLY_OWNED_CORP',
     'Individual (Via Wholly-Owned Corporation)',
     'INDIVIDUAL', ARRAY['PORTFOLIO', 'TOTAL_ASSETS'], false, true, 30),

    (v_firm_id, 'CORPORATE_STANDARD',
     'Corporate (Standard)',
     'CORPORATE', ARRAY['PORTFOLIO', 'TOTAL_ASSETS'], true, false, 40),

    (v_firm_id, 'CORPORATE_WHOLLY_OWNING',
     'Corporate (Wholly Owning)',
     'CORPORATE', ARRAY['PORTFOLIO', 'TOTAL_ASSETS'], false, true, 50),

    (v_firm_id, 'PARTNERSHIP',
     'Partnership',
     'CORPORATE', ARRAY['TOTAL_ASSETS'], false, true, 60),

    (v_firm_id, 'TRUST_CORPORATION',
     'Trust Corporation',
     'CORPORATE', ARRAY['TOTAL_ASSETS'], false, true, 70),

    (v_firm_id, 'INVESTMENT_HOLDING_CORP',
     'Investment Holding Corporation',
     'CORPORATE', ARRAY['PORTFOLIO', 'TOTAL_ASSETS'], false, true, 80),

    (v_firm_id, 'INSTITUTIONAL_PI',
     'Institutional Professional Investor',
     'INSTITUTIONAL', ARRAY[]::TEXT[], false, false, 90)
  ON CONFLICT (firm_id, classification_code) DO NOTHING;
END;
$$;


-- =============================================================================
-- SECTION 5 — pi_financial_field_mappings
-- =============================================================================
-- Firm-configurable atomic financial evidence field mappings.
-- Maps (document_type, metric_type) → (amount_field, currency_field, date_field).
-- The trigger fn_create_pi_financial_evidence reads this table — mappings are
-- NOT hardcoded in trigger logic.
-- Exactly THREE TAML seeds (Bank Statement / Portfolio Statement / Financial Statement).
-- Source of Wealth and Source of Funds are NOT seeded as TOTAL_ASSETS.

CREATE TABLE public.pi_financial_field_mappings (
  id                   UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id              UUID          NOT NULL REFERENCES public.firms(id) ON DELETE RESTRICT,
  document_type        TEXT          NOT NULL,
  metric_type          TEXT          NOT NULL,
  amount_field_name    TEXT          NOT NULL,
  currency_field_name  TEXT          NOT NULL,
  date_field_name      TEXT          NOT NULL,
  is_active            BOOLEAN       NOT NULL DEFAULT true,
  sort_order           INT           NOT NULL DEFAULT 0,
  created_at           TIMESTAMPTZ   NOT NULL DEFAULT now(),
  UNIQUE (firm_id, document_type, metric_type)
);

CREATE INDEX pi_financial_field_mappings_firm_id_idx
  ON public.pi_financial_field_mappings (firm_id, document_type);

-- RLS
ALTER TABLE public.pi_financial_field_mappings ENABLE ROW LEVEL SECURITY;

CREATE POLICY pi_financial_field_mappings_aal2
  ON public.pi_financial_field_mappings
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((auth.jwt() ->> 'aal') = 'aal2');

CREATE POLICY pi_financial_field_mappings_select
  ON public.pi_financial_field_mappings
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
      WHERE p.id = auth.uid() AND p.is_active = true
      LIMIT 1
    )
  );

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.pi_financial_field_mappings
  FROM authenticated, service_role;
GRANT SELECT ON public.pi_financial_field_mappings TO authenticated, service_role;

-- Seed: exactly 3 TAML field mappings
DO $$
DECLARE
  v_firm_id UUID;
BEGIN
  SELECT id INTO v_firm_id FROM public.firms LIMIT 1;
  IF v_firm_id IS NULL THEN
    RAISE NOTICE 'pi_financial_field_mappings seed: no firm found; skipping';
    RETURN;
  END IF;

  INSERT INTO public.pi_financial_field_mappings
    (firm_id, document_type, metric_type, amount_field_name, currency_field_name, date_field_name, sort_order)
  VALUES
    -- Route A: Bank Statement closing balance
    (v_firm_id, 'Bank Statement',      'CASH_BALANCE',    'closing_balance', 'currency', 'statement_date', 10),
    -- Route A: Portfolio Statement portfolio value
    (v_firm_id, 'Portfolio Statement', 'PORTFOLIO_VALUE', 'portfolio_value', 'currency', 'valuation_date', 20),
    -- Route B: Financial Statement total assets
    -- Source of Wealth and Source of Funds are deliberately excluded
    (v_firm_id, 'Financial Statement', 'TOTAL_ASSETS',    'total_assets',    'currency', 'financial_year_end', 30)
  ON CONFLICT (firm_id, document_type, metric_type) DO NOTHING;
END;
$$;


-- =============================================================================
-- SECTION 6 — pi_case_classifications + fn_set_pi_case_classification
-- =============================================================================

-- 6a. Table
CREATE TABLE public.pi_case_classifications (
  id                      UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id                 UUID          NOT NULL REFERENCES public.firms(id)                  ON DELETE RESTRICT,
  case_id                 UUID          NOT NULL REFERENCES public.cases(id)                  ON DELETE RESTRICT,
  classification_config_id UUID         NOT NULL REFERENCES public.pi_classification_config(id) ON DELETE RESTRICT,
  classification_code     TEXT          NOT NULL,
  selected_by             UUID          NOT NULL REFERENCES public.profiles(id)               ON DELETE RESTRICT,
  selected_at             TIMESTAMPTZ   NOT NULL DEFAULT now(),
  note                    TEXT          NULL,
  superseded_at           TIMESTAMPTZ   NULL,
  superseded_by           UUID          NULL,   -- forward-link FK set after insert (same txn)
  created_at              TIMESTAMPTZ   NOT NULL DEFAULT now()
);

-- Only one active classification per case (superseded_at IS NULL predicate)
CREATE UNIQUE INDEX uq_pi_case_classification_active
  ON public.pi_case_classifications(firm_id, case_id)
  WHERE superseded_at IS NULL;

CREATE INDEX pi_case_classifications_firm_case_idx
  ON public.pi_case_classifications (firm_id, case_id, created_at DESC);

-- RLS
ALTER TABLE public.pi_case_classifications ENABLE ROW LEVEL SECURITY;

CREATE POLICY pi_case_classifications_aal2
  ON public.pi_case_classifications
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((auth.jwt() ->> 'aal') = 'aal2');

CREATE POLICY pi_case_classifications_select
  ON public.pi_case_classifications
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
      WHERE p.id = auth.uid() AND p.is_active = true
      LIMIT 1
    )
  );

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.pi_case_classifications
  FROM authenticated, service_role;
GRANT SELECT ON public.pi_case_classifications TO authenticated, service_role;

-- 6b. SECURITY DEFINER RPC: fn_set_pi_case_classification
-- Permitted roles: ADMIN, COMPLIANCE_OFFICER only.
-- Uses pg_advisory_xact_lock to protect the first-record case (no row to SELECT FOR UPDATE).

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
  -- Lock key: deterministic from action + firm + case
  PERFORM pg_advisory_xact_lock(
    hashtext('PI_CLASSIFICATION:' || v_profile.firm_id::TEXT)::BIGINT,
    hashtext(p_case_id::TEXT)::BIGINT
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
-- SECTION 7 — pi_financial_evidence + fn_create_pi_financial_evidence
-- =============================================================================

-- 7a. Immutable monetary fact table
CREATE TABLE public.pi_financial_evidence (
  id                     UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id                UUID        NOT NULL REFERENCES public.firms(id)                     ON DELETE RESTRICT,
  case_id                UUID        NOT NULL REFERENCES public.cases(id)                     ON DELETE RESTRICT,
  metric_type            TEXT        NOT NULL
    CHECK (metric_type IN (
      'PORTFOLIO_VALUE', 'TOTAL_ASSETS', 'CASH_BALANCE',
      'SECURITIES_VALUE', 'NET_ASSETS', 'ENTRUSTED_ASSETS', 'OTHER'
    )),
  original_amount        NUMERIC     NOT NULL
    CHECK (original_amount > 0),
  original_currency      TEXT        NOT NULL
    CHECK (original_currency ~ '^[A-Z]{3}$'),
    -- THREE_LETTER_CURRENCY_CODE_FORMAT validation only.
    -- This does NOT verify ISO 4217 membership.
    -- Full ISO 4217 currency validation is deferred to Phase 3C-2.
  as_of_date             DATE        NOT NULL,
  source_document_id     UUID        NOT NULL REFERENCES public.documents(id)                 ON DELETE RESTRICT,
  source_extraction_id   UUID        NOT NULL REFERENCES public.document_extractions(id)      ON DELETE RESTRICT,
  -- All three source field IDs must be from the same source_extraction_id.
  -- Enforced in fn_create_pi_financial_evidence; no DB cross-column constraint.
  source_amount_field_id   UUID      NOT NULL REFERENCES public.document_extracted_fields(id) ON DELETE RESTRICT,
  source_currency_field_id UUID      NOT NULL REFERENCES public.document_extracted_fields(id) ON DELETE RESTRICT,
  source_date_field_id     UUID      NOT NULL REFERENCES public.document_extracted_fields(id) ON DELETE RESTRICT,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Idempotency: exactly one fact per (firm, extraction, metric type)
-- Using a UNIQUE CONSTRAINT (not just index) to allow ON CONFLICT (columns) syntax
ALTER TABLE public.pi_financial_evidence
  ADD CONSTRAINT uq_pi_financial_evidence_extraction_metric
  UNIQUE (firm_id, source_extraction_id, metric_type);

CREATE INDEX pi_financial_evidence_case_idx
  ON public.pi_financial_evidence (firm_id, case_id, metric_type);

CREATE INDEX pi_financial_evidence_extraction_idx
  ON public.pi_financial_evidence (source_extraction_id);

-- CURRENT/SUPERSEDED is derived at query time by the API:
-- A fact is CURRENT iff source_extraction_id equals the latest document_extractions.id
-- for source_document_id (by version). Fail-closed: a newer extraction with no
-- complete PI triplet means NO CURRENT evidence for that metric type.

-- RLS
ALTER TABLE public.pi_financial_evidence ENABLE ROW LEVEL SECURITY;

CREATE POLICY pi_financial_evidence_aal2
  ON public.pi_financial_evidence
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((auth.jwt() ->> 'aal') = 'aal2');

CREATE POLICY pi_financial_evidence_select
  ON public.pi_financial_evidence
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
      WHERE p.id = auth.uid() AND p.is_active = true
      LIMIT 1
    )
  );

-- Trigger-only writes; no application DML
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.pi_financial_evidence
  FROM authenticated, service_role;
GRANT SELECT ON public.pi_financial_evidence TO authenticated, service_role;

-- 7b. SECURITY DEFINER trigger function: fn_create_pi_financial_evidence
-- Fires AFTER UPDATE on document_extracted_fields when a field transitions
-- from PENDING to CONFIRMED or CORRECTED.
-- Reads pi_financial_field_mappings (config-driven; NOT hardcoded).
-- Validates amount (format + positive), currency (THREE_LETTER_FORMAT), date (YYYY-MM-DD + castable).
-- On validation failure: RAISES EXCEPTION → caller's field-verification transaction rolls back.
-- On success: inserts one pi_financial_evidence row per completed triplet.
-- Idempotency: ON CONFLICT (firm_id, source_extraction_id, metric_type) DO NOTHING.

CREATE OR REPLACE FUNCTION public.fn_create_pi_financial_evidence()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_document_id    UUID;
  v_document_type  TEXT;
  v_amount_field   RECORD;
  v_currency_field RECORD;
  v_date_field     RECORD;
  v_amount_str     TEXT;
  v_currency_str   TEXT;
  v_date_str       TEXT;
  v_amount         NUMERIC;
  v_date           DATE;
  v_mapping        RECORD;
BEGIN
  -- Resolve document_id and document_type from extraction chain
  SELECT de.document_id, d.document_type
  INTO v_document_id, v_document_type
  FROM public.document_extractions de
  JOIN public.documents d ON d.id = de.document_id
  WHERE de.id = NEW.extraction_id;

  IF NOT FOUND THEN
    -- Extraction or document not found; do not create a fact
    RETURN NEW;
  END IF;

  -- Loop over all active PI field mappings for this firm + document type
  FOR v_mapping IN
    SELECT m.id, m.metric_type,
           m.amount_field_name, m.currency_field_name, m.date_field_name
    FROM public.pi_financial_field_mappings m
    WHERE m.firm_id     = NEW.firm_id
      AND m.document_type = v_document_type
      AND m.is_active   = true
  LOOP
    -- Only proceed if the triggering field is one of the three mapped fields
    IF NEW.field_name NOT IN (
      v_mapping.amount_field_name,
      v_mapping.currency_field_name,
      v_mapping.date_field_name
    ) THEN
      CONTINUE;
    END IF;

    -- Fetch all three sibling fields from the SAME extraction
    SELECT def.* INTO v_amount_field
    FROM public.document_extracted_fields def
    WHERE def.extraction_id   = NEW.extraction_id
      AND def.field_name      = v_mapping.amount_field_name
      AND def.verification_status IN ('CONFIRMED', 'CORRECTED');

    IF NOT FOUND THEN CONTINUE; END IF;

    SELECT def.* INTO v_currency_field
    FROM public.document_extracted_fields def
    WHERE def.extraction_id   = NEW.extraction_id
      AND def.field_name      = v_mapping.currency_field_name
      AND def.verification_status IN ('CONFIRMED', 'CORRECTED');

    IF NOT FOUND THEN CONTINUE; END IF;

    SELECT def.* INTO v_date_field
    FROM public.document_extracted_fields def
    WHERE def.extraction_id   = NEW.extraction_id
      AND def.field_name      = v_mapping.date_field_name
      AND def.verification_status IN ('CONFIRMED', 'CORRECTED');

    IF NOT FOUND THEN CONTINUE; END IF;

    -- All three fields verified: resolve effective values
    -- CORRECTED uses verified_value; CONFIRMED uses candidate_value
    v_amount_str := TRIM(CASE
      WHEN v_amount_field.verification_status = 'CORRECTED'
      THEN v_amount_field.verified_value
      ELSE v_amount_field.candidate_value
    END);

    v_currency_str := TRIM(CASE
      WHEN v_currency_field.verification_status = 'CORRECTED'
      THEN v_currency_field.verified_value
      ELSE v_currency_field.candidate_value
    END);

    v_date_str := TRIM(CASE
      WHEN v_date_field.verification_status = 'CORRECTED'
      THEN v_date_field.verified_value
      ELSE v_date_field.candidate_value
    END);

    -- Validate amount: accepts digits with optional single decimal point, positive, non-zero
    IF v_amount_str IS NULL OR v_amount_str !~ '^[0-9]+(\.[0-9]+)?$' THEN
      RAISE EXCEPTION
        'fn_create_pi_financial_evidence: amount field ''%'' has invalid numeric format: ''%''. '
        'Accepted format: digits with optional decimal point (e.g. 8000000 or 8000000.00). '
        'The field-verification transaction is being rolled back.',
        v_mapping.amount_field_name, v_amount_str
      USING ERRCODE = 'data_exception';
    END IF;

    v_amount := v_amount_str::NUMERIC;

    IF v_amount <= 0 THEN
      RAISE EXCEPTION
        'fn_create_pi_financial_evidence: amount field ''%'' must be positive; got: %. '
        'The field-verification transaction is being rolled back.',
        v_mapping.amount_field_name, v_amount
      USING ERRCODE = 'data_exception';
    END IF;

    -- Validate currency: THREE_LETTER_CURRENCY_CODE_FORMAT only
    -- This validates three-letter uppercase format; it does NOT verify ISO 4217 membership.
    IF v_currency_str IS NULL OR v_currency_str !~ '^[A-Z]{3}$' THEN
      RAISE EXCEPTION
        'fn_create_pi_financial_evidence: currency field ''%'' has invalid format: ''%''. '
        'THREE_LETTER_CURRENCY_CODE_FORMAT validation requires exactly three uppercase letters (e.g. HKD, USD). '
        'ISO 4217 membership is not verified in Phase 3C-1. '
        'The field-verification transaction is being rolled back.',
        v_mapping.currency_field_name, v_currency_str
      USING ERRCODE = 'data_exception';
    END IF;

    -- Validate date: strict YYYY-MM-DD format then real calendar cast
    IF v_date_str IS NULL OR v_date_str !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
      RAISE EXCEPTION
        'fn_create_pi_financial_evidence: date field ''%'' must be ISO 8601 YYYY-MM-DD; got: ''%''. '
        'The field-verification transaction is being rolled back.',
        v_mapping.date_field_name, v_date_str
      USING ERRCODE = 'data_exception';
    END IF;

    BEGIN
      v_date := v_date_str::DATE;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION
        'fn_create_pi_financial_evidence: date field ''%'' is not a valid calendar date: ''%''. '
        'The field-verification transaction is being rolled back.',
        v_mapping.date_field_name, v_date_str
      USING ERRCODE = 'data_exception';
    END;

    -- Insert idempotently (ON CONFLICT on the named constraint)
    INSERT INTO public.pi_financial_evidence (
      firm_id, case_id, metric_type,
      original_amount, original_currency, as_of_date,
      source_document_id, source_extraction_id,
      source_amount_field_id, source_currency_field_id, source_date_field_id,
      created_at
    ) VALUES (
      NEW.firm_id, NEW.case_id, v_mapping.metric_type,
      v_amount, v_currency_str, v_date,
      v_document_id, NEW.extraction_id,
      v_amount_field.id, v_currency_field.id, v_date_field.id,
      now()
    )
    ON CONFLICT ON CONSTRAINT uq_pi_financial_evidence_extraction_metric
    DO NOTHING;

    -- NOTE: No audit event emitted here.
    -- The originating field-verification audit event (DOCUMENT_FIELD_CONFIRMED /
    -- DOCUMENT_FIELD_CORRECTED) already captures the verification action.
    -- Emitting a redundant PI evidence creation event would be noisy and would
    -- require including raw financial values in audit details — prohibited.

  END LOOP;

  RETURN NEW;
END;
$$;

-- Trigger-only function: revoke EXECUTE from all application roles
REVOKE EXECUTE ON FUNCTION public.fn_create_pi_financial_evidence()
  FROM PUBLIC, anon, authenticated, service_role;

-- Create the trigger on document_extracted_fields
-- WHEN guard: fires only on PENDING → CONFIRMED/CORRECTED transition
CREATE TRIGGER trg_create_pi_financial_evidence
  AFTER UPDATE OF verification_status, verified_value
  ON public.document_extracted_fields
  FOR EACH ROW
  WHEN (
    OLD.verification_status = 'PENDING'
    AND NEW.verification_status IN ('CONFIRMED', 'CORRECTED')
  )
  EXECUTE FUNCTION public.fn_create_pi_financial_evidence();


-- =============================================================================
-- SECTION 8 — pi_eligibility_assessments + fn_record_pi_eligibility_assessment
-- =============================================================================

-- 8a. Table
CREATE TABLE public.pi_eligibility_assessments (
  id                      UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id                 UUID          NOT NULL REFERENCES public.firms(id)              ON DELETE RESTRICT,
  pi_financial_evidence_id UUID         NOT NULL REFERENCES public.pi_financial_evidence(id) ON DELETE RESTRICT,
  is_qualifying           BOOLEAN       NOT NULL,
  eligibility_basis       TEXT          NOT NULL,
  note                    TEXT          NULL,
  assessed_by             UUID          NOT NULL REFERENCES public.profiles(id)           ON DELETE RESTRICT,
  assessed_at             TIMESTAMPTZ   NOT NULL DEFAULT now(),
  superseded_at           TIMESTAMPTZ   NULL,
  superseded_by           UUID          NULL,
  created_at              TIMESTAMPTZ   NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_pi_eligibility_active
  ON public.pi_eligibility_assessments(firm_id, pi_financial_evidence_id)
  WHERE superseded_at IS NULL;

CREATE INDEX pi_eligibility_assessments_firm_idx
  ON public.pi_eligibility_assessments (firm_id, pi_financial_evidence_id);

-- RLS
ALTER TABLE public.pi_eligibility_assessments ENABLE ROW LEVEL SECURITY;

CREATE POLICY pi_eligibility_assessments_aal2
  ON public.pi_eligibility_assessments
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((auth.jwt() ->> 'aal') = 'aal2');

CREATE POLICY pi_eligibility_assessments_select
  ON public.pi_eligibility_assessments
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
      WHERE p.id = auth.uid() AND p.is_active = true
      LIMIT 1
    )
  );

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.pi_eligibility_assessments
  FROM authenticated, service_role;
GRANT SELECT ON public.pi_eligibility_assessments TO authenticated, service_role;

-- 8b. SECURITY DEFINER RPC: fn_record_pi_eligibility_assessment
-- Only ADMIN or COMPLIANCE_OFFICER may record assessments.
-- is_qualifying is intentionally excluded from audit event details.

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
  PERFORM pg_advisory_xact_lock(
    hashtext('PI_ELIGIBILITY:' || v_profile.firm_id::TEXT)::BIGINT,
    hashtext(p_pi_financial_evidence_id::TEXT)::BIGINT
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
-- SECTION 9 — pi_fx_conversions + fn_record_pi_fx_conversion
-- =============================================================================

-- 9a. Table
CREATE TABLE public.pi_fx_conversions (
  id                      UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id                 UUID          NOT NULL REFERENCES public.firms(id)              ON DELETE RESTRICT,
  pi_financial_evidence_id UUID         NOT NULL REFERENCES public.pi_financial_evidence(id) ON DELETE RESTRICT,
  hkd_equivalent          NUMERIC       NOT NULL
    CHECK (hkd_equivalent > 0),
  fx_rate                 NUMERIC       NOT NULL
    CHECK (fx_rate > 0),
  fx_rate_source          TEXT          NOT NULL,
  fx_rate_date            DATE          NOT NULL,
  converted_by            UUID          NOT NULL REFERENCES public.profiles(id)           ON DELETE RESTRICT,
  converted_at            TIMESTAMPTZ   NOT NULL DEFAULT now(),
  superseded_at           TIMESTAMPTZ   NULL,
  superseded_by           UUID          NULL,
  created_at              TIMESTAMPTZ   NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_pi_fx_conversion_active
  ON public.pi_fx_conversions(firm_id, pi_financial_evidence_id)
  WHERE superseded_at IS NULL;

CREATE INDEX pi_fx_conversions_firm_idx
  ON public.pi_fx_conversions (firm_id, pi_financial_evidence_id);

-- RLS
ALTER TABLE public.pi_fx_conversions ENABLE ROW LEVEL SECURITY;

CREATE POLICY pi_fx_conversions_aal2
  ON public.pi_fx_conversions
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((auth.jwt() ->> 'aal') = 'aal2');

CREATE POLICY pi_fx_conversions_select
  ON public.pi_fx_conversions
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
      WHERE p.id = auth.uid() AND p.is_active = true
      LIMIT 1
    )
  );

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.pi_fx_conversions
  FROM authenticated, service_role;
GRANT SELECT ON public.pi_fx_conversions TO authenticated, service_role;

-- 9b. SECURITY DEFINER RPC: fn_record_pi_fx_conversion
-- hkd_equivalent, fx_rate, and financial amounts are intentionally excluded
-- from audit event details.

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
  PERFORM pg_advisory_xact_lock(
    hashtext('PI_FX:' || v_profile.firm_id::TEXT)::BIGINT,
    hashtext(p_pi_financial_evidence_id::TEXT)::BIGINT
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
-- MIGRATION 012 COMPLETE
-- =============================================================================
--
-- MANUAL APPLICATION STEPS
-- ─────────────────────────
-- 1. Apply this migration in the Supabase SQL Editor.
-- 2. Verify: SELECT count(*) FROM pi_regulatory_baselines;    → 3
-- 3. Verify: SELECT count(*) FROM pi_threshold_config;        → 3
-- 4. Verify: SELECT count(*) FROM pi_evidence_policy_config;  → 2
-- 5. Verify: SELECT count(*) FROM pi_classification_config;   → 9
-- 6. Verify: SELECT count(*) FROM pi_financial_field_mappings; → 3
-- 7. Verify document type: INSERT then check documents and document_upload_intents
--    accept 'Financial Statement' and reject unsupported types.
-- 8. Run the smoke-test script: npx tsx scripts/smoke-test-pi-monetary.ts
--
-- INVARIANTS (POST-MIGRATION)
-- ────────────────────────────
-- • Migrations 001–011 are unchanged.
-- • pi_financial_evidence is written ONLY by fn_create_pi_financial_evidence trigger.
-- • pi_case_classifications written ONLY by fn_set_pi_case_classification.
-- • pi_eligibility_assessments written ONLY by fn_record_pi_eligibility_assessment.
-- • pi_fx_conversions written ONLY by fn_record_pi_fx_conversion.
-- • No financial amounts appear in audit_events.new_value.
-- • document_upload_intents (NOT upload_intents) is the upload intent table.
--
-- NEXT: Migration 013 (Phase 3C-2 — CPI Readiness Assessment)
-- =============================================================================
