/**
 * lib/pi/cpi-evaluator.ts
 *
 * Pure deterministic CPI Assessment Readiness evaluator for Phase 3C-2.
 *
 * ARCHITECTURAL CONSTRAINT
 * ────────────────────────
 * • NO database access inside this module.
 * • All inputs (config items, responses, decision makers, evidence links)
 *   are supplied by the caller (API route or test).
 * • Evidence link states (ACTIVE_CURRENT, ACTIVE_SOURCE_SUPERSEDED, REMOVED,
 *   SOURCE_UNAVAILABLE) are derived by the API route before calling this evaluator.
 *
 * READINESS STATES
 * ────────────────
 * NOT_EVALUABLE         — cpi_status ≠ CPI_APPLICABLE, or no config items for version
 * PENDING               — evaluable; zero active responses recorded
 * INFORMATION_INCOMPLETE — required items missing, or Area B incomplete
 * INFORMATION_COMPLETE  — all required applicable items satisfied; Area B complete
 *
 * CONDITIONAL ITEMS
 * ─────────────────
 * An item with parent_item_id set is ONLY applicable when:
 *   the parent's active response has response_value = show_when_value.
 * When the parent response is absent or value does not match:
 *   child is NOT currently applicable → not counted as missing.
 *
 * AREA B
 * ──────
 * Completeness requires at least one active decision maker where
 * information_complete = true (person_reference, role_title,
 * responsibility_description, experience_duration_years, and at least
 * one experience summary field are all non-empty).
 *
 * PROHIBITED TERMINOLOGY
 * ──────────────────────
 * CPI_PASS, CPI_FAIL, PI_APPROVED, QUALIFIED, COMPLIANT must never appear
 * in evaluator output.
 */

import type {
  CpiEvaluatorInput,
  CpiReadinessResult,
  CpiReadinessStatus,
  CpiItemReadiness,
  CpiAreaBReadiness,
  CpiReadinessItemConfig,
  CpiReadinessResponse,
  CpiDecisionMaker,
  CpiEvidenceLink,
} from './cpi-types';

// ─── Decision-maker information completeness ──────────────────────────────────

/**
 * Pure function: is this decision-maker record information-complete?
 * Checks INFORMATION PRESENCE only — not whether experience is sufficient.
 * Sufficiency is a human judgment; never machine-determined in Phase 3C-2.
 */
export function isDecisionMakerInformationComplete(dm: CpiDecisionMaker): boolean {
  if (!dm.person_reference || dm.person_reference.trim().length === 0) return false;
  if (!dm.role_title || dm.role_title.trim().length === 0) return false;
  if (!dm.responsibility_description || dm.responsibility_description.trim().length === 0) return false;
  if (dm.experience_duration_years === null || dm.experience_duration_years === undefined) return false;
  // At least one experience narrative field must be present
  const hasInvestmentExp = !!(dm.investment_experience_summary?.trim());
  const hasFinancialExp = !!(dm.financial_sector_experience_summary?.trim());
  return hasInvestmentExp || hasFinancialExp;
}

// ─── Main evaluator ───────────────────────────────────────────────────────────

export function evaluateCpiReadiness(input: CpiEvaluatorInput): CpiReadinessResult {
  const {
    assessment,
    configItems,
    activeResponses,
    activeDecisionMakers,
    evidenceLinks,
    classificationCpiStatus,
  } = input;

  // ── Guard: CPI not applicable ────────────────────────────────────────────
  if (classificationCpiStatus !== 'CPI_APPLICABLE') {
    return {
      status: 'NOT_EVALUABLE',
      item_readiness: [],
      area_b_readiness: { total_active: 0, information_complete_count: 0, is_area_b_complete: false },
      incomplete_required_items: [],
      not_evaluable_reason: `CPI status is '${classificationCpiStatus}' — only CPI_APPLICABLE classifications may be assessed`,
    };
  }

  // ── Guard: no config items for this questionnaire version ────────────────
  const versionItems = configItems.filter(
    (c) => c.questionnaire_version_id === assessment.questionnaire_version_id && c.is_active
  );

  if (versionItems.length === 0) {
    return {
      status: 'NOT_EVALUABLE',
      item_readiness: [],
      area_b_readiness: { total_active: 0, information_complete_count: 0, is_area_b_complete: false },
      incomplete_required_items: [],
      not_evaluable_reason: 'No active questionnaire items found for this assessment\'s questionnaire version',
    };
  }

  // ── Build response lookup: config_item_id → active response ─────────────
  const responseByItemId = new Map<string, CpiReadinessResponse>();
  for (const r of activeResponses) {
    if (r.superseded_at === null) {
      responseByItemId.set(r.config_item_id, r);
    }
  }

  // ── Build evidence link lookup: config_item_id → ACTIVE_CURRENT links ───
  const currentLinksByItemId = new Map<string, number>();
  for (const link of evidenceLinks) {
    if (link.link_state === 'ACTIVE_CURRENT') {
      const count = currentLinksByItemId.get(link.config_item_id) ?? 0;
      currentLinksByItemId.set(link.config_item_id, count + 1);
    }
  }

  // ── Evaluate each config item ────────────────────────────────────────────
  const itemReadiness: CpiItemReadiness[] = [];
  const incompleteRequired: string[] = [];
  let totalResponses = 0;

  for (const item of versionItems) {
    // Determine parent applicability
    let isApplicable = true;
    if (item.parent_item_id !== null && item.show_when_value !== null) {
      const parentResponse = responseByItemId.get(item.parent_item_id);
      if (!parentResponse || parentResponse.response_value !== item.show_when_value) {
        // Parent condition not met → child is not currently applicable
        isApplicable = false;
      }
    }

    const response = responseByItemId.get(item.id) ?? null;
    const hasResponse = response !== null;
    if (hasResponse) totalResponses++;

    // Evidence completeness for EVIDENCE_REFERENCE items.
    const hasActiveCurrentEvidence =
      item.response_type === 'EVIDENCE_REFERENCE'
        ? (currentLinksByItemId.get(item.id) ?? 0) > 0
        : false; // not meaningful for non-evidence items

    // Item completeness
    let isComplete = false;
    if (!isApplicable) {
      isComplete = true; // not applicable → not a gap
    } else if (item.response_type === 'EVIDENCE_REFERENCE') {
      // Step 1C model: BOTH an ANSWERED response row (response_value = NULL)
      // AND at least one ACTIVE_CURRENT evidence link are required.
      //   • The response row records the explicit human compliance action.
      //   • The evidence link records the supporting provenance.
      // Either alone is insufficient. If evidence is later removed the response
      // row is preserved (history), but the evaluator returns incomplete because
      // hasActiveCurrentEvidence becomes false.
      isComplete = hasResponse && hasActiveCurrentEvidence;
    } else if (hasResponse) {
      isComplete = true;
    }

    if (item.is_required && isApplicable && !isComplete) {
      incompleteRequired.push(item.item_code);
    }

    itemReadiness.push({
      config_item_id: item.id,
      item_code: item.item_code,
      area: item.area,
      label: item.label,
      response_type: item.response_type,
      is_required: item.is_required,
      is_applicable: isApplicable,
      has_response: hasResponse,
      response_status: response?.response_status ?? null,
      has_active_current_evidence: item.response_type === 'EVIDENCE_REFERENCE'
        ? hasActiveCurrentEvidence
        : false,
      is_complete: isComplete,
    });
  }

  // ── Area B: decision-maker information completeness ──────────────────────
  // Use the pre-computed information_complete field supplied by the API route
  // (which calls isDecisionMakerInformationComplete). Do NOT re-run the check
  // here — the evaluator receives the already-enriched CpiDecisionMaker objects.
  const activeDms = activeDecisionMakers.filter((dm) => dm.superseded_at === null);
  const completeDms = activeDms.filter((dm) => dm.information_complete);

  const areaBReadiness: CpiAreaBReadiness = {
    total_active: activeDms.length,
    information_complete_count: completeDms.length,
    is_area_b_complete: completeDms.length >= 1,
  };

  // ── Determine overall status ──────────────────────────────────────────────
  let status: CpiReadinessStatus;

  if (totalResponses === 0 && activeDms.length === 0) {
    status = 'PENDING';
  } else if (incompleteRequired.length > 0 || !areaBReadiness.is_area_b_complete) {
    const allIncomplete: string[] = [...incompleteRequired];
    if (!areaBReadiness.is_area_b_complete) {
      allIncomplete.push('AREA_B_DECISION_MAKERS');
    }
    status = 'INFORMATION_INCOMPLETE';
  } else {
    status = 'INFORMATION_COMPLETE';
  }

  return {
    status,
    item_readiness: itemReadiness,
    area_b_readiness: areaBReadiness,
    incomplete_required_items: [
      ...incompleteRequired,
      ...(!areaBReadiness.is_area_b_complete ? ['AREA_B_DECISION_MAKERS'] : []),
    ],
    not_evaluable_reason: null,
  };
}
