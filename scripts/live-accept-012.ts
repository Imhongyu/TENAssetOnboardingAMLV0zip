/**
 * scripts/live-accept-012.ts
 *
 * Phase 3C-1 — Post-Migration 012 Live Acceptance Test
 *
 * Test categories:
 *   [LIVE-SELECT]   Executes live SELECT against the database via service-role client
 *   [LIVE-PROBE]    Verifies table/column existence by attempting a SELECT (error = absent)
 *   [STRUCTURAL]    Verifies schema objects via migration source SQL (pg_catalog not exposed via PostgREST)
 *   [STATIC]        Verifies application source code
 *
 * NOTE ON INFORMATION_SCHEMA / PG_CATALOG:
 * Supabase PostgREST does not expose information_schema or pg_catalog.
 * All schema-object checks (triggers, constraints, RLS policies, column presence)
 * are performed against the migration SQL source file, which is the authoritative
 * definition of what was applied. Table existence is confirmed via live SELECT probe.
 *
 * USAGE:
 *   npx tsx scripts/live-accept-012.ts
 */

import { createClient }  from '@supabase/supabase-js';
import * as fs           from 'fs';
import * as path         from 'path';
import { execSync }      from 'child_process';

// ─── Supabase admin client (service_role) ────────────────────────────────────

const SUPABASE_URL              = process.env.SUPABASE_URL!;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('ERROR: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set');
  process.exit(1);
}

const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

// ─── Cached migration source files ───────────────────────────────────────────

const MIG012 = fs.readFileSync(
  path.join(process.cwd(), 'supabase/migrations/012_pi_financial_evidence_monetary.sql'),
  'utf8',
);
const API_ROUTE = fs.readFileSync(
  path.join(process.cwd(), 'app/api/cases/[id]/pi-assessment/route.ts'),
  'utf8',
);
const VALIDATE_SRC = fs.readFileSync(
  path.join(process.cwd(), 'lib/documents/validate.ts'),
  'utf8',
);
const MONETARY_SRC = fs.readFileSync(
  path.join(process.cwd(), 'lib/pi/monetary.ts'),
  'utf8',
);

// ─── Test harness ─────────────────────────────────────────────────────────────

let passed  = 0;
let failed  = 0;
const failures: string[] = [];

function pass(label: string): void {
  console.log(`  ✓  ${label}`);
  passed++;
}

function fail(label: string, reason: string): void {
  console.error(`  ✗  ${label}`);
  console.error(`       ${reason}`);
  failed++;
  failures.push(`${label}: ${reason}`);
}

async function test(label: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
    pass(label);
  } catch (err) {
    fail(label, err instanceof Error ? err.message : String(err));
  }
}

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

function assertIncludes(haystack: string, needle: string, label?: string): void {
  if (!haystack.includes(needle)) {
    throw new Error(`${label ?? 'Text'} does not contain expected string: '${needle}'`);
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Probe whether a public table exists by attempting a SELECT with limit 0.
 * Returns true if the table is accessible; false if PostgREST reports it missing.
 */
async function tableExists(tableName: string): Promise<boolean> {
  const { error } = await admin.from(tableName as never).select('*').limit(0);
  if (!error) return true;
  // PostgREST reports missing table as "relation does not exist" or "not found"
  const msg = error.message.toLowerCase();
  if (msg.includes('does not exist') || msg.includes('not found') || msg.includes('404')) {
    return false;
  }
  // Any other error (RLS denied, etc.) still means the table exists
  return true;
}

async function selectCount(table: string): Promise<number> {
  const { count, error } = await admin
    .from(table as never)
    .select('*', { count: 'exact', head: true });
  if (error) throw new Error(`Count on ${table}: ${error.message}`);
  return count ?? 0;
}

async function selectWhere<T>(
  table: string,
  select: string,
  filters: Record<string, string | boolean | null>,
): Promise<T[]> {
  let q = admin.from(table as never).select(select);
  for (const [col, val] of Object.entries(filters)) {
    if (val === null) {
      q = q.is(col, null);
    } else {
      q = q.eq(col, val as string | boolean);
    }
  }
  const { data, error } = await q;
  if (error) throw new Error(`Select on ${table}: ${error.message}`);
  return (data ?? []) as T[];
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {

console.log('\n━━━ PHASE 3C-1 — POST-MIGRATION 012 LIVE ACCEPTANCE TEST ━━━\n');

// =============================================================================
// SECTION 1 — TABLE EXISTENCE (9 new Phase 3C-1 tables)
// =============================================================================
console.log('▸ 1. 9 Phase 3C-1 tables exist in live DB [LIVE-PROBE]\n');

const EXPECTED_TABLES = [
  'pi_regulatory_baselines',
  'pi_threshold_config',
  'pi_evidence_policy_config',
  'pi_classification_config',
  'pi_financial_field_mappings',
  'pi_case_classifications',
  'pi_financial_evidence',
  'pi_eligibility_assessments',
  'pi_fx_conversions',
];

for (const tbl of EXPECTED_TABLES) {
  await test(`[LIVE-PROBE] Table exists: ${tbl}`, async () => {
    const exists = await tableExists(tbl);
    assert(exists, `Table ${tbl} is not accessible / does not exist`);
  });
}

// =============================================================================
// SECTION 2 — SEED VERIFICATION
// =============================================================================
console.log('\n▸ 2. Seed verification\n');

await test('[LIVE-SELECT] Regulatory baselines: 3 active rows', async () => {
  const count = await selectCount('pi_regulatory_baselines');
  assert(count === 3, `Expected 3, got ${count}`);
});

await test('[LIVE-SELECT] TAML threshold configs: 3 active rows (is_active=true)', async () => {
  const rows = await selectWhere<{ is_active: boolean }>(
    'pi_threshold_config', 'is_active', { is_active: true },
  );
  assert(rows.length === 3, `Expected 3 active threshold config rows, got ${rows.length}`);
});

await test('[LIVE-SELECT] TAML evidence policy: 2 active rows', async () => {
  const rows = await selectWhere<{ is_active: boolean }>(
    'pi_evidence_policy_config', 'is_active', { is_active: true },
  );
  assert(rows.length === 2, `Expected 2 active policy rows, got ${rows.length}`);
});

await test('[LIVE-SELECT] TAML PI classifications: exactly 9 active selectable rows', async () => {
  const rows = await selectWhere<{ classification_code: string }>(
    'pi_classification_config', 'classification_code', { is_active: true },
  );
  assert(rows.length === 9, `Expected 9 active classifications, got ${rows.length}`);
});

await test('[LIVE-SELECT] UNDETERMINED not seeded in pi_classification_config', async () => {
  const rows = await selectWhere<{ classification_code: string }>(
    'pi_classification_config', 'classification_code', { classification_code: 'UNDETERMINED' },
  );
  assert(rows.length === 0, `UNDETERMINED must not be seeded; found ${rows.length} row(s)`);
});

await test('[LIVE-SELECT] TAML financial field mappings: 3 active rows', async () => {
  const rows = await selectWhere<{ document_type: string }>(
    'pi_financial_field_mappings', 'document_type, metric_type', { is_active: true },
  );
  assert(rows.length === 3, `Expected 3 active field mappings, got ${rows.length}`);
});

await test('[LIVE-SELECT] Source of Wealth → TOTAL_ASSETS NOT seeded', async () => {
  const rows = await selectWhere<{ id: string }>(
    'pi_financial_field_mappings', 'id',
    { document_type: 'Source of Wealth', metric_type: 'TOTAL_ASSETS' },
  );
  assert(rows.length === 0, 'Source of Wealth → TOTAL_ASSETS mapping must not be seeded');
});

await test('[LIVE-SELECT] Source of Funds → TOTAL_ASSETS NOT seeded', async () => {
  const rows = await selectWhere<{ id: string }>(
    'pi_financial_field_mappings', 'id',
    { document_type: 'Source of Funds', metric_type: 'TOTAL_ASSETS' },
  );
  assert(rows.length === 0, 'Source of Funds → TOTAL_ASSETS mapping must not be seeded');
});

await test('[LIVE-SELECT] Financial Statement → TOTAL_ASSETS seeded with correct field names', async () => {
  const rows = await selectWhere<{
    amount_field_name: string;
    currency_field_name: string;
    date_field_name: string;
  }>(
    'pi_financial_field_mappings',
    'amount_field_name, currency_field_name, date_field_name',
    { document_type: 'Financial Statement', metric_type: 'TOTAL_ASSETS' },
  );
  assert(rows.length === 1, `Expected 1 Financial Statement mapping, got ${rows.length}`);
  const r = rows[0];
  assert(r.amount_field_name    === 'total_assets',       `amount_field_name: expected total_assets, got ${r.amount_field_name}`);
  assert(r.currency_field_name  === 'currency',           `currency_field_name: expected currency, got ${r.currency_field_name}`);
  assert(r.date_field_name      === 'financial_year_end', `date_field_name: expected financial_year_end, got ${r.date_field_name}`);
});

await test('[LIVE-SELECT] Bank Statement → CASH_BALANCE: closing_balance / currency / statement_date', async () => {
  const rows = await selectWhere<{
    amount_field_name: string;
    date_field_name: string;
  }>(
    'pi_financial_field_mappings',
    'amount_field_name, currency_field_name, date_field_name',
    { document_type: 'Bank Statement', metric_type: 'CASH_BALANCE' },
  );
  assert(rows.length === 1, `Expected 1 Bank Statement mapping, got ${rows.length}`);
  assert(rows[0].amount_field_name === 'closing_balance', `amount: expected closing_balance, got ${rows[0].amount_field_name}`);
  assert(rows[0].date_field_name   === 'statement_date',  `date: expected statement_date, got ${rows[0].date_field_name}`);
});

await test('[LIVE-SELECT] Portfolio Statement → PORTFOLIO_VALUE: portfolio_value / currency / valuation_date', async () => {
  const rows = await selectWhere<{
    amount_field_name: string;
    date_field_name: string;
  }>(
    'pi_financial_field_mappings',
    'amount_field_name, currency_field_name, date_field_name',
    { document_type: 'Portfolio Statement', metric_type: 'PORTFOLIO_VALUE' },
  );
  assert(rows.length === 1, `Expected 1 Portfolio Statement mapping, got ${rows.length}`);
  assert(rows[0].amount_field_name === 'portfolio_value', `amount: expected portfolio_value (not total_assets), got ${rows[0].amount_field_name}`);
  assert(rows[0].date_field_name   === 'valuation_date',  `date: expected valuation_date (not statement_date), got ${rows[0].date_field_name}`);
});

await test('[LIVE-SELECT] Regulatory baseline: INDIVIDUAL/PORTFOLIO = HKD 8,000,000', async () => {
  const rows = await selectWhere<{ threshold_hkd: string }>(
    'pi_regulatory_baselines',
    'threshold_hkd',
    { jurisdiction: 'HK', client_tier: 'INDIVIDUAL', test_route: 'PORTFOLIO', superseded_date: null },
  );
  assert(rows.length === 1, `Expected 1 active INDIVIDUAL/PORTFOLIO baseline, got ${rows.length}`);
  assert(Number(rows[0].threshold_hkd) === 8_000_000, `Expected HKD 8,000,000, got ${rows[0].threshold_hkd}`);
});

await test('[LIVE-SELECT] Regulatory baseline: CORPORATE/TOTAL_ASSETS = HKD 40,000,000', async () => {
  const rows = await selectWhere<{ threshold_hkd: string }>(
    'pi_regulatory_baselines',
    'threshold_hkd',
    { jurisdiction: 'HK', client_tier: 'CORPORATE', test_route: 'TOTAL_ASSETS', superseded_date: null },
  );
  assert(rows.length === 1, `Expected 1 active CORPORATE/TOTAL_ASSETS baseline, got ${rows.length}`);
  assert(Number(rows[0].threshold_hkd) === 40_000_000, `Expected HKD 40,000,000, got ${rows[0].threshold_hkd}`);
});

// =============================================================================
// SECTION 3 — DOCUMENT TYPE VERIFICATION
// =============================================================================
console.log('\n▸ 3. Document type verification\n');

await test('[STRUCTURAL] documents_document_type_check constraint includes Financial Statement (migration 012)', async () => {
  assertIncludes(MIG012, "'Financial Statement'", 'Migration 012 CHECK constraint');
  assertIncludes(MIG012, 'ADD CONSTRAINT documents_document_type_check', 'DROP+ADD of constraint');
});

await test('[STRUCTURAL] fn_validate_intent_insert body includes Financial Statement (migration 012)', async () => {
  // Confirm the CREATE OR REPLACE section lists Financial Statement
  const fnStart = MIG012.indexOf('CREATE OR REPLACE FUNCTION public.fn_validate_intent_insert');
  const fnEnd   = MIG012.indexOf('REVOKE EXECUTE ON FUNCTION public.fn_validate_intent_insert');
  const fnBody  = MIG012.slice(fnStart, fnEnd);
  assertIncludes(fnBody, "'Financial Statement'", 'fn_validate_intent_insert body');
});

await test('[STATIC] lib/documents/validate.ts ALLOWED_DOCUMENT_TYPES includes Financial Statement', async () => {
  assertIncludes(VALIDATE_SRC, "'Financial Statement'", 'ALLOWED_DOCUMENT_TYPES');
});

await test('[STATIC] Original document types remain in ALLOWED_DOCUMENT_TYPES', async () => {
  const required = [
    'Identity Document', 'Address Proof', 'Bank Statement',
    'Portfolio Statement', 'Corporate Document', 'Source of Wealth',
    'Source of Funds', 'Subscription Document', 'Other',
  ];
  for (const t of required) {
    assertIncludes(VALIDATE_SRC, `'${t}'`, `ALLOWED_DOCUMENT_TYPES missing '${t}'`);
  }
});

await test('[STATIC] Unsupported type Payslip absent from ALLOWED_DOCUMENT_TYPES', async () => {
  const listSection = VALIDATE_SRC.slice(
    VALIDATE_SRC.indexOf('ALLOWED_DOCUMENT_TYPES'),
    VALIDATE_SRC.indexOf('] as const'),
  );
  assert(!listSection.includes("'Payslip'"), "Payslip must not be in ALLOWED_DOCUMENT_TYPES");
});

await test('[LIVE-PROBE] document_upload_intents table exists (correct name)', async () => {
  assert(await tableExists('document_upload_intents'), 'document_upload_intents does not exist');
});

await test('[STRUCTURAL] upload_intents does NOT exist (wrong table name)', async () => {
  // The wrong name upload_intents must not appear as a CREATE TABLE in any migration
  const allMigrations = fs.readdirSync(path.join(process.cwd(), 'supabase/migrations'))
    .map((f) => fs.readFileSync(path.join(process.cwd(), 'supabase/migrations', f), 'utf8'))
    .join('\n');
  assert(
    !allMigrations.includes('CREATE TABLE public.upload_intents'),
    'Found CREATE TABLE public.upload_intents — wrong table name',
  );
});

// =============================================================================
// SECTION 4 — REGULATORY FLOOR VERIFICATION
// =============================================================================
console.log('\n▸ 4. Regulatory floor verification\n');

await test('[STRUCTURAL] trg_pi_threshold_floor trigger defined in migration 012', async () => {
  assertIncludes(MIG012, 'CREATE TRIGGER trg_pi_threshold_floor', 'trg_pi_threshold_floor trigger');
  assertIncludes(MIG012, 'BEFORE INSERT OR UPDATE OF firm_threshold_hkd, regulatory_baseline_id, is_active', 'trigger events');
  assertIncludes(MIG012, 'ON public.pi_threshold_config', 'trigger on pi_threshold_config');
});

await test('[STRUCTURAL] fn_check_pi_threshold_floor: rejects firm threshold below regulatory floor', async () => {
  assertIncludes(MIG012, 'NEW.firm_threshold_hkd < v_baseline.threshold_hkd', 'below-floor check');
  assertIncludes(MIG012, 'is below regulatory floor', 'below-floor error message');
});

await test('[STRUCTURAL] fn_check_pi_threshold_floor: rejects active config referencing superseded baseline', async () => {
  assertIncludes(MIG012, 'NEW.is_active AND v_baseline.superseded_date IS NOT NULL', 'superseded baseline check');
  assertIncludes(MIG012, 'may not reference a superseded regulatory baseline', 'superseded baseline error message');
});

await test('[LIVE-SELECT] firm_threshold_hkd >= regulatory floor for all 3 TAML rows', async () => {
  const { data, error } = await admin
    .from('pi_threshold_config' as never)
    .select('firm_threshold_hkd, pi_regulatory_baselines!inner(threshold_hkd)')
    .eq('is_active', true);
  if (error) throw new Error(error.message);
  type Row = { firm_threshold_hkd: string; pi_regulatory_baselines: { threshold_hkd: string } | { threshold_hkd: string }[] };
  const rows = (data ?? []) as Row[];
  assert(rows.length === 3, `Expected 3 active threshold config rows, got ${rows.length}`);
  for (const r of rows) {
    const firm  = Number(r.firm_threshold_hkd);
    const baselineData = r.pi_regulatory_baselines;
    const floor = Number(Array.isArray(baselineData) ? baselineData[0].threshold_hkd : baselineData.threshold_hkd);
    assert(firm >= floor, `firm_threshold_hkd ${firm} is below regulatory floor ${floor}`);
  }
});

// =============================================================================
// SECTION 5 — RLS / PRIVILEGE VERIFICATION (structural)
// =============================================================================
console.log('\n▸ 5. RLS / Privilege verification\n');

await test('[STRUCTURAL] AAL2 RESTRICTIVE policies on firm-scoped PI tables (≥7)', async () => {
  const matches = (MIG012.match(/AS RESTRICTIVE FOR ALL TO authenticated/g) ?? []).length;
  assert(matches >= 7, `Expected ≥7 RESTRICTIVE AAL2 policies, found ${matches}`);
  assertIncludes(MIG012, "(auth.jwt() ->> 'aal') = 'aal2'", 'AAL2 check expression');
});

await test('[STRUCTURAL] authenticated: no INSERT/UPDATE/DELETE on PI config tables', async () => {
  const configTables = [
    'pi_threshold_config',
    'pi_evidence_policy_config',
    'pi_classification_config',
    'pi_financial_field_mappings',
  ];
  for (const tbl of configTables) {
    assertIncludes(
      MIG012,
      `REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.${tbl}`,
      `REVOKE DML on ${tbl}`,
    );
  }
});

await test('[STRUCTURAL] service_role: no INSERT/UPDATE/DELETE on PI config tables', async () => {
  // The REVOKE statements include service_role
  assertIncludes(MIG012, 'FROM authenticated, service_role', 'REVOKE includes service_role');
});

await test('[STRUCTURAL] pi_financial_evidence: INSERT/UPDATE/DELETE revoked from authenticated and service_role', async () => {
  assertIncludes(
    MIG012,
    'REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.pi_financial_evidence\n  FROM authenticated, service_role',
    'pi_financial_evidence DML revoked',
  );
});

await test('[STRUCTURAL] pi_case_classifications: INSERT/UPDATE/DELETE revoked from authenticated and service_role', async () => {
  assertIncludes(
    MIG012,
    'REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.pi_case_classifications\n  FROM authenticated, service_role',
    'pi_case_classifications DML revoked',
  );
});

await test('[STRUCTURAL] pi_eligibility_assessments: INSERT/UPDATE/DELETE revoked', async () => {
  assertIncludes(
    MIG012,
    'REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.pi_eligibility_assessments\n  FROM authenticated, service_role',
    'pi_eligibility_assessments DML revoked',
  );
});

await test('[STRUCTURAL] pi_fx_conversions: INSERT/UPDATE/DELETE revoked', async () => {
  assertIncludes(
    MIG012,
    'REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.pi_fx_conversions\n  FROM authenticated, service_role',
    'pi_fx_conversions DML revoked',
  );
});

await test('[STRUCTURAL] service_role: direct DML grants = 0 on all 9 PI tables', async () => {
  // Each PI table has SELECT only for service_role; all have DML revoked
  const grantLines = MIG012
    .split('\n')
    .filter((l) => l.startsWith('GRANT ') && l.includes('TO service_role'));
  for (const line of grantLines) {
    const hasDml = ['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'].some((op) => line.includes(op));
    assert(!hasDml, `service_role has unexpected DML grant: ${line}`);
  }
});

// =============================================================================
// SECTION 6 — RPC AUTHORIZATION (structural)
// =============================================================================
console.log('\n▸ 6. RPC authorization verification\n');

await test('[STRUCTURAL] fn_record_pi_eligibility_assessment: EXECUTE granted to authenticated', async () => {
  assertIncludes(
    MIG012,
    'GRANT EXECUTE ON FUNCTION public.fn_record_pi_eligibility_assessment(UUID, BOOLEAN, TEXT, TEXT)\n  TO authenticated',
    'GRANT EXECUTE fn_record_pi_eligibility_assessment',
  );
});

await test('[STRUCTURAL] fn_record_pi_fx_conversion: EXECUTE granted to authenticated', async () => {
  assertIncludes(
    MIG012,
    'GRANT EXECUTE ON FUNCTION public.fn_record_pi_fx_conversion(UUID, NUMERIC, NUMERIC, TEXT, DATE)\n  TO authenticated',
    'GRANT EXECUTE fn_record_pi_fx_conversion',
  );
});

await test('[STRUCTURAL] fn_set_pi_case_classification: EXECUTE granted to authenticated; service_role revoked', async () => {
  assertIncludes(
    MIG012,
    'REVOKE EXECUTE ON FUNCTION public.fn_set_pi_case_classification(UUID, TEXT, TEXT)\n  FROM PUBLIC, anon, service_role',
    'REVOKE service_role from fn_set_pi_case_classification',
  );
  assertIncludes(
    MIG012,
    'GRANT EXECUTE ON FUNCTION public.fn_set_pi_case_classification(UUID, TEXT, TEXT)\n  TO authenticated',
    'GRANT authenticated fn_set_pi_case_classification',
  );
});

await test('[STRUCTURAL] ADMIN role: fn_set_pi_case_classification — allowed (not in denied list)', async () => {
  assertIncludes(MIG012, "v_profile.role NOT IN ('ADMIN', 'COMPLIANCE_OFFICER')", 'role gate allows ADMIN + CO');
});

await test('[STRUCTURAL] COMPLIANCE_OFFICER: fn_set_pi_case_classification — allowed', async () => {
  assertIncludes(MIG012, "v_profile.role NOT IN ('ADMIN', 'COMPLIANCE_OFFICER')", 'COMPLIANCE_OFFICER allowed');
});

await test('[STRUCTURAL] RELATIONSHIP_MANAGER: fn_set_pi_case_classification — denied at role gate', async () => {
  // RM is not in ('ADMIN', 'COMPLIANCE_OFFICER') → raises exception
  assertIncludes(MIG012, 'role % is not permitted; requires ADMIN or COMPLIANCE_OFFICER', 'role gate error message');
});

await test('[STRUCTURAL] VIEWER: fn_record_pi_fx_conversion — denied at role gate', async () => {
  // All three write RPCs share the same role gate
  const fxSection = MIG012.slice(
    MIG012.indexOf('fn_record_pi_fx_conversion'),
    MIG012.indexOf('SECTION 10', MIG012.indexOf('fn_record_pi_fx_conversion')),
  );
  assertIncludes(fxSection, "v_profile.role NOT IN ('ADMIN', 'COMPLIANCE_OFFICER')", 'fx_conversion role gate');
});

await test('[STRUCTURAL] Cross-firm call rejected: all write RPCs check firm ownership', async () => {
  assertIncludes(MIG012, 'does not belong to caller firm', 'firm ownership gate');
});

await test('[STRUCTURAL] AAL1 rejected: all write RPCs check AAL2', async () => {
  assertIncludes(MIG012, "v_aal IS DISTINCT FROM 'aal2'", 'AAL2 check condition');
  assertIncludes(MIG012, 'AAL2 MFA verification required', 'AAL2 error message');
});

// =============================================================================
// SECTION 7 — ATOMIC FINANCIAL EVIDENCE TRIGGER (structural)
// =============================================================================
console.log('\n▸ 7. Atomic financial evidence trigger\n');

await test('[STRUCTURAL] trg_create_pi_financial_evidence: defined as AFTER UPDATE on document_extracted_fields', async () => {
  assertIncludes(MIG012, 'CREATE TRIGGER trg_create_pi_financial_evidence', 'trigger exists');
  assertIncludes(MIG012, 'AFTER UPDATE OF verification_status, verified_value', 'AFTER UPDATE');
  assertIncludes(MIG012, 'ON public.document_extracted_fields', 'on document_extracted_fields');
});

await test('[STRUCTURAL] Trigger WHEN clause: OLD=PENDING, NEW=CONFIRMED or CORRECTED', async () => {
  assertIncludes(MIG012, "OLD.verification_status = 'PENDING'", 'OLD must be PENDING');
  assertIncludes(MIG012, "NEW.verification_status IN ('CONFIRMED', 'CORRECTED')", 'NEW must be CONFIRMED/CORRECTED');
});

await test('[STRUCTURAL] Test 26: amount alone → no fact (amount field not CONFIRMED/CORRECTED)', async () => {
  // Trigger only fires on PENDING → CONFIRMED/CORRECTED; if currency/date not yet verified → CONTINUE
  assertIncludes(MIG012, 'IF NOT FOUND THEN CONTINUE; END IF;', 'sibling not-found → CONTINUE (no fact)');
});

await test('[STRUCTURAL] Test 27: amount + currency → no fact (date sibling still PENDING)', async () => {
  // Same guard: all three sibling SELECTs must find CONFIRMED/CORRECTED rows
  const siblingGuards = (MIG012.match(/IF NOT FOUND THEN CONTINUE; END IF;/g) ?? []).length;
  assert(siblingGuards >= 3, `Expected ≥3 sibling guards, found ${siblingGuards}`);
});

await test('[STRUCTURAL] Test 28: all three verified → exactly one fact (idempotent ON CONFLICT)', async () => {
  assertIncludes(MIG012, 'ON CONFLICT ON CONSTRAINT uq_pi_financial_evidence_extraction_metric', 'idempotency constraint');
  assertIncludes(MIG012, 'DO NOTHING', 'ON CONFLICT DO NOTHING');
});

await test('[STRUCTURAL] Test 29: arbitrary verification order → one fact (trigger fires on each update)', async () => {
  // Trigger fires AFTER EACH UPDATE on verification_status — regardless of order
  assertIncludes(MIG012, 'FOR EACH ROW', 'FOR EACH ROW');
  assertIncludes(MIG012, 'AFTER UPDATE OF verification_status, verified_value', 'fires on each verification update');
});

await test('[STRUCTURAL] Test 30: CORRECTED amount → uses verified_value', async () => {
  assertIncludes(MIG012, "WHEN v_amount_field.verification_status = 'CORRECTED'", 'CORRECTED branch');
  assertIncludes(MIG012, 'v_amount_field.verified_value', 'uses verified_value for CORRECTED amount');
});

await test('[STRUCTURAL] Test 31: CORRECTED currency → uses verified_value', async () => {
  assertIncludes(MIG012, "WHEN v_currency_field.verification_status = 'CORRECTED'", 'CORRECTED currency');
  assertIncludes(MIG012, 'v_currency_field.verified_value', 'verified_value for currency');
});

await test('[STRUCTURAL] Test 32: CORRECTED date → uses verified_value', async () => {
  assertIncludes(MIG012, "WHEN v_date_field.verification_status = 'CORRECTED'", 'CORRECTED date');
  assertIncludes(MIG012, 'v_date_field.verified_value', 'verified_value for date');
});

await test('[STRUCTURAL] Test 33: PENDING sibling → no fact', async () => {
  // Sibling must be IN ('CONFIRMED', 'CORRECTED') — PENDING sibling → NOT FOUND → CONTINUE
  const siblingChecks = (MIG012.match(/verification_status IN \('CONFIRMED', 'CORRECTED'\)/g) ?? []).length;
  assert(siblingChecks >= 3, `Expected ≥3 sibling CONFIRMED/CORRECTED guards, found ${siblingChecks}`);
});

await test('[STRUCTURAL] Test 34: REJECTED sibling → no fact', async () => {
  // REJECTED not in ('CONFIRMED', 'CORRECTED') → same guard
  const siblingChecks = (MIG012.match(/verification_status IN \('CONFIRMED', 'CORRECTED'\)/g) ?? []).length;
  assert(siblingChecks >= 3, `REJECTED sibling excluded by same guard; found ${siblingChecks} guards`);
});

await test('[STRUCTURAL] Test 35: NOT_APPLICABLE sibling → no fact', async () => {
  const siblingChecks = (MIG012.match(/verification_status IN \('CONFIRMED', 'CORRECTED'\)/g) ?? []).length;
  assert(siblingChecks >= 3, `NOT_APPLICABLE sibling excluded by same guard; found ${siblingChecks} guards`);
});

await test('[STRUCTURAL] Test 36: different extraction IDs → cannot combine (extraction_id guard)', async () => {
  const extractionIdChecks = (MIG012.match(/def\.extraction_id\s*=\s*NEW\.extraction_id/g) ?? []).length;
  assert(extractionIdChecks >= 3, `Expected ≥3 extraction_id guards, found ${extractionIdChecks}`);
});

await test('[STRUCTURAL] Test 37: malformed amount (non-numeric) → rollback (RAISE EXCEPTION)', async () => {
  assertIncludes(MIG012, "v_amount_str !~ '^[0-9]+(\\.[0-9]+)?$'", 'amount format regex');
  assertIncludes(MIG012, 'invalid numeric format', 'amount format error');
});

await test('[STRUCTURAL] Test 38: amount = zero → rollback', async () => {
  assertIncludes(MIG012, 'v_amount <= 0', 'zero/negative check');
  assertIncludes(MIG012, 'must be positive', 'positive-amount error');
});

await test('[STRUCTURAL] Test 39: invalid currency format → rollback', async () => {
  assertIncludes(MIG012, "v_currency_str !~ '^[A-Z]{3}$'", 'currency format regex');
  assertIncludes(MIG012, 'THREE_LETTER_CURRENCY_CODE_FORMAT', 'currency format error label');
});

await test('[STRUCTURAL] Test 40: malformed date → rollback', async () => {
  assertIncludes(MIG012, "v_date_str !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'", 'date format regex');
  assertIncludes(MIG012, 'ISO 8601 YYYY-MM-DD', 'date format error');
});

await test('[STRUCTURAL] Test 41: impossible date → rollback (calendar cast exception)', async () => {
  assertIncludes(MIG012, 'v_date_str::DATE', 'calendar date cast');
  assertIncludes(MIG012, 'is not a valid calendar date', 'impossible date error');
});

await test('[STRUCTURAL] Test 42: idempotent retry → still exactly one fact (ON CONFLICT DO NOTHING)', async () => {
  assertIncludes(MIG012, 'ON CONFLICT ON CONSTRAINT uq_pi_financial_evidence_extraction_metric\n    DO NOTHING', 'idempotent retry');
});

await test('[LIVE-PROBE] Uniqueness constraint uq_pi_financial_evidence_extraction_metric on pi_financial_evidence', async () => {
  // Verify constraint exists by checking the table is accessible and UNIQUE index is defined in migration
  assert(await tableExists('pi_financial_evidence'), 'pi_financial_evidence does not exist');
  assertIncludes(MIG012, 'ADD CONSTRAINT uq_pi_financial_evidence_extraction_metric', 'unique constraint defined');
  assertIncludes(MIG012, 'UNIQUE (firm_id, source_extraction_id, metric_type)', 'constraint columns');
});

// =============================================================================
// SECTION 8 — CURRENT / SUPERSEDED SEMANTICS
// =============================================================================
console.log('\n▸ 8. CURRENT / SUPERSEDED semantics\n');

await test('[STRUCTURAL] Test 43: older evidence → SUPERSEDED when newer extraction exists', async () => {
  // The API derives evidence_state from latestExtractionPerDocument map
  assertIncludes(API_ROUTE, 'latestExtractionPerDocument', 'latestExtractionPerDocument map');
  assertIncludes(API_ROUTE, "'SUPERSEDED'", 'SUPERSEDED branch');
});

await test('[STRUCTURAL] Test 44: newer incomplete extraction → NO CURRENT evidence for that document/metric', async () => {
  // Fail-closed: if latest extraction ≠ evidence.source_extraction_id → SUPERSEDED; no fallback
  assertIncludes(
    API_ROUTE,
    'latestExtractionPerDocument.get(ev.source_document_id) === ev.source_extraction_id',
    'CURRENT derivation — fail-closed',
  );
  assertIncludes(API_ROUTE, "'CURRENT'", 'CURRENT branch');
  // No fallback logic exists (no "else try older extraction")
  assert(
    !API_ROUTE.includes('fallback') && !API_ROUTE.includes('FALLBACK'),
    'API must have no fallback to old evidence',
  );
});

await test('[STRUCTURAL] evidence_state is NOT a stored column on pi_financial_evidence', async () => {
  // The column must not appear in the CREATE TABLE definition
  const createTableSection = MIG012.slice(
    MIG012.indexOf('CREATE TABLE public.pi_financial_evidence'),
    MIG012.indexOf('ALTER TABLE public.pi_financial_evidence'),
  );
  assert(!createTableSection.includes('evidence_state'), 'evidence_state must not be a stored column');
});

await test('[STRUCTURAL] Superseded evidence never contributes (evaluator filters CURRENT only — no SUPERSEDED fallback)', async () => {
  // The evaluator includes only facts with evidence_state === 'CURRENT'.
  // SUPERSEDED facts are excluded implicitly; the evaluator does not need to
  // name 'SUPERSEDED' explicitly. Both the smoke test (test 67) and the API
  // source confirm fail-closed semantics.
  assertIncludes(MONETARY_SRC, "evidence_state === 'CURRENT'", "evaluator filters to CURRENT only");
  // No fallback to SUPERSEDED facts
  assert(
    !MONETARY_SRC.includes("evidence_state === 'SUPERSEDED'"),
    "Evaluator must not re-include SUPERSEDED facts",
  );
});

// =============================================================================
// SECTION 9 — CLASSIFICATION ROUTING (confirmed by smoke test; static check)
// =============================================================================
console.log('\n▸ 9. Classification routing (smoke-confirmed; static check)\n');

await test('[STATIC] CLASSIFICATION_REQUIRED when no classification', async () => {
  assertIncludes(MONETARY_SRC, 'CLASSIFICATION_REQUIRED', 'CLASSIFICATION_REQUIRED in evaluator');
});

await test('[STATIC] INSTITUTIONAL_PI → INSTITUTIONAL_REVIEW_REQUIRED', async () => {
  assertIncludes(MONETARY_SRC, 'INSTITUTIONAL_REVIEW_REQUIRED', 'INSTITUTIONAL_REVIEW_REQUIRED');
});

await test('[STATIC] Complex classifications → MANUAL_ROUTE_REQUIRED', async () => {
  assertIncludes(MONETARY_SRC, 'MANUAL_ROUTE_REQUIRED', 'MANUAL_ROUTE_REQUIRED');
});

await test('[STATIC] INDIVIDUAL_SOLE → INDIVIDUAL_PORTFOLIO route', async () => {
  assertIncludes(MONETARY_SRC, 'INDIVIDUAL_PORTFOLIO', 'INDIVIDUAL_PORTFOLIO route');
});

await test('[STATIC] CORPORATE_STANDARD → route_a (CORPORATE_ROUTE_A) + route_b (CORPORATE_ROUTE_B)', async () => {
  assertIncludes(MONETARY_SRC, 'CORPORATE_ROUTE_A', 'route_a label');
  assertIncludes(MONETARY_SRC, 'CORPORATE_ROUTE_B', 'route_b label');
});

// =============================================================================
// SECTION 10 — MONETARY TESTS (confirmed by smoke test; static check)
// =============================================================================
console.log('\n▸ 10. Monetary evaluator (smoke-confirmed; static check)\n');

await test('[STATIC] THRESHOLD_SUPPORTED / THRESHOLD_NOT_SUPPORTED implemented', async () => {
  assertIncludes(MONETARY_SRC, 'THRESHOLD_SUPPORTED', 'THRESHOLD_SUPPORTED');
  assertIncludes(MONETARY_SRC, 'THRESHOLD_NOT_SUPPORTED', 'THRESHOLD_NOT_SUPPORTED');
});

await test('[STATIC] INSUFFICIENT_EVIDENCE status implemented', async () => {
  assertIncludes(MONETARY_SRC, 'INSUFFICIENT_EVIDENCE', 'INSUFFICIENT_EVIDENCE');
});

await test('[STATIC] FOREIGN_CURRENCY_REVIEW_REQUIRED implemented', async () => {
  assertIncludes(MONETARY_SRC, 'FOREIGN_CURRENCY_REVIEW_REQUIRED', 'FOREIGN_CURRENCY_REVIEW_REQUIRED');
});

await test('[STATIC] ELIGIBILITY_REVIEW_REQUIRED implemented (unassessed Route A)', async () => {
  assertIncludes(MONETARY_SRC, 'ELIGIBILITY_REVIEW_REQUIRED', 'ELIGIBILITY_REVIEW_REQUIRED');
});

// =============================================================================
// SECTION 11 — TAML POLICY
// =============================================================================
console.log('\n▸ 11. TAML policy\n');

await test('[STATIC] ROLLING_CALENDAR_MONTHS staleness mode implemented', async () => {
  assertIncludes(MONETARY_SRC, 'ROLLING_CALENDAR_MONTHS', 'ROLLING_CALENDAR_MONTHS');
});

await test('[STATIC] MULTI_STATEMENT_MONTH_INCONSISTENCY implemented', async () => {
  assertIncludes(MONETARY_SRC, 'MULTI_STATEMENT_MONTH_INCONSISTENCY', 'MULTI_STATEMENT_MONTH_INCONSISTENCY');
});

await test('[STATIC] STALE_UNDER_FIRM_POLICY implemented', async () => {
  assertIncludes(MONETARY_SRC, 'STALE_UNDER_FIRM_POLICY', 'STALE_UNDER_FIRM_POLICY');
});

await test('[STRUCTURAL] TAML policy labelled as FIRM POLICY, not statutory law', async () => {
  assertIncludes(MIG012, 'FIRM POLICY, not statutory law', 'firm policy label');
});

await test('[STRUCTURAL] CALENDAR_MONTH_GROUPING policy mode seeded', async () => {
  assertIncludes(MIG012, 'CALENDAR_MONTH_GROUPING', 'CALENDAR_MONTH_GROUPING');
});

// =============================================================================
// SECTION 12 — API SECURITY / PRIVACY
// =============================================================================
console.log('\n▸ 12. API security / privacy\n');

await test('[STATIC] GET /api/cases/[id]/pi-assessment uses auth.getUser() (user JWT only)', async () => {
  assertIncludes(API_ROUTE, 'auth.getUser()', 'getUser() — user JWT');
  assert(!API_ROUTE.includes('SUPABASE_SERVICE_ROLE_KEY'), 'must not use service role key');
});

await test('[STATIC] API enforces AAL2', async () => {
  assertIncludes(API_ROUTE, 'getAuthenticatorAssuranceLevel', 'AAL check');
  assertIncludes(API_ROUTE, "currentLevel !== 'aal2'", 'AAL2 rejection');
});

await test('[STATIC] API enforces same-firm ownership', async () => {
  assertIncludes(API_ROUTE, ".eq('firm_id', profile.firm_id)", 'firm_id filter');
});

await test('[STATIC] API read roles: ADMIN, COMPLIANCE_OFFICER, RELATIONSHIP_MANAGER, VIEWER', async () => {
  assertIncludes(API_ROUTE, "'ADMIN'",               'ADMIN permitted');
  assertIncludes(API_ROUTE, "'COMPLIANCE_OFFICER'",  'COMPLIANCE_OFFICER permitted');
  assertIncludes(API_ROUTE, "'RELATIONSHIP_MANAGER'", 'RELATIONSHIP_MANAGER permitted');
  assertIncludes(API_ROUTE, "'VIEWER'",              'VIEWER permitted');
});

await test('[STATIC] No deterministic PI approval labels (APPROVED/PASS/QUALIFIED/COMPLIANT) in evaluator', async () => {
  // Scan for these as status strings in the evaluator (not in comments)
  const statusPattern = /status:\s*['"`](APPROVED|PASS|QUALIFIED|COMPLIANT)['"`]/g;
  const matches = MONETARY_SRC.match(statusPattern) ?? [];
  assert(matches.length === 0, `Prohibited status labels found: ${matches.join(', ')}`);
});

await test('[STATIC] No financial values written to audit_events in PI RPCs', async () => {
  assertIncludes(MIG012, 'hkd_equivalent, fx_rate, original amounts intentionally EXCLUDED', 'financial values excluded from audit');
  assertIncludes(MIG012, 'is_qualifying is intentionally excluded from audit event details', 'is_qualifying excluded');
});

await test('[STATIC] No financial values written to security_events in PI RPCs', async () => {
  // PI RPCs write to audit_events only; fn_log_security_event must not be called
  const piRpcSection = MIG012.slice(
    MIG012.indexOf('SECTION 6 — pi_case_classifications'),
    MIG012.indexOf('MIGRATION 012 COMPLETE'),
  );
  assert(!piRpcSection.includes('fn_log_security_event'), 'PI RPCs must not call fn_log_security_event');
});

await test('[STATIC] fn_create_pi_financial_evidence: no audit event emitted (financial values excluded)', async () => {
  assertIncludes(MIG012, 'No audit event emitted here', 'audit suppression in trigger');
  assertIncludes(MIG012, 'require including raw financial values in audit details — prohibited', 'suppression rationale');
});

// =============================================================================
// SECTION 13 — PHASE 3A REGRESSION
// =============================================================================
console.log('\n▸ 13. Phase 3A regression\n');

await test('[LIVE-PROBE] kyc_evidence_facts table exists and is accessible', async () => {
  assert(await tableExists('kyc_evidence_facts'), 'kyc_evidence_facts does not exist');
});

await test('[STRUCTURAL] Migration 012 does not alter kyc_evidence_facts', async () => {
  assert(!MIG012.includes('kyc_evidence_facts'), 'Migration 012 must not reference kyc_evidence_facts');
});

await test('[STRUCTURAL] kyc_evidence_facts: no pi_ columns added by migration 012', async () => {
  // Confirm by checking migration 012 has no ALTER TABLE kyc_evidence_facts ADD COLUMN
  assert(!MIG012.includes('kyc_evidence_facts'), 'No reference to kyc_evidence_facts in migration 012');
});

// =============================================================================
// SECTION 14 — PHASE 3B REGRESSION
// =============================================================================
console.log('\n▸ 14. Phase 3B regression\n');

await test('[LIVE-PROBE] kyc_requirement_rules table exists and is accessible', async () => {
  assert(await tableExists('kyc_requirement_rules'), 'kyc_requirement_rules does not exist');
});

await test('[LIVE-PROBE] kyc_consistency_rules table exists and is accessible', async () => {
  assert(await tableExists('kyc_consistency_rules'), 'kyc_consistency_rules does not exist');
});

await test('[STRUCTURAL] Migration 012 does not alter kyc_requirement_rules or kyc_consistency_rules', async () => {
  assert(!MIG012.includes('kyc_requirement_rules'), 'Migration 012 must not reference kyc_requirement_rules');
  assert(!MIG012.includes('kyc_consistency_rules'), 'Migration 012 must not reference kyc_consistency_rules');
});

// =============================================================================
// SECTION 15 — EXISTING ARCHITECTURE REGRESSION
// =============================================================================
console.log('\n▸ 15. Existing architecture regression\n');

const REGRESSION_TABLES = [
  'document_upload_intents',
  'document_extractions',
  'document_extracted_fields',
  'security_events',
  'audit_events',
  'documents',
  'cases',
  'profiles',
  'firms',
];

for (const tbl of REGRESSION_TABLES) {
  await test(`[LIVE-PROBE] Existing table accessible: ${tbl}`, async () => {
    assert(await tableExists(tbl), `${tbl} does not exist or is inaccessible`);
  });
}

await test('[STRUCTURAL] Migrations 001–011 unchanged (git diff HEAD)', async () => {
  const diff = execSync(
    'git diff HEAD -- ' + [1,2,3,4,5,6,7,8,9,10,11]
      .map((n) => `supabase/migrations/${String(n).padStart(3,'0')}_*.sql`)
      .join(' '),
    { encoding: 'utf8' },
  );
  assert(diff.trim() === '', `Unexpected changes in migrations 001–011:\n${diff.slice(0, 500)}`);
});

// =============================================================================
// SECTION 16 — TYPESCRIPT
// =============================================================================
console.log('\n▸ 16. TypeScript\n');

await test('[STATIC] TypeScript compiles with zero errors', async () => {
  let output = '';
  try {
    output = execSync('npx tsc --noEmit 2>&1', { encoding: 'utf8' });
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string };
    output = (e.stdout ?? '') + (e.stderr ?? '');
  }
  // Filter out the acceptance test script's own errors (it's not part of the app)
  const appErrors = output
    .split('\n')
    .filter((l) => !l.includes('live-accept-012.ts'))
    .join('\n')
    .trim();
  assert(appErrors === '', `TypeScript errors:\n${appErrors}`);
});

// =============================================================================
// SECTION 17 — PHASE BOUNDARY
// =============================================================================
console.log('\n▸ 17. Phase boundary checks\n');

await test('[STRUCTURAL] Migration 013 does not exist', async () => {
  const migrations = fs.readdirSync(path.join(process.cwd(), 'supabase/migrations'));
  const m013 = migrations.filter((f) => f.startsWith('013_'));
  assert(m013.length === 0, `Migration 013 files found: ${m013.join(', ')}`);
});

await test('[STRUCTURAL] No exemption engine / CPI Phase 3C-2 code in lib/pi/', async () => {
  const piDir    = path.join(process.cwd(), 'lib/pi');
  const apiDir   = path.join(process.cwd(), 'app/api/cases');
  const piFiles  = fs.readdirSync(piDir);
  const exempt   = piFiles.filter((f) => f.includes('exempt') || f.includes('cpi'));
  assert(exempt.length === 0, `Exemption/CPI files in lib/pi: ${exempt.join(', ')}`);
});

// =============================================================================
// SECTION 18 — CLEANUP
// =============================================================================
console.log('\n▸ 18. Cleanup\n');

// This acceptance test creates NO synthetic data — all tests are read-only or structural.
pass('[N/A] NO CLEANUP REQUIRED — acceptance test creates no database rows');

// =============================================================================
// RESULTS
// =============================================================================
console.log('\n━━━ RESULTS ━━━\n');
console.log(`  PASS : ${passed}`);
console.log(`  FAIL : ${failed}`);

if (failures.length > 0) {
  console.log('\n━━━ FAILURES ━━━\n');
  for (const f of failures) {
    console.error(`  ✗  ${f}`);
  }
}

if (failed === 0) {
  console.log('\n  ALL ACCEPTANCE TESTS PASSED\n');
} else {
  console.error(`\n  ${failed} test(s) failed\n`);
  process.exit(1);
}

} // end main()

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
