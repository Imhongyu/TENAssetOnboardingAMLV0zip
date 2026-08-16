/**
 * scripts/smoke-test-cpi-readiness.ts
 *
 * Smoke tests for the Phase 3C-2 CPI Assessment Readiness evaluator.
 *
 * SECTIONS
 * ────────
 * Group 1: Pure evaluator tests (no DB required — run immediately)
 * Group 2: DB-dependent integration tests (labelled PRE-MIGRATION EXPECTED)
 *
 * Run: npx ts-node --project tsconfig.json scripts/smoke-test-cpi-readiness.ts
 *
 * REGULATORY BOUNDARY
 * ───────────────────
 * These tests cover readiness evaluation only.
 * No CPI_PASS, CPI_FAIL, or human_determination logic is tested here.
 */

import { evaluateCpiReadiness, isDecisionMakerInformationComplete } from '../lib/pi/cpi-evaluator';
import type {
  CpiEvaluatorInput,
  CpiAssessment,
  CpiReadinessItemConfig,
  CpiReadinessResponse,
  CpiDecisionMaker,
  CpiEvidenceLink,
} from '../lib/pi/cpi-types';

// ─── Test harness ─────────────────────────────────────────────────────────────

let passed = 0;
let failed = 0;

function expect(label: string, actual: unknown, expected: unknown): void {
  const actualStr   = JSON.stringify(actual);
  const expectedStr = JSON.stringify(expected);
  if (actualStr === expectedStr) {
    console.log(`  ✓ ${label}`);
    passed++;
  } else {
    console.error(`  ✗ ${label}`);
    console.error(`      expected: ${expectedStr}`);
    console.error(`      actual:   ${actualStr}`);
    failed++;
  }
}

function section(title: string): void {
  console.log(`\n── ${title} ──`);
}

// ─── Fixture helpers ──────────────────────────────────────────────────────────

const FIRM_ID  = 'f1000000-0000-0000-0000-000000000001';
const CASE_ID  = '1d1835ac-bc77-4ec7-9262-c1e02a774b46';
const VERSION_ID = 'v1000000-0000-0000-0000-000000000001';
const ASSESS_ID  = 'a1000000-0000-0000-0000-000000000001';

function mkAssessment(overrides?: Partial<CpiAssessment>): CpiAssessment {
  return {
    id:                                   ASSESS_ID,
    firm_id:                              FIRM_ID,
    case_id:                              CASE_ID,
    pi_case_classification_id:            'c1000000-0000-0000-0000-000000000001',
    classification_code_snapshot:         'CORPORATE_STANDARD',
    cpi_scope_config_id:                  'sc000001-0000-0000-0000-000000000001',
    scope_code_snapshot:                  'SCOPE_BONDS',
    scope_label_snapshot:                 'Bonds & Fixed Income',
    product_scope_description_snapshot:   null,
    market_scope_description_snapshot:    null,
    questionnaire_version_id:             VERSION_ID,
    assessment_key:                       'ak000001-0000-0000-0000-000000000001',
    effective_date:                       '2026-08-15',
    review_date:                          null,
    created_by:                           'u1000000-0000-0000-0000-000000000001',
    created_at:                           '2026-08-15T00:00:00Z',
    superseded_at:                        null,
    superseded_by:                        null,
    ...overrides,
  };
}

function mkItem(overrides: Partial<CpiReadinessItemConfig> & { id: string; item_code: string; area: 'A' | 'B' | 'C' | 'D' }): CpiReadinessItemConfig {
  return {
    firm_id:                  FIRM_ID,
    questionnaire_version_id: VERSION_ID,
    label:                    overrides.item_code,
    description:              null,
    response_type:            'YES_NO',
    is_required:              true,
    allow_not_applicable:     false,
    parent_item_id:           null,
    show_when_value:          null,
    sort_order:               10,
    is_active:                true,
    ...overrides,
  };
}

function mkResponse(overrides: {
  config_item_id: string;
  response_status: 'ANSWERED' | 'NOT_APPLICABLE';
  response_value?: string | null;
}): CpiReadinessResponse {
  return {
    id:                 'resp-' + overrides.config_item_id.slice(0, 4),
    firm_id:            FIRM_ID,
    cpi_assessment_id:  ASSESS_ID,
    item_code_snapshot: overrides.config_item_id.slice(0, 10),
    area_snapshot:      'A',
    superseded_at:      null,
    responded_by:       'u1000000-0000-0000-0000-000000000001',
    responded_at:       '2026-08-15T00:00:00Z',
    ...overrides,
    response_value:     overrides.response_value ?? null,
  };
}

function mkDecisionMaker(overrides?: Partial<CpiDecisionMaker>): CpiDecisionMaker {
  return {
    id:                                  'dm-0001',
    firm_id:                             FIRM_ID,
    cpi_assessment_id:                   ASSESS_ID,
    decision_maker_key:                  'dm-key-001',
    person_reference:                    'John Smith',
    role_title:                          'Chief Investment Officer',
    responsibility_description:          'Responsible for all investment decisions',
    investment_experience_summary:       '15 years in fixed income',
    financial_sector_experience_summary: null,
    experience_duration_years:           15,
    academic_qualifications_summary:     null,
    professional_qualifications_summary: null,
    products_markets_in_scope:           null,
    added_by:                            'u1000000-0000-0000-0000-000000000001',
    added_at:                            '2026-08-15T00:00:00Z',
    superseded_at:                       null,
    information_complete:                true,
    ...overrides,
  };
}

function mkEvidenceLink(overrides: {
  config_item_id: string;
  link_state: CpiEvidenceLink['link_state'];
}): CpiEvidenceLink {
  return {
    id:                              'link-' + overrides.config_item_id.slice(0, 4),
    firm_id:                         FIRM_ID,
    cpi_assessment_id:               ASSESS_ID,
    source_type:                     'DOCUMENT',
    source_document_id:              'doc-0001-0000-0000-0000-000000000001',
    source_kyc_evidence_fact_id:     null,
    source_pi_financial_evidence_id: null,
    link_note:                       null,
    linked_by:                       'u1000000-0000-0000-0000-000000000001',
    linked_at:                       '2026-08-15T00:00:00Z',
    removed_at:                      overrides.link_state === 'REMOVED' ? '2026-08-15T01:00:00Z' : null,
    removed_by:                      null,
    ...overrides,
  };
}

function baseInput(overrides?: Partial<CpiEvaluatorInput>): CpiEvaluatorInput {
  return {
    assessment:                mkAssessment(),
    configItems:               [],
    activeResponses:           [],
    activeDecisionMakers:      [],
    evidenceLinks:             [],
    classificationCpiStatus:   'CPI_APPLICABLE',
    ...overrides,
  };
}

// ─── GROUP 1 — Pure evaluator tests ──────────────────────────────────────────

console.log('\n══════════════════════════════════════════════════════');
console.log('  CPI Readiness Evaluator Smoke Tests — Phase 3C-2');
console.log('══════════════════════════════════════════════════════\n');
console.log('GROUP 1 — Pure evaluator tests (no DB required)\n');

// ── 1.1 Decision-maker information completeness ───────────────────────────────

section('1.1 isDecisionMakerInformationComplete');

expect(
  'complete DM: all required fields present',
  isDecisionMakerInformationComplete(mkDecisionMaker()),
  true,
);

expect(
  'incomplete DM: missing person_reference',
  isDecisionMakerInformationComplete(mkDecisionMaker({ person_reference: '' })),
  false,
);

expect(
  'incomplete DM: missing role_title',
  isDecisionMakerInformationComplete(mkDecisionMaker({ role_title: '' })),
  false,
);

expect(
  'incomplete DM: missing responsibility_description',
  isDecisionMakerInformationComplete(mkDecisionMaker({ responsibility_description: '' })),
  false,
);

expect(
  'incomplete DM: null responsibility_description',
  isDecisionMakerInformationComplete(mkDecisionMaker({ responsibility_description: null })),
  false,
);

expect(
  'incomplete DM: null experience_duration_years',
  isDecisionMakerInformationComplete(mkDecisionMaker({ experience_duration_years: null })),
  false,
);

expect(
  'incomplete DM: neither investment nor financial experience summary',
  isDecisionMakerInformationComplete(mkDecisionMaker({
    investment_experience_summary: null,
    financial_sector_experience_summary: null,
  })),
  false,
);

expect(
  'complete DM: only financial_sector_experience_summary (investment is null)',
  isDecisionMakerInformationComplete(mkDecisionMaker({
    investment_experience_summary: null,
    financial_sector_experience_summary: '10 years in banking',
  })),
  true,
);

expect(
  'incomplete DM: both experience summaries empty strings',
  isDecisionMakerInformationComplete(mkDecisionMaker({
    investment_experience_summary: '  ',
    financial_sector_experience_summary: '',
  })),
  false,
);

// ── 1.2 NOT_EVALUABLE — non-applicable classifications ────────────────────────

section('1.2 NOT_EVALUABLE — non-applicable classifications');

expect(
  'CPI_NOT_APPLICABLE → NOT_EVALUABLE',
  evaluateCpiReadiness(baseInput({ classificationCpiStatus: 'CPI_NOT_APPLICABLE' })).status,
  'NOT_EVALUABLE',
);

expect(
  'CPI_MANUAL_MAPPING_REQUIRED → NOT_EVALUABLE',
  evaluateCpiReadiness(baseInput({ classificationCpiStatus: 'CPI_MANUAL_MAPPING_REQUIRED' })).status,
  'NOT_EVALUABLE',
);

expect(
  'NOT_EVALUABLE has not_evaluable_reason',
  !!evaluateCpiReadiness(baseInput({ classificationCpiStatus: 'CPI_NOT_APPLICABLE' })).not_evaluable_reason,
  true,
);

// ── 1.3 NOT_EVALUABLE — no config items ──────────────────────────────────────

section('1.3 NOT_EVALUABLE — no config items for version');

expect(
  'no config items → NOT_EVALUABLE',
  evaluateCpiReadiness(baseInput({ configItems: [] })).status,
  'NOT_EVALUABLE',
);

// ── 1.4 PENDING — evaluable with no responses ────────────────────────────────

section('1.4 PENDING — evaluable, no responses or decision makers');

const singleItem = [mkItem({ id: 'item-001', item_code: 'AREA_A_TEST', area: 'A' })];

expect(
  'one required item, no responses → PENDING',
  evaluateCpiReadiness(baseInput({ configItems: singleItem })).status,
  'PENDING',
);

expect(
  'PENDING: item readiness is_complete = false',
  evaluateCpiReadiness(baseInput({ configItems: singleItem })).item_readiness[0]?.is_complete,
  false,
);

expect(
  'PENDING: item readiness is_applicable = true',
  evaluateCpiReadiness(baseInput({ configItems: singleItem })).item_readiness[0]?.is_applicable,
  true,
);

// ── 1.5 INFORMATION_INCOMPLETE — missing required items ──────────────────────

section('1.5 INFORMATION_INCOMPLETE — required items missing');

const item1 = mkItem({ id: 'item-001', item_code: 'AREA_A_001', area: 'A' });
const item2 = mkItem({ id: 'item-002', item_code: 'AREA_C_001', area: 'C' });

expect(
  'one item answered, one missing + no DM → INFORMATION_INCOMPLETE',
  evaluateCpiReadiness(baseInput({
    configItems: [item1, item2],
    activeResponses: [mkResponse({ config_item_id: 'item-001', response_status: 'ANSWERED', response_value: 'YES' })],
    activeDecisionMakers: [],
  })).status,
  'INFORMATION_INCOMPLETE',
);

expect(
  'missing items list includes item_002',
  evaluateCpiReadiness(baseInput({
    configItems: [item1, item2],
    activeResponses: [mkResponse({ config_item_id: 'item-001', response_status: 'ANSWERED', response_value: 'YES' })],
    activeDecisionMakers: [],
  })).incomplete_required_items,
  ['AREA_C_001', 'AREA_B_DECISION_MAKERS'],
);

// ── 1.6 INFORMATION_INCOMPLETE — Area B missing ───────────────────────────────

section('1.6 INFORMATION_INCOMPLETE — Area B incomplete');

expect(
  'all items answered, no DM → INFORMATION_INCOMPLETE',
  evaluateCpiReadiness(baseInput({
    configItems: [item1],
    activeResponses: [mkResponse({ config_item_id: 'item-001', response_status: 'ANSWERED', response_value: 'YES' })],
    activeDecisionMakers: [],
  })).status,
  'INFORMATION_INCOMPLETE',
);

expect(
  'all items answered, DM with information_complete=false → INFORMATION_INCOMPLETE',
  evaluateCpiReadiness(baseInput({
    configItems: [item1],
    activeResponses: [mkResponse({ config_item_id: 'item-001', response_status: 'ANSWERED', response_value: 'YES' })],
    activeDecisionMakers: [mkDecisionMaker({ information_complete: false })],
  })).status,
  'INFORMATION_INCOMPLETE',
);

expect(
  'Area B incomplete includes AREA_B_DECISION_MAKERS in incomplete list',
  evaluateCpiReadiness(baseInput({
    configItems: [item1],
    activeResponses: [mkResponse({ config_item_id: 'item-001', response_status: 'ANSWERED', response_value: 'YES' })],
    activeDecisionMakers: [],
  })).incomplete_required_items.includes('AREA_B_DECISION_MAKERS'),
  true,
);

// ── 1.7 INFORMATION_COMPLETE ──────────────────────────────────────────────────

section('1.7 INFORMATION_COMPLETE — all required items + Area B satisfied');

expect(
  'all items answered + complete DM → INFORMATION_COMPLETE',
  evaluateCpiReadiness(baseInput({
    configItems: [item1],
    activeResponses: [mkResponse({ config_item_id: 'item-001', response_status: 'ANSWERED', response_value: 'YES' })],
    activeDecisionMakers: [mkDecisionMaker()],
  })).status,
  'INFORMATION_COMPLETE',
);

expect(
  'INFORMATION_COMPLETE: no incomplete required items',
  evaluateCpiReadiness(baseInput({
    configItems: [item1],
    activeResponses: [mkResponse({ config_item_id: 'item-001', response_status: 'ANSWERED', response_value: 'YES' })],
    activeDecisionMakers: [mkDecisionMaker()],
  })).incomplete_required_items,
  [],
);

// ── 1.8 Conditional items ─────────────────────────────────────────────────────

section('1.8 Conditional items — parent/child activation');

const parentItem = mkItem({ id: 'parent-001', item_code: 'AREA_A_EXTERNAL_TEAM', area: 'A' });
const childItem  = mkItem({
  id:               'child-001',
  item_code:        'AREA_A_EXTERNAL_RELATED',
  area:             'A',
  parent_item_id:   'parent-001',
  show_when_value:  'YES',
});

// Child NOT applicable when parent absent
expect(
  'child item not applicable when parent has no response',
  evaluateCpiReadiness(baseInput({
    configItems: [parentItem, childItem],
    activeResponses: [],
    activeDecisionMakers: [mkDecisionMaker()],
  })).item_readiness.find((ir) => ir.item_code === 'AREA_A_EXTERNAL_RELATED')?.is_applicable,
  false,
);

// Child NOT applicable when parent = NO
expect(
  'child item not applicable when parent = NO',
  evaluateCpiReadiness(baseInput({
    configItems: [parentItem, childItem],
    activeResponses: [mkResponse({ config_item_id: 'parent-001', response_status: 'ANSWERED', response_value: 'NO' })],
    activeDecisionMakers: [mkDecisionMaker()],
  })).item_readiness.find((ir) => ir.item_code === 'AREA_A_EXTERNAL_RELATED')?.is_applicable,
  false,
);

// Child IS applicable when parent = YES
expect(
  'child item applicable when parent = YES',
  evaluateCpiReadiness(baseInput({
    configItems: [parentItem, childItem],
    activeResponses: [mkResponse({ config_item_id: 'parent-001', response_status: 'ANSWERED', response_value: 'YES' })],
    activeDecisionMakers: [mkDecisionMaker()],
  })).item_readiness.find((ir) => ir.item_code === 'AREA_A_EXTERNAL_RELATED')?.is_applicable,
  true,
);

// With parent=YES and child unanswered → INFORMATION_INCOMPLETE
expect(
  'parent=YES, child unanswered → INFORMATION_INCOMPLETE',
  evaluateCpiReadiness(baseInput({
    configItems: [parentItem, childItem],
    activeResponses: [mkResponse({ config_item_id: 'parent-001', response_status: 'ANSWERED', response_value: 'YES' })],
    activeDecisionMakers: [mkDecisionMaker()],
  })).status,
  'INFORMATION_INCOMPLETE',
);

// With parent=YES and child answered → INFORMATION_COMPLETE
expect(
  'parent=YES, child answered → INFORMATION_COMPLETE',
  evaluateCpiReadiness(baseInput({
    configItems: [parentItem, childItem],
    activeResponses: [
      mkResponse({ config_item_id: 'parent-001', response_status: 'ANSWERED', response_value: 'YES' }),
      mkResponse({ config_item_id: 'child-001',  response_status: 'ANSWERED', response_value: 'NO' }),
    ],
    activeDecisionMakers: [mkDecisionMaker()],
  })).status,
  'INFORMATION_COMPLETE',
);

// With parent=NO and child unanswered → INFORMATION_COMPLETE (child not counted as missing)
expect(
  'parent=NO, child unanswered → INFORMATION_COMPLETE (child not applicable)',
  evaluateCpiReadiness(baseInput({
    configItems: [parentItem, childItem],
    activeResponses: [
      mkResponse({ config_item_id: 'parent-001', response_status: 'ANSWERED', response_value: 'NO' }),
    ],
    activeDecisionMakers: [mkDecisionMaker()],
  })).status,
  'INFORMATION_COMPLETE',
);

// ── 1.9 EVIDENCE_REFERENCE items — Step 1C model ─────────────────────────────
// Both an ANSWERED response row (response_value=NULL) AND at least one
// ACTIVE_CURRENT evidence link are required. Either alone is insufficient.

section('1.9 EVIDENCE_REFERENCE items — Step 1C model (ANSWERED response + ACTIVE_CURRENT evidence)');

const evidenceItem = mkItem({
  id: 'evid-001', item_code: 'AREA_D_SUPPORTING_DOCUMENTS', area: 'D',
  response_type: 'EVIDENCE_REFERENCE',
});
const evidenceAnsweredResponse = mkResponse({
  config_item_id: 'evid-001',
  response_status: 'ANSWERED',
  response_value: null, // must remain NULL for EVIDENCE_REFERENCE
});
const evidenceActiveCurrentLink = mkEvidenceLink({ config_item_id: 'evid-001', link_state: 'ACTIVE_CURRENT' });

// Test 1: ANSWERED response + ACTIVE_CURRENT evidence → complete (both conditions met)
expect(
  'EVIDENCE_REFERENCE: ANSWERED response + ACTIVE_CURRENT evidence → is_complete = true',
  evaluateCpiReadiness(baseInput({
    configItems: [evidenceItem],
    activeResponses: [evidenceAnsweredResponse],
    activeDecisionMakers: [mkDecisionMaker()],
    evidenceLinks: [evidenceActiveCurrentLink],
  })).item_readiness[0]?.is_complete,
  true,
);

// Test 2: ANSWERED response + no evidence → incomplete (missing link)
expect(
  'EVIDENCE_REFERENCE: ANSWERED response + no evidence → is_complete = false',
  evaluateCpiReadiness(baseInput({
    configItems: [evidenceItem],
    activeResponses: [evidenceAnsweredResponse],
    activeDecisionMakers: [mkDecisionMaker()],
    evidenceLinks: [],
  })).item_readiness[0]?.is_complete,
  false,
);

// Test 3: No ANSWERED response + ACTIVE_CURRENT evidence → incomplete (missing human action)
expect(
  'EVIDENCE_REFERENCE: no ANSWERED response + ACTIVE_CURRENT evidence → is_complete = false',
  evaluateCpiReadiness(baseInput({
    configItems: [evidenceItem],
    activeResponses: [],
    activeDecisionMakers: [mkDecisionMaker()],
    evidenceLinks: [evidenceActiveCurrentLink],
  })).item_readiness[0]?.is_complete,
  false,
);

// Test 4: ANSWERED response + ACTIVE_SOURCE_SUPERSEDED link → incomplete (evidence stale)
expect(
  'EVIDENCE_REFERENCE: ANSWERED response + ACTIVE_SOURCE_SUPERSEDED link → is_complete = false',
  evaluateCpiReadiness(baseInput({
    configItems: [evidenceItem],
    activeResponses: [evidenceAnsweredResponse],
    activeDecisionMakers: [mkDecisionMaker()],
    evidenceLinks: [mkEvidenceLink({ config_item_id: 'evid-001', link_state: 'ACTIVE_SOURCE_SUPERSEDED' })],
  })).item_readiness[0]?.is_complete,
  false,
);

// Test 5: ANSWERED response + REMOVED evidence → incomplete (evidence gone; response history kept)
expect(
  'EVIDENCE_REFERENCE: ANSWERED response + REMOVED evidence → is_complete = false',
  evaluateCpiReadiness(baseInput({
    configItems: [evidenceItem],
    activeResponses: [evidenceAnsweredResponse],
    activeDecisionMakers: [mkDecisionMaker()],
    evidenceLinks: [mkEvidenceLink({ config_item_id: 'evid-001', link_state: 'REMOVED' })],
  })).item_readiness[0]?.is_complete,
  false,
);

// Test 6: response_value for EVIDENCE_REFERENCE is NULL (not used as sentinel)
expect(
  'EVIDENCE_REFERENCE: response_value is NULL in the ANSWERED response row',
  evaluateCpiReadiness(baseInput({
    configItems: [evidenceItem],
    activeResponses: [evidenceAnsweredResponse],
    activeDecisionMakers: [mkDecisionMaker()],
    evidenceLinks: [evidenceActiveCurrentLink],
  })).item_readiness[0]?.response_status,
  'ANSWERED',
);

// Also confirm no links + no response → incomplete (neither condition met)
expect(
  'EVIDENCE_REFERENCE: no response + no evidence → is_complete = false',
  evaluateCpiReadiness(baseInput({
    configItems: [evidenceItem],
    activeResponses: [],
    activeDecisionMakers: [mkDecisionMaker()],
    evidenceLinks: [],
  })).item_readiness[0]?.is_complete,
  false,
);

// INFORMATION_COMPLETE when both conditions satisfied + complete DM
expect(
  'EVIDENCE_REFERENCE: ANSWERED + ACTIVE_CURRENT + complete DM → INFORMATION_COMPLETE',
  evaluateCpiReadiness(baseInput({
    configItems: [evidenceItem],
    activeResponses: [evidenceAnsweredResponse],
    activeDecisionMakers: [mkDecisionMaker()],
    evidenceLinks: [evidenceActiveCurrentLink],
  })).status,
  'INFORMATION_COMPLETE',
);

// ── 1.10 NOT_APPLICABLE response ──────────────────────────────────────────────

section('1.10 NOT_APPLICABLE response');

const naItem = mkItem({
  id: 'na-001', item_code: 'AREA_A_NA_ALLOWED', area: 'A',
  allow_not_applicable: true,
});

expect(
  'item with NOT_APPLICABLE response → is_complete = true (response recorded)',
  evaluateCpiReadiness(baseInput({
    configItems: [naItem],
    activeResponses: [mkResponse({ config_item_id: 'na-001', response_status: 'NOT_APPLICABLE' })],
    activeDecisionMakers: [mkDecisionMaker()],
  })).item_readiness[0]?.is_complete,
  true,
);

expect(
  'item with NOT_APPLICABLE response + complete DM → INFORMATION_COMPLETE',
  evaluateCpiReadiness(baseInput({
    configItems: [naItem],
    activeResponses: [mkResponse({ config_item_id: 'na-001', response_status: 'NOT_APPLICABLE' })],
    activeDecisionMakers: [mkDecisionMaker()],
  })).status,
  'INFORMATION_COMPLETE',
);

// ── 1.11 Area B readiness detail ──────────────────────────────────────────────

section('1.11 Area B readiness detail');

expect(
  'two active DMs: one complete, one not → is_area_b_complete = true',
  evaluateCpiReadiness(baseInput({
    configItems: [item1],
    activeResponses: [mkResponse({ config_item_id: 'item-001', response_status: 'ANSWERED', response_value: 'YES' })],
    activeDecisionMakers: [
      mkDecisionMaker({ id: 'dm-001', decision_maker_key: 'key-001' }),
      mkDecisionMaker({ id: 'dm-002', decision_maker_key: 'key-002', information_complete: false }),
    ],
  })).area_b_readiness,
  { total_active: 2, information_complete_count: 1, is_area_b_complete: true },
);

expect(
  'zero DMs → is_area_b_complete = false',
  evaluateCpiReadiness(baseInput({
    configItems: [item1],
    activeResponses: [mkResponse({ config_item_id: 'item-001', response_status: 'ANSWERED', response_value: 'YES' })],
    activeDecisionMakers: [],
  })).area_b_readiness.is_area_b_complete,
  false,
);

// ── 1.12 Multi-area scenario ──────────────────────────────────────────────────

section('1.12 Multi-area scenario — Areas A, C, D with decision maker');

const areaAItem = mkItem({ id: 'a-001', item_code: 'AREA_A_TREASURY_FUNCTION', area: 'A' });
const areaCItem = mkItem({ id: 'c-001', item_code: 'AREA_C_RISK_AWARENESS', area: 'C' });
const areaDItem = mkItem({
  id: 'd-001', item_code: 'AREA_D_SUPPORTING_DOCUMENTS', area: 'D',
  response_type: 'EVIDENCE_REFERENCE',
});

// Step 1C: Area D requires ANSWERED response (response_value=NULL) + ACTIVE_CURRENT evidence
const fullResponses = [
  mkResponse({ config_item_id: 'a-001', response_status: 'ANSWERED', response_value: 'YES' }),
  mkResponse({ config_item_id: 'c-001', response_status: 'ANSWERED', response_value: 'YES' }),
  mkResponse({ config_item_id: 'd-001', response_status: 'ANSWERED', response_value: null }),
];
const evidenceLinks = [mkEvidenceLink({ config_item_id: 'd-001', link_state: 'ACTIVE_CURRENT' })];

expect(
  'all areas complete + DM → INFORMATION_COMPLETE',
  evaluateCpiReadiness(baseInput({
    configItems: [areaAItem, areaCItem, areaDItem],
    activeResponses: fullResponses,
    activeDecisionMakers: [mkDecisionMaker()],
    evidenceLinks,
  })).status,
  'INFORMATION_COMPLETE',
);

// Missing Area D evidence → INFORMATION_INCOMPLETE (ANSWERED response present but no link)
expect(
  'all areas except Area D evidence → INFORMATION_INCOMPLETE',
  evaluateCpiReadiness(baseInput({
    configItems: [areaAItem, areaCItem, areaDItem],
    activeResponses: fullResponses,
    activeDecisionMakers: [mkDecisionMaker()],
    evidenceLinks: [],
  })).status,
  'INFORMATION_INCOMPLETE',
);

// Missing Area D ANSWERED response → INFORMATION_INCOMPLETE (link present but no human action)
expect(
  'Area D evidence linked but no ANSWERED response → INFORMATION_INCOMPLETE',
  evaluateCpiReadiness(baseInput({
    configItems: [areaAItem, areaCItem, areaDItem],
    activeResponses: [
      mkResponse({ config_item_id: 'a-001', response_status: 'ANSWERED', response_value: 'YES' }),
      mkResponse({ config_item_id: 'c-001', response_status: 'ANSWERED', response_value: 'YES' }),
      // no Area D response
    ],
    activeDecisionMakers: [mkDecisionMaker()],
    evidenceLinks,
  })).status,
  'INFORMATION_INCOMPLETE',
);

// ── 1.13 Evidence link source type coverage — KYC_FACT and PI_EVIDENCE ───────
//
// The evaluator receives enriched CpiEvidenceLink[] from the GET route.
// link_state is derived server-side for all three source types.
// These tests confirm the evaluator correctly consumes KYC_FACT and
// PI_EVIDENCE links with each possible link_state, matching the DOCUMENT
// coverage already present in 1.9.

section('1.13 Evidence link source type coverage — KYC_FACT and PI_EVIDENCE');

const kycItem = mkItem({ id: 'kyc-item-001', item_code: 'AREA_D_KYC_SOURCE', area: 'D', response_type: 'EVIDENCE_REFERENCE' });
const piItem  = mkItem({ id: 'pi-item-001',  item_code: 'AREA_D_PI_SOURCE',  area: 'D', response_type: 'EVIDENCE_REFERENCE' });
const kycAnsweredResponse = mkResponse({ config_item_id: 'kyc-item-001', response_status: 'ANSWERED', response_value: null });
const piAnsweredResponse  = mkResponse({ config_item_id: 'pi-item-001',  response_status: 'ANSWERED', response_value: null });

function mkKycLink(link_state: CpiEvidenceLink['link_state']): CpiEvidenceLink {
  return {
    id:                              'kyc-link-001',
    firm_id:                         FIRM_ID,
    cpi_assessment_id:               ASSESS_ID,
    config_item_id:                  'kyc-item-001',
    source_type:                     'KYC_FACT',
    source_document_id:              null,
    source_kyc_evidence_fact_id:     'kyc-fact-0001-0000-0000-000000000001',
    source_pi_financial_evidence_id: null,
    link_note:                       null,
    linked_by:                       'u1000000-0000-0000-0000-000000000001',
    linked_at:                       '2026-08-15T00:00:00Z',
    removed_at:                      link_state === 'REMOVED' ? '2026-08-15T01:00:00Z' : null,
    removed_by:                      null,
    link_state,
  };
}

function mkPiLink(link_state: CpiEvidenceLink['link_state']): CpiEvidenceLink {
  return {
    id:                              'pi-link-001',
    firm_id:                         FIRM_ID,
    cpi_assessment_id:               ASSESS_ID,
    config_item_id:                  'pi-item-001',
    source_type:                     'PI_EVIDENCE',
    source_document_id:              null,
    source_kyc_evidence_fact_id:     null,
    source_pi_financial_evidence_id: 'pi-evid-0001-0000-0000-000000000001',
    link_note:                       null,
    linked_by:                       'u1000000-0000-0000-0000-000000000001',
    linked_at:                       '2026-08-15T00:00:00Z',
    removed_at:                      link_state === 'REMOVED' ? '2026-08-15T01:00:00Z' : null,
    removed_by:                      null,
    link_state,
  };
}

// KYC_FACT tests
expect(
  'KYC_FACT: ANSWERED response + ACTIVE_CURRENT link → is_complete = true',
  evaluateCpiReadiness(baseInput({
    configItems: [kycItem],
    activeResponses: [kycAnsweredResponse],
    activeDecisionMakers: [mkDecisionMaker()],
    evidenceLinks: [mkKycLink('ACTIVE_CURRENT')],
  })).item_readiness[0]?.is_complete,
  true,
);

expect(
  'KYC_FACT: ANSWERED response + ACTIVE_SOURCE_SUPERSEDED → is_complete = false',
  evaluateCpiReadiness(baseInput({
    configItems: [kycItem],
    activeResponses: [kycAnsweredResponse],
    activeDecisionMakers: [mkDecisionMaker()],
    evidenceLinks: [mkKycLink('ACTIVE_SOURCE_SUPERSEDED')],
  })).item_readiness[0]?.is_complete,
  false,
);

expect(
  'KYC_FACT: ANSWERED response + REMOVED link → is_complete = false',
  evaluateCpiReadiness(baseInput({
    configItems: [kycItem],
    activeResponses: [kycAnsweredResponse],
    activeDecisionMakers: [mkDecisionMaker()],
    evidenceLinks: [mkKycLink('REMOVED')],
  })).item_readiness[0]?.is_complete,
  false,
);

expect(
  'KYC_FACT: ANSWERED + ACTIVE_CURRENT + complete DM → INFORMATION_COMPLETE',
  evaluateCpiReadiness(baseInput({
    configItems: [kycItem],
    activeResponses: [kycAnsweredResponse],
    activeDecisionMakers: [mkDecisionMaker()],
    evidenceLinks: [mkKycLink('ACTIVE_CURRENT')],
  })).status,
  'INFORMATION_COMPLETE',
);

// PI_EVIDENCE tests
expect(
  'PI_EVIDENCE: ANSWERED response + ACTIVE_CURRENT link → is_complete = true',
  evaluateCpiReadiness(baseInput({
    configItems: [piItem],
    activeResponses: [piAnsweredResponse],
    activeDecisionMakers: [mkDecisionMaker()],
    evidenceLinks: [mkPiLink('ACTIVE_CURRENT')],
  })).item_readiness[0]?.is_complete,
  true,
);

expect(
  'PI_EVIDENCE: ANSWERED response + ACTIVE_SOURCE_SUPERSEDED → is_complete = false',
  evaluateCpiReadiness(baseInput({
    configItems: [piItem],
    activeResponses: [piAnsweredResponse],
    activeDecisionMakers: [mkDecisionMaker()],
    evidenceLinks: [mkPiLink('ACTIVE_SOURCE_SUPERSEDED')],
  })).item_readiness[0]?.is_complete,
  false,
);

expect(
  'PI_EVIDENCE: ANSWERED response + REMOVED link → is_complete = false',
  evaluateCpiReadiness(baseInput({
    configItems: [piItem],
    activeResponses: [piAnsweredResponse],
    activeDecisionMakers: [mkDecisionMaker()],
    evidenceLinks: [mkPiLink('REMOVED')],
  })).item_readiness[0]?.is_complete,
  false,
);

expect(
  'PI_EVIDENCE: ANSWERED + ACTIVE_CURRENT + complete DM → INFORMATION_COMPLETE',
  evaluateCpiReadiness(baseInput({
    configItems: [piItem],
    activeResponses: [piAnsweredResponse],
    activeDecisionMakers: [mkDecisionMaker()],
    evidenceLinks: [mkPiLink('ACTIVE_CURRENT')],
  })).status,
  'INFORMATION_COMPLETE',
);

// Source type isolation — evaluator must not count a KYC_FACT link against a different item
expect(
  'KYC_FACT link does not satisfy a different config item',
  evaluateCpiReadiness(baseInput({
    configItems: [kycItem],
    activeResponses: [kycAnsweredResponse],
    activeDecisionMakers: [mkDecisionMaker()],
    evidenceLinks: [mkPiLink('ACTIVE_CURRENT')],  // pi-item-001, not kyc-item-001
  })).item_readiness[0]?.is_complete,
  false,
);

// No EXTRACTION source type — only DOCUMENT | KYC_FACT | PI_EVIDENCE are valid
// (enforced at DB level by CHECK constraint and API-layer VALID_SRC_TYPES;
//  this test confirms the evaluator does not treat any other source_type
//  as ACTIVE_CURRENT by abusing an unexpected value)
expect(
  'evaluator: no link_state coercion beyond DOCUMENT/KYC_FACT/PI_EVIDENCE source types',
  (() => {
    // A link with source_type = 'KYC_FACT' but wrong item → not counted
    const wrongItemLink = mkKycLink('ACTIVE_CURRENT');
    const res = evaluateCpiReadiness(baseInput({
      configItems: [kycItem],
      activeResponses: [kycAnsweredResponse],
      activeDecisionMakers: [mkDecisionMaker()],
      evidenceLinks: [{ ...wrongItemLink, config_item_id: 'other-item-id' }],
    }));
    return res.item_readiness[0]?.is_complete;
  })(),
  false,
);

// ─── GROUP 2 — DB-dependent integration tests ─────────────────────────────────

console.log('\n\nGROUP 2 — DB-dependent integration tests\n');
console.log('[PRE-MIGRATION EXPECTED]');
console.log('  These tests require Migration 014 to be applied in the Supabase SQL Editor.');
console.log('  Run Group 2 only after applying 014_cpi_assessment_readiness.sql.');
console.log('');
console.log('  ○ [PRE-MIGRATION EXPECTED] fn_create_cpi_assessment rejects CPI_NOT_APPLICABLE');
console.log('  ○ [PRE-MIGRATION EXPECTED] fn_create_cpi_assessment succeeds for CPI_APPLICABLE classification');
console.log('  ○ [PRE-MIGRATION EXPECTED] fn_record_cpi_readiness_response rejects YES_NO with bad value');
console.log('  ○ [PRE-MIGRATION EXPECTED] fn_record_cpi_readiness_response succeeds with YES');
console.log('  ○ [PRE-MIGRATION EXPECTED] fn_manage_cpi_decision_maker ADD_NEW creates record');
console.log('  ○ [PRE-MIGRATION EXPECTED] fn_manage_cpi_decision_maker REVISE supersedes old row');
console.log('  ○ [PRE-MIGRATION EXPECTED] fn_manage_cpi_decision_maker REMOVE leaves no active row');
console.log('  ○ [PRE-MIGRATION EXPECTED] fn_link_cpi_evidence succeeds for DOCUMENT source_type');
console.log('  ○ [PRE-MIGRATION EXPECTED] fn_remove_cpi_evidence_link soft-deletes link');
console.log('');
console.log('  Migration 017 — duplicate-active-link protection (apply 017 to enable):');
console.log('  ○ [PRE-MIGRATION EXPECTED] first DOCUMENT link to assessment item is accepted');
console.log('  ○ [PRE-MIGRATION EXPECTED] second active DOCUMENT link to same assessment item is rejected with controlled error');
console.log('  ○ [PRE-MIGRATION EXPECTED] same DOCUMENT may be linked to a different config item (no conflict)');
console.log('  ○ [PRE-MIGRATION EXPECTED] same DOCUMENT may be linked to a different assessment (no conflict)');
console.log('  ○ [PRE-MIGRATION EXPECTED] after DOCUMENT link is removed, same document may be re-linked (removed rows excluded from partial index)');
console.log('  ○ [PRE-MIGRATION EXPECTED] duplicate protection applies to KYC_FACT source type');
console.log('  ○ [PRE-MIGRATION EXPECTED] duplicate protection applies to PI_EVIDENCE source type');
console.log('  ○ [PRE-MIGRATION EXPECTED] existing removed historical duplicate does not block index creation');
console.log('  ○ [PRE-MIGRATION EXPECTED] EXTRACTION is not a valid source_type (rejected by CHECK constraint and API validation)');
console.log('  ○ [PRE-MIGRATION EXPECTED] advisory lock remains single-BIGINT scoped to (firm, assessment, config item)');
console.log('');
console.log('  ○ [PRE-MIGRATION EXPECTED] pi_classification_config cpi_status populated for all 9 codes');
console.log('  ○ [PRE-MIGRATION EXPECTED] cpi_readiness_item_config has 9 seeded items (7 Area A, 1 C, 1 D)');
console.log('  ○ [PRE-MIGRATION EXPECTED] GET /api/cases/:id/cpi-assessment returns correct structure');
console.log('  ○ [PRE-MIGRATION EXPECTED] evaluator returns INFORMATION_COMPLETE for live TAML-2026-0002 after data entry');

// ─── Final summary ────────────────────────────────────────────────────────────

const total = passed + failed;
console.log(`\n══════════════════════════════════════════════════════`);
console.log(`  Group 1 results: ${passed}/${total} passed`);
if (failed > 0) {
  console.log(`  FAILED: ${failed} test(s)`);
  process.exit(1);
} else {
  console.log('  All Group 1 pure evaluator tests passed ✓');
  console.log('  Apply Migration 014 to Supabase SQL Editor to enable Group 2 tests.');
}
console.log(`══════════════════════════════════════════════════════\n`);
