/**
 * lib/kyc/consistency.ts
 *
 * Pure, side-effect-free consistency evaluation for Phase 3B.
 *
 * Consistency rules operate on CURRENT evidence only.
 * Superseded evidence never creates a current conflict.
 *
 * Comparison is deterministic. No AI, no fuzzy matching, no abbreviation
 * expansion, no translation, no alias guessing.
 *
 * PII SAFETY
 * ──────────
 * This module receives evidence values to compare. Never log them.
 */

import type { EvidenceFactForEval } from './completeness';

// ─── Types ───────────────────────────────────────────────────────────────────

/** A consistency rule as fetched from kyc_consistency_rules. */
export interface ConsistencyRule {
  id: string;
  firm_id: string;
  rule_code: string;
  label: string;
  description: string | null;
  canonical_keys: string[];
  comparison_mode: 'EXACT_TEXT' | 'NORMALIZED_TEXT' | 'DATE' | 'NUMBER' | 'BOOLEAN';
  minimum_evidence_count: number;
  distinct_source_documents: boolean;
  applicable_case_types: string[] | null;
  sort_order: number;
  is_active: boolean;
}

/**
 * Deterministic consistency result statuses.
 * These describe documentary evidence consistency only — not KYC approval.
 */
export type ConsistencyStatus =
  | 'CONSISTENT'            // all qualifying sources agree
  | 'CONFLICT'              // at least two sources disagree — human review required
  | 'INSUFFICIENT_EVIDENCE'; // fewer than minimum_evidence_count qualifying sources

export interface ConsistencyResult {
  ruleCode: string;
  label: string;
  status: ConsistencyStatus;
  /** Number of qualifying evidence facts evaluated. */
  evidenceCount: number;
  /** Number of distinct source_document_id values among qualifying facts. */
  distinctSourceDocumentCount: number;
  canonicalKeys: string[];
  sourceDocumentIds: string[];
  sourceEvidenceIds: string[];
}

/**
 * Overall consistency status across all evaluated rules.
 * These labels are for documentary review guidance only — not KYC approval.
 */
export type ConsistencyOverallStatus =
  | 'REVIEW_REQUIRED'       // at least one CONFLICT
  | 'NO_CONFLICTS_DETECTED' // at least one rule was CONSISTENT, none CONFLICT
  | 'NOT_EVALUABLE';        // all applicable rules returned INSUFFICIENT_EVIDENCE

// ─── Evaluation ──────────────────────────────────────────────────────────────

/**
 * Evaluate a single consistency rule against CURRENT evidence facts.
 *
 * Pure function — no DB calls, no side effects, no logging of PII.
 *
 * @param rule   The consistency rule to evaluate.
 * @param facts  All evidence facts for the case, with isCurrent pre-computed.
 *               Only CURRENT facts are considered for consistency evaluation.
 */
export function evaluateConsistency(
  rule: ConsistencyRule,
  facts: EvidenceFactForEval[],
): ConsistencyResult {
  // Collect CURRENT evidence facts whose canonical_key is in rule.canonical_keys.
  const currentFacts = facts.filter(
    f => f.isCurrent && rule.canonical_keys.includes(f.canonical_key),
  );

  // If distinct_source_documents = true, deduplicate by source_document_id,
  // keeping one fact per document (they are already unique per field/key pair
  // due to the uq_kyc_evidence_field_key constraint).
  const qualifyingFacts: EvidenceFactForEval[] = rule.distinct_source_documents
    ? deduplicateByDocument(currentFacts, rule.canonical_keys)
    : currentFacts;

  const distinctDocIds = [...new Set(qualifyingFacts.map(f => f.source_document_id))];
  const qualifyingCount = qualifyingFacts.length;

  // Insufficient sources: cannot make a consistency judgement.
  if (qualifyingCount < rule.minimum_evidence_count) {
    return {
      ruleCode: rule.rule_code,
      label: rule.label,
      status: 'INSUFFICIENT_EVIDENCE',
      evidenceCount: qualifyingCount,
      distinctSourceDocumentCount: distinctDocIds.length,
      canonicalKeys: rule.canonical_keys,
      sourceDocumentIds: distinctDocIds,
      sourceEvidenceIds: qualifyingFacts.map(f => f.id),
    };
  }

  // Compare all qualifying values using the configured mode.
  const isConsistent = compareValues(qualifyingFacts, rule.comparison_mode);

  return {
    ruleCode: rule.rule_code,
    label: rule.label,
    status: isConsistent ? 'CONSISTENT' : 'CONFLICT',
    evidenceCount: qualifyingCount,
    distinctSourceDocumentCount: distinctDocIds.length,
    canonicalKeys: rule.canonical_keys,
    sourceDocumentIds: distinctDocIds,
    sourceEvidenceIds: qualifyingFacts.map(f => f.id),
  };
}

/**
 * Compute the overall consistency status across all evaluated rules.
 */
export function computeConsistencyOverallStatus(
  results: ConsistencyResult[],
): ConsistencyOverallStatus {
  if (results.some(r => r.status === 'CONFLICT')) {
    return 'REVIEW_REQUIRED';
  }
  if (results.some(r => r.status === 'CONSISTENT')) {
    return 'NO_CONFLICTS_DETECTED';
  }
  // All remaining must be INSUFFICIENT_EVIDENCE.
  return 'NOT_EVALUABLE';
}

// ─── Comparison helpers ───────────────────────────────────────────────────────

/**
 * Compare all values in the qualifying facts using the given mode.
 * Returns true if all values are equal under the comparison mode.
 */
function compareValues(
  facts: EvidenceFactForEval[],
  mode: ConsistencyRule['comparison_mode'],
): boolean {
  if (facts.length < 2) return true; // trivially consistent (guard; caller checks minimum)

  switch (mode) {
    case 'NORMALIZED_TEXT': {
      const values = facts.map(f => normalizeText(f.value_text ?? ''));
      return allEqual(values);
    }
    case 'EXACT_TEXT': {
      const values = facts.map(f => f.value_text ?? '');
      return allEqual(values);
    }
    case 'DATE': {
      // Compare typed DATE values. value_date is YYYY-MM-DD or null.
      const values = facts.map(f => f.value_date ?? '');
      return allEqual(values);
    }
    case 'NUMBER': {
      // Compare as numbers. Null values are treated as distinct (conflict).
      if (facts.some(f => f.value_number === null)) return false;
      const values = facts.map(f => String(f.value_number));
      return allEqual(values);
    }
    case 'BOOLEAN': {
      if (facts.some(f => f.value_boolean === null)) return false;
      const values = facts.map(f => String(f.value_boolean));
      return allEqual(values);
    }
  }
}

/** Check that all elements in an array are strictly equal. */
function allEqual(values: string[]): boolean {
  if (values.length === 0) return true;
  const first = values[0];
  return values.every(v => v === first);
}

/**
 * Deduplicate facts by source_document_id.
 * When multiple canonical_keys are configured, include one fact per
 * (document_id, canonical_key) pair — preserving coverage across all keys.
 * For consistency evaluation, if distinct_source_documents = true we want
 * one representative value per document per key.
 */
function deduplicateByDocument(
  facts: EvidenceFactForEval[],
  canonicalKeys: string[],
): EvidenceFactForEval[] {
  // Group by canonical_key first, then deduplicate by document within each key.
  // Final result: for each canonical_key, at most one fact per document.
  const seen = new Set<string>();
  const result: EvidenceFactForEval[] = [];

  for (const key of canonicalKeys) {
    const keyFacts = facts.filter(f => f.canonical_key === key);
    for (const fact of keyFacts) {
      const dedupeKey = `${key}::${fact.source_document_id}`;
      if (!seen.has(dedupeKey)) {
        seen.add(dedupeKey);
        result.push(fact);
      }
    }
  }

  return result;
}

// ─── Normalisation ────────────────────────────────────────────────────────────

/**
 * Conservative, deterministic text normalisation for NORMALIZED_TEXT comparison.
 *
 * Steps:
 * 1. Unicode NFKC normalisation (compatibility decomposition + composition)
 * 2. Trim leading/trailing whitespace
 * 3. Collapse internal repeated whitespace to single space
 * 4. Lowercase
 *
 * Does NOT:
 * - infer abbreviations ("Ltd" ≠ "Limited")
 * - translate between languages
 * - remove meaningful digits
 * - guess aliases or alternative names
 * - use fuzzy / AI matching
 *
 * Examples:
 *   "Alex Demo" → "alex demo"
 *   "  alex   demo " → "alex demo"  (matches the above)
 *   "Alex Demo Holdings Limited" → "alex demo holdings limited"  (does NOT match "Alex Demo")
 */
export function normalizeText(s: string): string {
  return s
    .normalize('NFKC')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}
