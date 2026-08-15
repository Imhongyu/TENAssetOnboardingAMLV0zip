/**
 * lib/pi/monetary.ts
 *
 * Pure deterministic monetary threshold evaluator for Phase 3C-1.
 *
 * ARCHITECTURAL CONSTRAINT
 * ────────────────────────
 * • NO database access inside this module.
 * • All inputs (classification, evidence, policy, thresholds) are supplied by
 *   the caller (API route or test).
 * • assessmentDate must be supplied explicitly — never call Date.now() here.
 * • Results use the Phase 3C-1 status vocabulary only.
 *   Prohibited terms: PI_APPROVED, PASS, QUALIFIED, COMPLIANT.
 *
 * ROUTE DEFINITIONS
 * ─────────────────
 * Route A (Portfolio): PORTFOLIO_VALUE + CASH_BALANCE + SECURITIES_VALUE
 *   — requires active human eligibility assessment (is_qualifying = true)
 *   — aggregated facts must share the same YYYY-MM (firm policy)
 *   — evidence must be within 6-month rolling window (firm policy)
 *   — non-HKD facts require an active FX conversion
 *   — threshold: HKD 8,000,000 (individual or corporate)
 *
 * Route B (Total Assets): TOTAL_ASSETS
 *   — no separate eligibility assessment required in Phase 3C-1
 *   — non-HKD facts require an active FX conversion
 *   — threshold: HKD 40,000,000 (corporate only)
 */

import type {
  PiEvaluatorInput,
  PiAssessmentResult,
  PiFinancialEvidence,
  PiEligibilityAssessment,
  PiFxConversion,
  PiThreshold,
  PiEvidencePolicy,
  PiRouteStatus,
  PiEvidenceContribution,
  IndividualPiMonetaryResult,
  CorporateRouteAResult,
  CorporateRouteBResult,
  CorporatePiMonetaryResult,
  PiMetricType,
} from './types';
import {
  ROUTE_A_METRIC_TYPES,
  ROUTE_B_METRIC_TYPES,
} from './types';

// ─── Date utilities ───────────────────────────────────────────────────────────

/** Parse a YYYY-MM-DD string into a Date (UTC midnight). Throws on invalid input. */
function parseDate(yyyyMmDd: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(yyyyMmDd)) {
    throw new Error(`evaluator: invalid date format '${yyyyMmDd}' — expected YYYY-MM-DD`);
  }
  const d = new Date(`${yyyyMmDd}T00:00:00Z`);
  if (isNaN(d.getTime())) {
    throw new Error(`evaluator: unparseable date '${yyyyMmDd}'`);
  }
  return d;
}

/**
 * TAML 6-month ROLLING_CALENDAR_MONTHS policy.
 * Evidence as_of_date is within policy iff:
 *   as_of_date >= assessmentDate - 6 months (exact date arithmetic)
 *
 * Example: assessment 2026-08-15 → cutoff 2026-02-15.
 * Evidence dated 2026-02-15 → not stale.
 * Evidence dated 2026-02-14 → stale.
 */
function isWithinAgePolicy(
  asOfDate: string,
  assessmentDate: string,
  policy: PiEvidencePolicy,
): boolean {
  const asOf = parseDate(asOfDate);
  const assessment = parseDate(assessmentDate);

  // Subtract exactly N calendar months
  const cutoff = new Date(assessment);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - policy.max_evidence_age_months);

  // as_of_date >= cutoff
  return asOf.getTime() >= cutoff.getTime();
}

/** Extract YYYY-MM from a YYYY-MM-DD string */
function calendarMonth(yyyyMmDd: string): string {
  return yyyyMmDd.slice(0, 7); // 'YYYY-MM'
}

// ─── HKD resolution ───────────────────────────────────────────────────────────

type HkdResolution =
  | { ok: true; hkd: number; source: 'ORIGINAL_HKD' | 'FX_CONVERSION' }
  | { ok: false; reason: 'FOREIGN_CURRENCY_REVIEW_REQUIRED' };

/**
 * Resolve the effective HKD amount for a piece of evidence.
 * - If original_currency is HKD: effective HKD = original_amount
 * - Otherwise: an active FX conversion is required
 */
function resolveHkd(
  ev: PiFinancialEvidence,
  fxConversions: Record<string, PiFxConversion>,
): HkdResolution {
  if (ev.original_currency === 'HKD') {
    return { ok: true, hkd: ev.original_amount, source: 'ORIGINAL_HKD' };
  }
  const fx = fxConversions[ev.id];
  if (!fx) {
    return { ok: false, reason: 'FOREIGN_CURRENCY_REVIEW_REQUIRED' };
  }
  return { ok: true, hkd: fx.hkd_equivalent, source: 'FX_CONVERSION' };
}

// ─── Threshold lookup ─────────────────────────────────────────────────────────

function findThreshold(
  thresholds: PiThreshold[],
  clientTier: 'INDIVIDUAL' | 'CORPORATE',
  testRoute: 'PORTFOLIO' | 'TOTAL_ASSETS',
): number | null {
  const t = thresholds.find(
    (x) => x.client_tier === clientTier && x.test_route === testRoute,
  );
  return t?.threshold_hkd ?? null;
}

// ─── Current evidence filter ──────────────────────────────────────────────────

function currentEvidenceOfType(
  allEvidence: PiFinancialEvidence[],
  metricTypes: PiMetricType[],
): PiFinancialEvidence[] {
  return allEvidence.filter(
    (ev) => ev.evidence_state === 'CURRENT' && metricTypes.includes(ev.metric_type),
  );
}

// ─── Route A evaluation (shared between Individual and Corporate) ─────────────

function evaluateRouteA(
  label: 'INDIVIDUAL_PORTFOLIO' | 'CORPORATE_ROUTE_A',
  clientTier: 'INDIVIDUAL' | 'CORPORATE',
  allEvidence: PiFinancialEvidence[],
  eligibilityAssessments: Record<string, PiEligibilityAssessment>,
  fxConversions: Record<string, PiFxConversion>,
  thresholds: PiThreshold[],
  policy: PiEvidencePolicy,
  assessmentDate: string,
): IndividualPiMonetaryResult | CorporateRouteAResult {
  const thresholdHkd = findThreshold(thresholds, clientTier, 'PORTFOLIO') ?? 8_000_000;
  const currentFacts = currentEvidenceOfType(allEvidence, ROUTE_A_METRIC_TYPES);

  const contributions: PiEvidenceContribution[] = [];
  const policyWarnings = new Set<PiRouteStatus>();
  let confirmedQualifyingHkd = 0;
  let anyUnassessed = false;
  let overallStatus: PiRouteStatus | null = null;

  if (currentFacts.length === 0) {
    overallStatus = 'INSUFFICIENT_EVIDENCE';
  }

  for (const ev of currentFacts) {
    const contribution: PiEvidenceContribution = {
      evidence_id: ev.id,
      metric_type: ev.metric_type,
      original_amount: ev.original_amount,
      original_currency: ev.original_currency,
      as_of_date: ev.as_of_date,
      hkd_amount: 0,
      hkd_source: 'ORIGINAL_HKD',
      is_qualifying: false,
      included_in_total: false,
    };

    // 1. Age policy check
    if (!isWithinAgePolicy(ev.as_of_date, assessmentDate, policy)) {
      policyWarnings.add('STALE_UNDER_FIRM_POLICY');
      contribution.exclusion_reason = 'STALE_UNDER_FIRM_POLICY';
      contributions.push(contribution);
      continue;
    }

    // 2. FX resolution
    const hkdResult = resolveHkd(ev, fxConversions);
    if (!hkdResult.ok) {
      policyWarnings.add('FOREIGN_CURRENCY_REVIEW_REQUIRED');
      contribution.exclusion_reason = 'FOREIGN_CURRENCY_REVIEW_REQUIRED';
      contributions.push(contribution);
      continue;
    }
    contribution.hkd_amount = hkdResult.hkd;
    contribution.hkd_source = hkdResult.source;

    // 3. Eligibility assessment (Route A requires human is_qualifying=true)
    const assessment = eligibilityAssessments[ev.id];
    if (!assessment) {
      // Unassessed — must not contribute silently
      anyUnassessed = true;
      contribution.exclusion_reason = 'ELIGIBILITY_REVIEW_REQUIRED';
      contributions.push(contribution);
      continue;
    }
    contribution.is_qualifying = assessment.is_qualifying;

    if (!assessment.is_qualifying) {
      // Explicitly excluded by human assessment
      contribution.included_in_total = false;
      contributions.push(contribution);
      continue;
    }

    // 4. This fact contributes
    contribution.included_in_total = true;
    confirmedQualifyingHkd += hkdResult.hkd;
    contributions.push(contribution);
  }

  // 5. Same-calendar-month consistency check for multiple contributing facts
  if (policy.multi_statement_same_calendar_month) {
    const includedFacts = contributions.filter((c) => c.included_in_total);
    if (includedFacts.length > 1) {
      const months = new Set(includedFacts.map((c) => calendarMonth(c.as_of_date)));
      if (months.size > 1) {
        policyWarnings.add('MULTI_STATEMENT_MONTH_INCONSISTENCY');
        // Contributions remain as-is; warning flags the issue.
        // Evaluator does NOT silently use inconsistent facts.
        overallStatus = 'MULTI_STATEMENT_MONTH_INCONSISTENCY';
      }
    }
  }

  // 6. Determine overall status
  if (overallStatus === null) {
    if (anyUnassessed) {
      overallStatus = 'ELIGIBILITY_REVIEW_REQUIRED';
    } else if (policyWarnings.has('FOREIGN_CURRENCY_REVIEW_REQUIRED')) {
      overallStatus = 'FOREIGN_CURRENCY_REVIEW_REQUIRED';
    } else if (policyWarnings.has('STALE_UNDER_FIRM_POLICY') && confirmedQualifyingHkd === 0) {
      overallStatus = 'STALE_UNDER_FIRM_POLICY';
    } else if (currentFacts.length > 0 && confirmedQualifyingHkd === 0 && !anyUnassessed) {
      // All facts excluded (all non-qualifying or stale)
      overallStatus = 'THRESHOLD_NOT_SUPPORTED';
    } else if (confirmedQualifyingHkd >= thresholdHkd) {
      overallStatus = 'THRESHOLD_SUPPORTED';
    } else {
      overallStatus = 'THRESHOLD_NOT_SUPPORTED';
    }
  }

  const base = {
    threshold_hkd: thresholdHkd,
    confirmed_qualifying_hkd: confirmedQualifyingHkd,
    evidence_contributions: contributions,
    policy_warnings: Array.from(policyWarnings),
  };

  if (label === 'INDIVIDUAL_PORTFOLIO') {
    return { route: 'INDIVIDUAL_PORTFOLIO', status: overallStatus, ...base };
  }
  return { route: 'CORPORATE_ROUTE_A', status: overallStatus, ...base };
}

// ─── Route B evaluation (Corporate Total Assets) ──────────────────────────────

function evaluateRouteB(
  allEvidence: PiFinancialEvidence[],
  fxConversions: Record<string, PiFxConversion>,
  thresholds: PiThreshold[],
  policy: PiEvidencePolicy,
  assessmentDate: string,
): CorporateRouteBResult {
  const thresholdHkd = findThreshold(thresholds, 'CORPORATE', 'TOTAL_ASSETS') ?? 40_000_000;
  const currentFacts = currentEvidenceOfType(allEvidence, ROUTE_B_METRIC_TYPES);

  const contributions: PiEvidenceContribution[] = [];
  const policyWarnings = new Set<PiRouteStatus>();
  let evidenceHkd: number | null = null;
  let overallStatus: PiRouteStatus | null = null;

  if (currentFacts.length === 0) {
    overallStatus = 'INSUFFICIENT_EVIDENCE';
  }

  // Route B: use the most recent CURRENT TOTAL_ASSETS fact
  // If multiple exist, use all and apply same-month policy
  for (const ev of currentFacts) {
    const contribution: PiEvidenceContribution = {
      evidence_id: ev.id,
      metric_type: ev.metric_type,
      original_amount: ev.original_amount,
      original_currency: ev.original_currency,
      as_of_date: ev.as_of_date,
      hkd_amount: 0,
      hkd_source: 'ORIGINAL_HKD',
      is_qualifying: true, // Route B: no separate eligibility assessment
      included_in_total: false,
    };

    // 1. Age policy
    if (!isWithinAgePolicy(ev.as_of_date, assessmentDate, policy)) {
      policyWarnings.add('STALE_UNDER_FIRM_POLICY');
      contribution.exclusion_reason = 'STALE_UNDER_FIRM_POLICY';
      contributions.push(contribution);
      continue;
    }

    // 2. FX resolution
    const hkdResult = resolveHkd(ev, fxConversions);
    if (!hkdResult.ok) {
      policyWarnings.add('FOREIGN_CURRENCY_REVIEW_REQUIRED');
      contribution.exclusion_reason = 'FOREIGN_CURRENCY_REVIEW_REQUIRED';
      contributions.push(contribution);
      continue;
    }

    contribution.hkd_amount = hkdResult.hkd;
    contribution.hkd_source = hkdResult.source;
    contribution.included_in_total = true;
    evidenceHkd = (evidenceHkd ?? 0) + hkdResult.hkd;
    contributions.push(contribution);
  }

  // Same-month consistency for multiple Route B facts
  if (policy.multi_statement_same_calendar_month) {
    const included = contributions.filter((c) => c.included_in_total);
    if (included.length > 1) {
      const months = new Set(included.map((c) => calendarMonth(c.as_of_date)));
      if (months.size > 1) {
        policyWarnings.add('MULTI_STATEMENT_MONTH_INCONSISTENCY');
        overallStatus = 'MULTI_STATEMENT_MONTH_INCONSISTENCY';
      }
    }
  }

  if (overallStatus === null) {
    if (evidenceHkd === null) {
      if (policyWarnings.has('STALE_UNDER_FIRM_POLICY')) {
        overallStatus = 'STALE_UNDER_FIRM_POLICY';
      } else if (policyWarnings.has('FOREIGN_CURRENCY_REVIEW_REQUIRED')) {
        overallStatus = 'FOREIGN_CURRENCY_REVIEW_REQUIRED';
      } else {
        overallStatus = 'INSUFFICIENT_EVIDENCE';
      }
    } else if (policyWarnings.has('FOREIGN_CURRENCY_REVIEW_REQUIRED')) {
      overallStatus = 'FOREIGN_CURRENCY_REVIEW_REQUIRED';
    } else if (evidenceHkd >= thresholdHkd) {
      overallStatus = 'THRESHOLD_SUPPORTED';
    } else {
      overallStatus = 'THRESHOLD_NOT_SUPPORTED';
    }
  }

  return {
    route: 'CORPORATE_ROUTE_B',
    status: overallStatus,
    threshold_hkd: thresholdHkd,
    evidence_hkd: evidenceHkd,
    evidence_contributions: contributions,
    policy_warnings: Array.from(policyWarnings),
  };
}

// ─── Individual (INDIVIDUAL_SOLE) ────────────────────────────────────────────

function evaluateIndividualSole(input: PiEvaluatorInput): IndividualPiMonetaryResult {
  return evaluateRouteA(
    'INDIVIDUAL_PORTFOLIO',
    'INDIVIDUAL',
    input.allEvidence,
    input.eligibilityAssessments,
    input.fxConversions,
    input.thresholds,
    input.policy,
    input.assessmentDate,
  ) as IndividualPiMonetaryResult;
}

// ─── Corporate Standard (CORPORATE_STANDARD) ─────────────────────────────────

function evaluateCorporateStandard(input: PiEvaluatorInput): CorporatePiMonetaryResult {
  const routeA = evaluateRouteA(
    'CORPORATE_ROUTE_A',
    'CORPORATE',
    input.allEvidence,
    input.eligibilityAssessments,
    input.fxConversions,
    input.thresholds,
    input.policy,
    input.assessmentDate,
  ) as CorporateRouteAResult;

  const routeB = evaluateRouteB(
    input.allEvidence,
    input.fxConversions,
    input.thresholds,
    input.policy,
    input.assessmentDate,
  );

  // Overall: THRESHOLD_SUPPORTED if either route supports the threshold
  const overallStatus: PiRouteStatus =
    routeA.status === 'THRESHOLD_SUPPORTED' || routeB.status === 'THRESHOLD_SUPPORTED'
      ? 'THRESHOLD_SUPPORTED'
      : routeA.status === 'THRESHOLD_NOT_SUPPORTED' &&
          routeB.status === 'THRESHOLD_NOT_SUPPORTED'
        ? 'THRESHOLD_NOT_SUPPORTED'
        : // Priority: prefer a specific blockage reason over a generic one
          pickDominantStatus(routeA.status, routeB.status);

  return { route_a: routeA, route_b: routeB, overall_status: overallStatus };
}

/** Choose which of two non-supported statuses to surface as the dominant one */
function pickDominantStatus(a: PiRouteStatus, b: PiRouteStatus): PiRouteStatus {
  // Priority ordering for dominant status when neither route is supported
  const priority: PiRouteStatus[] = [
    'ELIGIBILITY_REVIEW_REQUIRED',
    'FOREIGN_CURRENCY_REVIEW_REQUIRED',
    'MULTI_STATEMENT_MONTH_INCONSISTENCY',
    'STALE_UNDER_FIRM_POLICY',
    'INSUFFICIENT_EVIDENCE',
    'THRESHOLD_NOT_SUPPORTED',
  ];
  for (const s of priority) {
    if (a === s || b === s) return s;
  }
  return a;
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Pure deterministic PI monetary threshold evaluator.
 *
 * @param input - All data required for evaluation; no DB access occurs here.
 * @returns     - PiAssessmentResult indicating status and evidence breakdown.
 *
 * RESULT NOTE: A status of THRESHOLD_SUPPORTED does not mean the applicant is
 * a Professional Investor. It means the monetary evidence, as presented,
 * appears to meet the monetary threshold condition. Human determination,
 * Corporate PI assessment, and compliance sign-off remain separate.
 */
export function evaluatePiMonetary(input: PiEvaluatorInput): PiAssessmentResult {
  const { classification } = input;

  if (!classification) {
    return { status: 'CLASSIFICATION_REQUIRED' };
  }

  switch (classification.classification_code) {
    case 'INDIVIDUAL_SOLE':
      return evaluateIndividualSole(input);

    case 'CORPORATE_STANDARD':
      return evaluateCorporateStandard(input);

    case 'INSTITUTIONAL_PI':
      return { status: 'INSTITUTIONAL_REVIEW_REQUIRED' };

    // All other Phase 3C-1 unsupported classifications:
    case 'INDIVIDUAL_JOINT_NON_ASSOCIATE':
    case 'INDIVIDUAL_WHOLLY_OWNED_CORP':
    case 'CORPORATE_WHOLLY_OWNING':
    case 'PARTNERSHIP':
    case 'TRUST_CORPORATION':
    case 'INVESTMENT_HOLDING_CORP':
      return {
        status: 'MANUAL_ROUTE_REQUIRED',
        classification_code: classification.classification_code,
      };

    default: {
      // TypeScript exhaustiveness guard — should not be reachable
      const _exhaustive: never = classification.classification_code;
      return {
        status: 'MANUAL_ROUTE_REQUIRED',
        classification_code: classification.classification_code,
      };
    }
  }
}
