-- ============================================================
-- Migration 020 — Phase 3D-2
-- AML SOW / SOF / Evidence / CDD Follow-up Foundation
-- ============================================================
--
-- BASELINE: POST-PHASE-3D1-PASS (commit 99e8ccb)
-- Migrations 001–019 are APPLIED and IMMUTABLE.
-- DO NOT APPLY without manual review.
--
-- TABLES CREATED (5)
-- ──────────────────
-- 1. public.aml_sow_entries             — human SOW records, append/supersede
-- 2. public.aml_sof_entries             — human SOF records, append/supersede
-- 3. public.aml_evidence_links          — AML anchor ↔ evidence source links
-- 4. public.aml_cdd_requirement_config  — firm/version CDD requirement config
-- 5. public.aml_cdd_requirement_options — nested CDD source-printed options
--
-- WRITE RPCs (4)
-- ──────────────
-- fn_save_aml_sow_entry          — create or supersede one human SOW entry
-- fn_save_aml_sof_entry          — create or supersede one human SOF entry
-- fn_link_aml_evidence           — create AML evidence link (with currentness check)
-- fn_remove_aml_evidence_link    — soft-remove an active AML evidence link
--
-- SEED DATA
-- ─────────
-- aml_cdd_requirement_config : 19 rows (H1–H10, M1–M5, L1–L4)
-- aml_cdd_requirement_options:  9 rows (H1×3, H9×3, M1×3)
--
-- SECURITY MODEL (consistent with Migrations 018/019)
-- ─────────────────────────────────────────────────────
--   • SECURITY DEFINER SET search_path = '' on all 4 RPCs
--   • REVOKE EXECUTE FROM PUBLIC, anon, service_role on all 4 RPCs
--   • GRANT EXECUTE TO authenticated (ADMIN/CO gate enforced inside RPCs)
--   • AAL2 RESTRICTIVE RLS on all 5 tables
--   • firm-membership PERMISSIVE SELECT on all 5 tables
--   • REVOKE INSERT/UPDATE/DELETE/TRUNCATE FROM authenticated + service_role
--   • Advisory locks: pg_catalog.pg_advisory_xact_lock with
--     pg_catalog.hashtextextended(<namespace_string>, 0) — ONE BIGINT argument
--
-- ADVISORY LOCK NAMESPACES
-- ────────────────────────
--   AML_SOW_ENTRY     : fn_save_aml_sow_entry
--   AML_SOF_ENTRY     : fn_save_aml_sof_entry
--   AML_EVIDENCE_LINK : fn_link_aml_evidence, fn_remove_aml_evidence_link
--
-- AUDIT FIELD
-- ───────────
-- user_id (NOT actor_id) — consistent with Migrations 018/019.
-- No sensitive SOW/SOF/evidence content in audit payloads.
--
-- NOT IMPLEMENTED IN THIS MIGRATION
-- ──────────────────────────────────
-- No case-level CDD completion state (Migration 021).
-- No human AML risk determination (Migration 021).
-- No duplicate risk-category decision field.
-- No sanctions/screening tables.
-- No management approval or compliance review tables.
-- No numerical AML scoring.
-- No Q13 changes. No F16 changes.
-- No UI, API routes, or TypeScript files.
-- No changes to Migrations 001–019.
-- ============================================================


-- ============================================================
-- SECTION 1 — public.aml_sow_entries
-- ============================================================
--
-- Human-recorded Source of Wealth entries. Append-only with
-- supersession: the old entry is soft-deactivated and the new
-- entry carries the same entry_key.
--
-- SUPERSESSION ORDER (Migration-019-safe three-step pattern):
--   Step C: UPDATE old → superseded_at=now(), superseded_by=NULL
--   Step D: INSERT new row
--   Step E: UPDATE old → superseded_by=new_id
-- This order avoids the self-referencing FK violation that occurs
-- when superseded_by is set before the referenced row exists.
--
-- WRITE PATH: exclusively via fn_save_aml_sow_entry (ADMIN/CO).
-- No authenticated or service_role INSERT/UPDATE/DELETE/TRUNCATE.
--
-- SENSITIVE: narrative, exact_amount, amount_range_text, currency,
-- source_category_text. NEVER copy to audit_events, security_events,
-- console logs, or error messages.

CREATE TABLE public.aml_sow_entries (
  id                    UUID         PRIMARY KEY DEFAULT gen_random_uuid(),

  firm_id               UUID         NOT NULL REFERENCES public.firms(id)           ON DELETE RESTRICT,
  case_id               UUID         NOT NULL REFERENCES public.cases(id)           ON DELETE RESTRICT,
  aml_assessment_id     UUID         NOT NULL REFERENCES public.aml_assessments(id) ON DELETE RESTRICT,

  -- Stable logical identifier for this SOW source across all supersessions.
  -- Inherited from the prior active entry on supersession.
  -- Generated fresh on first creation of a new logical SOW source.
  entry_key             UUID         NOT NULL,

  -- Free-text category description. No enum — source provides no closed list.
  source_category_text  TEXT         NULL,

  -- Required non-blank human narrative describing this SOW source.
  narrative             TEXT         NOT NULL,

  -- Amount fields. At most one may be populated (see CHECK constraints).
  exact_amount          NUMERIC      NULL,
  amount_range_text     TEXT         NULL,
  currency              TEXT         NULL,

  corroboration_status  TEXT         NOT NULL
    CHECK (corroboration_status IN (
      'PENDING', 'PARTIALLY_CORROBORATED', 'CORROBORATED',
      'CONTRADICTED', 'INSUFFICIENT_EVIDENCE'
    )),

  -- Human actor who recorded this entry (ADMIN or COMPLIANCE_OFFICER).
  recorded_by           UUID         NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  recorded_at           TIMESTAMPTZ  NOT NULL DEFAULT now(),

  -- Supersession fields. superseded_by is a non-DEFERRABLE self-referencing FK.
  -- It is always set AFTER the new row is inserted (three-step pattern above).
  superseded_at         TIMESTAMPTZ  NULL,
  superseded_by         UUID         NULL REFERENCES public.aml_sow_entries(id) ON DELETE RESTRICT,

  created_at            TIMESTAMPTZ  NOT NULL DEFAULT now(),

  -- narrative must not be blank.
  CONSTRAINT aml_sow_entry_narrative_nonempty
    CHECK (length(trim(narrative)) > 0),

  -- exact_amount must be non-negative when present.
  CONSTRAINT aml_sow_entry_exact_amount_nonnegative
    CHECK (exact_amount IS NULL OR exact_amount >= 0),

  -- exact_amount and amount_range_text are mutually exclusive.
  CONSTRAINT aml_sow_entry_amount_xor_range
    CHECK (NOT (exact_amount IS NOT NULL AND amount_range_text IS NOT NULL)),

  -- When exact_amount is present, currency must also be present and non-blank.
  CONSTRAINT aml_sow_entry_currency_required_with_exact
    CHECK (exact_amount IS NULL OR (currency IS NOT NULL AND length(trim(currency)) > 0))
);

-- Exactly one active version per (firm, assessment, entry_key).
-- Partial index: retired (superseded) entries do not consume the active slot.
CREATE UNIQUE INDEX uq_aml_sow_entry_active
  ON public.aml_sow_entries (firm_id, aml_assessment_id, entry_key)
  WHERE superseded_at IS NULL;

CREATE INDEX aml_sow_entries_firm_assessment_idx
  ON public.aml_sow_entries (firm_id, aml_assessment_id, created_at DESC);

CREATE INDEX aml_sow_entries_entry_key_idx
  ON public.aml_sow_entries (firm_id, entry_key);

COMMENT ON TABLE public.aml_sow_entries IS
  'Human-recorded Source of Wealth entries. Append-only with supersession. '
  'entry_key is stable across versions. SENSITIVE: narrative, amounts, currency. '
  'Never copy narrative, amounts, or source_category_text to audit_events or logs.';

COMMENT ON COLUMN public.aml_sow_entries.narrative IS
  '⚠ SENSITIVE. Never copy to audit/security logs.';
COMMENT ON COLUMN public.aml_sow_entries.exact_amount IS
  '⚠ SENSITIVE. Never copy to audit/security logs.';
COMMENT ON COLUMN public.aml_sow_entries.amount_range_text IS
  '⚠ SENSITIVE. Never copy to audit/security logs.';
COMMENT ON COLUMN public.aml_sow_entries.currency IS
  '⚠ SENSITIVE. Never copy to audit/security logs.';
COMMENT ON COLUMN public.aml_sow_entries.source_category_text IS
  '⚠ SENSITIVE. Never copy to audit/security logs.';

-- RLS
ALTER TABLE public.aml_sow_entries ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.aml_sow_entries FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.aml_sow_entries
  FROM authenticated, service_role;
GRANT SELECT ON public.aml_sow_entries TO authenticated, service_role;

CREATE POLICY aml_sow_entries_aal2
  ON public.aml_sow_entries
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT (auth.jwt() -> 'aal')::text) = '"aal2"');

CREATE POLICY aml_sow_entries_select
  ON public.aml_sow_entries
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
       WHERE p.id = auth.uid() AND p.is_active = true
    )
  );


-- ============================================================
-- SECTION 2 — public.aml_sof_entries
-- ============================================================
--
-- Human-recorded Source of Funds entries.
-- Same lifecycle, security, and supersession model as aml_sow_entries.
-- Kept as a SEPARATE table — NOT combined with SOW.
--
-- SENSITIVE: same fields as aml_sow_entries.

CREATE TABLE public.aml_sof_entries (
  id                    UUID         PRIMARY KEY DEFAULT gen_random_uuid(),

  firm_id               UUID         NOT NULL REFERENCES public.firms(id)           ON DELETE RESTRICT,
  case_id               UUID         NOT NULL REFERENCES public.cases(id)           ON DELETE RESTRICT,
  aml_assessment_id     UUID         NOT NULL REFERENCES public.aml_assessments(id) ON DELETE RESTRICT,

  entry_key             UUID         NOT NULL,

  source_category_text  TEXT         NULL,

  narrative             TEXT         NOT NULL,

  exact_amount          NUMERIC      NULL,
  amount_range_text     TEXT         NULL,
  currency              TEXT         NULL,

  corroboration_status  TEXT         NOT NULL
    CHECK (corroboration_status IN (
      'PENDING', 'PARTIALLY_CORROBORATED', 'CORROBORATED',
      'CONTRADICTED', 'INSUFFICIENT_EVIDENCE'
    )),

  recorded_by           UUID         NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  recorded_at           TIMESTAMPTZ  NOT NULL DEFAULT now(),

  superseded_at         TIMESTAMPTZ  NULL,
  superseded_by         UUID         NULL REFERENCES public.aml_sof_entries(id) ON DELETE RESTRICT,

  created_at            TIMESTAMPTZ  NOT NULL DEFAULT now(),

  CONSTRAINT aml_sof_entry_narrative_nonempty
    CHECK (length(trim(narrative)) > 0),

  CONSTRAINT aml_sof_entry_exact_amount_nonnegative
    CHECK (exact_amount IS NULL OR exact_amount >= 0),

  CONSTRAINT aml_sof_entry_amount_xor_range
    CHECK (NOT (exact_amount IS NOT NULL AND amount_range_text IS NOT NULL)),

  CONSTRAINT aml_sof_entry_currency_required_with_exact
    CHECK (exact_amount IS NULL OR (currency IS NOT NULL AND length(trim(currency)) > 0))
);

CREATE UNIQUE INDEX uq_aml_sof_entry_active
  ON public.aml_sof_entries (firm_id, aml_assessment_id, entry_key)
  WHERE superseded_at IS NULL;

CREATE INDEX aml_sof_entries_firm_assessment_idx
  ON public.aml_sof_entries (firm_id, aml_assessment_id, created_at DESC);

CREATE INDEX aml_sof_entries_entry_key_idx
  ON public.aml_sof_entries (firm_id, entry_key);

COMMENT ON TABLE public.aml_sof_entries IS
  'Human-recorded Source of Funds entries. Append-only with supersession. '
  'entry_key is stable across versions. SENSITIVE: narrative, amounts, currency. '
  'Never copy narrative, amounts, or source_category_text to audit_events or logs. '
  'Separate table from aml_sow_entries — not combined.';

COMMENT ON COLUMN public.aml_sof_entries.narrative IS
  '⚠ SENSITIVE. Never copy to audit/security logs.';
COMMENT ON COLUMN public.aml_sof_entries.exact_amount IS
  '⚠ SENSITIVE. Never copy to audit/security logs.';
COMMENT ON COLUMN public.aml_sof_entries.amount_range_text IS
  '⚠ SENSITIVE. Never copy to audit/security logs.';
COMMENT ON COLUMN public.aml_sof_entries.currency IS
  '⚠ SENSITIVE. Never copy to audit/security logs.';
COMMENT ON COLUMN public.aml_sof_entries.source_category_text IS
  '⚠ SENSITIVE. Never copy to audit/security logs.';

-- RLS
ALTER TABLE public.aml_sof_entries ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.aml_sof_entries FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.aml_sof_entries
  FROM authenticated, service_role;
GRANT SELECT ON public.aml_sof_entries TO authenticated, service_role;

CREATE POLICY aml_sof_entries_aal2
  ON public.aml_sof_entries
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT (auth.jwt() -> 'aal')::text) = '"aal2"');

CREATE POLICY aml_sof_entries_select
  ON public.aml_sof_entries
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
       WHERE p.id = auth.uid() AND p.is_active = true
    )
  );


-- ============================================================
-- SECTION 3 — public.aml_evidence_links
-- ============================================================
--
-- Links exactly one AML anchor to exactly one evidence source.
--
-- ANCHORS (exactly one non-null):
--   aml_response_id     → public.aml_responses
--   aml_sow_entry_id    → public.aml_sow_entries
--   aml_sof_entry_id    → public.aml_sof_entries
--
-- SOURCES (exactly one non-null):
--   source_document_id              → public.documents
--   source_kyc_evidence_fact_id     → public.kyc_evidence_facts
--   source_pi_financial_evidence_id → public.pi_financial_evidence
--
-- DESIGN DECISIONS:
--   • Explicit nullable FKs — NOT polymorphic anchor_type + anchor_id.
--   • DB CHECK constraints enforce exactly-one-anchor and exactly-one-source.
--   • 9 partial unique indexes (3 anchors × 3 sources, WHERE removed_at IS NULL)
--     prevent active duplicate links.
--   • Soft-delete via removed_at/removed_by preserves historical links.
--   • Removed links do NOT block later legitimate re-linking.
--   • fn_link_aml_evidence validates KYC and PI source currentness at link time.
--   • Historical links whose source later becomes superseded remain in the table
--     but downstream readiness queries can detect the source is no longer current.
--   • NEVER copy source values/content or notes to audit_events.

CREATE TABLE public.aml_evidence_links (
  id                              UUID         PRIMARY KEY DEFAULT gen_random_uuid(),

  firm_id                         UUID         NOT NULL REFERENCES public.firms(id)               ON DELETE RESTRICT,
  aml_assessment_id               UUID         NOT NULL REFERENCES public.aml_assessments(id)     ON DELETE RESTRICT,

  -- ── AML ANCHORS — exactly one must be non-null ────────────────────────────
  aml_response_id                 UUID         NULL REFERENCES public.aml_responses(id)           ON DELETE RESTRICT,
  aml_sow_entry_id                UUID         NULL REFERENCES public.aml_sow_entries(id)         ON DELETE RESTRICT,
  aml_sof_entry_id                UUID         NULL REFERENCES public.aml_sof_entries(id)         ON DELETE RESTRICT,

  -- ── EVIDENCE SOURCES — exactly one must be non-null ──────────────────────
  source_document_id              UUID         NULL REFERENCES public.documents(id)               ON DELETE RESTRICT,
  source_kyc_evidence_fact_id     UUID         NULL REFERENCES public.kyc_evidence_facts(id)      ON DELETE RESTRICT,
  source_pi_financial_evidence_id UUID         NULL REFERENCES public.pi_financial_evidence(id)   ON DELETE RESTRICT,

  link_purpose_code               TEXT         NOT NULL,
  notes                           TEXT         NULL,   -- ⚠ SENSITIVE — NEVER log to audit

  created_by                      UUID         NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at                      TIMESTAMPTZ  NOT NULL DEFAULT now(),

  removed_at                      TIMESTAMPTZ  NULL,
  removed_by                      UUID         NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,

  -- Exactly one AML anchor must be non-null.
  CONSTRAINT aml_evidence_links_exactly_one_anchor CHECK (
    (CASE WHEN aml_response_id  IS NOT NULL THEN 1 ELSE 0 END +
     CASE WHEN aml_sow_entry_id IS NOT NULL THEN 1 ELSE 0 END +
     CASE WHEN aml_sof_entry_id IS NOT NULL THEN 1 ELSE 0 END) = 1
  ),

  -- Exactly one evidence source must be non-null.
  CONSTRAINT aml_evidence_links_exactly_one_source CHECK (
    (CASE WHEN source_document_id              IS NOT NULL THEN 1 ELSE 0 END +
     CASE WHEN source_kyc_evidence_fact_id     IS NOT NULL THEN 1 ELSE 0 END +
     CASE WHEN source_pi_financial_evidence_id IS NOT NULL THEN 1 ELSE 0 END) = 1
  ),

  -- link_purpose_code must not be blank.
  CONSTRAINT aml_evidence_links_purpose_nonempty
    CHECK (length(trim(link_purpose_code)) > 0)
);

-- ── 9 active-duplicate-prevention partial unique indexes ─────────────────────
-- (3 AML anchor types) × (3 evidence source types) = 9 combinations.
-- Partial predicate: WHERE removed_at IS NULL — removed links do not block re-linking.

-- Anchor: aml_response_id × Source: document
CREATE UNIQUE INDEX uq_aml_evlink_response_document
  ON public.aml_evidence_links (aml_response_id, source_document_id)
  WHERE removed_at IS NULL
    AND aml_response_id    IS NOT NULL
    AND source_document_id IS NOT NULL;

-- Anchor: aml_response_id × Source: KYC fact
CREATE UNIQUE INDEX uq_aml_evlink_response_kyc
  ON public.aml_evidence_links (aml_response_id, source_kyc_evidence_fact_id)
  WHERE removed_at IS NULL
    AND aml_response_id             IS NOT NULL
    AND source_kyc_evidence_fact_id IS NOT NULL;

-- Anchor: aml_response_id × Source: PI evidence
CREATE UNIQUE INDEX uq_aml_evlink_response_pi
  ON public.aml_evidence_links (aml_response_id, source_pi_financial_evidence_id)
  WHERE removed_at IS NULL
    AND aml_response_id                  IS NOT NULL
    AND source_pi_financial_evidence_id  IS NOT NULL;

-- Anchor: aml_sow_entry_id × Source: document
CREATE UNIQUE INDEX uq_aml_evlink_sow_document
  ON public.aml_evidence_links (aml_sow_entry_id, source_document_id)
  WHERE removed_at IS NULL
    AND aml_sow_entry_id   IS NOT NULL
    AND source_document_id IS NOT NULL;

-- Anchor: aml_sow_entry_id × Source: KYC fact
CREATE UNIQUE INDEX uq_aml_evlink_sow_kyc
  ON public.aml_evidence_links (aml_sow_entry_id, source_kyc_evidence_fact_id)
  WHERE removed_at IS NULL
    AND aml_sow_entry_id            IS NOT NULL
    AND source_kyc_evidence_fact_id IS NOT NULL;

-- Anchor: aml_sow_entry_id × Source: PI evidence
CREATE UNIQUE INDEX uq_aml_evlink_sow_pi
  ON public.aml_evidence_links (aml_sow_entry_id, source_pi_financial_evidence_id)
  WHERE removed_at IS NULL
    AND aml_sow_entry_id                 IS NOT NULL
    AND source_pi_financial_evidence_id  IS NOT NULL;

-- Anchor: aml_sof_entry_id × Source: document
CREATE UNIQUE INDEX uq_aml_evlink_sof_document
  ON public.aml_evidence_links (aml_sof_entry_id, source_document_id)
  WHERE removed_at IS NULL
    AND aml_sof_entry_id   IS NOT NULL
    AND source_document_id IS NOT NULL;

-- Anchor: aml_sof_entry_id × Source: KYC fact
CREATE UNIQUE INDEX uq_aml_evlink_sof_kyc
  ON public.aml_evidence_links (aml_sof_entry_id, source_kyc_evidence_fact_id)
  WHERE removed_at IS NULL
    AND aml_sof_entry_id            IS NOT NULL
    AND source_kyc_evidence_fact_id IS NOT NULL;

-- Anchor: aml_sof_entry_id × Source: PI evidence
CREATE UNIQUE INDEX uq_aml_evlink_sof_pi
  ON public.aml_evidence_links (aml_sof_entry_id, source_pi_financial_evidence_id)
  WHERE removed_at IS NULL
    AND aml_sof_entry_id                 IS NOT NULL
    AND source_pi_financial_evidence_id  IS NOT NULL;

-- General lookup index (active links by assessment)
CREATE INDEX aml_evidence_links_assessment_active_idx
  ON public.aml_evidence_links (firm_id, aml_assessment_id)
  WHERE removed_at IS NULL;

COMMENT ON TABLE public.aml_evidence_links IS
  'Links one AML anchor (response/SOW/SOF) to one evidence source (document/KYC/PI). '
  'Exactly one anchor and one source must be non-null. Soft-deleted via removed_at. '
  'notes field is SENSITIVE — never log to audit_events.';

COMMENT ON COLUMN public.aml_evidence_links.notes IS
  '⚠ SENSITIVE. Never copy to audit/security logs.';

-- RLS
ALTER TABLE public.aml_evidence_links ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.aml_evidence_links FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.aml_evidence_links
  FROM authenticated, service_role;
GRANT SELECT ON public.aml_evidence_links TO authenticated, service_role;

CREATE POLICY aml_evidence_links_aal2
  ON public.aml_evidence_links
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT (auth.jwt() -> 'aal')::text) = '"aal2"');

CREATE POLICY aml_evidence_links_select
  ON public.aml_evidence_links
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
       WHERE p.id = auth.uid() AND p.is_active = true
    )
  );


-- ============================================================
-- SECTION 4 — public.aml_cdd_requirement_config
-- ============================================================
--
-- Firm- and questionnaire-version-specific CDD requirement configuration.
-- Linked to aml_risk_category_config (existing Phase 3D-1 table) to avoid
-- duplicating risk_level/cdd_requirement fields.
--
-- This is CONFIGURATION ONLY — no per-assessment completion state.
-- Per-assessment CDD follow-up instances belong to Migration 021,
-- which will consume this config after human risk determination is implemented.
--
-- Source: TAML AML/CFT Policy and Procedures, Annex D, March 2023, pages 119–120.
-- Content must be validated by TAML Compliance before production use.

CREATE TABLE public.aml_cdd_requirement_config (
  id                       UUID         PRIMARY KEY DEFAULT gen_random_uuid(),

  firm_id                  UUID         NOT NULL REFERENCES public.firms(id)                      ON DELETE RESTRICT,
  questionnaire_version_id UUID         NOT NULL REFERENCES public.aml_questionnaire_versions(id) ON DELETE RESTRICT,

  -- FK to the risk category this requirement belongs to.
  -- Derive risk_level and cdd_requirement via JOIN; not duplicated here.
  risk_category_config_id  UUID         NOT NULL REFERENCES public.aml_risk_category_config(id)  ON DELETE RESTRICT,

  requirement_code         TEXT         NOT NULL,
  requirement_label        TEXT         NOT NULL,

  requirement_mode         TEXT         NOT NULL
    CHECK (requirement_mode IN ('REQUIRED', 'CONDITIONAL', 'OPTIONAL')),

  client_applicability     TEXT         NOT NULL
    CHECK (client_applicability IN ('ALL', 'CORPORATE_PARTNERSHIP_TRUST')),

  -- Populated only when requirement_mode = 'CONDITIONAL'.
  -- Machine-readable trigger condition. NULL = unconditionally applicable.
  condition_code           TEXT         NULL,

  sort_order               INT          NOT NULL DEFAULT 0,

  -- Source page in TAML AML/CFT Policy document.
  source_page              INT          NOT NULL,
  source_note              TEXT         NULL,

  is_active                BOOLEAN      NOT NULL DEFAULT true,
  created_at               TIMESTAMPTZ  NOT NULL DEFAULT now(),

  UNIQUE (firm_id, questionnaire_version_id, requirement_code)
);

CREATE INDEX aml_cdd_requirement_config_firm_version_idx
  ON public.aml_cdd_requirement_config (firm_id, questionnaire_version_id, sort_order)
  WHERE is_active = true;

COMMENT ON TABLE public.aml_cdd_requirement_config IS
  'Firm/version CDD requirement configuration from TAML AML/CFT Policy Annex D. '
  'Configuration only — no per-assessment completion instances here. '
  'Per-assessment CDD follow-up state is deferred to Migration 021.';

-- RLS
ALTER TABLE public.aml_cdd_requirement_config ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.aml_cdd_requirement_config FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.aml_cdd_requirement_config
  FROM authenticated, service_role;
GRANT SELECT ON public.aml_cdd_requirement_config TO authenticated, service_role;

CREATE POLICY aml_cdd_requirement_config_aal2
  ON public.aml_cdd_requirement_config
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT (auth.jwt() -> 'aal')::text) = '"aal2"');

CREATE POLICY aml_cdd_requirement_config_select
  ON public.aml_cdd_requirement_config
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
       WHERE p.id = auth.uid() AND p.is_active = true
    )
  );


-- ============================================================
-- SECTION 5 — public.aml_cdd_requirement_options
-- ============================================================
--
-- Nested sub-options under specific top-level CDD requirements.
-- Represents the source-printed nested items (checkboxes/options)
-- from the TAML policy document, kept as clean sub-items rather
-- than encoded into the requirement_label.
--
-- Seeded with exactly 9 options (H1×3, H9×3, M1×3).
-- Do NOT invent options beyond those confirmed in the source.

CREATE TABLE public.aml_cdd_requirement_options (
  id                        UUID         PRIMARY KEY DEFAULT gen_random_uuid(),

  firm_id                   UUID         NOT NULL REFERENCES public.firms(id)                         ON DELETE RESTRICT,
  cdd_requirement_config_id UUID         NOT NULL REFERENCES public.aml_cdd_requirement_config(id)    ON DELETE RESTRICT,

  option_code               TEXT         NOT NULL,
  option_label              TEXT         NOT NULL,

  sort_order                INT          NOT NULL DEFAULT 0,
  is_active                 BOOLEAN      NOT NULL DEFAULT true,
  created_at                TIMESTAMPTZ  NOT NULL DEFAULT now(),

  UNIQUE (firm_id, cdd_requirement_config_id, option_code)
);

CREATE INDEX aml_cdd_requirement_options_config_idx
  ON public.aml_cdd_requirement_options (cdd_requirement_config_id)
  WHERE is_active = true;

COMMENT ON TABLE public.aml_cdd_requirement_options IS
  'Nested source-printed options under top-level CDD requirements. '
  'Seeded with exactly 9 options from TAML AML/CFT Policy Annex D (H1×3, H9×3, M1×3).';

-- RLS
ALTER TABLE public.aml_cdd_requirement_options ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.aml_cdd_requirement_options FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.aml_cdd_requirement_options
  FROM authenticated, service_role;
GRANT SELECT ON public.aml_cdd_requirement_options TO authenticated, service_role;

CREATE POLICY aml_cdd_requirement_options_aal2
  ON public.aml_cdd_requirement_options
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT (auth.jwt() -> 'aal')::text) = '"aal2"');

CREATE POLICY aml_cdd_requirement_options_select
  ON public.aml_cdd_requirement_options
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
       WHERE p.id = auth.uid() AND p.is_active = true
    )
  );


-- ============================================================
-- SECTION 6 — fn_save_aml_sow_entry (SECURITY DEFINER)
-- ============================================================
--
-- Creates a new logical SOW source (p_entry_key IS NULL) or
-- supersedes an existing active entry (p_entry_key = prior entry_key).
--
-- Uses the Migration-019-safe three-step supersession pattern:
--   Step C: UPDATE old → superseded_at=now(), superseded_by=NULL
--   Step D: INSERT new row with id=v_new_id
--   Step E: UPDATE old → superseded_by=v_new_id
--
-- AUTHORITY: ADMIN and COMPLIANCE_OFFICER only.
-- AI must not call this RPC for AI-generated conclusions.
-- RM/VIEWER may read through RLS SELECT; cannot write.

CREATE OR REPLACE FUNCTION public.fn_save_aml_sow_entry(
  p_case_id               UUID,
  p_aml_assessment_id     UUID,
  p_entry_key             UUID,         -- NULL = new logical source; non-NULL = supersede existing
  p_narrative             TEXT,
  p_corroboration_status  TEXT,
  p_source_category_text  TEXT     DEFAULT NULL,
  p_exact_amount          NUMERIC  DEFAULT NULL,
  p_amount_range_text     TEXT     DEFAULT NULL,
  p_currency              TEXT     DEFAULT NULL
)
  RETURNS UUID
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_profile    RECORD;
  v_assessment RECORD;
  v_new_id     UUID;
  v_old_id     UUID;
  v_entry_key  UUID;
BEGIN
  -- ── 1. Auth: profile must exist and be active ─────────────────────────────
  SELECT p.id, p.firm_id, p.role, p.is_active
    INTO v_profile
    FROM public.profiles p
   WHERE p.id = auth.uid() AND p.is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_save_aml_sow_entry: not authenticated or profile inactive';
  END IF;

  -- ── 2. AAL2 ───────────────────────────────────────────────────────────────
  IF (SELECT (auth.jwt() -> 'aal')::text) IS DISTINCT FROM '"aal2"' THEN
    RAISE EXCEPTION 'fn_save_aml_sow_entry: AAL2 MFA required';
  END IF;

  -- ── 3. Role: ADMIN or COMPLIANCE_OFFICER only ─────────────────────────────
  IF v_profile.role NOT IN ('ADMIN', 'COMPLIANCE_OFFICER') THEN
    RAISE EXCEPTION 'fn_save_aml_sow_entry: ADMIN or COMPLIANCE_OFFICER role required';
  END IF;

  -- ── 4. Validate corroboration_status ─────────────────────────────────────
  IF p_corroboration_status NOT IN (
    'PENDING', 'PARTIALLY_CORROBORATED', 'CORROBORATED',
    'CONTRADICTED', 'INSUFFICIENT_EVIDENCE'
  ) THEN
    RAISE EXCEPTION 'fn_save_aml_sow_entry: invalid corroboration_status ''%''',
      p_corroboration_status;
  END IF;

  -- ── 5. Validate narrative is non-blank ───────────────────────────────────
  IF p_narrative IS NULL OR length(trim(p_narrative)) = 0 THEN
    RAISE EXCEPTION 'fn_save_aml_sow_entry: narrative must not be blank';
  END IF;

  -- ── 6. Validate amount constraints ───────────────────────────────────────
  IF p_exact_amount IS NOT NULL AND p_amount_range_text IS NOT NULL THEN
    RAISE EXCEPTION 'fn_save_aml_sow_entry: exact_amount and amount_range_text are mutually exclusive';
  END IF;
  IF p_exact_amount IS NOT NULL AND p_exact_amount < 0 THEN
    RAISE EXCEPTION 'fn_save_aml_sow_entry: exact_amount must be >= 0';
  END IF;
  IF p_exact_amount IS NOT NULL
     AND (p_currency IS NULL OR length(trim(p_currency)) = 0)
  THEN
    RAISE EXCEPTION 'fn_save_aml_sow_entry: currency is required when exact_amount is provided';
  END IF;

  -- ── 7. Advisory lock: (firm × assessment) ────────────────────────────────
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'AML_SOW_ENTRY:' || v_profile.firm_id::text || ':' || p_aml_assessment_id::text,
      0
    )
  );

  -- ── 8. Validate assessment (active, same firm, same case) ─────────────────
  SELECT id, firm_id, case_id, superseded_at
    INTO v_assessment
    FROM public.aml_assessments
   WHERE id      = p_aml_assessment_id
     AND firm_id = v_profile.firm_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_save_aml_sow_entry: assessment not found or belongs to different firm';
  END IF;
  IF v_assessment.superseded_at IS NOT NULL THEN
    RAISE EXCEPTION 'fn_save_aml_sow_entry: assessment is superseded; cannot save SOW entry to a superseded assessment';
  END IF;
  IF v_assessment.case_id <> p_case_id THEN
    RAISE EXCEPTION 'fn_save_aml_sow_entry: p_case_id does not match the assessment''s case';
  END IF;

  -- ── 9. Resolve entry_key; find existing active entry if superseding ───────
  v_new_id := gen_random_uuid();

  IF p_entry_key IS NULL THEN
    -- New logical SOW source: generate a fresh entry_key.
    v_entry_key := gen_random_uuid();
    -- v_old_id remains NULL — no existing entry to supersede.
  ELSE
    v_entry_key := p_entry_key;
    -- Find existing active entry with this entry_key (may not exist if key is new to this assessment).
    SELECT id INTO v_old_id
      FROM public.aml_sow_entries
     WHERE firm_id           = v_profile.firm_id
       AND aml_assessment_id = p_aml_assessment_id
       AND entry_key         = v_entry_key
       AND superseded_at     IS NULL;
    -- NOT FOUND is acceptable: entry_key may be fresh for this assessment.
  END IF;

  -- ── 10. Step C: Deactivate existing active entry; defer superseded_by ─────
  IF v_old_id IS NOT NULL THEN
    UPDATE public.aml_sow_entries
       SET superseded_at = now(),
           superseded_by = NULL      -- back-filled in Step E after INSERT
     WHERE id = v_old_id;
  END IF;

  -- ── 11. Step D: Insert new entry ──────────────────────────────────────────
  INSERT INTO public.aml_sow_entries (
    id,
    firm_id, case_id, aml_assessment_id,
    entry_key,
    source_category_text,
    narrative,
    exact_amount, amount_range_text, currency,
    corroboration_status,
    recorded_by, recorded_at
  ) VALUES (
    v_new_id,
    v_profile.firm_id, p_case_id, p_aml_assessment_id,
    v_entry_key,
    p_source_category_text,
    p_narrative,
    p_exact_amount, p_amount_range_text, p_currency,
    p_corroboration_status,
    auth.uid(), now()
  );

  -- ── 12. Step E: Back-fill superseded_by on old entry ─────────────────────
  -- New row exists now; self-referencing FK is satisfiable.
  IF v_old_id IS NOT NULL THEN
    UPDATE public.aml_sow_entries
       SET superseded_by = v_new_id
     WHERE id = v_old_id;
  END IF;

  -- ── 13. Audit event — metadata only; no sensitive content ─────────────────
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type,
    entity_type, entity_id,
    description, new_value
  ) VALUES (
    v_profile.firm_id, p_case_id, auth.uid(),
    'AML_SOW_ENTRY_SAVED',
    'AML_SOW_ENTRY', v_new_id::TEXT,
    'AML SOW entry saved',
    jsonb_build_object(
      'sow_entry_id',         v_new_id,
      'assessment_id',        p_aml_assessment_id,
      'entry_key',            v_entry_key,
      'action',               CASE WHEN v_old_id IS NOT NULL THEN 'SUPERSEDED' ELSE 'CREATED' END,
      'corroboration_status', p_corroboration_status
      -- narrative, exact_amount, amount_range_text, currency, source_category_text:
      -- NEVER included — sensitive client data.
    )
  );

  RETURN v_new_id;
END;
$$;

REVOKE EXECUTE
  ON FUNCTION public.fn_save_aml_sow_entry(UUID, UUID, UUID, TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE
  ON FUNCTION public.fn_save_aml_sow_entry(UUID, UUID, UUID, TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT)
  TO authenticated;


-- ============================================================
-- SECTION 7 — fn_save_aml_sof_entry (SECURITY DEFINER)
-- ============================================================
--
-- Same authority, lifecycle, and supersession model as fn_save_aml_sow_entry.
-- Operates on aml_sof_entries (separate table from aml_sow_entries).

CREATE OR REPLACE FUNCTION public.fn_save_aml_sof_entry(
  p_case_id               UUID,
  p_aml_assessment_id     UUID,
  p_entry_key             UUID,         -- NULL = new logical source; non-NULL = supersede existing
  p_narrative             TEXT,
  p_corroboration_status  TEXT,
  p_source_category_text  TEXT     DEFAULT NULL,
  p_exact_amount          NUMERIC  DEFAULT NULL,
  p_amount_range_text     TEXT     DEFAULT NULL,
  p_currency              TEXT     DEFAULT NULL
)
  RETURNS UUID
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_profile    RECORD;
  v_assessment RECORD;
  v_new_id     UUID;
  v_old_id     UUID;
  v_entry_key  UUID;
BEGIN
  -- ── 1. Auth: profile must exist and be active ─────────────────────────────
  SELECT p.id, p.firm_id, p.role, p.is_active
    INTO v_profile
    FROM public.profiles p
   WHERE p.id = auth.uid() AND p.is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_save_aml_sof_entry: not authenticated or profile inactive';
  END IF;

  -- ── 2. AAL2 ───────────────────────────────────────────────────────────────
  IF (SELECT (auth.jwt() -> 'aal')::text) IS DISTINCT FROM '"aal2"' THEN
    RAISE EXCEPTION 'fn_save_aml_sof_entry: AAL2 MFA required';
  END IF;

  -- ── 3. Role: ADMIN or COMPLIANCE_OFFICER only ─────────────────────────────
  IF v_profile.role NOT IN ('ADMIN', 'COMPLIANCE_OFFICER') THEN
    RAISE EXCEPTION 'fn_save_aml_sof_entry: ADMIN or COMPLIANCE_OFFICER role required';
  END IF;

  -- ── 4. Validate corroboration_status ─────────────────────────────────────
  IF p_corroboration_status NOT IN (
    'PENDING', 'PARTIALLY_CORROBORATED', 'CORROBORATED',
    'CONTRADICTED', 'INSUFFICIENT_EVIDENCE'
  ) THEN
    RAISE EXCEPTION 'fn_save_aml_sof_entry: invalid corroboration_status ''%''',
      p_corroboration_status;
  END IF;

  -- ── 5. Validate narrative is non-blank ───────────────────────────────────
  IF p_narrative IS NULL OR length(trim(p_narrative)) = 0 THEN
    RAISE EXCEPTION 'fn_save_aml_sof_entry: narrative must not be blank';
  END IF;

  -- ── 6. Validate amount constraints ───────────────────────────────────────
  IF p_exact_amount IS NOT NULL AND p_amount_range_text IS NOT NULL THEN
    RAISE EXCEPTION 'fn_save_aml_sof_entry: exact_amount and amount_range_text are mutually exclusive';
  END IF;
  IF p_exact_amount IS NOT NULL AND p_exact_amount < 0 THEN
    RAISE EXCEPTION 'fn_save_aml_sof_entry: exact_amount must be >= 0';
  END IF;
  IF p_exact_amount IS NOT NULL
     AND (p_currency IS NULL OR length(trim(p_currency)) = 0)
  THEN
    RAISE EXCEPTION 'fn_save_aml_sof_entry: currency is required when exact_amount is provided';
  END IF;

  -- ── 7. Advisory lock: (firm × assessment) ────────────────────────────────
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'AML_SOF_ENTRY:' || v_profile.firm_id::text || ':' || p_aml_assessment_id::text,
      0
    )
  );

  -- ── 8. Validate assessment (active, same firm, same case) ─────────────────
  SELECT id, firm_id, case_id, superseded_at
    INTO v_assessment
    FROM public.aml_assessments
   WHERE id      = p_aml_assessment_id
     AND firm_id = v_profile.firm_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_save_aml_sof_entry: assessment not found or belongs to different firm';
  END IF;
  IF v_assessment.superseded_at IS NOT NULL THEN
    RAISE EXCEPTION 'fn_save_aml_sof_entry: assessment is superseded; cannot save SOF entry to a superseded assessment';
  END IF;
  IF v_assessment.case_id <> p_case_id THEN
    RAISE EXCEPTION 'fn_save_aml_sof_entry: p_case_id does not match the assessment''s case';
  END IF;

  -- ── 9. Resolve entry_key; find existing active entry if superseding ───────
  v_new_id := gen_random_uuid();

  IF p_entry_key IS NULL THEN
    v_entry_key := gen_random_uuid();
  ELSE
    v_entry_key := p_entry_key;
    SELECT id INTO v_old_id
      FROM public.aml_sof_entries
     WHERE firm_id           = v_profile.firm_id
       AND aml_assessment_id = p_aml_assessment_id
       AND entry_key         = v_entry_key
       AND superseded_at     IS NULL;
  END IF;

  -- ── 10. Step C: Deactivate existing active entry; defer superseded_by ─────
  IF v_old_id IS NOT NULL THEN
    UPDATE public.aml_sof_entries
       SET superseded_at = now(),
           superseded_by = NULL      -- back-filled in Step E after INSERT
     WHERE id = v_old_id;
  END IF;

  -- ── 11. Step D: Insert new entry ──────────────────────────────────────────
  INSERT INTO public.aml_sof_entries (
    id,
    firm_id, case_id, aml_assessment_id,
    entry_key,
    source_category_text,
    narrative,
    exact_amount, amount_range_text, currency,
    corroboration_status,
    recorded_by, recorded_at
  ) VALUES (
    v_new_id,
    v_profile.firm_id, p_case_id, p_aml_assessment_id,
    v_entry_key,
    p_source_category_text,
    p_narrative,
    p_exact_amount, p_amount_range_text, p_currency,
    p_corroboration_status,
    auth.uid(), now()
  );

  -- ── 12. Step E: Back-fill superseded_by on old entry ─────────────────────
  IF v_old_id IS NOT NULL THEN
    UPDATE public.aml_sof_entries
       SET superseded_by = v_new_id
     WHERE id = v_old_id;
  END IF;

  -- ── 13. Audit event — metadata only; no sensitive content ─────────────────
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type,
    entity_type, entity_id,
    description, new_value
  ) VALUES (
    v_profile.firm_id, p_case_id, auth.uid(),
    'AML_SOF_ENTRY_SAVED',
    'AML_SOF_ENTRY', v_new_id::TEXT,
    'AML SOF entry saved',
    jsonb_build_object(
      'sof_entry_id',         v_new_id,
      'assessment_id',        p_aml_assessment_id,
      'entry_key',            v_entry_key,
      'action',               CASE WHEN v_old_id IS NOT NULL THEN 'SUPERSEDED' ELSE 'CREATED' END,
      'corroboration_status', p_corroboration_status
      -- narrative, exact_amount, amount_range_text, currency, source_category_text:
      -- NEVER included — sensitive client data.
    )
  );

  RETURN v_new_id;
END;
$$;

REVOKE EXECUTE
  ON FUNCTION public.fn_save_aml_sof_entry(UUID, UUID, UUID, TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE
  ON FUNCTION public.fn_save_aml_sof_entry(UUID, UUID, UUID, TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT)
  TO authenticated;


-- ============================================================
-- SECTION 8 — fn_link_aml_evidence (SECURITY DEFINER)
-- ============================================================
--
-- Links exactly one AML anchor to exactly one evidence source,
-- after strict tenant, assessment, case, and currentness validation.
--
-- Currentness validation (fail-closed):
--   KYC evidence: source_extraction_id must equal the max-version
--     extraction for source_document_id (Phase 3A currentness model).
--   PI evidence:  source_extraction_id must equal the max-version
--     extraction for source_document_id (Phase 3C-1 currentness model).
--   Document: status must not be 'Rejected' (usable document).
--
-- A link records provenance at creation time. It does NOT freeze
-- the source as perpetually current. If a linked KYC/PI source is
-- later superseded by a new extraction, the historical link is retained
-- but downstream readiness queries can detect the source is no longer current.
--
-- Notes field is NEVER included in audit_events — it is sensitive.

CREATE OR REPLACE FUNCTION public.fn_link_aml_evidence(
  p_aml_assessment_id               UUID,
  p_link_purpose_code               TEXT,
  -- Exactly one anchor parameter must be non-NULL:
  p_aml_response_id                 UUID     DEFAULT NULL,
  p_aml_sow_entry_id                UUID     DEFAULT NULL,
  p_aml_sof_entry_id                UUID     DEFAULT NULL,
  -- Exactly one source parameter must be non-NULL:
  p_source_document_id              UUID     DEFAULT NULL,
  p_source_kyc_evidence_fact_id     UUID     DEFAULT NULL,
  p_source_pi_financial_evidence_id UUID     DEFAULT NULL,
  p_notes                           TEXT     DEFAULT NULL
)
  RETURNS UUID
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_profile      RECORD;
  v_assessment   RECORD;
  v_anchor_count INT;
  v_source_count INT;
  v_new_id       UUID;
  v_anchor_type  TEXT;
  v_source_type  TEXT;
  v_doc          RECORD;
  v_kyc_fact     RECORD;
  v_pi_fact      RECORD;
BEGIN
  -- ── 1. Auth: profile must exist and be active ─────────────────────────────
  SELECT p.id, p.firm_id, p.role, p.is_active
    INTO v_profile
    FROM public.profiles p
   WHERE p.id = auth.uid() AND p.is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_link_aml_evidence: not authenticated or profile inactive';
  END IF;

  -- ── 2. AAL2 ───────────────────────────────────────────────────────────────
  IF (SELECT (auth.jwt() -> 'aal')::text) IS DISTINCT FROM '"aal2"' THEN
    RAISE EXCEPTION 'fn_link_aml_evidence: AAL2 MFA required';
  END IF;

  -- ── 3. Role: ADMIN or COMPLIANCE_OFFICER only ─────────────────────────────
  IF v_profile.role NOT IN ('ADMIN', 'COMPLIANCE_OFFICER') THEN
    RAISE EXCEPTION 'fn_link_aml_evidence: ADMIN or COMPLIANCE_OFFICER role required';
  END IF;

  -- ── 4. Validate link_purpose_code is non-blank ────────────────────────────
  IF p_link_purpose_code IS NULL OR length(trim(p_link_purpose_code)) = 0 THEN
    RAISE EXCEPTION 'fn_link_aml_evidence: link_purpose_code must not be blank';
  END IF;

  -- ── 5. Exactly one anchor must be provided ────────────────────────────────
  v_anchor_count :=
    (CASE WHEN p_aml_response_id  IS NOT NULL THEN 1 ELSE 0 END) +
    (CASE WHEN p_aml_sow_entry_id IS NOT NULL THEN 1 ELSE 0 END) +
    (CASE WHEN p_aml_sof_entry_id IS NOT NULL THEN 1 ELSE 0 END);

  IF v_anchor_count <> 1 THEN
    RAISE EXCEPTION 'fn_link_aml_evidence: exactly one AML anchor must be provided; got %',
      v_anchor_count;
  END IF;

  -- ── 6. Exactly one source must be provided ────────────────────────────────
  v_source_count :=
    (CASE WHEN p_source_document_id              IS NOT NULL THEN 1 ELSE 0 END) +
    (CASE WHEN p_source_kyc_evidence_fact_id     IS NOT NULL THEN 1 ELSE 0 END) +
    (CASE WHEN p_source_pi_financial_evidence_id IS NOT NULL THEN 1 ELSE 0 END);

  IF v_source_count <> 1 THEN
    RAISE EXCEPTION 'fn_link_aml_evidence: exactly one evidence source must be provided; got %',
      v_source_count;
  END IF;

  -- ── 7. Validate assessment (active, same firm) ────────────────────────────
  SELECT id, firm_id, case_id, superseded_at
    INTO v_assessment
    FROM public.aml_assessments
   WHERE id      = p_aml_assessment_id
     AND firm_id = v_profile.firm_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_link_aml_evidence: assessment not found or belongs to different firm';
  END IF;
  IF v_assessment.superseded_at IS NOT NULL THEN
    RAISE EXCEPTION 'fn_link_aml_evidence: assessment is superseded; cannot add evidence links';
  END IF;

  -- ── 8. Advisory lock: (firm × assessment) ────────────────────────────────
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'AML_EVIDENCE_LINK:' || v_profile.firm_id::text || ':' || p_aml_assessment_id::text,
      0
    )
  );

  -- ── 9. Validate anchor: same firm + same assessment + active ─────────────

  IF p_aml_response_id IS NOT NULL THEN
    v_anchor_type := 'AML_RESPONSE';
    IF NOT EXISTS (
      SELECT 1 FROM public.aml_responses r
       WHERE r.id                = p_aml_response_id
         AND r.firm_id           = v_profile.firm_id
         AND r.aml_assessment_id = p_aml_assessment_id
         AND r.superseded_at     IS NULL
    ) THEN
      RAISE EXCEPTION
        'fn_link_aml_evidence: AML response % not found for this firm/assessment or is superseded',
        p_aml_response_id;
    END IF;
  END IF;

  IF p_aml_sow_entry_id IS NOT NULL THEN
    v_anchor_type := 'AML_SOW_ENTRY';
    IF NOT EXISTS (
      SELECT 1 FROM public.aml_sow_entries sow
       WHERE sow.id                = p_aml_sow_entry_id
         AND sow.firm_id           = v_profile.firm_id
         AND sow.aml_assessment_id = p_aml_assessment_id
         AND sow.superseded_at     IS NULL
    ) THEN
      RAISE EXCEPTION
        'fn_link_aml_evidence: AML SOW entry % not found for this firm/assessment or is superseded',
        p_aml_sow_entry_id;
    END IF;
  END IF;

  IF p_aml_sof_entry_id IS NOT NULL THEN
    v_anchor_type := 'AML_SOF_ENTRY';
    IF NOT EXISTS (
      SELECT 1 FROM public.aml_sof_entries sof
       WHERE sof.id                = p_aml_sof_entry_id
         AND sof.firm_id           = v_profile.firm_id
         AND sof.aml_assessment_id = p_aml_assessment_id
         AND sof.superseded_at     IS NULL
    ) THEN
      RAISE EXCEPTION
        'fn_link_aml_evidence: AML SOF entry % not found for this firm/assessment or is superseded',
        p_aml_sof_entry_id;
    END IF;
  END IF;

  -- ── 10. Validate source: same firm + same case + currentness ──────────────

  -- Source option A: document
  IF p_source_document_id IS NOT NULL THEN
    v_source_type := 'DOCUMENT';

    SELECT d.firm_id, d.case_id, d.status
      INTO v_doc
      FROM public.documents d
     WHERE d.id = p_source_document_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'fn_link_aml_evidence: document % not found', p_source_document_id;
    END IF;
    IF v_doc.firm_id <> v_profile.firm_id THEN
      RAISE EXCEPTION 'fn_link_aml_evidence: document % belongs to a different firm',
        p_source_document_id;
    END IF;
    IF v_doc.case_id <> v_assessment.case_id THEN
      RAISE EXCEPTION 'fn_link_aml_evidence: document % belongs to a different case',
        p_source_document_id;
    END IF;
    -- Usability: Rejected documents cannot be used as evidence.
    -- Uploaded, Processing, and Verified are accepted (not yet fully processed ≠ unusable).
    IF v_doc.status = 'Rejected' THEN
      RAISE EXCEPTION
        'fn_link_aml_evidence: document % has status ''Rejected'' and cannot be used as evidence',
        p_source_document_id;
    END IF;
  END IF;

  -- Source option B: KYC evidence fact (Phase 3A fail-closed currentness model)
  IF p_source_kyc_evidence_fact_id IS NOT NULL THEN
    v_source_type := 'KYC_FACT';

    SELECT kef.firm_id, kef.case_id, kef.source_document_id, kef.source_extraction_id
      INTO v_kyc_fact
      FROM public.kyc_evidence_facts kef
     WHERE kef.id = p_source_kyc_evidence_fact_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'fn_link_aml_evidence: KYC evidence fact % not found',
        p_source_kyc_evidence_fact_id;
    END IF;
    IF v_kyc_fact.firm_id <> v_profile.firm_id THEN
      RAISE EXCEPTION 'fn_link_aml_evidence: KYC evidence fact % belongs to a different firm',
        p_source_kyc_evidence_fact_id;
    END IF;
    IF v_kyc_fact.case_id <> v_assessment.case_id THEN
      RAISE EXCEPTION 'fn_link_aml_evidence: KYC evidence fact % belongs to a different case',
        p_source_kyc_evidence_fact_id;
    END IF;
    -- Fail-closed Phase 3A currentness: source_extraction_id must equal the
    -- max-version extraction for the fact's source document. A newer extraction
    -- that has not yet produced a replacement fact makes this fact non-current.
    IF NOT EXISTS (
      SELECT 1
        FROM public.document_extractions de
       WHERE de.id = v_kyc_fact.source_extraction_id
         AND de.version = (
           SELECT MAX(de2.version)
             FROM public.document_extractions de2
            WHERE de2.document_id = v_kyc_fact.source_document_id
         )
    ) THEN
      RAISE EXCEPTION
        'fn_link_aml_evidence: KYC evidence fact % is not current — '
        'its source extraction has been superseded by a newer extraction version '
        '(fail-closed Phase 3A currentness model)',
        p_source_kyc_evidence_fact_id;
    END IF;
  END IF;

  -- Source option C: PI financial evidence (Phase 3C-1 fail-closed currentness model)
  IF p_source_pi_financial_evidence_id IS NOT NULL THEN
    v_source_type := 'PI_EVIDENCE';

    SELECT pfe.firm_id, pfe.case_id, pfe.source_document_id, pfe.source_extraction_id
      INTO v_pi_fact
      FROM public.pi_financial_evidence pfe
     WHERE pfe.id = p_source_pi_financial_evidence_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'fn_link_aml_evidence: PI financial evidence % not found',
        p_source_pi_financial_evidence_id;
    END IF;
    IF v_pi_fact.firm_id <> v_profile.firm_id THEN
      RAISE EXCEPTION 'fn_link_aml_evidence: PI financial evidence % belongs to a different firm',
        p_source_pi_financial_evidence_id;
    END IF;
    IF v_pi_fact.case_id <> v_assessment.case_id THEN
      RAISE EXCEPTION 'fn_link_aml_evidence: PI financial evidence % belongs to a different case',
        p_source_pi_financial_evidence_id;
    END IF;
    -- Fail-closed Phase 3C-1 currentness: same pattern as KYC above.
    -- A newer extraction that has not yet produced a replacement fact makes this fact non-current.
    IF NOT EXISTS (
      SELECT 1
        FROM public.document_extractions de
       WHERE de.id = v_pi_fact.source_extraction_id
         AND de.version = (
           SELECT MAX(de2.version)
             FROM public.document_extractions de2
            WHERE de2.document_id = v_pi_fact.source_document_id
         )
    ) THEN
      RAISE EXCEPTION
        'fn_link_aml_evidence: PI financial evidence % is not current — '
        'its source extraction has been superseded by a newer extraction version '
        '(fail-closed Phase 3C-1 currentness model)',
        p_source_pi_financial_evidence_id;
    END IF;
  END IF;

  -- ── 11. Insert link ───────────────────────────────────────────────────────
  v_new_id := gen_random_uuid();

  INSERT INTO public.aml_evidence_links (
    id,
    firm_id, aml_assessment_id,
    aml_response_id, aml_sow_entry_id, aml_sof_entry_id,
    source_document_id, source_kyc_evidence_fact_id, source_pi_financial_evidence_id,
    link_purpose_code,
    notes,
    created_by
  ) VALUES (
    v_new_id,
    v_profile.firm_id, p_aml_assessment_id,
    p_aml_response_id, p_aml_sow_entry_id, p_aml_sof_entry_id,
    p_source_document_id, p_source_kyc_evidence_fact_id, p_source_pi_financial_evidence_id,
    p_link_purpose_code,
    p_notes,    -- ⚠ stored but NEVER included in audit event
    auth.uid()
  );

  -- ── 12. Audit event — metadata only; notes NOT logged ─────────────────────
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type,
    entity_type, entity_id,
    description, new_value
  ) VALUES (
    v_profile.firm_id, v_assessment.case_id, auth.uid(),
    'AML_EVIDENCE_LINKED',
    'AML_EVIDENCE_LINK', v_new_id::TEXT,
    'AML evidence link created',
    jsonb_build_object(
      'evidence_link_id',  v_new_id,
      'assessment_id',     p_aml_assessment_id,
      'anchor_type',       v_anchor_type,
      'source_type',       v_source_type,
      'link_purpose_code', p_link_purpose_code
      -- notes NOT included — sensitive
      -- source values/amounts/content NOT included
    )
  );

  RETURN v_new_id;
END;
$$;

REVOKE EXECUTE
  ON FUNCTION public.fn_link_aml_evidence(UUID, TEXT, UUID, UUID, UUID, UUID, UUID, UUID, TEXT)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE
  ON FUNCTION public.fn_link_aml_evidence(UUID, TEXT, UUID, UUID, UUID, UUID, UUID, UUID, TEXT)
  TO authenticated;


-- ============================================================
-- SECTION 9 — fn_remove_aml_evidence_link (SECURITY DEFINER)
-- ============================================================
--
-- Soft-removes an active AML evidence link.
-- Sets removed_at and removed_by. Historical link is preserved.
-- Notes field NOT logged to audit_events.

CREATE OR REPLACE FUNCTION public.fn_remove_aml_evidence_link(
  p_aml_evidence_link_id UUID
)
  RETURNS VOID
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_profile     RECORD;
  v_link        RECORD;
  v_case_id     UUID;
  v_anchor_type TEXT;
  v_source_type TEXT;
BEGIN
  -- ── 1. Auth: profile must exist and be active ─────────────────────────────
  SELECT p.id, p.firm_id, p.role, p.is_active
    INTO v_profile
    FROM public.profiles p
   WHERE p.id = auth.uid() AND p.is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_remove_aml_evidence_link: not authenticated or profile inactive';
  END IF;

  -- ── 2. AAL2 ───────────────────────────────────────────────────────────────
  IF (SELECT (auth.jwt() -> 'aal')::text) IS DISTINCT FROM '"aal2"' THEN
    RAISE EXCEPTION 'fn_remove_aml_evidence_link: AAL2 MFA required';
  END IF;

  -- ── 3. Role: ADMIN or COMPLIANCE_OFFICER only ─────────────────────────────
  IF v_profile.role NOT IN ('ADMIN', 'COMPLIANCE_OFFICER') THEN
    RAISE EXCEPTION 'fn_remove_aml_evidence_link: ADMIN or COMPLIANCE_OFFICER role required';
  END IF;

  -- ── 4. Fetch link (with row lock) ─────────────────────────────────────────
  SELECT l.id, l.firm_id, l.aml_assessment_id, l.removed_at,
         l.aml_response_id, l.aml_sow_entry_id, l.aml_sof_entry_id,
         l.source_document_id, l.source_kyc_evidence_fact_id, l.source_pi_financial_evidence_id,
         l.link_purpose_code,
         a.case_id
    INTO v_link
    FROM public.aml_evidence_links l
    JOIN public.aml_assessments a ON a.id = l.aml_assessment_id
   WHERE l.id      = p_aml_evidence_link_id
     AND l.firm_id = v_profile.firm_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_remove_aml_evidence_link: link not found or belongs to different firm';
  END IF;
  IF v_link.removed_at IS NOT NULL THEN
    RAISE EXCEPTION 'fn_remove_aml_evidence_link: link is already removed';
  END IF;

  v_case_id := v_link.case_id;

  -- Derive anchor/source type labels for audit (no sensitive content).
  v_anchor_type := CASE
    WHEN v_link.aml_response_id  IS NOT NULL THEN 'AML_RESPONSE'
    WHEN v_link.aml_sow_entry_id IS NOT NULL THEN 'AML_SOW_ENTRY'
    WHEN v_link.aml_sof_entry_id IS NOT NULL THEN 'AML_SOF_ENTRY'
  END;

  v_source_type := CASE
    WHEN v_link.source_document_id              IS NOT NULL THEN 'DOCUMENT'
    WHEN v_link.source_kyc_evidence_fact_id     IS NOT NULL THEN 'KYC_FACT'
    WHEN v_link.source_pi_financial_evidence_id IS NOT NULL THEN 'PI_EVIDENCE'
  END;

  -- ── 5. Advisory lock: (firm × assessment) ────────────────────────────────
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'AML_EVIDENCE_LINK:' || v_profile.firm_id::text || ':' || v_link.aml_assessment_id::text,
      0
    )
  );

  -- ── 6. Soft-delete ────────────────────────────────────────────────────────
  UPDATE public.aml_evidence_links
     SET removed_at = now(),
         removed_by = auth.uid()
   WHERE id = p_aml_evidence_link_id;

  -- ── 7. Audit event — notes NOT logged ─────────────────────────────────────
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type,
    entity_type, entity_id,
    description, new_value
  ) VALUES (
    v_profile.firm_id, v_case_id, auth.uid(),
    'AML_EVIDENCE_UNLINKED',
    'AML_EVIDENCE_LINK', p_aml_evidence_link_id::TEXT,
    'AML evidence link removed',
    jsonb_build_object(
      'evidence_link_id',  p_aml_evidence_link_id,
      'assessment_id',     v_link.aml_assessment_id,
      'anchor_type',       v_anchor_type,
      'source_type',       v_source_type,
      'link_purpose_code', v_link.link_purpose_code
      -- notes NOT included — sensitive
    )
  );
END;
$$;

REVOKE EXECUTE
  ON FUNCTION public.fn_remove_aml_evidence_link(UUID)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE
  ON FUNCTION public.fn_remove_aml_evidence_link(UUID)
  TO authenticated;


-- ============================================================
-- SECTION 10 — Seed: aml_cdd_requirement_config (19 rows)
--              + aml_cdd_requirement_options (9 rows)
-- ============================================================
--
-- Source: TAML AML/CFT Policy and Procedures, Annex D, March 2023.
-- HIGH (Enhanced CDD)   : pages 119 — 10 requirements (H1–H10)
-- MEDIUM (Standard CDD) : page 120  —  5 requirements (M1–M5)
-- LOW (Simplified CDD)  : page 120  —  4 requirements (L1–L4)
-- Total CDD requirements: 19
--
-- Options seeded (9):
-- Under H1 (ECDD_ADDITIONAL_CUSTOMER_BO_INFORMATION): 3 options
-- Under H9 (ECDD_OVERSEAS_ASSET_MANAGER_INFORMATION): 3 options
-- Under M1 (SCDD_IDENTIFY_VERIFY_CLIENT):              3 options
--
-- TAML Compliance must validate all content before production use.
-- Do NOT add requirements or options not present in this seed.

DO $$
DECLARE
  v_firm_id       UUID;
  v_version_id    UUID;
  v_cat_high      UUID;
  v_cat_medium    UUID;
  v_cat_low       UUID;
  v_h1_id         UUID;
  v_h9_id         UUID;
  v_m1_id         UUID;
BEGIN
  -- Resolve TAML firm
  SELECT id INTO v_firm_id
    FROM public.firms
    WHERE id = 'f1000000-0000-0000-0000-000000000001'::uuid;

  IF v_firm_id IS NULL THEN
    RAISE NOTICE 'aml_cdd_requirement_config seed: TAML firm not found; skipping';
    RETURN;
  END IF;

  -- Resolve questionnaire version
  SELECT id INTO v_version_id
    FROM public.aml_questionnaire_versions
    WHERE firm_id     = v_firm_id
      AND version_code = 'TAML_AML_ANNEX_D_2023_03';

  IF v_version_id IS NULL THEN
    RAISE NOTICE 'aml_cdd_requirement_config seed: questionnaire version not found; skipping';
    RETURN;
  END IF;

  -- Resolve risk category config IDs
  SELECT id INTO v_cat_high
    FROM public.aml_risk_category_config
    WHERE firm_id                = v_firm_id
      AND questionnaire_version_id = v_version_id
      AND risk_level             = 'HIGH';

  SELECT id INTO v_cat_medium
    FROM public.aml_risk_category_config
    WHERE firm_id                = v_firm_id
      AND questionnaire_version_id = v_version_id
      AND risk_level             = 'MEDIUM';

  SELECT id INTO v_cat_low
    FROM public.aml_risk_category_config
    WHERE firm_id                = v_firm_id
      AND questionnaire_version_id = v_version_id
      AND risk_level             = 'LOW';

  IF v_cat_high IS NULL OR v_cat_medium IS NULL OR v_cat_low IS NULL THEN
    RAISE NOTICE 'aml_cdd_requirement_config seed: risk category config incomplete; skipping';
    RETURN;
  END IF;

  -- ──────────────────────────────────────────────────────────
  -- HIGH / ENHANCED CDD — 10 requirements (H1–H10), source page 119
  -- All client_applicability = ALL
  -- H1–H7, H10 = REQUIRED; H8, H9 = CONDITIONAL
  -- ──────────────────────────────────────────────────────────
  INSERT INTO public.aml_cdd_requirement_config (
    firm_id, questionnaire_version_id, risk_category_config_id,
    requirement_code, requirement_label,
    requirement_mode, client_applicability, condition_code,
    sort_order, source_page, is_active
  ) VALUES
    -- H1
    (v_firm_id, v_version_id, v_cat_high,
     'ECDD_ADDITIONAL_CUSTOMER_BO_INFORMATION',
     'Obtaining additional information from a wide variety of sources '
     '(including the internet and public/commercial databases) on the customer '
     'and the beneficial owner of the customer',
     'REQUIRED', 'ALL', NULL, 10, 119, true),

    -- H2
    (v_firm_id, v_version_id, v_cat_high,
     'ECDD_INCREASE_REVIEW_FREQUENCY',
     'Increasing the frequency of review of existing CDD records',
     'REQUIRED', 'ALL', NULL, 20, 119, true),

    -- H3
    (v_firm_id, v_version_id, v_cat_high,
     'ECDD_CORROBORATE_PURPOSE_INTENDED_NATURE',
     'Obtaining additional information and corroborating it with other available sources '
     'on the purpose and intended nature of the business relationship or transaction',
     'REQUIRED', 'ALL', NULL, 30, 119, true),

    -- H4
    (v_firm_id, v_version_id, v_cat_high,
     'ECDD_CORROBORATE_SOW_SOF',
     'Obtaining additional information and corroborating it with other available sources '
     'on the customer''s source of wealth/funds involved in the transaction or business relationship',
     'REQUIRED', 'ALL', NULL, 40, 119, true),

    -- H5
    (v_firm_id, v_version_id, v_cat_high,
     'ECDD_INCREASE_TRANSACTION_CONTROLS',
     'Increasing the number and timing of controls applied and selecting patterns of '
     'transactions that need further examination',
     'REQUIRED', 'ALL', NULL, 50, 119, true),

    -- H6
    (v_firm_id, v_version_id, v_cat_high,
     'ECDD_EVALUATE_DESTINATION_AND_REASON',
     'Evaluating information regarding destination of funds and the reason for the '
     'transaction to better assess ML/TF risk',
     'REQUIRED', 'ALL', NULL, 60, 119, true),

    -- H7
    (v_firm_id, v_version_id, v_cat_high,
     'ECDD_RETURN_PROCEEDS_TO_ORIGINATING_ACCOUNT',
     'Requiring investment sale proceeds to be paid to the customer''s bank account '
     'from which the funds for investment were originally transferred',
     'REQUIRED', 'ALL', NULL, 70, 119, true),

    -- H8 (CONDITIONAL — customer is Financial Institution)
    (v_firm_id, v_version_id, v_cat_high,
     'ECDD_FI_CUSTOMER_BASE_AMLCFT',
     'Where the customer is a Financial Institution, obtaining additional or more particular '
     'information about the FI''s underlying customer base and its AML/CFT controls',
     'CONDITIONAL', 'ALL', 'CUSTOMER_IS_FINANCIAL_INSTITUTION', 80, 119, true),

    -- H9 (CONDITIONAL — overseas asset manager appointed)
    (v_firm_id, v_version_id, v_cat_high,
     'ECDD_OVERSEAS_ASSET_MANAGER_INFORMATION',
     'Where the customer appointed an overseas asset-management company to provide '
     'discretionary asset services in relation to an investment vehicle, obtaining '
     'additional customer information about the asset management company',
     'CONDITIONAL', 'ALL', 'OVERSEAS_ASSET_MANAGER_APPOINTED', 90, 119, true),

    -- H10
    (v_firm_id, v_version_id, v_cat_high,
     'ECDD_SENIOR_MANAGEMENT_APPROVAL',
     'Senior management approval',
     'REQUIRED', 'ALL', NULL, 100, 119, true)

  ON CONFLICT (firm_id, questionnaire_version_id, requirement_code) DO NOTHING;

  -- ──────────────────────────────────────────────────────────
  -- MEDIUM / STANDARD CDD — 5 requirements (M1–M5), source page 120
  -- M1 client_applicability = ALL
  -- M2–M5 client_applicability = CORPORATE_PARTNERSHIP_TRUST
  -- All = REQUIRED
  -- ──────────────────────────────────────────────────────────
  INSERT INTO public.aml_cdd_requirement_config (
    firm_id, questionnaire_version_id, risk_category_config_id,
    requirement_code, requirement_label,
    requirement_mode, client_applicability, condition_code,
    sort_order, source_page, is_active
  ) VALUES
    -- M1
    (v_firm_id, v_version_id, v_cat_medium,
     'SCDD_IDENTIFY_VERIFY_CLIENT',
     'Identifying and verifying the identity of the client using documents, data or '
     'information provided by a reliable and independent source',
     'REQUIRED', 'ALL', NULL, 10, 120, true),

    -- M2
    (v_firm_id, v_version_id, v_cat_medium,
     'SCDD_IDENTIFY_VERIFY_BENEFICIAL_OWNERS',
     'Identifying and verifying the identity of beneficial owner(s) of the client',
     'REQUIRED', 'CORPORATE_PARTNERSHIP_TRUST', NULL, 20, 120, true),

    -- M3
    (v_firm_id, v_version_id, v_cat_medium,
     'SCDD_VERIFY_PERSON_PURPORTING_TO_ACT',
     'Identifying and verifying the identity of a Person Purporting to Act on behalf '
     'of the client, and verifying the person''s authority',
     'REQUIRED', 'CORPORATE_PARTNERSHIP_TRUST', NULL, 30, 120, true),

    -- M4
    (v_firm_id, v_version_id, v_cat_medium,
     'SCDD_IDENTIFY_CONNECTED_PARTIES',
     'Identifying the identity of connected parties of the client',
     'REQUIRED', 'CORPORATE_PARTNERSHIP_TRUST', NULL, 40, 120, true),

    -- M5
    (v_firm_id, v_version_id, v_cat_medium,
     'SCDD_OBTAIN_PURPOSE_INTENDED_NATURE',
     'Obtaining information on the purpose and intended nature of the business '
     'relationship to be established with the client unless it is obvious',
     'REQUIRED', 'CORPORATE_PARTNERSHIP_TRUST', NULL, 50, 120, true)

  ON CONFLICT (firm_id, questionnaire_version_id, requirement_code) DO NOTHING;

  -- ──────────────────────────────────────────────────────────
  -- LOW / SIMPLIFIED CDD — 4 requirements (L1–L4), source page 120
  -- All client_applicability = ALL, all mode = OPTIONAL
  -- ("The following measures can be applied" — source language confirms OPTIONAL)
  -- ──────────────────────────────────────────────────────────
  INSERT INTO public.aml_cdd_requirement_config (
    firm_id, questionnaire_version_id, risk_category_config_id,
    requirement_code, requirement_label,
    requirement_mode, client_applicability, condition_code,
    sort_order, source_page, is_active
  ) VALUES
    -- L1
    (v_firm_id, v_version_id, v_cat_low,
     'LCDD_LIMIT_TYPE_OR_EXTENT',
     'Limiting the type or extent of CDD measures, including altering the type/range '
     'of documents, data or information used for identity verification',
     'OPTIONAL', 'ALL', NULL, 10, 120, true),

    -- L2
    (v_firm_id, v_version_id, v_cat_low,
     'LCDD_REDUCE_REVIEW_FREQUENCY',
     'Reducing the frequency of existing CDD records',
     'OPTIONAL', 'ALL', NULL, 20, 120, true),

    -- L3
    (v_firm_id, v_version_id, v_cat_low,
     'LCDD_REDUCE_ONGOING_MONITORING',
     'Reducing the degree of ongoing monitoring and scrutiny of transactions based on '
     'a reasonable monetary threshold',
     'OPTIONAL', 'ALL', NULL, 30, 120, true),

    -- L4
    (v_firm_id, v_version_id, v_cat_low,
     'LCDD_INFER_PURPOSE_INTENDED_NATURE',
     'Not collecting specific information or carrying out specific measures to '
     'understand purpose and intended nature where these can be inferred from the '
     'transactions or business relationship',
     'OPTIONAL', 'ALL', NULL, 40, 120, true)

  ON CONFLICT (firm_id, questionnaire_version_id, requirement_code) DO NOTHING;

  -- ──────────────────────────────────────────────────────────
  -- Capture requirement IDs for option seeding
  -- ──────────────────────────────────────────────────────────
  SELECT id INTO v_h1_id
    FROM public.aml_cdd_requirement_config
    WHERE firm_id                = v_firm_id
      AND questionnaire_version_id = v_version_id
      AND requirement_code       = 'ECDD_ADDITIONAL_CUSTOMER_BO_INFORMATION';

  SELECT id INTO v_h9_id
    FROM public.aml_cdd_requirement_config
    WHERE firm_id                = v_firm_id
      AND questionnaire_version_id = v_version_id
      AND requirement_code       = 'ECDD_OVERSEAS_ASSET_MANAGER_INFORMATION';

  SELECT id INTO v_m1_id
    FROM public.aml_cdd_requirement_config
    WHERE firm_id                = v_firm_id
      AND questionnaire_version_id = v_version_id
      AND requirement_code       = 'SCDD_IDENTIFY_VERIFY_CLIENT';

  -- ──────────────────────────────────────────────────────────
  -- Seed aml_cdd_requirement_options — 9 rows total
  -- H1 × 3: OCCUPATION, VOLUME_OF_ASSETS, REPUTATION_BACKGROUND
  -- H9 × 3: CUSTOMER_BASE, REPUTATION, AML_CFT_CONTROLS
  -- M1 × 3: GOVERNMENT_BODY, RELEVANT_AUTHORITIES,
  --          OTHER_RELIABLE_INDEPENDENT_SOURCE
  -- ──────────────────────────────────────────────────────────

  -- H1 options (3)
  IF v_h1_id IS NOT NULL THEN
    INSERT INTO public.aml_cdd_requirement_options
      (firm_id, cdd_requirement_config_id, option_code, option_label, sort_order, is_active)
    VALUES
      (v_firm_id, v_h1_id,
       'OCCUPATION', 'Occupation', 10, true),
      (v_firm_id, v_h1_id,
       'VOLUME_OF_ASSETS', 'Volume of assets', 20, true),
      (v_firm_id, v_h1_id,
       'REPUTATION_BACKGROUND', 'Reputation and background', 30, true)
    ON CONFLICT (firm_id, cdd_requirement_config_id, option_code) DO NOTHING;
  END IF;

  -- H9 options (3)
  IF v_h9_id IS NOT NULL THEN
    INSERT INTO public.aml_cdd_requirement_options
      (firm_id, cdd_requirement_config_id, option_code, option_label, sort_order, is_active)
    VALUES
      (v_firm_id, v_h9_id,
       'CUSTOMER_BASE', 'Customer base', 10, true),
      (v_firm_id, v_h9_id,
       'REPUTATION', 'Reputation', 20, true),
      (v_firm_id, v_h9_id,
       'AML_CFT_CONTROLS', 'AML/CFT controls', 30, true)
    ON CONFLICT (firm_id, cdd_requirement_config_id, option_code) DO NOTHING;
  END IF;

  -- M1 options (3)
  IF v_m1_id IS NOT NULL THEN
    INSERT INTO public.aml_cdd_requirement_options
      (firm_id, cdd_requirement_config_id, option_code, option_label, sort_order, is_active)
    VALUES
      (v_firm_id, v_m1_id,
       'GOVERNMENT_BODY',
       'Government body',
       10, true),
      (v_firm_id, v_m1_id,
       'RELEVANT_AUTHORITIES',
       'Relevant authorities in Hong Kong or similar authorities outside Hong Kong',
       20, true),
      (v_firm_id, v_m1_id,
       'OTHER_RELIABLE_INDEPENDENT_SOURCE',
       'Any other reliable and independent source recognised by relevant authorities',
       30, true)
    ON CONFLICT (firm_id, cdd_requirement_config_id, option_code) DO NOTHING;
  END IF;

END;
$$;


-- ============================================================
-- END OF MIGRATION 020
-- ============================================================
--
-- SUMMARY
-- ───────
-- Tables created (5):
--   aml_sow_entries             — SOW, append/supersede, self-FK, RLS
--   aml_sof_entries             — SOF, append/supersede, self-FK, RLS
--   aml_evidence_links          — 9 partial unique indexes, CHECK constraints, RLS
--   aml_cdd_requirement_config  — 19 rows seeded, FK to aml_risk_category_config
--   aml_cdd_requirement_options — 9 rows seeded
--
-- RPCs created (4):
--   fn_save_aml_sow_entry(UUID,UUID,UUID,TEXT,TEXT,TEXT,NUMERIC,TEXT,TEXT)
--   fn_save_aml_sof_entry(UUID,UUID,UUID,TEXT,TEXT,TEXT,NUMERIC,TEXT,TEXT)
--   fn_link_aml_evidence(UUID,TEXT,UUID,UUID,UUID,UUID,UUID,UUID,TEXT)
--   fn_remove_aml_evidence_link(UUID)
--
-- Seed counts:
--   aml_cdd_requirement_config : 19 (HIGH×10, MEDIUM×5, LOW×4)
--   aml_cdd_requirement_options:  9 (H1×3, H9×3, M1×3)
--
-- Tables unchanged: Migrations 001–019 — immutable.
-- Not applied. Supabase not changed.
--
-- DO NOT APPLY without manual review.
-- ============================================================
