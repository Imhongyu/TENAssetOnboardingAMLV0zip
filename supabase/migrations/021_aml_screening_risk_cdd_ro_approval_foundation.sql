-- ============================================================
-- Migration 021 — Phase 3D-3
-- AML Screening, Human Risk Determination, CDD Follow-up,
-- and Responsible Officer Approval Foundation
-- ============================================================
--
-- BASELINE: POST-PHASE-3D2-PASS (commit bc6b20c)
-- Migrations 001–020 are APPLIED and IMMUTABLE.
-- DO NOT APPLY without manual review.
--
-- TABLES CREATED (9)
-- ──────────────────
-- 1. public.aml_screening_records       — Refinitiv screening records, append/supersede
-- 2. public.aml_screening_potential_matches — potential match tracking per screening record
-- 3. public.aml_screening_match_events  — append-only match resolution event log
-- 4. public.aml_screening_evidence_links — evidence linked to screening records
-- 5. public.aml_risk_determinations     — human final risk category, append/supersede
-- 6. public.aml_cdd_requirement_instances — per-assessment CDD requirement instances
-- 7. public.aml_cdd_requirement_events  — append-only CDD action event log
-- 8. public.aml_cdd_evidence_links      — evidence linked to CDD requirement instances
-- 9. public.aml_ro_final_decisions      — RO APPROVED / RETURNED_FOR_REMEDIATION decisions
--
-- WRITE RPCs (11)
-- ───────────────
-- fn_save_aml_screening_record       — create or supersede a screening record (ADMIN/CO)
-- fn_finalize_aml_screening_record   — finalize a draft screening record (ADMIN/CO)
-- fn_record_aml_screening_match      — record a potential match on a finalized record (ADMIN/CO)
-- fn_resolve_aml_screening_match     — resolve a match (CLEARED/CONFIRMED) (ADMIN/CO)
-- fn_link_aml_screening_evidence     — link evidence to a screening record (ADMIN/CO)
-- fn_remove_aml_screening_evidence_link — soft-remove a screening evidence link (ADMIN/CO)
-- fn_finalize_aml_risk_determination — human risk category + atomic CDD instantiation (ADMIN/CO)
-- fn_record_aml_cdd_requirement_action — APPLIES/DOES_NOT_APPLY/COMPLETED/OPTIONAL_NOT_USED (ADMIN/CO)
-- fn_link_aml_cdd_evidence           — link evidence to a CDD instance (ADMIN/CO)
-- fn_remove_aml_cdd_evidence_link    — soft-remove a CDD evidence link (ADMIN/CO)
-- fn_record_aml_ro_final_decision    — APPROVED or RETURNED_FOR_REMEDIATION (RESPONSIBLE_OFFICER only)
--
-- READ-ONLY RPC (1)
-- ─────────────────
-- fn_get_aml_phase3d3_readiness      — readiness summary for RO approval (ADMIN/CO/RO)
--
-- VALIDATION TRIGGER FUNCTIONS (9, trigger-only, no EXECUTE grant to any role)
-- ─────────────────────────────────────────────────────────────────────────────
-- fn_trg_validate_aml_screening_record
-- fn_trg_validate_aml_screening_match
-- fn_trg_validate_aml_screening_match_event
-- fn_trg_validate_aml_screening_evidence_link
-- fn_trg_validate_aml_risk_determination
-- fn_trg_validate_aml_cdd_req_instance
-- fn_trg_validate_aml_cdd_req_event
-- fn_trg_validate_aml_cdd_evidence_link
-- fn_trg_validate_aml_ro_final_decision
--
-- ENUM ADDITION (pre-transaction)
-- ────────────────────────────────
-- user_role += 'RESPONSIBLE_OFFICER'
-- Placed outside BEGIN/COMMIT: ALTER TYPE ADD VALUE is non-transactional
-- in all supported PostgreSQL versions. The addition is idempotent
-- (IF NOT EXISTS). If the migration body later fails and rolls back, the
-- ENUM value remains harmlessly in the catalog with no tables or functions
-- referencing it; the next apply attempt proceeds normally.
--
-- RESPONSIBLE OFFICER AUTHORIZATION
-- ────────────────────────────────────
-- RESPONSIBLE_OFFICER is added additively to the existing user_role ENUM.
-- Existing ADMIN/COMPLIANCE_OFFICER gates are unchanged — no existing RPC
-- or RLS policy implicitly grants RO capability to those roles.
-- fn_record_aml_ro_final_decision gates exclusively on role = 'RESPONSIBLE_OFFICER'.
-- No parallel authorization system is created.
-- The RO final decision consolidates three explicit attestations:
--   management_approval_attested  — always required for APPROVED
--   compliance_review_attested    — always required for APPROVED
--   senior_mgmt_approval_attested — required and must be TRUE for HIGH-risk APPROVED
-- The spec requires these remain separate explicit attestations even though
-- they are recorded in one consolidated RO decision workflow.
--
-- SECURITY MODEL (consistent with Migrations 018–020)
-- ─────────────────────────────────────────────────────
--   • SECURITY DEFINER SET search_path = '' on all write RPCs and trigger functions
--   • REVOKE EXECUTE FROM PUBLIC, anon, service_role on all write RPCs
--   • REVOKE EXECUTE FROM PUBLIC, anon, authenticated, service_role on all trigger functions
--   • GRANT EXECUTE TO authenticated on write RPCs + readiness RPC
--   • AAL2 RESTRICTIVE RLS on all 9 tables
--   • firm-membership PERMISSIVE SELECT on all 9 tables
--   • REVOKE INSERT/UPDATE/DELETE/TRUNCATE FROM authenticated + service_role on all 9 tables
--   • Advisory locks: pg_catalog.pg_advisory_xact_lock with
--     pg_catalog.hashtextextended(<namespace_string>, 0)
--   • Row locks: SELECT ... FOR UPDATE on assessment + relevant anchor rows
--
-- ADVISORY LOCK NAMESPACES
-- ─────────────────────────
--   AML_SCREENING_RECORD    : fn_save_aml_screening_record, fn_finalize_aml_screening_record
--   AML_SCREENING_MATCH     : fn_record_aml_screening_match, fn_resolve_aml_screening_match
--   AML_SCREENING_EVLINK    : fn_link_aml_screening_evidence, fn_remove_aml_screening_evidence_link
--   AML_RISK_DETERMINATION  : fn_finalize_aml_risk_determination
--   AML_CDD_INSTANCE        : fn_record_aml_cdd_requirement_action
--   AML_CDD_EVLINK          : fn_link_aml_cdd_evidence, fn_remove_aml_cdd_evidence_link
--   AML_RO_DECISION         : fn_record_aml_ro_final_decision
--
-- AUDIT PRIVACY
-- ─────────────
-- audit_events payloads exclude all sensitive content:
--   screened names, Refinitiv output, match details, match resolution rationale,
--   human risk category, triggered answer values, deviation rationale,
--   CDD labels, CDD notes, management/compliance decision content, RO remarks,
--   document names/content, evidence purpose/notes.
-- Audit event names are generic:
--   AML_SCREENING_RECORDED / AML_SCREENING_FINALIZED / AML_SCREENING_SUPERSEDED
--   AML_SCREENING_MATCH_EVENT_RECORDED
--   AML_SCREENING_EVIDENCE_LINKED / AML_SCREENING_EVIDENCE_UNLINKED
--   AML_RISK_DETERMINATION_RECORDED / AML_RISK_DETERMINATION_SUPERSEDED
--   AML_CDD_ACTION_RECORDED
--   AML_CDD_EVIDENCE_LINKED / AML_CDD_EVIDENCE_UNLINKED
--   AML_RO_DECISION_RECORDED
--
-- EXCLUDED FROM THIS MIGRATION
-- ─────────────────────────────
-- Refinitiv API integration — not implemented (staff record results manually)
-- Additional screening vendors — REFINITIV is the only permitted provider
-- Continuous monitoring, PEP/adverse-media workflows
-- Q13 logic — awaiting TAML Compliance direction
-- TRUST Section C/D assumptions — awaiting TAML Compliance direction
-- Automated risk decisions, automatic rejection/closure, STR/SAR workflows
-- Application UI, API routes, TypeScript files
-- Live Supabase deployment
-- Documentation acceptance updates
-- Git commit or tag
--
-- NOT APPLIED. Supabase not changed.
-- DO NOT APPLY without manual review.
-- ============================================================

-- ============================================================
-- PRE-TRANSACTION: add RESPONSIBLE_OFFICER to user_role ENUM
-- ALTER TYPE ADD VALUE cannot run inside a transaction block.
-- ============================================================
ALTER TYPE public.user_role ADD VALUE IF NOT EXISTS 'RESPONSIBLE_OFFICER';

BEGIN;

-- ============================================================
-- SECTION 1 — public.aml_screening_records
-- ============================================================
--
-- One screening record per AML assessment (active = superseded_at IS NULL).
-- Append/supersede: every correction creates a new row with the same
-- record_key; the prior row is soft-deactivated (three-step pattern).
-- provider_code is always 'REFINITIV' — the only permitted screening vendor.
-- overall_result is set when recording (NO_HIT or POTENTIAL_MATCH).
-- finalized_at IS NULL = draft (editable via supersession);
-- finalized_at IS NOT NULL = finalized (immutable; correction requires supersession).
-- SENSITIVE: remarks, screened names (not stored here), Refinitiv output (not stored here).
-- WRITE PATH: exclusively via RPCs (ADMIN/CO only).

CREATE TABLE public.aml_screening_records (
  id                    UUID         PRIMARY KEY DEFAULT gen_random_uuid(),

  firm_id               UUID         NOT NULL REFERENCES public.firms(id)           ON DELETE RESTRICT,
  case_id               UUID         NOT NULL REFERENCES public.cases(id)           ON DELETE RESTRICT,
  aml_assessment_id     UUID         NOT NULL REFERENCES public.aml_assessments(id) ON DELETE RESTRICT,

  -- Stable logical identifier: inherited on supersession (mirrors SOW/SOF entry_key).
  record_key            UUID         NOT NULL,

  -- Only permitted provider: REFINITIV.
  provider_code         TEXT         NOT NULL
    CHECK (provider_code = 'REFINITIV'),

  -- Date the external Refinitiv search was performed (supplied by staff).
  search_date           DATE         NOT NULL,

  overall_result        TEXT         NOT NULL
    CHECK (overall_result IN ('NO_HIT', 'POTENTIAL_MATCH')),

  -- SFC/UNSC/OFAC/EU/OFSI/OTHER category indicators.
  -- Populated when relevant to a POTENTIAL_MATCH screening.
  hit_sfc               BOOLEAN      NOT NULL DEFAULT false,
  hit_unsc              BOOLEAN      NOT NULL DEFAULT false,
  hit_ofac              BOOLEAN      NOT NULL DEFAULT false,
  hit_eu                BOOLEAN      NOT NULL DEFAULT false,
  hit_ofsi              BOOLEAN      NOT NULL DEFAULT false,
  hit_other             BOOLEAN      NOT NULL DEFAULT false,

  -- Free-text remarks from screening staff. SENSITIVE: never log to audit.
  remarks               TEXT         NULL,

  -- Staff member who performed the screening.
  screened_by           UUID         NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,

  -- Timestamps
  created_at            TIMESTAMPTZ  NOT NULL DEFAULT now(),

  -- Finalization: NULL = draft; non-NULL = finalized (immutable without supersession).
  finalized_at          TIMESTAMPTZ  NULL,

  -- Supersession
  superseded_at         TIMESTAMPTZ  NULL,
  superseded_by         UUID         NULL REFERENCES public.aml_screening_records(id) ON DELETE RESTRICT,

  -- Category hit indicators only meaningful for POTENTIAL_MATCH
  CONSTRAINT aml_screening_hits_require_potential_match CHECK (
    overall_result = 'POTENTIAL_MATCH'
    OR (
      hit_sfc   = false AND hit_unsc  = false AND hit_ofac  = false AND
      hit_eu    = false AND hit_ofsi  = false AND hit_other = false
    )
  )
);

-- One active screening record per (firm, assessment).
CREATE UNIQUE INDEX uq_aml_screening_record_active
  ON public.aml_screening_records (firm_id, aml_assessment_id)
  WHERE superseded_at IS NULL;

CREATE INDEX aml_screening_records_firm_assessment_idx
  ON public.aml_screening_records (firm_id, aml_assessment_id, created_at DESC);

CREATE INDEX aml_screening_records_record_key_idx
  ON public.aml_screening_records (firm_id, record_key);

COMMENT ON TABLE public.aml_screening_records IS
  'Refinitiv screening records. Append/supersede with record_key stable across versions. '
  'SENSITIVE: remarks. Never copy remarks or Refinitiv output to audit_events or logs.';

COMMENT ON COLUMN public.aml_screening_records.remarks IS
  '⚠ SENSITIVE. Never copy to audit/security logs.';

ALTER TABLE public.aml_screening_records ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.aml_screening_records FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.aml_screening_records
  FROM authenticated, service_role;
GRANT SELECT ON public.aml_screening_records TO authenticated, service_role;

CREATE POLICY aml_screening_records_aal2
  ON public.aml_screening_records
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT (auth.jwt() -> 'aal')::text) = '"aal2"');

CREATE POLICY aml_screening_records_select
  ON public.aml_screening_records
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
       WHERE p.id = auth.uid() AND p.is_active = true
    )
  );


-- ── Tenant/parent consistency trigger for aml_screening_records ───────────────

CREATE OR REPLACE FUNCTION public.fn_trg_validate_aml_screening_record()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.cases c
     WHERE c.id = NEW.case_id AND c.firm_id = NEW.firm_id
  ) THEN
    RAISE EXCEPTION 'aml_screening_records: case_id does not belong to firm_id';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.aml_assessments a
     WHERE a.id = NEW.aml_assessment_id AND a.firm_id = NEW.firm_id AND a.case_id = NEW.case_id
  ) THEN
    RAISE EXCEPTION 'aml_screening_records: aml_assessment_id does not belong to the same firm and case';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p
     WHERE p.id = NEW.screened_by AND p.firm_id = NEW.firm_id
  ) THEN
    RAISE EXCEPTION 'aml_screening_records: screened_by profile does not belong to the same firm';
  END IF;

  IF NEW.superseded_by IS NOT NULL THEN
    IF NEW.superseded_by = NEW.id THEN
      RAISE EXCEPTION 'aml_screening_records: superseded_by must not reference the row itself';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.aml_screening_records prev
       WHERE prev.id = NEW.superseded_by
         AND prev.firm_id = NEW.firm_id
         AND prev.aml_assessment_id = NEW.aml_assessment_id
         AND prev.record_key = NEW.record_key
    ) THEN
      RAISE EXCEPTION 'aml_screening_records: superseded_by references a row with a different firm, assessment, or record_key';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_trg_validate_aml_screening_record()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_validate_aml_screening_record
  BEFORE INSERT OR UPDATE ON public.aml_screening_records
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_validate_aml_screening_record();


-- ============================================================
-- SECTION 2 — public.aml_screening_potential_matches
-- ============================================================
--
-- One row per potential match identified within a POTENTIAL_MATCH screening record.
-- match_status transitions: PENDING_HUMAN_REVIEW → CLEARED_FALSE_POSITIVE | CONFIRMED_MATCH.
-- Only an authorized human may resolve a match (fn_resolve_aml_screening_match).
-- A hit never automatically becomes a confirmed match.
-- Confirmed matches create a compliance hold that blocks RO approval.
-- SENSITIVE: match identity details are NOT stored here — only an internal reference code.

CREATE TABLE public.aml_screening_potential_matches (
  id                        UUID         PRIMARY KEY DEFAULT gen_random_uuid(),

  firm_id                   UUID         NOT NULL REFERENCES public.firms(id)                   ON DELETE RESTRICT,
  aml_screening_record_id   UUID         NOT NULL REFERENCES public.aml_screening_records(id)   ON DELETE RESTRICT,

  -- Internal reference code supplied by staff (e.g. Refinitiv internal hit ID).
  -- NOT the matched person's identity — no identity data stored here.
  match_reference           TEXT         NOT NULL
    CHECK (length(trim(match_reference)) > 0),

  match_status              TEXT         NOT NULL DEFAULT 'PENDING_HUMAN_REVIEW'
    CHECK (match_status IN ('PENDING_HUMAN_REVIEW', 'CLEARED_FALSE_POSITIVE', 'CONFIRMED_MATCH')),

  created_by                UUID         NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at                TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE INDEX aml_screening_potential_matches_record_idx
  ON public.aml_screening_potential_matches (firm_id, aml_screening_record_id);

CREATE INDEX aml_screening_potential_matches_pending_idx
  ON public.aml_screening_potential_matches (firm_id, aml_screening_record_id)
  WHERE match_status = 'PENDING_HUMAN_REVIEW';

COMMENT ON TABLE public.aml_screening_potential_matches IS
  'Potential matches on a screening record. Identity details NOT stored. '
  'A confirmed match creates a compliance hold blocking RO approval. '
  'No automatic resolution — human decision only.';

ALTER TABLE public.aml_screening_potential_matches ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.aml_screening_potential_matches FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.aml_screening_potential_matches
  FROM authenticated, service_role;
GRANT SELECT ON public.aml_screening_potential_matches TO authenticated, service_role;

CREATE POLICY aml_screening_potential_matches_aal2
  ON public.aml_screening_potential_matches
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT (auth.jwt() -> 'aal')::text) = '"aal2"');

CREATE POLICY aml_screening_potential_matches_select
  ON public.aml_screening_potential_matches
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
       WHERE p.id = auth.uid() AND p.is_active = true
    )
  );


-- ── Tenant/parent consistency trigger for aml_screening_potential_matches ─────

CREATE OR REPLACE FUNCTION public.fn_trg_validate_aml_screening_match()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.aml_screening_records sr
     WHERE sr.id = NEW.aml_screening_record_id AND sr.firm_id = NEW.firm_id
  ) THEN
    RAISE EXCEPTION 'aml_screening_potential_matches: aml_screening_record_id does not belong to firm_id';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p
     WHERE p.id = NEW.created_by AND p.firm_id = NEW.firm_id
  ) THEN
    RAISE EXCEPTION 'aml_screening_potential_matches: created_by profile does not belong to firm_id';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_trg_validate_aml_screening_match()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_validate_aml_screening_match
  BEFORE INSERT OR UPDATE ON public.aml_screening_potential_matches
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_validate_aml_screening_match();


-- ============================================================
-- SECTION 3 — public.aml_screening_match_events
-- ============================================================
--
-- Append-only event log for each potential match resolution step.
-- event_type records what happened; event_actor is the human who acted.
-- SENSITIVE: resolution rationale is NOT stored here — no sensitive
-- decision content in this table or its audit events.

CREATE TABLE public.aml_screening_match_events (
  id                           UUID         PRIMARY KEY DEFAULT gen_random_uuid(),

  firm_id                      UUID         NOT NULL REFERENCES public.firms(id)                         ON DELETE RESTRICT,
  aml_screening_match_id       UUID         NOT NULL REFERENCES public.aml_screening_potential_matches(id) ON DELETE RESTRICT,

  event_type                   TEXT         NOT NULL
    CHECK (event_type IN ('MATCH_RECORDED', 'CLEARED_FALSE_POSITIVE', 'CONFIRMED_MATCH')),

  event_actor                  UUID         NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  event_at                     TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE INDEX aml_screening_match_events_match_idx
  ON public.aml_screening_match_events (firm_id, aml_screening_match_id, event_at DESC);

COMMENT ON TABLE public.aml_screening_match_events IS
  'Append-only event log for screening match resolution. '
  'Resolution rationale NOT stored here — excluded from all audit logs.';

ALTER TABLE public.aml_screening_match_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.aml_screening_match_events FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.aml_screening_match_events
  FROM authenticated, service_role;
GRANT SELECT ON public.aml_screening_match_events TO authenticated, service_role;

CREATE POLICY aml_screening_match_events_aal2
  ON public.aml_screening_match_events
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT (auth.jwt() -> 'aal')::text) = '"aal2"');

CREATE POLICY aml_screening_match_events_select
  ON public.aml_screening_match_events
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
       WHERE p.id = auth.uid() AND p.is_active = true
    )
  );


-- ── Tenant/parent consistency trigger for aml_screening_match_events ──────────

CREATE OR REPLACE FUNCTION public.fn_trg_validate_aml_screening_match_event()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.aml_screening_potential_matches m
     WHERE m.id = NEW.aml_screening_match_id AND m.firm_id = NEW.firm_id
  ) THEN
    RAISE EXCEPTION 'aml_screening_match_events: aml_screening_match_id does not belong to firm_id';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p
     WHERE p.id = NEW.event_actor AND p.firm_id = NEW.firm_id
  ) THEN
    RAISE EXCEPTION 'aml_screening_match_events: event_actor profile does not belong to firm_id';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_trg_validate_aml_screening_match_event()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_validate_aml_screening_match_event
  BEFORE INSERT OR UPDATE ON public.aml_screening_match_events
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_validate_aml_screening_match_event();


-- ============================================================
-- SECTION 4 — public.aml_screening_evidence_links
-- ============================================================
--
-- Evidence links anchored to an AML screening record.
-- Mirrors Migration 020 aml_evidence_links controls:
--   • exactly one source (document / KYC fact / PI evidence)
--   • same-firm, same-case validation
--   • KYC/PI currentness fail-closed at link time (enforced in RPC)
--   • soft-delete via removed_at/removed_by preserves history
--   • relinking after removal is allowed
--   • no browser DML
--   • evidence content cannot automatically complete or resolve screening
-- SENSITIVE: notes, link_purpose_code excluded from audit payloads.

CREATE TABLE public.aml_screening_evidence_links (
  id                              UUID         PRIMARY KEY DEFAULT gen_random_uuid(),

  firm_id                         UUID         NOT NULL REFERENCES public.firms(id)                 ON DELETE RESTRICT,
  aml_screening_record_id         UUID         NOT NULL REFERENCES public.aml_screening_records(id)  ON DELETE RESTRICT,

  -- Exactly one source must be non-null.
  source_document_id              UUID         NULL REFERENCES public.documents(id)               ON DELETE RESTRICT,
  source_kyc_evidence_fact_id     UUID         NULL REFERENCES public.kyc_evidence_facts(id)      ON DELETE RESTRICT,
  source_pi_financial_evidence_id UUID         NULL REFERENCES public.pi_financial_evidence(id)   ON DELETE RESTRICT,

  link_purpose_code               TEXT         NOT NULL
    CHECK (length(trim(link_purpose_code)) > 0),

  notes                           TEXT         NULL,   -- ⚠ SENSITIVE — NEVER log to audit

  created_by                      UUID         NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at                      TIMESTAMPTZ  NOT NULL DEFAULT now(),

  removed_at                      TIMESTAMPTZ  NULL,
  removed_by                      UUID         NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,

  CONSTRAINT aml_screening_evlink_exactly_one_source CHECK (
    (CASE WHEN source_document_id              IS NOT NULL THEN 1 ELSE 0 END +
     CASE WHEN source_kyc_evidence_fact_id     IS NOT NULL THEN 1 ELSE 0 END +
     CASE WHEN source_pi_financial_evidence_id IS NOT NULL THEN 1 ELSE 0 END) = 1
  )
);

-- Active-duplicate prevention (3 source types).
CREATE UNIQUE INDEX uq_aml_screening_evlink_document
  ON public.aml_screening_evidence_links (aml_screening_record_id, source_document_id)
  WHERE removed_at IS NULL AND source_document_id IS NOT NULL;

CREATE UNIQUE INDEX uq_aml_screening_evlink_kyc
  ON public.aml_screening_evidence_links (aml_screening_record_id, source_kyc_evidence_fact_id)
  WHERE removed_at IS NULL AND source_kyc_evidence_fact_id IS NOT NULL;

CREATE UNIQUE INDEX uq_aml_screening_evlink_pi
  ON public.aml_screening_evidence_links (aml_screening_record_id, source_pi_financial_evidence_id)
  WHERE removed_at IS NULL AND source_pi_financial_evidence_id IS NOT NULL;

CREATE INDEX aml_screening_evlinks_active_idx
  ON public.aml_screening_evidence_links (firm_id, aml_screening_record_id)
  WHERE removed_at IS NULL;

COMMENT ON TABLE public.aml_screening_evidence_links IS
  'Evidence links for AML screening records. Soft-delete preserves history. '
  'SENSITIVE: notes excluded from all audit logs.';
COMMENT ON COLUMN public.aml_screening_evidence_links.notes IS
  '⚠ SENSITIVE. Never copy to audit/security logs.';

ALTER TABLE public.aml_screening_evidence_links ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.aml_screening_evidence_links FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.aml_screening_evidence_links
  FROM authenticated, service_role;
GRANT SELECT ON public.aml_screening_evidence_links TO authenticated, service_role;

CREATE POLICY aml_screening_evlinks_aal2
  ON public.aml_screening_evidence_links
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT (auth.jwt() -> 'aal')::text) = '"aal2"');

CREATE POLICY aml_screening_evlinks_select
  ON public.aml_screening_evidence_links
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
       WHERE p.id = auth.uid() AND p.is_active = true
    )
  );


-- ── Tenant/parent consistency trigger for aml_screening_evidence_links ─────────

CREATE OR REPLACE FUNCTION public.fn_trg_validate_aml_screening_evidence_link()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_case_id UUID;
BEGIN
  SELECT sr.case_id INTO v_case_id
    FROM public.aml_screening_records sr
   WHERE sr.id = NEW.aml_screening_record_id AND sr.firm_id = NEW.firm_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'aml_screening_evidence_links: aml_screening_record_id does not belong to firm_id';
  END IF;

  IF NEW.source_document_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.documents d
       WHERE d.id = NEW.source_document_id AND d.firm_id = NEW.firm_id AND d.case_id = v_case_id
    ) THEN
      RAISE EXCEPTION 'aml_screening_evidence_links: source_document_id does not belong to the same firm and case';
    END IF;
  END IF;

  IF NEW.source_kyc_evidence_fact_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.kyc_evidence_facts kef
       WHERE kef.id = NEW.source_kyc_evidence_fact_id AND kef.firm_id = NEW.firm_id AND kef.case_id = v_case_id
    ) THEN
      RAISE EXCEPTION 'aml_screening_evidence_links: source_kyc_evidence_fact_id does not belong to the same firm and case';
    END IF;
  END IF;

  IF NEW.source_pi_financial_evidence_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.pi_financial_evidence pfe
       WHERE pfe.id = NEW.source_pi_financial_evidence_id AND pfe.firm_id = NEW.firm_id AND pfe.case_id = v_case_id
    ) THEN
      RAISE EXCEPTION 'aml_screening_evidence_links: source_pi_financial_evidence_id does not belong to the same firm and case';
    END IF;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p
     WHERE p.id = NEW.created_by AND p.firm_id = NEW.firm_id
  ) THEN
    RAISE EXCEPTION 'aml_screening_evidence_links: created_by profile does not belong to firm_id';
  END IF;

  IF NEW.removed_by IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.profiles p
       WHERE p.id = NEW.removed_by AND p.firm_id = NEW.firm_id
    ) THEN
      RAISE EXCEPTION 'aml_screening_evidence_links: removed_by profile does not belong to firm_id';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_trg_validate_aml_screening_evidence_link()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_validate_aml_screening_evidence_link
  BEFORE INSERT OR UPDATE ON public.aml_screening_evidence_links
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_validate_aml_screening_evidence_link();


-- ============================================================
-- SECTION 5 — public.aml_risk_determinations
-- ============================================================
--
-- Human final risk category per AML assessment. Append/supersede:
-- one active row per (firm, aml_assessment_id).
-- presumptive_high and triggered_question_codes are computed by
-- fn_finalize_aml_risk_determination from stored responses + rules
-- (not trusted from the caller).
-- If presumptive_high=true and human_category != 'HIGH',
-- deviation_rationale must be non-empty (enforced by CHECK + RPC).
-- determination_key is stable across supersessions.
-- SENSITIVE: rationale, deviation_rationale excluded from audit payloads.

CREATE TABLE public.aml_risk_determinations (
  id                           UUID         PRIMARY KEY DEFAULT gen_random_uuid(),

  firm_id                      UUID         NOT NULL REFERENCES public.firms(id)           ON DELETE RESTRICT,
  case_id                      UUID         NOT NULL REFERENCES public.cases(id)           ON DELETE RESTRICT,
  aml_assessment_id            UUID         NOT NULL REFERENCES public.aml_assessments(id) ON DELETE RESTRICT,

  -- Stable cross-version identity (inherited on supersession).
  determination_key            UUID         NOT NULL,

  -- Presumptive-HIGH result computed from stored responses + aml_presumptive_high_rules.
  presumptive_high             BOOLEAN      NOT NULL,

  -- Question codes that fired HIGH rules (empty array when presumptive_high=false).
  triggered_question_codes     TEXT[]       NOT NULL DEFAULT '{}',

  -- Human final determination.
  human_category               TEXT         NOT NULL
    CHECK (human_category IN ('HIGH', 'MEDIUM', 'LOW')),

  -- Free text rationale. SENSITIVE: never log to audit.
  rationale                    TEXT         NOT NULL
    CHECK (length(trim(rationale)) > 0),

  -- Required when presumptive_high=true AND human_category != 'HIGH'.
  -- SENSITIVE: never log to audit.
  deviation_rationale          TEXT         NULL,

  -- Staff member recording the determination (ADMIN or COMPLIANCE_OFFICER).
  determined_by                UUID         NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  determined_at                TIMESTAMPTZ  NOT NULL DEFAULT now(),

  -- Questionnaire version snapshot for audit traceability.
  questionnaire_version_code   TEXT         NOT NULL,

  created_at                   TIMESTAMPTZ  NOT NULL DEFAULT now(),

  -- Supersession
  superseded_at                TIMESTAMPTZ  NULL,
  superseded_by                UUID         NULL REFERENCES public.aml_risk_determinations(id) ON DELETE RESTRICT,
  supersession_reason          TEXT         NULL,

  -- DB-level guard: deviation rationale required when overriding presumptive HIGH.
  CONSTRAINT chk_determination_deviation_rationale CHECK (
    NOT (presumptive_high = true AND human_category <> 'HIGH')
    OR (deviation_rationale IS NOT NULL AND length(trim(deviation_rationale)) > 0)
  )
);

-- One active determination per (firm, assessment).
CREATE UNIQUE INDEX uq_aml_risk_determination_active
  ON public.aml_risk_determinations (firm_id, aml_assessment_id)
  WHERE superseded_at IS NULL;

CREATE INDEX aml_risk_determinations_key_idx
  ON public.aml_risk_determinations (firm_id, determination_key);

CREATE INDEX aml_risk_determinations_assessment_idx
  ON public.aml_risk_determinations (firm_id, aml_assessment_id, created_at DESC);

COMMENT ON TABLE public.aml_risk_determinations IS
  'Human final AML risk category per assessment. Append/supersede. '
  'presumptive_high computed by DB RPC from stored responses + rules. '
  'SENSITIVE: rationale, deviation_rationale excluded from audit logs.';
COMMENT ON COLUMN public.aml_risk_determinations.rationale IS
  '⚠ SENSITIVE. Never copy to audit/security logs.';
COMMENT ON COLUMN public.aml_risk_determinations.deviation_rationale IS
  '⚠ SENSITIVE. Never copy to audit/security logs.';

ALTER TABLE public.aml_risk_determinations ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.aml_risk_determinations FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.aml_risk_determinations
  FROM authenticated, service_role;
GRANT SELECT ON public.aml_risk_determinations TO authenticated, service_role;

CREATE POLICY aml_risk_determinations_aal2
  ON public.aml_risk_determinations
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT (auth.jwt() -> 'aal')::text) = '"aal2"');

CREATE POLICY aml_risk_determinations_select
  ON public.aml_risk_determinations
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
       WHERE p.id = auth.uid() AND p.is_active = true
    )
  );


-- ── Tenant/parent consistency trigger for aml_risk_determinations ─────────────

CREATE OR REPLACE FUNCTION public.fn_trg_validate_aml_risk_determination()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.cases c
     WHERE c.id = NEW.case_id AND c.firm_id = NEW.firm_id
  ) THEN
    RAISE EXCEPTION 'aml_risk_determinations: case_id does not belong to firm_id';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.aml_assessments a
     WHERE a.id = NEW.aml_assessment_id AND a.firm_id = NEW.firm_id AND a.case_id = NEW.case_id
  ) THEN
    RAISE EXCEPTION 'aml_risk_determinations: aml_assessment_id does not belong to the same firm and case';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p
     WHERE p.id = NEW.determined_by AND p.firm_id = NEW.firm_id
  ) THEN
    RAISE EXCEPTION 'aml_risk_determinations: determined_by profile does not belong to firm_id';
  END IF;

  IF NEW.superseded_by IS NOT NULL THEN
    IF NEW.superseded_by = NEW.id THEN
      RAISE EXCEPTION 'aml_risk_determinations: superseded_by must not reference the row itself';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.aml_risk_determinations prev
       WHERE prev.id = NEW.superseded_by
         AND prev.firm_id = NEW.firm_id
         AND prev.aml_assessment_id = NEW.aml_assessment_id
         AND prev.determination_key = NEW.determination_key
    ) THEN
      RAISE EXCEPTION 'aml_risk_determinations: superseded_by references a row with a different firm, assessment, or determination_key';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_trg_validate_aml_risk_determination()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_validate_aml_risk_determination
  BEFORE INSERT OR UPDATE ON public.aml_risk_determinations
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_validate_aml_risk_determination();


-- ============================================================
-- SECTION 6 — public.aml_cdd_requirement_instances
-- ============================================================
--
-- One row per applicable CDD requirement, instantiated atomically by
-- fn_finalize_aml_risk_determination from aml_cdd_requirement_config.
-- Snapshots requirement_code, label, mode, and condition_code at instantiation
-- so the instance is self-describing even if config is later amended.
--
-- applicability_status (for CONDITIONAL requirements):
--   NOT_EVALUATED → human must decide APPLIES or DOES_NOT_APPLY
--   APPLIES        → requirement applies; completion required
--   DOES_NOT_APPLY → requirement does not apply; actor/rationale required
-- For REQUIRED and OPTIONAL, applicability_status = 'APPLIES' at instantiation.
--
-- completion_status:
--   PENDING          → not yet completed
--   COMPLETED        → human-confirmed complete
--   NOT_APPLICABLE   → CONDITIONAL determined DOES_NOT_APPLY
--   OPTIONAL_NOT_USED → OPTIONAL intentionally not used
--
-- Readiness gates:
--   REQUIRED: completion_status = 'COMPLETED'
--   CONDITIONAL: applicability_status != 'NOT_EVALUATED'
--                AND (DOES_NOT_APPLY → NOT_APPLICABLE, or APPLIES → COMPLETED)
--   OPTIONAL: never blocks readiness
--
-- SENSITIVE: notes excluded from audit payloads.

CREATE TABLE public.aml_cdd_requirement_instances (
  id                           UUID         PRIMARY KEY DEFAULT gen_random_uuid(),

  firm_id                      UUID         NOT NULL REFERENCES public.firms(id)                      ON DELETE RESTRICT,
  case_id                      UUID         NOT NULL REFERENCES public.cases(id)                      ON DELETE RESTRICT,
  aml_assessment_id            UUID         NOT NULL REFERENCES public.aml_assessments(id)            ON DELETE RESTRICT,
  aml_risk_determination_id    UUID         NOT NULL REFERENCES public.aml_risk_determinations(id)    ON DELETE RESTRICT,
  cdd_requirement_config_id    UUID         NOT NULL REFERENCES public.aml_cdd_requirement_config(id) ON DELETE RESTRICT,

  -- Snapshots at instantiation time.
  requirement_code_snapshot    TEXT         NOT NULL,
  requirement_label_snapshot   TEXT         NOT NULL,
  requirement_mode_snapshot    TEXT         NOT NULL
    CHECK (requirement_mode_snapshot IN ('REQUIRED', 'CONDITIONAL', 'OPTIONAL')),
  condition_code_snapshot      TEXT         NULL,
  client_applicability_snapshot TEXT        NOT NULL,

  -- Applicability: set by instantiation (REQUIRED/OPTIONAL → APPLIES) or human (CONDITIONAL).
  applicability_status         TEXT         NOT NULL DEFAULT 'NOT_EVALUATED'
    CHECK (applicability_status IN ('NOT_EVALUATED', 'APPLIES', 'DOES_NOT_APPLY')),

  -- CONDITIONAL DOES_NOT_APPLY: actor, timestamp, and rationale are required.
  does_not_apply_actor         UUID         NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  does_not_apply_at            TIMESTAMPTZ  NULL,
  does_not_apply_rationale     TEXT         NULL,  -- ⚠ SENSITIVE

  -- Completion
  completion_status            TEXT         NOT NULL DEFAULT 'PENDING'
    CHECK (completion_status IN ('PENDING', 'COMPLETED', 'NOT_APPLICABLE', 'OPTIONAL_NOT_USED')),

  completion_actor             UUID         NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  completion_at                TIMESTAMPTZ  NULL,

  notes                        TEXT         NULL,  -- ⚠ SENSITIVE — NEVER log to audit

  created_at                   TIMESTAMPTZ  NOT NULL DEFAULT now(),

  -- One instance per (determination × config item).
  UNIQUE (aml_risk_determination_id, cdd_requirement_config_id),

  -- NOT_APPLICABLE is only valid when applicability_status = DOES_NOT_APPLY.
  CONSTRAINT chk_cdd_instance_not_applicable CHECK (
    completion_status <> 'NOT_APPLICABLE'
    OR applicability_status = 'DOES_NOT_APPLY'
  ),

  -- OPTIONAL_NOT_USED is only valid for OPTIONAL mode.
  CONSTRAINT chk_cdd_instance_optional_not_used CHECK (
    completion_status <> 'OPTIONAL_NOT_USED'
    OR requirement_mode_snapshot = 'OPTIONAL'
  ),

  -- DOES_NOT_APPLY requires actor, timestamp, and rationale.
  CONSTRAINT chk_cdd_instance_does_not_apply_fields CHECK (
    applicability_status <> 'DOES_NOT_APPLY'
    OR (
      does_not_apply_actor IS NOT NULL
      AND does_not_apply_at IS NOT NULL
      AND does_not_apply_rationale IS NOT NULL
      AND length(trim(does_not_apply_rationale)) > 0
    )
  )
);

CREATE INDEX aml_cdd_req_instances_determination_idx
  ON public.aml_cdd_requirement_instances (firm_id, aml_risk_determination_id);

CREATE INDEX aml_cdd_req_instances_assessment_idx
  ON public.aml_cdd_requirement_instances (firm_id, aml_assessment_id);

COMMENT ON TABLE public.aml_cdd_requirement_instances IS
  'Per-assessment CDD requirement instances, instantiated from aml_cdd_requirement_config '
  'by fn_finalize_aml_risk_determination. SENSITIVE: notes, does_not_apply_rationale excluded from audit.';
COMMENT ON COLUMN public.aml_cdd_requirement_instances.notes IS
  '⚠ SENSITIVE. Never copy to audit/security logs.';
COMMENT ON COLUMN public.aml_cdd_requirement_instances.does_not_apply_rationale IS
  '⚠ SENSITIVE. Never copy to audit/security logs.';

ALTER TABLE public.aml_cdd_requirement_instances ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.aml_cdd_requirement_instances FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.aml_cdd_requirement_instances
  FROM authenticated, service_role;
GRANT SELECT ON public.aml_cdd_requirement_instances TO authenticated, service_role;

CREATE POLICY aml_cdd_req_instances_aal2
  ON public.aml_cdd_requirement_instances
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT (auth.jwt() -> 'aal')::text) = '"aal2"');

CREATE POLICY aml_cdd_req_instances_select
  ON public.aml_cdd_requirement_instances
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
       WHERE p.id = auth.uid() AND p.is_active = true
    )
  );


-- ── Tenant/parent consistency trigger for aml_cdd_requirement_instances ────────

CREATE OR REPLACE FUNCTION public.fn_trg_validate_aml_cdd_req_instance()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.aml_risk_determinations rd
     WHERE rd.id = NEW.aml_risk_determination_id
       AND rd.firm_id = NEW.firm_id
       AND rd.aml_assessment_id = NEW.aml_assessment_id
  ) THEN
    RAISE EXCEPTION 'aml_cdd_requirement_instances: aml_risk_determination_id does not belong to the same firm and assessment';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.aml_cdd_requirement_config rc
     WHERE rc.id = NEW.cdd_requirement_config_id AND rc.firm_id = NEW.firm_id
  ) THEN
    RAISE EXCEPTION 'aml_cdd_requirement_instances: cdd_requirement_config_id does not belong to firm_id';
  END IF;

  IF NEW.does_not_apply_actor IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.profiles p
       WHERE p.id = NEW.does_not_apply_actor AND p.firm_id = NEW.firm_id
    ) THEN
      RAISE EXCEPTION 'aml_cdd_requirement_instances: does_not_apply_actor profile does not belong to firm_id';
    END IF;
  END IF;

  IF NEW.completion_actor IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.profiles p
       WHERE p.id = NEW.completion_actor AND p.firm_id = NEW.firm_id
    ) THEN
      RAISE EXCEPTION 'aml_cdd_requirement_instances: completion_actor profile does not belong to firm_id';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_trg_validate_aml_cdd_req_instance()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_validate_aml_cdd_req_instance
  BEFORE INSERT OR UPDATE ON public.aml_cdd_requirement_instances
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_validate_aml_cdd_req_instance();


-- ============================================================
-- SECTION 7 — public.aml_cdd_requirement_events
-- ============================================================
--
-- Append-only event log for CDD action steps.
-- SENSITIVE: CDD labels, notes, and rationale are NOT stored here.

CREATE TABLE public.aml_cdd_requirement_events (
  id                              UUID         PRIMARY KEY DEFAULT gen_random_uuid(),

  firm_id                         UUID         NOT NULL REFERENCES public.firms(id)                         ON DELETE RESTRICT,
  aml_cdd_requirement_instance_id UUID         NOT NULL REFERENCES public.aml_cdd_requirement_instances(id) ON DELETE RESTRICT,

  event_type                      TEXT         NOT NULL
    CHECK (event_type IN (
      'INSTANCE_CREATED',
      'APPLIES_CONFIRMED',
      'DOES_NOT_APPLY_CONFIRMED',
      'COMPLETED',
      'OPTIONAL_NOT_USED',
      'OPTIONAL_COMPLETED'
    )),

  event_actor                     UUID         NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  event_at                        TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE INDEX aml_cdd_req_events_instance_idx
  ON public.aml_cdd_requirement_events (firm_id, aml_cdd_requirement_instance_id, event_at DESC);

COMMENT ON TABLE public.aml_cdd_requirement_events IS
  'Append-only event log for CDD requirement actions. CDD labels and rationale NOT stored here.';

ALTER TABLE public.aml_cdd_requirement_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.aml_cdd_requirement_events FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.aml_cdd_requirement_events
  FROM authenticated, service_role;
GRANT SELECT ON public.aml_cdd_requirement_events TO authenticated, service_role;

CREATE POLICY aml_cdd_req_events_aal2
  ON public.aml_cdd_requirement_events
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT (auth.jwt() -> 'aal')::text) = '"aal2"');

CREATE POLICY aml_cdd_req_events_select
  ON public.aml_cdd_requirement_events
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
       WHERE p.id = auth.uid() AND p.is_active = true
    )
  );


-- ── Tenant/parent consistency trigger for aml_cdd_requirement_events ───────────

CREATE OR REPLACE FUNCTION public.fn_trg_validate_aml_cdd_req_event()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.aml_cdd_requirement_instances inst
     WHERE inst.id = NEW.aml_cdd_requirement_instance_id AND inst.firm_id = NEW.firm_id
  ) THEN
    RAISE EXCEPTION 'aml_cdd_requirement_events: aml_cdd_requirement_instance_id does not belong to firm_id';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p
     WHERE p.id = NEW.event_actor AND p.firm_id = NEW.firm_id
  ) THEN
    RAISE EXCEPTION 'aml_cdd_requirement_events: event_actor profile does not belong to firm_id';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_trg_validate_aml_cdd_req_event()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_validate_aml_cdd_req_event
  BEFORE INSERT OR UPDATE ON public.aml_cdd_requirement_events
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_validate_aml_cdd_req_event();


-- ============================================================
-- SECTION 8 — public.aml_cdd_evidence_links
-- ============================================================
--
-- Evidence links anchored to an aml_cdd_requirement_instances row.
-- Same controls as aml_screening_evidence_links:
--   • exactly one source; no browser DML
--   • soft-delete preserves history; relinking after removal is allowed
--   • evidence content cannot automatically mark CDD complete
--   • AI extraction cannot complete CDD
-- SENSITIVE: notes, link_purpose_code excluded from audit.

CREATE TABLE public.aml_cdd_evidence_links (
  id                              UUID         PRIMARY KEY DEFAULT gen_random_uuid(),

  firm_id                         UUID         NOT NULL REFERENCES public.firms(id)                         ON DELETE RESTRICT,
  aml_cdd_requirement_instance_id UUID         NOT NULL REFERENCES public.aml_cdd_requirement_instances(id) ON DELETE RESTRICT,

  source_document_id              UUID         NULL REFERENCES public.documents(id)               ON DELETE RESTRICT,
  source_kyc_evidence_fact_id     UUID         NULL REFERENCES public.kyc_evidence_facts(id)      ON DELETE RESTRICT,
  source_pi_financial_evidence_id UUID         NULL REFERENCES public.pi_financial_evidence(id)   ON DELETE RESTRICT,

  link_purpose_code               TEXT         NOT NULL
    CHECK (length(trim(link_purpose_code)) > 0),

  notes                           TEXT         NULL,   -- ⚠ SENSITIVE — NEVER log to audit

  created_by                      UUID         NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at                      TIMESTAMPTZ  NOT NULL DEFAULT now(),

  removed_at                      TIMESTAMPTZ  NULL,
  removed_by                      UUID         NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,

  CONSTRAINT aml_cdd_evlink_exactly_one_source CHECK (
    (CASE WHEN source_document_id              IS NOT NULL THEN 1 ELSE 0 END +
     CASE WHEN source_kyc_evidence_fact_id     IS NOT NULL THEN 1 ELSE 0 END +
     CASE WHEN source_pi_financial_evidence_id IS NOT NULL THEN 1 ELSE 0 END) = 1
  )
);

-- Active-duplicate prevention.
CREATE UNIQUE INDEX uq_aml_cdd_evlink_document
  ON public.aml_cdd_evidence_links (aml_cdd_requirement_instance_id, source_document_id)
  WHERE removed_at IS NULL AND source_document_id IS NOT NULL;

CREATE UNIQUE INDEX uq_aml_cdd_evlink_kyc
  ON public.aml_cdd_evidence_links (aml_cdd_requirement_instance_id, source_kyc_evidence_fact_id)
  WHERE removed_at IS NULL AND source_kyc_evidence_fact_id IS NOT NULL;

CREATE UNIQUE INDEX uq_aml_cdd_evlink_pi
  ON public.aml_cdd_evidence_links (aml_cdd_requirement_instance_id, source_pi_financial_evidence_id)
  WHERE removed_at IS NULL AND source_pi_financial_evidence_id IS NOT NULL;

CREATE INDEX aml_cdd_evlinks_active_idx
  ON public.aml_cdd_evidence_links (firm_id, aml_cdd_requirement_instance_id)
  WHERE removed_at IS NULL;

COMMENT ON TABLE public.aml_cdd_evidence_links IS
  'Evidence links for CDD requirement instances. Soft-delete preserves history. '
  'SENSITIVE: notes excluded from all audit logs.';
COMMENT ON COLUMN public.aml_cdd_evidence_links.notes IS
  '⚠ SENSITIVE. Never copy to audit/security logs.';

ALTER TABLE public.aml_cdd_evidence_links ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.aml_cdd_evidence_links FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.aml_cdd_evidence_links
  FROM authenticated, service_role;
GRANT SELECT ON public.aml_cdd_evidence_links TO authenticated, service_role;

CREATE POLICY aml_cdd_evlinks_aal2
  ON public.aml_cdd_evidence_links
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT (auth.jwt() -> 'aal')::text) = '"aal2"');

CREATE POLICY aml_cdd_evlinks_select
  ON public.aml_cdd_evidence_links
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
       WHERE p.id = auth.uid() AND p.is_active = true
    )
  );


-- ── Tenant/parent consistency trigger for aml_cdd_evidence_links ───────────────

CREATE OR REPLACE FUNCTION public.fn_trg_validate_aml_cdd_evidence_link()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_case_id UUID;
BEGIN
  SELECT c.case_id INTO v_case_id
    FROM public.aml_cdd_requirement_instances c
   WHERE c.id = NEW.aml_cdd_requirement_instance_id AND c.firm_id = NEW.firm_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'aml_cdd_evidence_links: aml_cdd_requirement_instance_id does not belong to firm_id';
  END IF;

  IF NEW.source_document_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.documents d
       WHERE d.id = NEW.source_document_id AND d.firm_id = NEW.firm_id AND d.case_id = v_case_id
    ) THEN
      RAISE EXCEPTION 'aml_cdd_evidence_links: source_document_id does not belong to the same firm and case';
    END IF;
  END IF;

  IF NEW.source_kyc_evidence_fact_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.kyc_evidence_facts kef
       WHERE kef.id = NEW.source_kyc_evidence_fact_id AND kef.firm_id = NEW.firm_id AND kef.case_id = v_case_id
    ) THEN
      RAISE EXCEPTION 'aml_cdd_evidence_links: source_kyc_evidence_fact_id does not belong to the same firm and case';
    END IF;
  END IF;

  IF NEW.source_pi_financial_evidence_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.pi_financial_evidence pfe
       WHERE pfe.id = NEW.source_pi_financial_evidence_id AND pfe.firm_id = NEW.firm_id AND pfe.case_id = v_case_id
    ) THEN
      RAISE EXCEPTION 'aml_cdd_evidence_links: source_pi_financial_evidence_id does not belong to the same firm and case';
    END IF;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p
     WHERE p.id = NEW.created_by AND p.firm_id = NEW.firm_id
  ) THEN
    RAISE EXCEPTION 'aml_cdd_evidence_links: created_by profile does not belong to firm_id';
  END IF;

  IF NEW.removed_by IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.profiles p
       WHERE p.id = NEW.removed_by AND p.firm_id = NEW.firm_id
    ) THEN
      RAISE EXCEPTION 'aml_cdd_evidence_links: removed_by profile does not belong to firm_id';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_trg_validate_aml_cdd_evidence_link()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_validate_aml_cdd_evidence_link
  BEFORE INSERT OR UPDATE ON public.aml_cdd_evidence_links
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_validate_aml_cdd_evidence_link();


-- ============================================================
-- SECTION 9 — public.aml_ro_final_decisions
-- ============================================================
--
-- Immutable RO decision records. Each row is permanent.
-- Returned decisions remain in history; a later approval is a new row.
-- The RO final decision consolidates three separate explicit attestations:
--   management_approval_attested:     always required for APPROVED
--   compliance_review_attested:       always required for APPROVED
--   senior_mgmt_approval_attested:    required (and must be TRUE) for HIGH APPROVED
-- For HIGH-risk APPROVED decisions, management approval also represents
-- senior-management approval; these remain three separate boolean columns.
-- SENSITIVE: remarks excluded from audit payloads.
-- No automatic client rejection or case closure on RETURNED_FOR_REMEDIATION.

CREATE TABLE public.aml_ro_final_decisions (
  id                              UUID         PRIMARY KEY DEFAULT gen_random_uuid(),

  firm_id                         UUID         NOT NULL REFERENCES public.firms(id)                   ON DELETE RESTRICT,
  case_id                         UUID         NOT NULL REFERENCES public.cases(id)                   ON DELETE RESTRICT,
  aml_assessment_id               UUID         NOT NULL REFERENCES public.aml_assessments(id)         ON DELETE RESTRICT,
  aml_risk_determination_id       UUID         NOT NULL REFERENCES public.aml_risk_determinations(id) ON DELETE RESTRICT,

  decision                        TEXT         NOT NULL
    CHECK (decision IN ('APPROVED', 'RETURNED_FOR_REMEDIATION')),

  -- Three separate attestations — must remain distinct columns.
  management_approval_attested    BOOLEAN      NOT NULL,
  compliance_review_attested      BOOLEAN      NOT NULL,
  -- For HIGH risk: represents senior-management approval; required=true for APPROVED.
  -- For non-HIGH: recorded as supplied but not gate-checked.
  senior_mgmt_approval_attested   BOOLEAN      NOT NULL DEFAULT false,

  -- Responsible Officer who recorded the decision.
  ro_actor                        UUID         NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  decided_at                      TIMESTAMPTZ  NOT NULL DEFAULT now(),

  -- Free-text RO remarks. SENSITIVE: never log to audit.
  remarks                         TEXT         NULL,

  created_at                      TIMESTAMPTZ  NOT NULL DEFAULT now(),

  -- DB-level guard: APPROVED requires both core attestations.
  CONSTRAINT chk_ro_approved_attestations CHECK (
    decision <> 'APPROVED'
    OR (management_approval_attested = true AND compliance_review_attested = true)
  )
);

CREATE INDEX aml_ro_final_decisions_assessment_idx
  ON public.aml_ro_final_decisions (firm_id, aml_assessment_id, decided_at DESC);

CREATE INDEX aml_ro_final_decisions_determination_idx
  ON public.aml_ro_final_decisions (firm_id, aml_risk_determination_id);

COMMENT ON TABLE public.aml_ro_final_decisions IS
  'Immutable RO APPROVED/RETURNED_FOR_REMEDIATION decisions. '
  'Three explicit attestation columns required (management, compliance, senior-mgmt for HIGH). '
  'SENSITIVE: remarks excluded from audit logs. No automatic case closure.';
COMMENT ON COLUMN public.aml_ro_final_decisions.remarks IS
  '⚠ SENSITIVE. Never copy to audit/security logs.';

ALTER TABLE public.aml_ro_final_decisions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.aml_ro_final_decisions FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.aml_ro_final_decisions
  FROM authenticated, service_role;
GRANT SELECT ON public.aml_ro_final_decisions TO authenticated, service_role;

CREATE POLICY aml_ro_final_decisions_aal2
  ON public.aml_ro_final_decisions
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT (auth.jwt() -> 'aal')::text) = '"aal2"');

CREATE POLICY aml_ro_final_decisions_select
  ON public.aml_ro_final_decisions
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id FROM public.profiles p
       WHERE p.id = auth.uid() AND p.is_active = true
    )
  );


-- ── Tenant/parent consistency trigger for aml_ro_final_decisions ───────────────

CREATE OR REPLACE FUNCTION public.fn_trg_validate_aml_ro_final_decision()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.cases c
     WHERE c.id = NEW.case_id AND c.firm_id = NEW.firm_id
  ) THEN
    RAISE EXCEPTION 'aml_ro_final_decisions: case_id does not belong to firm_id';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.aml_assessments a
     WHERE a.id = NEW.aml_assessment_id AND a.firm_id = NEW.firm_id AND a.case_id = NEW.case_id
  ) THEN
    RAISE EXCEPTION 'aml_ro_final_decisions: aml_assessment_id does not belong to the same firm and case';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.aml_risk_determinations rd
     WHERE rd.id = NEW.aml_risk_determination_id
       AND rd.firm_id = NEW.firm_id
       AND rd.aml_assessment_id = NEW.aml_assessment_id
  ) THEN
    RAISE EXCEPTION 'aml_ro_final_decisions: aml_risk_determination_id does not belong to the same firm and assessment';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p
     WHERE p.id = NEW.ro_actor AND p.firm_id = NEW.firm_id
  ) THEN
    RAISE EXCEPTION 'aml_ro_final_decisions: ro_actor profile does not belong to firm_id';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_trg_validate_aml_ro_final_decision()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_validate_aml_ro_final_decision
  BEFORE INSERT OR UPDATE ON public.aml_ro_final_decisions
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_validate_aml_ro_final_decision();


-- ============================================================
-- SECTION 10 — fn_save_aml_screening_record (SECURITY DEFINER)
-- ============================================================
--
-- Creates a new Refinitiv screening record (p_record_key IS NULL) or
-- supersedes an existing active record (p_record_key = prior record_key).
-- Uses the Migration-019-safe three-step supersession pattern.
-- Role: ADMIN or COMPLIANCE_OFFICER.
-- The provider is always 'REFINITIV' — enforced at table level.
-- Remarks are SENSITIVE and must not appear in audit payloads.

CREATE OR REPLACE FUNCTION public.fn_save_aml_screening_record(
  p_case_id           UUID,
  p_aml_assessment_id UUID,
  p_record_key        UUID,     -- NULL = new; non-NULL = supersede existing active record
  p_search_date       DATE,
  p_overall_result    TEXT,
  p_remarks           TEXT     DEFAULT NULL,
  p_hit_sfc           BOOLEAN  DEFAULT false,
  p_hit_unsc          BOOLEAN  DEFAULT false,
  p_hit_ofac          BOOLEAN  DEFAULT false,
  p_hit_eu            BOOLEAN  DEFAULT false,
  p_hit_ofsi          BOOLEAN  DEFAULT false,
  p_hit_other         BOOLEAN  DEFAULT false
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
  v_rec_key    UUID;
BEGIN
  -- ── 1. Auth ───────────────────────────────────────────────────────────────
  SELECT p.id, p.firm_id, p.role, p.is_active
    INTO v_profile
    FROM public.profiles p
   WHERE p.id = auth.uid() AND p.is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_save_aml_screening_record: not authenticated or profile inactive';
  END IF;

  -- ── 2. AAL2 ───────────────────────────────────────────────────────────────
  IF (SELECT (auth.jwt() -> 'aal')::text) IS DISTINCT FROM '"aal2"' THEN
    RAISE EXCEPTION 'fn_save_aml_screening_record: AAL2 MFA required';
  END IF;

  -- ── 3. Role ───────────────────────────────────────────────────────────────
  IF v_profile.role NOT IN ('ADMIN', 'COMPLIANCE_OFFICER') THEN
    RAISE EXCEPTION 'fn_save_aml_screening_record: ADMIN or COMPLIANCE_OFFICER role required';
  END IF;

  -- ── 4. Validate parameters ────────────────────────────────────────────────
  IF p_search_date IS NULL THEN
    RAISE EXCEPTION 'fn_save_aml_screening_record: p_search_date must not be NULL';
  END IF;

  IF p_overall_result NOT IN ('NO_HIT', 'POTENTIAL_MATCH') THEN
    RAISE EXCEPTION 'fn_save_aml_screening_record: invalid p_overall_result ''%''', p_overall_result;
  END IF;

  -- Category hits only meaningful for POTENTIAL_MATCH (table CHECK handles the constraint)
  IF p_overall_result = 'NO_HIT' AND (
    COALESCE(p_hit_sfc, false) OR COALESCE(p_hit_unsc, false) OR
    COALESCE(p_hit_ofac, false) OR COALESCE(p_hit_eu, false) OR
    COALESCE(p_hit_ofsi, false) OR COALESCE(p_hit_other, false)
  ) THEN
    RAISE EXCEPTION 'fn_save_aml_screening_record: hit_* indicators must all be false when overall_result is NO_HIT';
  END IF;

  -- ── 5. Advisory lock: (firm × assessment) ────────────────────────────────
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'AML_SCREENING_RECORD:' || v_profile.firm_id::text || ':' || p_aml_assessment_id::text, 0
    )
  );

  -- ── 6. Validate assessment (active, same firm, same case) — row lock ──────
  SELECT id, firm_id, case_id, superseded_at
    INTO v_assessment
    FROM public.aml_assessments
   WHERE id = p_aml_assessment_id AND firm_id = v_profile.firm_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_save_aml_screening_record: assessment not found or belongs to different firm';
  END IF;
  IF v_assessment.superseded_at IS NOT NULL THEN
    RAISE EXCEPTION 'fn_save_aml_screening_record: assessment is superseded';
  END IF;
  IF v_assessment.case_id <> p_case_id THEN
    RAISE EXCEPTION 'fn_save_aml_screening_record: p_case_id does not match the assessment''s case';
  END IF;

  -- ── 7. Resolve record_key; find existing active record if superseding ─────
  v_new_id := gen_random_uuid();

  IF p_record_key IS NULL THEN
    v_rec_key := gen_random_uuid();
  ELSE
    v_rec_key := p_record_key;
    SELECT id INTO v_old_id
      FROM public.aml_screening_records
     WHERE firm_id = v_profile.firm_id
       AND aml_assessment_id = p_aml_assessment_id
       AND record_key = v_rec_key
       AND superseded_at IS NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'fn_save_aml_screening_record: p_record_key % does not identify an active screening record for this firm/assessment',
        p_record_key;
    END IF;
  END IF;

  -- ── 8. Step C: Deactivate existing active record ──────────────────────────
  IF v_old_id IS NOT NULL THEN
    UPDATE public.aml_screening_records
       SET superseded_at = now(), superseded_by = NULL
     WHERE id = v_old_id;
  END IF;

  -- ── 9. Step D: Insert new record ──────────────────────────────────────────
  INSERT INTO public.aml_screening_records (
    id,
    firm_id, case_id, aml_assessment_id,
    record_key,
    provider_code, search_date, overall_result,
    hit_sfc, hit_unsc, hit_ofac, hit_eu, hit_ofsi, hit_other,
    remarks,
    screened_by
  ) VALUES (
    v_new_id,
    v_profile.firm_id, p_case_id, p_aml_assessment_id,
    v_rec_key,
    'REFINITIV', p_search_date, p_overall_result,
    COALESCE(p_hit_sfc, false), COALESCE(p_hit_unsc, false),
    COALESCE(p_hit_ofac, false), COALESCE(p_hit_eu, false),
    COALESCE(p_hit_ofsi, false), COALESCE(p_hit_other, false),
    p_remarks,
    auth.uid()
  );

  -- ── 10. Step E: Back-fill superseded_by ───────────────────────────────────
  IF v_old_id IS NOT NULL THEN
    UPDATE public.aml_screening_records
       SET superseded_by = v_new_id
     WHERE id = v_old_id;
  END IF;

  -- ── 11. Audit event — metadata only; remarks NOT logged ───────────────────
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type,
    entity_type, entity_id, description, new_value
  ) VALUES (
    v_profile.firm_id, p_case_id, auth.uid(),
    'AML_SCREENING_RECORDED',
    'AML_SCREENING_RECORD', v_new_id::TEXT,
    'AML screening record saved',
    jsonb_build_object(
      'screening_record_id', v_new_id,
      'assessment_id',       p_aml_assessment_id,
      'record_key',          v_rec_key,
      'action',              CASE WHEN v_old_id IS NOT NULL THEN 'SUPERSEDED' ELSE 'CREATED' END
      -- overall_result, remarks, hit indicators NOT included
    )
  );

  RETURN v_new_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_save_aml_screening_record(UUID, UUID, UUID, DATE, TEXT, TEXT, BOOLEAN, BOOLEAN, BOOLEAN, BOOLEAN, BOOLEAN, BOOLEAN)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.fn_save_aml_screening_record(UUID, UUID, UUID, DATE, TEXT, TEXT, BOOLEAN, BOOLEAN, BOOLEAN, BOOLEAN, BOOLEAN, BOOLEAN)
  TO authenticated;


-- ============================================================
-- SECTION 11 — fn_finalize_aml_screening_record (SECURITY DEFINER)
-- ============================================================
--
-- Sets finalized_at = now() on an active draft screening record.
-- A finalized record cannot be edited; corrections require supersession.
-- Role: ADMIN or COMPLIANCE_OFFICER.

CREATE OR REPLACE FUNCTION public.fn_finalize_aml_screening_record(
  p_aml_screening_record_id UUID
)
  RETURNS VOID
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_profile RECORD;
  v_record  RECORD;
BEGIN
  -- ── 1. Auth ───────────────────────────────────────────────────────────────
  SELECT p.id, p.firm_id, p.role, p.is_active
    INTO v_profile
    FROM public.profiles p
   WHERE p.id = auth.uid() AND p.is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_finalize_aml_screening_record: not authenticated or profile inactive';
  END IF;

  -- ── 2. AAL2 ───────────────────────────────────────────────────────────────
  IF (SELECT (auth.jwt() -> 'aal')::text) IS DISTINCT FROM '"aal2"' THEN
    RAISE EXCEPTION 'fn_finalize_aml_screening_record: AAL2 MFA required';
  END IF;

  -- ── 3. Role ───────────────────────────────────────────────────────────────
  IF v_profile.role NOT IN ('ADMIN', 'COMPLIANCE_OFFICER') THEN
    RAISE EXCEPTION 'fn_finalize_aml_screening_record: ADMIN or COMPLIANCE_OFFICER role required';
  END IF;

  -- ── 4. Fetch record — row lock ────────────────────────────────────────────
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'AML_SCREENING_RECORD:' || v_profile.firm_id::text || ':' || p_aml_screening_record_id::text, 0
    )
  );

  SELECT id, firm_id, case_id, aml_assessment_id, finalized_at, superseded_at
    INTO v_record
    FROM public.aml_screening_records
   WHERE id = p_aml_screening_record_id AND firm_id = v_profile.firm_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_finalize_aml_screening_record: record not found or belongs to different firm';
  END IF;
  IF v_record.superseded_at IS NOT NULL THEN
    RAISE EXCEPTION 'fn_finalize_aml_screening_record: record is already superseded';
  END IF;
  IF v_record.finalized_at IS NOT NULL THEN
    RAISE EXCEPTION 'fn_finalize_aml_screening_record: record is already finalized';
  END IF;

  -- ── 5. Set finalized_at ───────────────────────────────────────────────────
  UPDATE public.aml_screening_records
     SET finalized_at = now()
   WHERE id = p_aml_screening_record_id;

  -- ── 6. Audit event ────────────────────────────────────────────────────────
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type,
    entity_type, entity_id, description, new_value
  ) VALUES (
    v_profile.firm_id, v_record.case_id, auth.uid(),
    'AML_SCREENING_FINALIZED',
    'AML_SCREENING_RECORD', p_aml_screening_record_id::TEXT,
    'AML screening record finalized',
    jsonb_build_object(
      'screening_record_id', p_aml_screening_record_id,
      'assessment_id',       v_record.aml_assessment_id
    )
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_finalize_aml_screening_record(UUID)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.fn_finalize_aml_screening_record(UUID)
  TO authenticated;


-- ============================================================
-- SECTION 12 — fn_record_aml_screening_match (SECURITY DEFINER)
-- ============================================================
--
-- Records a potential match on a POTENTIAL_MATCH finalized screening record.
-- Creates an aml_screening_potential_matches row (status = PENDING_HUMAN_REVIEW)
-- and an aml_screening_match_events row (event_type = MATCH_RECORDED).
-- A hit does not automatically become a confirmed match.
-- Role: ADMIN or COMPLIANCE_OFFICER.

CREATE OR REPLACE FUNCTION public.fn_record_aml_screening_match(
  p_aml_screening_record_id UUID,
  p_match_reference         TEXT
)
  RETURNS UUID
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_profile RECORD;
  v_record  RECORD;
  v_new_id  UUID;
BEGIN
  -- ── 1. Auth ───────────────────────────────────────────────────────────────
  SELECT p.id, p.firm_id, p.role, p.is_active
    INTO v_profile
    FROM public.profiles p
   WHERE p.id = auth.uid() AND p.is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_record_aml_screening_match: not authenticated or profile inactive';
  END IF;

  -- ── 2. AAL2 ───────────────────────────────────────────────────────────────
  IF (SELECT (auth.jwt() -> 'aal')::text) IS DISTINCT FROM '"aal2"' THEN
    RAISE EXCEPTION 'fn_record_aml_screening_match: AAL2 MFA required';
  END IF;

  -- ── 3. Role ───────────────────────────────────────────────────────────────
  IF v_profile.role NOT IN ('ADMIN', 'COMPLIANCE_OFFICER') THEN
    RAISE EXCEPTION 'fn_record_aml_screening_match: ADMIN or COMPLIANCE_OFFICER role required';
  END IF;

  -- ── 4. Validate match_reference ───────────────────────────────────────────
  IF p_match_reference IS NULL OR length(trim(p_match_reference)) = 0 THEN
    RAISE EXCEPTION 'fn_record_aml_screening_match: match_reference must not be blank';
  END IF;

  -- ── 5. Advisory lock ──────────────────────────────────────────────────────
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'AML_SCREENING_MATCH:' || v_profile.firm_id::text || ':' || p_aml_screening_record_id::text, 0
    )
  );

  -- ── 6. Fetch and validate screening record ────────────────────────────────
  SELECT id, firm_id, case_id, aml_assessment_id, overall_result, finalized_at, superseded_at
    INTO v_record
    FROM public.aml_screening_records
   WHERE id = p_aml_screening_record_id AND firm_id = v_profile.firm_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_record_aml_screening_match: screening record not found or belongs to different firm';
  END IF;
  IF v_record.superseded_at IS NOT NULL THEN
    RAISE EXCEPTION 'fn_record_aml_screening_match: screening record is superseded';
  END IF;
  IF v_record.finalized_at IS NULL THEN
    RAISE EXCEPTION 'fn_record_aml_screening_match: screening record must be finalized before recording matches';
  END IF;
  IF v_record.overall_result <> 'POTENTIAL_MATCH' THEN
    RAISE EXCEPTION 'fn_record_aml_screening_match: matches can only be recorded on POTENTIAL_MATCH screening records';
  END IF;

  -- ── 7. Create match row ───────────────────────────────────────────────────
  v_new_id := gen_random_uuid();

  INSERT INTO public.aml_screening_potential_matches (
    id, firm_id, aml_screening_record_id, match_reference, match_status, created_by
  ) VALUES (
    v_new_id, v_profile.firm_id, p_aml_screening_record_id,
    p_match_reference, 'PENDING_HUMAN_REVIEW', auth.uid()
  );

  -- ── 8. Append event ───────────────────────────────────────────────────────
  INSERT INTO public.aml_screening_match_events (
    firm_id, aml_screening_match_id, event_type, event_actor
  ) VALUES (
    v_profile.firm_id, v_new_id, 'MATCH_RECORDED', auth.uid()
  );

  -- ── 9. Audit event — match identity NOT logged ────────────────────────────
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type,
    entity_type, entity_id, description, new_value
  ) VALUES (
    v_profile.firm_id, v_record.case_id, auth.uid(),
    'AML_SCREENING_MATCH_EVENT_RECORDED',
    'AML_SCREENING_MATCH', v_new_id::TEXT,
    'AML screening potential match recorded',
    jsonb_build_object(
      'match_id',            v_new_id,
      'screening_record_id', p_aml_screening_record_id,
      'assessment_id',       v_record.aml_assessment_id,
      'event_type',          'MATCH_RECORDED'
      -- match_reference NOT included — potential match details are sensitive
    )
  );

  RETURN v_new_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_record_aml_screening_match(UUID, TEXT)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.fn_record_aml_screening_match(UUID, TEXT)
  TO authenticated;


-- ============================================================
-- SECTION 13 — fn_resolve_aml_screening_match (SECURITY DEFINER)
-- ============================================================
--
-- Resolves a PENDING_HUMAN_REVIEW potential match.
-- p_resolution: 'CLEARED_FALSE_POSITIVE' | 'CONFIRMED_MATCH'.
-- A confirmed match blocks RO approval (enforced in fn_record_aml_ro_final_decision).
-- Confirmed matches do NOT automatically assign HIGH risk, reject the customer,
-- freeze assets, or submit any regulatory report.
-- Role: ADMIN or COMPLIANCE_OFFICER.

CREATE OR REPLACE FUNCTION public.fn_resolve_aml_screening_match(
  p_aml_screening_match_id UUID,
  p_resolution             TEXT   -- 'CLEARED_FALSE_POSITIVE' | 'CONFIRMED_MATCH'
)
  RETURNS VOID
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_profile  RECORD;
  v_match    RECORD;
  v_case_id  UUID;
  v_asmt_id  UUID;
BEGIN
  -- ── 1. Auth ───────────────────────────────────────────────────────────────
  SELECT p.id, p.firm_id, p.role, p.is_active
    INTO v_profile
    FROM public.profiles p
   WHERE p.id = auth.uid() AND p.is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_resolve_aml_screening_match: not authenticated or profile inactive';
  END IF;

  -- ── 2. AAL2 ───────────────────────────────────────────────────────────────
  IF (SELECT (auth.jwt() -> 'aal')::text) IS DISTINCT FROM '"aal2"' THEN
    RAISE EXCEPTION 'fn_resolve_aml_screening_match: AAL2 MFA required';
  END IF;

  -- ── 3. Role ───────────────────────────────────────────────────────────────
  IF v_profile.role NOT IN ('ADMIN', 'COMPLIANCE_OFFICER') THEN
    RAISE EXCEPTION 'fn_resolve_aml_screening_match: ADMIN or COMPLIANCE_OFFICER role required';
  END IF;

  -- ── 4. Validate resolution ────────────────────────────────────────────────
  IF p_resolution NOT IN ('CLEARED_FALSE_POSITIVE', 'CONFIRMED_MATCH') THEN
    RAISE EXCEPTION 'fn_resolve_aml_screening_match: invalid p_resolution ''%''', p_resolution;
  END IF;

  -- ── 5. Advisory lock ──────────────────────────────────────────────────────
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'AML_SCREENING_MATCH:' || v_profile.firm_id::text || ':' || p_aml_screening_match_id::text, 0
    )
  );

  -- ── 6. Fetch match ────────────────────────────────────────────────────────
  SELECT m.id, m.firm_id, m.aml_screening_record_id, m.match_status
    INTO v_match
    FROM public.aml_screening_potential_matches m
   WHERE m.id = p_aml_screening_match_id AND m.firm_id = v_profile.firm_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_resolve_aml_screening_match: match not found or belongs to different firm';
  END IF;
  IF v_match.match_status <> 'PENDING_HUMAN_REVIEW' THEN
    RAISE EXCEPTION 'fn_resolve_aml_screening_match: match is already resolved (status: %)',
      v_match.match_status;
  END IF;

  -- Fetch case_id and assessment_id for audit.
  SELECT sr.case_id, sr.aml_assessment_id INTO v_case_id, v_asmt_id
    FROM public.aml_screening_records sr
   WHERE sr.id = v_match.aml_screening_record_id AND sr.firm_id = v_profile.firm_id;

  -- ── 7. Update match status ────────────────────────────────────────────────
  UPDATE public.aml_screening_potential_matches
     SET match_status = p_resolution
   WHERE id = p_aml_screening_match_id;

  -- ── 8. Append event ───────────────────────────────────────────────────────
  INSERT INTO public.aml_screening_match_events (
    firm_id, aml_screening_match_id, event_type, event_actor
  ) VALUES (
    v_profile.firm_id, p_aml_screening_match_id, p_resolution, auth.uid()
  );

  -- ── 9. Audit event — resolution rationale NOT logged ─────────────────────
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type,
    entity_type, entity_id, description, new_value
  ) VALUES (
    v_profile.firm_id, v_case_id, auth.uid(),
    'AML_SCREENING_MATCH_EVENT_RECORDED',
    'AML_SCREENING_MATCH', p_aml_screening_match_id::TEXT,
    'AML screening match resolved',
    jsonb_build_object(
      'match_id',            p_aml_screening_match_id,
      'screening_record_id', v_match.aml_screening_record_id,
      'assessment_id',       v_asmt_id,
      'event_type',          p_resolution
      -- resolution rationale NOT included — sensitive
    )
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_resolve_aml_screening_match(UUID, TEXT)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.fn_resolve_aml_screening_match(UUID, TEXT)
  TO authenticated;


-- ============================================================
-- SECTION 14 — fn_link_aml_screening_evidence (SECURITY DEFINER)
-- ============================================================
--
-- Links exactly one evidence source to a screening record.
-- Mirrors Migration 020 fn_link_aml_evidence controls:
--   • KYC/PI currentness fail-closed
--   • document positive status allowlist
--   • same-firm, same-case validation
--   • notes and link_purpose_code excluded from audit
-- Role: ADMIN or COMPLIANCE_OFFICER.

CREATE OR REPLACE FUNCTION public.fn_link_aml_screening_evidence(
  p_aml_screening_record_id         UUID,
  p_link_purpose_code               TEXT,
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
  v_record       RECORD;
  v_source_count INT;
  v_source_type  TEXT;
  v_new_id       UUID;
  v_doc          RECORD;
  v_kyc_fact     RECORD;
  v_pi_fact      RECORD;
BEGIN
  -- ── 1. Auth ───────────────────────────────────────────────────────────────
  SELECT p.id, p.firm_id, p.role, p.is_active
    INTO v_profile
    FROM public.profiles p
   WHERE p.id = auth.uid() AND p.is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_link_aml_screening_evidence: not authenticated or profile inactive';
  END IF;

  -- ── 2. AAL2 ───────────────────────────────────────────────────────────────
  IF (SELECT (auth.jwt() -> 'aal')::text) IS DISTINCT FROM '"aal2"' THEN
    RAISE EXCEPTION 'fn_link_aml_screening_evidence: AAL2 MFA required';
  END IF;

  -- ── 3. Role ───────────────────────────────────────────────────────────────
  IF v_profile.role NOT IN ('ADMIN', 'COMPLIANCE_OFFICER') THEN
    RAISE EXCEPTION 'fn_link_aml_screening_evidence: ADMIN or COMPLIANCE_OFFICER role required';
  END IF;

  -- ── 4. link_purpose_code ─────────────────────────────────────────────────
  IF p_link_purpose_code IS NULL OR length(trim(p_link_purpose_code)) = 0 THEN
    RAISE EXCEPTION 'fn_link_aml_screening_evidence: link_purpose_code must not be blank';
  END IF;

  -- ── 5. Exactly one source ─────────────────────────────────────────────────
  v_source_count :=
    (CASE WHEN p_source_document_id              IS NOT NULL THEN 1 ELSE 0 END) +
    (CASE WHEN p_source_kyc_evidence_fact_id     IS NOT NULL THEN 1 ELSE 0 END) +
    (CASE WHEN p_source_pi_financial_evidence_id IS NOT NULL THEN 1 ELSE 0 END);
  IF v_source_count <> 1 THEN
    RAISE EXCEPTION 'fn_link_aml_screening_evidence: exactly one evidence source must be provided; got %',
      v_source_count;
  END IF;

  -- ── 6. Validate screening record (active, same firm) — row lock ───────────
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'AML_SCREENING_EVLINK:' || v_profile.firm_id::text || ':' || p_aml_screening_record_id::text, 0
    )
  );

  SELECT id, firm_id, case_id, aml_assessment_id, superseded_at
    INTO v_record
    FROM public.aml_screening_records
   WHERE id = p_aml_screening_record_id AND firm_id = v_profile.firm_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_link_aml_screening_evidence: screening record not found or belongs to different firm';
  END IF;
  IF v_record.superseded_at IS NOT NULL THEN
    RAISE EXCEPTION 'fn_link_aml_screening_evidence: screening record is superseded';
  END IF;

  -- ── 7. Validate source (same firm + same case + currentness) ──────────────
  IF p_source_document_id IS NOT NULL THEN
    v_source_type := 'DOCUMENT';
    SELECT d.firm_id, d.case_id, d.status INTO v_doc
      FROM public.documents d WHERE d.id = p_source_document_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'fn_link_aml_screening_evidence: document % not found', p_source_document_id;
    END IF;
    IF v_doc.firm_id <> v_profile.firm_id THEN
      RAISE EXCEPTION 'fn_link_aml_screening_evidence: document % belongs to a different firm', p_source_document_id;
    END IF;
    IF v_doc.case_id <> v_record.case_id THEN
      RAISE EXCEPTION 'fn_link_aml_screening_evidence: document % belongs to a different case', p_source_document_id;
    END IF;
    IF v_doc.status NOT IN ('Uploaded', 'Processing', 'Verified') THEN
      RAISE EXCEPTION 'fn_link_aml_screening_evidence: document % is not in a usable state (status: ''%'')',
        p_source_document_id, v_doc.status;
    END IF;
  END IF;

  IF p_source_kyc_evidence_fact_id IS NOT NULL THEN
    v_source_type := 'KYC_FACT';
    SELECT kef.firm_id, kef.case_id, kef.source_document_id, kef.source_extraction_id INTO v_kyc_fact
      FROM public.kyc_evidence_facts kef WHERE kef.id = p_source_kyc_evidence_fact_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'fn_link_aml_screening_evidence: KYC evidence fact % not found', p_source_kyc_evidence_fact_id;
    END IF;
    IF v_kyc_fact.firm_id <> v_profile.firm_id THEN
      RAISE EXCEPTION 'fn_link_aml_screening_evidence: KYC evidence fact % belongs to a different firm', p_source_kyc_evidence_fact_id;
    END IF;
    IF v_kyc_fact.case_id <> v_record.case_id THEN
      RAISE EXCEPTION 'fn_link_aml_screening_evidence: KYC evidence fact % belongs to a different case', p_source_kyc_evidence_fact_id;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.document_extractions de
       WHERE de.id = v_kyc_fact.source_extraction_id
         AND de.document_id = v_kyc_fact.source_document_id
         AND de.version = (SELECT MAX(de2.version) FROM public.document_extractions de2 WHERE de2.document_id = v_kyc_fact.source_document_id)
    ) THEN
      RAISE EXCEPTION 'fn_link_aml_screening_evidence: KYC evidence fact % is not current (fail-closed Phase 3A currentness)',
        p_source_kyc_evidence_fact_id;
    END IF;
  END IF;

  IF p_source_pi_financial_evidence_id IS NOT NULL THEN
    v_source_type := 'PI_EVIDENCE';
    SELECT pfe.firm_id, pfe.case_id, pfe.source_document_id, pfe.source_extraction_id INTO v_pi_fact
      FROM public.pi_financial_evidence pfe WHERE pfe.id = p_source_pi_financial_evidence_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'fn_link_aml_screening_evidence: PI evidence % not found', p_source_pi_financial_evidence_id;
    END IF;
    IF v_pi_fact.firm_id <> v_profile.firm_id THEN
      RAISE EXCEPTION 'fn_link_aml_screening_evidence: PI evidence % belongs to a different firm', p_source_pi_financial_evidence_id;
    END IF;
    IF v_pi_fact.case_id <> v_record.case_id THEN
      RAISE EXCEPTION 'fn_link_aml_screening_evidence: PI evidence % belongs to a different case', p_source_pi_financial_evidence_id;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.document_extractions de
       WHERE de.id = v_pi_fact.source_extraction_id
         AND de.document_id = v_pi_fact.source_document_id
         AND de.version = (SELECT MAX(de2.version) FROM public.document_extractions de2 WHERE de2.document_id = v_pi_fact.source_document_id)
    ) THEN
      RAISE EXCEPTION 'fn_link_aml_screening_evidence: PI evidence % is not current (fail-closed Phase 3C-1 currentness)',
        p_source_pi_financial_evidence_id;
    END IF;
  END IF;

  -- ── 8. Insert link ────────────────────────────────────────────────────────
  v_new_id := gen_random_uuid();

  INSERT INTO public.aml_screening_evidence_links (
    id, firm_id, aml_screening_record_id,
    source_document_id, source_kyc_evidence_fact_id, source_pi_financial_evidence_id,
    link_purpose_code, notes, created_by
  ) VALUES (
    v_new_id, v_profile.firm_id, p_aml_screening_record_id,
    p_source_document_id, p_source_kyc_evidence_fact_id, p_source_pi_financial_evidence_id,
    p_link_purpose_code, p_notes, auth.uid()
  );

  -- ── 9. Audit event — notes and link_purpose_code NOT logged ───────────────
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type,
    entity_type, entity_id, description, new_value
  ) VALUES (
    v_profile.firm_id, v_record.case_id, auth.uid(),
    'AML_SCREENING_EVIDENCE_LINKED',
    'AML_SCREENING_EVLINK', v_new_id::TEXT,
    'AML screening evidence link created',
    jsonb_build_object(
      'evidence_link_id',    v_new_id,
      'screening_record_id', p_aml_screening_record_id,
      'assessment_id',       v_record.aml_assessment_id,
      'source_type',         v_source_type
    )
  );

  RETURN v_new_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_link_aml_screening_evidence(UUID, TEXT, UUID, UUID, UUID, TEXT)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.fn_link_aml_screening_evidence(UUID, TEXT, UUID, UUID, UUID, TEXT)
  TO authenticated;


-- ============================================================
-- SECTION 15 — fn_remove_aml_screening_evidence_link (SECURITY DEFINER)
-- ============================================================
--
-- Soft-removes an active screening evidence link.
-- Rejects removal when the parent screening record is superseded.
-- Role: ADMIN or COMPLIANCE_OFFICER.

CREATE OR REPLACE FUNCTION public.fn_remove_aml_screening_evidence_link(
  p_evidence_link_id UUID
)
  RETURNS VOID
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_profile    RECORD;
  v_link       RECORD;
  v_source_type TEXT;
BEGIN
  -- ── 1. Auth ───────────────────────────────────────────────────────────────
  SELECT p.id, p.firm_id, p.role, p.is_active
    INTO v_profile
    FROM public.profiles p
   WHERE p.id = auth.uid() AND p.is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_remove_aml_screening_evidence_link: not authenticated or profile inactive';
  END IF;

  -- ── 2. AAL2 ───────────────────────────────────────────────────────────────
  IF (SELECT (auth.jwt() -> 'aal')::text) IS DISTINCT FROM '"aal2"' THEN
    RAISE EXCEPTION 'fn_remove_aml_screening_evidence_link: AAL2 MFA required';
  END IF;

  -- ── 3. Role ───────────────────────────────────────────────────────────────
  IF v_profile.role NOT IN ('ADMIN', 'COMPLIANCE_OFFICER') THEN
    RAISE EXCEPTION 'fn_remove_aml_screening_evidence_link: ADMIN or COMPLIANCE_OFFICER role required';
  END IF;

  -- ── 4. Fetch link + parent record ─────────────────────────────────────────
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'AML_SCREENING_EVLINK:' || v_profile.firm_id::text || ':' || p_evidence_link_id::text, 0
    )
  );

  SELECT l.id, l.firm_id, l.aml_screening_record_id, l.removed_at,
         l.source_document_id, l.source_kyc_evidence_fact_id, l.source_pi_financial_evidence_id,
         sr.case_id, sr.aml_assessment_id, sr.superseded_at AS record_superseded_at
    INTO v_link
    FROM public.aml_screening_evidence_links l
    JOIN public.aml_screening_records sr ON sr.id = l.aml_screening_record_id
   WHERE l.id = p_evidence_link_id AND l.firm_id = v_profile.firm_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_remove_aml_screening_evidence_link: link not found or belongs to different firm';
  END IF;
  IF v_link.removed_at IS NOT NULL THEN
    RAISE EXCEPTION 'fn_remove_aml_screening_evidence_link: link is already removed';
  END IF;
  IF v_link.record_superseded_at IS NOT NULL THEN
    RAISE EXCEPTION 'fn_remove_aml_screening_evidence_link: cannot modify evidence links of a superseded screening record';
  END IF;

  v_source_type := CASE
    WHEN v_link.source_document_id              IS NOT NULL THEN 'DOCUMENT'
    WHEN v_link.source_kyc_evidence_fact_id     IS NOT NULL THEN 'KYC_FACT'
    WHEN v_link.source_pi_financial_evidence_id IS NOT NULL THEN 'PI_EVIDENCE'
  END;

  -- ── 5. Soft-delete ────────────────────────────────────────────────────────
  UPDATE public.aml_screening_evidence_links
     SET removed_at = now(), removed_by = auth.uid()
   WHERE id = p_evidence_link_id;

  -- ── 6. Audit event ────────────────────────────────────────────────────────
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type,
    entity_type, entity_id, description, new_value
  ) VALUES (
    v_profile.firm_id, v_link.case_id, auth.uid(),
    'AML_SCREENING_EVIDENCE_UNLINKED',
    'AML_SCREENING_EVLINK', p_evidence_link_id::TEXT,
    'AML screening evidence link removed',
    jsonb_build_object(
      'evidence_link_id',    p_evidence_link_id,
      'screening_record_id', v_link.aml_screening_record_id,
      'assessment_id',       v_link.aml_assessment_id,
      'source_type',         v_source_type
    )
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_remove_aml_screening_evidence_link(UUID)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.fn_remove_aml_screening_evidence_link(UUID)
  TO authenticated;


-- ============================================================
-- SECTION 16 — fn_finalize_aml_risk_determination (SECURITY DEFINER)
-- ============================================================
--
-- Records the human AML risk determination and atomically instantiates
-- the applicable CDD requirements from aml_cdd_requirement_config.
--
-- The RPC computes presumptive_high and triggered_question_codes internally
-- from stored aml_responses + aml_presumptive_high_rules (not from caller).
-- The caller supplies only the human decision: category, rationale,
-- and deviation_rationale (required when overriding presumptive HIGH).
--
-- Supersession: if an active determination exists for this assessment,
-- it is superseded atomically. Its downstream CDD instances and any
-- RO decisions remain as historical records; a new CDD instance set
-- is created for the successor determination.
--
-- CDD instantiation:
--   HIGH  → Enhanced CDD requirements
--   MEDIUM → Standard CDD requirements
--   LOW   → Simplified CDD requirements
--   applicability_status at instantiation:
--     REQUIRED  → 'APPLIES' (no human decision needed)
--     CONDITIONAL → 'NOT_EVALUATED' (human must decide APPLIES/DOES_NOT_APPLY)
--     OPTIONAL  → 'APPLIES' (inherently applicable; human decides whether to use)
--   client_applicability filter:
--     'ALL' → always instantiated
--     'CORPORATE_PARTNERSHIP_TRUST' → only when client_type_snapshot != 'INDIVIDUAL'
--
-- Role: ADMIN or COMPLIANCE_OFFICER.

CREATE OR REPLACE FUNCTION public.fn_finalize_aml_risk_determination(
  p_aml_assessment_id   UUID,
  p_human_category      TEXT,   -- 'HIGH' | 'MEDIUM' | 'LOW'
  p_rationale           TEXT,
  p_deviation_rationale TEXT    DEFAULT NULL,
  p_supersession_reason TEXT    DEFAULT NULL
)
  RETURNS UUID
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_profile             RECORD;
  v_assessment          RECORD;
  v_version_code        TEXT;
  v_new_id              UUID;
  v_old_id              UUID;
  v_det_key             UUID;
  v_presumptive_high    BOOLEAN;
  v_triggered_codes     TEXT[];
  v_rule                RECORD;
  v_risk_cat_id         UUID;
  v_cdd_req             RECORD;
  v_inst_appl_status    TEXT;
BEGIN
  -- ── 1. Auth ───────────────────────────────────────────────────────────────
  SELECT p.id, p.firm_id, p.role, p.is_active
    INTO v_profile
    FROM public.profiles p
   WHERE p.id = auth.uid() AND p.is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_finalize_aml_risk_determination: not authenticated or profile inactive';
  END IF;

  -- ── 2. AAL2 ───────────────────────────────────────────────────────────────
  IF (SELECT (auth.jwt() -> 'aal')::text) IS DISTINCT FROM '"aal2"' THEN
    RAISE EXCEPTION 'fn_finalize_aml_risk_determination: AAL2 MFA required';
  END IF;

  -- ── 3. Role ───────────────────────────────────────────────────────────────
  IF v_profile.role NOT IN ('ADMIN', 'COMPLIANCE_OFFICER') THEN
    RAISE EXCEPTION 'fn_finalize_aml_risk_determination: ADMIN or COMPLIANCE_OFFICER role required';
  END IF;

  -- ── 4. Validate parameters ────────────────────────────────────────────────
  IF p_human_category NOT IN ('HIGH', 'MEDIUM', 'LOW') THEN
    RAISE EXCEPTION 'fn_finalize_aml_risk_determination: invalid p_human_category ''%''', p_human_category;
  END IF;
  IF p_rationale IS NULL OR length(trim(p_rationale)) = 0 THEN
    RAISE EXCEPTION 'fn_finalize_aml_risk_determination: p_rationale must not be blank';
  END IF;

  -- ── 5. Advisory lock: (firm × assessment) ────────────────────────────────
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'AML_RISK_DETERMINATION:' || v_profile.firm_id::text || ':' || p_aml_assessment_id::text, 0
    )
  );

  -- ── 6. Validate assessment (active, same firm) — row lock ─────────────────
  SELECT id, firm_id, case_id, client_type_snapshot,
         questionnaire_version_id, superseded_at
    INTO v_assessment
    FROM public.aml_assessments
   WHERE id = p_aml_assessment_id AND firm_id = v_profile.firm_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_finalize_aml_risk_determination: assessment not found or belongs to different firm';
  END IF;
  IF v_assessment.superseded_at IS NOT NULL THEN
    RAISE EXCEPTION 'fn_finalize_aml_risk_determination: assessment is superseded';
  END IF;

  -- ── 7. Get questionnaire version code snapshot ────────────────────────────
  SELECT version_code INTO v_version_code
    FROM public.aml_questionnaire_versions
   WHERE id = v_assessment.questionnaire_version_id;

  -- ── 8. Compute presumptive_high from stored responses + rules (DB-authoritative)
  v_presumptive_high := false;
  v_triggered_codes  := '{}';

  FOR v_rule IN
    SELECT r.id AS rule_id,
           qc.question_code,
           qc.id AS q_id
      FROM public.aml_presumptive_high_rules r
      JOIN public.aml_question_config qc ON qc.id = r.question_config_id
     WHERE r.firm_id                   = v_profile.firm_id
       AND r.questionnaire_version_id  = v_assessment.questionnaire_version_id
       AND r.trigger_response_value    = 'YES'
       AND r.risk_outcome              = 'HIGH'
       AND r.is_active                 = true
  LOOP
    -- Check if there is a current (not superseded) active response with yes_no=true
    IF EXISTS (
      SELECT 1
        FROM public.aml_responses resp
       WHERE resp.firm_id           = v_profile.firm_id
         AND resp.aml_assessment_id = p_aml_assessment_id
         AND resp.question_config_id = v_rule.q_id
         AND resp.superseded_at      IS NULL
         AND (resp.response_value ->> 'yes_no')::boolean = true
    ) THEN
      v_presumptive_high := true;
      v_triggered_codes  := v_triggered_codes || v_rule.question_code;
    END IF;
  END LOOP;

  -- ── 9. Validate deviation_rationale when overriding presumptive HIGH ───────
  IF v_presumptive_high AND p_human_category <> 'HIGH' THEN
    IF p_deviation_rationale IS NULL OR length(trim(p_deviation_rationale)) = 0 THEN
      RAISE EXCEPTION 'fn_finalize_aml_risk_determination: deviation_rationale is required when overriding a presumptive HIGH determination with category ''%''',
        p_human_category;
    END IF;
  END IF;

  -- ── 10. Pre-generate new determination ID ────────────────────────────────
  v_new_id := gen_random_uuid();

  -- ── 11. Supersede existing active determination (if any) ─────────────────
  SELECT id, determination_key
    INTO v_old_id, v_det_key
    FROM public.aml_risk_determinations
   WHERE firm_id           = v_profile.firm_id
     AND aml_assessment_id = p_aml_assessment_id
     AND superseded_at      IS NULL;

  IF FOUND THEN
    UPDATE public.aml_risk_determinations
       SET superseded_at = now(), superseded_by = NULL
     WHERE id = v_old_id;

    INSERT INTO public.audit_events (
      firm_id, case_id, user_id, event_type,
      entity_type, entity_id, description, new_value
    ) VALUES (
      v_profile.firm_id, v_assessment.case_id, auth.uid(),
      'AML_RISK_DETERMINATION_SUPERSEDED',
      'AML_RISK_DETERMINATION', v_old_id::TEXT,
      'AML risk determination superseded by new determination',
      jsonb_build_object(
        'superseded_determination_id', v_old_id,
        'new_determination_id',        v_new_id
      )
    );
  ELSE
    v_det_key := gen_random_uuid();
  END IF;

  -- ── 12. Insert new determination ──────────────────────────────────────────
  INSERT INTO public.aml_risk_determinations (
    id,
    firm_id, case_id, aml_assessment_id,
    determination_key,
    presumptive_high,
    triggered_question_codes,
    human_category,
    rationale,
    deviation_rationale,
    determined_by, determined_at,
    questionnaire_version_code
  ) VALUES (
    v_new_id,
    v_profile.firm_id, v_assessment.case_id, p_aml_assessment_id,
    v_det_key,
    v_presumptive_high,
    v_triggered_codes,
    p_human_category,
    p_rationale,
    CASE WHEN v_presumptive_high AND p_human_category <> 'HIGH' THEN p_deviation_rationale ELSE NULL END,
    auth.uid(), now(),
    COALESCE(v_version_code, '')
  );

  -- Back-fill superseded_by on prior determination.
  IF v_old_id IS NOT NULL THEN
    UPDATE public.aml_risk_determinations
       SET superseded_by = v_new_id,
           supersession_reason = p_supersession_reason
     WHERE id = v_old_id;
  END IF;

  -- ── 13. Lookup risk category config for CDD instantiation ─────────────────
  SELECT rc.id INTO v_risk_cat_id
    FROM public.aml_risk_category_config rc
   WHERE rc.firm_id                   = v_profile.firm_id
     AND rc.questionnaire_version_id  = v_assessment.questionnaire_version_id
     AND rc.risk_level                = p_human_category
     AND rc.is_active                 = true;

  IF v_risk_cat_id IS NULL THEN
    RAISE EXCEPTION 'fn_finalize_aml_risk_determination: risk category config not found for % — cannot instantiate CDD',
      p_human_category;
  END IF;

  -- ── 14. Instantiate CDD requirements ──────────────────────────────────────
  -- One instance per applicable CDD requirement config row.
  -- client_applicability filter applied based on assessment client_type_snapshot.
  FOR v_cdd_req IN
    SELECT rc.id                  AS config_id,
           rc.requirement_code    AS req_code,
           rc.requirement_label   AS req_label,
           rc.requirement_mode    AS req_mode,
           rc.condition_code      AS cond_code,
           rc.client_applicability AS cli_appl
      FROM public.aml_cdd_requirement_config rc
     WHERE rc.firm_id                   = v_profile.firm_id
       AND rc.questionnaire_version_id  = v_assessment.questionnaire_version_id
       AND rc.risk_category_config_id   = v_risk_cat_id
       AND rc.is_active                 = true
       AND (
         rc.client_applicability = 'ALL'
         OR (
           rc.client_applicability = 'CORPORATE_PARTNERSHIP_TRUST'
           AND v_assessment.client_type_snapshot <> 'INDIVIDUAL'
         )
       )
  LOOP
    -- Determine applicability_status at instantiation.
    v_inst_appl_status := CASE v_cdd_req.req_mode
      WHEN 'CONDITIONAL' THEN 'NOT_EVALUATED'  -- human must decide
      ELSE 'APPLIES'                            -- REQUIRED and OPTIONAL are inherently applicable
    END;

    INSERT INTO public.aml_cdd_requirement_instances (
      firm_id, case_id, aml_assessment_id, aml_risk_determination_id,
      cdd_requirement_config_id,
      requirement_code_snapshot, requirement_label_snapshot,
      requirement_mode_snapshot, condition_code_snapshot,
      client_applicability_snapshot,
      applicability_status,
      completion_status
    ) VALUES (
      v_profile.firm_id, v_assessment.case_id, p_aml_assessment_id, v_new_id,
      v_cdd_req.config_id,
      v_cdd_req.req_code, v_cdd_req.req_label,
      v_cdd_req.req_mode, v_cdd_req.cond_code,
      v_cdd_req.cli_appl,
      v_inst_appl_status,
      'PENDING'
    );

    -- Append creation event for the instance.
    INSERT INTO public.aml_cdd_requirement_events (
      firm_id, aml_cdd_requirement_instance_id, event_type, event_actor
    )
    SELECT
      v_profile.firm_id,
      ci.id,
      'INSTANCE_CREATED',
      auth.uid()
    FROM public.aml_cdd_requirement_instances ci
   WHERE ci.aml_risk_determination_id = v_new_id
     AND ci.cdd_requirement_config_id = v_cdd_req.config_id;
  END LOOP;

  -- ── 15. Audit event — human_category and rationale NOT logged ─────────────
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type,
    entity_type, entity_id, description, new_value
  ) VALUES (
    v_profile.firm_id, v_assessment.case_id, auth.uid(),
    'AML_RISK_DETERMINATION_RECORDED',
    'AML_RISK_DETERMINATION', v_new_id::TEXT,
    'AML risk determination recorded',
    jsonb_build_object(
      'determination_id',  v_new_id,
      'assessment_id',     p_aml_assessment_id,
      'determination_key', v_det_key,
      'presumptive_high',  v_presumptive_high
      -- human_category, rationale, deviation_rationale NOT included
    )
  );

  RETURN v_new_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_finalize_aml_risk_determination(UUID, TEXT, TEXT, TEXT, TEXT)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.fn_finalize_aml_risk_determination(UUID, TEXT, TEXT, TEXT, TEXT)
  TO authenticated;


-- ============================================================
-- SECTION 17 — fn_record_aml_cdd_requirement_action (SECURITY DEFINER)
-- ============================================================
--
-- Records a human action on a CDD requirement instance.
-- p_action_type valid values and transitions:
--
--   'APPLIES'
--     Valid for: CONDITIONAL instance with applicability_status = NOT_EVALUATED
--     Effect:    applicability_status → APPLIES
--
--   'DOES_NOT_APPLY'
--     Valid for: CONDITIONAL instance with applicability_status = NOT_EVALUATED
--     Effect:    applicability_status → DOES_NOT_APPLY; completion_status → NOT_APPLICABLE
--     Requires:  p_does_not_apply_rationale (non-empty)
--
--   'COMPLETED'
--     Valid for: REQUIRED with completion_status=PENDING
--                OR CONDITIONAL + applicability_status=APPLIES + completion_status=PENDING
--                OR OPTIONAL with completion_status=PENDING
--     Effect:    completion_status → COMPLETED
--
--   'OPTIONAL_NOT_USED'
--     Valid for: OPTIONAL with completion_status=PENDING
--     Effect:    completion_status → OPTIONAL_NOT_USED
--
-- Evidence content cannot automatically complete CDD.
-- AI extraction cannot complete CDD.
-- Role: ADMIN or COMPLIANCE_OFFICER.

CREATE OR REPLACE FUNCTION public.fn_record_aml_cdd_requirement_action(
  p_cdd_instance_id           UUID,
  p_action_type               TEXT,   -- 'APPLIES' | 'DOES_NOT_APPLY' | 'COMPLETED' | 'OPTIONAL_NOT_USED'
  p_does_not_apply_rationale  TEXT    DEFAULT NULL,
  p_notes                     TEXT    DEFAULT NULL
)
  RETURNS VOID
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_profile  RECORD;
  v_inst     RECORD;
  v_evt_type TEXT;
BEGIN
  -- ── 1. Auth ───────────────────────────────────────────────────────────────
  SELECT p.id, p.firm_id, p.role, p.is_active
    INTO v_profile
    FROM public.profiles p
   WHERE p.id = auth.uid() AND p.is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_record_aml_cdd_requirement_action: not authenticated or profile inactive';
  END IF;

  -- ── 2. AAL2 ───────────────────────────────────────────────────────────────
  IF (SELECT (auth.jwt() -> 'aal')::text) IS DISTINCT FROM '"aal2"' THEN
    RAISE EXCEPTION 'fn_record_aml_cdd_requirement_action: AAL2 MFA required';
  END IF;

  -- ── 3. Role ───────────────────────────────────────────────────────────────
  IF v_profile.role NOT IN ('ADMIN', 'COMPLIANCE_OFFICER') THEN
    RAISE EXCEPTION 'fn_record_aml_cdd_requirement_action: ADMIN or COMPLIANCE_OFFICER role required';
  END IF;

  -- ── 4. Validate action_type ───────────────────────────────────────────────
  IF p_action_type NOT IN ('APPLIES', 'DOES_NOT_APPLY', 'COMPLETED', 'OPTIONAL_NOT_USED') THEN
    RAISE EXCEPTION 'fn_record_aml_cdd_requirement_action: invalid p_action_type ''%''', p_action_type;
  END IF;

  -- ── 5. Advisory lock ──────────────────────────────────────────────────────
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'AML_CDD_INSTANCE:' || v_profile.firm_id::text || ':' || p_cdd_instance_id::text, 0
    )
  );

  -- ── 6. Fetch instance — row lock ──────────────────────────────────────────
  SELECT id, firm_id, case_id, aml_assessment_id, aml_risk_determination_id,
         requirement_mode_snapshot, applicability_status, completion_status
    INTO v_inst
    FROM public.aml_cdd_requirement_instances
   WHERE id = p_cdd_instance_id AND firm_id = v_profile.firm_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_record_aml_cdd_requirement_action: CDD instance not found or belongs to different firm';
  END IF;

  -- Verify the parent risk determination is still active (not superseded).
  IF NOT EXISTS (
    SELECT 1 FROM public.aml_risk_determinations rd
     WHERE rd.id = v_inst.aml_risk_determination_id
       AND rd.superseded_at IS NULL
  ) THEN
    RAISE EXCEPTION 'fn_record_aml_cdd_requirement_action: parent risk determination is superseded; use the current determination''s CDD instances';
  END IF;

  -- ── 7. Validate transition ────────────────────────────────────────────────
  CASE p_action_type

    WHEN 'APPLIES' THEN
      IF v_inst.requirement_mode_snapshot <> 'CONDITIONAL' THEN
        RAISE EXCEPTION 'fn_record_aml_cdd_requirement_action: APPLIES action is only valid for CONDITIONAL requirements (mode is ''%'')',
          v_inst.requirement_mode_snapshot;
      END IF;
      IF v_inst.applicability_status <> 'NOT_EVALUATED' THEN
        RAISE EXCEPTION 'fn_record_aml_cdd_requirement_action: APPLIES requires applicability_status = NOT_EVALUATED (current: ''%'')',
          v_inst.applicability_status;
      END IF;

      UPDATE public.aml_cdd_requirement_instances
         SET applicability_status = 'APPLIES',
             notes = COALESCE(p_notes, notes)
       WHERE id = p_cdd_instance_id;

      v_evt_type := 'APPLIES_CONFIRMED';

    WHEN 'DOES_NOT_APPLY' THEN
      IF v_inst.requirement_mode_snapshot <> 'CONDITIONAL' THEN
        RAISE EXCEPTION 'fn_record_aml_cdd_requirement_action: DOES_NOT_APPLY is only valid for CONDITIONAL requirements (mode is ''%'')',
          v_inst.requirement_mode_snapshot;
      END IF;
      IF v_inst.applicability_status <> 'NOT_EVALUATED' THEN
        RAISE EXCEPTION 'fn_record_aml_cdd_requirement_action: DOES_NOT_APPLY requires applicability_status = NOT_EVALUATED (current: ''%'')',
          v_inst.applicability_status;
      END IF;
      IF p_does_not_apply_rationale IS NULL OR length(trim(p_does_not_apply_rationale)) = 0 THEN
        RAISE EXCEPTION 'fn_record_aml_cdd_requirement_action: p_does_not_apply_rationale is required for DOES_NOT_APPLY action';
      END IF;

      UPDATE public.aml_cdd_requirement_instances
         SET applicability_status       = 'DOES_NOT_APPLY',
             completion_status          = 'NOT_APPLICABLE',
             does_not_apply_actor       = auth.uid(),
             does_not_apply_at          = now(),
             does_not_apply_rationale   = p_does_not_apply_rationale,
             notes                      = COALESCE(p_notes, notes)
       WHERE id = p_cdd_instance_id;

      v_evt_type := 'DOES_NOT_APPLY_CONFIRMED';

    WHEN 'COMPLETED' THEN
      -- Valid for: REQUIRED (any applicability) or CONDITIONAL+APPLIES or OPTIONAL
      IF v_inst.requirement_mode_snapshot = 'CONDITIONAL'
         AND v_inst.applicability_status <> 'APPLIES'
      THEN
        RAISE EXCEPTION 'fn_record_aml_cdd_requirement_action: COMPLETED requires applicability_status = APPLIES for CONDITIONAL requirements (current: ''%'')',
          v_inst.applicability_status;
      END IF;
      IF v_inst.completion_status <> 'PENDING' THEN
        RAISE EXCEPTION 'fn_record_aml_cdd_requirement_action: COMPLETED requires completion_status = PENDING (current: ''%'')',
          v_inst.completion_status;
      END IF;

      UPDATE public.aml_cdd_requirement_instances
         SET completion_status  = 'COMPLETED',
             completion_actor   = auth.uid(),
             completion_at      = now(),
             notes              = COALESCE(p_notes, notes)
       WHERE id = p_cdd_instance_id;

      v_evt_type := CASE v_inst.requirement_mode_snapshot
        WHEN 'OPTIONAL' THEN 'OPTIONAL_COMPLETED'
        ELSE 'COMPLETED'
      END;

    WHEN 'OPTIONAL_NOT_USED' THEN
      IF v_inst.requirement_mode_snapshot <> 'OPTIONAL' THEN
        RAISE EXCEPTION 'fn_record_aml_cdd_requirement_action: OPTIONAL_NOT_USED is only valid for OPTIONAL requirements (mode is ''%'')',
          v_inst.requirement_mode_snapshot;
      END IF;
      IF v_inst.completion_status <> 'PENDING' THEN
        RAISE EXCEPTION 'fn_record_aml_cdd_requirement_action: OPTIONAL_NOT_USED requires completion_status = PENDING (current: ''%'')',
          v_inst.completion_status;
      END IF;

      UPDATE public.aml_cdd_requirement_instances
         SET completion_status  = 'OPTIONAL_NOT_USED',
             completion_actor   = auth.uid(),
             completion_at      = now(),
             notes              = COALESCE(p_notes, notes)
       WHERE id = p_cdd_instance_id;

      v_evt_type := 'OPTIONAL_NOT_USED';

  END CASE;

  -- ── 8. Append event ───────────────────────────────────────────────────────
  INSERT INTO public.aml_cdd_requirement_events (
    firm_id, aml_cdd_requirement_instance_id, event_type, event_actor
  ) VALUES (
    v_profile.firm_id, p_cdd_instance_id, v_evt_type, auth.uid()
  );

  -- ── 9. Audit event — CDD labels and content NOT logged ────────────────────
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type,
    entity_type, entity_id, description, new_value
  ) VALUES (
    v_profile.firm_id, v_inst.case_id, auth.uid(),
    'AML_CDD_ACTION_RECORDED',
    'AML_CDD_INSTANCE', p_cdd_instance_id::TEXT,
    'AML CDD requirement action recorded',
    jsonb_build_object(
      'instance_id',         p_cdd_instance_id,
      'assessment_id',       v_inst.aml_assessment_id,
      'determination_id',    v_inst.aml_risk_determination_id,
      'event_type',          v_evt_type
      -- requirement labels, rationale, notes NOT included
    )
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_record_aml_cdd_requirement_action(UUID, TEXT, TEXT, TEXT)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.fn_record_aml_cdd_requirement_action(UUID, TEXT, TEXT, TEXT)
  TO authenticated;


-- ============================================================
-- SECTION 18 — fn_link_aml_cdd_evidence (SECURITY DEFINER)
-- ============================================================
--
-- Links exactly one evidence source to a CDD requirement instance.
-- Evidence cannot automatically complete or confirm the CDD requirement.
-- AI extraction cannot complete CDD.
-- Mirrors Migration 020 evidence-link controls.
-- Role: ADMIN or COMPLIANCE_OFFICER.

CREATE OR REPLACE FUNCTION public.fn_link_aml_cdd_evidence(
  p_cdd_instance_id                 UUID,
  p_link_purpose_code               TEXT,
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
  v_inst         RECORD;
  v_source_count INT;
  v_source_type  TEXT;
  v_new_id       UUID;
  v_doc          RECORD;
  v_kyc_fact     RECORD;
  v_pi_fact      RECORD;
BEGIN
  -- ── 1. Auth ───────────────────────────────────────────────────────────────
  SELECT p.id, p.firm_id, p.role, p.is_active
    INTO v_profile
    FROM public.profiles p
   WHERE p.id = auth.uid() AND p.is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_link_aml_cdd_evidence: not authenticated or profile inactive';
  END IF;

  -- ── 2. AAL2 ───────────────────────────────────────────────────────────────
  IF (SELECT (auth.jwt() -> 'aal')::text) IS DISTINCT FROM '"aal2"' THEN
    RAISE EXCEPTION 'fn_link_aml_cdd_evidence: AAL2 MFA required';
  END IF;

  -- ── 3. Role ───────────────────────────────────────────────────────────────
  IF v_profile.role NOT IN ('ADMIN', 'COMPLIANCE_OFFICER') THEN
    RAISE EXCEPTION 'fn_link_aml_cdd_evidence: ADMIN or COMPLIANCE_OFFICER role required';
  END IF;

  -- ── 4. link_purpose_code ─────────────────────────────────────────────────
  IF p_link_purpose_code IS NULL OR length(trim(p_link_purpose_code)) = 0 THEN
    RAISE EXCEPTION 'fn_link_aml_cdd_evidence: link_purpose_code must not be blank';
  END IF;

  -- ── 5. Exactly one source ─────────────────────────────────────────────────
  v_source_count :=
    (CASE WHEN p_source_document_id              IS NOT NULL THEN 1 ELSE 0 END) +
    (CASE WHEN p_source_kyc_evidence_fact_id     IS NOT NULL THEN 1 ELSE 0 END) +
    (CASE WHEN p_source_pi_financial_evidence_id IS NOT NULL THEN 1 ELSE 0 END);
  IF v_source_count <> 1 THEN
    RAISE EXCEPTION 'fn_link_aml_cdd_evidence: exactly one evidence source must be provided; got %',
      v_source_count;
  END IF;

  -- ── 6. Advisory lock + validate CDD instance ─────────────────────────────
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'AML_CDD_EVLINK:' || v_profile.firm_id::text || ':' || p_cdd_instance_id::text, 0
    )
  );

  SELECT ci.id, ci.firm_id, ci.case_id, ci.aml_assessment_id, ci.aml_risk_determination_id
    INTO v_inst
    FROM public.aml_cdd_requirement_instances ci
   WHERE ci.id = p_cdd_instance_id AND ci.firm_id = v_profile.firm_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_link_aml_cdd_evidence: CDD instance not found or belongs to different firm';
  END IF;

  -- Parent determination must be active.
  IF NOT EXISTS (
    SELECT 1 FROM public.aml_risk_determinations rd
     WHERE rd.id = v_inst.aml_risk_determination_id AND rd.superseded_at IS NULL
  ) THEN
    RAISE EXCEPTION 'fn_link_aml_cdd_evidence: parent risk determination is superseded';
  END IF;

  -- ── 7. Validate source ────────────────────────────────────────────────────
  IF p_source_document_id IS NOT NULL THEN
    v_source_type := 'DOCUMENT';
    SELECT d.firm_id, d.case_id, d.status INTO v_doc
      FROM public.documents d WHERE d.id = p_source_document_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'fn_link_aml_cdd_evidence: document % not found', p_source_document_id;
    END IF;
    IF v_doc.firm_id <> v_profile.firm_id THEN
      RAISE EXCEPTION 'fn_link_aml_cdd_evidence: document % belongs to a different firm', p_source_document_id;
    END IF;
    IF v_doc.case_id <> v_inst.case_id THEN
      RAISE EXCEPTION 'fn_link_aml_cdd_evidence: document % belongs to a different case', p_source_document_id;
    END IF;
    IF v_doc.status NOT IN ('Uploaded', 'Processing', 'Verified') THEN
      RAISE EXCEPTION 'fn_link_aml_cdd_evidence: document % is not in a usable state (status: ''%'')',
        p_source_document_id, v_doc.status;
    END IF;
  END IF;

  IF p_source_kyc_evidence_fact_id IS NOT NULL THEN
    v_source_type := 'KYC_FACT';
    SELECT kef.firm_id, kef.case_id, kef.source_document_id, kef.source_extraction_id INTO v_kyc_fact
      FROM public.kyc_evidence_facts kef WHERE kef.id = p_source_kyc_evidence_fact_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'fn_link_aml_cdd_evidence: KYC evidence fact % not found', p_source_kyc_evidence_fact_id;
    END IF;
    IF v_kyc_fact.firm_id <> v_profile.firm_id THEN
      RAISE EXCEPTION 'fn_link_aml_cdd_evidence: KYC evidence fact % belongs to a different firm', p_source_kyc_evidence_fact_id;
    END IF;
    IF v_kyc_fact.case_id <> v_inst.case_id THEN
      RAISE EXCEPTION 'fn_link_aml_cdd_evidence: KYC evidence fact % belongs to a different case', p_source_kyc_evidence_fact_id;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.document_extractions de
       WHERE de.id = v_kyc_fact.source_extraction_id
         AND de.document_id = v_kyc_fact.source_document_id
         AND de.version = (SELECT MAX(de2.version) FROM public.document_extractions de2 WHERE de2.document_id = v_kyc_fact.source_document_id)
    ) THEN
      RAISE EXCEPTION 'fn_link_aml_cdd_evidence: KYC evidence fact % is not current (fail-closed Phase 3A currentness)',
        p_source_kyc_evidence_fact_id;
    END IF;
  END IF;

  IF p_source_pi_financial_evidence_id IS NOT NULL THEN
    v_source_type := 'PI_EVIDENCE';
    SELECT pfe.firm_id, pfe.case_id, pfe.source_document_id, pfe.source_extraction_id INTO v_pi_fact
      FROM public.pi_financial_evidence pfe WHERE pfe.id = p_source_pi_financial_evidence_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'fn_link_aml_cdd_evidence: PI evidence % not found', p_source_pi_financial_evidence_id;
    END IF;
    IF v_pi_fact.firm_id <> v_profile.firm_id THEN
      RAISE EXCEPTION 'fn_link_aml_cdd_evidence: PI evidence % belongs to a different firm', p_source_pi_financial_evidence_id;
    END IF;
    IF v_pi_fact.case_id <> v_inst.case_id THEN
      RAISE EXCEPTION 'fn_link_aml_cdd_evidence: PI evidence % belongs to a different case', p_source_pi_financial_evidence_id;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.document_extractions de
       WHERE de.id = v_pi_fact.source_extraction_id
         AND de.document_id = v_pi_fact.source_document_id
         AND de.version = (SELECT MAX(de2.version) FROM public.document_extractions de2 WHERE de2.document_id = v_pi_fact.source_document_id)
    ) THEN
      RAISE EXCEPTION 'fn_link_aml_cdd_evidence: PI evidence % is not current (fail-closed Phase 3C-1 currentness)',
        p_source_pi_financial_evidence_id;
    END IF;
  END IF;

  -- ── 8. Insert link ────────────────────────────────────────────────────────
  v_new_id := gen_random_uuid();

  INSERT INTO public.aml_cdd_evidence_links (
    id, firm_id, aml_cdd_requirement_instance_id,
    source_document_id, source_kyc_evidence_fact_id, source_pi_financial_evidence_id,
    link_purpose_code, notes, created_by
  ) VALUES (
    v_new_id, v_profile.firm_id, p_cdd_instance_id,
    p_source_document_id, p_source_kyc_evidence_fact_id, p_source_pi_financial_evidence_id,
    p_link_purpose_code, p_notes, auth.uid()
  );

  -- ── 9. Audit event — notes and link_purpose_code NOT logged ───────────────
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type,
    entity_type, entity_id, description, new_value
  ) VALUES (
    v_profile.firm_id, v_inst.case_id, auth.uid(),
    'AML_CDD_EVIDENCE_LINKED',
    'AML_CDD_EVLINK', v_new_id::TEXT,
    'AML CDD evidence link created',
    jsonb_build_object(
      'evidence_link_id',  v_new_id,
      'instance_id',       p_cdd_instance_id,
      'assessment_id',     v_inst.aml_assessment_id,
      'source_type',       v_source_type
    )
  );

  RETURN v_new_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_link_aml_cdd_evidence(UUID, TEXT, UUID, UUID, UUID, TEXT)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.fn_link_aml_cdd_evidence(UUID, TEXT, UUID, UUID, UUID, TEXT)
  TO authenticated;


-- ============================================================
-- SECTION 19 — fn_remove_aml_cdd_evidence_link (SECURITY DEFINER)
-- ============================================================
--
-- Soft-removes an active CDD evidence link.
-- Rejects removal when the parent risk determination is superseded.
-- Role: ADMIN or COMPLIANCE_OFFICER.

CREATE OR REPLACE FUNCTION public.fn_remove_aml_cdd_evidence_link(
  p_evidence_link_id UUID
)
  RETURNS VOID
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_profile     RECORD;
  v_link        RECORD;
  v_source_type TEXT;
BEGIN
  -- ── 1. Auth ───────────────────────────────────────────────────────────────
  SELECT p.id, p.firm_id, p.role, p.is_active
    INTO v_profile
    FROM public.profiles p
   WHERE p.id = auth.uid() AND p.is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_remove_aml_cdd_evidence_link: not authenticated or profile inactive';
  END IF;

  -- ── 2. AAL2 ───────────────────────────────────────────────────────────────
  IF (SELECT (auth.jwt() -> 'aal')::text) IS DISTINCT FROM '"aal2"' THEN
    RAISE EXCEPTION 'fn_remove_aml_cdd_evidence_link: AAL2 MFA required';
  END IF;

  -- ── 3. Role ───────────────────────────────────────────────────────────────
  IF v_profile.role NOT IN ('ADMIN', 'COMPLIANCE_OFFICER') THEN
    RAISE EXCEPTION 'fn_remove_aml_cdd_evidence_link: ADMIN or COMPLIANCE_OFFICER role required';
  END IF;

  -- ── 4. Fetch link + parent instance + parent determination ────────────────
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'AML_CDD_EVLINK:' || v_profile.firm_id::text || ':' || p_evidence_link_id::text, 0
    )
  );

  SELECT l.id, l.firm_id, l.aml_cdd_requirement_instance_id, l.removed_at,
         l.source_document_id, l.source_kyc_evidence_fact_id, l.source_pi_financial_evidence_id,
         ci.case_id, ci.aml_assessment_id, ci.aml_risk_determination_id,
         rd.superseded_at AS determination_superseded_at
    INTO v_link
    FROM public.aml_cdd_evidence_links l
    JOIN public.aml_cdd_requirement_instances ci ON ci.id = l.aml_cdd_requirement_instance_id
    JOIN public.aml_risk_determinations rd ON rd.id = ci.aml_risk_determination_id
   WHERE l.id = p_evidence_link_id AND l.firm_id = v_profile.firm_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_remove_aml_cdd_evidence_link: link not found or belongs to different firm';
  END IF;
  IF v_link.removed_at IS NOT NULL THEN
    RAISE EXCEPTION 'fn_remove_aml_cdd_evidence_link: link is already removed';
  END IF;
  IF v_link.determination_superseded_at IS NOT NULL THEN
    RAISE EXCEPTION 'fn_remove_aml_cdd_evidence_link: cannot modify evidence links of a superseded risk determination';
  END IF;

  v_source_type := CASE
    WHEN v_link.source_document_id              IS NOT NULL THEN 'DOCUMENT'
    WHEN v_link.source_kyc_evidence_fact_id     IS NOT NULL THEN 'KYC_FACT'
    WHEN v_link.source_pi_financial_evidence_id IS NOT NULL THEN 'PI_EVIDENCE'
  END;

  -- ── 5. Soft-delete ────────────────────────────────────────────────────────
  UPDATE public.aml_cdd_evidence_links
     SET removed_at = now(), removed_by = auth.uid()
   WHERE id = p_evidence_link_id;

  -- ── 6. Audit event ────────────────────────────────────────────────────────
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type,
    entity_type, entity_id, description, new_value
  ) VALUES (
    v_profile.firm_id, v_link.case_id, auth.uid(),
    'AML_CDD_EVIDENCE_UNLINKED',
    'AML_CDD_EVLINK', p_evidence_link_id::TEXT,
    'AML CDD evidence link removed',
    jsonb_build_object(
      'evidence_link_id',  p_evidence_link_id,
      'instance_id',       v_link.aml_cdd_requirement_instance_id,
      'assessment_id',     v_link.aml_assessment_id,
      'source_type',       v_source_type
    )
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_remove_aml_cdd_evidence_link(UUID)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.fn_remove_aml_cdd_evidence_link(UUID)
  TO authenticated;


-- ============================================================
-- SECTION 20 — fn_record_aml_ro_final_decision (SECURITY DEFINER)
-- ============================================================
--
-- Records an APPROVED or RETURNED_FOR_REMEDIATION decision by the RO.
-- RESPONSIBLE_OFFICER role ONLY.
--
-- APPROVED requires all readiness gates to pass (fail-closed):
--   1. Current finalized Refinitiv screening (active, finalized_at IS NOT NULL)
--   2. No unresolved potential match (no PENDING_HUMAN_REVIEW)
--   3. No confirmed-match compliance hold (no CONFIRMED_MATCH)
--   4. Current human risk determination (active, not superseded)
--   5. All REQUIRED CDD instances completed
--   6. All CONDITIONAL CDD instances with applicability resolved (not NOT_EVALUATED)
--   7. All CONDITIONAL instances where APPLIES have completion_status = COMPLETED
--   8. management_approval_attested = true
--   9. compliance_review_attested = true
--   10. For HIGH risk: senior_mgmt_approval_attested = true
--
-- RETURNED_FOR_REMEDIATION can be recorded without readiness checks.
-- The RO must not overwrite the assessor's determination — the decision
-- records the RO's view separately; the determination row is not modified.
-- No automatic rejection, case closure, or downstream regulatory action.
-- Remarks are SENSITIVE and must not appear in audit payloads.

CREATE OR REPLACE FUNCTION public.fn_record_aml_ro_final_decision(
  p_aml_assessment_id               UUID,
  p_decision                        TEXT,     -- 'APPROVED' | 'RETURNED_FOR_REMEDIATION'
  p_management_approval_attested    BOOLEAN,
  p_compliance_review_attested      BOOLEAN,
  p_senior_mgmt_approval_attested   BOOLEAN   DEFAULT false,
  p_remarks                         TEXT      DEFAULT NULL
)
  RETURNS UUID
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_profile       RECORD;
  v_assessment    RECORD;
  v_determination RECORD;
  v_screening     RECORD;
  v_new_id        UUID;
  v_unresolved    INT;
  v_confirmed     INT;
  v_required_pend INT;
  v_cond_unevaled INT;
  v_cond_pend     INT;
BEGIN
  -- ── 1. Auth ───────────────────────────────────────────────────────────────
  SELECT p.id, p.firm_id, p.role, p.is_active
    INTO v_profile
    FROM public.profiles p
   WHERE p.id = auth.uid() AND p.is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_record_aml_ro_final_decision: not authenticated or profile inactive';
  END IF;

  -- ── 2. AAL2 ───────────────────────────────────────────────────────────────
  IF (SELECT (auth.jwt() -> 'aal')::text) IS DISTINCT FROM '"aal2"' THEN
    RAISE EXCEPTION 'fn_record_aml_ro_final_decision: AAL2 MFA required';
  END IF;

  -- ── 3. Role: RESPONSIBLE_OFFICER ONLY ─────────────────────────────────────
  -- Do not silently authorize ADMIN or COMPLIANCE_OFFICER.
  IF v_profile.role <> 'RESPONSIBLE_OFFICER' THEN
    RAISE EXCEPTION 'fn_record_aml_ro_final_decision: RESPONSIBLE_OFFICER role required; ADMIN and COMPLIANCE_OFFICER are not authorized';
  END IF;

  -- ── 4. Validate parameters ────────────────────────────────────────────────
  IF p_decision NOT IN ('APPROVED', 'RETURNED_FOR_REMEDIATION') THEN
    RAISE EXCEPTION 'fn_record_aml_ro_final_decision: invalid p_decision ''%''', p_decision;
  END IF;

  -- ── 5. Advisory lock ──────────────────────────────────────────────────────
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'AML_RO_DECISION:' || v_profile.firm_id::text || ':' || p_aml_assessment_id::text, 0
    )
  );

  -- ── 6. Validate assessment (active, same firm) — row lock ─────────────────
  SELECT id, firm_id, case_id, superseded_at
    INTO v_assessment
    FROM public.aml_assessments
   WHERE id = p_aml_assessment_id AND firm_id = v_profile.firm_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_record_aml_ro_final_decision: assessment not found or belongs to different firm';
  END IF;
  IF v_assessment.superseded_at IS NOT NULL THEN
    RAISE EXCEPTION 'fn_record_aml_ro_final_decision: assessment is superseded';
  END IF;

  -- ── 7. Fetch current risk determination ───────────────────────────────────
  SELECT id, human_category
    INTO v_determination
    FROM public.aml_risk_determinations
   WHERE firm_id = v_profile.firm_id
     AND aml_assessment_id = p_aml_assessment_id
     AND superseded_at IS NULL;

  IF NOT FOUND THEN
    IF p_decision = 'APPROVED' THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot APPROVE — no current human risk determination for this assessment';
    END IF;
    -- RETURNED_FOR_REMEDIATION without a determination is allowed (case not yet assessed).
    -- Use NULL for determination FK in that case.
    v_determination.id := NULL;
    v_determination.human_category := NULL;
  END IF;

  -- ── 8. APPROVED: readiness gates (fail-closed) ────────────────────────────
  IF p_decision = 'APPROVED' THEN

    -- Gate 1: Current finalized screening
    SELECT id INTO v_screening
      FROM public.aml_screening_records
     WHERE firm_id = v_profile.firm_id
       AND aml_assessment_id = p_aml_assessment_id
       AND superseded_at IS NULL
       AND finalized_at IS NOT NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot APPROVE — no current finalized Refinitiv screening';
    END IF;

    -- Gate 2: No unresolved potential matches
    SELECT COUNT(*) INTO v_unresolved
      FROM public.aml_screening_potential_matches m
     WHERE m.firm_id = v_profile.firm_id
       AND m.aml_screening_record_id = v_screening.id
       AND m.match_status = 'PENDING_HUMAN_REVIEW';
    IF v_unresolved > 0 THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot APPROVE — % unresolved potential match(es) on current screening',
        v_unresolved;
    END IF;

    -- Gate 3: No confirmed-match compliance hold
    SELECT COUNT(*) INTO v_confirmed
      FROM public.aml_screening_potential_matches m
     WHERE m.firm_id = v_profile.firm_id
       AND m.aml_screening_record_id = v_screening.id
       AND m.match_status = 'CONFIRMED_MATCH';
    IF v_confirmed > 0 THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot APPROVE — % confirmed match(es) create a compliance hold on the current screening',
        v_confirmed;
    END IF;

    -- Gate 4: Already validated above (v_determination found with superseded_at IS NULL).

    -- Gate 5: All REQUIRED CDD instances completed
    SELECT COUNT(*) INTO v_required_pend
      FROM public.aml_cdd_requirement_instances ci
     WHERE ci.firm_id = v_profile.firm_id
       AND ci.aml_risk_determination_id = v_determination.id
       AND ci.requirement_mode_snapshot = 'REQUIRED'
       AND ci.completion_status <> 'COMPLETED';
    IF v_required_pend > 0 THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot APPROVE — % REQUIRED CDD requirement(s) not yet completed',
        v_required_pend;
    END IF;

    -- Gate 6: All CONDITIONAL applicability resolved (none in NOT_EVALUATED)
    SELECT COUNT(*) INTO v_cond_unevaled
      FROM public.aml_cdd_requirement_instances ci
     WHERE ci.firm_id = v_profile.firm_id
       AND ci.aml_risk_determination_id = v_determination.id
       AND ci.requirement_mode_snapshot = 'CONDITIONAL'
       AND ci.applicability_status = 'NOT_EVALUATED';
    IF v_cond_unevaled > 0 THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot APPROVE — % CONDITIONAL CDD requirement(s) have unresolved applicability',
        v_cond_unevaled;
    END IF;

    -- Gate 7: All applicable CONDITIONAL CDD completed (APPLIES → COMPLETED)
    SELECT COUNT(*) INTO v_cond_pend
      FROM public.aml_cdd_requirement_instances ci
     WHERE ci.firm_id = v_profile.firm_id
       AND ci.aml_risk_determination_id = v_determination.id
       AND ci.requirement_mode_snapshot = 'CONDITIONAL'
       AND ci.applicability_status = 'APPLIES'
       AND ci.completion_status <> 'COMPLETED';
    IF v_cond_pend > 0 THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot APPROVE — % CONDITIONAL CDD requirement(s) with APPLIES status not yet completed',
        v_cond_pend;
    END IF;

    -- Gate 8: management_approval_attested
    IF p_management_approval_attested IS NOT TRUE THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot APPROVE — management_approval_attested must be true';
    END IF;

    -- Gate 9: compliance_review_attested
    IF p_compliance_review_attested IS NOT TRUE THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot APPROVE — compliance_review_attested must be true';
    END IF;

    -- Gate 10: HIGH risk requires senior_mgmt_approval_attested = true
    IF v_determination.human_category = 'HIGH' AND p_senior_mgmt_approval_attested IS NOT TRUE THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot APPROVE HIGH-risk case — senior_mgmt_approval_attested must be true (the management approval also represents senior-management approval for HIGH-risk cases)';
    END IF;

  END IF; -- end APPROVED gates

  -- ── 9. Insert decision ────────────────────────────────────────────────────
  v_new_id := gen_random_uuid();

  INSERT INTO public.aml_ro_final_decisions (
    id,
    firm_id, case_id, aml_assessment_id, aml_risk_determination_id,
    decision,
    management_approval_attested,
    compliance_review_attested,
    senior_mgmt_approval_attested,
    ro_actor, decided_at,
    remarks
  ) VALUES (
    v_new_id,
    v_profile.firm_id, v_assessment.case_id, p_aml_assessment_id,
    v_determination.id,
    p_decision,
    COALESCE(p_management_approval_attested, false),
    COALESCE(p_compliance_review_attested, false),
    COALESCE(p_senior_mgmt_approval_attested, false),
    auth.uid(), now(),
    p_remarks
  );

  -- ── 10. Audit event — decision content NOT logged ─────────────────────────
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type,
    entity_type, entity_id, description, new_value
  ) VALUES (
    v_profile.firm_id, v_assessment.case_id, auth.uid(),
    'AML_RO_DECISION_RECORDED',
    'AML_RO_DECISION', v_new_id::TEXT,
    'AML RO decision recorded',
    jsonb_build_object(
      'decision_id',       v_new_id,
      'assessment_id',     p_aml_assessment_id,
      'determination_id',  v_determination.id
      -- decision value, remarks, attestation details NOT included
    )
  );

  RETURN v_new_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_record_aml_ro_final_decision(UUID, TEXT, BOOLEAN, BOOLEAN, BOOLEAN, TEXT)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.fn_record_aml_ro_final_decision(UUID, TEXT, BOOLEAN, BOOLEAN, BOOLEAN, TEXT)
  TO authenticated;


-- ============================================================
-- SECTION 21 — fn_get_aml_phase3d3_readiness (SECURITY DEFINER, STABLE)
-- ============================================================
--
-- Read-only readiness summary for a given AML assessment.
-- Returns JSONB with structured readiness status for:
--   screening, risk_determination, cdd, and overall_ready_for_ro_approval.
-- Does NOT modify any data.
-- Role: any active firm member with AAL2 (ADMIN, CO, RO, RM, VIEWER).
-- No sensitive content is included in the JSONB output.

CREATE OR REPLACE FUNCTION public.fn_get_aml_phase3d3_readiness(
  p_aml_assessment_id UUID
)
  RETURNS JSONB
  LANGUAGE plpgsql
  SECURITY DEFINER
  STABLE
  SET search_path = ''
AS $$
DECLARE
  v_profile         RECORD;
  v_assessment      RECORD;
  v_determination   RECORD;
  v_screening_id    UUID;
  v_has_finalized   BOOLEAN;
  v_unresolved      INT;
  v_confirmed       INT;
  v_det_id          UUID;
  v_det_category    TEXT;
  v_required_pend   INT;
  v_cond_unevaled   INT;
  v_cond_pend       INT;
  v_cond_total      INT;
  v_opt_total       INT;
  v_overall_ready   BOOLEAN;
  v_result          JSONB;
BEGIN
  -- ── 1. Auth ───────────────────────────────────────────────────────────────
  SELECT p.id, p.firm_id, p.role, p.is_active
    INTO v_profile
    FROM public.profiles p
   WHERE p.id = auth.uid() AND p.is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_get_aml_phase3d3_readiness: not authenticated or profile inactive';
  END IF;

  -- ── 2. AAL2 ───────────────────────────────────────────────────────────────
  IF (SELECT (auth.jwt() -> 'aal')::text) IS DISTINCT FROM '"aal2"' THEN
    RAISE EXCEPTION 'fn_get_aml_phase3d3_readiness: AAL2 MFA required';
  END IF;

  -- ── 3. Validate assessment (same firm) ────────────────────────────────────
  SELECT id, firm_id, case_id, superseded_at
    INTO v_assessment
    FROM public.aml_assessments
   WHERE id = p_aml_assessment_id AND firm_id = v_profile.firm_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_get_aml_phase3d3_readiness: assessment not found or belongs to different firm';
  END IF;

  -- ── 4. Screening readiness ────────────────────────────────────────────────
  SELECT id INTO v_screening_id
    FROM public.aml_screening_records
   WHERE firm_id = v_profile.firm_id
     AND aml_assessment_id = p_aml_assessment_id
     AND superseded_at IS NULL
     AND finalized_at IS NOT NULL;

  v_has_finalized := FOUND;
  v_unresolved := 0;
  v_confirmed  := 0;

  IF v_has_finalized THEN
    SELECT COUNT(*) INTO v_unresolved
      FROM public.aml_screening_potential_matches m
     WHERE m.firm_id = v_profile.firm_id
       AND m.aml_screening_record_id = v_screening_id
       AND m.match_status = 'PENDING_HUMAN_REVIEW';

    SELECT COUNT(*) INTO v_confirmed
      FROM public.aml_screening_potential_matches m
     WHERE m.firm_id = v_profile.firm_id
       AND m.aml_screening_record_id = v_screening_id
       AND m.match_status = 'CONFIRMED_MATCH';
  END IF;

  -- ── 5. Risk determination readiness ──────────────────────────────────────
  SELECT id, human_category
    INTO v_det_id, v_det_category
    FROM public.aml_risk_determinations
   WHERE firm_id = v_profile.firm_id
     AND aml_assessment_id = p_aml_assessment_id
     AND superseded_at IS NULL;

  -- ── 6. CDD readiness ─────────────────────────────────────────────────────
  v_required_pend  := 0;
  v_cond_unevaled  := 0;
  v_cond_pend      := 0;
  v_cond_total     := 0;
  v_opt_total      := 0;

  IF v_det_id IS NOT NULL THEN
    SELECT COUNT(*) INTO v_required_pend
      FROM public.aml_cdd_requirement_instances ci
     WHERE ci.firm_id = v_profile.firm_id
       AND ci.aml_risk_determination_id = v_det_id
       AND ci.requirement_mode_snapshot = 'REQUIRED'
       AND ci.completion_status <> 'COMPLETED';

    SELECT COUNT(*) INTO v_cond_unevaled
      FROM public.aml_cdd_requirement_instances ci
     WHERE ci.firm_id = v_profile.firm_id
       AND ci.aml_risk_determination_id = v_det_id
       AND ci.requirement_mode_snapshot = 'CONDITIONAL'
       AND ci.applicability_status = 'NOT_EVALUATED';

    SELECT COUNT(*) INTO v_cond_pend
      FROM public.aml_cdd_requirement_instances ci
     WHERE ci.firm_id = v_profile.firm_id
       AND ci.aml_risk_determination_id = v_det_id
       AND ci.requirement_mode_snapshot = 'CONDITIONAL'
       AND ci.applicability_status = 'APPLIES'
       AND ci.completion_status <> 'COMPLETED';

    SELECT COUNT(*) INTO v_cond_total
      FROM public.aml_cdd_requirement_instances ci
     WHERE ci.firm_id = v_profile.firm_id
       AND ci.aml_risk_determination_id = v_det_id
       AND ci.requirement_mode_snapshot = 'CONDITIONAL';

    SELECT COUNT(*) INTO v_opt_total
      FROM public.aml_cdd_requirement_instances ci
     WHERE ci.firm_id = v_profile.firm_id
       AND ci.aml_risk_determination_id = v_det_id
       AND ci.requirement_mode_snapshot = 'OPTIONAL';
  END IF;

  -- ── 7. Compute overall readiness ──────────────────────────────────────────
  v_overall_ready := (
    v_has_finalized
    AND v_unresolved = 0
    AND v_confirmed  = 0
    AND v_det_id IS NOT NULL
    AND v_required_pend = 0
    AND v_cond_unevaled = 0
    AND v_cond_pend     = 0
    -- Attestations and HIGH senior-mgmt are checked at decision time, not here.
  );

  -- ── 8. Build JSONB result — no sensitive content ──────────────────────────
  v_result := jsonb_build_object(
    'assessment_id',                   p_aml_assessment_id,
    'assessment_active',               (v_assessment.superseded_at IS NULL),

    'screening', jsonb_build_object(
      'has_finalized_screening',       v_has_finalized,
      'unresolved_match_count',        v_unresolved,
      'confirmed_match_count',         v_confirmed,
      'screening_gate_passed',         (v_has_finalized AND v_unresolved = 0 AND v_confirmed = 0)
    ),

    'risk_determination', jsonb_build_object(
      'has_current_determination',     (v_det_id IS NOT NULL),
      'determination_gate_passed',     (v_det_id IS NOT NULL)
      -- human_category NOT included in the output (sensitive per audit privacy rules)
    ),

    'cdd', jsonb_build_object(
      'required_pending_count',        v_required_pend,
      'conditional_total_count',       v_cond_total,
      'conditional_unevaluated_count', v_cond_unevaled,
      'conditional_applies_pending_count', v_cond_pend,
      'optional_total_count',          v_opt_total,
      'required_gate_passed',          (v_required_pend = 0 AND v_det_id IS NOT NULL),
      'conditional_gate_passed',       (v_cond_unevaled = 0 AND v_cond_pend = 0 AND v_det_id IS NOT NULL)
    ),

    'overall_ready_for_ro_approval',   v_overall_ready,
    'note',                            'Attestations checked at RO decision time. HIGH-risk senior management attestation checked at decision time.'
  );

  RETURN v_result;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_get_aml_phase3d3_readiness(UUID)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.fn_get_aml_phase3d3_readiness(UUID)
  TO authenticated;


-- ============================================================
-- END OF MIGRATION 021
-- ============================================================
--
-- SUMMARY
-- ───────
-- ENUM addition (pre-transaction, non-transactional):
--   user_role += 'RESPONSIBLE_OFFICER'
--   (IF NOT EXISTS — idempotent; placed outside BEGIN/COMMIT per PostgreSQL requirements)
--
-- Tables created (9):
--   aml_screening_records           — Refinitiv records, append/supersede, record_key stable
--   aml_screening_potential_matches — match tracking, PENDING→CLEARED|CONFIRMED
--   aml_screening_match_events      — append-only resolution event log
--   aml_screening_evidence_links    — evidence for screening records, soft-delete
--   aml_risk_determinations         — human category, DB-computed presumptive_high, append/supersede
--   aml_cdd_requirement_instances   — per-assessment CDD rows from config, instantiated atomically
--   aml_cdd_requirement_events      — append-only CDD action log
--   aml_cdd_evidence_links          — evidence for CDD instances, soft-delete
--   aml_ro_final_decisions          — immutable RO decisions, 3 attestation columns
--
-- Validation trigger functions (9, trigger-only):
--   fn_trg_validate_aml_screening_record
--   fn_trg_validate_aml_screening_match
--   fn_trg_validate_aml_screening_match_event
--   fn_trg_validate_aml_screening_evidence_link
--   fn_trg_validate_aml_risk_determination
--   fn_trg_validate_aml_cdd_req_instance
--   fn_trg_validate_aml_cdd_req_event
--   fn_trg_validate_aml_cdd_evidence_link
--   fn_trg_validate_aml_ro_final_decision
--
-- Write RPCs (11, SECURITY DEFINER, REVOKE from PUBLIC/anon/service_role):
--   fn_save_aml_screening_record(UUID,UUID,UUID,DATE,TEXT,TEXT,BOOL,BOOL,BOOL,BOOL,BOOL,BOOL)
--   fn_finalize_aml_screening_record(UUID)
--   fn_record_aml_screening_match(UUID,TEXT)
--   fn_resolve_aml_screening_match(UUID,TEXT)
--   fn_link_aml_screening_evidence(UUID,TEXT,UUID,UUID,UUID,TEXT)
--   fn_remove_aml_screening_evidence_link(UUID)
--   fn_finalize_aml_risk_determination(UUID,TEXT,TEXT,TEXT,TEXT)
--   fn_record_aml_cdd_requirement_action(UUID,TEXT,TEXT,TEXT)
--   fn_link_aml_cdd_evidence(UUID,TEXT,UUID,UUID,UUID,TEXT)
--   fn_remove_aml_cdd_evidence_link(UUID)
--   fn_record_aml_ro_final_decision(UUID,TEXT,BOOL,BOOL,BOOL,TEXT)
--
-- Read-only RPC (1, SECURITY DEFINER STABLE):
--   fn_get_aml_phase3d3_readiness(UUID) → JSONB
--
-- Responsible Officer authorization:
--   RESPONSIBLE_OFFICER added to user_role ENUM (additive, no existing gates changed).
--   fn_record_aml_ro_final_decision gates exclusively on role = 'RESPONSIBLE_OFFICER'.
--   ADMIN and COMPLIANCE_OFFICER are not authorized as RO.
--
-- Security model:
--   All 9 tables: AAL2 RESTRICTIVE + firm-membership PERMISSIVE SELECT
--   All 9 tables: REVOKE INSERT/UPDATE/DELETE/TRUNCATE from authenticated + service_role
--   All write RPCs: REVOKE from PUBLIC, anon, service_role; GRANT to authenticated
--   All trigger functions: REVOKE from PUBLIC, anon, authenticated, service_role
--   All write RPCs: auth + AAL2 + role check inside function body
--   Provider locked: REFINITIV only (DB CHECK constraint)
--   Audit privacy: all sensitive content excluded from audit_events payloads
--
-- Not applied to Supabase.
-- No application UI changed.
-- No real data used.
-- No Git commit or tag created.
-- DO NOT APPLY without manual review.
-- ============================================================

COMMIT;
