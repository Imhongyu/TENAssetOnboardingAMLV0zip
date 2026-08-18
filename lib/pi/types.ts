/**
 * lib/pi/types.ts
 *
 * TypeScript type definitions for Phase 3C-1 — PI Financial Evidence &
 * Monetary Threshold Engine.
 *
 * REGULATORY BOUNDARY
 * ───────────────────
 * These types represent financial evidence and monetary threshold calculations
 * only. They do NOT represent PI approval, PI qualification, CPI assessment,
 * suitability determination, compliance approval, or regulatory sign-off.
 * Human determination remains separate.
 *
 * TERMINOLOGY
 * ───────────
 * The following terms must never appear in PI result fields or labels:
 *   PI_APPROVED, PI_PASS, QUALIFIED, COMPLIANT
 */

// ─── Classification ──────────────────────────────────────────────────────────

export type PiClassificationCode =
  | 'INDIVIDUAL_SOLE'
  | 'INDIVIDUAL_JOINT_NON_ASSOCIATE'
  | 'INDIVIDUAL_WHOLLY_OWNED_CORP'
  | 'CORPORATE_STANDARD'
  | 'CORPORATE_WHOLLY_OWNING'
  | 'PARTNERSHIP'
  | 'TRUST_CORPORATION'
  | 'INVESTMENT_HOLDING_CORP'
  | 'INSTITUTIONAL_PI';

export type PiTier = 'INDIVIDUAL' | 'CORPORATE' | 'INSTITUTIONAL';

export interface PiCaseClassification {
  id: string;
  classification_code: PiClassificationCode;
  label: string;
  pi_tier: PiTier;
  selected_by: string;
  selected_at: string;
  note: string | null;
}

// ─── Metric types ─────────────────────────────────────────────────────────────

export type PiMetricType =
  | 'PORTFOLIO_VALUE'
  | 'TOTAL_ASSETS'
  | 'CASH_BALANCE'
  | 'SECURITIES_VALUE'
  | 'NET_ASSETS'
  | 'ENTRUSTED_ASSETS'
  | 'OTHER';

/** Metric types qualifying for Route A (portfolio) evaluation */
export const ROUTE_A_METRIC_TYPES: PiMetricType[] = [
  'PORTFOLIO_VALUE',
  'CASH_BALANCE',
  'SECURITIES_VALUE',
];

/** Metric types qualifying for Route B (total assets) evaluation */
export const ROUTE_B_METRIC_TYPES: PiMetricType[] = ['TOTAL_ASSETS'];

// ─── Route status vocabulary ──────────────────────────────────────────────────

/**
 * Phase 3C-1 allowed result status codes.
 * None of the prohibited terms (PI_APPROVED, PASS, QUALIFIED, COMPLIANT)
 * appear in this union.
 */
export type PiRouteStatus =
  | 'CLASSIFICATION_REQUIRED'
  | 'THRESHOLD_SUPPORTED'
  | 'THRESHOLD_NOT_SUPPORTED'
  | 'INSUFFICIENT_EVIDENCE'
  | 'ELIGIBILITY_REVIEW_REQUIRED'
  | 'STALE_UNDER_FIRM_POLICY'
  | 'FOREIGN_CURRENCY_REVIEW_REQUIRED'
  | 'MULTI_STATEMENT_MONTH_INCONSISTENCY'
  | 'MANUAL_ROUTE_REQUIRED'
  | 'INSTITUTIONAL_REVIEW_REQUIRED';

// ─── Financial evidence ───────────────────────────────────────────────────────

/** Evidence state derived at query time — not stored in DB */
export type PiEvidenceState = 'CURRENT' | 'SUPERSEDED';

export interface PiFinancialEvidence {
  id: string;
  firm_id: string;
  case_id: string;
  metric_type: PiMetricType;
  original_amount: number;
  original_currency: string; // THREE_LETTER_CURRENCY_CODE_FORMAT — not full ISO 4217
  as_of_date: string;        // YYYY-MM-DD
  source_document_id: string;
  source_extraction_id: string;
  source_amount_field_id: string;
  source_currency_field_id: string;
  source_date_field_id: string;
  created_at: string;
  // Derived at query time:
  evidence_state: PiEvidenceState;
}

// ─── Eligibility assessment ───────────────────────────────────────────────────

export interface PiEligibilityAssessment {
  id: string;
  firm_id: string;
  pi_financial_evidence_id: string;
  is_qualifying: boolean;
  eligibility_basis: string;
  assessed_by: string;
  assessed_at: string;
}

// ─── FX conversion ────────────────────────────────────────────────────────────

export interface PiFxConversion {
  id: string;
  firm_id: string;
  pi_financial_evidence_id: string;
  hkd_equivalent: number;
  fx_rate: number;
  fx_rate_source: string;
  fx_rate_date: string; // YYYY-MM-DD
  converted_by: string;
  converted_at: string;
}

// ─── Evaluator input ──────────────────────────────────────────────────────────

/** Threshold for a specific client_tier + test_route combination */
export interface PiThreshold {
  client_tier: 'INDIVIDUAL' | 'CORPORATE';
  test_route: 'PORTFOLIO' | 'TOTAL_ASSETS';
  threshold_hkd: number;
}

/** Firm evidence policy configuration */
export interface PiEvidencePolicy {
  max_evidence_age_months: number;
  max_evidence_age_mode: 'ROLLING_CALENDAR_MONTHS'; // Phase 3C-1 only mode
  multi_statement_same_calendar_month: boolean;
}

/**
 * All inputs to the pure deterministic monetary threshold evaluator.
 * No DB access inside the evaluator — all data supplied by the caller.
 */
export interface PiEvaluatorInput {
  classification: PiCaseClassification | null;
  /** ALL financial evidence for the case (CURRENT + SUPERSEDED) */
  allEvidence: PiFinancialEvidence[];
  /** Active eligibility assessments keyed by pi_financial_evidence_id */
  eligibilityAssessments: Record<string, PiEligibilityAssessment>;
  /** Active FX conversions keyed by pi_financial_evidence_id */
  fxConversions: Record<string, PiFxConversion>;
  thresholds: PiThreshold[];
  policy: PiEvidencePolicy;
  /**
   * Explicit assessment date — never use Date.now() inside the evaluator.
   * Production route supplies server UTC date; tests supply a fixed date.
   */
  assessmentDate: string; // YYYY-MM-DD
}

// ─── Evaluator outputs ────────────────────────────────────────────────────────

/** Detail for a single piece of contributing evidence */
export interface PiEvidenceContribution {
  evidence_id: string;
  metric_type: PiMetricType;
  original_amount: number;
  original_currency: string;
  as_of_date: string;
  hkd_amount: number;
  /** How the HKD amount was determined */
  hkd_source: 'ORIGINAL_HKD' | 'FX_CONVERSION';
  is_qualifying: boolean;
  included_in_total: boolean;
  exclusion_reason?: PiRouteStatus;
}

export interface IndividualPiMonetaryResult {
  route: 'INDIVIDUAL_PORTFOLIO';
  status: PiRouteStatus;
  threshold_hkd: number;
  confirmed_qualifying_hkd: number;
  evidence_contributions: PiEvidenceContribution[];
  policy_warnings: PiRouteStatus[];
}

export interface CorporateRouteAResult {
  route: 'CORPORATE_ROUTE_A';
  status: PiRouteStatus;
  threshold_hkd: number;
  confirmed_qualifying_hkd: number;
  evidence_contributions: PiEvidenceContribution[];
  policy_warnings: PiRouteStatus[];
}

export interface CorporateRouteBResult {
  route: 'CORPORATE_ROUTE_B';
  status: PiRouteStatus;
  threshold_hkd: number;
  evidence_hkd: number | null; // null if no CURRENT evidence
  evidence_contributions: PiEvidenceContribution[];
  policy_warnings: PiRouteStatus[];
}

export interface CorporatePiMonetaryResult {
  route_a: CorporateRouteAResult;
  route_b: CorporateRouteBResult;
  /** THRESHOLD_SUPPORTED if either route is THRESHOLD_SUPPORTED */
  overall_status: PiRouteStatus;
}

export interface ManualRouteResult {
  status: 'MANUAL_ROUTE_REQUIRED';
  classification_code: PiClassificationCode;
}

export interface InstitutionalPiResult {
  status: 'INSTITUTIONAL_REVIEW_REQUIRED';
}

export interface ClassificationRequiredResult {
  status: 'CLASSIFICATION_REQUIRED';
}

export type PiAssessmentResult =
  | ClassificationRequiredResult
  | IndividualPiMonetaryResult
  | CorporatePiMonetaryResult
  | ManualRouteResult
  | InstitutionalPiResult;

// ─── Classification config option (UI-facing) ─────────────────────────────────

/** A selectable classification from pi_classification_config for this firm. */
export interface PiClassificationOption {
  classification_code: PiClassificationCode;
  label: string;
  pi_tier: PiTier;
}

// ─── API response ─────────────────────────────────────────────────────────────

export interface PiAssessmentResponse {
  case_id: string;
  assessed_at: string; // ISO 8601 UTC
  classification: PiCaseClassification | null;
  monetary_result: PiAssessmentResult;
  /** All financial evidence for this case (CURRENT + SUPERSEDED) */
  financial_evidence: PiFinancialEvidence[];
  /** Active eligibility assessments (superseded excluded) */
  active_eligibility_assessments: PiEligibilityAssessment[];
  /** Active FX conversions (superseded excluded) */
  active_fx_conversions: PiFxConversion[];
  policy: PiEvidencePolicy;
  thresholds: PiThreshold[];
  disclaimer: string;
  /** Selectable classifications for this firm (UNDETERMINED excluded). Used to populate UI selector. */
  available_classifications: PiClassificationOption[];
  /** Caller's primary role — preserved as display metadata only. Do not use for write gating. */
  caller_role: string;
  /**
   * Effective-role write permission computed server-side.
   * True when the caller has ADMIN or COMPLIANCE_OFFICER as a primary or
   * additional (effective) role.  Use this — not caller_role — to gate
   * PI/CPI write controls in the UI.  Server auth is always authoritative.
   */
  can_write: boolean;
}

export const PI_ASSESSMENT_DISCLAIMER =
  'Professional Investor monetary evidence assessment only. This calculation does not ' +
  'constitute final PI classification, Corporate Professional Investor assessment, ' +
  'suitability determination, compliance approval or regulatory sign-off.';
