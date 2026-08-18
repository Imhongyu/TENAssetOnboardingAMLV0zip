/**
 * lib/pi/cpi-types.ts
 *
 * TypeScript type definitions for Phase 3C-2 — CPI Assessment Readiness.
 *
 * REGULATORY BOUNDARY
 * ───────────────────
 * These types represent CPI assessment readiness information collection only.
 * They do NOT represent:
 *   • CPI determination (Pass / Fail)
 *   • PI approval or qualification
 *   • Suitability determination
 *   • Compliance approval or regulatory sign-off
 *
 * Human CPI determination is a separate future phase.
 *
 * PROHIBITED TERMINOLOGY
 * ──────────────────────
 * The following terms must NEVER appear in CPI result fields or labels:
 *   CPI_PASS, CPI_FAIL, PI_APPROVED, QUALIFIED, COMPLIANT
 */

// ─── Scope configuration ─────────────────────────────────────────────────────

export interface CpiScopeConfig {
  id: string;
  firm_id: string;
  scope_code: string;   // stable machine-readable; never used as fuzzy-match key
  label: string;
  product_scope_description: string | null;
  market_scope_description: string | null;
  sort_order: number;
  is_active: boolean;
  created_at: string;
}

// ─── Questionnaire versioning ─────────────────────────────────────────────────

export interface CpiQuestionnaireVersion {
  id: string;
  firm_id: string;
  version_code: string;
  label: string;
  effective_from: string; // YYYY-MM-DD
  effective_to: string | null;
  is_active: boolean;
  created_at: string;
}

// ─── CPI assessment (parent) ──────────────────────────────────────────────────

export interface CpiAssessment {
  id: string;
  firm_id: string;
  case_id: string;
  pi_case_classification_id: string;
  classification_code_snapshot: string;
  cpi_scope_config_id: string;
  scope_code_snapshot: string;
  scope_label_snapshot: string;
  product_scope_description_snapshot: string | null;
  market_scope_description_snapshot: string | null;
  questionnaire_version_id: string;
  assessment_key: string;   // stable across superseded versions of same (case × scope)
  effective_date: string;   // YYYY-MM-DD
  review_date: string | null;
  created_by: string;
  created_at: string;
  superseded_at: string | null;
  superseded_by: string | null;
  // NO readiness_status — derived live
  // NO human_determination — deferred to future CPI Determination phase
}

// ─── Questionnaire item configuration ────────────────────────────────────────

export type CpiResponseType = 'YES_NO' | 'TEXT' | 'EVIDENCE_REFERENCE';
export type CpiArea = 'A' | 'B' | 'C' | 'D';  // Area E excluded from Phase 3C-2

export interface CpiReadinessItemConfig {
  id: string;
  firm_id: string;
  questionnaire_version_id: string;
  item_code: string;
  area: CpiArea;
  label: string;
  description: string | null;
  response_type: CpiResponseType;
  is_required: boolean;
  allow_not_applicable: boolean;
  parent_item_id: string | null;
  show_when_value: string | null;  // parent response_value that activates this child
  sort_order: number;
  is_active: boolean;
}

// ─── Readiness responses ──────────────────────────────────────────────────────

export type CpiResponseStatus = 'ANSWERED' | 'NOT_APPLICABLE';

export interface CpiReadinessResponse {
  id: string;
  firm_id: string;
  cpi_assessment_id: string;
  config_item_id: string;
  item_code_snapshot: string;
  area_snapshot: string;
  response_status: CpiResponseStatus;
  response_value: string | null;  // NULL for NOT_APPLICABLE and EVIDENCE_REFERENCE
  responded_by: string;
  responded_at: string;
  superseded_at: string | null;
}

// ─── Decision makers ──────────────────────────────────────────────────────────

export interface CpiDecisionMaker {
  id: string;
  firm_id: string;
  cpi_assessment_id: string;
  decision_maker_key: string;   // stable UUID across REVISE operations
  person_reference: string;
  role_title: string;
  responsibility_description: string | null;
  investment_experience_summary: string | null;
  financial_sector_experience_summary: string | null;
  experience_duration_years: number | null;
  academic_qualifications_summary: string | null;
  professional_qualifications_summary: string | null;
  products_markets_in_scope: string | null;
  added_by: string;
  added_at: string;
  superseded_at: string | null;
  /** Derived: whether this record satisfies information-completeness rule */
  information_complete: boolean;
}

// ─── Evidence links ───────────────────────────────────────────────────────────

export type CpiEvidenceSourceType = 'DOCUMENT' | 'KYC_FACT' | 'PI_EVIDENCE';

/**
 * Derived evidence link state — evaluated at API time, never stored.
 * ACTIVE_CURRENT:          removed_at IS NULL AND source is current
 * ACTIVE_SOURCE_SUPERSEDED: removed_at IS NULL AND source fact is superseded
 * REMOVED:                 removed_at IS NOT NULL
 * SOURCE_UNAVAILABLE:      removed_at IS NULL AND source row not found (defensive)
 */
export type CpiEvidenceLinkState =
  | 'ACTIVE_CURRENT'
  | 'ACTIVE_SOURCE_SUPERSEDED'
  | 'REMOVED'
  | 'SOURCE_UNAVAILABLE';

export interface CpiEvidenceLink {
  id: string;
  firm_id: string;
  cpi_assessment_id: string;
  config_item_id: string;
  source_type: CpiEvidenceSourceType;
  source_document_id: string | null;
  source_kyc_evidence_fact_id: string | null;
  source_pi_financial_evidence_id: string | null;
  link_note: string | null;
  linked_by: string;
  linked_at: string;
  removed_at: string | null;
  removed_by: string | null;
  /** Derived at query time */
  link_state: CpiEvidenceLinkState;
}

// ─── Readiness evaluation ─────────────────────────────────────────────────────

/**
 * Machine-derived readiness status. NEVER stored as source of truth.
 * Evaluated on every read from active responses + decision makers + evidence links.
 *
 * Prohibited: CPI_PASS, CPI_FAIL, PI_APPROVED, QUALIFIED, COMPLIANT
 */
export type CpiReadinessStatus =
  | 'NOT_EVALUABLE'           // no active scope config, no config items, or cpi_status ≠ CPI_APPLICABLE
  | 'PENDING'                 // evaluable; no responses recorded yet
  | 'INFORMATION_INCOMPLETE'  // required items missing, or Area B incomplete
  | 'INFORMATION_COMPLETE';   // all required items satisfied; Area B complete

/**
 * Per-item readiness state, used to build the UI summary.
 */
export interface CpiItemReadiness {
  config_item_id: string;
  item_code: string;
  area: CpiArea;
  label: string;
  response_type: CpiResponseType;
  is_required: boolean;
  is_applicable: boolean;  // false when parent condition not met
  has_response: boolean;
  response_status: CpiResponseStatus | null;
  has_active_current_evidence: boolean;  // for EVIDENCE_REFERENCE items
  is_complete: boolean;
}

/**
 * Area B (decision makers) readiness summary.
 */
export interface CpiAreaBReadiness {
  total_active: number;
  information_complete_count: number;
  is_area_b_complete: boolean;
}

/**
 * Full readiness evaluation result for one CPI assessment.
 */
export interface CpiReadinessResult {
  status: CpiReadinessStatus;
  item_readiness: CpiItemReadiness[];
  area_b_readiness: CpiAreaBReadiness;
  incomplete_required_items: string[];  // item_codes that are required, applicable, and incomplete
  not_evaluable_reason: string | null;  // human-readable reason when NOT_EVALUABLE
}

// ─── Evaluator inputs ─────────────────────────────────────────────────────────

/**
 * All inputs to the pure CPI readiness evaluator.
 * No DB access inside the evaluator — all data supplied by the caller.
 */
export interface CpiEvaluatorInput {
  /** The CPI assessment being evaluated */
  assessment: CpiAssessment;
  /** Config items filtered to this assessment's questionnaire_version_id */
  configItems: CpiReadinessItemConfig[];
  /** Active responses (superseded_at IS NULL) for this assessment */
  activeResponses: CpiReadinessResponse[];
  /** Active decision makers (superseded_at IS NULL) for this assessment */
  activeDecisionMakers: CpiDecisionMaker[];
  /** Evidence links for this assessment (all, including removed) */
  evidenceLinks: CpiEvidenceLink[];
  /** cpi_status from pi_classification_config for the active classification */
  classificationCpiStatus: 'CPI_APPLICABLE' | 'CPI_NOT_APPLICABLE' | 'CPI_MANUAL_MAPPING_REQUIRED';
}

// ─── API response types ───────────────────────────────────────────────────────

export interface CpiAssessmentDetail {
  assessment: CpiAssessment;
  questionnaire_version: CpiQuestionnaireVersion;
  config_items: CpiReadinessItemConfig[];
  active_responses: CpiReadinessResponse[];
  active_decision_makers: CpiDecisionMaker[];
  evidence_links: CpiEvidenceLink[];   // all links including removed (UI shows state)
  readiness: CpiReadinessResult;
}

export interface CpiAssessmentListResponse {
  case_id: string;
  assessed_at: string;
  classification_cpi_status: 'CPI_APPLICABLE' | 'CPI_NOT_APPLICABLE' | 'CPI_MANUAL_MAPPING_REQUIRED' | null;
  active_pi_classification_id: string | null;
  active_pi_classification_code: string | null;
  available_scopes: CpiScopeConfig[];
  assessments: CpiAssessmentDetail[];
  /** Caller's primary role — preserved as display metadata only. Do not use for write gating. */
  caller_role: string;
  /**
   * Effective-role write permission computed server-side.
   * True when the caller has ADMIN or COMPLIANCE_OFFICER as a primary or
   * additional (effective) role.  Use this — not caller_role — to gate
   * CPI write controls in the UI.  Server auth is always authoritative.
   */
  can_write: boolean;
  disclaimer: string;
}

export const CPI_READINESS_DISCLAIMER =
  'CPI Assessment Readiness information collection only. This workbench does not ' +
  'produce a CPI determination, PI approval, suitability determination, compliance ' +
  'approval, or regulatory sign-off. Human assessment by a qualified Compliance Officer ' +
  'is required.';

// ─── POST request bodies ──────────────────────────────────────────────────────

export interface CreateCpiAssessmentBody {
  pi_case_classification_id: string;
  cpi_scope_config_id: string;
  effective_date: string; // YYYY-MM-DD
  review_date?: string | null;
}

export interface RecordCpiResponseBody {
  cpi_assessment_id: string;
  config_item_id: string;
  response_status: 'ANSWERED' | 'NOT_APPLICABLE';
  response_value?: string | null;
}

export interface ManageCpiDecisionMakerBody {
  operation: 'ADD_NEW' | 'REVISE' | 'REMOVE';
  cpi_assessment_id: string;
  decision_maker_key?: string;
  person_reference?: string;
  role_title?: string;
  responsibility_description?: string;
  investment_experience_summary?: string;
  financial_sector_experience_summary?: string;
  experience_duration_years?: number;
  academic_qualifications_summary?: string;
  professional_qualifications_summary?: string;
  products_markets_in_scope?: string;
}

export interface LinkCpiEvidenceBody {
  cpi_assessment_id: string;
  config_item_id: string;
  source_type: 'DOCUMENT' | 'KYC_FACT' | 'PI_EVIDENCE';
  source_id: string;
  link_note?: string;
}
