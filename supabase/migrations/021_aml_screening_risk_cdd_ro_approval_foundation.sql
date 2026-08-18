-- ============================================================
-- Migration 021 — Phase 3D-3 (REPAIRED)
-- AML Screening, Human Risk Determination, CDD Follow-up,
-- and Responsible Officer Approval Foundation
-- ============================================================
--
-- BASELINE: POST-PHASE-3D2-PASS (commit bc6b20c)
-- Migration 021 remains DRAFT / UNACCEPTED. Repository checkpoint status is tracked outside this SQL file.
-- This file must pass static verification before acceptance.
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
-- WRITE RPCs (12)
-- ───────────────
-- fn_save_aml_screening_record       — create or supersede a screening record (ADMIN/CO)
-- fn_finalize_aml_screening_record   — finalize a draft screening record (ADMIN/CO)
-- fn_record_aml_screening_match      — record a potential match on a DRAFT record (ADMIN/CO)
-- fn_resolve_aml_screening_match     — resolve match on FINALIZED screening (CLEARED/CONFIRMED) (ADMIN/CO) [R14]
-- fn_link_aml_screening_evidence     — link evidence to a screening record (ADMIN/CO) [R15/R19]
-- fn_remove_aml_screening_evidence_link — soft-remove a screening evidence link (ADMIN/CO) [R15/R19]
-- fn_finalize_aml_risk_determination — human risk category + atomic CDD instantiation (ADMIN/CO)
-- fn_record_aml_cdd_requirement_action — APPLIES/DOES_NOT_APPLY/COMPLETED/OPTIONAL_NOT_USED (ADMIN/CO)
-- fn_record_aml_cdd_option_selection — OPTION_SELECTED/OPTION_DESELECTED on CDD events (ADMIN/CO)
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
-- Placed outside BEGIN/COMMIT: ALTER TYPE ADD VALUE is non-transactional.
--
-- REPAIRS FROM STATIC REVIEW
-- ──────────────────────────
-- R1:  aml_ro_final_decisions.aml_risk_determination_id is NOT NULL;
--      fn_record_aml_ro_final_decision requires a current determination for
--      BOTH APPROVED and RETURNED_FOR_REMEDIATION. NULL path removed.
-- R2:  Screening lifecycle corrected: matches recorded on DRAFT records;
--      fn_record_aml_screening_match rejects finalized/superseded;
--      fn_finalize_aml_screening_record validates NO_HIT/POTENTIAL_MATCH counts;
--      RO approval independently fails if POTENTIAL_MATCH has zero match rows.
-- R3:  fn_resolve_aml_screening_match requires non-blank rationale for both
--      CLEARED_FALSE_POSITIVE and CONFIRMED_MATCH. Rationale stored in the
--      aml_screening_match_events row (resolution_rationale column), excluded
--      from audit_events and all generic logs.
-- R4:  fn_finalize_aml_risk_determination gates on questionnaire completeness
--      using the canonical Phase 3D-1 mechanism (aml_question_config +
--      aml_responses). Fails closed if any required applicable question lacks
--      an active response. Fails closed if questionnaire_version_code is empty.
--      No Q13 logic introduced.
-- R5:  fn_finalize_aml_risk_determination counts applicable CDD config rows,
--      requires > 0, verifies inserted instance count equals config count, and
--      rolls back if mismatch. RO approval and readiness independently require
--      non-zero instance count and count equality.
-- R6:  aml_cdd_requirement_events extended: cdd_requirement_option_id FK +
--      option_code_snapshot + action_notes columns; OPTION_SELECTED and
--      OPTION_DESELECTED event types added. New write RPC
--      fn_record_aml_cdd_option_selection validates option belongs to same
--      config/firm/version as the instance. No label hardcoded or duplicated.
--      Optional choices do not become readiness requirements.
-- R7:  aml_ro_final_decisions gains aml_screening_record_id NOT NULL FK.
--      fn_record_aml_ro_final_decision inserts exact current finalized screening.
--      Trigger validates same firm/case/assessment. Unique partial index prevents
--      duplicate APPROVED for same (firm, assessment, screening, determination).
--      fn_record_aml_screening_match and fn_resolve_aml_screening_match reject
--      modification of an approved screening. Advisory lock prevents races.
-- R8:  Audit privacy corrected: p_resolution/event_type removed from
--      fn_resolve_aml_screening_match audit payload; presumptive_high removed
--      from fn_finalize_aml_risk_determination audit payload. Report now
--      accurately states direct INSERT INTO public.audit_events (not via
--      fn_log_security_event).
-- R9:  fn_get_aml_phase3d3_readiness fails closed on: superseded assessment,
--      POTENTIAL_MATCH with zero match rows, questionnaire currency, CDD
--      instance count, CDD config count equality.
-- R10: fn_record_aml_cdd_requirement_action no longer overwrites instance.notes;
--      action-specific notes stored in aml_cdd_requirement_events.action_notes.
--      fn_finalize_aml_risk_determination requires non-blank p_supersession_reason
--      when an existing determination is being superseded.
-- R11: RESPONSIBLE_OFFICER is approval-only; ADMIN/CO not silently authorized.
--      profiles.role is a single-role model; an RO user can read same-firm
--      assessments via RLS SELECT and can execute readiness + RO decision RPCs.
-- R12: TRUST assessments rejected fail-closed (compliance hold
--      TRUST_QUESTIONNAIRE_APPLICABILITY_UNCONFIRMED) in
--      fn_finalize_aml_risk_determination, fn_record_aml_ro_final_decision
--      (APPROVED), and fn_get_aml_phase3d3_readiness. TRUST assumption removed.
-- R13: fn_record_aml_ro_final_decision and fn_get_aml_phase3d3_readiness now
--      derive expected CDD count from aml_cdd_requirement_config using
--      human_category + questionnaire_version_id. Prior double-count removed.
-- R14: fn_resolve_aml_screening_match requires parent screening to be current
--      (superseded_at IS NULL), finalized (finalized_at IS NOT NULL), and
--      belong to an active assessment. Advisory lock changed to screening-record
--      level; match re-fetched FOR UPDATE after lock.
-- R15: Approved anchors frozen. Evidence, match-resolve, CDD action/option/
--      evidence RPCs reject mutation when APPROVED references the anchor.
-- R16: aml_risk_determinations gains questionnaire_response_snapshot JSONB NOT NULL.
--      fn_finalize_aml_risk_determination persists sorted {r,q} UUID pairs.
--      fn_record_aml_ro_final_decision and fn_get_aml_phase3d3_readiness require
--      exact snapshot equality; mismatch requires a new determination.
-- R17: fn_record_aml_cdd_option_selection: per-option state machine
--      (OPTION_SELECTED only if not selected; OPTION_DESELECTED only if selected),
--      terminal-state rejection, assessment-supersession rejection, APPROVED check.
-- R18: fn_get_aml_phase3d3_readiness returns has_current_approval + sets
--      overall_ready = false when APPROVED exists. fn_record_aml_ro_final_decision
--      explicitly rejects duplicate APPROVED before hitting the unique index.
-- R19: All CDD action/option/evidence RPCs verify parent assessment active.
--      All screening evidence RPCs verify parent assessment active.
-- R20: Header/footer accuracy; provisional commit references removed from this file;
--      false TRUST assumption comment and double-count comment removed.
-- R21: All 9 child mutation RPCs acquire a SELECT ... FOR SHARE lock on the parent
--      assessment row BEFORE any child advisory or row lock. Lock order:
--      assessment FOR SHARE → child advisory lock → child row FOR UPDATE → APPROVED
--      check → mutation. Serializes with fn_record_aml_ro_final_decision which
--      acquires assessment FOR UPDATE. Active-assessment EXISTS checks removed from
--      the 7 RPCs that had them (check now performed under the FOR SHARE lock).
-- R22: Active-assessment guard explicitly added to fn_record_aml_screening_match
--      and fn_finalize_aml_screening_record via the R21 FOR SHARE lock mechanism.
-- R23: questionnaire_response_snapshot changed JSONB NULL → JSONB NOT NULL.
--      fn_finalize_aml_risk_determination must always provide the computed snapshot.
--      Fail-closed equality in fn_record_aml_ro_final_decision and readiness RPC
--      is unchanged; snapshot is now guaranteed non-NULL at determination time.
-- R24: RETURNED_FOR_REMEDIATION comments corrected in fn_record_aml_ro_final_decision
--      header and body to state exact preconditions and exclusions precisely:
--      requires active assessment + current finalized screening + current determination
--      + RO actor; does NOT require cleared matches, completed CDD, or attestations;
--      causes no automatic downstream action.
-- R25: Transient Git commit hashes removed from header/footer. Status phrase:
--      "Migration 021 remains DRAFT / UNACCEPTED. Repository checkpoint status
--      is tracked outside this SQL file."
-- R26: fn_record_aml_cdd_option_selection: option-event timestamp now computed
--      with clock_timestamp() after the advisory lock; guaranteed strictly
--      greater than the previous option-event timestamp (prev + 1 µs if needed).
--      event_at explicitly provided in INSERT; seq_no BIGSERIAL NOT NULL added to
--      aml_cdd_requirement_events as deterministic tie-breaker; ORDER BY updated
--      to event_at DESC, seq_no DESC in the per-option state machine query.
-- R27: Footer title updated to END OF MIGRATION 021 — DRAFT / UNACCEPTED;
--      Git procedural notes removed from footer; header/footer now describe R21–R27.
--
-- RESPONSIBLE OFFICER AUTHORIZATION
-- ────────────────────────────────────
-- RESPONSIBLE_OFFICER is added additively to the existing user_role ENUM.
-- Existing ADMIN/COMPLIANCE_OFFICER gates are unchanged.
-- fn_record_aml_ro_final_decision gates exclusively on role = 'RESPONSIBLE_OFFICER'.
-- ADMIN and COMPLIANCE_OFFICER are explicitly rejected in that RPC.
-- fn_get_aml_phase3d3_readiness accepts any active AAL2 firm member (incl. RO).
-- profiles.role is a single-role model — one role per user, no role accumulation.
-- An RO user reads same-firm assessment data via the standard AAL2+firm SELECT RLS.
--
-- SCREENING LIFECYCLE (REPAIRED)
-- ───────────────────────────────
-- 1. fn_save_aml_screening_record   → creates DRAFT record
-- 2. fn_record_aml_screening_match  → records matches on DRAFT record
-- 3. fn_finalize_aml_screening_record → finalizes (validates counts)
-- 4. fn_resolve_aml_screening_match  → CLEARED or CONFIRMED (human, post-finalization)
-- 5. fn_record_aml_ro_final_decision → RO approves after all matches resolved
-- Corrections after finalization require a superseding screening record.
-- After an APPROVED decision, no match or resolution may modify that screening.
--
-- SECURITY MODEL
-- ─────────────
--   • SECURITY DEFINER SET search_path = '' on all write RPCs and trigger functions
--   • REVOKE EXECUTE FROM PUBLIC, anon, service_role on all write RPCs
--   • REVOKE EXECUTE FROM PUBLIC, anon, authenticated, service_role on all trigger functions
--   • GRANT EXECUTE TO authenticated on write RPCs + readiness RPC
--   • AAL2 RESTRICTIVE RLS on all 9 tables
--   • firm-membership PERMISSIVE SELECT on all 9 tables
--   • REVOKE INSERT/UPDATE/DELETE/TRUNCATE FROM authenticated + service_role on all 9 tables
--   • Advisory locks: pg_catalog.pg_advisory_xact_lock
--   • Row locks: SELECT ... FOR SHARE on assessment (child RPCs); FOR UPDATE on assessment (RO decision + save); FOR UPDATE on relevant anchor rows
--
-- AUDIT EVENTS
-- ─────────────
-- All audit events INSERT directly into public.audit_events.
-- fn_log_security_event is NOT used by this migration.
-- Audit payloads contain identifiers and generic action metadata only.
-- Excluded from all audit payloads:
--   screened names, Refinitiv output, match details, resolution rationale,
--   human risk category, triggered answer values, presumptive_high outcome,
--   deviation rationale, CDD labels, CDD notes/option labels, RO remarks,
--   attestation values, management/compliance decision content.
-- Event type names are generic (no outcome embedded in name).
--
-- COMPLIANCE HOLDS (unchanged from prior phases)
-- ────────────────────────────────────────────────
-- Q13 logic — awaiting TAML Compliance direction
-- TRUST Section C/D assumptions — awaiting TAML Compliance direction
-- FATF/TAML March 2023 version confirmation — pending
-- 19+9 CDD requirement labels — regulatory review pending
-- Production security gate — external penetration test required before go-live
--
-- NOT APPLIED. Supabase not changed.
-- DO NOT APPLY without manual review.
-- Migration 021 remains DRAFT / UNACCEPTED. Repository checkpoint status is tracked outside this SQL file.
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
-- supersession_reason is required when superseding (R10: immutable substantive history).
-- SENSITIVE: remarks, screened names (not stored here), Refinitiv output (not stored here).
-- WRITE PATH: exclusively via RPCs (ADMIN/CO only).

CREATE TABLE public.aml_screening_records (
  id                    UUID         PRIMARY KEY DEFAULT gen_random_uuid(),

  firm_id               UUID         NOT NULL REFERENCES public.firms(id)           ON DELETE RESTRICT,
  case_id               UUID         NOT NULL REFERENCES public.cases(id)           ON DELETE RESTRICT,
  aml_assessment_id     UUID         NOT NULL REFERENCES public.aml_assessments(id) ON DELETE RESTRICT,

  -- Stable logical identifier: inherited on supersession.
  record_key            UUID         NOT NULL,

  -- Only permitted provider: REFINITIV.
  provider_code         TEXT         NOT NULL
    CHECK (provider_code = 'REFINITIV'),

  -- Date the external Refinitiv search was performed (supplied by staff).
  search_date           DATE         NOT NULL,

  overall_result        TEXT         NOT NULL
    CHECK (overall_result IN ('NO_HIT', 'POTENTIAL_MATCH')),

  -- SFC/UNSC/OFAC/EU/OFSI/OTHER category indicators.
  -- Meaningful only for POTENTIAL_MATCH screening.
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

  -- R10: Reason required when superseding. Stored on the OLD row at supersession time.
  supersession_reason   TEXT         NULL,

  -- Category hit indicators only meaningful for POTENTIAL_MATCH.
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
COMMENT ON COLUMN public.aml_screening_records.supersession_reason IS
  'Required when superseding. Stored on the old (superseded) row at supersession time.';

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
-- One row per potential match identified within a screening record.
-- R2: Matches are recorded on DRAFT records (before finalization).
-- match_status transitions: PENDING_HUMAN_REVIEW → CLEARED_FALSE_POSITIVE | CONFIRMED_MATCH.
-- Only an authorized human may resolve a match (fn_resolve_aml_screening_match).
-- A hit never automatically becomes a confirmed match.
-- Confirmed matches create a compliance hold that blocks RO approval.
-- SENSITIVE: match identity details are NOT stored here — only an internal reference code.
-- R7: After an APPROVED RO decision, no match may be added or resolved on that screening.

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
  'Potential matches on a screening record. Recorded on DRAFT records before finalization. '
  'Identity details NOT stored. A confirmed match creates a compliance hold. '
  'No automatic resolution — human decision only. '
  'After an APPROVED RO decision, no match may be added or resolved.';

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
-- R3: resolution_rationale stores the human decision rationale for
--     CLEARED_FALSE_POSITIVE and CONFIRMED_MATCH events.
--     It is SENSITIVE: excluded from audit_events and all generic logs.
--     Visible only via the existing same-firm/AAL2 SELECT RLS controls.

CREATE TABLE public.aml_screening_match_events (
  id                           UUID         PRIMARY KEY DEFAULT gen_random_uuid(),

  firm_id                      UUID         NOT NULL REFERENCES public.firms(id)                         ON DELETE RESTRICT,
  aml_screening_match_id       UUID         NOT NULL REFERENCES public.aml_screening_potential_matches(id) ON DELETE RESTRICT,

  event_type                   TEXT         NOT NULL
    CHECK (event_type IN ('MATCH_RECORDED', 'CLEARED_FALSE_POSITIVE', 'CONFIRMED_MATCH')),

  -- R3: Human resolution rationale. Required for CLEARED/CONFIRMED events.
  -- SENSITIVE: never log to audit_events or any generic log.
  resolution_rationale         TEXT         NULL,

  event_actor                  UUID         NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  event_at                     TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE INDEX aml_screening_match_events_match_idx
  ON public.aml_screening_match_events (firm_id, aml_screening_match_id, event_at DESC);

COMMENT ON TABLE public.aml_screening_match_events IS
  'Append-only event log for screening match resolution. '
  'SENSITIVE: resolution_rationale excluded from all audit logs.';
COMMENT ON COLUMN public.aml_screening_match_events.resolution_rationale IS
  '⚠ SENSITIVE. Human resolution rationale for CLEARED/CONFIRMED events. '
  'Never copy to audit_events or generic logs.';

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
-- R3: Validates resolution_rationale is non-blank for CLEARED/CONFIRMED events.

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

  -- R3: Rationale required for resolution events.
  IF NEW.event_type IN ('CLEARED_FALSE_POSITIVE', 'CONFIRMED_MATCH') THEN
    IF NEW.resolution_rationale IS NULL OR length(trim(NEW.resolution_rationale)) = 0 THEN
      RAISE EXCEPTION 'aml_screening_match_events: resolution_rationale is required and must not be blank for % events',
        NEW.event_type;
    END IF;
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
-- R10: supersession_reason is required when superseding an existing determination.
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
  -- R4: Must not be empty; set from the active questionnaire version.
  questionnaire_version_code   TEXT         NOT NULL
    CHECK (length(trim(questionnaire_version_code)) > 0),

  -- R16: Sorted array of {r: response_uuid, q: question_config_uuid} pairs
  -- captured at determination time. Enables exact equality comparison at RO
  -- approval and in readiness. Contains UUIDs only — NOT sensitive answer values.
  questionnaire_response_snapshot JSONB     NOT NULL,

  created_at                   TIMESTAMPTZ  NOT NULL DEFAULT now(),

  -- Supersession
  superseded_at                TIMESTAMPTZ  NULL,
  superseded_by                UUID         NULL REFERENCES public.aml_risk_determinations(id) ON DELETE RESTRICT,

  -- R10: Required non-blank when superseding an existing determination.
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
  'SENSITIVE: rationale, deviation_rationale excluded from audit logs. '
  'supersession_reason required when superseding.';
COMMENT ON COLUMN public.aml_risk_determinations.rationale IS
  '⚠ SENSITIVE. Never copy to audit/security logs.';
COMMENT ON COLUMN public.aml_risk_determinations.deviation_rationale IS
  '⚠ SENSITIVE. Never copy to audit/security logs.';
COMMENT ON COLUMN public.aml_risk_determinations.questionnaire_response_snapshot IS
  'R16: Sorted {r,q} UUID pairs at determination time. Not sensitive — UUIDs only. '
  'Used for exact equality comparison at APPROVED decision time and in readiness.';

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
-- Snapshots requirement_code, label, mode, and condition_code at instantiation.
--
-- R5: CDD instance count must equal the applicable config count at instantiation.
--     RO approval independently validates count equality.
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
-- R10: Instance notes field is for display only. Canonical action history is
--      in aml_cdd_requirement_events.action_notes (never overwritten).
-- SENSITIVE: notes, does_not_apply_rationale excluded from audit payloads.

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

  -- R10: Display-only notes field. Canonical history is in aml_cdd_requirement_events.action_notes.
  -- ⚠ SENSITIVE — NEVER log to audit.
  notes                        TEXT         NULL,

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
  'by fn_finalize_aml_risk_determination. '
  'R5: instance count must equal applicable config count. '
  'SENSITIVE: notes, does_not_apply_rationale excluded from audit.';
COMMENT ON COLUMN public.aml_cdd_requirement_instances.notes IS
  '⚠ SENSITIVE. Display-only. Canonical history in aml_cdd_requirement_events.action_notes.';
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
-- R6: Extended with cdd_requirement_option_id, option_code_snapshot, and
--     OPTION_SELECTED / OPTION_DESELECTED event types to consume the nine
--     configured options from aml_cdd_requirement_options (Migration 020).
-- R10: action_notes stores action-specific notes per event (immutable history).
--      action_notes is SENSITIVE: excluded from all audit payloads.
-- R26: seq_no BIGSERIAL NOT NULL added as deterministic tie-breaker for option-event
--      ordering. ORDER BY event_at DESC, seq_no DESC used in per-option state machine.
-- SENSITIVE: CDD labels, action_notes, does_not_apply_rationale NOT in audit.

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
      'OPTIONAL_COMPLETED',
      'OPTION_SELECTED',
      'OPTION_DESELECTED'
    )),

  -- R6: Optional reference to the specific configured option selected/deselected.
  -- NULL for non-option event types.
  cdd_requirement_option_id       UUID         NULL REFERENCES public.aml_cdd_requirement_options(id) ON DELETE RESTRICT,

  -- R6: Snapshot of option_code at event time for audit-safe reference.
  -- NULL for non-option event types.
  option_code_snapshot            TEXT         NULL,

  -- R10: Immutable action-specific notes per event.
  -- SENSITIVE: never log to audit_events.
  action_notes                    TEXT         NULL,

  event_actor                     UUID         NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  -- R26: Deterministic monotonic tie-breaker. BIGSERIAL guarantees strict insertion
  -- order independent of transaction-start time, preventing event_at ties from
  -- producing ambiguous option-state reconstruction.
  seq_no                          BIGSERIAL    NOT NULL,
  event_at                        TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE INDEX aml_cdd_req_events_instance_idx
  ON public.aml_cdd_requirement_events (firm_id, aml_cdd_requirement_instance_id, event_at DESC, seq_no DESC);

COMMENT ON TABLE public.aml_cdd_requirement_events IS
  'Append-only event log for CDD requirement actions. CDD labels and rationale NOT stored '
  'in audit. action_notes stores action-specific notes (immutable substantive history). '
  'SENSITIVE: action_notes excluded from all audit logs.';
COMMENT ON COLUMN public.aml_cdd_requirement_events.action_notes IS
  '⚠ SENSITIVE. Never copy to audit_events or generic logs.';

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
-- R6: Validates that cdd_requirement_option_id belongs to the same config
--     as the instance, same firm.
-- R6: option_code_snapshot must be set when cdd_requirement_option_id is set.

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

  -- R6: If an option is referenced, validate it belongs to the same config as the instance.
  IF NEW.cdd_requirement_option_id IS NOT NULL THEN
    IF NEW.option_code_snapshot IS NULL OR length(trim(NEW.option_code_snapshot)) = 0 THEN
      RAISE EXCEPTION 'aml_cdd_requirement_events: option_code_snapshot must be set when cdd_requirement_option_id is provided';
    END IF;

    IF NOT EXISTS (
      SELECT 1
        FROM public.aml_cdd_requirement_options opt
        JOIN public.aml_cdd_requirement_instances inst
          ON inst.id = NEW.aml_cdd_requirement_instance_id
       WHERE opt.id = NEW.cdd_requirement_option_id
         AND opt.cdd_requirement_config_id = inst.cdd_requirement_config_id
         AND opt.firm_id = NEW.firm_id
    ) THEN
      RAISE EXCEPTION 'aml_cdd_requirement_events: cdd_requirement_option_id does not belong to the same requirement config or firm as the instance';
    END IF;

    -- Validate event_type is appropriate for option events.
    IF NEW.event_type NOT IN ('OPTION_SELECTED', 'OPTION_DESELECTED') THEN
      RAISE EXCEPTION 'aml_cdd_requirement_events: cdd_requirement_option_id is only valid for OPTION_SELECTED or OPTION_DESELECTED event types (got %)',
        NEW.event_type;
    END IF;
  END IF;

  -- R6: OPTION_SELECTED/OPTION_DESELECTED must have an option reference.
  IF NEW.event_type IN ('OPTION_SELECTED', 'OPTION_DESELECTED') THEN
    IF NEW.cdd_requirement_option_id IS NULL THEN
      RAISE EXCEPTION 'aml_cdd_requirement_events: cdd_requirement_option_id is required for % events',
        NEW.event_type;
    END IF;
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
-- R1: aml_risk_determination_id is NOT NULL — required for BOTH APPROVED and
--     RETURNED_FOR_REMEDIATION. The NULL-determination path is removed.
-- R7: aml_screening_record_id is NOT NULL — anchors the decision to the exact
--     current finalized screening record used for review.
--     Unique partial index prevents duplicate APPROVED for same
--     (firm, assessment, screening record, risk determination).
--     After an APPROVED decision, no new match or resolution may modify
--     that approved screening record.
-- The RO final decision consolidates three separate explicit attestations:
--   management_approval_attested:     always required for APPROVED
--   compliance_review_attested:       always required for APPROVED
--   senior_mgmt_approval_attested:    required (and must be TRUE) for HIGH APPROVED
-- SENSITIVE: remarks excluded from audit payloads.
-- No automatic client rejection or case closure on RETURNED_FOR_REMEDIATION.

CREATE TABLE public.aml_ro_final_decisions (
  id                              UUID         PRIMARY KEY DEFAULT gen_random_uuid(),

  firm_id                         UUID         NOT NULL REFERENCES public.firms(id)                   ON DELETE RESTRICT,
  case_id                         UUID         NOT NULL REFERENCES public.cases(id)                   ON DELETE RESTRICT,
  aml_assessment_id               UUID         NOT NULL REFERENCES public.aml_assessments(id)         ON DELETE RESTRICT,
  -- R1: NOT NULL — required for both decision types.
  aml_risk_determination_id       UUID         NOT NULL REFERENCES public.aml_risk_determinations(id) ON DELETE RESTRICT,
  -- R7: NOT NULL — anchored to the exact screening record used for review.
  aml_screening_record_id         UUID         NOT NULL REFERENCES public.aml_screening_records(id)   ON DELETE RESTRICT,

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

CREATE INDEX aml_ro_final_decisions_screening_idx
  ON public.aml_ro_final_decisions (firm_id, aml_screening_record_id);

-- R7: Prevent duplicate APPROVED decisions for the same (firm, assessment, screening, determination).
-- A later approval is only permitted after a successor screening or risk determination.
CREATE UNIQUE INDEX uq_aml_ro_approved_per_screening_determination
  ON public.aml_ro_final_decisions (firm_id, aml_assessment_id, aml_screening_record_id, aml_risk_determination_id)
  WHERE decision = 'APPROVED';

COMMENT ON TABLE public.aml_ro_final_decisions IS
  'Immutable RO APPROVED/RETURNED_FOR_REMEDIATION decisions. '
  'R1: aml_risk_determination_id NOT NULL — required for both decision types. '
  'R7: aml_screening_record_id NOT NULL — anchored to exact finalized screening. '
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
-- R7: Validates aml_screening_record_id belongs to same firm/case/assessment.
-- Immutability: blocks any UPDATE attempt.

CREATE OR REPLACE FUNCTION public.fn_trg_validate_aml_ro_final_decision()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
BEGIN
  -- Immutability guard: RO decisions cannot be modified after insertion.
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'aml_ro_final_decisions: RO decisions are immutable and cannot be updated';
  END IF;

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

  -- R7: Validate screening record belongs to same firm, case, and assessment.
  IF NOT EXISTS (
    SELECT 1 FROM public.aml_screening_records sr
     WHERE sr.id = NEW.aml_screening_record_id
       AND sr.firm_id = NEW.firm_id
       AND sr.case_id = NEW.case_id
       AND sr.aml_assessment_id = NEW.aml_assessment_id
  ) THEN
    RAISE EXCEPTION 'aml_ro_final_decisions: aml_screening_record_id does not belong to the same firm, case, and assessment';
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
-- R10: p_supersession_reason is required when superseding an existing record.
-- Remarks are SENSITIVE and must not appear in audit payloads.
-- Audit events INSERT directly into public.audit_events (not via fn_log_security_event).

CREATE OR REPLACE FUNCTION public.fn_save_aml_screening_record(
  p_case_id            UUID,
  p_aml_assessment_id  UUID,
  p_record_key         UUID,     -- NULL = new; non-NULL = supersede existing active record
  p_search_date        DATE,
  p_overall_result     TEXT,
  p_remarks            TEXT     DEFAULT NULL,
  p_hit_sfc            BOOLEAN  DEFAULT false,
  p_hit_unsc           BOOLEAN  DEFAULT false,
  p_hit_ofac           BOOLEAN  DEFAULT false,
  p_hit_eu             BOOLEAN  DEFAULT false,
  p_hit_ofsi           BOOLEAN  DEFAULT false,
  p_hit_other          BOOLEAN  DEFAULT false,
  p_supersession_reason TEXT    DEFAULT NULL   -- R10: required when superseding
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

  -- Category hits only meaningful for POTENTIAL_MATCH (table CHECK handles the constraint).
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

    -- R10: supersession_reason required when superseding.
    IF p_supersession_reason IS NULL OR length(trim(p_supersession_reason)) = 0 THEN
      RAISE EXCEPTION 'fn_save_aml_screening_record: p_supersession_reason is required when superseding an existing screening record';
    END IF;
  END IF;

  -- ── 8. Step C: Deactivate existing active record ──────────────────────────
  IF v_old_id IS NOT NULL THEN
    UPDATE public.aml_screening_records
       SET superseded_at = now(), superseded_by = NULL,
           supersession_reason = p_supersession_reason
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

  -- ── 11. Audit event — identifiers only; remarks NOT logged ────────────────
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type,
    entity_type, entity_id, description, new_value
  ) VALUES (
    v_profile.firm_id, p_case_id, auth.uid(),
    CASE WHEN v_old_id IS NOT NULL THEN 'AML_SCREENING_SUPERSEDED' ELSE 'AML_SCREENING_RECORDED' END,
    'AML_SCREENING_RECORD', v_new_id::TEXT,
    'AML screening record saved',
    jsonb_build_object(
      'screening_record_id', v_new_id,
      'assessment_id',       p_aml_assessment_id,
      'record_key',          v_rec_key,
      'action',              CASE WHEN v_old_id IS NOT NULL THEN 'SUPERSEDED' ELSE 'CREATED' END
      -- overall_result, remarks, hit indicators, supersession_reason NOT included
    )
  );

  RETURN v_new_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_save_aml_screening_record(UUID, UUID, UUID, DATE, TEXT, TEXT, BOOLEAN, BOOLEAN, BOOLEAN, BOOLEAN, BOOLEAN, BOOLEAN, TEXT)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.fn_save_aml_screening_record(UUID, UUID, UUID, DATE, TEXT, TEXT, BOOLEAN, BOOLEAN, BOOLEAN, BOOLEAN, BOOLEAN, BOOLEAN, TEXT)
  TO authenticated;


-- ============================================================
-- SECTION 11 — fn_finalize_aml_screening_record (SECURITY DEFINER)
-- ============================================================
--
-- Sets finalized_at = now() on an active draft screening record.
-- A finalized record cannot be edited; corrections require supersession.
-- R2: Validates match counts at finalization:
--   NO_HIT      → zero match rows AND all hit indicators false.
--   POTENTIAL_MATCH → at least one match row AND at least one hit indicator true.
-- This prevents fail-open finalization of POTENTIAL_MATCH records with no matches.
-- Role: ADMIN or COMPLIANCE_OFFICER.
-- Audit events INSERT directly into public.audit_events.

CREATE OR REPLACE FUNCTION public.fn_finalize_aml_screening_record(
  p_aml_screening_record_id UUID
)
  RETURNS VOID
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_profile          RECORD;
  v_record           RECORD;
  v_assessment_lock  RECORD;
  v_match_count      INT;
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

  -- ── 3b. R21/R22: Lock parent assessment FOR SHARE before screening advisory lock ──
  -- Lock order: assessment row → screening advisory → screening row.
  -- Serializes with fn_record_aml_ro_final_decision which acquires assessment FOR UPDATE.
  -- Active-assessment guard (R22) is enforced under this lock — concurrency-safe.
  SELECT a.id, a.superseded_at INTO v_assessment_lock
    FROM public.aml_assessments a
    JOIN public.aml_screening_records sr ON sr.aml_assessment_id = a.id
   WHERE sr.id = p_aml_screening_record_id AND sr.firm_id = v_profile.firm_id
     AND a.firm_id = v_profile.firm_id
   FOR SHARE OF a;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_finalize_aml_screening_record: screening record not found, belongs to different firm, or parent assessment not accessible';
  END IF;
  IF v_assessment_lock.superseded_at IS NOT NULL THEN
    RAISE EXCEPTION 'fn_finalize_aml_screening_record: parent assessment is superseded';
  END IF;

  -- ── 4. Advisory lock ─────────────────────────────────────────────────────
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'AML_SCREENING_RECORD:' || v_profile.firm_id::text || ':' || p_aml_screening_record_id::text, 0
    )
  );

  -- ── 5. Fetch record — row lock ────────────────────────────────────────────
  SELECT id, firm_id, case_id, aml_assessment_id, overall_result,
         finalized_at, superseded_at,
         hit_sfc, hit_unsc, hit_ofac, hit_eu, hit_ofsi, hit_other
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

  -- ── 6. R2: Validate match counts at finalization ──────────────────────────
  SELECT COUNT(*) INTO v_match_count
    FROM public.aml_screening_potential_matches m
   WHERE m.firm_id = v_profile.firm_id
     AND m.aml_screening_record_id = p_aml_screening_record_id;

  IF v_record.overall_result = 'NO_HIT' THEN
    -- NO_HIT: must have zero match rows AND all hit indicators false.
    IF v_match_count > 0 THEN
      RAISE EXCEPTION 'fn_finalize_aml_screening_record: NO_HIT screening has % match row(s) — cannot finalize; correct the result or remove the matches',
        v_match_count;
    END IF;
    -- Hit indicators must all be false (enforced at table level by CHECK; this is belt-and-suspenders).
    IF v_record.hit_sfc OR v_record.hit_unsc OR v_record.hit_ofac OR
       v_record.hit_eu  OR v_record.hit_ofsi OR v_record.hit_other THEN
      RAISE EXCEPTION 'fn_finalize_aml_screening_record: NO_HIT screening has hit category indicators set — cannot finalize; correct the record';
    END IF;
  ELSIF v_record.overall_result = 'POTENTIAL_MATCH' THEN
    -- POTENTIAL_MATCH: must have at least one match row AND at least one hit indicator true.
    IF v_match_count = 0 THEN
      RAISE EXCEPTION 'fn_finalize_aml_screening_record: POTENTIAL_MATCH screening has no match rows — record matches before finalizing';
    END IF;
    IF NOT (v_record.hit_sfc OR v_record.hit_unsc OR v_record.hit_ofac OR
            v_record.hit_eu  OR v_record.hit_ofsi OR v_record.hit_other) THEN
      RAISE EXCEPTION 'fn_finalize_aml_screening_record: POTENTIAL_MATCH screening has no hit category indicators set — at least one must be true';
    END IF;
  END IF;

  -- ── 7. Set finalized_at ───────────────────────────────────────────────────
  UPDATE public.aml_screening_records
     SET finalized_at = now()
   WHERE id = p_aml_screening_record_id;

  -- ── 8. Audit event ────────────────────────────────────────────────────────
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
      -- overall_result NOT included (audit privacy)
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
-- Records a potential match on a DRAFT (not yet finalized) POTENTIAL_MATCH
-- screening record. R2: Matches are recorded before finalization.
-- Rejects finalized or superseded screening records.
-- R7: Rejects if the screening record already has an APPROVED RO decision —
--     new information requires a superseding screening record.
-- A hit does not automatically become a confirmed match.
-- Role: ADMIN or COMPLIANCE_OFFICER.
-- Audit events INSERT directly into public.audit_events.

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
  v_profile          RECORD;
  v_record           RECORD;
  v_assessment_lock  RECORD;
  v_new_id           UUID;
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

  -- ── 4b. R21/R22: Lock parent assessment FOR SHARE before screening-match advisory lock ──
  -- Lock order: assessment row → screening advisory → screening row.
  -- Serializes with fn_record_aml_ro_final_decision which acquires assessment FOR UPDATE.
  -- Active-assessment guard (R22) is enforced under this lock — concurrency-safe.
  SELECT a.id, a.superseded_at INTO v_assessment_lock
    FROM public.aml_assessments a
    JOIN public.aml_screening_records sr ON sr.aml_assessment_id = a.id
   WHERE sr.id = p_aml_screening_record_id AND sr.firm_id = v_profile.firm_id
     AND a.firm_id = v_profile.firm_id
   FOR SHARE OF a;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_record_aml_screening_match: screening record not found, belongs to different firm, or parent assessment not accessible';
  END IF;
  IF v_assessment_lock.superseded_at IS NOT NULL THEN
    RAISE EXCEPTION 'fn_record_aml_screening_match: parent assessment is superseded';
  END IF;

  -- ── 5. Advisory lock (screening-match namespace) ──────────────────────────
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
  -- R2: Matches must be recorded on DRAFT records (before finalization).
  IF v_record.finalized_at IS NOT NULL THEN
    RAISE EXCEPTION 'fn_record_aml_screening_match: screening record is already finalized — matches must be recorded before finalization; corrections require a superseding screening record';
  END IF;
  IF v_record.overall_result <> 'POTENTIAL_MATCH' THEN
    RAISE EXCEPTION 'fn_record_aml_screening_match: matches can only be recorded on POTENTIAL_MATCH screening records';
  END IF;

  -- R7: Reject if an APPROVED RO decision already references this screening record.
  IF EXISTS (
    SELECT 1 FROM public.aml_ro_final_decisions rod
     WHERE rod.firm_id = v_profile.firm_id
       AND rod.aml_screening_record_id = p_aml_screening_record_id
       AND rod.decision = 'APPROVED'
  ) THEN
    RAISE EXCEPTION 'fn_record_aml_screening_match: screening record has an APPROVED RO decision — new information requires a superseding screening record';
  END IF;

  -- ── 7. Create match row ───────────────────────────────────────────────────
  v_new_id := gen_random_uuid();

  INSERT INTO public.aml_screening_potential_matches (
    id, firm_id, aml_screening_record_id, match_reference, match_status, created_by
  ) VALUES (
    v_new_id, v_profile.firm_id, p_aml_screening_record_id,
    p_match_reference, 'PENDING_HUMAN_REVIEW', auth.uid()
  );

  -- ── 8. Append event — no resolution_rationale for MATCH_RECORDED ─────────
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
      'assessment_id',       v_record.aml_assessment_id
      -- match_reference, event_type/resolution NOT included — sensitive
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
-- R3: p_rationale is required (non-blank) for both resolution types.
--     Stored in aml_screening_match_events.resolution_rationale.
--     Never appears in audit_events or generic logs.
-- R7: Rejects if the parent screening record has an APPROVED RO decision —
--     no modification of an approved screening is permitted.
-- R8: Audit payload contains only identifiers — resolution type excluded.
-- A confirmed match blocks RO approval (enforced in fn_record_aml_ro_final_decision).
-- Confirmed matches do NOT automatically assign HIGH risk or take regulatory action.
-- Role: ADMIN or COMPLIANCE_OFFICER.
-- Audit events INSERT directly into public.audit_events.

CREATE OR REPLACE FUNCTION public.fn_resolve_aml_screening_match(
  p_aml_screening_match_id UUID,
  p_resolution             TEXT,   -- 'CLEARED_FALSE_POSITIVE' | 'CONFIRMED_MATCH'
  p_rationale              TEXT    -- R3: required, non-blank
)
  RETURNS VOID
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_profile          RECORD;
  v_match            RECORD;
  v_screening        RECORD;
  v_assessment_lock  RECORD;
  v_case_id          UUID;
  v_asmt_id          UUID;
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

  -- R3: Rationale is required and must not be blank.
  IF p_rationale IS NULL OR length(trim(p_rationale)) = 0 THEN
    RAISE EXCEPTION 'fn_resolve_aml_screening_match: p_rationale is required and must not be blank';
  END IF;

  -- ── 5. R14: Lightweight pre-fetch of match to get screening_record_id ────────
  -- Required before acquiring the screening-level lock. No row lock yet.
  SELECT m.aml_screening_record_id
    INTO v_match
    FROM public.aml_screening_potential_matches m
   WHERE m.id = p_aml_screening_match_id AND m.firm_id = v_profile.firm_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_resolve_aml_screening_match: match not found or belongs to different firm';
  END IF;

  -- ── 5b. R21: Lock parent assessment FOR SHARE before screening advisory lock ──
  -- Lock order: assessment row → screening-match advisory → match row → screening row.
  -- Serializes with fn_record_aml_ro_final_decision which acquires assessment FOR UPDATE.
  SELECT a.id, a.superseded_at INTO v_assessment_lock
    FROM public.aml_assessments a
    JOIN public.aml_screening_records sr ON sr.aml_assessment_id = a.id
   WHERE sr.id = v_match.aml_screening_record_id AND sr.firm_id = v_profile.firm_id
     AND a.firm_id = v_profile.firm_id
   FOR SHARE OF a;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_resolve_aml_screening_match: parent assessment not found or not accessible';
  END IF;
  IF v_assessment_lock.superseded_at IS NOT NULL THEN
    RAISE EXCEPTION 'fn_resolve_aml_screening_match: parent assessment is superseded';
  END IF;

  -- ── 6. R14: Acquire screening-record-level advisory lock ───────────────────
  -- Same 'AML_SCREENING_MATCH:firm:screening_id' namespace as
  -- fn_record_aml_screening_match and fn_record_aml_ro_final_decision.
  -- Prevents races with match recording and RO approval.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'AML_SCREENING_MATCH:' || v_profile.firm_id::text || ':' || v_match.aml_screening_record_id::text, 0
    )
  );

  -- ── 7. R14: Re-fetch match FOR UPDATE after acquiring lock ─────────────────
  SELECT m.id, m.firm_id, m.aml_screening_record_id, m.match_status
    INTO v_match
    FROM public.aml_screening_potential_matches m
   WHERE m.id = p_aml_screening_match_id AND m.firm_id = v_profile.firm_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_resolve_aml_screening_match: match not found or belongs to different firm (post-lock re-check)';
  END IF;
  IF v_match.match_status <> 'PENDING_HUMAN_REVIEW' THEN
    RAISE EXCEPTION 'fn_resolve_aml_screening_match: match is already resolved (status: %)',
      v_match.match_status;
  END IF;

  -- ── 8. R14: Fetch and validate parent screening record — post-lock ─────────
  SELECT sr.id, sr.firm_id, sr.case_id, sr.aml_assessment_id,
         sr.superseded_at, sr.finalized_at
    INTO v_screening
    FROM public.aml_screening_records sr
   WHERE sr.id = v_match.aml_screening_record_id AND sr.firm_id = v_profile.firm_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_resolve_aml_screening_match: parent screening record not found';
  END IF;
  -- R14: Screening must be current (not superseded).
  IF v_screening.superseded_at IS NOT NULL THEN
    RAISE EXCEPTION 'fn_resolve_aml_screening_match: parent screening record is superseded — match resolution requires a current finalized screening record';
  END IF;
  -- R14: Screening must be finalized. Matches are resolved after finalization.
  IF v_screening.finalized_at IS NULL THEN
    RAISE EXCEPTION 'fn_resolve_aml_screening_match: parent screening record is still a draft — finalize the screening record before resolving matches';
  END IF;

  v_case_id := v_screening.case_id;
  v_asmt_id := v_screening.aml_assessment_id;

  -- ── 9. (R21: assessment-active check is performed under FOR SHARE lock in step 5b.)

  -- ── 10. R7/R15: Reject if screening record has an APPROVED RO decision ─────
  IF EXISTS (
    SELECT 1 FROM public.aml_ro_final_decisions rod
     WHERE rod.firm_id = v_profile.firm_id
       AND rod.aml_screening_record_id = v_match.aml_screening_record_id
       AND rod.decision = 'APPROVED'
  ) THEN
    RAISE EXCEPTION 'fn_resolve_aml_screening_match: parent screening record has an APPROVED RO decision — modifications are not permitted; use a superseding screening record';
  END IF;

  -- ── 7. Update match status ────────────────────────────────────────────────
  UPDATE public.aml_screening_potential_matches
     SET match_status = p_resolution
   WHERE id = p_aml_screening_match_id;

  -- ── 8. Append event — R3: store rationale in event, not audit ────────────
  INSERT INTO public.aml_screening_match_events (
    firm_id, aml_screening_match_id, event_type, resolution_rationale, event_actor
  ) VALUES (
    v_profile.firm_id, p_aml_screening_match_id, p_resolution, p_rationale, auth.uid()
  );

  -- ── 9. Audit event — R8: resolution type NOT in payload ───────────────────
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
      'assessment_id',       v_asmt_id
      -- resolution type, rationale NOT included (R8: audit privacy)
    )
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_resolve_aml_screening_match(UUID, TEXT, TEXT)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.fn_resolve_aml_screening_match(UUID, TEXT, TEXT)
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
-- Audit events INSERT directly into public.audit_events.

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
  v_profile          RECORD;
  v_record           RECORD;
  v_assessment_lock  RECORD;
  v_source_count     INT;
  v_source_type      TEXT;
  v_new_id           UUID;
  v_doc              RECORD;
  v_kyc_fact         RECORD;
  v_pi_fact          RECORD;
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

  -- ── 5b. R21: Lock parent assessment FOR SHARE before screening evidence advisory lock ──
  -- Lock order: assessment row → screening-evlink advisory → screening row.
  -- Serializes with fn_record_aml_ro_final_decision which acquires assessment FOR UPDATE.
  SELECT a.id, a.superseded_at INTO v_assessment_lock
    FROM public.aml_assessments a
    JOIN public.aml_screening_records sr ON sr.aml_assessment_id = a.id
   WHERE sr.id = p_aml_screening_record_id AND sr.firm_id = v_profile.firm_id
     AND a.firm_id = v_profile.firm_id
   FOR SHARE OF a;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_link_aml_screening_evidence: screening record not found, belongs to different firm, or parent assessment not accessible';
  END IF;
  IF v_assessment_lock.superseded_at IS NOT NULL THEN
    RAISE EXCEPTION 'fn_link_aml_screening_evidence: parent assessment is superseded';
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
  -- (R21: assessment-active check performed under FOR SHARE lock above.)

  -- R15: Reject if APPROVED RO decision references this screening record.
  IF EXISTS (
    SELECT 1 FROM public.aml_ro_final_decisions rod
     WHERE rod.firm_id = v_profile.firm_id
       AND rod.aml_screening_record_id = p_aml_screening_record_id
       AND rod.decision = 'APPROVED'
  ) THEN
    RAISE EXCEPTION 'fn_link_aml_screening_evidence: screening record has an APPROVED RO decision — evidence cannot be changed; use a superseding screening record';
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
-- Audit events INSERT directly into public.audit_events.

CREATE OR REPLACE FUNCTION public.fn_remove_aml_screening_evidence_link(
  p_evidence_link_id UUID
)
  RETURNS VOID
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_profile          RECORD;
  v_link             RECORD;
  v_assessment_lock  RECORD;
  v_source_type      TEXT;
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

  -- ── 3b. R21: Lock parent assessment FOR SHARE before screening evidence advisory lock ──
  -- Lock order: assessment row → screening-evlink advisory → link+screening row.
  -- Serializes with fn_record_aml_ro_final_decision which acquires assessment FOR UPDATE.
  SELECT a.id, a.superseded_at INTO v_assessment_lock
    FROM public.aml_assessments a
    JOIN public.aml_screening_records sr ON sr.aml_assessment_id = a.id
    JOIN public.aml_screening_evidence_links l ON l.aml_screening_record_id = sr.id
   WHERE l.id = p_evidence_link_id AND l.firm_id = v_profile.firm_id
     AND sr.firm_id = v_profile.firm_id
     AND a.firm_id = v_profile.firm_id
   FOR SHARE OF a;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_remove_aml_screening_evidence_link: link not found, belongs to different firm, or parent assessment not accessible';
  END IF;
  IF v_assessment_lock.superseded_at IS NOT NULL THEN
    RAISE EXCEPTION 'fn_remove_aml_screening_evidence_link: parent assessment is superseded';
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
  -- (R21: assessment-active check performed under FOR SHARE lock above.)

  -- R15: Reject if APPROVED RO decision references this screening record.
  IF EXISTS (
    SELECT 1 FROM public.aml_ro_final_decisions rod
     WHERE rod.firm_id = v_profile.firm_id
       AND rod.aml_screening_record_id = v_link.aml_screening_record_id
       AND rod.decision = 'APPROVED'
  ) THEN
    RAISE EXCEPTION 'fn_remove_aml_screening_evidence_link: screening record has an APPROVED RO decision — evidence cannot be changed; use a superseding screening record';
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
-- R4: Questionnaire completeness gate (BEFORE computing presumptive_high):
--   Counts required applicable aml_question_config rows for the assessment's
--   client_type_snapshot and questionnaire_version_id. Counts active
--   (superseded_at IS NULL) aml_responses to those questions.
--   Fails closed if any required applicable question has no active response.
--   Uses canonical Phase 3D-1 schema: aml_question_config + aml_responses.
--   No Q13 special-casing. Fails closed if questionnaire_version_code is empty.
--
-- R5: CDD count validation:
--   Counts applicable active config rows before instantiation (must be > 0).
--   Counts inserted instance rows after loop.
--   Rolls back if inserted count != applicable config count.
--
-- R8: presumptive_high excluded from audit payload.
--
-- R10: p_supersession_reason is required (non-blank) when superseding an
--      existing determination.
--
-- The RPC computes presumptive_high and triggered_question_codes internally
-- from stored aml_responses + aml_presumptive_high_rules (not from caller).
-- The caller supplies only: human decision, rationale, and deviation_rationale
-- (required when overriding presumptive HIGH).
--
-- CDD applicability filter:
--   'ALL' → always instantiated
--   'CORPORATE_PARTNERSHIP_TRUST' → only when client_type_snapshot != 'INDIVIDUAL'
--
-- Role: ADMIN or COMPLIANCE_OFFICER.
-- Audit events INSERT directly into public.audit_events.

CREATE OR REPLACE FUNCTION public.fn_finalize_aml_risk_determination(
  p_aml_assessment_id   UUID,
  p_human_category      TEXT,   -- 'HIGH' | 'MEDIUM' | 'LOW'
  p_rationale           TEXT,
  p_deviation_rationale TEXT    DEFAULT NULL,
  p_supersession_reason TEXT    DEFAULT NULL   -- R10: required when superseding
)
  RETURNS UUID
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_profile              RECORD;
  v_assessment           RECORD;
  v_version              RECORD;
  v_version_code         TEXT;
  v_new_id               UUID;
  v_old_id               UUID;
  v_det_key              UUID;
  v_presumptive_high     BOOLEAN;
  v_triggered_codes      TEXT[];
  v_rule                 RECORD;
  v_risk_cat_id          UUID;
  v_cdd_req              RECORD;
  v_inst_appl_status     TEXT;
  v_required_q_count     INT;
  v_answered_q_count     INT;
  v_applicable_cdd_count INT;
  v_inserted_cdd_count   INT;
  v_response_snapshot    JSONB;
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

  -- ── 6b. R12: TRUST compliance hold ────────────────────────────────────────
  -- TRUST Section C/D questionnaire applicability awaits TAML Compliance direction.
  -- Fail closed: no assumed applicability rule for TRUST clients.
  IF v_assessment.client_type_snapshot = 'TRUST' THEN
    RAISE EXCEPTION 'fn_finalize_aml_risk_determination: compliance hold TRUST_QUESTIONNAIRE_APPLICABILITY_UNCONFIRMED — TRUST assessments cannot proceed to risk determination until TAML Compliance confirms Section C/D questionnaire applicability';
  END IF;

  -- ── 7. R4: Resolve questionnaire version code — fail closed if empty ──────
  SELECT id, version_code INTO v_version
    FROM public.aml_questionnaire_versions
   WHERE id = v_assessment.questionnaire_version_id;

  IF NOT FOUND OR v_version.version_code IS NULL OR length(trim(v_version.version_code)) = 0 THEN
    RAISE EXCEPTION 'fn_finalize_aml_risk_determination: questionnaire version code cannot be resolved — cannot proceed';
  END IF;
  v_version_code := v_version.version_code;

  -- ── 8. R4: Questionnaire completeness gate ────────────────────────────────
  -- Count required applicable questions for this assessment's client type.
  -- Applicability rules (canonical Phase 3D-1 schema):
  --   ALL            → always required
  --   CORPORATE_ONLY → only for CORPORATE_PARTNERSHIP
  --   INDIVIDUAL_ONLY → only for INDIVIDUAL
  -- TRUST is rejected before this point (R12 hold). No TRUST assumption here.
  -- No Q13 special-casing.
  SELECT COUNT(*) INTO v_required_q_count
    FROM public.aml_question_config qc
   WHERE qc.firm_id = v_profile.firm_id
     AND qc.questionnaire_version_id = v_assessment.questionnaire_version_id
     AND qc.is_required = true
     AND qc.is_active = true
     AND (
       qc.client_applicability = 'ALL'
       OR (qc.client_applicability = 'CORPORATE_ONLY'
           AND v_assessment.client_type_snapshot = 'CORPORATE_PARTNERSHIP')
       OR (qc.client_applicability = 'INDIVIDUAL_ONLY'
           AND v_assessment.client_type_snapshot = 'INDIVIDUAL')
     );

  IF v_required_q_count = 0 THEN
    RAISE EXCEPTION 'fn_finalize_aml_risk_determination: no required applicable questionnaire questions found — cannot proceed';
  END IF;

  -- Count active (superseded_at IS NULL) responses to required applicable questions.
  SELECT COUNT(*) INTO v_answered_q_count
    FROM public.aml_responses r
    JOIN public.aml_question_config qc ON qc.id = r.question_config_id
   WHERE r.firm_id = v_profile.firm_id
     AND r.aml_assessment_id = p_aml_assessment_id
     AND r.superseded_at IS NULL
     AND qc.firm_id = v_profile.firm_id
     AND qc.questionnaire_version_id = v_assessment.questionnaire_version_id
     AND qc.is_required = true
     AND qc.is_active = true
     AND (
       qc.client_applicability = 'ALL'
       OR (qc.client_applicability = 'CORPORATE_ONLY'
           AND v_assessment.client_type_snapshot = 'CORPORATE_PARTNERSHIP')
       OR (qc.client_applicability = 'INDIVIDUAL_ONLY'
           AND v_assessment.client_type_snapshot = 'INDIVIDUAL')
     );

  IF v_answered_q_count < v_required_q_count THEN
    RAISE EXCEPTION 'fn_finalize_aml_risk_determination: questionnaire incomplete — % required applicable question(s) answered, % required; all required applicable questions must have active responses',
      v_answered_q_count, v_required_q_count;
  END IF;

  -- ── 8b. R16: Compute questionnaire response snapshot ──────────────────────
  -- Sorted {r: response_id, q: question_config_id} UUID pairs only.
  -- No answer values or narrative. Stored for exact-equality check at APPROVED time.
  SELECT COALESCE(
           jsonb_agg(
             jsonb_build_object('r', r.id, 'q', r.question_config_id)
             ORDER BY r.id
           ),
           '[]'::jsonb
         )
    INTO v_response_snapshot
    FROM public.aml_responses r
    JOIN public.aml_question_config qc ON qc.id = r.question_config_id
   WHERE r.firm_id               = v_profile.firm_id
     AND r.aml_assessment_id     = p_aml_assessment_id
     AND r.superseded_at         IS NULL
     AND qc.firm_id              = v_profile.firm_id
     AND qc.questionnaire_version_id = v_assessment.questionnaire_version_id
     AND qc.is_required          = true
     AND qc.is_active            = true
     AND (
       qc.client_applicability = 'ALL'
       OR (qc.client_applicability = 'CORPORATE_ONLY'
           AND v_assessment.client_type_snapshot = 'CORPORATE_PARTNERSHIP')
       OR (qc.client_applicability = 'INDIVIDUAL_ONLY'
           AND v_assessment.client_type_snapshot = 'INDIVIDUAL')
     );

  -- ── 9. Compute presumptive_high from stored responses + rules (DB-authoritative)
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
    -- Check if there is a current active response with yes_no=true.
    IF EXISTS (
      SELECT 1
        FROM public.aml_responses resp
       WHERE resp.firm_id            = v_profile.firm_id
         AND resp.aml_assessment_id  = p_aml_assessment_id
         AND resp.question_config_id = v_rule.q_id
         AND resp.superseded_at      IS NULL
         AND (resp.response_value ->> 'yes_no')::boolean = true
    ) THEN
      v_presumptive_high := true;
      v_triggered_codes  := v_triggered_codes || v_rule.question_code;
    END IF;
  END LOOP;

  -- ── 10. Validate deviation_rationale when overriding presumptive HIGH ──────
  IF v_presumptive_high AND p_human_category <> 'HIGH' THEN
    IF p_deviation_rationale IS NULL OR length(trim(p_deviation_rationale)) = 0 THEN
      RAISE EXCEPTION 'fn_finalize_aml_risk_determination: deviation_rationale is required when overriding a presumptive HIGH determination with category ''%''',
        p_human_category;
    END IF;
  END IF;

  -- ── 11. Pre-generate new determination ID ────────────────────────────────
  v_new_id := gen_random_uuid();

  -- ── 12. Supersede existing active determination (if any) ─────────────────
  SELECT id, determination_key
    INTO v_old_id, v_det_key
    FROM public.aml_risk_determinations
   WHERE firm_id           = v_profile.firm_id
     AND aml_assessment_id = p_aml_assessment_id
     AND superseded_at      IS NULL;

  IF FOUND THEN
    -- R10: supersession_reason required when superseding.
    IF p_supersession_reason IS NULL OR length(trim(p_supersession_reason)) = 0 THEN
      RAISE EXCEPTION 'fn_finalize_aml_risk_determination: p_supersession_reason is required when superseding an existing risk determination';
    END IF;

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
        -- supersession_reason NOT included (sensitive)
      )
    );
  ELSE
    v_det_key := gen_random_uuid();
  END IF;

  -- ── 13. Insert new determination ──────────────────────────────────────────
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
    questionnaire_version_code,
    questionnaire_response_snapshot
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
    v_version_code,
    v_response_snapshot   -- R16: snapshot of required response UUIDs at determination time
  );

  -- Back-fill superseded_by and supersession_reason on prior determination.
  IF v_old_id IS NOT NULL THEN
    UPDATE public.aml_risk_determinations
       SET superseded_by      = v_new_id,
           supersession_reason = p_supersession_reason
     WHERE id = v_old_id;
  END IF;

  -- ── 14. Lookup risk category config for CDD instantiation ─────────────────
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

  -- ── 15. R5: Count applicable CDD config rows before instantiation ──────────
  SELECT COUNT(*) INTO v_applicable_cdd_count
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
     );

  IF v_applicable_cdd_count = 0 THEN
    RAISE EXCEPTION 'fn_finalize_aml_risk_determination: no applicable CDD requirement config rows found for % — cannot instantiate CDD',
      p_human_category;
  END IF;

  -- ── 16. Instantiate CDD requirements ──────────────────────────────────────
  v_inserted_cdd_count := 0;

  FOR v_cdd_req IN
    SELECT rc.id                   AS config_id,
           rc.requirement_code     AS req_code,
           rc.requirement_label    AS req_label,
           rc.requirement_mode     AS req_mode,
           rc.condition_code       AS cond_code,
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

    v_inserted_cdd_count := v_inserted_cdd_count + 1;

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

  -- ── 17. R5: Verify inserted count matches applicable config count ──────────
  IF v_inserted_cdd_count <> v_applicable_cdd_count THEN
    RAISE EXCEPTION 'fn_finalize_aml_risk_determination: CDD instantiation mismatch — expected % instance(s), inserted % — rolling back',
      v_applicable_cdd_count, v_inserted_cdd_count;
  END IF;

  -- ── 18. Audit event — R8: presumptive_high NOT in payload ─────────────────
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type,
    entity_type, entity_id, description, new_value
  ) VALUES (
    v_profile.firm_id, v_assessment.case_id, auth.uid(),
    'AML_RISK_DETERMINATION_RECORDED',
    'AML_RISK_DETERMINATION', v_new_id::TEXT,
    'AML risk determination recorded',
    jsonb_build_object(
      'determination_id',     v_new_id,
      'assessment_id',        p_aml_assessment_id,
      'determination_key',    v_det_key,
      'cdd_instances_created', v_inserted_cdd_count
      -- human_category, presumptive_high, rationale, deviation_rationale NOT included (R8)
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
-- R10: Notes stored in aml_cdd_requirement_events.action_notes (immutable history).
--      The instance.notes field is NOT overwritten by this RPC.
-- Role: ADMIN or COMPLIANCE_OFFICER.
-- Audit events INSERT directly into public.audit_events.

CREATE OR REPLACE FUNCTION public.fn_record_aml_cdd_requirement_action(
  p_cdd_instance_id           UUID,
  p_action_type               TEXT,   -- 'APPLIES' | 'DOES_NOT_APPLY' | 'COMPLETED' | 'OPTIONAL_NOT_USED'
  p_does_not_apply_rationale  TEXT    DEFAULT NULL,
  p_notes                     TEXT    DEFAULT NULL   -- R10: stored in event, not overwriting instance
)
  RETURNS VOID
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_profile          RECORD;
  v_inst             RECORD;
  v_assessment_lock  RECORD;
  v_evt_type         TEXT;
  v_evt_id           UUID;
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

  -- ── 4b. R21: Lock parent assessment FOR SHARE before CDD instance advisory lock ──
  -- Lock order: assessment row → CDD-instance advisory → CDD instance row.
  -- Serializes with fn_record_aml_ro_final_decision which acquires assessment FOR UPDATE.
  SELECT a.id, a.superseded_at INTO v_assessment_lock
    FROM public.aml_assessments a
    JOIN public.aml_cdd_requirement_instances ci ON ci.aml_assessment_id = a.id
   WHERE ci.id = p_cdd_instance_id AND ci.firm_id = v_profile.firm_id
     AND a.firm_id = v_profile.firm_id
   FOR SHARE OF a;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_record_aml_cdd_requirement_action: CDD instance not found, belongs to different firm, or parent assessment not accessible';
  END IF;
  IF v_assessment_lock.superseded_at IS NOT NULL THEN
    RAISE EXCEPTION 'fn_record_aml_cdd_requirement_action: parent assessment is superseded';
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
  -- (R21: assessment-active check performed under FOR SHARE lock above.)

  -- R15: Reject if APPROVED RO decision references the parent determination.
  IF EXISTS (
    SELECT 1 FROM public.aml_ro_final_decisions rod
     WHERE rod.firm_id = v_profile.firm_id
       AND rod.aml_risk_determination_id = v_inst.aml_risk_determination_id
       AND rod.decision = 'APPROVED'
  ) THEN
    RAISE EXCEPTION 'fn_record_aml_cdd_requirement_action: parent determination has an APPROVED RO decision — CDD actions are not permitted; use supersession';
  END IF;

  -- ── 7. Validate transition and update instance ────────────────────────────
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

      -- R10: Do not overwrite instance.notes — notes go to event.action_notes.
      UPDATE public.aml_cdd_requirement_instances
         SET applicability_status = 'APPLIES'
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

      -- R10: does_not_apply_rationale stored in instance (for CHECK constraint compliance).
      -- Notes go to event.action_notes only.
      UPDATE public.aml_cdd_requirement_instances
         SET applicability_status     = 'DOES_NOT_APPLY',
             completion_status        = 'NOT_APPLICABLE',
             does_not_apply_actor     = auth.uid(),
             does_not_apply_at        = now(),
             does_not_apply_rationale = p_does_not_apply_rationale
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

      -- R10: Do not overwrite instance.notes.
      UPDATE public.aml_cdd_requirement_instances
         SET completion_status = 'COMPLETED',
             completion_actor  = auth.uid(),
             completion_at     = now()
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

      -- R10: Do not overwrite instance.notes.
      UPDATE public.aml_cdd_requirement_instances
         SET completion_status = 'OPTIONAL_NOT_USED',
             completion_actor  = auth.uid(),
             completion_at     = now()
       WHERE id = p_cdd_instance_id;

      v_evt_type := 'OPTIONAL_NOT_USED';

  END CASE;

  -- ── 8. Append event — R10: action_notes stores notes (not in audit) ───────
  INSERT INTO public.aml_cdd_requirement_events (
    firm_id, aml_cdd_requirement_instance_id, event_type, action_notes, event_actor
  ) VALUES (
    v_profile.firm_id, p_cdd_instance_id, v_evt_type, p_notes, auth.uid()
  );

  -- ── 9. Audit event — CDD labels, notes, rationale NOT logged ─────────────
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
      'determination_id',    v_inst.aml_risk_determination_id
      -- event_type, labels, rationale, notes NOT included (audit privacy)
    )
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_record_aml_cdd_requirement_action(UUID, TEXT, TEXT, TEXT)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.fn_record_aml_cdd_requirement_action(UUID, TEXT, TEXT, TEXT)
  TO authenticated;


-- ============================================================
-- SECTION 18 — fn_record_aml_cdd_option_selection (SECURITY DEFINER)
-- ============================================================
--
-- R6: Records an OPTION_SELECTED or OPTION_DESELECTED event on a CDD
-- requirement instance, consuming one of the nine configured options from
-- public.aml_cdd_requirement_options (Migration 020 seed).
--
-- Validates:
--   • option belongs to the same cdd_requirement_config_id as the instance
--   • option belongs to the same firm
--   • option belongs to the same questionnaire version (via config chain)
--   • option is active
--   • no option label is hardcoded or duplicated in this function
--   • OPTIONAL choices do not become readiness requirements
--
-- Evidence: option selection is informational only. Selecting or deselecting
-- an option does NOT automatically complete or unblock the CDD instance.
-- Role: ADMIN or COMPLIANCE_OFFICER.
-- Audit events INSERT directly into public.audit_events.

CREATE OR REPLACE FUNCTION public.fn_record_aml_cdd_option_selection(
  p_cdd_instance_id UUID,
  p_action_type     TEXT,   -- 'OPTION_SELECTED' | 'OPTION_DESELECTED'
  p_option_id       UUID
)
  RETURNS VOID
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_profile          RECORD;
  v_inst             RECORD;
  v_assessment_lock  RECORD;
  v_option           RECORD;
  v_new_event_at     TIMESTAMPTZ;   -- R26: monotonic event timestamp computed under advisory lock
BEGIN
  -- ── 1. Auth ───────────────────────────────────────────────────────────────
  SELECT p.id, p.firm_id, p.role, p.is_active
    INTO v_profile
    FROM public.profiles p
   WHERE p.id = auth.uid() AND p.is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_record_aml_cdd_option_selection: not authenticated or profile inactive';
  END IF;

  -- ── 2. AAL2 ───────────────────────────────────────────────────────────────
  IF (SELECT (auth.jwt() -> 'aal')::text) IS DISTINCT FROM '"aal2"' THEN
    RAISE EXCEPTION 'fn_record_aml_cdd_option_selection: AAL2 MFA required';
  END IF;

  -- ── 3. Role ───────────────────────────────────────────────────────────────
  IF v_profile.role NOT IN ('ADMIN', 'COMPLIANCE_OFFICER') THEN
    RAISE EXCEPTION 'fn_record_aml_cdd_option_selection: ADMIN or COMPLIANCE_OFFICER role required';
  END IF;

  -- ── 4. Validate action_type ───────────────────────────────────────────────
  IF p_action_type NOT IN ('OPTION_SELECTED', 'OPTION_DESELECTED') THEN
    RAISE EXCEPTION 'fn_record_aml_cdd_option_selection: invalid p_action_type ''%''', p_action_type;
  END IF;

  IF p_option_id IS NULL THEN
    RAISE EXCEPTION 'fn_record_aml_cdd_option_selection: p_option_id must not be NULL';
  END IF;

  -- ── 4b. R21: Lock parent assessment FOR SHARE before CDD instance advisory lock ──
  -- Lock order: assessment row → CDD-instance advisory → CDD instance row.
  -- Serializes with fn_record_aml_ro_final_decision which acquires assessment FOR UPDATE.
  SELECT a.id, a.superseded_at INTO v_assessment_lock
    FROM public.aml_assessments a
    JOIN public.aml_cdd_requirement_instances ci ON ci.aml_assessment_id = a.id
   WHERE ci.id = p_cdd_instance_id AND ci.firm_id = v_profile.firm_id
     AND a.firm_id = v_profile.firm_id
   FOR SHARE OF a;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_record_aml_cdd_option_selection: CDD instance not found, belongs to different firm, or parent assessment not accessible';
  END IF;
  IF v_assessment_lock.superseded_at IS NOT NULL THEN
    RAISE EXCEPTION 'fn_record_aml_cdd_option_selection: parent assessment is superseded';
  END IF;

  -- ── 5. Advisory lock ──────────────────────────────────────────────────────
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'AML_CDD_INSTANCE:' || v_profile.firm_id::text || ':' || p_cdd_instance_id::text, 0
    )
  );

  -- ── 6. Fetch CDD instance — row lock ──────────────────────────────────────
  SELECT ci.id, ci.firm_id, ci.case_id, ci.aml_assessment_id,
         ci.aml_risk_determination_id, ci.cdd_requirement_config_id,
         ci.completion_status
    INTO v_inst
    FROM public.aml_cdd_requirement_instances ci
   WHERE ci.id = p_cdd_instance_id AND ci.firm_id = v_profile.firm_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_record_aml_cdd_option_selection: CDD instance not found or belongs to different firm';
  END IF;

  -- Verify the parent risk determination is still active.
  IF NOT EXISTS (
    SELECT 1 FROM public.aml_risk_determinations rd
     WHERE rd.id = v_inst.aml_risk_determination_id
       AND rd.superseded_at IS NULL
  ) THEN
    RAISE EXCEPTION 'fn_record_aml_cdd_option_selection: parent risk determination is superseded; use the current determination''s CDD instances';
  END IF;
  -- (R21: assessment-active check performed under FOR SHARE lock above.)

  -- R15: Reject if APPROVED RO decision references the parent determination.
  IF EXISTS (
    SELECT 1 FROM public.aml_ro_final_decisions rod
     WHERE rod.firm_id = v_profile.firm_id
       AND rod.aml_risk_determination_id = v_inst.aml_risk_determination_id
       AND rod.decision = 'APPROVED'
  ) THEN
    RAISE EXCEPTION 'fn_record_aml_cdd_option_selection: parent determination has an APPROVED RO decision — option activity is not permitted; use supersession';
  END IF;

  -- R17: Reject if instance is in a terminal completion state.
  IF v_inst.completion_status IN ('COMPLETED', 'NOT_APPLICABLE', 'OPTIONAL_NOT_USED') THEN
    RAISE EXCEPTION 'fn_record_aml_cdd_option_selection: CDD instance is in terminal state (%) — option activity is not permitted',
      v_inst.completion_status;
  END IF;

  -- ── 7. R6: Validate option belongs to same config/firm, is active ─────────
  SELECT opt.id, opt.firm_id, opt.cdd_requirement_config_id,
         opt.option_code, opt.option_label, opt.is_active
    INTO v_option
    FROM public.aml_cdd_requirement_options opt
   WHERE opt.id = p_option_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_record_aml_cdd_option_selection: option % not found', p_option_id;
  END IF;
  IF v_option.firm_id <> v_profile.firm_id THEN
    RAISE EXCEPTION 'fn_record_aml_cdd_option_selection: option % belongs to a different firm', p_option_id;
  END IF;
  IF v_option.cdd_requirement_config_id <> v_inst.cdd_requirement_config_id THEN
    RAISE EXCEPTION 'fn_record_aml_cdd_option_selection: option % does not belong to the requirement config of this CDD instance', p_option_id;
  END IF;
  IF v_option.is_active IS NOT TRUE THEN
    RAISE EXCEPTION 'fn_record_aml_cdd_option_selection: option % is not active', p_option_id;
  END IF;

  -- ── 7b. R17: Per-option state machine; R26: fetch event_at for monotonic stamp ─
  DECLARE
    v_last_option_event  TEXT;
    v_last_event_at      TIMESTAMPTZ;
  BEGIN
    -- R26: Retrieve both event_type and event_at for the latest option event.
    -- Secondary ORDER BY seq_no DESC is the deterministic tie-breaker (BIGSERIAL,
    -- so seq_no always reflects true insertion order regardless of event_at ties).
    SELECT e.event_type, e.event_at INTO v_last_option_event, v_last_event_at
      FROM public.aml_cdd_requirement_events e
     WHERE e.firm_id = v_profile.firm_id
       AND e.aml_cdd_requirement_instance_id = p_cdd_instance_id
       AND e.cdd_requirement_option_id = p_option_id
     ORDER BY e.event_at DESC, e.seq_no DESC
     LIMIT 1;

    IF p_action_type = 'OPTION_SELECTED' THEN
      -- Reject if option is already in SELECTED state.
      IF FOUND AND v_last_option_event = 'OPTION_SELECTED' THEN
        RAISE EXCEPTION 'fn_record_aml_cdd_option_selection: option % is already selected — deselect before re-selecting',
          p_option_id;
      END IF;
    ELSIF p_action_type = 'OPTION_DESELECTED' THEN
      -- Reject unless option is currently in SELECTED state.
      IF NOT FOUND OR v_last_option_event <> 'OPTION_SELECTED' THEN
        RAISE EXCEPTION 'fn_record_aml_cdd_option_selection: option % is not currently selected — cannot deselect',
          p_option_id;
      END IF;
    END IF;

    -- R26: Compute the new event_at using clock_timestamp() (real wall-clock time,
    -- not transaction-start time). The advisory lock acquired in step 5 serializes
    -- concurrent writers for the same instance+option pair, so v_last_event_at is
    -- the committed maximum for this option. If clock_timestamp() is not strictly
    -- greater (e.g. two mutations in the same microsecond), advance by 1 µs to
    -- guarantee strict monotonicity across serialized mutations.
    v_new_event_at := clock_timestamp();
    IF v_last_event_at IS NOT NULL AND v_new_event_at <= v_last_event_at THEN
      v_new_event_at := v_last_event_at + interval '1 microsecond';
    END IF;
  END;

  -- ── 8. Append option event — option_code_snapshot stored for reference ────
  -- R6: option label NOT stored here to avoid hardcoding; use option_code_snapshot
  --     as the stable reference. Labels can be looked up from aml_cdd_requirement_options.
  -- R26: event_at explicitly provided using the strictly monotonic v_new_event_at
  --      computed under the advisory lock; never relies on DEFAULT now() for option
  --      events so serialized-mutation order and event ordering always agree.
  INSERT INTO public.aml_cdd_requirement_events (
    firm_id, aml_cdd_requirement_instance_id,
    event_type, cdd_requirement_option_id, option_code_snapshot, event_actor, event_at
  ) VALUES (
    v_profile.firm_id, p_cdd_instance_id,
    p_action_type, p_option_id, v_option.option_code, auth.uid(), v_new_event_at
  );

  -- ── 9. Audit event — option label/details NOT logged ─────────────────────
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type,
    entity_type, entity_id, description, new_value
  ) VALUES (
    v_profile.firm_id, v_inst.case_id, auth.uid(),
    'AML_CDD_ACTION_RECORDED',
    'AML_CDD_INSTANCE', p_cdd_instance_id::TEXT,
    'AML CDD option selection recorded',
    jsonb_build_object(
      'instance_id',      p_cdd_instance_id,
      'assessment_id',    v_inst.aml_assessment_id,
      'determination_id', v_inst.aml_risk_determination_id
      -- option label, action_type NOT included (audit privacy)
    )
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_record_aml_cdd_option_selection(UUID, TEXT, UUID)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.fn_record_aml_cdd_option_selection(UUID, TEXT, UUID)
  TO authenticated;


-- ============================================================
-- SECTION 19 — fn_link_aml_cdd_evidence (SECURITY DEFINER)
-- ============================================================
--
-- Links exactly one evidence source to a CDD requirement instance.
-- Evidence cannot automatically complete or confirm the CDD requirement.
-- AI extraction cannot complete CDD.
-- Mirrors Migration 020 evidence-link controls.
-- Role: ADMIN or COMPLIANCE_OFFICER.
-- Audit events INSERT directly into public.audit_events.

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
  v_profile          RECORD;
  v_inst             RECORD;
  v_assessment_lock  RECORD;
  v_source_count     INT;
  v_source_type      TEXT;
  v_new_id           UUID;
  v_doc              RECORD;
  v_kyc_fact         RECORD;
  v_pi_fact          RECORD;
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

  -- ── 5b. R21: Lock parent assessment FOR SHARE before CDD evidence advisory lock ──
  -- Lock order: assessment row → CDD-evlink advisory → CDD instance row.
  -- Serializes with fn_record_aml_ro_final_decision which acquires assessment FOR UPDATE.
  SELECT a.id, a.superseded_at INTO v_assessment_lock
    FROM public.aml_assessments a
    JOIN public.aml_cdd_requirement_instances ci ON ci.aml_assessment_id = a.id
   WHERE ci.id = p_cdd_instance_id AND ci.firm_id = v_profile.firm_id
     AND a.firm_id = v_profile.firm_id
   FOR SHARE OF a;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_link_aml_cdd_evidence: CDD instance not found, belongs to different firm, or parent assessment not accessible';
  END IF;
  IF v_assessment_lock.superseded_at IS NOT NULL THEN
    RAISE EXCEPTION 'fn_link_aml_cdd_evidence: parent assessment is superseded';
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
  -- (R21: assessment-active check performed under FOR SHARE lock above.)

  -- R15: Reject if APPROVED RO decision references the parent determination.
  IF EXISTS (
    SELECT 1 FROM public.aml_ro_final_decisions rod
     WHERE rod.firm_id = v_profile.firm_id
       AND rod.aml_risk_determination_id = v_inst.aml_risk_determination_id
       AND rod.decision = 'APPROVED'
  ) THEN
    RAISE EXCEPTION 'fn_link_aml_cdd_evidence: parent determination has an APPROVED RO decision — CDD evidence cannot be changed; use supersession';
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
-- SECTION 20 — fn_remove_aml_cdd_evidence_link (SECURITY DEFINER)
-- ============================================================
--
-- Soft-removes an active CDD evidence link.
-- Rejects removal when the parent risk determination is superseded.
-- Role: ADMIN or COMPLIANCE_OFFICER.
-- Audit events INSERT directly into public.audit_events.

CREATE OR REPLACE FUNCTION public.fn_remove_aml_cdd_evidence_link(
  p_evidence_link_id UUID
)
  RETURNS VOID
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_profile          RECORD;
  v_link             RECORD;
  v_assessment_lock  RECORD;
  v_source_type      TEXT;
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

  -- ── 3b. R21: Lock parent assessment FOR SHARE before CDD evidence advisory lock ──
  -- Lock order: assessment row → CDD-evlink advisory → link+instance row.
  -- Serializes with fn_record_aml_ro_final_decision which acquires assessment FOR UPDATE.
  SELECT a.id, a.superseded_at INTO v_assessment_lock
    FROM public.aml_assessments a
    JOIN public.aml_cdd_requirement_instances ci ON ci.aml_assessment_id = a.id
    JOIN public.aml_cdd_evidence_links l ON l.aml_cdd_requirement_instance_id = ci.id
   WHERE l.id = p_evidence_link_id AND l.firm_id = v_profile.firm_id
     AND ci.firm_id = v_profile.firm_id
     AND a.firm_id = v_profile.firm_id
   FOR SHARE OF a;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_remove_aml_cdd_evidence_link: link not found, belongs to different firm, or parent assessment not accessible';
  END IF;
  IF v_assessment_lock.superseded_at IS NOT NULL THEN
    RAISE EXCEPTION 'fn_remove_aml_cdd_evidence_link: parent assessment is superseded';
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
  -- (R21: assessment-active check performed under FOR SHARE lock above.)

  -- R15: Reject if APPROVED RO decision references the parent determination.
  IF EXISTS (
    SELECT 1 FROM public.aml_ro_final_decisions rod
     WHERE rod.firm_id = v_profile.firm_id
       AND rod.aml_risk_determination_id = v_link.aml_risk_determination_id
       AND rod.decision = 'APPROVED'
  ) THEN
    RAISE EXCEPTION 'fn_remove_aml_cdd_evidence_link: parent determination has an APPROVED RO decision — CDD evidence cannot be changed; use supersession';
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
-- SECTION 21 — fn_record_aml_ro_final_decision (SECURITY DEFINER)
-- ============================================================
--
-- Records an APPROVED or RETURNED_FOR_REMEDIATION decision by the RO.
-- RESPONSIBLE_OFFICER role ONLY — ADMIN and COMPLIANCE_OFFICER explicitly rejected.
-- R11: profiles.role is a single-role model; RESPONSIBLE_OFFICER reads same-firm
--      assessments via RLS and executes readiness/decision RPCs.
--
-- R1: aml_risk_determination_id is required for BOTH decision types.
--     The NULL-determination path is removed.
--
-- R7: aml_screening_record_id is inserted from the current finalized screening.
--     Advisory lock keyed on (firm, screening_record_id) prevents approval-vs-match races.
--     Unique partial index prevents duplicate APPROVED for same
--     (firm, assessment, screening, determination).
--     A later approval is only permitted after a successor screening or determination.
--
-- APPROVED requires all readiness gates to pass (fail-closed):
--   1. Current finalized screening (active, finalized_at IS NOT NULL)
--   2. POTENTIAL_MATCH → at least one match row (R2: fail-closed)
--   3. No unresolved potential match (no PENDING_HUMAN_REVIEW)
--   4. No confirmed-match compliance hold (no CONFIRMED_MATCH)
--   5. Current human risk determination (active, not superseded) — already required by R1
--   6. R4: Questionnaire state supporting the determination remains current
--   7. R5: CDD instance count > 0 and equals applicable config count
--   8. All REQUIRED CDD instances completed
--   9. All CONDITIONAL CDD instances with applicability resolved
--   10. All applicable CONDITIONAL CDD completed (APPLIES → COMPLETED)
--   11. management_approval_attested = true
--   12. compliance_review_attested = true
--   13. For HIGH risk: senior_mgmt_approval_attested = true
--
-- RETURNED_FOR_REMEDIATION requires: active assessment (superseded_at IS NULL),
-- current finalized screening (superseded_at IS NULL AND finalized_at IS NOT NULL),
-- current non-superseded risk determination (R1), and RESPONSIBLE_OFFICER actor.
-- Does NOT require: all matches cleared, no CONFIRMED_MATCH, completed CDD,
-- resolved conditional CDD, or any attestation value.
-- Causes no automatic downstream action (no rejection, no case closure).
-- Remarks are SENSITIVE and must not appear in audit payloads.
-- Audit events INSERT directly into public.audit_events.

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
  v_profile          RECORD;
  v_assessment       RECORD;
  v_determination    RECORD;
  v_screening        RECORD;
  v_new_id           UUID;
  v_match_count      INT;
  v_unresolved       INT;
  v_confirmed        INT;
  v_required_pend    INT;
  v_cond_unevaled    INT;
  v_cond_pend        INT;
  v_required_q_count INT;
  v_answered_q_count INT;
  v_applicable_cdd   INT;
  v_actual_cdd       INT;
  v_risk_cat_id      UUID;
  v_current_snapshot JSONB;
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

  -- ── 3. R11: Role: RESPONSIBLE_OFFICER ONLY ────────────────────────────────
  -- ADMIN and COMPLIANCE_OFFICER are explicitly not authorized.
  IF v_profile.role <> 'RESPONSIBLE_OFFICER' THEN
    RAISE EXCEPTION 'fn_record_aml_ro_final_decision: RESPONSIBLE_OFFICER role required; ADMIN and COMPLIANCE_OFFICER are not authorized for RO decisions';
  END IF;

  -- ── 4. Validate parameters ────────────────────────────────────────────────
  IF p_decision NOT IN ('APPROVED', 'RETURNED_FOR_REMEDIATION') THEN
    RAISE EXCEPTION 'fn_record_aml_ro_final_decision: invalid p_decision ''%''', p_decision;
  END IF;

  -- ── 5. Advisory lock: (firm × assessment) ────────────────────────────────
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'AML_RO_DECISION:' || v_profile.firm_id::text || ':' || p_aml_assessment_id::text, 0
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
    RAISE EXCEPTION 'fn_record_aml_ro_final_decision: assessment not found or belongs to different firm';
  END IF;
  IF v_assessment.superseded_at IS NOT NULL THEN
    RAISE EXCEPTION 'fn_record_aml_ro_final_decision: assessment is superseded';
  END IF;

  -- ── 7. R1: Fetch current risk determination (required for BOTH decisions) ──
  SELECT id, human_category, questionnaire_response_snapshot
    INTO v_determination
    FROM public.aml_risk_determinations
   WHERE firm_id = v_profile.firm_id
     AND aml_assessment_id = p_aml_assessment_id
     AND superseded_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_record_aml_ro_final_decision: no current human risk determination — a determination is required for both APPROVED and RETURNED_FOR_REMEDIATION decisions';
  END IF;

  -- ── 8. APPROVED: readiness gates (fail-closed) ────────────────────────────
  IF p_decision = 'APPROVED' THEN

    -- R12: TRUST compliance hold — cannot APPROVE a TRUST assessment.
    IF v_assessment.client_type_snapshot = 'TRUST' THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: compliance hold TRUST_QUESTIONNAIRE_APPLICABILITY_UNCONFIRMED — TRUST assessments cannot be APPROVED until TAML Compliance confirms Section C/D questionnaire applicability';
    END IF;

    -- Gate 1: Current finalized screening — also acquire advisory lock to prevent race with match recording.
    SELECT id, overall_result INTO v_screening
      FROM public.aml_screening_records
     WHERE firm_id = v_profile.firm_id
       AND aml_assessment_id = p_aml_assessment_id
       AND superseded_at IS NULL
       AND finalized_at IS NOT NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot APPROVE — no current finalized Refinitiv screening';
    END IF;

    -- R7: Acquire screening-match advisory lock to prevent race.
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(
        'AML_SCREENING_MATCH:' || v_profile.firm_id::text || ':' || v_screening.id::text, 0
      )
    );

    -- R2, Gate 2: POTENTIAL_MATCH must have at least one match row (fail-closed).
    IF v_screening.overall_result = 'POTENTIAL_MATCH' THEN
      SELECT COUNT(*) INTO v_match_count
        FROM public.aml_screening_potential_matches m
       WHERE m.firm_id = v_profile.firm_id
         AND m.aml_screening_record_id = v_screening.id;
      IF v_match_count = 0 THEN
        RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot APPROVE — POTENTIAL_MATCH screening has zero match rows; correct the screening record';
      END IF;
    END IF;

    -- Gate 3: No unresolved potential matches.
    SELECT COUNT(*) INTO v_unresolved
      FROM public.aml_screening_potential_matches m
     WHERE m.firm_id = v_profile.firm_id
       AND m.aml_screening_record_id = v_screening.id
       AND m.match_status = 'PENDING_HUMAN_REVIEW';
    IF v_unresolved > 0 THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot APPROVE — % unresolved potential match(es) on current screening',
        v_unresolved;
    END IF;

    -- Gate 4: No confirmed-match compliance hold.
    SELECT COUNT(*) INTO v_confirmed
      FROM public.aml_screening_potential_matches m
     WHERE m.firm_id = v_profile.firm_id
       AND m.aml_screening_record_id = v_screening.id
       AND m.match_status = 'CONFIRMED_MATCH';
    IF v_confirmed > 0 THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot APPROVE — % confirmed match(es) create a compliance hold',
        v_confirmed;
    END IF;

    -- Gate 5 (determination already validated above at step 7).

    -- Gate 6: R4: Questionnaire state currency — all required applicable questions answered.
    SELECT COUNT(*) INTO v_required_q_count
      FROM public.aml_question_config qc
     WHERE qc.firm_id = v_profile.firm_id
       AND qc.questionnaire_version_id = v_assessment.questionnaire_version_id
       AND qc.is_required = true
       AND qc.is_active = true
       AND (
         qc.client_applicability = 'ALL'
         OR (qc.client_applicability = 'CORPORATE_ONLY'
             AND v_assessment.client_type_snapshot = 'CORPORATE_PARTNERSHIP')
         OR (qc.client_applicability = 'INDIVIDUAL_ONLY'
             AND v_assessment.client_type_snapshot = 'INDIVIDUAL')
       );

    SELECT COUNT(*) INTO v_answered_q_count
      FROM public.aml_responses r
      JOIN public.aml_question_config qc ON qc.id = r.question_config_id
     WHERE r.firm_id = v_profile.firm_id
       AND r.aml_assessment_id = p_aml_assessment_id
       AND r.superseded_at IS NULL
       AND qc.firm_id = v_profile.firm_id
       AND qc.questionnaire_version_id = v_assessment.questionnaire_version_id
       AND qc.is_required = true
       AND qc.is_active = true
       AND (
         qc.client_applicability = 'ALL'
         OR (qc.client_applicability = 'CORPORATE_ONLY'
             AND v_assessment.client_type_snapshot = 'CORPORATE_PARTNERSHIP')
         OR (qc.client_applicability = 'INDIVIDUAL_ONLY'
             AND v_assessment.client_type_snapshot = 'INDIVIDUAL')
       );

    IF v_required_q_count = 0 OR v_answered_q_count < v_required_q_count THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot APPROVE — questionnaire state is not current (% of % required applicable questions answered)',
        v_answered_q_count, v_required_q_count;
    END IF;

    -- Gate 7: R13: Expected CDD count from aml_cdd_requirement_config.
    -- Derive from risk category config using human_category + questionnaire_version_id.
    SELECT rc.id INTO v_risk_cat_id
      FROM public.aml_risk_category_config rc
     WHERE rc.firm_id = v_profile.firm_id
       AND rc.questionnaire_version_id = v_assessment.questionnaire_version_id
       AND rc.risk_level = v_determination.human_category
       AND rc.is_active = true;

    IF v_risk_cat_id IS NULL THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot APPROVE — risk category config not found for %; cannot verify CDD count',
        v_determination.human_category;
    END IF;

    SELECT COUNT(*) INTO v_applicable_cdd
      FROM public.aml_cdd_requirement_config rc
     WHERE rc.firm_id = v_profile.firm_id
       AND rc.questionnaire_version_id = v_assessment.questionnaire_version_id
       AND rc.risk_category_config_id = v_risk_cat_id
       AND rc.is_active = true
       AND (
         rc.client_applicability = 'ALL'
         OR (rc.client_applicability = 'CORPORATE_PARTNERSHIP_TRUST'
             AND v_assessment.client_type_snapshot <> 'INDIVIDUAL')
       );

    IF v_applicable_cdd = 0 THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot APPROVE — no applicable CDD config rows found for %',
        v_determination.human_category;
    END IF;

    -- Gate 8: R13: Actual instance count must equal config-derived expected count.
    SELECT COUNT(*) INTO v_actual_cdd
      FROM public.aml_cdd_requirement_instances ci
     WHERE ci.firm_id = v_profile.firm_id
       AND ci.aml_risk_determination_id = v_determination.id;

    IF v_actual_cdd = 0 THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot APPROVE — no CDD instances exist for the current determination';
    END IF;

    IF v_actual_cdd <> v_applicable_cdd THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot APPROVE — CDD instance count (%) does not match applicable config count (%) — a new risk determination is required',
        v_actual_cdd, v_applicable_cdd;
    END IF;

    -- Gate 8b: R16: Questionnaire response snapshot equality.
    -- Recompute current active response set and compare with snapshot stored at
    -- determination time. Any change in responses requires a new determination.
    SELECT COALESCE(
             jsonb_agg(
               jsonb_build_object('r', r.id, 'q', r.question_config_id)
               ORDER BY r.id
             ),
             '[]'::jsonb
           )
      INTO v_current_snapshot
      FROM public.aml_responses r
      JOIN public.aml_question_config qc ON qc.id = r.question_config_id
     WHERE r.firm_id = v_profile.firm_id
       AND r.aml_assessment_id = p_aml_assessment_id
       AND r.superseded_at IS NULL
       AND qc.firm_id = v_profile.firm_id
       AND qc.questionnaire_version_id = v_assessment.questionnaire_version_id
       AND qc.is_required = true
       AND qc.is_active = true
       AND (
         qc.client_applicability = 'ALL'
         OR (qc.client_applicability = 'CORPORATE_ONLY'
             AND v_assessment.client_type_snapshot = 'CORPORATE_PARTNERSHIP')
         OR (qc.client_applicability = 'INDIVIDUAL_ONLY'
             AND v_assessment.client_type_snapshot = 'INDIVIDUAL')
       );

    IF v_determination.questionnaire_response_snapshot IS DISTINCT FROM v_current_snapshot THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot APPROVE — questionnaire responses have changed since the risk determination was recorded; record a new risk determination before approving';
    END IF;

    -- Gate 9: All REQUIRED CDD instances completed.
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

    -- Gate 10: All CONDITIONAL applicability resolved (none in NOT_EVALUATED).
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

    -- Gate 11: All applicable CONDITIONAL CDD completed (APPLIES → COMPLETED).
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

    -- Gate 12: management_approval_attested.
    IF p_management_approval_attested IS NOT TRUE THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot APPROVE — management_approval_attested must be true';
    END IF;

    -- Gate 13: compliance_review_attested.
    IF p_compliance_review_attested IS NOT TRUE THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot APPROVE — compliance_review_attested must be true';
    END IF;

    -- Gate 14: HIGH risk requires senior_mgmt_approval_attested = true.
    IF v_determination.human_category = 'HIGH' AND p_senior_mgmt_approval_attested IS NOT TRUE THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot APPROVE HIGH-risk case — senior_mgmt_approval_attested must be true';
    END IF;

  END IF; -- end APPROVED gates

  -- RETURNED_FOR_REMEDIATION: Requires active assessment + current finalized screening.
  -- No match-resolution, CDD-completion, or attestation gate.
  -- The screening record is required (FK NOT NULL) and must be current and finalized.
  IF p_decision = 'RETURNED_FOR_REMEDIATION' THEN
    -- Fetch current finalized screening if available (required for FK — must be NOT NULL).
    -- If no finalized screening, reject: the FK is NOT NULL.
    SELECT id INTO v_screening
      FROM public.aml_screening_records
     WHERE firm_id = v_profile.firm_id
       AND aml_assessment_id = p_aml_assessment_id
       AND superseded_at IS NULL
       AND finalized_at IS NOT NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: cannot record RETURNED_FOR_REMEDIATION — no current finalized screening record exists; aml_screening_record_id is required';
    END IF;
  END IF;

  -- ── 8b. R18: Explicit duplicate APPROVED guard ────────────────────────────
  -- The unique partial index is the structural guarantee. This check produces a
  -- clear error message before hitting the constraint.
  IF p_decision = 'APPROVED' THEN
    IF EXISTS (
      SELECT 1 FROM public.aml_ro_final_decisions rod
       WHERE rod.firm_id = v_profile.firm_id
         AND rod.aml_assessment_id = p_aml_assessment_id
         AND rod.aml_screening_record_id = v_screening.id
         AND rod.aml_risk_determination_id = v_determination.id
         AND rod.decision = 'APPROVED'
    ) THEN
      RAISE EXCEPTION 'fn_record_aml_ro_final_decision: an APPROVED decision already exists for this exact screening and determination; supersession required before a new approval';
    END IF;
  END IF;

  -- ── 9. Insert decision ────────────────────────────────────────────────────
  v_new_id := gen_random_uuid();

  INSERT INTO public.aml_ro_final_decisions (
    id,
    firm_id, case_id, aml_assessment_id,
    aml_risk_determination_id,
    aml_screening_record_id,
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
    v_screening.id,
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
      'decision_id',          v_new_id,
      'assessment_id',        p_aml_assessment_id,
      'determination_id',     v_determination.id,
      'screening_record_id',  v_screening.id
      -- decision value, remarks, attestation details NOT included (R8)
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
-- SECTION 22 — fn_get_aml_phase3d3_readiness (SECURITY DEFINER, STABLE)
-- ============================================================
--
-- Read-only readiness summary for a given AML assessment.
-- Returns JSONB with structured readiness status for:
--   screening, risk_determination, questionnaire, cdd, and overall_ready_for_ro_approval.
-- Does NOT modify any data.
-- Role: any active firm member with AAL2 (ADMIN, CO, RO — see R11).
-- No sensitive content is included in the JSONB output.
--
-- R9: Fail-closed checks:
--   • Superseded assessment → overall_ready_for_ro_approval = false immediately.
--   • POTENTIAL_MATCH screening with zero match rows → screening gate fails.
--   • Questionnaire state currency (all required applicable questions answered).
--   • CDD instance count non-zero.
--   • all REQUIRED/CONDITIONAL CDD gates.
-- Audit events INSERT directly into public.audit_events (this function is read-only).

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
  v_profile           RECORD;
  v_assessment        RECORD;
  v_screening         RECORD;
  v_has_finalized     BOOLEAN;
  v_screening_result  TEXT;
  v_match_count       INT;
  v_unresolved        INT;
  v_confirmed         INT;
  v_det_id            UUID;
  v_det_category      TEXT;
  v_required_q_count  INT;
  v_answered_q_count  INT;
  v_questionnaire_ok  BOOLEAN;
  v_cdd_total         INT;
  v_required_pend     INT;
  v_cond_unevaled     INT;
  v_cond_pend         INT;
  v_cond_total        INT;
  v_opt_total         INT;
  v_overall_ready     BOOLEAN;
  v_result            JSONB;
  v_risk_cat_id       UUID;
  v_applicable_cdd    INT;
  v_actual_cdd        INT;
  v_det_snapshot      JSONB;
  v_current_snapshot  JSONB;
  v_snapshot_match    BOOLEAN;
  v_has_approval      BOOLEAN;
  v_trust_hold        BOOLEAN;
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
  SELECT id, firm_id, case_id, client_type_snapshot,
         questionnaire_version_id, superseded_at
    INTO v_assessment
    FROM public.aml_assessments
   WHERE id = p_aml_assessment_id AND firm_id = v_profile.firm_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_get_aml_phase3d3_readiness: assessment not found or belongs to different firm';
  END IF;

  -- R9: Superseded assessment → always return overall_ready = false immediately.
  IF v_assessment.superseded_at IS NOT NULL THEN
    RETURN jsonb_build_object(
      'assessment_id',               p_aml_assessment_id,
      'assessment_active',           false,
      'overall_ready_for_ro_approval', false,
      'note',                        'Assessment is superseded. All gates fail.'
    );
  END IF;

  -- R12: TRUST compliance hold — questionnaire applicability unconfirmed.
  v_trust_hold := (v_assessment.client_type_snapshot = 'TRUST');
  IF v_trust_hold THEN
    RETURN jsonb_build_object(
      'assessment_id',                 p_aml_assessment_id,
      'assessment_active',             true,
      'overall_ready_for_ro_approval', false,
      'hold_code',                     'TRUST_QUESTIONNAIRE_APPLICABILITY_UNCONFIRMED',
      'note',                          'TRUST assessment: questionnaire Section C/D applicability awaiting TAML Compliance confirmation. No approval or determination permitted until resolved.'
    );
  END IF;

  -- ── 4. Screening readiness ────────────────────────────────────────────────
  SELECT id, overall_result INTO v_screening
    FROM public.aml_screening_records
   WHERE firm_id = v_profile.firm_id
     AND aml_assessment_id = p_aml_assessment_id
     AND superseded_at IS NULL
     AND finalized_at IS NOT NULL;

  v_has_finalized    := FOUND;
  v_screening_result := v_screening.overall_result;
  v_match_count      := 0;
  v_unresolved       := 0;
  v_confirmed        := 0;

  IF v_has_finalized THEN
    SELECT COUNT(*) INTO v_match_count
      FROM public.aml_screening_potential_matches m
     WHERE m.firm_id = v_profile.firm_id
       AND m.aml_screening_record_id = v_screening.id;

    SELECT COUNT(*) INTO v_unresolved
      FROM public.aml_screening_potential_matches m
     WHERE m.firm_id = v_profile.firm_id
       AND m.aml_screening_record_id = v_screening.id
       AND m.match_status = 'PENDING_HUMAN_REVIEW';

    SELECT COUNT(*) INTO v_confirmed
      FROM public.aml_screening_potential_matches m
     WHERE m.firm_id = v_profile.firm_id
       AND m.aml_screening_record_id = v_screening.id
       AND m.match_status = 'CONFIRMED_MATCH';
  END IF;

  -- R9: POTENTIAL_MATCH with zero match rows → screening gate fails.
  -- R2: Matches are recorded before finalization; a finalized POTENTIAL_MATCH with
  --     zero rows indicates data integrity issue.

  -- ── 5. Risk determination readiness ──────────────────────────────────────
  SELECT id, human_category, questionnaire_response_snapshot
    INTO v_det_id, v_det_category, v_det_snapshot
    FROM public.aml_risk_determinations
   WHERE firm_id = v_profile.firm_id
     AND aml_assessment_id = p_aml_assessment_id
     AND superseded_at IS NULL;

  -- ── 5b. R18: Detect existing APPROVED for current anchor combination ─────
  v_has_approval := false;
  IF v_det_id IS NOT NULL THEN
    DECLARE
      v_screening_id_for_approval UUID;
    BEGIN
      SELECT sr.id INTO v_screening_id_for_approval
        FROM public.aml_screening_records sr
       WHERE sr.firm_id = v_profile.firm_id
         AND sr.aml_assessment_id = p_aml_assessment_id
         AND sr.superseded_at IS NULL
         AND sr.finalized_at IS NOT NULL;

      IF FOUND THEN
        v_has_approval := EXISTS (
          SELECT 1 FROM public.aml_ro_final_decisions rod
           WHERE rod.firm_id = v_profile.firm_id
             AND rod.aml_assessment_id = p_aml_assessment_id
             AND rod.aml_screening_record_id = v_screening_id_for_approval
             AND rod.aml_risk_determination_id = v_det_id
             AND rod.decision = 'APPROVED'
        );
      END IF;
    END;
  END IF;

  -- ── 6. R9: Questionnaire state currency ──────────────────────────────────
  v_required_q_count := 0;
  v_answered_q_count := 0;
  v_questionnaire_ok := false;

  IF v_det_id IS NOT NULL THEN
    SELECT COUNT(*) INTO v_required_q_count
      FROM public.aml_question_config qc
     WHERE qc.firm_id = v_profile.firm_id
       AND qc.questionnaire_version_id = v_assessment.questionnaire_version_id
       AND qc.is_required = true
       AND qc.is_active = true
       AND (
         qc.client_applicability = 'ALL'
         OR (qc.client_applicability = 'CORPORATE_ONLY'
             AND v_assessment.client_type_snapshot = 'CORPORATE_PARTNERSHIP')
         OR (qc.client_applicability = 'INDIVIDUAL_ONLY'
             AND v_assessment.client_type_snapshot = 'INDIVIDUAL')
       );

    SELECT COUNT(*) INTO v_answered_q_count
      FROM public.aml_responses r
      JOIN public.aml_question_config qc ON qc.id = r.question_config_id
     WHERE r.firm_id = v_profile.firm_id
       AND r.aml_assessment_id = p_aml_assessment_id
       AND r.superseded_at IS NULL
       AND qc.firm_id = v_profile.firm_id
       AND qc.questionnaire_version_id = v_assessment.questionnaire_version_id
       AND qc.is_required = true
       AND qc.is_active = true
       AND (
         qc.client_applicability = 'ALL'
         OR (qc.client_applicability = 'CORPORATE_ONLY'
             AND v_assessment.client_type_snapshot = 'CORPORATE_PARTNERSHIP')
         OR (qc.client_applicability = 'INDIVIDUAL_ONLY'
             AND v_assessment.client_type_snapshot = 'INDIVIDUAL')
       );

    v_questionnaire_ok := (v_required_q_count > 0 AND v_answered_q_count >= v_required_q_count);

    -- R16: Snapshot equality — recompute current response set, compare with stored snapshot.
    v_snapshot_match := false;
    IF v_questionnaire_ok AND v_det_snapshot IS NOT NULL THEN
      SELECT COALESCE(
               jsonb_agg(
                 jsonb_build_object('r', r.id, 'q', r.question_config_id)
                 ORDER BY r.id
               ),
               '[]'::jsonb
             )
        INTO v_current_snapshot
        FROM public.aml_responses r
        JOIN public.aml_question_config qc ON qc.id = r.question_config_id
       WHERE r.firm_id = v_profile.firm_id
         AND r.aml_assessment_id = p_aml_assessment_id
         AND r.superseded_at IS NULL
         AND qc.firm_id = v_profile.firm_id
         AND qc.questionnaire_version_id = v_assessment.questionnaire_version_id
         AND qc.is_required = true
         AND qc.is_active = true
         AND (
           qc.client_applicability = 'ALL'
           OR (qc.client_applicability = 'CORPORATE_ONLY'
               AND v_assessment.client_type_snapshot = 'CORPORATE_PARTNERSHIP')
           OR (qc.client_applicability = 'INDIVIDUAL_ONLY'
               AND v_assessment.client_type_snapshot = 'INDIVIDUAL')
         );
      v_snapshot_match := (v_det_snapshot IS NOT DISTINCT FROM v_current_snapshot);
    END IF;
  END IF;

  -- ── 7. CDD readiness ─────────────────────────────────────────────────────
  v_cdd_total     := 0;
  v_required_pend := 0;
  v_cond_unevaled := 0;
  v_cond_pend     := 0;
  v_cond_total    := 0;
  v_opt_total     := 0;

  IF v_det_id IS NOT NULL THEN
    SELECT COUNT(*) INTO v_cdd_total
      FROM public.aml_cdd_requirement_instances ci
     WHERE ci.firm_id = v_profile.firm_id
       AND ci.aml_risk_determination_id = v_det_id;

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

  -- ── 7b. R13: Config-derived expected CDD count ───────────────────────────
  v_applicable_cdd := 0;
  v_actual_cdd     := 0;
  IF v_det_id IS NOT NULL THEN
    SELECT rc2.id INTO v_risk_cat_id
      FROM public.aml_risk_category_config rc2
     WHERE rc2.firm_id = v_profile.firm_id
       AND rc2.questionnaire_version_id = v_assessment.questionnaire_version_id
       AND rc2.risk_level = v_det_category
       AND rc2.is_active = true;

    IF v_risk_cat_id IS NOT NULL THEN
      SELECT COUNT(*) INTO v_applicable_cdd
        FROM public.aml_cdd_requirement_config rc3
       WHERE rc3.firm_id = v_profile.firm_id
         AND rc3.questionnaire_version_id = v_assessment.questionnaire_version_id
         AND rc3.risk_category_config_id = v_risk_cat_id
         AND rc3.is_active = true
         AND (
           rc3.client_applicability = 'ALL'
           OR (rc3.client_applicability = 'CORPORATE_PARTNERSHIP_TRUST'
               AND v_assessment.client_type_snapshot <> 'INDIVIDUAL')
         );
    END IF;

    SELECT COUNT(*) INTO v_actual_cdd
      FROM public.aml_cdd_requirement_instances ci
     WHERE ci.firm_id = v_profile.firm_id
       AND ci.aml_risk_determination_id = v_det_id;
  END IF;

  -- ── 8. Compute overall readiness ──────────────────────────────────────────
  -- R9: All gates must pass fail-closed.
  v_overall_ready := (
    -- Screening gate
    v_has_finalized
    -- R2/R9: POTENTIAL_MATCH must have at least one match
    AND NOT (v_screening_result = 'POTENTIAL_MATCH' AND v_match_count = 0)
    AND v_unresolved = 0
    AND v_confirmed  = 0
    -- Determination gate
    AND v_det_id IS NOT NULL
    -- R9: Questionnaire state current
    AND v_questionnaire_ok
    -- R16: Questionnaire response snapshot matches stored snapshot
    AND (v_det_snapshot IS NOT NULL AND v_snapshot_match)
    -- R13/R5/R9: CDD config equality, instance count non-zero, completion gates
    AND v_cdd_total > 0
    AND (v_applicable_cdd > 0 AND v_actual_cdd = v_applicable_cdd)
    AND v_required_pend = 0
    AND v_cond_unevaled = 0
    AND v_cond_pend     = 0
    -- R18: No existing APPROVED for this exact anchor combination
    AND NOT v_has_approval
    -- Attestations and HIGH senior-mgmt are checked at decision time, not here.
  );

  -- ── 9. Build JSONB result — no sensitive content ──────────────────────────
  v_result := jsonb_build_object(
    'assessment_id',     p_aml_assessment_id,
    'assessment_active', true,

    'screening', jsonb_build_object(
      'has_finalized_screening',     v_has_finalized,
      'unresolved_match_count',      v_unresolved,
      'confirmed_match_count',       v_confirmed,
      'total_match_count',           v_match_count,
      'potential_match_zero_rows',   (v_has_finalized AND v_screening_result = 'POTENTIAL_MATCH' AND v_match_count = 0),
      'screening_gate_passed',       (v_has_finalized
                                      AND NOT (v_screening_result = 'POTENTIAL_MATCH' AND v_match_count = 0)
                                      AND v_unresolved = 0 AND v_confirmed = 0)
    ),

    'risk_determination', jsonb_build_object(
      'has_current_determination', (v_det_id IS NOT NULL),
      'determination_gate_passed', (v_det_id IS NOT NULL)
      -- human_category NOT included (sensitive)
    ),

    'questionnaire', jsonb_build_object(
      'required_question_count',    v_required_q_count,
      'answered_question_count',    v_answered_q_count,
      'questionnaire_gate_passed',  v_questionnaire_ok,
      'snapshot_match',             (v_det_snapshot IS NOT NULL AND v_snapshot_match)
    ),

    'cdd', jsonb_build_object(
      'total_instance_count',              v_cdd_total,
      'expected_config_count',             v_applicable_cdd,
      'count_equality_gate_passed',        (v_applicable_cdd > 0 AND v_actual_cdd = v_applicable_cdd AND v_det_id IS NOT NULL),
      'required_pending_count',            v_required_pend,
      'conditional_total_count',           v_cond_total,
      'conditional_unevaluated_count',     v_cond_unevaled,
      'conditional_applies_pending_count', v_cond_pend,
      'optional_total_count',              v_opt_total,
      'cdd_instance_count_gate_passed',    (v_cdd_total > 0 AND v_det_id IS NOT NULL),
      'required_gate_passed',              (v_required_pend = 0 AND v_det_id IS NOT NULL),
      'conditional_gate_passed',           (v_cond_unevaled = 0 AND v_cond_pend = 0 AND v_det_id IS NOT NULL)
    ),

    'has_current_approval',          v_has_approval,
    'overall_ready_for_ro_approval', v_overall_ready,
    'note', 'Attestations and HIGH senior-management attestation checked at RO decision time, not here.'
  );

  RETURN v_result;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_get_aml_phase3d3_readiness(UUID)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.fn_get_aml_phase3d3_readiness(UUID)
  TO authenticated;


-- ============================================================
-- END OF MIGRATION 021 — DRAFT / UNACCEPTED
-- ============================================================
--
-- SUMMARY
-- ───────
-- ENUM addition (pre-transaction, non-transactional):
--   user_role += 'RESPONSIBLE_OFFICER'
--
-- Tables created (9):
--   aml_screening_records           — Refinitiv records, append/supersede, record_key stable
--                                     R10: + supersession_reason column
--   aml_screening_potential_matches — match tracking, PENDING→CLEARED|CONFIRMED
--                                     R2: matches recorded on DRAFT records
--   aml_screening_match_events      — append-only resolution event log
--                                     R3: + resolution_rationale column (SENSITIVE)
--   aml_screening_evidence_links    — evidence for screening records, soft-delete
--   aml_risk_determinations         — human category, DB-computed presumptive_high, append/supersede
--                                     R10: supersession_reason enforced in RPC
--   aml_cdd_requirement_instances   — per-assessment CDD rows from config, instantiated atomically
--                                     R5: count-verified at instantiation and RO gate
--   aml_cdd_requirement_events      — append-only CDD action log
--                                     R6: + cdd_requirement_option_id FK, option_code_snapshot,
--                                         action_notes, OPTION_SELECTED/OPTION_DESELECTED event_types
--                                     R26: + seq_no BIGSERIAL NOT NULL (deterministic tie-breaker)
--   aml_cdd_evidence_links          — evidence for CDD instances, soft-delete
--   aml_ro_final_decisions          — immutable RO decisions, 3 attestation columns
--                                     R1: aml_risk_determination_id NOT NULL (both decisions)
--                                     R7: + aml_screening_record_id NOT NULL FK
--                                         + unique partial index for duplicate APPROVED prevention
--
-- Validation trigger functions (9, trigger-only):
--   fn_trg_validate_aml_screening_record      — chain integrity, supersession
--   fn_trg_validate_aml_screening_match       — parent screening exists
--   fn_trg_validate_aml_screening_match_event — R3: resolution_rationale required for CLEARED/CONFIRMED
--   fn_trg_validate_aml_screening_evidence_link — source/case consistency
--   fn_trg_validate_aml_risk_determination    — chain integrity, supersession
--   fn_trg_validate_aml_cdd_req_instance      — determination + config consistency
--   fn_trg_validate_aml_cdd_req_event         — R6: option FK validation
--   fn_trg_validate_aml_cdd_evidence_link     — source/case consistency
--   fn_trg_validate_aml_ro_final_decision     — R7: screening FK consistency, immutability
--
-- Write RPCs (12, SECURITY DEFINER, REVOKE from PUBLIC/anon/service_role):
--   fn_save_aml_screening_record(UUID,UUID,UUID,DATE,TEXT,TEXT,BOOL×6,TEXT)
--     R10: + p_supersession_reason (required when superseding)
--   fn_finalize_aml_screening_record(UUID)
--     R2: + NO_HIT/POTENTIAL_MATCH match count validation
--     R21/R22: assessment FOR SHARE before advisory lock; active-assessment guard added
--   fn_record_aml_screening_match(UUID,TEXT)
--     R2: now records on DRAFT records; rejects finalized
--     R7: rejects if approved RO decision exists for screening
--     R21/R22: assessment FOR SHARE before advisory lock; active-assessment guard added
--   fn_resolve_aml_screening_match(UUID,TEXT,TEXT)
--     R3: + p_rationale (required); stored in event, never in audit
--     R7: rejects if approved RO decision exists for screening
--     R8: resolution type removed from audit payload
--     R21: assessment FOR SHARE before advisory lock; redundant EXISTS removed
--   fn_link_aml_screening_evidence(UUID,TEXT,UUID,UUID,UUID,TEXT)
--     R21: assessment FOR SHARE before advisory lock; redundant EXISTS removed
--   fn_remove_aml_screening_evidence_link(UUID)
--     R21: assessment FOR SHARE before advisory lock; redundant EXISTS removed
--   fn_finalize_aml_risk_determination(UUID,TEXT,TEXT,TEXT,TEXT)
--     R4: + questionnaire completeness gate (canonical Phase 3D-1 schema)
--     R4: fails closed if version_code empty
--     R5: + CDD count verification (applicable > 0, inserted == applicable)
--     R8: presumptive_high removed from audit payload
--     R10: + supersession_reason required when superseding
--   fn_record_aml_cdd_requirement_action(UUID,TEXT,TEXT,TEXT)
--     R10: no longer overwrites instance.notes; notes → event.action_notes
--     R21: assessment FOR SHARE before advisory lock; redundant EXISTS removed
--   fn_record_aml_cdd_option_selection(UUID,TEXT,UUID)   [NEW]
--     R6: OPTION_SELECTED/OPTION_DESELECTED; validates option belongs to instance's config
--     R21: assessment FOR SHARE before advisory lock; redundant EXISTS removed
--     R26: event_at monotonic via clock_timestamp() under advisory lock; seq_no tie-breaker
--   fn_link_aml_cdd_evidence(UUID,TEXT,UUID,UUID,UUID,TEXT)
--     R21: assessment FOR SHARE before advisory lock; redundant EXISTS removed
--   fn_remove_aml_cdd_evidence_link(UUID)
--     R21: assessment FOR SHARE before advisory lock; redundant EXISTS removed
--   fn_record_aml_ro_final_decision(UUID,TEXT,BOOL,BOOL,BOOL,TEXT)
--     R1: determination required for both decision types; NULL path removed
--     R2: POTENTIAL_MATCH zero-match check (Gate 2)
--     R4: questionnaire state currency gate (Gate 6)
--     R5: CDD instance count gate (Gate 7)
--     R7: + aml_screening_record_id in INSERT; advisory lock vs match race;
--         duplicate APPROVED unique index enforced at DB level
--     R8: decision value removed from audit payload
--     R11: RESPONSIBLE_OFFICER only; ADMIN/CO explicitly rejected
--
-- Read-only RPC (1, SECURITY DEFINER STABLE):
--   fn_get_aml_phase3d3_readiness(UUID) → JSONB
--     R9: superseded assessment → immediate false; POTENTIAL_MATCH zero-match check;
--         questionnaire state currency; CDD count non-zero gate
--
-- Security model (unchanged from prior phases):
--   All 9 tables: AAL2 RESTRICTIVE + firm-membership PERMISSIVE SELECT
--   All 9 tables: REVOKE INSERT/UPDATE/DELETE/TRUNCATE from authenticated + service_role
--   All write RPCs: REVOKE from PUBLIC, anon, service_role; GRANT to authenticated
--   All trigger functions: REVOKE from PUBLIC, anon, authenticated, service_role
--   All write RPCs: auth + AAL2 + role check inside function body
--   Provider locked: REFINITIV only (DB CHECK constraint)
--   Audit: direct INSERT INTO public.audit_events (NOT via fn_log_security_event)
--   Audit privacy: all sensitive content excluded from all audit_events payloads
--
-- Compliance holds (unchanged):
--   Q13 — awaiting TAML Compliance direction
--   TRUST Section C/D — awaiting TAML Compliance direction
--   FATF/TAML March 2023 version confirmation — pending
--   19+9 CDD requirement labels — regulatory review pending
--   Production security gate — external penetration test required
--
-- Not applied to Supabase.
-- No application UI changed.
-- No real data used.
-- Migration 021 remains DRAFT / UNACCEPTED. Repository checkpoint status is tracked outside this SQL file.
-- DO NOT APPLY without manual review.
-- ============================================================

COMMIT;
