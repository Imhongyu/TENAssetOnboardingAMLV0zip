/**
 * scripts/smoke-test-pi-monetary.ts
 *
 * Phase 3C-1 smoke test for the PI monetary threshold evaluator.
 *
 * USAGE
 * ─────
 * npx tsx scripts/smoke-test-pi-monetary.ts
 *
 * Two test categories:
 *   PASS               — pure evaluator tests (no DB required; run now)
 *   PRE-MIGRATION EXPECTED — tests that depend on Migration 012 being applied
 *
 * PRE-MIGRATION EXPECTED results are NOT failures. They are documented
 * expected behaviours that will become testable after the migration is applied
 * and DB-dependent integration tests are connected.
 *
 * Exit code: 0 if all PASS tests pass; non-zero on any PASS test failure.
 */

import { evaluatePiMonetary } from '../lib/pi/monetary';
import type {
  PiEvaluatorInput,
  PiCaseClassification,
  PiFinancialEvidence,
  PiEligibilityAssessment,
  PiFxConversion,
  PiThreshold,
  PiEvidencePolicy,
  CorporatePiMonetaryResult,
  IndividualPiMonetaryResult,
} from '../lib/pi/types';

// ─── Test harness ─────────────────────────────────────────────────────────────

let passed = 0;
let failed = 0;
let preMigration = 0;

function test(label: string, fn: () => void): void {
  try {
    fn();
    console.log(`  ✓  ${label}`);
    passed++;
  } catch (err) {
    console.error(`  ✗  ${label}`);
    console.error(`       ${err instanceof Error ? err.message : String(err)}`);
    failed++;
  }
}

function preMigrationTest(label: string): void {
  console.log(`  ○  [PRE-MIGRATION EXPECTED] ${label}`);
  preMigration++;
}

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(`Assertion failed: ${message}`);
}

function assertEqual<T>(actual: T, expected: T, label?: string): void {
  if (actual !== expected) {
    throw new Error(
      `${label ? label + ': ' : ''}expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
    );
  }
}

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const ASSESSMENT_DATE = '2026-08-15'; // deterministic for all tests

const BASE_POLICY: PiEvidencePolicy = {
  max_evidence_age_months: 6,
  max_evidence_age_mode:   'ROLLING_CALENDAR_MONTHS',
  multi_statement_same_calendar_month: true,
};

const BASE_THRESHOLDS: PiThreshold[] = [
  { client_tier: 'INDIVIDUAL', test_route: 'PORTFOLIO',    threshold_hkd: 8_000_000 },
  { client_tier: 'CORPORATE',  test_route: 'PORTFOLIO',    threshold_hkd: 8_000_000 },
  { client_tier: 'CORPORATE',  test_route: 'TOTAL_ASSETS', threshold_hkd: 40_000_000 },
];

function makeClassification(code: string): PiCaseClassification {
  return {
    id:                  'clf-001',
    classification_code: code as PiCaseClassification['classification_code'],
    label:               code,
    pi_tier:             code.startsWith('INDIVIDUAL') ? 'INDIVIDUAL'
                       : code === 'INSTITUTIONAL_PI'   ? 'INSTITUTIONAL'
                       : 'CORPORATE',
    selected_by:         'user-001',
    selected_at:         '2026-08-01T00:00:00Z',
    note:                null,
  };
}

function makeEvidence(
  overrides: Partial<PiFinancialEvidence> & {
    id: string;
    metric_type: PiFinancialEvidence['metric_type'];
    original_amount: number;
    original_currency: string;
    as_of_date: string;
    source_extraction_id: string;
  },
): PiFinancialEvidence {
  return {
    firm_id:                 'firm-001',
    case_id:                 'case-001',
    source_document_id:      `doc-${overrides.id}`,
    source_amount_field_id:  `fld-amt-${overrides.id}`,
    source_currency_field_id: `fld-ccy-${overrides.id}`,
    source_date_field_id:    `fld-dt-${overrides.id}`,
    created_at:              '2026-08-10T00:00:00Z',
    evidence_state:          'CURRENT',
    ...overrides,
  };
}

function makeEligibility(
  evidenceId: string,
  isQualifying: boolean,
  basis = 'Test basis',
): PiEligibilityAssessment {
  return {
    id:                       `ea-${evidenceId}`,
    firm_id:                  'firm-001',
    pi_financial_evidence_id: evidenceId,
    is_qualifying:             isQualifying,
    eligibility_basis:        basis,
    assessed_by:              'user-001',
    assessed_at:              '2026-08-10T00:00:00Z',
  };
}

function makeInput(overrides: Partial<PiEvaluatorInput> = {}): PiEvaluatorInput {
  return {
    classification:         null,
    allEvidence:            [],
    eligibilityAssessments: {},
    fxConversions:          {},
    thresholds:             BASE_THRESHOLDS,
    policy:                 BASE_POLICY,
    assessmentDate:         ASSESSMENT_DATE,
    ...overrides,
  };
}

// ─── Test suites ──────────────────────────────────────────────────────────────

console.log('\n━━━ PHASE 3C-1 SMOKE TESTS — PI Monetary Evaluator ━━━\n');

// ── Classification routing ────────────────────────────────────────────────────
console.log('▸ Classification routing\n');

test('45. No classification → CLASSIFICATION_REQUIRED', () => {
  const result = evaluatePiMonetary(makeInput({ classification: null })) as { status: string };
  assertEqual(result.status, 'CLASSIFICATION_REQUIRED');
});

test('48. INSTITUTIONAL_PI → INSTITUTIONAL_REVIEW_REQUIRED', () => {
  const result = evaluatePiMonetary(makeInput({
    classification: makeClassification('INSTITUTIONAL_PI'),
  })) as { status: string };
  assertEqual(result.status, 'INSTITUTIONAL_REVIEW_REQUIRED');
});

test('49. PARTNERSHIP → MANUAL_ROUTE_REQUIRED', () => {
  const result = evaluatePiMonetary(makeInput({
    classification: makeClassification('PARTNERSHIP'),
  })) as { status: string };
  assertEqual(result.status, 'MANUAL_ROUTE_REQUIRED');
});

test('49b. TRUST_CORPORATION → MANUAL_ROUTE_REQUIRED', () => {
  const result = evaluatePiMonetary(makeInput({
    classification: makeClassification('TRUST_CORPORATION'),
  })) as { status: string };
  assertEqual(result.status, 'MANUAL_ROUTE_REQUIRED');
});

test('49c. INVESTMENT_HOLDING_CORP → MANUAL_ROUTE_REQUIRED', () => {
  const result = evaluatePiMonetary(makeInput({
    classification: makeClassification('INVESTMENT_HOLDING_CORP'),
  })) as { status: string };
  assertEqual(result.status, 'MANUAL_ROUTE_REQUIRED');
});

test('46. INDIVIDUAL_SOLE → PORTFOLIO evaluator (route label)', () => {
  const ev = makeEvidence({
    id: 'ev1', metric_type: 'PORTFOLIO_VALUE',
    original_amount: 10_000_000, original_currency: 'HKD', as_of_date: '2026-07-01',
    source_extraction_id: 'ext-001',
  });
  const result = evaluatePiMonetary(makeInput({
    classification: makeClassification('INDIVIDUAL_SOLE'),
    allEvidence: [ev],
    eligibilityAssessments: { 'ev1': makeEligibility('ev1', true) },
  })) as IndividualPiMonetaryResult;
  assertEqual(result.route, 'INDIVIDUAL_PORTFOLIO');
});

test('47. CORPORATE_STANDARD → produces route_a and route_b', () => {
  const result = evaluatePiMonetary(makeInput({
    classification: makeClassification('CORPORATE_STANDARD'),
  })) as CorporatePiMonetaryResult;
  assert('route_a' in result && 'route_b' in result, 'Has route_a and route_b');
  assertEqual(result.route_a.route, 'CORPORATE_ROUTE_A');
  assertEqual(result.route_b.route, 'CORPORATE_ROUTE_B');
});

// ── Age policy ────────────────────────────────────────────────────────────────
console.log('\n▸ Age policy (ROLLING_CALENDAR_MONTHS)\n');

// assessmentDate = 2026-08-15 → cutoff = 2026-02-15
test('51. Evidence exactly at cutoff (2026-02-15) → not stale', () => {
  const ev = makeEvidence({
    id: 'ev-cutoff', metric_type: 'PORTFOLIO_VALUE',
    original_amount: 10_000_000, original_currency: 'HKD', as_of_date: '2026-02-15',
    source_extraction_id: 'ext-002',
  });
  const result = evaluatePiMonetary(makeInput({
    classification: makeClassification('INDIVIDUAL_SOLE'),
    allEvidence: [ev],
    eligibilityAssessments: { 'ev-cutoff': makeEligibility('ev-cutoff', true) },
  })) as IndividualPiMonetaryResult;
  assertEqual(result.status, 'THRESHOLD_SUPPORTED', 'Status at exact cutoff');
});

test('52. Evidence one day before cutoff (2026-02-14) → STALE_UNDER_FIRM_POLICY', () => {
  const ev = makeEvidence({
    id: 'ev-stale', metric_type: 'PORTFOLIO_VALUE',
    original_amount: 10_000_000, original_currency: 'HKD', as_of_date: '2026-02-14',
    source_extraction_id: 'ext-003',
  });
  const result = evaluatePiMonetary(makeInput({
    classification: makeClassification('INDIVIDUAL_SOLE'),
    allEvidence: [ev],
    eligibilityAssessments: { 'ev-stale': makeEligibility('ev-stale', true) },
  })) as IndividualPiMonetaryResult;
  assertEqual(result.status, 'STALE_UNDER_FIRM_POLICY', 'Status one day before cutoff');
});

// ── Same calendar month ────────────────────────────────────────────────────────
console.log('\n▸ Multi-statement calendar-month policy\n');

test('53. Two statements same YYYY-MM → THRESHOLD_SUPPORTED', () => {
  const ev1 = makeEvidence({
    id: 'ev-m1', metric_type: 'PORTFOLIO_VALUE',
    original_amount: 5_000_000, original_currency: 'HKD', as_of_date: '2026-07-01',
    source_extraction_id: 'ext-004',
  });
  const ev2 = makeEvidence({
    id: 'ev-m2', metric_type: 'CASH_BALANCE',
    original_amount: 4_000_000, original_currency: 'HKD', as_of_date: '2026-07-31',
    source_extraction_id: 'ext-005',
  });
  const result = evaluatePiMonetary(makeInput({
    classification: makeClassification('INDIVIDUAL_SOLE'),
    allEvidence: [ev1, ev2],
    eligibilityAssessments: {
      'ev-m1': makeEligibility('ev-m1', true),
      'ev-m2': makeEligibility('ev-m2', true),
    },
  })) as IndividualPiMonetaryResult;
  assertEqual(result.status, 'THRESHOLD_SUPPORTED', 'Same-month aggregation passes');
  assert(result.confirmed_qualifying_hkd >= 9_000_000, 'Sum >= 9M');
});

test('54. Two statements different YYYY-MM → MULTI_STATEMENT_MONTH_INCONSISTENCY', () => {
  const ev1 = makeEvidence({
    id: 'ev-d1', metric_type: 'PORTFOLIO_VALUE',
    original_amount: 5_000_000, original_currency: 'HKD', as_of_date: '2026-06-30',
    source_extraction_id: 'ext-006',
  });
  const ev2 = makeEvidence({
    id: 'ev-d2', metric_type: 'CASH_BALANCE',
    original_amount: 4_000_000, original_currency: 'HKD', as_of_date: '2026-07-31',
    source_extraction_id: 'ext-007',
  });
  const result = evaluatePiMonetary(makeInput({
    classification: makeClassification('INDIVIDUAL_SOLE'),
    allEvidence: [ev1, ev2],
    eligibilityAssessments: {
      'ev-d1': makeEligibility('ev-d1', true),
      'ev-d2': makeEligibility('ev-d2', true),
    },
  })) as IndividualPiMonetaryResult;
  assertEqual(result.status, 'MULTI_STATEMENT_MONTH_INCONSISTENCY');
});

// ── Monetary thresholds ───────────────────────────────────────────────────────
console.log('\n▸ Monetary thresholds\n');

test('55. Individual exact HKD 8M → THRESHOLD_SUPPORTED', () => {
  const ev = makeEvidence({
    id: 'ev-8m', metric_type: 'PORTFOLIO_VALUE',
    original_amount: 8_000_000, original_currency: 'HKD', as_of_date: '2026-07-01',
    source_extraction_id: 'ext-010',
  });
  const result = evaluatePiMonetary(makeInput({
    classification: makeClassification('INDIVIDUAL_SOLE'),
    allEvidence: [ev],
    eligibilityAssessments: { 'ev-8m': makeEligibility('ev-8m', true) },
  })) as IndividualPiMonetaryResult;
  assertEqual(result.status, 'THRESHOLD_SUPPORTED');
  assertEqual(result.confirmed_qualifying_hkd, 8_000_000);
});

test('56. Individual HKD 7,999,999 → THRESHOLD_NOT_SUPPORTED', () => {
  const ev = makeEvidence({
    id: 'ev-under', metric_type: 'PORTFOLIO_VALUE',
    original_amount: 7_999_999, original_currency: 'HKD', as_of_date: '2026-07-01',
    source_extraction_id: 'ext-011',
  });
  const result = evaluatePiMonetary(makeInput({
    classification: makeClassification('INDIVIDUAL_SOLE'),
    allEvidence: [ev],
    eligibilityAssessments: { 'ev-under': makeEligibility('ev-under', true) },
  })) as IndividualPiMonetaryResult;
  assertEqual(result.status, 'THRESHOLD_NOT_SUPPORTED');
});

test('57. Unassessed Route A fact → ELIGIBILITY_REVIEW_REQUIRED (does not contribute)', () => {
  const ev = makeEvidence({
    id: 'ev-unassessed', metric_type: 'PORTFOLIO_VALUE',
    original_amount: 10_000_000, original_currency: 'HKD', as_of_date: '2026-07-01',
    source_extraction_id: 'ext-012',
  });
  const result = evaluatePiMonetary(makeInput({
    classification: makeClassification('INDIVIDUAL_SOLE'),
    allEvidence: [ev],
    eligibilityAssessments: {}, // no assessment
  })) as IndividualPiMonetaryResult;
  assertEqual(result.status, 'ELIGIBILITY_REVIEW_REQUIRED');
  assertEqual(result.confirmed_qualifying_hkd, 0);
});

test('58. Excluded (is_qualifying=false) Route A fact → THRESHOLD_NOT_SUPPORTED', () => {
  const ev = makeEvidence({
    id: 'ev-excl', metric_type: 'PORTFOLIO_VALUE',
    original_amount: 10_000_000, original_currency: 'HKD', as_of_date: '2026-07-01',
    source_extraction_id: 'ext-013',
  });
  const result = evaluatePiMonetary(makeInput({
    classification: makeClassification('INDIVIDUAL_SOLE'),
    allEvidence: [ev],
    eligibilityAssessments: { 'ev-excl': makeEligibility('ev-excl', false) },
  })) as IndividualPiMonetaryResult;
  assertEqual(result.status, 'THRESHOLD_NOT_SUPPORTED');
  assertEqual(result.confirmed_qualifying_hkd, 0);
});

test('59. Non-HKD without FX → FOREIGN_CURRENCY_REVIEW_REQUIRED', () => {
  const ev = makeEvidence({
    id: 'ev-usd', metric_type: 'PORTFOLIO_VALUE',
    original_amount: 10_000_000, original_currency: 'USD', as_of_date: '2026-07-01',
    source_extraction_id: 'ext-014',
  });
  const result = evaluatePiMonetary(makeInput({
    classification: makeClassification('INDIVIDUAL_SOLE'),
    allEvidence: [ev],
    eligibilityAssessments: { 'ev-usd': makeEligibility('ev-usd', true) },
    fxConversions: {}, // no FX record
  })) as IndividualPiMonetaryResult;
  assertEqual(result.status, 'FOREIGN_CURRENCY_REVIEW_REQUIRED');
});

test('60. HKD original uses original_amount directly (no FX needed)', () => {
  const ev = makeEvidence({
    id: 'ev-hkd', metric_type: 'PORTFOLIO_VALUE',
    original_amount: 9_000_000, original_currency: 'HKD', as_of_date: '2026-07-01',
    source_extraction_id: 'ext-015',
  });
  const result = evaluatePiMonetary(makeInput({
    classification: makeClassification('INDIVIDUAL_SOLE'),
    allEvidence: [ev],
    eligibilityAssessments: { 'ev-hkd': makeEligibility('ev-hkd', true) },
  })) as IndividualPiMonetaryResult;
  assertEqual(result.status, 'THRESHOLD_SUPPORTED');
  const contrib = result.evidence_contributions.find((c) => c.evidence_id === 'ev-hkd');
  assert(contrib !== undefined, 'Contribution exists');
  assertEqual(contrib!.hkd_source, 'ORIGINAL_HKD');
});

test('61. Corporate Route A exact HKD 8M → Route A THRESHOLD_SUPPORTED', () => {
  const ev = makeEvidence({
    id: 'ev-ca', metric_type: 'PORTFOLIO_VALUE',
    original_amount: 8_000_000, original_currency: 'HKD', as_of_date: '2026-07-01',
    source_extraction_id: 'ext-020',
  });
  const result = evaluatePiMonetary(makeInput({
    classification: makeClassification('CORPORATE_STANDARD'),
    allEvidence: [ev],
    eligibilityAssessments: { 'ev-ca': makeEligibility('ev-ca', true) },
  })) as CorporatePiMonetaryResult;
  assertEqual(result.route_a.status, 'THRESHOLD_SUPPORTED');
  assertEqual(result.overall_status, 'THRESHOLD_SUPPORTED');
});

test('62. Corporate Route B exact HKD 40M → Route B THRESHOLD_SUPPORTED', () => {
  const ev = makeEvidence({
    id: 'ev-cb', metric_type: 'TOTAL_ASSETS',
    original_amount: 40_000_000, original_currency: 'HKD', as_of_date: '2026-07-01',
    source_extraction_id: 'ext-021',
  });
  const result = evaluatePiMonetary(makeInput({
    classification: makeClassification('CORPORATE_STANDARD'),
    allEvidence: [ev],
  })) as CorporatePiMonetaryResult;
  assertEqual(result.route_b.status, 'THRESHOLD_SUPPORTED');
  assertEqual(result.overall_status, 'THRESHOLD_SUPPORTED');
});

test('63. Route B does not require eligibility assessment', () => {
  // Route B TOTAL_ASSETS with NO eligibility assessment → should still evaluate
  const ev = makeEvidence({
    id: 'ev-cb2', metric_type: 'TOTAL_ASSETS',
    original_amount: 40_000_000, original_currency: 'HKD', as_of_date: '2026-07-01',
    source_extraction_id: 'ext-022',
  });
  const result = evaluatePiMonetary(makeInput({
    classification: makeClassification('CORPORATE_STANDARD'),
    allEvidence: [ev],
    eligibilityAssessments: {}, // NO eligibility assessment — should still work for Route B
  })) as CorporatePiMonetaryResult;
  assertEqual(result.route_b.status, 'THRESHOLD_SUPPORTED', 'Route B succeeds without eligibility');
});

test('64. One corporate route supported → overall THRESHOLD_SUPPORTED', () => {
  // Route A fails (only 1M), Route B passes (40M)
  const evA = makeEvidence({
    id: 'ev-a-low', metric_type: 'PORTFOLIO_VALUE',
    original_amount: 1_000_000, original_currency: 'HKD', as_of_date: '2026-07-01',
    source_extraction_id: 'ext-030',
  });
  const evB = makeEvidence({
    id: 'ev-b-ok', metric_type: 'TOTAL_ASSETS',
    original_amount: 40_000_000, original_currency: 'HKD', as_of_date: '2026-07-01',
    source_extraction_id: 'ext-031',
  });
  const result = evaluatePiMonetary(makeInput({
    classification: makeClassification('CORPORATE_STANDARD'),
    allEvidence: [evA, evB],
    eligibilityAssessments: { 'ev-a-low': makeEligibility('ev-a-low', true) },
  })) as CorporatePiMonetaryResult;
  assertEqual(result.route_a.status, 'THRESHOLD_NOT_SUPPORTED', 'Route A fails');
  assertEqual(result.route_b.status, 'THRESHOLD_SUPPORTED',     'Route B passes');
  assertEqual(result.overall_status, 'THRESHOLD_SUPPORTED',     'Overall supported');
});

test('65. No evidence → INSUFFICIENT_EVIDENCE', () => {
  const result = evaluatePiMonetary(makeInput({
    classification: makeClassification('INDIVIDUAL_SOLE'),
    allEvidence: [],
  })) as IndividualPiMonetaryResult;
  assertEqual(result.status, 'INSUFFICIENT_EVIDENCE');
});

test('66. Stale evidence does not silently inflate confirmed total', () => {
  const ev = makeEvidence({
    id: 'ev-stale2', metric_type: 'PORTFOLIO_VALUE',
    original_amount: 20_000_000, original_currency: 'HKD',
    as_of_date: '2026-01-01', // well before cutoff 2026-02-15
    source_extraction_id: 'ext-040',
  });
  const result = evaluatePiMonetary(makeInput({
    classification: makeClassification('INDIVIDUAL_SOLE'),
    allEvidence: [ev],
    eligibilityAssessments: { 'ev-stale2': makeEligibility('ev-stale2', true) },
  })) as IndividualPiMonetaryResult;
  assertEqual(result.confirmed_qualifying_hkd, 0, 'Stale fact contributes 0');
  assertEqual(result.status, 'STALE_UNDER_FIRM_POLICY');
});

test('67. Superseded financial facts never count', () => {
  const ev = makeEvidence({
    id: 'ev-sup', metric_type: 'PORTFOLIO_VALUE',
    original_amount: 20_000_000, original_currency: 'HKD', as_of_date: '2026-07-01',
    source_extraction_id: 'ext-050',
    evidence_state: 'SUPERSEDED', // explicitly superseded
  });
  const result = evaluatePiMonetary(makeInput({
    classification: makeClassification('INDIVIDUAL_SOLE'),
    allEvidence: [ev],
    eligibilityAssessments: { 'ev-sup': makeEligibility('ev-sup', true) },
  })) as IndividualPiMonetaryResult;
  assertEqual(result.status, 'INSUFFICIENT_EVIDENCE', 'Superseded fact not counted');
  assertEqual(result.confirmed_qualifying_hkd, 0);
});

test('71. Response uses no APPROVED/PASS/QUALIFIED/COMPLIANT terminology', () => {
  // Verify that THRESHOLD_SUPPORTED is used (not APPROVED/PASS)
  const ev = makeEvidence({
    id: 'ev-term', metric_type: 'PORTFOLIO_VALUE',
    original_amount: 10_000_000, original_currency: 'HKD', as_of_date: '2026-07-01',
    source_extraction_id: 'ext-060',
  });
  const result = evaluatePiMonetary(makeInput({
    classification: makeClassification('INDIVIDUAL_SOLE'),
    allEvidence: [ev],
    eligibilityAssessments: { 'ev-term': makeEligibility('ev-term', true) },
  }));
  const serialised = JSON.stringify(result);
  const prohibited = ['APPROVED', 'PASS', 'QUALIFIED', 'COMPLIANT'];
  for (const term of prohibited) {
    assert(!serialised.includes(term), `Result must not contain '${term}'`);
  }
});

// ── PRE-MIGRATION EXPECTED ────────────────────────────────────────────────────
console.log('\n▸ PRE-MIGRATION EXPECTED (will pass after Migration 012 is applied)\n');

preMigrationTest('1.  All 9 Phase 3C-1 tables exist in DB');
preMigrationTest('2.  Migrations 001–011 unchanged');
preMigrationTest('3.  RLS AAL2 RESTRICTIVE + firm PERMISSIVE SELECT on PI tables');
preMigrationTest('4.  Config tables: no authenticated browser DML');
preMigrationTest('5.  pi_financial_evidence: no browser DML (trigger-only)');
preMigrationTest('6.  pi_case_classifications: no browser DML (RPC-only)');
preMigrationTest('7.  fn_record_pi_eligibility_assessment: EXECUTE granted to authenticated');
preMigrationTest('8.  ADMIN role: fn_set_pi_case_classification succeeds');
preMigrationTest('9.  COMPLIANCE_OFFICER role: fn_set_pi_case_classification succeeds');
preMigrationTest('10. RELATIONSHIP_MANAGER: fn_set_pi_case_classification rejected at role gate');
preMigrationTest('11. VIEWER: fn_record_pi_fx_conversion rejected at role gate');
preMigrationTest('12. Cross-firm RPC call rejected at firm ownership gate');
preMigrationTest('13. AAL1 session: all write RPCs rejected');
preMigrationTest('14. fn_check_pi_threshold_floor: rejects firm threshold below regulatory floor');
preMigrationTest('15. fn_check_pi_threshold_floor: permits firm threshold equal to regulatory floor');
preMigrationTest('16. Active firm config cannot reference superseded baseline');
preMigrationTest('17. Financial Statement accepted by documents CHECK constraint');
preMigrationTest('17. Financial Statement accepted by fn_validate_intent_insert');
preMigrationTest('17. Financial Statement accepted by lib/documents/validate.ts ALLOWED_DOCUMENT_TYPES');
preMigrationTest('18. Original document types remain accepted (Bank Statement, Portfolio Statement…)');
preMigrationTest('19. Unsupported types remain rejected (e.g. Payslip)');
preMigrationTest('20. document_upload_intents is the actual upload-intent table (not upload_intents)');
preMigrationTest('21. Bank Statement closing_balance: label-bound extraction');
preMigrationTest('22. Portfolio Statement portfolio_value: label-bound extraction');
preMigrationTest('23. portfolio_value does not fall back to total_assets');
preMigrationTest('24. valuation_date extracted independently from Bank statement_date');
preMigrationTest('25. Financial Statement total_assets: retained via extractFinancialStatementFields');
preMigrationTest('26–36. Atomic PI evidence trigger: triplet completeness, idempotency, cross-extraction guard');
preMigrationTest('37–41. Validation: malformed amount/currency/date rolls back field-verification tx');
preMigrationTest('42. Uniqueness prevents duplicate evidence on concurrent idempotent retry');
preMigrationTest('43. Older evidence becomes SUPERSEDED when newer extraction exists');
preMigrationTest('44. Newer incomplete extraction causes NO CURRENT evidence');
preMigrationTest('50. Exactly 9 selectable TAML classifications; UNDETERMINED not seeded');
preMigrationTest('68. GET /api/cases/[id]/pi-assessment uses user JWT only');
preMigrationTest('69. API enforces AAL2');
preMigrationTest('70. API enforces same-firm ownership');
preMigrationTest('72. No financial values written to audit_events.new_value');
preMigrationTest('73. No financial values written to security_events');
preMigrationTest('74. Phase 3A kyc_evidence_facts table unchanged');
preMigrationTest('75. Phase 3B kyc_completeness_checks table unchanged');
preMigrationTest('76. Existing document upload/security architecture intact');

// ─── Summary ──────────────────────────────────────────────────────────────────

console.log('\n━━━ RESULTS ━━━\n');
console.log(`  PASS             : ${passed}`);
console.log(`  FAIL             : ${failed}`);
console.log(`  PRE-MIGRATION    : ${preMigration} (expected — run after migration applied)\n`);

if (failed > 0) {
  console.error(`${failed} test(s) failed. Fix the pure evaluator before applying Migration 012.`);
  process.exit(1);
} else {
  console.log('All pure evaluator tests passed.');
  console.log('Apply Migration 012 to enable the PRE-MIGRATION EXPECTED tests.\n');
  process.exit(0);
}
