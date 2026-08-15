-- =============================================================================
-- TEN Asset AML Workbench — Phase 3B — KYC Completeness & Consistency Engine
-- Run this in Supabase SQL Editor (Settings → SQL Editor → New query)
--
-- ⚠  DO NOT apply automatically. Review fully before execution.
-- ⚠  Migrations 001–010 must be applied before this migration.
-- ⚠  This is a versioned one-way migration. Do not re-run on a live database.
-- =============================================================================
--
-- WHAT THIS MIGRATION DOES
-- ────────────────────────
-- 1.  Creates public.kyc_requirement_rules — firm-configurable documentary
--     completeness and freshness requirements. Three kinds: DOCUMENT_PRESENT,
--     EVIDENCE_PRESENT, EVIDENCE_FRESHNESS. Configuration is pure data; no
--     executable SQL fragments, no JSON programs, no arbitrary expressions.
-- 2.  Creates public.kyc_consistency_rules — firm-configurable rules for
--     comparing multiple CURRENT evidence facts across documents. Five
--     comparison modes: EXACT_TEXT, NORMALIZED_TEXT, DATE, NUMBER, BOOLEAN.
-- 3.  RLS on both tables: AAL2 (RESTRICTIVE) + firm membership (PERMISSIVE).
--     All four roles may read. No authenticated INSERT/UPDATE/DELETE.
--     Configuration is managed via postgres owner (SQL Editor) only.
-- 4.  Seeds TAML requirement rules (4) and consistency rules (2) for the demo
--     environment. These are configuration, not hardcoded engine behaviour.
--
-- DESIGN DECISIONS
-- ────────────────
-- A. DOCUMENTARY EVIDENCE ONLY
--    This migration and the rules it seeds evaluate documentary evidence
--    coverage and consistency. They do NOT represent KYC approval, client
--    approval, PI qualification, AML assessment, suitability, or compliance
--    sign-off. The engine answers "is the documentary evidence present and
--    consistent?" — not "is KYC done?".
--
-- B. MULTI-CLIENT ARCHITECTURE
--    Rules are firm-scoped. No TAML-specific logic is embedded in the engine.
--    A future client firm may have entirely different rules, document types,
--    freshness periods, and consistency checks without modifying core engine code.
--
-- C. NO PERSISTED ASSESSMENT SNAPSHOT
--    Phase 3B assessment is derived live from current rule configuration and
--    evidence. No kyc_assessment_results table is created. This prevents stale
--    snapshot rows. Persistent compliance snapshots belong to later phases.
--
-- D. NO EXECUTABLE RULES
--    requirement_kind is a whitelist enum (DOCUMENT_PRESENT, EVIDENCE_PRESENT,
--    EVIDENCE_FRESHNESS). No SQL fragments, no JSON programs, no dynamic code.
--    CHECK constraints enforce valid field combinations per kind.
--
-- E. PII SAFETY
--    These rule tables contain configuration only — no evidence values, no
--    client data. The engine that reads these tables does not write evidence
--    values to logs or audit trails.
--
-- F. APPLICABLE CASE TYPES
--    applicable_case_types TEXT[] NULL. NULL means the rule applies to all
--    case types. Currently seeded rules all use NULL because the cases table
--    has client_type (Individual / Corporate / Institutional) but no dedicated
--    case_type column. The column is reserved for future firm-specific filtering.
--
-- VERIFICATION QUERIES (run after applying)
-- ─────────────────────────────────────────
-- 1. Tables exist:
--    SELECT table_name FROM information_schema.tables
--     WHERE table_schema = 'public'
--       AND table_name IN ('kyc_requirement_rules', 'kyc_consistency_rules');
--    Expected: 2 rows.
--
-- 2. RLS enabled on both:
--    SELECT tablename, rowsecurity FROM pg_tables
--     WHERE schemaname = 'public'
--       AND tablename IN ('kyc_requirement_rules', 'kyc_consistency_rules');
--    Expected: rowsecurity = true for both.
--
-- 3. Exactly 4 active TAML requirement rules:
--    SELECT requirement_code, requirement_kind, label
--      FROM public.kyc_requirement_rules
--     WHERE firm_id = 'f1000000-0000-0000-0000-000000000001'
--       AND is_active = true
--     ORDER BY sort_order;
--    Expected: 4 rows.
--
-- 4. Exactly 2 active TAML consistency rules:
--    SELECT rule_code, comparison_mode, label
--      FROM public.kyc_consistency_rules
--     WHERE firm_id = 'f1000000-0000-0000-0000-000000000001'
--       AND is_active = true
--     ORDER BY sort_order;
--    Expected: 2 rows.
--
-- 5. No INSERT/UPDATE/DELETE/TRUNCATE for authenticated on either table:
--    SELECT grantee, table_name, privilege_type
--      FROM information_schema.role_table_grants
--     WHERE table_schema = 'public'
--       AND table_name IN ('kyc_requirement_rules', 'kyc_consistency_rules')
--       AND grantee = 'authenticated'
--       AND privilege_type IN ('INSERT','UPDATE','DELETE','TRUNCATE');
--    Expected: ZERO rows.
--
-- 6. Requirement kind constraints:
--    SELECT requirement_code, requirement_kind, document_type, canonical_key, max_age_days
--      FROM public.kyc_requirement_rules
--     WHERE firm_id = 'f1000000-0000-0000-0000-000000000001'
--     ORDER BY sort_order;
--    Expected:
--      ADDRESS_PROOF_DOCUMENT_PRESENT | DOCUMENT_PRESENT | 'Address Proof' | NULL | NULL
--      ADDRESS_PROOF_NAME_CURRENT     | EVIDENCE_PRESENT | NULL | 'address_proof.name' | NULL
--      ADDRESS_PROOF_ADDRESS_CURRENT  | EVIDENCE_PRESENT | NULL | 'address_proof.address' | NULL
--      ADDRESS_PROOF_FRESHNESS_90D    | EVIDENCE_FRESHNESS | NULL | 'address_proof.document_date' | 90
--
-- 7. Consistency rules seed:
--    SELECT rule_code, canonical_keys, comparison_mode, minimum_evidence_count
--      FROM public.kyc_consistency_rules
--     WHERE firm_id = 'f1000000-0000-0000-0000-000000000001'
--     ORDER BY sort_order;
--    Expected:
--      ADDRESS_PROOF_NAME_CONSISTENCY    | {address_proof.name}    | NORMALIZED_TEXT | 2
--      ADDRESS_PROOF_ADDRESS_CONSISTENCY | {address_proof.address} | NORMALIZED_TEXT | 2
-- =============================================================================


-- =============================================================================
-- SECTION 1: public.kyc_requirement_rules
-- =============================================================================
--
-- Firm-configurable documentary completeness and freshness requirements.
--
-- requirement_kind determines which fields are required and how evaluation works:
--
--   DOCUMENT_PRESENT   — at least one non-Rejected document of the configured
--                        document_type exists for the case.
--                        Requires: document_type IS NOT NULL.
--                        canonical_key must be NULL. max_age_days must be NULL.
--
--   EVIDENCE_PRESENT   — at least one matching CURRENT (or any, if
--                        requires_current_evidence = false) evidence fact with
--                        the configured canonical_key exists.
--                        Requires: canonical_key IS NOT NULL.
--                        max_age_days must be NULL.
--
--   EVIDENCE_FRESHNESS — the typed DATE evidence for canonical_key is within
--                        max_age_days of the evaluation date.
--                        Requires: canonical_key IS NOT NULL, max_age_days IS NOT NULL > 0.
--
-- WRITE PATH: postgres owner only (Supabase SQL Editor).
-- No application-role or service_role writes.

CREATE TABLE public.kyc_requirement_rules (
  id                       UUID        PRIMARY KEY DEFAULT gen_random_uuid(),

  firm_id                  UUID        NOT NULL REFERENCES public.firms(id) ON DELETE RESTRICT,

  -- Unique business code for this rule within the firm (e.g. ADDRESS_PROOF_NAME_CURRENT).
  requirement_code         TEXT        NOT NULL
    CHECK (requirement_code ~ '^[A-Z][A-Z0-9_]*$' AND length(requirement_code) <= 100),

  -- Human-readable label shown in UI.
  label                    TEXT        NOT NULL
    CHECK (length(label) > 0 AND length(label) <= 200),

  description              TEXT        NULL,

  -- Whitelist of evaluation modes.
  requirement_kind         TEXT        NOT NULL
    CHECK (requirement_kind IN ('DOCUMENT_PRESENT', 'EVIDENCE_PRESENT', 'EVIDENCE_FRESHNESS')),

  -- Required for DOCUMENT_PRESENT. Must be NULL for EVIDENCE_PRESENT / EVIDENCE_FRESHNESS.
  document_type            TEXT        NULL,

  -- Required for EVIDENCE_PRESENT / EVIDENCE_FRESHNESS. Must be NULL for DOCUMENT_PRESENT.
  canonical_key            TEXT        NULL
    CHECK (canonical_key IS NULL OR (canonical_key ~ '^[a-z][a-z0-9_.]*$' AND length(canonical_key) <= 100)),

  -- Required for EVIDENCE_FRESHNESS (> 0). Must be NULL for other kinds.
  max_age_days             INTEGER     NULL,

  -- When true, only CURRENT evidence (source_extraction_id = latest for document) satisfies the rule.
  requires_current_evidence BOOLEAN   NOT NULL DEFAULT true,

  -- Optional filter: if not NULL, rule only applies to cases whose client_type is in this list.
  -- NULL means the rule applies to all case types.
  applicable_case_types    TEXT[]      NULL,

  is_required              BOOLEAN     NOT NULL DEFAULT true,
  sort_order               INTEGER     NOT NULL DEFAULT 100,
  is_active                BOOLEAN     NOT NULL DEFAULT true,

  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- Enforce valid field combinations per requirement_kind.
  -- This prevents misconfigured rules from silently producing wrong results.
  CONSTRAINT chk_req_kind_document_present CHECK (
    requirement_kind <> 'DOCUMENT_PRESENT' OR (
      document_type IS NOT NULL AND canonical_key IS NULL AND max_age_days IS NULL
    )
  ),
  CONSTRAINT chk_req_kind_evidence_present CHECK (
    requirement_kind <> 'EVIDENCE_PRESENT' OR (
      canonical_key IS NOT NULL
      AND document_type IS NULL
      AND max_age_days IS NULL
    )
  ),
  CONSTRAINT chk_req_kind_evidence_freshness CHECK (
    requirement_kind <> 'EVIDENCE_FRESHNESS' OR (
      canonical_key IS NOT NULL
      AND document_type IS NULL
      AND max_age_days IS NOT NULL
      AND max_age_days > 0
    )
  )
);

-- Uniqueness: no two active rules may share the same (firm, requirement_code).
-- Partial index so inactive rules do not block future re-use of a code.
CREATE UNIQUE INDEX kyc_req_rules_active_unique
  ON public.kyc_requirement_rules (firm_id, requirement_code)
  WHERE is_active = true;

CREATE INDEX kyc_req_rules_firm_idx
  ON public.kyc_requirement_rules (firm_id)
  WHERE is_active = true;

COMMENT ON TABLE public.kyc_requirement_rules IS
  'Firm-configurable documentary KYC completeness and freshness requirements. '
  'Three kinds: DOCUMENT_PRESENT, EVIDENCE_PRESENT, EVIDENCE_FRESHNESS. '
  'Configuration is pure data — no executable SQL, no JSON programs. '
  'These rules evaluate documentary evidence coverage only, not KYC approval.';


-- =============================================================================
-- SECTION 2: public.kyc_consistency_rules
-- =============================================================================
--
-- Firm-configurable rules for comparing multiple CURRENT evidence facts.
-- A consistency rule asks: "do all current sources of this evidence key agree?"
--
-- Evaluation is based on CURRENT evidence only. Superseded evidence does not
-- create consistency conflicts.
--
-- distinct_source_documents = true: only evidence from distinct source_document_id
-- values counts as a separate comparison source (prevents one document from
-- appearing to confirm itself).
--
-- minimum_evidence_count: the rule is INSUFFICIENT_EVIDENCE (not CONSISTENT) if
-- fewer than this many qualifying sources are available. Must be >= 2 because a
-- single value cannot prove consistency.
--
-- comparison_mode: EXACT_TEXT / NORMALIZED_TEXT / DATE / NUMBER / BOOLEAN.
-- Comparison is deterministic; no AI, no fuzzy matching, no abbreviation expansion.
--
-- WRITE PATH: postgres owner only (Supabase SQL Editor).

CREATE TABLE public.kyc_consistency_rules (
  id                       UUID        PRIMARY KEY DEFAULT gen_random_uuid(),

  firm_id                  UUID        NOT NULL REFERENCES public.firms(id) ON DELETE RESTRICT,

  -- Unique business code for this rule within the firm.
  rule_code                TEXT        NOT NULL
    CHECK (rule_code ~ '^[A-Z][A-Z0-9_]*$' AND length(rule_code) <= 100),

  -- Human-readable label shown in UI.
  label                    TEXT        NOT NULL
    CHECK (length(label) > 0 AND length(label) <= 200),

  description              TEXT        NULL,

  -- One or more canonical keys whose CURRENT evidence values are compared.
  canonical_keys           TEXT[]      NOT NULL,

  -- How values are compared.
  comparison_mode          TEXT        NOT NULL
    CHECK (comparison_mode IN ('EXACT_TEXT', 'NORMALIZED_TEXT', 'DATE', 'NUMBER', 'BOOLEAN')),

  -- Minimum distinct qualifying sources required before a consistency judgement is made.
  minimum_evidence_count   INTEGER     NOT NULL DEFAULT 2,

  -- When true, only count evidence from distinct source_document_id values.
  distinct_source_documents BOOLEAN   NOT NULL DEFAULT true,

  -- Optional filter: if not NULL, rule only applies to cases whose client_type is in this list.
  applicable_case_types    TEXT[]      NULL,

  sort_order               INTEGER     NOT NULL DEFAULT 100,
  is_active                BOOLEAN     NOT NULL DEFAULT true,

  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- canonical_keys must have at least one element.
  CONSTRAINT chk_canonical_keys_not_empty CHECK (cardinality(canonical_keys) >= 1),

  -- minimum_evidence_count must be at least 2 (one value cannot prove consistency).
  CONSTRAINT chk_minimum_evidence_count CHECK (minimum_evidence_count >= 2)
);

-- Uniqueness: no two active rules may share the same (firm, rule_code).
CREATE UNIQUE INDEX kyc_cons_rules_active_unique
  ON public.kyc_consistency_rules (firm_id, rule_code)
  WHERE is_active = true;

CREATE INDEX kyc_cons_rules_firm_idx
  ON public.kyc_consistency_rules (firm_id)
  WHERE is_active = true;

COMMENT ON TABLE public.kyc_consistency_rules IS
  'Firm-configurable rules for comparing CURRENT documentary evidence across sources. '
  'Operates on current evidence only; superseded evidence never creates a conflict. '
  'Configuration is pure data — no executable SQL, no JSON programs. '
  'These rules evaluate documentary consistency only, not KYC approval.';


-- =============================================================================
-- SECTION 3: Row Level Security — kyc_requirement_rules
-- =============================================================================
--
-- SELECT: AAL2 (RESTRICTIVE) + active profile same firm (PERMISSIVE).
-- All four roles (ADMIN, CO, RM, VIEWER) may read their firm's rules.
-- No INSERT/UPDATE/DELETE/TRUNCATE for authenticated or service_role.
-- Configuration changes must go through the postgres owner (SQL Editor).

ALTER TABLE public.kyc_requirement_rules ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.kyc_requirement_rules
  FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT ON TABLE public.kyc_requirement_rules TO service_role;
GRANT SELECT ON TABLE public.kyc_requirement_rules TO authenticated;

-- RESTRICTIVE: AAL2 required at DB level. Cannot be overridden by any permissive policy.
CREATE POLICY "kyc_req_rules_require_aal2"
  ON public.kyc_requirement_rules
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT auth.jwt()->>'aal') = 'aal2');

-- PERMISSIVE: active profile belonging to same firm. All four roles accepted.
-- Explicit table qualifier prevents ambiguous column reference.
CREATE POLICY "kyc_req_rules_select_firm_members"
  ON public.kyc_requirement_rules
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    public.kyc_requirement_rules.firm_id = (
      SELECT p.firm_id FROM public.profiles p
       WHERE p.id        = auth.uid()
         AND p.is_active = true
         AND p.role      IN ('ADMIN', 'COMPLIANCE_OFFICER', 'RELATIONSHIP_MANAGER', 'VIEWER')
    )
  );


-- =============================================================================
-- SECTION 4: Row Level Security — kyc_consistency_rules
-- =============================================================================

ALTER TABLE public.kyc_consistency_rules ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.kyc_consistency_rules
  FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT ON TABLE public.kyc_consistency_rules TO service_role;
GRANT SELECT ON TABLE public.kyc_consistency_rules TO authenticated;

-- RESTRICTIVE: AAL2 required.
CREATE POLICY "kyc_cons_rules_require_aal2"
  ON public.kyc_consistency_rules
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT auth.jwt()->>'aal') = 'aal2');

-- PERMISSIVE: active profile belonging to same firm.
CREATE POLICY "kyc_cons_rules_select_firm_members"
  ON public.kyc_consistency_rules
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    public.kyc_consistency_rules.firm_id = (
      SELECT p.firm_id FROM public.profiles p
       WHERE p.id        = auth.uid()
         AND p.is_active = true
         AND p.role      IN ('ADMIN', 'COMPLIANCE_OFFICER', 'RELATIONSHIP_MANAGER', 'VIEWER')
    )
  );


-- =============================================================================
-- SECTION 5: TAML seed — kyc_requirement_rules
-- =============================================================================
--
-- Four requirement rules for TAML (firm f1000000-0000-0000-0000-000000000001).
-- These are configuration rows — not hardcoded engine behaviour.
-- applicable_case_types = NULL: each rule applies to all case types.
-- (The cases table uses client_type, not a dedicated case_type column;
--  NULL is the safe default until a future firm requires case-type filtering.)

INSERT INTO public.kyc_requirement_rules (
  firm_id,
  requirement_code,
  label,
  description,
  requirement_kind,
  document_type,
  canonical_key,
  max_age_days,
  requires_current_evidence,
  applicable_case_types,
  is_required,
  sort_order,
  is_active
) VALUES

-- 1. Address proof document must be present (not Rejected).
(
  'f1000000-0000-0000-0000-000000000001',
  'ADDRESS_PROOF_DOCUMENT_PRESENT',
  'Address proof document present',
  'At least one Address Proof document must exist for the case in an acceptable status (not Rejected).',
  'DOCUMENT_PRESENT',
  'Address Proof',   -- document_type
  NULL,              -- canonical_key (must be NULL for DOCUMENT_PRESENT)
  NULL,              -- max_age_days (must be NULL for DOCUMENT_PRESENT)
  true,              -- requires_current_evidence (default, not used for DOCUMENT_PRESENT)
  NULL,              -- applicable_case_types: all case types
  true,              -- is_required
  10,                -- sort_order
  true               -- is_active
),

-- 2. Current name evidence must exist from the address proof.
(
  'f1000000-0000-0000-0000-000000000001',
  'ADDRESS_PROOF_NAME_CURRENT',
  'Current address-proof name evidence',
  'A current (latest-extraction) evidence fact for address_proof.name must exist.',
  'EVIDENCE_PRESENT',
  NULL,              -- document_type (must be NULL for EVIDENCE_PRESENT)
  'address_proof.name',
  NULL,              -- max_age_days (must be NULL for EVIDENCE_PRESENT)
  true,              -- requires_current_evidence
  NULL,
  true,
  20,
  true
),

-- 3. Current address evidence must exist from the address proof.
(
  'f1000000-0000-0000-0000-000000000001',
  'ADDRESS_PROOF_ADDRESS_CURRENT',
  'Current address evidence',
  'A current (latest-extraction) evidence fact for address_proof.address must exist.',
  'EVIDENCE_PRESENT',
  NULL,
  'address_proof.address',
  NULL,
  true,
  NULL,
  true,
  30,
  true
),

-- 4. Address proof document date must be within 90 days.
--    This is a DOCUMENTARY FRESHNESS rule only.
--    It records that the document date is within the configured period.
--    It does NOT constitute KYC approval or any regulatory determination.
(
  'f1000000-0000-0000-0000-000000000001',
  'ADDRESS_PROOF_FRESHNESS_90D',
  'Address proof within 90 days',
  'The document_date extracted and verified from the Address Proof must be within 90 days of the evaluation date. This is a documentary freshness check only — not an overall KYC determination.',
  'EVIDENCE_FRESHNESS',
  NULL,
  'address_proof.document_date',
  90,                -- max_age_days
  true,              -- requires_current_evidence
  NULL,
  true,
  40,
  true
);


-- =============================================================================
-- SECTION 6: TAML seed — kyc_consistency_rules
-- =============================================================================
--
-- Two consistency rules for TAML.
-- These compare CURRENT evidence across distinct source documents.
-- With only one current name/address evidence fact today, both rules will
-- correctly return INSUFFICIENT_EVIDENCE (not CONSISTENT).
-- A single value cannot prove consistency across sources.

INSERT INTO public.kyc_consistency_rules (
  firm_id,
  rule_code,
  label,
  description,
  canonical_keys,
  comparison_mode,
  minimum_evidence_count,
  distinct_source_documents,
  applicable_case_types,
  sort_order,
  is_active
) VALUES

-- 1. Name consistency: compare address_proof.name across distinct source documents.
(
  'f1000000-0000-0000-0000-000000000001',
  'ADDRESS_PROOF_NAME_CONSISTENCY',
  'Name consistency across address proof sources',
  'Compares address_proof.name evidence across distinct current source documents using normalised text comparison. Requires at least 2 distinct current sources.',
  ARRAY['address_proof.name'],
  'NORMALIZED_TEXT',
  2,
  true,
  NULL,
  10,
  true
),

-- 2. Address consistency: compare address_proof.address across distinct source documents.
(
  'f1000000-0000-0000-0000-000000000001',
  'ADDRESS_PROOF_ADDRESS_CONSISTENCY',
  'Address consistency across address proof sources',
  'Compares address_proof.address evidence across distinct current source documents using normalised text comparison. Requires at least 2 distinct current sources.',
  ARRAY['address_proof.address'],
  'NORMALIZED_TEXT',
  2,
  true,
  NULL,
  20,
  true
);


-- =============================================================================
-- SECURITY REVIEW SUMMARY
-- =============================================================================
--
-- PUBLIC / anon:
--   kyc_requirement_rules: no privileges
--   kyc_consistency_rules: no privileges
--
-- authenticated:
--   kyc_requirement_rules: SELECT only (via RLS: AAL2 + active profile + same firm)
--   kyc_consistency_rules: SELECT only (via RLS: AAL2 + active profile + same firm)
--   INSERT / UPDATE / DELETE / TRUNCATE / REFERENCES / TRIGGER: none
--
-- service_role:
--   kyc_requirement_rules: SELECT only (bypasses RLS; no DML)
--   kyc_consistency_rules: SELECT only (bypasses RLS; no DML)
--   INSERT / UPDATE / DELETE / TRUNCATE / REFERENCES / TRIGGER: none
--
-- postgres (owner):
--   All privileges (applied via Supabase SQL Editor for configuration management)
--
-- RLS POLICY CHECKLIST
-- ────────────────────
-- ✓ No ambiguous column references (table-qualified firm_id in USING clauses)
-- ✓ No tautologies (firm_id compared to subquery, not to itself)
-- ✓ No cross-firm leakage (auth.uid() → profile → firm_id must match row)
-- ✓ Active profile check (p.is_active = true in subquery)
-- ✓ AAL2 enforced as RESTRICTIVE (cannot be bypassed by any PERMISSIVE policy)
-- ✓ Correct role list (all four: ADMIN, COMPLIANCE_OFFICER, RELATIONSHIP_MANAGER, VIEWER)
-- ✓ No unexpected browser write path (no INSERT/UPDATE/DELETE policies exist)
-- ✓ service_role gets SELECT only (no DML)
-- ✓ No service-role secrets referenced or exposed
-- ✓ No evidence values stored in these tables (configuration only)
-- =============================================================================
