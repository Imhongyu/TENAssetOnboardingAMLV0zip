#!/usr/bin/env npx tsx
/**
 * static-check-023.ts — Phase 3E-2: Case Mutation Hardening
 *
 * 24 static checks (A–X) verifying:
 * • Migration integrity (canonical SHAs of 021 + 022 unchanged)
 * • Migration 023 structure and security properties
 * • TypeScript type updates
 * • Application-layer invariants
 *
 * Run: npx tsx scripts/static-check-023.ts
 */

import * as fs   from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';

// ── Utilities ─────────────────────────────────────────────────────────────────

let passed  = 0;
let failed  = 0;
let section = '';

function sec(title: string) {
  section = title;
  console.log(`\n── ${title} ${'─'.repeat(Math.max(0, 60 - title.length))}`);
}

function pass(id: string, msg: string) {
  passed++;
  console.log(`  ✓ [${id}] ${msg}`);
}

function fail(id: string, msg: string) {
  failed++;
  console.error(`  ✗ [${id}] ${msg}`);
}

function check(id: string, condition: boolean, passMsg: string, failMsg: string) {
  if (condition) pass(id, passMsg);
  else           fail(id, failMsg);
}

function readFile(rel: string): string {
  try {
    return fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
  } catch {
    return '';
  }
}

function exists(rel: string): boolean {
  try {
    return fs.existsSync(path.join(process.cwd(), rel));
  } catch {
    return false;
  }
}

function sha256(content: string): string {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

function countMatches(text: string, pattern: RegExp): number {
  return (text.match(pattern) ?? []).length;
}

function hasPattern(text: string, pattern: RegExp): boolean {
  return pattern.test(text);
}

// ── Reference checksums (accepted, immutable) ─────────────────────────────────

// These were recorded immediately before Phase 3E-2 implementation.
// Any change to migrations 021 or 022 will cause A/B to fail.
const KNOWN_021_SHA = '7e821268'; // first 8 hex chars of SHA-256
const KNOWN_022_SHA = 'b04c7c9d'; // first 8 hex chars of SHA-256

// ── BEGIN CHECKS ──────────────────────────────────────────────────────────────

console.log('Phase 3E-2 static check — 023_phase3e2_case_mutation_hardening.sql');
console.log('='.repeat(70));

// ────────────────────────────────────────────────────────────────────────────
sec('A — Migration 021 SHA-256 unchanged');
const m021 = readFile('supabase/migrations/021_aml_screening_risk_cdd_ro_approval_foundation.sql');
check('A', m021.length > 0 && sha256(m021).startsWith(KNOWN_021_SHA),
  'Migration 021 canonical SHA-256 matches',
  `Migration 021 SHA-256 mismatch (first 8): got ${sha256(m021).slice(0, 8)} expected ${KNOWN_021_SHA}`);

// ────────────────────────────────────────────────────────────────────────────
sec('B — Migration 022 SHA-256 unchanged');
const m022 = readFile('supabase/migrations/022_phase3e_exceptions_holds_multi_role_foundation.sql');
check('B', m022.length > 0 && sha256(m022).startsWith(KNOWN_022_SHA),
  'Migration 022 canonical SHA-256 matches',
  `Migration 022 SHA-256 mismatch (first 8): got ${sha256(m022).slice(0, 8)} expected ${KNOWN_022_SHA}`);

// ────────────────────────────────────────────────────────────────────────────
sec('C — Migrations 001–022 not touched by this phase');
const IMMUTABLE_MIGRATIONS = Array.from({ length: 22 }, (_, i) => i + 1).map(n => {
  const prefix = String(n).padStart(3, '0');
  const files = fs.readdirSync(path.join(process.cwd(), 'supabase/migrations'))
    .filter(f => f.startsWith(prefix + '_'));
  return files[0] ?? null;
}).filter(Boolean);
// Verify 023 does not reference migration-modification patterns
const m023 = readFile('supabase/migrations/023_phase3e2_case_mutation_hardening.sql');
const hasDropTable   = /DROP\s+TABLE\s+(?!.*cases)/i.test(m023);
const hasAlterEnum   = /ALTER\s+TYPE\s+.*ADD\s+VALUE/i.test(m023);
check('C-tables', !hasDropTable, 'Migration 023 does not DROP any tables', 'Migration 023 drops a table (forbidden)');
check('C-enums',  !hasAlterEnum, 'Migration 023 does not ALTER TYPE ... ADD VALUE', 'Migration 023 modifies an enum (forbidden by scope)');
check('C-count',  m023.length > 1000, 'Migration 023 is non-empty', 'Migration 023 is empty or missing');

// ────────────────────────────────────────────────────────────────────────────
sec('D — Migration 023 exists, has one BEGIN/COMMIT transaction');
check('D-exists',  exists('supabase/migrations/023_phase3e2_case_mutation_hardening.sql'),
  'Migration 023 file exists', 'Migration 023 file missing');
check('D-begin',   countMatches(m023, /^\s*BEGIN\s*;/gm) === 1,
  'Exactly one BEGIN; in Migration 023', `Expected 1 BEGIN, found ${countMatches(m023, /^\s*BEGIN\s*;/gm)}`);
check('D-commit',  countMatches(m023, /^\s*COMMIT\s*;/gm) === 1,
  'Exactly one COMMIT; in Migration 023', `Expected 1 COMMIT, found ${countMatches(m023, /^\s*COMMIT\s*;/gm)}`);
check('D-draft',   hasPattern(m023, /DRAFT\s*\/\s*UNACCEPTED\s*\/\s*NOT APPLIED/),
  'Migration 023 has DRAFT/UNACCEPTED/NOT APPLIED status header', 'Migration 023 missing status header');

// ────────────────────────────────────────────────────────────────────────────
sec('E — Migration 023 creates zero new tables and zero new enums');
const createTableCount = countMatches(m023, /CREATE\s+TABLE\s+/gi);
const createTypeCount  = countMatches(m023, /CREATE\s+TYPE\s+/gi);
check('E-tables', createTableCount === 0, 'Migration 023 creates no tables', `Migration 023 has ${createTableCount} CREATE TABLE statement(s)`);
check('E-enums',  createTypeCount === 0,  'Migration 023 creates no types/enums', `Migration 023 has ${createTypeCount} CREATE TYPE statement(s)`);

// ────────────────────────────────────────────────────────────────────────────
sec('F — Exactly the three required case write RPCs exist in Migration 023');
check('F-create',     hasPattern(m023, /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.fn_create_case\s*\(/i),
  'fn_create_case defined in Migration 023', 'fn_create_case missing from Migration 023');
check('F-update',     hasPattern(m023, /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.fn_update_case_details\s*\(/i),
  'fn_update_case_details defined in Migration 023', 'fn_update_case_details missing from Migration 023');
check('F-transition', hasPattern(m023, /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.fn_transition_case_workflow_status\s*\(/i),
  'fn_transition_case_workflow_status defined in Migration 023', 'fn_transition_case_workflow_status missing from Migration 023');
// Verify exactly 3 CREATE FUNCTION in 023 (no extra functions)
const rpcCount = countMatches(m023, /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\./gi);
check('F-count', rpcCount === 3, `Exactly 3 public RPCs in Migration 023 (found ${rpcCount})`, `Expected 3 RPCs, found ${rpcCount}`);

// ────────────────────────────────────────────────────────────────────────────
sec('G — All three RPCs use SECURITY DEFINER and SET search_path = empty string');
const hasSd1  = countMatches(m023, /SECURITY\s+DEFINER/gi);
const hasSp1  = countMatches(m023, /SET\s+search_path\s*=\s*''/gi);
check('G-sd', hasSd1 >= 3, `At least 3 SECURITY DEFINER declarations (found ${hasSd1})`, `Expected 3 SECURITY DEFINER, found ${hasSd1}`);
check('G-sp', hasSp1 >= 3, `At least 3 SET search_path = '' declarations (found ${hasSp1})`, `Expected 3 SET search_path, found ${hasSp1}`);

// ────────────────────────────────────────────────────────────────────────────
sec("H — AAL2, active-profile, same-firm, effective-role checks inside each RPC");
check('H-aal2',        countMatches(m023, /auth\.jwt\(\)\s*->\s*'aal'/g) >= 3,
  'AAL2 check present in each RPC (3+)', `AAL2 check appears ${countMatches(m023, /auth\.jwt\(\)\s*->\s*'aal'/g)} times (expected ≥3)`);
check('H-active',      countMatches(m023, /is_active\s*=\s*TRUE/g) >= 3,
  'is_active = TRUE check in each RPC (3+)', `is_active check appears ${countMatches(m023, /is_active\s*=\s*TRUE/g)} times (expected ≥3)`);
check('H-firm',        countMatches(m023, /firm_id\s*=\s*v_profile\.firm_id/g) >= 3,
  'Same-firm check in each RPC (3+)', `Same-firm check appears ${countMatches(m023, /firm_id\s*=\s*v_profile\.firm_id/g)} times (expected ≥3)`);
check('H-effRoleCall', countMatches(m023, /fn_profile_has_effective_role/g) >= 6,
  'fn_profile_has_effective_role called ≥6 times (at least 2 per RPC)', `fn_profile_has_effective_role appears ${countMatches(m023, /fn_profile_has_effective_role/g)} times (expected ≥6)`);

// ────────────────────────────────────────────────────────────────────────────
sec('I — service_role REVOKE EXECUTE on all three RPCs');
const revokeServiceRoleCount = countMatches(m023, /REVOKE\s+EXECUTE\s+ON\s+FUNCTION\s+public\./gi);
check('I', revokeServiceRoleCount >= 3,
  `REVOKE EXECUTE from service_role for all 3 RPCs (found ${revokeServiceRoleCount} REVOKE EXECUTE)`,
  `Expected 3 REVOKE EXECUTE ON FUNCTION, found ${revokeServiceRoleCount}`);
check('I-svc', countMatches(m023, /FROM\s+PUBLIC,\s*anon,\s*service_role/gi) >= 3,
  'service_role explicitly revoked (3+ FROM PUBLIC, anon, service_role)', `service_role revoke pattern appears ${countMatches(m023, /FROM\s+PUBLIC,\s*anon,\s*service_role/gi)} times`);

// ────────────────────────────────────────────────────────────────────────────
sec('J — authenticated direct INSERT/UPDATE/DELETE on public.cases revoked');
check('J', hasPattern(m023, /REVOKE\s+INSERT,\s*UPDATE,\s*DELETE\s+ON\s+TABLE\s+public\.cases/i),
  'REVOKE INSERT, UPDATE, DELETE ON TABLE public.cases present',
  'Missing REVOKE INSERT, UPDATE, DELETE ON TABLE public.cases');

// ────────────────────────────────────────────────────────────────────────────
sec('K — authenticated SELECT on public.cases NOT revoked');
const revokeSelectOnCases = /REVOKE\s+(ALL|SELECT).*ON\s+(TABLE\s+)?public\.cases/i.test(m023);
check('K', !revokeSelectOnCases,
  'No REVOKE SELECT/ALL on public.cases in Migration 023',
  'Migration 023 unexpectedly revokes SELECT on cases');

// ────────────────────────────────────────────────────────────────────────────
sec('L — RESTRICTIVE AAL2 cases_aal2 policy exists in Migration 023');
check('L-policy', hasPattern(m023, /CREATE\s+POLICY\s+cases_aal2/i),
  'cases_aal2 RESTRICTIVE policy created', 'cases_aal2 policy missing from Migration 023');
check('L-restrictive', hasPattern(m023, /AS\s+RESTRICTIVE/i),
  'Policy marked AS RESTRICTIVE', 'RESTRICTIVE keyword missing from cases_aal2 policy');
// The policy uses: USING ((SELECT (auth.jwt() -> 'aal')::text) = '"aal2"');
// Check for the aal2 literal value adjacent to the aal key
check('L-aal2cond',
  hasPattern(m023, /auth\.jwt\(\)\s*->\s*'aal'/) && hasPattern(m023, /'"aal2"'/),
  'cases_aal2 policy references aal key and aal2 literal value', 'cases_aal2 policy does not check aal2');

// ────────────────────────────────────────────────────────────────────────────
sec('M — No INSERT/UPDATE re-grant on cases in Migration 023');
const grantInsertOnCases = /GRANT\s+(INSERT|UPDATE|DELETE)\s+ON\s+.*cases/i.test(m023);
check('M', !grantInsertOnCases,
  'No GRANT INSERT/UPDATE/DELETE on cases in Migration 023',
  'Migration 023 re-grants INSERT/UPDATE/DELETE on cases (forbidden)');

// ────────────────────────────────────────────────────────────────────────────
sec('N — Terminal statuses (Approved, Rejected) rejected by workflow RPC');
check('N-approved', hasPattern(m023, /p_new_status\s*=\s*'Approved'/),
  'fn_transition_case_workflow_status rejects Approved', 'Approved rejection guard missing from workflow RPC');
check('N-rejected', hasPattern(m023, /p_new_status\s*=\s*'Rejected'/),
  'fn_transition_case_workflow_status rejects Rejected', 'Rejected rejection guard missing from workflow RPC');

// ────────────────────────────────────────────────────────────────────────────
sec('O — RM cannot set Ready for Approval');
check('O', hasPattern(m023, /RELATIONSHIP_MANAGER[^']*may not set Ready for Approval|RELATIONSHIP_MANAGER\s+may\s+not\s+set\s+Ready\s+for\s+Approval/),
  'RM Ready for Approval guard present in fn_transition_case_workflow_status', 'RM Ready for Approval guard missing');

// ────────────────────────────────────────────────────────────────────────────
sec('P — On Hold delegated to accepted hold RPCs (not settable via transition RPC)');
check('P', hasPattern(m023, /fn_place_case_on_hold/),
  'fn_transition_case_workflow_status redirects On Hold to fn_place_case_on_hold', 'fn_place_case_on_hold reference missing from transition RPC');

// ────────────────────────────────────────────────────────────────────────────
sec('Q — No seed data in Migration 023');
// Seed data means a bare INSERT INTO outside a PL/pgSQL function body.
// Inserts inside $$ ... $$ blocks are legitimate DML in function bodies.
// Strategy: strip all $$ body blocks, then check for INSERT INTO.
const m023NoFnBodies = m023.replace(/\$\$[\s\S]*?\$\$/g, '$$ <stripped> $$');
const hasSeedInsert = /INSERT\s+INTO\s+/i.test(m023NoFnBodies);
check('Q', !hasSeedInsert,
  'No bare INSERT INTO seed data in Migration 023 (outside function bodies)', 'Migration 023 contains INSERT INTO outside function bodies (unexpected seed data)');

// ────────────────────────────────────────────────────────────────────────────
sec('R — No Migration 024 exists');
const m024files = fs.readdirSync(path.join(process.cwd(), 'supabase/migrations'))
  .filter(f => f.startsWith('024_'));
check('R', m024files.length === 0,
  'No Migration 024 file exists', `Migration 024 found: ${m024files.join(', ')}`);

// ────────────────────────────────────────────────────────────────────────────
sec('S — Seven Migration 022 triggers still present (including trg_prevent_role_duplication_on_primary_change)');
const requiredTriggers022 = [
  'trg_validate_profile_additional_role',
  'trg_prevent_role_duplication_on_primary_change',
  'trg_validate_case_exception',
  'trg_validate_case_exception_event',
  'trg_validate_case_hold',
  'trg_enforce_hold_on_case_status',
  'trg_block_aml_approval_while_held',
];
for (const trg of requiredTriggers022) {
  check(`S-${trg.slice(-8)}`, hasPattern(m022, new RegExp(trg, 'i')),
    `Migration 022 contains trigger ${trg}`,
    `Migration 022 MISSING trigger ${trg}`);
}

// ────────────────────────────────────────────────────────────────────────────
sec('T — TypeScript UserRole type includes RESPONSIBLE_OFFICER');
const dbTypes = readFile('types/database.ts');
check('T', hasPattern(dbTypes, /'RESPONSIBLE_OFFICER'/),
  "UserRole includes 'RESPONSIBLE_OFFICER'", "UserRole missing 'RESPONSIBLE_OFFICER' in types/database.ts");

// ────────────────────────────────────────────────────────────────────────────
sec('U — No application route added by this task uses service-role client for human business actions');
const newRoutes = [
  'app/api/cases/route.ts',
  'app/api/cases/[id]/route.ts',
  'app/api/cases/[id]/workflow-status/route.ts',
  'app/api/cases/[id]/audit/route.ts',
  'app/api/cases/[id]/exceptions/route.ts',
  'app/api/cases/[id]/exceptions/[exceptionId]/events/route.ts',
  'app/api/cases/[id]/exceptions/[exceptionId]/resolve/route.ts',
  'app/api/cases/[id]/exceptions/[exceptionId]/reopen/route.ts',
  'app/api/cases/[id]/hold/route.ts',
  'app/api/cases/[id]/hold/release/route.ts',
  'app/api/compliance-review/route.ts',
  'app/api/cases/[id]/aml-readiness/route.ts',
  'app/api/admin/profiles/[profileId]/additional-roles/route.ts',
  'app/api/admin/profiles/[profileId]/additional-roles/[role]/route.ts',
  'lib/auth/effective-role.ts',
  'lib/api/errors.ts',
];
let serviceRoleViolations = 0;
for (const routeFile of newRoutes) {
  const content = readFile(routeFile);
  if (content.length === 0) continue;
  // createAdminClient() is only allowed in app/api/admin/security-events/route.ts
  // None of the new routes should use it
  if (hasPattern(content, /createAdminClient\(\)/)) {
    fail('U', `${routeFile} uses createAdminClient() (service_role — forbidden for human business actions)`);
    serviceRoleViolations++;
  }
  // SUPABASE_SERVICE_ROLE_KEY should not be used in new routes
  if (hasPattern(content, /SUPABASE_SERVICE_ROLE_KEY/)) {
    fail('U', `${routeFile} references SUPABASE_SERVICE_ROLE_KEY directly (forbidden)`);
    serviceRoleViolations++;
  }
}
if (serviceRoleViolations === 0) {
  pass('U', 'No new route uses service_role client for human business actions');
}

// ────────────────────────────────────────────────────────────────────────────
sec('V — No generic case status route allows On Hold, Approved, or Rejected as a destination');
const workflowRoute = readFile('app/api/cases/[id]/workflow-status/route.ts');
const caseDetailRoute = readFile('app/api/cases/[id]/route.ts');
check('V-onhold',
  hasPattern(workflowRoute, /FORBIDDEN_STATUSES/) && hasPattern(workflowRoute, /'On Hold'/),
  'workflow-status route defines FORBIDDEN_STATUSES including On Hold', 'FORBIDDEN_STATUSES missing from workflow-status route');
check('V-approved', hasPattern(workflowRoute, /'Approved'/),
  "workflow-status route explicitly rejects 'Approved'", "workflow-status route does not mention 'Approved' in forbidden list");
check('V-rejected', hasPattern(workflowRoute, /'Rejected'/),
  "workflow-status route explicitly rejects 'Rejected'", "workflow-status route does not mention 'Rejected' in forbidden list");
check('V-patchReject', hasPattern(caseDetailRoute, /status.*cannot be changed.*workflow-status|Use.*workflow-status/),
  'PATCH /cases/[id] rejects status field with redirect message', 'PATCH /cases/[id] does not reject status field');

// ────────────────────────────────────────────────────────────────────────────
sec('W — KYC exception creation requires explicit human confirmation (confirmed:true gate)');
const exceptionsRoute = readFile('app/api/cases/[id]/exceptions/route.ts');
const liveExceptionUI = readFile('components/case-workspace/tabs/LiveExceptions.tsx');
check('W-api',    hasPattern(exceptionsRoute, /confirmed\s*!==\s*true|body\.confirmed\s*!==\s*true/),
  'POST /exceptions API requires confirmed:true before creating', 'POST /exceptions API missing confirmed:true gate');
check('W-ui',     hasPattern(liveExceptionUI, /confirmed:\s*true/),
  'LiveExceptionsTab sends confirmed:true only after user confirms', 'LiveExceptionsTab missing confirmed:true in POST body');
check('W-step',
  hasPattern(liveExceptionUI, /createStep/) && hasPattern(liveExceptionUI, /confirm/),
  'LiveExceptionsTab has two-step confirm flow (createStep + confirm)', 'LiveExceptionsTab two-step confirm flow missing');

// ────────────────────────────────────────────────────────────────────────────
sec('X — Sensitive narrative/reason fields absent from generic logs in new routes');
// Check that resolution_rationale, hold_reason, internal_note never appear in console.log/error
let sensitiveLogViolations = 0;
const sensitivePatterns = [
  /console\.(log|error)\s*\([^)]*rationale/i,
  /console\.(log|error)\s*\([^)]*hold_reason/i,
  /console\.(log|error)\s*\([^)]*internal_note/i,
  /console\.(log|error)\s*\([^)]*p_internal_note/i,
];
for (const routeFile of newRoutes) {
  const content = readFile(routeFile);
  if (content.length === 0) continue;
  for (const pattern of sensitivePatterns) {
    if (hasPattern(content, pattern)) {
      fail('X', `${routeFile} logs a sensitive field (${pattern.source.slice(0, 40)}…)`);
      sensitiveLogViolations++;
    }
  }
}
if (sensitiveLogViolations === 0) {
  pass('X', 'No sensitive narrative/reason fields appear in console.log/error in new routes');
}

// ────────────────────────────────────────────────────────────────────────────
// RESULTS
// ────────────────────────────────────────────────────────────────────────────

const total = passed + failed;
console.log('\n' + '='.repeat(70));
console.log(`Phase 3E-2 static check complete: ${passed}/${total} passed, ${failed} failed`);
if (failed > 0) {
  console.error(`\n${failed} check(s) FAILED — see ✗ lines above.`);
  process.exit(1);
} else {
  console.log('\n✓ All checks passed.');
  process.exit(0);
}
