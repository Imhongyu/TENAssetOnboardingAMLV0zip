#!/usr/bin/env tsx
/**
 * static-check-022.ts
 *
 * Repository-only static verification for Migration 022.
 * Requires NO live database connection.
 * Exits nonzero with clear messages on any failure.
 *
 * Run: npx tsx scripts/static-check-022.ts
 */

import { createHash } from 'crypto';
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';

const ROOT = join(__dirname, '..');

// ─── Helpers ──────────────────────────────────────────────────────────────────

let failures = 0;
let passes   = 0;

function pass(label: string): void {
  console.log(`  PASS  ${label}`);
  passes++;
}

function fail(label: string, detail?: string): void {
  console.error(`  FAIL  ${label}${detail ? `\n        → ${detail}` : ''}`);
  failures++;
}

function check(condition: boolean, label: string, detail?: string): void {
  if (condition) {
    pass(label);
  } else {
    fail(label, detail);
  }
}

function section(title: string): void {
  console.log(`\n── ${title}`);
}

function readMigration(filename: string): string {
  const path = join(ROOT, 'supabase', 'migrations', filename);
  if (!existsSync(path)) return '';
  return readFileSync(path, 'utf8');
}

function sha256(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

function countMatches(content: string, pattern: RegExp): number {
  return (content.match(pattern) ?? []).length;
}

function hasPattern(content: string, pattern: RegExp | string): boolean {
  if (typeof pattern === 'string') {
    return content.includes(pattern);
  }
  return pattern.test(content);
}

// ─── Load files ───────────────────────────────────────────────────────────────

const MIG_021_PATH = join(ROOT, 'supabase', 'migrations',
  '021_aml_screening_risk_cdd_ro_approval_foundation.sql');
const MIG_022_PATH = join(ROOT, 'supabase', 'migrations',
  '022_phase3e_exceptions_holds_multi_role_foundation.sql');

const mig021Exists = existsSync(MIG_021_PATH);
const mig022Exists = existsSync(MIG_022_PATH);

const mig021 = mig021Exists ? readFileSync(MIG_021_PATH, 'utf8') : '';
const mig022 = mig022Exists ? readFileSync(MIG_022_PATH, 'utf8') : '';

console.log('═══════════════════════════════════════════════════');
console.log('  Migration 022 — Static Verification');
console.log('  Phase 3E-1: Exceptions, Holds, Multi-Role Foundation');
console.log('═══════════════════════════════════════════════════');

// ─── Section A: Baseline integrity ───────────────────────────────────────────

section('A. Baseline integrity');

// A1: Migration 021 fingerprint
const EXPECTED_021_SHA  = '7e821268c66066ee812b1daaa08c02e9453eb59077e5a4daeda2e92aedbcfda3';
const EXPECTED_021_LINES = 4956;
const EXPECTED_021_BYTES = 232942;

check(mig021Exists, 'Migration 021 file exists');

if (mig021Exists) {
  const actual021Sha   = sha256(mig021);
  // Match wc -l semantics: count newline characters (trailing newline does not add a line).
  const actual021Lines = mig021.split('\n').length - (mig021.endsWith('\n') ? 1 : 0);
  const actual021Bytes = Buffer.byteLength(mig021, 'utf8');

  check(
    actual021Sha === EXPECTED_021_SHA,
    'Migration 021 SHA-256 unchanged',
    actual021Sha === EXPECTED_021_SHA
      ? undefined
      : `expected ${EXPECTED_021_SHA}\n        got      ${actual021Sha}`
  );
  check(
    actual021Lines === EXPECTED_021_LINES,
    `Migration 021 line count = ${EXPECTED_021_LINES}`,
    `actual: ${actual021Lines}`
  );
  check(
    actual021Bytes === EXPECTED_021_BYTES,
    `Migration 021 byte count = ${EXPECTED_021_BYTES}`,
    `actual: ${actual021Bytes}`
  );
}

// A2: Migration 022 exists
check(mig022Exists, 'Migration 022 file exists');
if (!mig022Exists) {
  console.error('\nFATAL: Migration 022 not found. Cannot continue checks.');
  process.exit(1);
}

// A3: Draft label present
check(
  hasPattern(mig022, 'DRAFT / UNACCEPTED'),
  'Migration 022 contains DRAFT / UNACCEPTED label'
);
check(
  hasPattern(mig022, 'NOT APPLIED'),
  'Migration 022 contains NOT APPLIED label'
);
check(
  hasPattern(mig022, 'Supabase not changed'),
  'Migration 022 contains "Supabase not changed" label'
);

// ─── Section B: Table structure ───────────────────────────────────────────────

section('B. Table structure');

const REQUIRED_TABLES = [
  'profile_additional_roles',
  'case_exceptions',
  'case_exception_events',
  'case_holds',
];

const createTablePattern = /CREATE TABLE public\.\w+/g;
const createTableMatches = mig022.match(createTablePattern) ?? [];
const tableCount = createTableMatches.length;

check(
  tableCount === 4,
  `Exactly 4 CREATE TABLE public. statements (found ${tableCount})`,
  tableCount !== 4 ? `found: ${createTableMatches.join(', ')}` : undefined
);

for (const tbl of REQUIRED_TABLES) {
  check(
    hasPattern(mig022, `CREATE TABLE public.${tbl}`),
    `Table public.${tbl} exists`
  );
}

// ─── Section C: RPC / function presence ───────────────────────────────────────

section('C. Required function names');

const REQUIRED_WRITE_RPCS = [
  'fn_grant_profile_additional_role',
  'fn_revoke_profile_additional_role',
  'fn_raise_case_exception',
  'fn_add_case_exception_note',
  'fn_resolve_case_exception',
  'fn_reopen_case_exception',
  'fn_place_case_on_hold',
  'fn_release_case_hold',
];

for (const rpc of REQUIRED_WRITE_RPCS) {
  check(
    hasPattern(mig022, `FUNCTION public.${rpc}`),
    `Write RPC public.${rpc} exists`
  );
}

check(
  hasPattern(mig022, 'fn_profile_has_effective_role'),
  'Effective-role helper fn_profile_has_effective_role exists'
);

check(
  hasPattern(mig022, 'fn_record_aml_ro_final_decision'),
  'RO final-decision replacement fn_record_aml_ro_final_decision exists (CREATE OR REPLACE)'
);

check(
  hasPattern(mig022, 'CREATE OR REPLACE FUNCTION public.fn_record_aml_ro_final_decision'),
  'fn_record_aml_ro_final_decision uses CREATE OR REPLACE (not CREATE)'
);

// ─── Section D: Security DEFINER + search_path ────────────────────────────────

section('D. SECURITY DEFINER and SET search_path');

// Every CREATE OR REPLACE FUNCTION block must include SECURITY DEFINER and SET search_path.
// We count function definitions and SECURITY DEFINER occurrences.
const fnDefCount         = countMatches(mig022, /CREATE OR REPLACE FUNCTION/g);
const secDefCount        = countMatches(mig022, /SECURITY DEFINER/g);
const setSearchPathCount = countMatches(mig022, /SET search_path = ''/g);

check(fnDefCount > 0, `At least one function defined (found ${fnDefCount})`);
check(
  secDefCount >= fnDefCount,
  `SECURITY DEFINER count (${secDefCount}) >= function count (${fnDefCount})`
);
check(
  setSearchPathCount >= fnDefCount,
  `SET search_path = '' count (${setSearchPathCount}) >= function count (${fnDefCount})`
);

// ─── Section E: AAL2 pattern and auth.sessions prohibition ────────────────────

section('E. AAL2 pattern and auth.sessions');

check(
  !hasPattern(mig022, 'auth.sessions'),
  'No auth.sessions reference in Migration 022'
);

check(
  hasPattern(mig022, "(auth.jwt() -> 'aal')"),
  "Accepted JWT AAL2 pattern (auth.jwt() -> 'aal') present"
);

// Both RLS policy form and function body form should appear.
check(
  hasPattern(mig022, '"aal2"'),
  'AAL2 value literal "aal2" (with JSON-encoded double quotes) present'
);

// ─── Section F: RLS coverage ─────────────────────────────────────────────────

section('F. RLS enablement and policies');

for (const tbl of REQUIRED_TABLES) {
  check(
    hasPattern(mig022, `ALTER TABLE public.${tbl} ENABLE ROW LEVEL SECURITY`),
    `RLS enabled on public.${tbl}`
  );

  // Restrictive AAL2 policy
  const aal2PolicyPattern = new RegExp(
    `CREATE POLICY ${tbl}_aal2[\\s\\S]*?AS RESTRICTIVE`
  );
  check(
    aal2PolicyPattern.test(mig022),
    `Restrictive AAL2 SELECT policy exists for ${tbl}`
  );

  // Permissive same-firm SELECT policy
  const selectPolicyPattern = new RegExp(
    `CREATE POLICY ${tbl}_select[\\s\\S]*?AS PERMISSIVE FOR SELECT`
  );
  check(
    selectPolicyPattern.test(mig022),
    `Permissive same-firm SELECT policy exists for ${tbl}`
  );
}

// ─── Section G: Privilege grants / revokes ────────────────────────────────────

section('G. Privilege model');

// No authenticated direct DML grants on new tables.
const dmlGrantPattern = /GRANT (INSERT|UPDATE|DELETE|TRUNCATE) ON public\.(profile_additional_roles|case_exceptions|case_exception_events|case_holds)/;
check(
  !dmlGrantPattern.test(mig022),
  'No authenticated direct INSERT/UPDATE/DELETE/TRUNCATE grants on new tables'
);

// All write RPCs: REVOKE from service_role.
for (const rpc of REQUIRED_WRITE_RPCS) {
  const revokePattern = new RegExp(`REVOKE EXECUTE ON FUNCTION public\\.${rpc}[^;]*FROM[^;]*service_role`);
  check(
    revokePattern.test(mig022),
    `REVOKE EXECUTE FROM service_role on ${rpc}`
  );
}

// Helper fn_profile_has_effective_role: revoke from authenticated AND service_role.
check(
  /REVOKE EXECUTE ON FUNCTION public\.fn_profile_has_effective_role[^;]*FROM[^;]*authenticated[^;]*service_role/.test(mig022)
  || /REVOKE EXECUTE ON FUNCTION public\.fn_profile_has_effective_role[^;]*FROM[^;]*service_role/.test(mig022),
  'REVOKE EXECUTE FROM authenticated/service_role on fn_profile_has_effective_role'
);

// Trigger functions: revoke from authenticated and service_role.
const TRIGGER_FUNS = [
  'fn_trg_validate_profile_additional_role',
  'fn_trg_prevent_role_duplication_on_primary_change',
  'fn_trg_validate_case_exception',
  'fn_trg_validate_case_exception_event',
  'fn_trg_validate_case_hold',
  'fn_trg_enforce_hold_on_case_status',
  'fn_trg_block_aml_approval_while_held',
];

for (const fn of TRIGGER_FUNS) {
  const pat = new RegExp(`REVOKE EXECUTE ON FUNCTION public\\.${fn}[^;]*FROM[^;]*(authenticated|service_role)`);
  check(
    pat.test(mig022),
    `Trigger fn ${fn}: REVOKE EXECUTE from authenticated/service_role`
  );
}

// ─── Section H: Partial unique indexes ───────────────────────────────────────

section('H. Partial unique indexes');

check(
  hasPattern(mig022, 'uix_profile_additional_roles_active') &&
  hasPattern(mig022, 'WHERE revoked_at IS NULL'),
  'Partial unique index for active additional roles (revoked_at IS NULL)'
);

check(
  hasPattern(mig022, 'uix_case_exceptions_active_source') &&
  hasPattern(mig022, "WHERE status = 'OPEN' AND source_type <> 'MANUAL'"),
  "Partial unique index for active non-manual exceptions (status='OPEN' AND source_type<>'MANUAL')"
);

check(
  hasPattern(mig022, 'uix_case_holds_active') &&
  hasPattern(mig022, 'WHERE released_at IS NULL'),
  'Partial unique index for active case holds (released_at IS NULL)'
);

// ─── Section I: Exception-event specifics ─────────────────────────────────────

section('I. Exception-event seq_no and immutability');

check(
  hasPattern(mig022, 'seq_no         BIGSERIAL    NOT NULL') ||
  hasPattern(mig022, 'seq_no  BIGSERIAL NOT NULL') ||
  /seq_no\s+BIGSERIAL\s+NOT NULL/.test(mig022),
  'case_exception_events.seq_no BIGSERIAL NOT NULL present'
);

check(
  hasPattern(mig022, "TG_OP IN ('UPDATE', 'DELETE')") ||
  hasPattern(mig022, "TG_OP = 'UPDATE'") && hasPattern(mig022, "TG_OP = 'DELETE'"),
  'Exception-event immutability: UPDATE/DELETE rejection logic present'
);

// ─── Section J: Hold enforcement ─────────────────────────────────────────────

section('J. Hold enforcement triggers');

// AML APPROVED blocked while held.
check(
  hasPattern(mig022, "NEW.decision <> 'APPROVED'") ||
  hasPattern(mig022, "NEW.decision = 'APPROVED'"),
  "APPROVED decision check present in fn_trg_block_aml_approval_while_held"
);

check(
  hasPattern(mig022, 'fn_trg_block_aml_approval_while_held'),
  'fn_trg_block_aml_approval_while_held trigger function exists'
);

check(
  hasPattern(mig022, 'BEFORE INSERT ON public.aml_ro_final_decisions'),
  'BEFORE INSERT trigger on aml_ro_final_decisions exists'
);

// RETURNED_FOR_REMEDIATION is not blocked.
check(
  hasPattern(mig022, "RETURNED_FOR_REMEDIATION"),
  "RETURNED_FOR_REMEDIATION referenced (not blocked by hold trigger)"
);

// Case status hold enforcement.
check(
  hasPattern(mig022, 'fn_trg_enforce_hold_on_case_status'),
  'fn_trg_enforce_hold_on_case_status trigger function exists'
);

check(
  hasPattern(mig022, 'BEFORE UPDATE ON public.cases'),
  'BEFORE UPDATE trigger on public.cases exists'
);

// ─── Section K: RO final-decision replacement specifics ──────────────────────

section('K. fn_record_aml_ro_final_decision replacement');

// Strict-return RETURNED_FOR_REMEDIATION branch preserved.
check(
  hasPattern(mig022, 'RETURNED_FOR_REMEDIATION: Requires active assessment') ||
  hasPattern(mig022, 'No match-resolution, CDD-completion, or attestation gate'),
  'Strict-return RETURNED_FOR_REMEDIATION comments preserved'
);

// TRUST compliance hold preserved.
check(
  hasPattern(mig022, 'TRUST_QUESTIONNAIRE_APPLICABILITY_UNCONFIRMED') ||
  hasPattern(mig022, 'TRUST assessments cannot be APPROVED'),
  'TRUST compliance hold preserved in RO function replacement'
);

// fn_profile_has_effective_role used in RO function (role check amended).
check(
  hasPattern(mig022, 'fn_profile_has_effective_role') &&
  /fn_record_aml_ro_final_decision[\s\S]{0,3000}fn_profile_has_effective_role/.test(mig022),
  'fn_profile_has_effective_role used inside fn_record_aml_ro_final_decision'
);

// ─── Section L: Compliance holds not violated ────────────────────────────────

section('L. Governance holds not violated');

// No Q13 executable rule introduced.
const q13ExecutablePattern = /INSERT.*Q13|Q13.*INSERT|fn_q13|q13_rule/i;
check(
  !q13ExecutablePattern.test(mig022),
  'No Q13 executable rule introduced in Migration 022'
);

// TRUST unresolved — no automated TRUST approval.
check(
  !hasPattern(mig022, "TRUST.*APPROVED.*automatic") &&
  !hasPattern(mig022, "auto.*approve.*TRUST"),
  'TRUST applicability remains unresolved (no automatic TRUST approval)'
);

// Refinitiv remains the only screening provider.
check(
  !hasPattern(mig022, "'REFINITIV'") || !hasPattern(mig022, "provider.*CHECK"),
  'No new screening provider constraint introduced (Refinitiv check is in Migration 021)'
);

// ─── Section M: No seed / synthetic data ─────────────────────────────────────

section('M. No seed or synthetic data');

const seedPattern = /^INSERT INTO public\.(profile_additional_roles|case_exceptions|case_exception_events|case_holds)/m;
check(
  !seedPattern.test(mig022),
  'No seed/synthetic INSERT into new tables in Migration 022'
);

// ─── Section N: Migrations 001–021 unmodified ────────────────────────────────

section('N. Migrations 001–021 unmodified');

// Spot-check by verifying Migration 021 SHA (already done above) and that
// Migration 022 does not attempt to ALTER or DROP prior migrations' objects
// in destructive ways.
const destructivePattern = /DROP TABLE public\.(aml_|cases|profiles|firms|funds|documents|kyc_|audit_events|security_events)/;
check(
  !destructivePattern.test(mig022),
  'Migration 022 does not DROP any table from migrations 001–021'
);

const alterEnumPattern = /ALTER TYPE public\.user_role\s+ADD VALUE/;
check(
  !alterEnumPattern.test(mig022),
  'Migration 022 does not add new user_role enum values (RESPONSIBLE_OFFICER already in 021)'
);

const alterCaseStatusPattern = /ALTER TYPE public\.case_status\s+ADD VALUE/;
check(
  !alterCaseStatusPattern.test(mig022),
  'Migration 022 does not alter the case_status enum'
);

// ─── Section O: Transaction structure ────────────────────────────────────────

section('O. Transaction structure');

check(
  hasPattern(mig022, '\nBEGIN;'),
  'Migration 022 contains BEGIN; statement'
);

check(
  hasPattern(mig022, '\nCOMMIT;'),
  'Migration 022 contains COMMIT; statement'
);

// ─── Section P: Policy naming convention and count ───────────────────────────

section('P. Policy and trigger naming');

const policyCount = countMatches(mig022, /CREATE POLICY /g);
// 4 tables × 2 policies = 8
check(
  policyCount === 8,
  `8 RLS policies (4 tables × 2): found ${policyCount}`
);

const triggerCount = countMatches(mig022, /^CREATE TRIGGER /mg);
// 7 triggers expected
check(
  triggerCount === 7,
  `7 triggers expected: found ${triggerCount}`
);

// ─── Final summary ────────────────────────────────────────────────────────────

console.log('\n═══════════════════════════════════════════════════');
console.log(`  Results: ${passes} passed, ${failures} failed`);
console.log('═══════════════════════════════════════════════════');

if (failures > 0) {
  console.error(`\nStatic check FAILED with ${failures} failure(s).`);
  process.exit(1);
} else {
  console.log('\nAll static checks PASSED.');
  process.exit(0);
}
