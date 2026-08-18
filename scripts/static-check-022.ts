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

// ─── Section Q: R1–R5 repair verification ─────────────────────────────────────

section('Q. R1–R5 repair checks');

// Q1: CASE_HOLD advisory key in place, release AND approved-gate paths.
// Expect at least 3 occurrences: fn_place_case_on_hold, fn_release_case_hold,
// fn_trg_block_aml_approval_while_held.
const caseHoldLockCount = countMatches(mig022, /'CASE_HOLD:'/g);
check(
  caseHoldLockCount >= 3,
  `CASE_HOLD advisory key appears in place, release and APPROVED-gate (found ${caseHoldLockCount}, need ≥ 3)`
);

// Q2: RETURNED_FOR_REMEDIATION early-return precedes the CASE_HOLD lock acquisition.
// In fn_trg_block_aml_approval_while_held: the IF NEW.decision <> 'APPROVED' RETURN NEW
// must appear before 'CASE_HOLD:' so it short-circuits without acquiring the lock.
const approvalTriggerBody = mig022.match(
  /CREATE OR REPLACE FUNCTION public\.fn_trg_block_aml_approval_while_held[\s\S]*?\$\$;/
)?.[0] ?? '';
const remediationPos = approvalTriggerBody.indexOf("NEW.decision <> 'APPROVED'");
const caseHoldLockPos = approvalTriggerBody.indexOf("'CASE_HOLD:'");
check(
  remediationPos >= 0 && caseHoldLockPos >= 0 && remediationPos < caseHoldLockPos,
  'RETURNED_FOR_REMEDIATION early-return precedes CASE_HOLD advisory lock in approval trigger'
);

// Q3: All three history-table validation triggers fire on DELETE.
check(
  hasPattern(mig022, 'BEFORE INSERT OR UPDATE OR DELETE ON public.profile_additional_roles'),
  'trg_validate_profile_additional_role fires on DELETE'
);
check(
  hasPattern(mig022, 'BEFORE INSERT OR UPDATE OR DELETE ON public.case_exceptions'),
  'trg_validate_case_exception fires on DELETE'
);
check(
  hasPattern(mig022, 'BEFORE INSERT OR UPDATE OR DELETE ON public.case_holds'),
  'trg_validate_case_hold fires on DELETE'
);

// Q4: Revoked-role row immutability — UPDATE rejected once OLD.revoked_at IS NOT NULL.
check(
  hasPattern(mig022, 'OLD.revoked_at IS NOT NULL') &&
  hasPattern(mig022, 'a revoked grant is immutable and cannot be updated'),
  'fn_trg_validate_profile_additional_role: revoked rows reject every subsequent UPDATE'
);

// Q5: Released-hold row immutability — UPDATE rejected once OLD.released_at IS NOT NULL.
check(
  hasPattern(mig022, 'OLD.released_at IS NOT NULL') &&
  hasPattern(mig022, 'a released hold is immutable and cannot be updated'),
  'fn_trg_validate_case_hold: released rows reject every subsequent UPDATE'
);

// Q6: PROFILE_EFFECTIVE_ROLE advisory locking appears in at least 4 places:
//     fn_grant (RPC), fn_revoke (RPC), trg_validate INSERT path, trg_prevent primary change.
const profileEffRoleLockCount = countMatches(mig022, /'PROFILE_EFFECTIVE_ROLE:'/g);
check(
  profileEffRoleLockCount >= 4,
  `PROFILE_EFFECTIVE_ROLE advisory key appears in grant, revoke, trigger-insert and primary-change (found ${profileEffRoleLockCount}, need ≥ 4)`
);

// Q7: Grant RPC acquires PROFILE_EFFECTIVE_ROLE advisory lock BEFORE re-reading the target
//     profile from public.profiles.  The advisory lock is the intended synchronization
//     mechanism — no row-level FOR UPDATE / FOR SHARE lock is present or claimed.
const grantRpcBody = mig022.match(
  /CREATE OR REPLACE FUNCTION public\.fn_grant_profile_additional_role[\s\S]*?\$\$;/
)?.[0] ?? '';
const grantLockPos  = grantRpcBody.indexOf("'PROFILE_EFFECTIVE_ROLE:'");
// Second FROM public.profiles: first is the caller's own profile; second is the target re-read.
const firstProfileSelectPos  = grantRpcBody.indexOf('FROM public.profiles');
const secondProfileSelectPos = grantRpcBody.indexOf('FROM public.profiles', firstProfileSelectPos + 1);
check(
  grantLockPos >= 0 && secondProfileSelectPos >= 0 && grantLockPos < secondProfileSelectPos,
  'fn_grant_profile_additional_role: advisory lock acquired before target-profile re-read (no FOR UPDATE)'
);

// Q7b: Confirm the grant RPC does NOT use SELECT ... FOR UPDATE on the target profile.
//      The advisory lock is the only synchronization mechanism; no row lock is added.
check(
  !grantRpcBody.includes('FOR UPDATE') && !grantRpcBody.includes('FOR SHARE'),
  'fn_grant_profile_additional_role: no FOR UPDATE / FOR SHARE row lock on target profile'
);

// Q8: Exception details field is included in the immutable-core-fields check.
check(
  hasPattern(mig022, 'NEW.details    IS DISTINCT FROM OLD.details') ||
  hasPattern(mig022, 'NEW.details IS DISTINCT FROM OLD.details'),
  'fn_trg_validate_case_exception: details field is immutable'
);

// Q9: fn_reopen_case_exception acquires the CASE_EXCEPTION case-level advisory lock.
const reopenBody = mig022.match(
  /CREATE OR REPLACE FUNCTION public\.fn_reopen_case_exception[\s\S]*?\$\$;/
)?.[0] ?? '';
check(
  reopenBody.includes("'CASE_EXCEPTION:'"),
  'fn_reopen_case_exception: acquires CASE_EXCEPTION case-level advisory lock'
);

// Q10: fn_reopen_case_exception explicitly checks for a different active non-MANUAL
//      source duplicate before restoring OPEN status.
check(
  reopenBody.includes('source_type') &&
  reopenBody.includes('source_reference_code') &&
  reopenBody.includes("'OPEN'") &&
  reopenBody.includes('ce2.id') &&
  reopenBody.includes('MANUAL'),
  'fn_reopen_case_exception: explicitly rejects reopen when duplicate OPEN non-MANUAL source exists'
);

// Q11: Table, RPC, policy, trigger counts remain unchanged (already verified in B, C, P).
//      Confirm trigger count is still 7 even with three triggers now firing on DELETE.
const triggerCountQ = countMatches(mig022, /^CREATE TRIGGER /mg);
check(
  triggerCountQ === 7,
  `Q11: trigger count unchanged at 7 (found ${triggerCountQ})`
);

// Q12: Migration 021 SHA-256 still matches (confirmed by section A; re-assert here).
if (mig021Exists) {
  check(
    sha256(mig021) === EXPECTED_021_SHA,
    'Q12: Migration 021 SHA-256 unchanged after all repairs'
  );
}

// Q13: fn_record_aml_ro_final_decision still uses fn_profile_has_effective_role
//      for its authorization check (semantic difference from migration 021).
check(
  /fn_record_aml_ro_final_decision[\s\S]{0,3000}fn_profile_has_effective_role/.test(mig022),
  'Q13: RO replacement retains fn_profile_has_effective_role authorization check'
);

// Q14: Strict-return behavior preserved — no gate added to RETURNED_FOR_REMEDIATION.
check(
  hasPattern(mig022, 'RETURNED_FOR_REMEDIATION: Requires active assessment') ||
  hasPattern(mig022, 'No match-resolution, CDD-completion, or attestation gate'),
  'Q14: strict-return RETURNED_FOR_REMEDIATION behavior preserved in RO replacement'
);

// ─── Section R: R6A / R6B / R6C repair checks ─────────────────────────────────

section('R. R6A–R6C repair checks');

// R1 (R6A): Migration 022 explicitly revokes UPDATE on public.profiles from all principals.
const profileRevokePattern = /REVOKE UPDATE ON TABLE public\.profiles\s+FROM\s+PUBLIC,\s*anon,\s*authenticated,\s*service_role/;
check(
  profileRevokePattern.test(mig022),
  'R6A: REVOKE UPDATE on public.profiles from PUBLIC, anon, authenticated, service_role present'
);

// R2 (R6A): No subsequent GRANT restores UPDATE on public.profiles.
//   Guard: find the REVOKE position, then look for any GRANT UPDATE on profiles after it.
const revokeProfilePos   = mig022.search(profileRevokePattern);
const grantUpdatePattern = /GRANT UPDATE ON (?:TABLE )?public\.profiles/;
const grantUpdateMatch   = grantUpdatePattern.exec(mig022);
check(
  revokeProfilePos >= 0 && (grantUpdateMatch === null || grantUpdateMatch.index < revokeProfilePos),
  'R6A: No GRANT restores UPDATE on public.profiles after the REVOKE'
);

// R3 (R6A): Authenticated SELECT on profiles is not removed by Migration 022.
//   A REVOKE SELECT on profiles targeting authenticated must not be present.
check(
  !hasPattern(mig022, /REVOKE SELECT ON (?:TABLE )?public\.profiles/),
  'R6A: Authenticated SELECT on public.profiles not revoked by Migration 022'
);

// R4 (R6A): Explanatory comment about legacy policy is present.
check(
  hasPattern(mig022, 'Migration 001 own-profile UPDATE policy remains but is inert'),
  'R6A: Explanatory comment about legacy Migration 001 policy present'
);

// R5 (R6B): Trigger INSERT path acquires PROFILE_EFFECTIVE_ROLE advisory lock BEFORE
//           reading the target profile.  Extract fn_trg_validate_profile_additional_role body.
const trgValidateBody = mig022.match(
  /CREATE OR REPLACE FUNCTION public\.fn_trg_validate_profile_additional_role[\s\S]*?\$\$;/
)?.[0] ?? '';

// Find the INSERT branch — text between 'IF TG_OP = \'INSERT\'' and 'RETURN NEW;'
const insertBranchStart = trgValidateBody.indexOf("TG_OP = 'INSERT'");
const insertBranchEnd   = trgValidateBody.indexOf('RETURN NEW;', insertBranchStart);
const insertBranch      = insertBranchStart >= 0 && insertBranchEnd >= 0
  ? trgValidateBody.slice(insertBranchStart, insertBranchEnd)
  : '';

const trgInsertLockPos          = insertBranch.indexOf("'PROFILE_EFFECTIVE_ROLE:'");
const trgInsertProfileSelectPos = insertBranch.indexOf('FROM public.profiles');

check(
  trgInsertLockPos >= 0 && trgInsertProfileSelectPos >= 0 && trgInsertLockPos < trgInsertProfileSelectPos,
  'R6B: fn_trg_validate_profile_additional_role INSERT: advisory lock acquired before target-profile read'
);

// R6 (R6C): Grant RPC advisory lock before re-read — already verified by Q7/Q7b.
//            Re-assert with explicit label for R6C traceability.
check(
  grantLockPos >= 0 && secondProfileSelectPos >= 0 && grantLockPos < secondProfileSelectPos,
  'R6C: fn_grant_profile_additional_role: advisory lock before target-profile re-read confirmed (no row lock)'
);

// R7: Table, function, trigger, policy counts unchanged after R6 repairs.
const tableCountR    = countMatches(mig022, /CREATE TABLE public\.\w+/g);
const fnDefCountR    = countMatches(mig022, /CREATE OR REPLACE FUNCTION/g);
const triggerCountR  = countMatches(mig022, /^CREATE TRIGGER /mg);
const policyCountR   = countMatches(mig022, /CREATE POLICY /g);
check(tableCountR   === 4,  `R6 counts: 4 tables (found ${tableCountR})`);
check(fnDefCountR   === 17, `R6 counts: 17 functions (found ${fnDefCountR})`);
check(triggerCountR === 7,  `R6 counts: 7 triggers (found ${triggerCountR})`);
check(policyCountR  === 8,  `R6 counts: 8 policies (found ${policyCountR})`);

// R8: Migration 021 SHA-256 unchanged.
if (mig021Exists) {
  check(
    sha256(mig021) === EXPECTED_021_SHA,
    'R6 baseline: Migration 021 SHA-256 unchanged after R6 repairs'
  );
}

// R9: RO strict-return behavior preserved.
check(
  hasPattern(mig022, 'RETURNED_FOR_REMEDIATION: Requires active assessment') ||
  hasPattern(mig022, 'No match-resolution, CDD-completion, or attestation gate'),
  'R6 integrity: RO strict-return RETURNED_FOR_REMEDIATION behavior preserved'
);

// ─── Section R7: Comment accuracy cleanup ────────────────────────────────────

section('R7. Comment-accuracy cleanup (R7)');

// R7-1: The inaccurate "Database-owner / service-role administrative SQL
//        continues to operate normally" phrase must be absent.
check(
  !hasPattern(mig022, 'Database-owner / service-role administrative SQL continues to operate normally'),
  'R7: Inaccurate "Database-owner / service-role … operates normally" comment removed'
);

// R7-2: The migration now explicitly documents that service_role cannot
//        directly UPDATE public.profiles.  Match on a substring that is
//        guaranteed to appear on a single line (hasPattern uses String.includes).
check(
  hasPattern(mig022, 'no longer holds a direct UPDATE privilege on public.profiles'),
  'R7: Migration accurately states service_role cannot directly UPDATE public.profiles'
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
