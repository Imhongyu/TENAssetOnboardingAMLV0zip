/**
 * lib/kyc/completeness.ts
 *
 * Pure, side-effect-free requirement evaluation for Phase 3B KYC completeness.
 *
 * IMPORTANT LANGUAGE CONSTRAINTS
 * ───────────────────────────────
 * The statuses and language in this module describe DOCUMENTARY EVIDENCE COVERAGE only.
 * They do NOT represent KYC approval, client approval, PI determination, AML assessment,
 * suitability approval, or compliance sign-off.
 *
 * CURRENT / SUPERSEDED semantics
 * ───────────────────────────────
 * An evidence fact is CURRENT iff its source_extraction_id equals the latest
 * extraction ID for its source_document_id. This is pre-computed by the caller
 * and passed in via EvidenceFactForEval.isCurrent.
 * Do NOT use evidence created_at or verified_at to determine currency.
 *
 * EVALUATION DATE
 * ───────────────
 * All age calculations use asOfDateStr (YYYY-MM-DD UTC). The caller must pass
 * the server-side UTC date — never a browser-local date.
 *
 * PII SAFETY
 * ──────────
 * This module receives evidence values. Never log them.
 * Callers must not write evidence values to console, audit_events, or security_events.
 */

// ─── Input types ────────────────────────────────────────────────────────────

/** A document from the case, stripped to what the evaluator needs. */
export interface DocumentForEval {
  id: string;
  document_type: string;
  /** Current document status. Acceptable = not 'Rejected'. */
  status: string;
}

/** A KYC evidence fact, pre-annotated with CURRENT/SUPERSEDED state. */
export interface EvidenceFactForEval {
  id: string;
  canonical_key: string;
  value_type: string;
  /** ⚠ PII. Never log. */
  value_text: string | null;
  /** ⚠ PII. ISO date string YYYY-MM-DD from DB DATE column. Never log. */
  value_date: string | null;
  /** ⚠ PII. Never log. */
  value_number: number | null;
  value_boolean: boolean | null;
  source_document_id: string;
  source_extraction_id: string;
  /** Pre-computed: source_extraction_id === latest extraction ID for source_document_id. */
  isCurrent: boolean;
}

/** A requirement rule as fetched from kyc_requirement_rules. */
export interface RequirementRule {
  id: string;
  firm_id: string;
  requirement_code: string;
  label: string;
  description: string | null;
  requirement_kind: 'DOCUMENT_PRESENT' | 'EVIDENCE_PRESENT' | 'EVIDENCE_FRESHNESS';
  document_type: string | null;
  canonical_key: string | null;
  max_age_days: number | null;
  requires_current_evidence: boolean;
  applicable_case_types: string[] | null;
  is_required: boolean;
  sort_order: number;
  is_active: boolean;
}

// ─── Result types ────────────────────────────────────────────────────────────

/**
 * Deterministic statuses for a single requirement evaluation.
 * These describe documentary evidence coverage only — not KYC approval.
 */
export type RequirementStatus =
  | 'SATISFIED'         // documentary requirement met
  | 'MISSING'           // no matching evidence or document found
  | 'SUPERSEDED_ONLY'   // evidence exists but only from a superseded extraction
  | 'STALE'             // date evidence exists but exceeds configured freshness period
  | 'FUTURE_DATED';     // date evidence has a date in the future — requires review

export interface RequirementResult {
  requirementCode: string;
  label: string;
  kind: 'DOCUMENT_PRESENT' | 'EVIDENCE_PRESENT' | 'EVIDENCE_FRESHNESS';
  status: RequirementStatus;
  documentType: string | null;
  canonicalKey: string | null;
  maxAgeDays: number | null;
  /** Age in days of the evaluated date evidence (EVIDENCE_FRESHNESS only). */
  ageDays: number | null;
  /** Count of CURRENT qualifying evidence facts. */
  qualifyingEvidenceCount: number;
  /** Count of SUPERSEDED qualifying evidence facts. */
  historicalEvidenceCount: number;
  sourceDocumentIds: string[];
  sourceEvidenceIds: string[];
  /** Human-readable follow-up guidance for the reviewer. Not a regulatory conclusion. */
  followUpText: string | null;
}

/** Overall documentary coverage summary. COMPLETE ≠ KYC approved. */
export interface CoverageSummary {
  /** COMPLETE means all active required applicable rules are SATISFIED. Not a KYC determination. */
  status: 'COMPLETE' | 'INCOMPLETE';
  requiredCount: number;
  satisfiedCount: number;
  unsatisfiedCount: number;
}

// ─── Evaluation ──────────────────────────────────────────────────────────────

/**
 * Evaluate a single requirement rule against the case's documents and evidence.
 *
 * Pure function — no DB calls, no side effects, no logging of PII.
 *
 * @param rule    The requirement rule to evaluate.
 * @param docs    All documents for the case.
 * @param facts   All evidence facts for the case, with isCurrent pre-computed.
 * @param asOfDateStr  Evaluation date as 'YYYY-MM-DD' (UTC). Server-supplied.
 */
export function evaluateRequirement(
  rule: RequirementRule,
  docs: DocumentForEval[],
  facts: EvidenceFactForEval[],
  asOfDateStr: string,
): RequirementResult {
  switch (rule.requirement_kind) {
    case 'DOCUMENT_PRESENT':
      return evaluateDocumentPresent(rule, docs);
    case 'EVIDENCE_PRESENT':
      return evaluateEvidencePresent(rule, facts);
    case 'EVIDENCE_FRESHNESS':
      return evaluateEvidenceFreshness(rule, facts, asOfDateStr);
  }
}

/**
 * Explicit allowlist of document statuses that satisfy DOCUMENT_PRESENT.
 *
 * Fail-closed: any status not listed here — including hypothetical future
 * statuses — does NOT qualify. This is safer than a negative exclusion
 * (status !== 'Rejected'), which would accept unknown future statuses silently.
 *
 * Current documents.status schema (Migration 005):
 *   'Uploaded'   — accepted into the system, not yet processed
 *   'Processing' — extraction in progress
 *   'Verified'   — at least one extraction field has been reviewed
 *   'Rejected'   — document rejected; does NOT satisfy this rule
 */
const DOCUMENT_PRESENT_ALLOWED_STATUSES: readonly string[] = [
  'Uploaded',
  'Processing',
  'Verified',
] as const;

/** Evaluate a DOCUMENT_PRESENT rule. */
function evaluateDocumentPresent(
  rule: RequirementRule,
  docs: DocumentForEval[],
): RequirementResult {
  // Only explicitly listed live statuses qualify. Rejected does not. Fail-closed.
  const matching = docs.filter(
    d => d.document_type === rule.document_type &&
         DOCUMENT_PRESENT_ALLOWED_STATUSES.includes(d.status),
  );

  const status: RequirementStatus = matching.length > 0 ? 'SATISFIED' : 'MISSING';

  return {
    requirementCode: rule.requirement_code,
    label: rule.label,
    kind: rule.requirement_kind,
    status,
    documentType: rule.document_type,
    canonicalKey: null,
    maxAgeDays: null,
    ageDays: null,
    qualifyingEvidenceCount: matching.length,
    historicalEvidenceCount: 0,
    sourceDocumentIds: matching.map(d => d.id),
    sourceEvidenceIds: [],
    followUpText: status === 'MISSING'
      ? 'Required documentary evidence not available.'
      : null,
  };
}

/** Evaluate an EVIDENCE_PRESENT rule. */
function evaluateEvidencePresent(
  rule: RequirementRule,
  facts: EvidenceFactForEval[],
): RequirementResult {
  const matching = facts.filter(f => f.canonical_key === rule.canonical_key);

  const currentFacts     = matching.filter(f => f.isCurrent);
  const supersededFacts  = matching.filter(f => !f.isCurrent);

  let status: RequirementStatus;
  let followUpText: string | null = null;

  if (rule.requires_current_evidence) {
    if (currentFacts.length > 0) {
      status = 'SATISFIED';
    } else if (supersededFacts.length > 0) {
      status = 'SUPERSEDED_ONLY';
      followUpText = 'Evidence exists only in an older extraction; review current document extraction.';
    } else {
      status = 'MISSING';
      followUpText = 'Required documentary evidence not available.';
    }
  } else {
    // Historical evidence may satisfy the rule.
    if (matching.length > 0) {
      status = 'SATISFIED';
    } else {
      status = 'MISSING';
      followUpText = 'Required documentary evidence not available.';
    }
  }

  const activeFacts = rule.requires_current_evidence ? currentFacts : matching;

  return {
    requirementCode: rule.requirement_code,
    label: rule.label,
    kind: rule.requirement_kind,
    status,
    documentType: null,
    canonicalKey: rule.canonical_key,
    maxAgeDays: null,
    ageDays: null,
    qualifyingEvidenceCount: activeFacts.length,
    historicalEvidenceCount: supersededFacts.length,
    sourceDocumentIds: [...new Set(activeFacts.map(f => f.source_document_id))],
    sourceEvidenceIds: activeFacts.map(f => f.id),
    followUpText,
  };
}

/** Evaluate an EVIDENCE_FRESHNESS rule. */
function evaluateEvidenceFreshness(
  rule: RequirementRule,
  facts: EvidenceFactForEval[],
  asOfDateStr: string,
): RequirementResult {
  // Only DATE-typed evidence facts for this canonical_key.
  const matching = facts.filter(
    f => f.canonical_key === rule.canonical_key && f.value_type === 'DATE',
  );

  const currentFacts     = matching.filter(f => f.isCurrent);
  const supersededFacts  = matching.filter(f => !f.isCurrent);

  // Parse as-of date as UTC midnight.
  const asOfMs = utcDateMs(asOfDateStr);

  if (rule.requires_current_evidence) {
    if (currentFacts.length === 0) {
      if (supersededFacts.length > 0) {
        return makeResult(rule, 'SUPERSEDED_ONLY', null, 0, supersededFacts.length, supersededFacts,
          'Evidence exists only in an older extraction; review current document extraction.');
      }
      return makeResult(rule, 'MISSING', null, 0, 0, [], 'Required documentary evidence not available.');
    }

    // Evaluate all CURRENT facts; report aggregate result.
    return evaluateFreshnessFacts(rule, currentFacts, supersededFacts.length, asOfMs);
  } else {
    // requires_current_evidence = false: use current if available, else superseded.
    const evalFacts = currentFacts.length > 0 ? currentFacts : matching;
    if (evalFacts.length === 0) {
      return makeResult(rule, 'MISSING', null, 0, 0, [], 'Required documentary evidence not available.');
    }
    return evaluateFreshnessFacts(rule, evalFacts, supersededFacts.length, asOfMs);
  }
}

/**
 * Evaluate age of DATE evidence facts and return the aggregate result.
 * Priority: FUTURE_DATED (requires review) > SATISFIED > STALE.
 * If any fact is FUTURE_DATED, we flag it even if another is SATISFIED.
 */
function evaluateFreshnessFacts(
  rule: RequirementRule,
  evalFacts: EvidenceFactForEval[],
  historicalCount: number,
  asOfMs: number,
): RequirementResult {
  const maxAgeDays = rule.max_age_days!;

  let anyFutureDated = false;
  let anySatisfied   = false;
  let bestAgeDays: number | null = null;

  const sourceDocIds: string[] = [];
  const sourceEvidIds: string[] = [];

  for (const fact of evalFacts) {
    sourceDocIds.push(fact.source_document_id);
    sourceEvidIds.push(fact.id);

    if (!fact.value_date) continue;  // should not occur — DATE type guarantees value_date

    const docMs  = utcDateMs(fact.value_date);
    const ageDays = Math.floor((asOfMs - docMs) / (1000 * 60 * 60 * 24));

    if (ageDays < 0) {
      // document_date is in the future
      anyFutureDated = true;
    } else if (ageDays <= maxAgeDays) {
      anySatisfied = true;
      if (bestAgeDays === null || ageDays < bestAgeDays) bestAgeDays = ageDays;
    } else {
      // stale — ageDays > maxAgeDays
      if (bestAgeDays === null || ageDays < bestAgeDays) bestAgeDays = ageDays;
    }
  }

  let status: RequirementStatus;
  let followUpText: string | null = null;

  if (anyFutureDated) {
    status = 'FUTURE_DATED';
    followUpText = 'Document date requires review.';
  } else if (anySatisfied) {
    status = 'SATISFIED';
  } else {
    status = 'STALE';
    followUpText = 'Documentary evidence exceeds configured freshness period.';
  }

  return makeResult(
    rule, status, bestAgeDays,
    evalFacts.length, historicalCount,
    evalFacts,
    followUpText,
    sourceDocIds,
    sourceEvidIds,
  );
}

// ─── Overall coverage summary ────────────────────────────────────────────────

/**
 * Compute documentary coverage status from evaluated requirement results.
 * COMPLETE means every active required applicable rule is SATISFIED.
 * COMPLETE does NOT mean KYC is approved.
 */
export function computeCoverageSummary(results: RequirementResult[]): CoverageSummary {
  const requiredCount  = results.length;
  const satisfiedCount = results.filter(r => r.status === 'SATISFIED').length;
  const unsatisfiedCount = requiredCount - satisfiedCount;

  return {
    status: unsatisfiedCount === 0 ? 'COMPLETE' : 'INCOMPLETE',
    requiredCount,
    satisfiedCount,
    unsatisfiedCount,
  };
}

// ─── Case type filtering ─────────────────────────────────────────────────────

/**
 * Filter rules applicable to a given case type.
 * applicable_case_types = null means the rule applies to all case types.
 * Works for both RequirementRule and ConsistencyRule (neither requires is_required here).
 */
export function filterApplicableRules<T extends { applicable_case_types: string[] | null }>(
  rules: T[],
  caseClientType: string | null,
): T[] {
  return rules.filter(rule => {
    if (rule.applicable_case_types === null) return true;
    if (caseClientType === null) return false;
    return rule.applicable_case_types.includes(caseClientType);
  });
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** Parse an ISO date string (YYYY-MM-DD) as UTC midnight milliseconds. */
export function utcDateMs(isoDate: string): number {
  const [year, month, day] = isoDate.split('-').map(Number);
  return Date.UTC(year, month - 1, day);
}

function makeResult(
  rule: RequirementRule,
  status: RequirementStatus,
  ageDays: number | null,
  qualifyingCount: number,
  historicalCount: number,
  evalFacts: EvidenceFactForEval[],
  followUpText: string | null,
  sourceDocIds?: string[],
  sourceEvidIds?: string[],
): RequirementResult {
  return {
    requirementCode: rule.requirement_code,
    label: rule.label,
    kind: rule.requirement_kind,
    status,
    documentType: rule.document_type,
    canonicalKey: rule.canonical_key,
    maxAgeDays: rule.max_age_days,
    ageDays,
    qualifyingEvidenceCount: qualifyingCount,
    historicalEvidenceCount: historicalCount,
    sourceDocumentIds: sourceDocIds ?? [...new Set(evalFacts.map(f => f.source_document_id))],
    sourceEvidenceIds: sourceEvidIds ?? evalFacts.map(f => f.id),
    followUpText: status === 'SATISFIED' ? null : followUpText,
  };
}
