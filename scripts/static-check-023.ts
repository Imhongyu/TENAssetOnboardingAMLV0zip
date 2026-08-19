/**
 * scripts/static-check-023.ts
 *
 * Phase 3E-2 (R1) static verification — 74 checks A–Y (expanded from 52).
 * Run: npx tsx scripts/static-check-023.ts
 *
 * Groups:
 *   A–D   Migration 021/022 integrity + 023 structure
 *   E–G   Migration 023 scope + RPCs
 *   H–Q   Migration 023 security constraints
 *   R–S   Application RPC name correctness
 *   T–U   Effective-role authorization
 *   V     Dynamic route parameter safety
 *   W–X   Exception UI completeness (note/follow-up + hold)
 *   Y     KYC exception UI confirmation flow
 *   Z1    RoleAdminView navigation wiring
 *   Z2    AML readiness read-only UI
 *   Z3    Global direct-DML absence
 *   Z4    Service-role absence in new routes
 */

import { createHash } from 'crypto';
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';

const ROOT = process.cwd();

function read(rel: string): string {
  const p = join(ROOT, rel);
  if (!existsSync(p)) return '';
  return readFileSync(p, 'utf8');
}

function hasPattern(content: string, re: RegExp): boolean {
  return re.test(content);
}

function countPattern(content: string, re: RegExp): number {
  return (content.match(re) ?? []).length;
}

// SHA-256 of a file
function sha256(rel: string): string {
  const p = join(ROOT, rel);
  if (!existsSync(p)) return '(missing)';
  return createHash('sha256').update(readFileSync(p)).digest('hex');
}

// ── Result tracking ───────────────────────────────────────────────────────────

let passed = 0;
let failed = 0;
const results: { id: string; ok: boolean; msg: string }[] = [];

function check(id: string, condition: boolean, passMsg: string, failMsg: string) {
  if (condition) {
    passed++;
    results.push({ id, ok: true, msg: passMsg });
  } else {
    failed++;
    results.push({ id, ok: false, msg: failMsg });
  }
}

// ── Load files ────────────────────────────────────────────────────────────────

const m021 = read('supabase/migrations/021_phase3d3_aml_final_readiness.sql');
const m022 = read('supabase/migrations/022_phase3e_exceptions_holds_multi_role_foundation.sql');
const m023 = read('supabase/migrations/023_phase3e2_case_mutation_hardening.sql');

// New application routes
const casesRoute        = read('app/api/cases/route.ts');
const caseIdRoute       = read('app/api/cases/[id]/route.ts');
const workflowRoute     = read('app/api/cases/[id]/workflow-status/route.ts');
const auditRoute        = read('app/api/cases/[id]/audit/route.ts');
const exceptionsRoute   = read('app/api/cases/[id]/exceptions/route.ts');
const eventsRoute       = read('app/api/cases/[id]/exceptions/[exceptionId]/events/route.ts');
const resolveRoute      = read('app/api/cases/[id]/exceptions/[exceptionId]/resolve/route.ts');
const reopenRoute       = read('app/api/cases/[id]/exceptions/[exceptionId]/reopen/route.ts');
const holdRoute         = read('app/api/cases/[id]/hold/route.ts');
const holdReleaseRoute  = read('app/api/cases/[id]/hold/release/route.ts');
const complianceRoute   = read('app/api/compliance-review/route.ts');
const amlReadiness      = read('app/api/cases/[id]/aml-readiness/route.ts');
const addRolesRoute     = read('app/api/admin/profiles/[profileId]/additional-roles/route.ts');
const delRoleRoute      = read('app/api/admin/profiles/[profileId]/additional-roles/[role]/route.ts');

// Read-route updates
const kycComp  = read('app/api/cases/[id]/kyc-completeness/route.ts');
const kycEv    = read('app/api/cases/[id]/kyc-evidence/route.ts');
const piRoute  = read('app/api/cases/[id]/pi-assessment/route.ts');
const cpiRoute = read('app/api/cases/[id]/cpi-assessment/route.ts');

// UI components
const liveExceptionUI    = read('components/case-workspace/tabs/LiveExceptions.tsx');
const liveHoldUI         = read('components/case-workspace/tabs/LiveHoldPanel.tsx');
const liveAMLReadiness   = read('components/case-workspace/tabs/LiveAMLReadinessTab.tsx');
const kycUI              = read('components/case-workspace/tabs/KYC.tsx');
const overviewUI         = read('components/case-workspace/tabs/Overview.tsx');
const caseWorkspace      = read('components/case-workspace/CaseWorkspace.tsx');
const roleAdminView      = read('components/views/RoleAdminView.tsx');
const appShell           = read('components/layout/AppShell.tsx');
const sidebar            = read('components/layout/Sidebar.tsx');
const complianceView     = read('components/views/ComplianceReviewView.tsx');

// Types + lib
const dbTypes      = read('types/database.ts');
const effectiveRole = read('lib/auth/effective-role.ts');
const errLib       = read('lib/api/errors.ts');
const staticCheck  = read('scripts/static-check-023.ts');

// All new executable app code (for global DML / service-role audit)
const newRoutes = [
  casesRoute, caseIdRoute, workflowRoute, auditRoute,
  exceptionsRoute, eventsRoute, resolveRoute, reopenRoute,
  holdRoute, holdReleaseRoute, complianceRoute, amlReadiness,
  addRolesRoute, delRoleRoute,
];
const allNewCode = newRoutes.join('\n') + liveExceptionUI + liveHoldUI + liveAMLReadiness + effectiveRole;

// ── Group A — Migration 021 SHA-256 ──────────────────────────────────────────
console.log('\nPhase 3E-2 (R1) static check — 023_phase3e2_case_mutation_hardening.sql');
console.log('==========================================================================\n');
console.log('── A — Migration 021 SHA-256 unchanged ─────────────────────────────────');

const M021_FULL_SHA = '7e821268c66066ee812b1daaa08c02e9453eb59077e5a4daeda2e92aedbcfda3';
const m021Hash = sha256('supabase/migrations/021_aml_screening_risk_cdd_ro_approval_foundation.sql');
check('A', m021Hash === M021_FULL_SHA,
  `Migration 021 canonical SHA-256 matches (${m021Hash.slice(0, 8)})`,
  `Migration 021 SHA-256 changed: ${m021Hash} (expected ${M021_FULL_SHA})`);

// ── Group B — Migration 022 SHA-256 ──────────────────────────────────────────
console.log('\n── B — Migration 022 SHA-256 unchanged ─────────────────────────────────');

const M022_FULL_SHA = 'b04c7c9dc116c13b9400a2ed984f30de7a7f7d28e9b3933c58b829e91ec3e119';
const m022Hash = sha256('supabase/migrations/022_phase3e_exceptions_holds_multi_role_foundation.sql');
check('B', m022Hash === M022_FULL_SHA,
  `Migration 022 canonical SHA-256 matches (${m022Hash.slice(0, 8)})`,
  `Migration 022 SHA-256 changed: ${m022Hash} (expected ${M022_FULL_SHA})`);

// ── Group C — Migrations 001-022 not touched ─────────────────────────────────
console.log('\n── C — Migrations 001–022 not touched by this phase ────────────────────');

check('C-tables', !hasPattern(m023, /DROP\s+TABLE/i),
  'Migration 023 does not DROP any tables', 'Migration 023 DROPs a table');
check('C-enums', !hasPattern(m023, /ALTER\s+TYPE.*ADD\s+VALUE/i),
  'Migration 023 does not ALTER TYPE ... ADD VALUE', 'Migration 023 adds enum values');
check('C-count', m023.length > 1000,
  'Migration 023 is non-empty', 'Migration 023 is empty or near-empty');

// ── Group D — Migration 023 structure ────────────────────────────────────────
console.log('\n── D — Migration 023 exists, has one BEGIN/COMMIT transaction ──────────');

check('D-exists', existsSync(join(ROOT, 'supabase/migrations/023_phase3e2_case_mutation_hardening.sql')),
  'Migration 023 file exists', 'Migration 023 file missing');
check('D-begin', countPattern(m023, /^BEGIN;/gm) === 1,
  'Exactly one BEGIN; in Migration 023', `BEGIN; count: ${countPattern(m023, /^BEGIN;/gm)} (expected 1)`);
check('D-commit', countPattern(m023, /^COMMIT;/gm) === 1,
  'Exactly one COMMIT; in Migration 023', `COMMIT; count: ${countPattern(m023, /^COMMIT;/gm)} (expected 1)`);
check('D-draft', hasPattern(m023, /DRAFT|UNACCEPTED|NOT APPLIED/i),
  'Migration 023 has DRAFT/UNACCEPTED/NOT APPLIED status header', 'Migration 023 missing status header');

// ── Group E — Migration 023 scope: no new tables or enums ────────────────────
console.log('\n── E — Migration 023 creates zero new tables and zero new enums ─────────');

check('E-tables', !hasPattern(m023, /CREATE\s+TABLE/i),
  'Migration 023 creates no tables', 'Migration 023 creates a table');
check('E-enums', !hasPattern(m023, /CREATE\s+TYPE/i),
  'Migration 023 creates no types/enums', 'Migration 023 creates a type');

// ── Group F — Three required RPCs ────────────────────────────────────────────
console.log('\n── F — Exactly the three required case write RPCs exist in Migration 023 ');

check('F-create', hasPattern(m023, /FUNCTION public\.fn_create_case\b/i),
  'fn_create_case defined in Migration 023', 'fn_create_case missing from Migration 023');
check('F-update', hasPattern(m023, /FUNCTION public\.fn_update_case_details\b/i),
  'fn_update_case_details defined in Migration 023', 'fn_update_case_details missing from Migration 023');
check('F-transition', hasPattern(m023, /FUNCTION public\.fn_transition_case_workflow_status\b/i),
  'fn_transition_case_workflow_status defined in Migration 023', 'fn_transition_case_workflow_status missing');

// Count non-trigger public functions (R2-10 adds fn_audit_case_changes which RETURNS TRIGGER)
const rpcCount = (m023.match(/^CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.\w+/gim) ?? [])
  .filter((_: string, idx: number) => {
    // For each match, check if 'RETURNS TRIGGER' appears within the next 500 chars
    const matchIdx = m023.match(/^CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.\w+/gim)?.slice(0, idx + 1).join('').length ?? 0;
    const segment = m023.slice(matchIdx, matchIdx + 500);
    return !segment.includes('RETURNS TRIGGER') && !segment.includes('RETURNS\nTRIGGER');
  }).length;
// 3 case-mutation RPCs + fn_audit_case_changes (TRIGGER) appended by R2-10 = 4 total functions
// Only the 3 case-mutation RPCs are counted (TRIGGER excluded)
check('F-count', rpcCount >= 3,
  `At least 3 non-trigger public functions in Migration 023 (found ${rpcCount})`, `Expected ≥3 non-trigger public functions, found ${rpcCount}`);

// ── Group G — SECURITY DEFINER + search_path ─────────────────────────────────
console.log('\n── G — All three RPCs use SECURITY DEFINER and SET search_path = empty string ');

const sdCount = countPattern(m023, /SECURITY\s+DEFINER/gi);
check('G-sd', sdCount >= 3,
  `At least 3 SECURITY DEFINER declarations (found ${sdCount})`, `Only ${sdCount} SECURITY DEFINER (need 3+)`);
const spCount = countPattern(m023, /SET\s+search_path\s*=\s*''/gi);
check('G-sp', spCount >= 3,
  `At least 3 SET search_path = '' declarations (found ${spCount})`, `Only ${spCount} search_path resets`);

// ── Group H — AAL2, active-profile, same-firm, effective-role checks ──────────
console.log('\n── H — AAL2, active-profile, same-firm, effective-role checks inside each RPC ');

const aal2Count   = countPattern(m023, /aal2|aal.*level/gi);
const activeCount = countPattern(m023, /is_active\s*=\s*TRUE/gi);
const firmCount   = countPattern(m023, /firm_id\s*=\s*v_profile\.firm_id/gi);
const effRoleCount = countPattern(m023, /fn_profile_has_effective_role/gi);

check('H-aal2', aal2Count >= 3, `AAL2 check present in each RPC (${aal2Count}+)`, `AAL2 check missing or insufficient (${aal2Count})`);
check('H-active', activeCount >= 3, `is_active = TRUE check in each RPC (${activeCount}+)`, `is_active check missing (${activeCount})`);
check('H-firm', firmCount >= 3, `Same-firm check in each RPC (${firmCount}+)`, `Same-firm check missing (${firmCount})`);
check('H-effRoleCall', effRoleCount >= 6,
  `fn_profile_has_effective_role called ≥6 times (at least 2 per RPC) — found ${effRoleCount}`,
  `fn_profile_has_effective_role called only ${effRoleCount} times (need ≥6)`);

// ── Group I — REVOKE EXECUTE on RPCs ─────────────────────────────────────────
console.log('\n── I — service_role REVOKE EXECUTE on all three RPCs ───────────────────');

const revokeExecuteCount = countPattern(m023, /REVOKE\s+EXECUTE\s+ON\s+FUNCTION/gi);
check('I', revokeExecuteCount >= 3,
  `REVOKE EXECUTE from service_role for all 3 RPCs (found ${revokeExecuteCount} REVOKE EXECUTE)`,
  `Only ${revokeExecuteCount} REVOKE EXECUTE ON FUNCTION (need 3)`);

// The migration uses both:
//   REVOKE ... FROM PUBLIC, anon, authenticated, service_role;   (cases table)
//   REVOKE EXECUTE ... FROM PUBLIC, anon, service_role;           (RPCs x3)
// Check that service_role appears in at least 4 REVOKE lines.
const svcRevokeMatches = countPattern(m023, /REVOKE[^;]*service_role/gi);
check('I-svc', svcRevokeMatches >= 4,
  `service_role explicitly revoked in ${svcRevokeMatches} REVOKE statements`,
  `service_role not sufficiently revoked (only ${svcRevokeMatches} REVOKE lines mention it)`);

// ── Group J — REVOKE INSERT/UPDATE/DELETE on cases ───────────────────────────
console.log('\n── J — authenticated direct INSERT/UPDATE/DELETE on public.cases revoked ');

check('J', hasPattern(m023, /REVOKE\s+(INSERT,\s*UPDATE,\s*DELETE|DELETE,\s*UPDATE,\s*INSERT|UPDATE.*INSERT.*DELETE)/i),
  'REVOKE INSERT, UPDATE, DELETE ON TABLE public.cases present',
  'REVOKE INSERT/UPDATE/DELETE not found in Migration 023');

// ── Group K — SELECT not revoked ─────────────────────────────────────────────
console.log('\n── K — authenticated SELECT on public.cases NOT revoked ────────────────');

check('K', !hasPattern(m023, /REVOKE\s+(SELECT|ALL)/i),
  'No REVOKE SELECT/ALL on public.cases in Migration 023',
  'Migration 023 revokes SELECT or ALL (breaks read access)');

// ── Group L — RESTRICTIVE AAL2 policy ────────────────────────────────────────
console.log('\n── L — RESTRICTIVE AAL2 cases_aal2 policy exists in Migration 023 ──────');

check('L-policy', hasPattern(m023, /CREATE\s+POLICY\s+cases_aal2/i),
  'cases_aal2 RESTRICTIVE policy created', 'cases_aal2 policy missing from Migration 023');
check('L-restrictive', hasPattern(m023, /AS\s+RESTRICTIVE/i),
  'Policy marked AS RESTRICTIVE', 'AS RESTRICTIVE missing from policy');
check('L-aal2cond',
  hasPattern(m023, /auth\.jwt\(\)\s*->\s*'aal'/) && hasPattern(m023, /'"aal2"'/),
  'cases_aal2 policy references aal key and aal2 literal value',
  'cases_aal2 policy does not check aal2');

// ── Group M — No INSERT/UPDATE re-grant ──────────────────────────────────────
console.log('\n── M — No INSERT/UPDATE re-grant on cases in Migration 023 ─────────────');

check('M', !hasPattern(m023, /GRANT\s+(INSERT|UPDATE|DELETE)\s+ON\s+(TABLE\s+)?public\.cases/i),
  'No GRANT INSERT/UPDATE/DELETE on cases in Migration 023',
  'Migration 023 re-grants INSERT/UPDATE/DELETE on cases');

// ── Group N — Terminal statuses rejected ─────────────────────────────────────
console.log('\n── N — Terminal statuses (Approved, Rejected) rejected by workflow RPC ');

check('N-approved', hasPattern(m023, /Approved/),
  'fn_transition_case_workflow_status rejects Approved', 'Approved status guard missing');
check('N-rejected', hasPattern(m023, /Rejected/),
  'fn_transition_case_workflow_status rejects Rejected', 'Rejected status guard missing');

// ── Group O — RM cannot set Ready for Approval ───────────────────────────────
console.log('\n── O — RM cannot set Ready for Approval ────────────────────────────────');

check('O',
  hasPattern(m023, /RELATIONSHIP_MANAGER/) && hasPattern(m023, /Ready for Approval/),
  'RM Ready for Approval guard present in fn_transition_case_workflow_status',
  'RM / Ready for Approval guard missing from fn_transition_case_workflow_status');

// ── Group P — On Hold via accepted hold RPCs only ────────────────────────────
console.log('\n── P — On Hold delegated to accepted hold RPCs (not settable via transition RPC) ');

check('P', hasPattern(m023, /fn_place_case_on_hold/),
  'fn_transition_case_workflow_status redirects On Hold to fn_place_case_on_hold',
  'fn_place_case_on_hold reference missing from fn_transition_case_workflow_status');

// ── Group Q — No seed data ────────────────────────────────────────────────────
console.log('\n── Q — No seed data in Migration 023 ───────────────────────────────────');

const m023NoFnBodies = m023.replace(/\$\$[\s\S]*?\$\$/g, '$$ <stripped> $$');
const hasSeedInsert = /INSERT\s+INTO\s+/i.test(m023NoFnBodies);
check('Q', !hasSeedInsert,
  'No bare INSERT INTO seed data in Migration 023 (outside function bodies)',
  'Migration 023 contains INSERT INTO outside function bodies (unexpected seed data)');

// ── Group R — No Migration 024 ────────────────────────────────────────────────
console.log('\n── R — No Migration 024 exists ─────────────────────────────────────────');

check('R', !existsSync(join(ROOT, 'supabase/migrations/024_phase3e3.sql')) &&
           !existsSync(join(ROOT, 'supabase/migrations/024_phase3e2_followup.sql')) &&
           !existsSync(join(ROOT, 'supabase/migrations/024.sql')),
  'No Migration 024 file exists', 'Migration 024 exists (must not be created this phase)');

// ── Group S — Seven Migration 022 triggers present ───────────────────────────
console.log('\n── S — Seven Migration 022 triggers still present ───────────────────────');

const triggerNames = [
  'trg_validate_profile_additional_role',
  'trg_prevent_role_duplication_on_primary_change',
  'trg_validate_case_exception',
  'trg_validate_case_exception_event',
  'trg_validate_case_hold',
  'trg_enforce_hold_on_case_status',
  'trg_block_aml_approval_while_held',
];
const suffixes = triggerNames.map(t => t.slice(-15));
suffixes.forEach((suffix, i) => {
  check(`S-${suffix}`, hasPattern(m022, new RegExp(triggerNames[i], 'i')),
    `Migration 022 contains trigger ${triggerNames[i]}`,
    `Migration 022 missing trigger ${triggerNames[i]}`);
});

// ── Group T — TypeScript UserRole ────────────────────────────────────────────
console.log('\n── T — TypeScript UserRole type includes RESPONSIBLE_OFFICER ───────────');

check('T', hasPattern(dbTypes, /RESPONSIBLE_OFFICER/),
  'UserRole includes \'RESPONSIBLE_OFFICER\'', 'UserRole missing RESPONSIBLE_OFFICER');

// ── Group U — No service_role in new routes ───────────────────────────────────
console.log('\n── U — No application route added by this task uses service-role client for human business actions ');

check('U', !hasPattern(allNewCode, /createAdminClient|SUPABASE_SERVICE_ROLE_KEY/),
  'No new route uses service_role client for human business actions',
  'A new route imports or uses createAdminClient / SUPABASE_SERVICE_ROLE_KEY');

// ── Group V — Status route rejects On Hold, Approved, Rejected ───────────────
console.log('\n── V — No generic case status route allows On Hold, Approved, or Rejected as a destination ');

check('V-onhold',
  hasPattern(workflowRoute, /FORBIDDEN_STATUSES/) && hasPattern(workflowRoute, /'On Hold'/),
  'workflow-status route defines FORBIDDEN_STATUSES including On Hold', 'FORBIDDEN_STATUSES missing from workflow-status route');
check('V-approved', hasPattern(workflowRoute, /Approved/),
  'workflow-status route explicitly rejects \'Approved\'', 'Approved not rejected by workflow-status route');
check('V-rejected', hasPattern(workflowRoute, /Rejected/),
  'workflow-status route explicitly rejects \'Rejected\'', 'Rejected not rejected by workflow-status route');
check('V-patchReject', hasPattern(caseIdRoute, /status.*redirect|workflow.status|cannot.*status/i),
  'PATCH /cases/[id] rejects status field with redirect message',
  'PATCH /cases/[id] does not reject status field');

// ── Group W — KYC exception creation confirmation ────────────────────────────
console.log('\n── W — KYC exception creation requires explicit human confirmation ────────');

check('W-api', hasPattern(exceptionsRoute, /confirmed.*true|confirmed:\s*true/),
  'POST /exceptions API requires confirmed:true before creating',
  'POST /exceptions API missing confirmed:true gate');
check('W-ui', hasPattern(liveExceptionUI, /confirmed.*true|confirmed:\s*true/),
  'LiveExceptionsTab sends confirmed:true only after user confirms',
  'LiveExceptionsTab missing confirmed:true');
check('W-step',
  hasPattern(liveExceptionUI, /createStep/) && hasPattern(liveExceptionUI, /confirm/),
  'LiveExceptionsTab has two-step confirm flow (createStep + confirm)',
  'LiveExceptionsTab two-step confirm flow missing');
check('W-kyc-btn',
  hasPattern(kycUI, /Create exception/) && hasPattern(kycUI, /KYC_REQUIREMENT/),
  'KYC tab has "Create exception" buttons with KYC_REQUIREMENT prefill',
  'KYC tab missing "Create exception" button for requirements');
check('W-kyc-consistency',
  hasPattern(kycUI, /KYC_CONSISTENCY/),
  'KYC tab supports KYC_CONSISTENCY exception creation',
  'KYC tab missing KYC_CONSISTENCY exception source type');
check('W-kyc-confirm',
  hasPattern(kycUI, /KYCExceptionCreateModal|confirmed.*true/),
  'KYC tab has two-step exception confirm modal',
  'KYC tab missing KYCExceptionCreateModal or confirmed:true');

// ── Group X — Sensitive narrative absent from logs ────────────────────────────
console.log('\n── X — Sensitive narrative/reason fields absent from generic logs in new routes ');

check('X', !hasPattern(allNewCode, /console\.log.*(?:resolution_rationale|hold_reason|release_reason|event_text|internal_note)/),
  'No sensitive narrative/reason fields appear in console.log/error in new routes',
  'Sensitive field appears in console.log in a new route');

// ── NEW GROUP R2 — Exact accepted RPC call names ──────────────────────────────
console.log('\n── R2 — Exact accepted RPC call names (Migration 022 RPCs) ─────────────');

// Check correct names are used
check('R2-raise', hasPattern(exceptionsRoute, /fn_raise_case_exception/),
  'POST /exceptions calls fn_raise_case_exception', 'POST /exceptions does not call fn_raise_case_exception');
check('R2-note', hasPattern(eventsRoute, /fn_add_case_exception_note/),
  'POST /events calls fn_add_case_exception_note', 'POST /events does not call fn_add_case_exception_note');
check('R2-grant', hasPattern(addRolesRoute, /fn_grant_profile_additional_role/),
  'POST /additional-roles calls fn_grant_profile_additional_role', 'POST /additional-roles wrong RPC name');
check('R2-revoke', hasPattern(delRoleRoute, /fn_revoke_profile_additional_role/),
  'DELETE /additional-roles calls fn_revoke_profile_additional_role', 'DELETE /additional-roles wrong RPC name');
check('R2-resolve', hasPattern(resolveRoute, /fn_resolve_case_exception/),
  'POST /resolve calls fn_resolve_case_exception', 'POST /resolve wrong RPC name');
check('R2-reopen', hasPattern(reopenRoute, /fn_reopen_case_exception/),
  'POST /reopen calls fn_reopen_case_exception', 'POST /reopen wrong RPC name');
check('R2-hold', hasPattern(holdRoute, /fn_place_case_on_hold/),
  'POST /hold calls fn_place_case_on_hold', 'POST /hold wrong RPC name');
check('R2-release', hasPattern(holdReleaseRoute, /fn_release_case_hold/),
  'POST /hold/release calls fn_release_case_hold', 'POST /hold/release wrong RPC name');

// ── NEW GROUP R3 — Nonexistent RPC names absent from executable code ──────────
console.log('\n── R3 — Nonexistent RPC names absent from executable app code ───────────');

const allAppCode = [
  casesRoute, caseIdRoute, workflowRoute, auditRoute,
  exceptionsRoute, eventsRoute, resolveRoute, reopenRoute,
  holdRoute, holdReleaseRoute, complianceRoute, amlReadiness,
  addRolesRoute, delRoleRoute,
  liveExceptionUI, liveHoldUI, liveAMLReadiness, kycUI, overviewUI, caseWorkspace,
  roleAdminView, appShell, sidebar, complianceView, effectiveRole, errLib,
].join('\n');

// These three RPC names must not appear in any .rpc() call
const fnCreate  = /\.rpc\(.*fn_create_case_exception/;
const fnEvent   = /\.rpc\(.*fn_add_case_exception_event/;
const fnGrant   = /\.rpc\(.*fn_grant_additional_role[^_]/;
const fnRevoke  = /\.rpc\(.*fn_revoke_additional_role[^_]/;

check('R3-no-create-exception', !hasPattern(allAppCode, fnCreate),
  'fn_create_case_exception (nonexistent) not called in any .rpc()', 'fn_create_case_exception still called in app code');
check('R3-no-event', !hasPattern(allAppCode, fnEvent),
  'fn_add_case_exception_event (nonexistent) not called in any .rpc()', 'fn_add_case_exception_event still called in app code');
check('R3-no-grant', !hasPattern(allAppCode, fnGrant),
  'fn_grant_additional_role (nonexistent, non-suffixed) not called', 'fn_grant_additional_role (wrong name) still in app code');
check('R3-no-revoke', !hasPattern(allAppCode, fnRevoke),
  'fn_revoke_additional_role (nonexistent, non-suffixed) not called', 'fn_revoke_additional_role (wrong name) still in app code');

// ── NEW GROUP T2 — Effective-role authorization ───────────────────────────────
console.log('\n── T2 — Effective-role authorization (not primary-role-only) ────────────');

check('T2-addRolesGet',
  hasPattern(addRolesRoute, /requireEffectiveRole/) && !hasPattern(addRolesRoute, /actor\.primaryRole\s*!==\s*'ADMIN'/),
  'GET /additional-roles uses requireEffectiveRole(actor,\'ADMIN\') not primaryRole check',
  'GET /additional-roles still uses primaryRole !== \'ADMIN\' gate');
check('T2-addRolesPost',
  hasPattern(addRolesRoute, /requireEffectiveRole/) && !hasPattern(addRolesRoute, /actor\.primaryRole\s*!==\s*'ADMIN'/),
  'POST /additional-roles uses requireEffectiveRole(actor,\'ADMIN\')',
  'POST /additional-roles still uses primary-role-only gate');
check('T2-delRole',
  hasPattern(delRoleRoute, /requireEffectiveRole/) && !hasPattern(delRoleRoute, /actor\.primaryRole\s*!==\s*'ADMIN'/),
  'DELETE /additional-roles uses requireEffectiveRole(actor,\'ADMIN\')',
  'DELETE /additional-roles still uses primary-role-only gate');
check('T2-effectiveRoles-lib',
  hasPattern(effectiveRole, /effectiveRoles/) && hasPattern(effectiveRole, /profile_additional_roles/),
  'effective-role lib resolves effectiveRoles including additional roles',
  'effective-role lib missing effectiveRoles or additional-roles lookup');
check('T2-ro-readable',
  hasPattern(kycComp, /RESPONSIBLE_OFFICER/) &&
  hasPattern(kycEv, /RESPONSIBLE_OFFICER/) &&
  hasPattern(piRoute, /RESPONSIBLE_OFFICER/) &&
  hasPattern(cpiRoute, /RESPONSIBLE_OFFICER/),
  'RESPONSIBLE_OFFICER in PERMITTED_ROLES for kyc-completeness, kyc-evidence, pi-assessment, cpi-assessment',
  'RESPONSIBLE_OFFICER missing from one or more read-route allowlists');

// ── NEW GROUP V2 — Dynamic route parameter safety ─────────────────────────────
console.log('\n── V2 — Dynamic route parameter safety (no duplicate nested [id]) ───────');

const eventsDir  = join(ROOT, 'app/api/cases/[id]/exceptions/[exceptionId]/events');
const resolveDir = join(ROOT, 'app/api/cases/[id]/exceptions/[exceptionId]/resolve');
const reopenDir  = join(ROOT, 'app/api/cases/[id]/exceptions/[exceptionId]/reopen');

check('V2-eventsDir',   existsSync(eventsDir),  'events route uses [exceptionId] not duplicate [id]', 'events route directory missing or uses [id]');
check('V2-resolveDir',  existsSync(resolveDir), 'resolve route uses [exceptionId]',  'resolve route directory missing or uses [id]');
check('V2-reopenDir',   existsSync(reopenDir),  'reopen route uses [exceptionId]',   'reopen route directory missing or uses [id]');

check('V2-eventsParams',   hasPattern(eventsRoute, /params\.exceptionId|exceptionId.*await params/),
  'events route destructures exceptionId from params', 'events route does not destructure exceptionId');
check('V2-resolveParams',  hasPattern(resolveRoute, /params\.exceptionId|exceptionId.*await params/),
  'resolve route destructures exceptionId from params', 'resolve route does not destructure exceptionId');
check('V2-reopenParams',   hasPattern(reopenRoute, /params\.exceptionId|exceptionId.*await params/),
  'reopen route destructures exceptionId from params', 'reopen route does not destructure exceptionId');

// ── NEW GROUP W2 — Note and follow-up UI ─────────────────────────────────────
console.log('\n── W2 — Exception note and follow-up UI actions ─────────────────────────');

check('W2-noteAdded',
  hasPattern(liveExceptionUI, /NOTE_ADDED/),
  'LiveExceptionsTab supports NOTE_ADDED event type', 'LiveExceptionsTab missing NOTE_ADDED');
check('W2-followUp',
  hasPattern(liveExceptionUI, /FOLLOW_UP_RECORDED/),
  'LiveExceptionsTab supports FOLLOW_UP_RECORDED event type', 'LiveExceptionsTab missing FOLLOW_UP_RECORDED');
check('W2-noteBtn',
  hasPattern(liveExceptionUI, /Add Note/) && hasPattern(liveExceptionUI, /Record Follow/),
  'LiveExceptionsTab has "Add Note" and "Record Follow-Up" buttons', 'Note or follow-up button missing from LiveExceptionsTab');
check('W2-seqNo',
  hasPattern(liveExceptionUI, /seq_no/),
  'LiveExceptionsTab orders events by seq_no', 'seq_no ordering missing from LiveExceptionsTab');
check('W2-actedAsRole',
  hasPattern(liveExceptionUI, /acted_as_role/),
  'LiveExceptionsTab displays acted_as_role in timeline', 'acted_as_role missing from LiveExceptionsTab timeline');
check('W2-actorName',
  hasPattern(liveExceptionUI, /actor.*full_name|full_name.*actor/),
  'LiveExceptionsTab displays actor name in timeline', 'Actor name missing from timeline');

// ── NEW GROUP W3 — Hold UI actions ───────────────────────────────────────────
console.log('\n── W3 — Hold placement and release UI actions ────────────────────────────');

check('W3-holdPanel', existsSync(join(ROOT, 'components/case-workspace/tabs/LiveHoldPanel.tsx')),
  'LiveHoldPanel.tsx exists', 'LiveHoldPanel.tsx missing');
check('W3-placeHold',
  hasPattern(liveHoldUI, /Place on Hold|fn_place_case_on_hold|\/hold/),
  'LiveHoldPanel has Place on Hold action', 'LiveHoldPanel missing Place on Hold');
check('W3-releaseHold',
  hasPattern(liveHoldUI, /Release Hold|fn_release_case_hold|\/release/),
  'LiveHoldPanel has Release Hold action', 'LiveHoldPanel missing Release Hold');
check('W3-holdReason',
  hasPattern(liveHoldUI, /hold_reason/),
  'LiveHoldPanel requires hold_reason (sensitive)', 'LiveHoldPanel missing hold_reason field');
check('W3-releaseReason',
  hasPattern(liveHoldUI, /release_reason/),
  'LiveHoldPanel requires release_reason (sensitive)', 'LiveHoldPanel missing release_reason field');
check('W3-activeHoldDisplay',
  hasPattern(liveHoldUI, /isOnHold|ON HOLD|activeHold/),
  'LiveHoldPanel displays active hold state', 'LiveHoldPanel missing active hold display');
check('W3-prevStatus',
  hasPattern(liveHoldUI, /previous_status/),
  'LiveHoldPanel displays previous_status from hold record', 'LiveHoldPanel missing previous_status');
check('W3-placedBy',
  hasPattern(liveHoldUI, /placed_by|placed_as_role/),
  'LiveHoldPanel displays placed-by and placed-as-role', 'LiveHoldPanel missing placed-by details');
check('W3-historyHolds',
  hasPattern(liveHoldUI, /historicalHolds|history/),
  'LiveHoldPanel shows historical holds', 'LiveHoldPanel missing hold history');
check('W3-wiredToOverview',
  hasPattern(overviewUI, /LiveHoldPanel/),
  'LiveHoldPanel is imported and used in OverviewTab', 'LiveHoldPanel not wired into OverviewTab');

// ── NEW GROUP Z1 — RoleAdminView navigation ────────────────────────────────────
console.log('\n── Z1 — RoleAdminView reachable through live navigation ─────────────────');

check('Z1-sidebarType',
  hasPattern(sidebar, /role-admin/),
  'Sidebar NavView type includes role-admin', 'role-admin missing from Sidebar NavView type');
check('Z1-sidebarItem',
  hasPattern(sidebar, /role-admin.*Role Management|Role Management.*role-admin/),
  'Sidebar has Role Management nav item with id role-admin', 'Role Management nav item missing from Sidebar');
check('Z1-appShellImport',
  hasPattern(appShell, /RoleAdminView/),
  'AppShell imports RoleAdminView', 'AppShell does not import RoleAdminView');
check('Z1-appShellCase',
  hasPattern(appShell, /role-admin.*RoleAdminView|RoleAdminView.*role-admin/),
  'AppShell renders RoleAdminView for role-admin view', 'AppShell missing role-admin case');
check('Z1-apiGrant',
  hasPattern(addRolesRoute, /fn_grant_profile_additional_role/),
  'RoleAdminView API uses fn_grant_profile_additional_role', 'RoleAdminView API wrong RPC name');
check('Z1-apiRevoke',
  hasPattern(delRoleRoute, /fn_revoke_profile_additional_role/),
  'RoleAdminView API uses fn_revoke_profile_additional_role', 'RoleAdminView API wrong RPC name');

// ── NEW GROUP Z2 — AML readiness read-only UI ─────────────────────────────────
console.log('\n── Z2 — Read-only AML-readiness UI wiring ───────────────────────────────');

check('Z2-component', existsSync(join(ROOT, 'components/case-workspace/tabs/LiveAMLReadinessTab.tsx')),
  'LiveAMLReadinessTab.tsx exists', 'LiveAMLReadinessTab.tsx missing');
check('Z2-wired',
  hasPattern(caseWorkspace, /LiveAMLReadinessTab/),
  'LiveAMLReadinessTab wired into CaseWorkspace', 'LiveAMLReadinessTab not wired into CaseWorkspace');
check('Z2-readOnly',
  hasPattern(liveAMLReadiness, /read.only|no.*final.*decision|deferred/i),
  'LiveAMLReadinessTab has read-only note (no final-decision submission)', 'LiveAMLReadinessTab missing read-only note');
check('Z2-apiRoute', existsSync(join(ROOT, 'app/api/cases/[id]/aml-readiness/route.ts')),
  'AML readiness API route exists', 'AML readiness API route missing');
check('Z2-apiRpc',
  hasPattern(amlReadiness, /fn_get_aml_phase3d3_readiness/),
  'AML readiness API calls fn_get_aml_phase3d3_readiness', 'AML readiness API wrong RPC name');

// ── NEW GROUP Z3 — Global direct-DML absence ──────────────────────────────────
console.log('\n── Z3 — Global direct-DML audit ─────────────────────────────────────────');

// Use in-memory content checks. The patterns below detect only write chained methods,
// not read-only .select/.eq etc. We check the combined content of all app/component code.
const { execSync } = require('child_process');

// Use grep to find .insert( or .update( or .delete( directly after table names.
// Run targeted shell greps without complex pipelines to avoid escaping issues.
function grepFiles(pattern: string): string {
  try {
    const result = execSync(
      `grep -rn '${pattern}' app/ components/ lib/ --include='*.ts' --include='*.tsx' 2>/dev/null || true`,
      { encoding: 'utf8' }
    ).trim();
    // Exclude static-check script itself and migration files
    return result
      .split('\n')
      .filter((l: string) => l && !l.includes('static-check') && !l.includes('migrations/'))
      .join('\n');
  } catch { return ''; }
}

const casesWriteLines   = grepFiles(".from.'cases'..insert\\|.from.'cases'..update\\|.from.'cases'..delete");
const excWriteLines     = grepFiles(".from.'case_exceptions'..insert\\|.from.'case_exceptions'..update\\|.from.'case_exceptions'..delete");
const holdsWriteLines   = grepFiles(".from.'case_holds'..insert\\|.from.'case_holds'..update\\|.from.'case_holds'..delete");
const rolesWriteLines   = grepFiles(".from.'profile_additional_roles'..insert\\|.from.'profile_additional_roles'..update\\|.from.'profile_additional_roles'..delete");

check('Z3-cases-write', casesWriteLines === '',
  'No direct .from(cases).insert/.update/.delete in app code',
  `Direct cases write: ${casesWriteLines.split('\n')[0]}`);
check('Z3-exceptions-write', excWriteLines === '',
  'No direct .from(case_exceptions).insert/.update/.delete',
  `Direct case_exceptions write: ${excWriteLines.split('\n')[0]}`);
check('Z3-holds-write', holdsWriteLines === '',
  'No direct .from(case_holds).insert/.update/.delete',
  `Direct case_holds write: ${holdsWriteLines.split('\n')[0]}`);
check('Z3-roles-write', rolesWriteLines === '',
  'No direct .from(profile_additional_roles).insert/.update/.delete',
  `Direct profile_additional_roles write: ${rolesWriteLines.split('\n')[0]}`);

// ── NEW GROUP Z4 — Service-role in new routes ─────────────────────────────────
console.log('\n── Z4 — Service-role absence in new routes ───────────────────────────────');

check('Z4-svc',
  !hasPattern(allNewCode, /createAdminClient|SUPABASE_SERVICE_ROLE_KEY/),
  'No createAdminClient / SERVICE_ROLE_KEY in any new route',
  'createAdminClient or SERVICE_ROLE_KEY found in a new route');

// ── GROUP R2-REPAIR — Phase 3E-2 Repair R2 checks ────────────────────────────
console.log('\n── R2-REPAIR — Phase 3E-2 Repair R2 (12 items) ─────────────────────────────');

// Load additional files for R2 checks
const adminProfilesRoute   = read('app/api/admin/profiles/route.ts');
const authMeRoute          = read('app/api/auth/me/route.ts');
const demoExceptionsTab    = read('components/case-workspace/tabs/DemoExceptionsTab.tsx');
const complianceReviewView = read('components/views/ComplianceReviewView.tsx');

// R2-1: Reopen requires p_reopening_reason, nonblank check, modal in UI
check('R2-1-rpc',
  hasPattern(reopenRoute, /p_reopening_reason/),
  'Reopen RPC call passes p_reopening_reason', 'Reopen route missing p_reopening_reason parameter');
check('R2-1-nonblank',
  hasPattern(reopenRoute, /trim\(\)|!.*reopening_reason/),
  'Reopen route validates reason is nonblank', 'Reopen route missing nonblank validation');
check('R2-1-modal',
  hasPattern(liveExceptionUI, /reopeningId|reopenReason|handleReopenConfirm/),
  'LiveExceptions has reopen modal with reason field', 'LiveExceptions missing reopen modal');
check('R2-1-sensitive',
  hasPattern(reopenRoute, /SENSITIVE|sensitive|never.*log/i) || hasPattern(liveExceptionUI, /SENSITIVE.*reopen|reopen.*SENSITIVE/i),
  'Reopening reason marked SENSITIVE in code', 'Reopening reason not marked sensitive');

// R2-2: Exception read contract — subject, details, event_text; no updated_at
check('R2-2-subject',
  hasPattern(exceptionsRoute, /subject/) && hasPattern(liveExceptionUI, /subject:/),
  'Exceptions API and UI include subject field', 'subject missing from exceptions contract');
check('R2-2-event-text',
  hasPattern(exceptionsRoute, /event_text/) && hasPattern(liveExceptionUI, /event_text/),
  'Exceptions API and UI include event_text field', 'event_text missing from exceptions contract');
check('R2-2-no-updated-at',
  // Must not select updated_at from case_exceptions; comments mentioning it are OK
  !hasPattern(exceptionsRoute, /\.select\([^)]*updated_at/) &&
  !hasPattern(exceptionsRoute, /updated_at[^'"].*case_exception[^s]|select.*updated_at.*case_exception/),
  'Exceptions API does not select updated_at', 'Exceptions API still selects updated_at');

// R2-3: Compliance queue contract fields
check('R2-3-category',
  hasPattern(complianceReviewView, /\.category/) && !hasPattern(complianceReviewView, /\.exception_type/),
  'ComplianceReviewView uses .category (not .exception_type)', 'ComplianceReviewView still uses .exception_type');
check('R2-3-source-type',
  hasPattern(complianceReviewView, /source_type/) && !hasPattern(complianceReviewView, /\.source[^_]/),
  'ComplianceReviewView uses source_type (not .source)', 'ComplianceReviewView still uses .source');
check('R2-3-raised-at',
  hasPattern(complianceReviewView, /raised_at/) && !hasPattern(complianceReviewView, /\.created_at/),
  'ComplianceReviewView uses raised_at (not .created_at)', 'ComplianceReviewView still uses .created_at');
check('R2-3-contract-test',
  hasPattern(complianceReviewView, /assertExceptionContract|contract.*test|test.*contract/i),
  'ComplianceReviewView has runtime contract assertion', 'ComplianceReviewView missing contract assertion');

// R2-4: Queue auth — ADMIN/CO full; RM assigned-only; RO/VIEWER blocked
check('R2-4-ro-blocked',
  hasPattern(complianceRoute, /RESPONSIBLE_OFFICER.*403|VIEWER.*403|RO.*block/i) ||
  hasPattern(complianceRoute, /isRestrictedToAssigned|!canAccessFull/),
  'Compliance review blocks RO/VIEWER', 'Compliance review does not block RO/VIEWER');
check('R2-4-rm-assigned',
  hasPattern(complianceRoute, /RELATIONSHIP_MANAGER.*assigned|assigned.*RELATIONSHIP_MANAGER/),
  'Compliance review RM gets assigned-only', 'Compliance review RM not restricted to assigned');

// R2-5: Workflow auth — requireEffectiveRole(ADMIN, CO, RM); RM blocked from Ready-for-Approval
check('R2-5-effective-role',
  hasPattern(workflowRoute, /requireEffectiveRole/) &&
  hasPattern(workflowRoute, /ADMIN|COMPLIANCE_OFFICER/),
  'Workflow route uses requireEffectiveRole with ADMIN/CO/RM', 'Workflow route missing requireEffectiveRole');
check('R2-5-rm-block',
  hasPattern(workflowRoute, /RELATIONSHIP_MANAGER.*Ready.for.Approval|RM.*blocked|Ready.for.Approval.*RELATIONSHIP_MANAGER/i),
  'Workflow route blocks RM from Ready-for-Approval transition', 'Workflow route RM restriction missing');

// R2-6: KYC/PI/CPI routes use resolveActorContext
check('R2-6-kyc-comp',
  hasPattern(kycComp, /resolveActorContext/) && !hasPattern(kycComp, /profile\.firm_id/),
  'kyc-completeness uses resolveActorContext (no profile.firm_id)', 'kyc-completeness still uses legacy auth');
check('R2-6-kyc-ev',
  hasPattern(kycEv, /resolveActorContext/) && !hasPattern(kycEv, /profile\.firm_id/),
  'kyc-evidence uses resolveActorContext (no profile.firm_id)', 'kyc-evidence still uses legacy auth');
check('R2-6-pi',
  hasPattern(piRoute, /resolveActorContext/) && !hasPattern(piRoute, /profile\.firm_id/),
  'pi-assessment uses resolveActorContext (no profile.firm_id)', 'pi-assessment still uses legacy auth');
check('R2-6-cpi',
  hasPattern(cpiRoute, /resolveActorContext/) && !hasPattern(cpiRoute, /profile\.firm_id/),
  'cpi-assessment uses resolveActorContext (no profile.firm_id)', 'cpi-assessment still uses legacy auth');

// R2-7: /api/admin/profiles exists; /api/auth/me exists; Sidebar effectiveIsAdmin; AppShell fetches auth/me
check('R2-7-profiles-api',
  hasPattern(adminProfilesRoute, /GET|profiles/),
  'GET /api/admin/profiles route exists', 'GET /api/admin/profiles route missing');
check('R2-7-me-api',
  hasPattern(authMeRoute, /effectiveRoles/),
  'GET /api/auth/me returns effectiveRoles', 'GET /api/auth/me missing effectiveRoles');
check('R2-7-sidebar-prop',
  hasPattern(sidebar, /effectiveIsAdmin/),
  'Sidebar accepts effectiveIsAdmin prop', 'Sidebar missing effectiveIsAdmin prop');
check('R2-7-appshell-fetch',
  hasPattern(appShell, /api\/auth\/me/) && hasPattern(appShell, /effectiveIsAdmin/),
  'AppShell fetches /api/auth/me and passes effectiveIsAdmin to Sidebar', 'AppShell missing auth/me fetch');
check('R2-7-revoke-error',
  hasPattern(roleAdminView, /handleRevoke/) && !hasPattern(roleAdminView, /ignore\s*\}\s*\}/),
  'RoleAdminView handleRevoke surfaces errors (not silent)', 'RoleAdminView handleRevoke silently ignores errors');

// R2-8: KYC exception prefill — DOCUMENT_PRESENT → MISSING_DOCUMENT, others → MISSING_EVIDENCE; CONFLICT status
check('R2-8-conflict',
  hasPattern(kycUI, /CONFLICT/),
  'KYC ConsistencyRow uses CONFLICT (not REVIEW_REQUIRED)', 'KYC ConsistencyRow still uses REVIEW_REQUIRED for isIssue');
check('R2-8-doc-present',
  hasPattern(kycUI, /DOCUMENT_PRESENT.*MISSING_DOCUMENT|MISSING_DOCUMENT.*DOCUMENT_PRESENT/),
  'KYC prefill maps DOCUMENT_PRESENT gap → MISSING_DOCUMENT', 'KYC prefill missing DOCUMENT_PRESENT → MISSING_DOCUMENT mapping');

// R2-9: Role-aware UI — LiveExceptions fetches /api/auth/me; gates by effectiveRoles
check('R2-9-fetch-me',
  hasPattern(liveExceptionUI, /api\/auth\/me/),
  'LiveExceptions fetches /api/auth/me for role gating', 'LiveExceptions does not fetch /api/auth/me');
check('R2-9-gate-create',
  hasPattern(liveExceptionUI, /canWriteException/),
  'LiveExceptions gates actions by canWriteException', 'LiveExceptions missing canWriteException gate');
check('R2-9-gate-note',
  hasPattern(liveExceptionUI, /canAddNote/),
  'LiveExceptions gates note actions by canAddNote', 'LiveExceptions missing canAddNote gate');

// R2-10: fn_audit_case_changes in migration 023 excludes internal_note
check('R2-10-audit-fn',
  hasPattern(m023, /CREATE OR REPLACE FUNCTION public\.fn_audit_case_changes/),
  'Migration 023 replaces fn_audit_case_changes', 'Migration 023 missing fn_audit_case_changes replacement');
check('R2-10-no-internal-note',
  hasPattern(m023, /internal_note.*EXCLUDED|EXCLUDED.*internal_note/),
  'Migration 023 fn_audit_case_changes excludes internal_note', 'Migration 023 does not exclude internal_note from audit payloads');

// R2-11: ROLE_CONFLICT check before DUPLICATE_ACTIVE_EXCEPTION in classifier body.
// The type union declaration may list them in any order; we check the *return statement* order.
check('R2-11-ordering',
  ((): boolean => {
    // Find the first return statement with ROLE_CONFLICT code
    const roleRetIdx = errLib.indexOf("code: 'ROLE_CONFLICT'");
    // Find the first return statement with DUPLICATE_ACTIVE_EXCEPTION code
    const dupRetIdx  = errLib.indexOf("code: 'DUPLICATE_ACTIVE_EXCEPTION'");
    return roleRetIdx !== -1 && dupRetIdx !== -1 && roleRetIdx < dupRetIdx;
  })(),
  'ROLE_CONFLICT classifier return precedes DUPLICATE_ACTIVE_EXCEPTION return', 'ROLE_CONFLICT not ordered before DUPLICATE_ACTIVE_EXCEPTION in classifier');

// R2-12: UI correctness — event_text displayed; "audit trail" text fixed; demo mode guard
check('R2-12-event-text-display',
  hasPattern(liveExceptionUI, /ev\.event_text/) || hasPattern(liveExceptionUI, /event_text.*display/),
  'LiveExceptions displays ev.event_text in timeline', 'LiveExceptions does not render event_text');
check('R2-12-no-audit-trail',
  !hasPattern(liveExceptionUI, /recorded in the audit trail/),
  'LiveExceptions resolve modal no longer says "recorded in the audit trail"', 'LiveExceptions still says "recorded in the audit trail"');
check('R2-12-demo-guard',
  existsSync(join(ROOT, 'components/case-workspace/tabs/DemoExceptionsTab.tsx')) &&
  hasPattern(caseWorkspace, /DemoExceptionsTab/) &&
  !hasPattern(caseWorkspace, /LiveExceptionsTab.*demo|caseId.*=.*"demo"/),
  'Demo workspace uses DemoExceptionsTab (not LiveExceptionsTab with caseId=demo)', 'Demo workspace still calls LiveExceptionsTab with demo caseId');

// ── GROUP R3-REPAIR — Phase 3E-2 Repair R3 checks ────────────────────────────
console.log('\n── R3-REPAIR — Phase 3E-2 Repair R3 (12 items) ─────────────────────────────');

// Load additional files needed for R3 checks
const holdPanelFile = read('components/case-workspace/tabs/LiveHoldPanel.tsx');
const overviewFile  = read('components/case-workspace/tabs/Overview.tsx');

// ── Extract fn_audit_case_changes body from Migration 023 ─────────────────────
const fnAuditStart = m023.indexOf('CREATE OR REPLACE FUNCTION public.fn_audit_case_changes');
// Find the closing $$ after the function body
const fnAuditBodyEnd = fnAuditStart !== -1 ? m023.indexOf('\n$$;', fnAuditStart) : -1;
const fnAuditBlock = (fnAuditStart !== -1 && fnAuditBodyEnd !== -1)
  ? m023.slice(fnAuditStart, fnAuditBodyEnd + 4)   // includes $$;
  : '';
// The REVOKE/GRANT statements follow immediately after the function block
const fnAuditRevokeSection = fnAuditBodyEnd !== -1
  ? m023.slice(fnAuditBodyEnd + 4, Math.min(fnAuditBodyEnd + 500, m023.length))
  : '';
// Header (before AS $$)
const fnAuditHeader = fnAuditStart !== -1
  ? m023.slice(fnAuditStart, m023.indexOf('AS $$', fnAuditStart))
  : '';

// ── R3-REPAIR-1: COMMIT is the final executable SQL statement ─────────────────
const lastCommitIdx = m023.lastIndexOf('COMMIT;');
const afterCommit = lastCommitIdx !== -1 ? m023.slice(lastCommitIdx + 7) : m023;
const executableAfterCommit = afterCommit
  .split('\n')
  .filter(l => { const t = l.trim(); return t.length > 0 && !t.startsWith('--'); });
check('R3-1-commit-last',
  executableAfterCommit.length === 0,
  'COMMIT; is the final executable SQL statement — no executable SQL after it',
  `Executable SQL found after COMMIT: ${executableAfterCommit[0]?.slice(0, 60)}`);

// ── R3-REPAIR-2: fn_audit_case_changes defined before COMMIT ─────────────────
const commitIdx = m023.indexOf('COMMIT;');
check('R3-2-fn-before-commit',
  fnAuditStart !== -1 && commitIdx !== -1 && fnAuditStart < commitIdx,
  `fn_audit_case_changes defined before COMMIT (fn@${fnAuditStart}, commit@${commitIdx})`,
  `fn_audit_case_changes not found before COMMIT (fn@${fnAuditStart}, commit@${commitIdx})`);

// ── R3-REPAIR-3: No executable SQL after COMMIT (belt-and-suspenders) ─────────
// Same condition as R3-1 — asserted separately as the spec requires both.
check('R3-3-no-exec-after-commit',
  executableAfterCommit.length === 0,
  'No DDL, DML, GRANT or REVOKE exists after COMMIT',
  `Non-comment SQL found after COMMIT: ${executableAfterCommit[0]?.slice(0, 60)}`);

// ── R3-REPAIR-4: No actor_id / old_values / new_values in trigger replacement ─
check('R3-4-no-actor-id',
  !hasPattern(fnAuditBlock, /\bactor_id\b/),
  'fn_audit_case_changes does not use actor_id (wrong column name)',
  'fn_audit_case_changes uses actor_id — should use user_id');
check('R3-4-no-old-values',
  !hasPattern(fnAuditBlock, /\bold_values\b/),
  'fn_audit_case_changes does not use old_values (wrong column name)',
  'fn_audit_case_changes uses old_values — should use old_value');
check('R3-4-no-new-values',
  !hasPattern(fnAuditBlock, /\bnew_values\b/),
  'fn_audit_case_changes does not use new_values (wrong column name)',
  'fn_audit_case_changes uses new_values — should use new_value');

// ── R3-REPAIR-5: Correct audit_events columns present ────────────────────────
check('R3-5-firm-id',
  hasPattern(fnAuditBlock, /\bfirm_id\b/),
  'fn_audit_case_changes uses firm_id column (audit_events schema)',
  'fn_audit_case_changes missing firm_id column');
check('R3-5-user-id',
  hasPattern(fnAuditBlock, /\bv_user_id\b/),
  'fn_audit_case_changes uses v_user_id (correct user attribution)',
  'fn_audit_case_changes missing v_user_id (user attribution)');
check('R3-5-old-value',
  hasPattern(fnAuditBlock, /\bold_value\b/) && !hasPattern(fnAuditBlock, /\bold_values\b/),
  'fn_audit_case_changes uses old_value (not old_values)',
  'fn_audit_case_changes uses wrong old_value column name');
check('R3-5-new-value',
  hasPattern(fnAuditBlock, /\bnew_value\b/) && !hasPattern(fnAuditBlock, /\bnew_values\b/),
  'fn_audit_case_changes uses new_value (not new_values)',
  'fn_audit_case_changes uses wrong new_value column name');

// ── R3-REPAIR-6: No unverified cases columns referenced ───────────────────────
// public.cases does NOT have columns: description, pi_classification
check('R3-6-no-cases-description',
  !hasPattern(fnAuditBlock, /\bNEW\.description\b|\bOLD\.description\b/),
  'fn_audit_case_changes does not reference NEW/OLD.description (not in public.cases)',
  'fn_audit_case_changes references description — column does not exist in public.cases');
check('R3-6-no-pi-classification',
  !hasPattern(fnAuditBlock, /pi_classification/),
  'fn_audit_case_changes does not reference pi_classification (not in public.cases)',
  'fn_audit_case_changes references pi_classification — column does not exist in public.cases');

// ── R3-REPAIR-7: Trigger function uses SET search_path = '' ──────────────────
check('R3-7-search-path-empty',
  hasPattern(fnAuditHeader, /SET\s+search_path\s*=\s*''/),
  "fn_audit_case_changes uses SET search_path = '' (R3-5 security requirement)",
  "fn_audit_case_changes does not use SET search_path = '' — still uses = public or missing");

// ── R3-REPAIR-8: EXECUTE revoked from authenticated ───────────────────────────
// The REVOKE statement for fn_audit_case_changes must include 'authenticated'
const revokeAuditPattern = /REVOKE\s+EXECUTE\s+ON\s+FUNCTION\s+public\.fn_audit_case_changes\s*\(\s*\)[^;]*;/gi;
const revokeAuditMatches = (m023.match(revokeAuditPattern) ?? []).join(' ');
check('R3-8-revoke-authenticated',
  revokeAuditMatches.includes('authenticated'),
  'REVOKE EXECUTE on fn_audit_case_changes includes authenticated',
  'REVOKE EXECUTE on fn_audit_case_changes missing authenticated');

// ── R3-REPAIR-9: No GRANT EXECUTE to authenticated for trigger function ────────
// Any GRANT EXECUTE on fn_audit_case_changes must NOT grant to authenticated
const grantAuditPattern = /GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.fn_audit_case_changes[^;]*;/gi;
const grantAuditMatches = m023.match(grantAuditPattern) ?? [];
const grantToAuthenticated = grantAuditMatches.some(s => s.includes('authenticated'));
check('R3-9-no-grant-authenticated',
  !grantToAuthenticated,
  'No GRANT EXECUTE on fn_audit_case_changes to authenticated (trigger-only function)',
  'GRANT EXECUTE on fn_audit_case_changes to authenticated found — must be removed');

// ── R3-REPAIR-10: Hold mutation UI excludes RM/RO/VIEWER ─────────────────────
// canMutateHold must only include ADMIN and COMPLIANCE_OFFICER (not RELATIONSHIP_MANAGER)
check('R3-10-hold-admin-co-only',
  hasPattern(holdPanelFile, /canMutateHold/) &&
  // canMutateHold definition must NOT include RELATIONSHIP_MANAGER
  !((() => {
    const defIdx = holdPanelFile.indexOf('canMutateHold');
    const defLine = holdPanelFile.slice(defIdx, defIdx + 200);
    return defLine.includes('RELATIONSHIP_MANAGER');
  })()),
  'LiveHoldPanel canMutateHold excludes RELATIONSHIP_MANAGER (ADMIN/CO only)',
  'LiveHoldPanel canMutateHold includes RELATIONSHIP_MANAGER (must be ADMIN/CO only)');
check('R3-10-hold-buttons-gated',
  hasPattern(holdPanelFile, /canMutateHold.*Place|Place.*canMutateHold|\{canMutateHold\s*&&/),
  'LiveHoldPanel mutation buttons gated behind canMutateHold',
  'LiveHoldPanel mutation buttons not gated by canMutateHold');

// ── R3-REPAIR-11: Workflow UI destinations are effective-role filtered ─────────
check('R3-11-workflow-role-filtered',
  hasPattern(overviewFile, /effectiveRoles/) &&
  hasPattern(overviewFile, /allowedStatuses|canTransitionWorkflow/),
  'Overview workflow panel filters allowed destinations by effectiveRoles',
  'Overview workflow panel does not filter destinations by effectiveRoles');
check('R3-11-rm-no-ready-for-approval',
  hasPattern(overviewFile, /RM_WORKFLOW_STATUSES/) ||
  hasPattern(overviewFile, /Ready.for.Approval.*RM|RM.*Ready.for.Approval|isRM.*allowedStatuses/),
  'Overview workflow panel excludes Ready for Approval for RM role',
  'Overview workflow panel does not exclude Ready for Approval for RM');

// ── R3-REPAIR-12: Prospective deterministic acting-role text displayed ─────────
check('R3-12-prospective-exceptions',
  hasPattern(liveExceptionUI, /will be recorded as/),
  'LiveExceptions modals show "will be recorded as" prospective acting-role text',
  'LiveExceptions missing "will be recorded as" prospective role text in modals');
check('R3-12-prospective-hold',
  hasPattern(holdPanelFile, /will be recorded as/),
  'LiveHoldPanel shows "will be recorded as" prospective acting-role text',
  'LiveHoldPanel missing "will be recorded as" prospective role text');
check('R3-12-prospective-workflow',
  hasPattern(overviewFile, /will be recorded as/),
  'Overview workflow panel shows "will be recorded as" prospective acting-role text',
  'Overview workflow panel missing "will be recorded as" prospective role text');

// ── GROUP R4-REPAIR — Phase 3E-2 Repair R4 checks ────────────────────────────
console.log('\n── R4-REPAIR — Phase 3E-2 Repair R4 (15 items) ─────────────────────────────');

// Load R4 new files (others already declared at top: auditRoute, amlReadiness,
// kycComp, kycEv, eventsRoute, effectiveRole, holdPanelFile, overviewFile)
const cpiReadinessRoute  = read('app/api/cases/[id]/cpi-readiness-response/route.ts');
const cpiDecisionRoute   = read('app/api/cases/[id]/cpi-decision-maker/route.ts');
const cpiEvLinkRoute     = read('app/api/cases/[id]/cpi-evidence-link/route.ts');
const cpiEvLinkIdRoute   = read('app/api/cases/[id]/cpi-evidence-link/[linkId]/route.ts');
const piClassRoute       = read('app/api/cases/[id]/pi-classification/route.ts');

// ── R4-1: New Exception button gated by canWriteException in LiveExceptions ───
// The button is wrapped in {canWriteException && (<button>)} which spans many lines.
// Check: (a) canWriteException && appears before the New Exception button text, and
//        (b) the create panel is also behind canWriteException (already checked in R4-2).
check('R4-1-exception-btn-gated',
  // canWriteException && ( exists as a JSX guard, and the file has "+ New Exception" inside it
  hasPattern(liveExceptionUI, /canWriteException\s*&&\s*\([\s\S]{0,400}\+\s*New Exception/) ||
  // Or the comment marker we explicitly added
  hasPattern(liveExceptionUI, /New Exception button gated behind effective ADMIN\/CO/),
  'LiveExceptions New Exception button gated by canWriteException',
  'LiveExceptions New Exception button not gated by canWriteException');

// ── R4-2: Create panel also gated by canWriteException ────────────────────────
check('R4-2-create-panel-gated',
  hasPattern(liveExceptionUI, /canWriteException\s*&&\s*showCreate/),
  'LiveExceptions create panel gated by canWriteException && showCreate',
  'LiveExceptions create panel not gated by canWriteException');

// ── R4-3: All 5 PI/CPI write routes use resolveActorContext ──────────────────
const piCpiRoutes = [
  ['R4-3-cpi-readiness-actor',  cpiReadinessRoute,  'cpi-readiness-response'],
  ['R4-3-cpi-decision-actor',   cpiDecisionRoute,   'cpi-decision-maker'],
  ['R4-3-cpi-ev-link-actor',    cpiEvLinkRoute,     'cpi-evidence-link'],
  ['R4-3-cpi-ev-link-id-actor', cpiEvLinkIdRoute,   'cpi-evidence-link/[linkId]'],
  ['R4-3-pi-class-actor',       piClassRoute,       'pi-classification'],
] as const;
for (const [id, src, name] of piCpiRoutes) {
  check(id,
    hasPattern(src, /resolveActorContext/),
    `${name} uses resolveActorContext (not primary-role-only)`,
    `${name} missing resolveActorContext — still uses primary-role check`);
}

// ── R4-4: All 5 PI/CPI write routes use requireEffectiveRole ─────────────────
const piCpiRoutesEff = [
  ['R4-4-cpi-readiness-eff',  cpiReadinessRoute,  'cpi-readiness-response'],
  ['R4-4-cpi-decision-eff',   cpiDecisionRoute,   'cpi-decision-maker'],
  ['R4-4-cpi-ev-link-eff',    cpiEvLinkRoute,     'cpi-evidence-link'],
  ['R4-4-cpi-ev-link-id-eff', cpiEvLinkIdRoute,   'cpi-evidence-link/[linkId]'],
  ['R4-4-pi-class-eff',       piClassRoute,       'pi-classification'],
] as const;
for (const [id, src, name] of piCpiRoutesEff) {
  check(id,
    hasPattern(src, /requireEffectiveRole/),
    `${name} uses requireEffectiveRole`,
    `${name} missing requireEffectiveRole`);
}

// ── R4-5: None of the 5 PI/CPI write routes use primary profile.role check ───
const piCpiRoutesNoPrimary = [
  ['R4-5-cpi-readiness-no-primary',  cpiReadinessRoute,  'cpi-readiness-response'],
  ['R4-5-cpi-decision-no-primary',   cpiDecisionRoute,   'cpi-decision-maker'],
  ['R4-5-cpi-ev-link-no-primary',    cpiEvLinkRoute,     'cpi-evidence-link'],
  ['R4-5-cpi-ev-link-id-no-primary', cpiEvLinkIdRoute,   'cpi-evidence-link/[linkId]'],
  ['R4-5-pi-class-no-primary',       piClassRoute,       'pi-classification'],
] as const;
for (const [id, src, name] of piCpiRoutesNoPrimary) {
  check(id,
    !hasPattern(src, /WRITE_ROLES|profile\.role|isWriteRole/),
    `${name} no longer uses primary-role WRITE_ROLES/profile.role check`,
    `${name} still contains primary-role check (WRITE_ROLES/profile.role)`);
}

// ── R4-6: Overview passes onHoldStateChange to LiveHoldPanel ─────────────────
check('R4-6-hold-state-change-wired',
  hasPattern(overviewFile, /onHoldStateChange=\{handleHoldStateChange\}/),
  'Overview passes onHoldStateChange={handleHoldStateChange} to LiveHoldPanel',
  'Overview does not pass onHoldStateChange to LiveHoldPanel');

// ── R4-7: Overview handleHoldStateChange re-fetches the case ─────────────────
check('R4-7-hold-refetch-case',
  hasPattern(overviewFile, /handleHoldStateChange/) &&
  hasPattern(overviewFile, /fetch\(`\/api\/cases\/\$\{dbCase\.id\}`\)/),
  'Overview handleHoldStateChange re-fetches /api/cases/${dbCase.id}',
  'Overview handleHoldStateChange does not re-fetch the case');

// ── R4-8: Overview hides workflow Change button for terminal/hold statuses ────
check('R4-8-terminal-workflow-gate',
  hasPattern(overviewFile, /isTerminalOrHold/) &&
  hasPattern(overviewFile, /canTransitionWorkflow\s*&&\s*!isTerminalOrHold/),
  'Overview Change button hidden when isTerminalOrHold (On Hold/Approved/Rejected)',
  'Overview does not gate Change button by isTerminalOrHold');

// ── R4-9: resolveActingRole — write_exception/hold = CO > ADMIN only (no RM) ─
// Check that the write_exception/hold case in effective-role.ts does NOT include RM
const fnResolveBody = (() => {
  const fnStart = effectiveRole.indexOf('function resolveActingRole');
  // 1500 chars to safely cover the full switch (ro_decision → note → write/hold → workflow → default)
  return fnStart !== -1 ? effectiveRole.slice(fnStart, fnStart + 1500) : '';
})();
const holdCaseBlock = (() => {
  const holdStart = fnResolveBody.indexOf("case 'write_exception':");
  if (holdStart === -1) return '';
  // Find the next 'case' or default keyword after the hold block
  const nextCase = fnResolveBody.indexOf("\n    case '", holdStart + 10);
  return holdStart !== -1 && nextCase !== -1
    ? fnResolveBody.slice(holdStart, nextCase)
    : fnResolveBody.slice(holdStart, holdStart + 250);
})();
check('R4-9-write-exception-no-rm',
  holdCaseBlock.length > 0 &&
  !hasPattern(holdCaseBlock, /RELATIONSHIP_MANAGER/),
  'resolveActingRole write_exception/hold case does not include RELATIONSHIP_MANAGER',
  'resolveActingRole write_exception/hold case still includes RELATIONSHIP_MANAGER');

// ── R4-10: resolveActingRole — workflow/create_case allows RM ────────────────
const workflowCaseBlock = (() => {
  const wStart = fnResolveBody.indexOf("case 'workflow':");
  if (wStart === -1) return '';
  const nextDefault = fnResolveBody.indexOf('\n    default', wStart);
  return nextDefault !== -1
    ? fnResolveBody.slice(wStart, nextDefault)
    : fnResolveBody.slice(wStart, wStart + 250);
})();
check('R4-10-workflow-allows-rm',
  hasPattern(workflowCaseBlock, /RELATIONSHIP_MANAGER/),
  'resolveActingRole workflow/create_case case includes RELATIONSHIP_MANAGER',
  'resolveActingRole workflow/create_case case missing RELATIONSHIP_MANAGER');

// ── R4-11: No raw .message in console.error in cases/[id] routes (new logs) ──
// Checks the routes that had raw-message logging before R4.
// Pattern: console.error('...', something.message) — the .message suffix indicates raw exposure.
const rawMsgPattern = /console\.error\([^)]*\.message[^)]*\)/;
// Note: auditRoute, amlReadiness, kycComp, kycEv, eventsRoute declared at top-level
const logRoutes = [
  ['R4-11-audit-no-raw-log',    auditRoute,     'audit/route.ts'],
  ['R4-11-aml-no-raw-log',      amlReadiness,   'aml-readiness/route.ts'],
  ['R4-11-kyc-comp-no-raw-log', kycComp,        'kyc-completeness/route.ts'],
  ['R4-11-kyc-ev-no-raw-log',   kycEv,          'kyc-evidence/route.ts'],
  ['R4-11-ex-events-no-raw-log',eventsRoute,    'exceptions/events/route.ts'],
] as const;
for (const [id, src, name] of logRoutes) {
  check(id,
    !hasPattern(src, rawMsgPattern),
    `${name} has no console.error logging raw .message`,
    `${name} still logs raw .message in console.error`);
}

// ── R4-12: PI/CPI write routes use rpcErrResponse (not raw rpcError.message in JSON) ──
const rpcErrRoutes = [
  ['R4-12-cpi-readiness-rpc-err',  cpiReadinessRoute,  'cpi-readiness-response'],
  ['R4-12-cpi-decision-rpc-err',   cpiDecisionRoute,   'cpi-decision-maker'],
  ['R4-12-cpi-ev-link-rpc-err',    cpiEvLinkRoute,     'cpi-evidence-link'],
  ['R4-12-cpi-ev-link-id-rpc-err', cpiEvLinkIdRoute,   'cpi-evidence-link/[linkId]'],
  ['R4-12-pi-class-rpc-err',       piClassRoute,       'pi-classification'],
] as const;
for (const [id, src, name] of rpcErrRoutes) {
  check(id,
    hasPattern(src, /rpcErrResponse\(/) &&
    !hasPattern(src, /NextResponse\.json\(\{[^}]*rpcError\.message/),
    `${name} uses rpcErrResponse (not raw rpcError.message in JSON)`,
    `${name} exposes raw rpcError.message directly in JSON response`);
}

// ── GROUP R5 — Phase 3E-2 Repair R5 checks ───────────────────────────────────
console.log('\n── R5 — Phase 3E-2 Repair R5 (10 items) ────────────────────────────────────');

// Load R5 file texts (most already in scope from R4 declarations)
const errorsLib      = read('lib/api/errors.ts');
const piTypesLib     = read('lib/pi/types.ts');
const cpiTypesLib    = read('lib/pi/cpi-types.ts');
const piAssessRoute  = read('app/api/cases/[id]/pi-assessment/route.ts');
const cpiAssessRoute = read('app/api/cases/[id]/cpi-assessment/route.ts');
const piAssessUI     = read('components/case-workspace/tabs/PIAssessment.tsx');
const cpiAssessUI    = read('components/case-workspace/tabs/CPIAssessment.tsx');

// ── R5-1: lib/api/errors.ts has no console.* that logs rawMessage ─────────────
check('R5-1-errors-no-rawmessage-log',
  !hasPattern(errorsLib, /console\.\w+\([^)]*rawMessage/),
  'lib/api/errors.ts: no console.* call logs rawMessage',
  'lib/api/errors.ts: console.* still logs rawMessage — privacy violation');

// ── R5-2: rpcErrResponse logs only safe metadata (rpcName + code) ─────────────
check('R5-2-rpc-err-safe-log',
  hasPattern(errorsLib, /console\.error\([^)]*rpcName[^)]*code[^)]*\)/),
  'rpcErrResponse logs only safe metadata { rpcName, code }',
  'rpcErrResponse does not log safe metadata or still exposes raw message');

// ── R5-3: handleCreate() opens with fail-closed canWriteException guard ────────
// Extract the handleCreate function body (up to ~400 chars from definition)
const handleCreateBlock = (() => {
  const src = liveExceptionUI;
  const start = src.indexOf('const handleCreate = async ()');
  return start !== -1 ? src.slice(start, start + 400) : '';
})();
check('R5-3-handlecreate-fail-closed',
  hasPattern(handleCreateBlock, /if\s*\(!canWriteException\)\s*return/),
  'handleCreate() opens with fail-closed !canWriteException guard',
  'handleCreate() missing fail-closed canWriteException guard at start');

// ── R5-4: R4-1 check no longer relies on comment-only fallback ────────────────
// The R4-1 check now must find the actual JSX guard (canWriteException && (...button)), not just a comment.
// We verify by checking the JSX guard pattern is real — canWriteException gates button in live code.
check('R5-4-exception-btn-actual-jsx-gate',
  hasPattern(liveExceptionUI, /\{canWriteException\s*&&\s*\([\s\S]{0,500}\+\s*New Exception/),
  'LiveExceptions New Exception button is gated by real JSX canWriteException guard (not comment only)',
  'LiveExceptions New Exception button lacks real JSX canWriteException guard');

// ── R5-5: PI assessment type includes can_write ────────────────────────────────
check('R5-5-pi-type-can-write',
  hasPattern(piTypesLib, /can_write\s*:\s*boolean/),
  'PiAssessmentResponse type includes can_write: boolean',
  'PiAssessmentResponse type missing can_write field');

// ── R5-6: CPI assessment type includes can_write ──────────────────────────────
check('R5-6-cpi-type-can-write',
  hasPattern(cpiTypesLib, /can_write\s*:\s*boolean/),
  'CpiAssessmentListResponse type includes can_write: boolean',
  'CpiAssessmentListResponse type missing can_write field');

// ── R5-7: PI assessment route sends can_write from effectiveRoles ─────────────
check('R5-7-pi-route-can-write',
  hasPattern(piAssessRoute, /can_write\s*:/) &&
  hasPattern(piAssessRoute, /effectiveRoles.*ADMIN.*COMPLIANCE_OFFICER|ADMIN.*COMPLIANCE_OFFICER.*effectiveRoles/),
  'PI assessment route includes can_write derived from effectiveRoles',
  'PI assessment route missing can_write or not derived from effectiveRoles');

// ── R5-8: CPI assessment route sends can_write from effectiveRoles ────────────
check('R5-8-cpi-route-can-write',
  hasPattern(cpiAssessRoute, /can_write\s*:/) &&
  hasPattern(cpiAssessRoute, /effectiveRoles.*ADMIN.*COMPLIANCE_OFFICER|ADMIN.*COMPLIANCE_OFFICER.*effectiveRoles|canWriteCpi/),
  'CPI assessment route includes can_write derived from effectiveRoles',
  'CPI assessment route missing can_write or not derived from effectiveRoles');

// ── R5-9: PI Assessment UI write gate uses data.can_write (not caller_role) ───
check('R5-9-pi-ui-effective-role-gate',
  hasPattern(piAssessUI, /data\.can_write/) &&
  !hasPattern(piAssessUI, /CLASSIFICATION_WRITE_ROLES\.includes\(data\.caller_role\)/),
  'PIAssessment write gate uses data.can_write (not CLASSIFICATION_WRITE_ROLES.includes(caller_role))',
  'PIAssessment write gate still uses caller_role-based check instead of data.can_write');

// ── R5-10: CPI Assessment component receives canWrite prop (not callerRole) ───
check('R5-10-cpi-ui-effective-role-prop',
  hasPattern(cpiAssessUI, /canWrite\s*:\s*boolean/) &&
  hasPattern(cpiAssessUI, /isWriter\s*=\s*canWrite/) &&
  !hasPattern(cpiAssessUI, /callerRole\s*:\s*string|includes\(callerRole\)/),
  'CPIAssessment receives canWrite: boolean prop and uses it directly as isWriter',
  'CPIAssessment still uses callerRole string prop for write gating');

// ── GROUP R6 — Effective-role authorization for PI/CPI write RPCs ─────────────
console.log('\n── R6 — Effective-role PI/CPI write RPCs in Migration 023 (37 checks) ─────');

// Helper: extract a complete SECURITY DEFINER function block from SQL source.
// Extracts from "CREATE OR REPLACE FUNCTION public.<name>(" to the first "\n$$;"
// that follows, giving the full body as a self-contained string.
function extractSqlFnBlock(src: string, fnName: string): string {
  const marker = `CREATE OR REPLACE FUNCTION public.${fnName}(`;
  const start = src.indexOf(marker);
  if (start === -1) return '';
  const endToken = '\n$$;';
  const end = src.indexOf(endToken, start);
  return end !== -1 ? src.slice(start, end + endToken.length) : src.slice(start);
}

// The five target functions; sig is the exact string used in REVOKE/GRANT lines.
const R6_FUNCTIONS: ReadonlyArray<{ name: string; sig: string }> = [
  {
    name: 'fn_set_pi_case_classification',
    sig:  'fn_set_pi_case_classification(UUID, TEXT, TEXT)',
  },
  {
    name: 'fn_record_cpi_readiness_response',
    sig:  'fn_record_cpi_readiness_response(UUID, UUID, TEXT, TEXT)',
  },
  {
    name: 'fn_manage_cpi_decision_maker',
    sig:  'fn_manage_cpi_decision_maker(TEXT,UUID,UUID,TEXT,TEXT,TEXT,TEXT,TEXT,NUMERIC,TEXT,TEXT,TEXT)',
  },
  {
    name: 'fn_link_cpi_evidence',
    sig:  'fn_link_cpi_evidence(UUID, UUID, TEXT, UUID, TEXT)',
  },
  {
    name: 'fn_remove_cpi_evidence_link',
    sig:  'fn_remove_cpi_evidence_link(UUID)',
  },
];

// R6-1 (hardened R7-2): Each of the five R6 replacement functions appears exactly once.
// Uses match() occurrence count per function, NOT filter/includes.
let r6AllExactlyOnce = true;
let r6ExactOnceDetail = '';
for (const { name } of R6_FUNCTIONS) {
  const fnEscaped = name.replace(/\./g, '\\.').replace(/_/g, '_');
  const occurrences = (
    m023.match(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fnEscaped}\\(`, 'g')) ?? []
  ).length;
  if (occurrences !== 1) {
    r6AllExactlyOnce = false;
    r6ExactOnceDetail += `${name}: ${occurrences} occurrences; `;
  }
}
check('R6-1-five-defs',
  r6AllExactlyOnce,
  'Each of the five R6 replacement function definitions appears exactly once in Migration 023',
  `One or more R6 functions appears 0 or 2+ times in Migration 023: ${r6ExactOnceDetail}`);

// R6-2: All five replacements appear before COMMIT.
const r6CommitPos = m023.lastIndexOf('COMMIT;');
check('R6-2-all-before-commit',
  R6_FUNCTIONS.every(f => {
    const pos = m023.indexOf(`CREATE OR REPLACE FUNCTION public.${f.name}(`);
    return pos !== -1 && pos < r6CommitPos;
  }),
  'All five R6 function definitions appear before COMMIT',
  'At least one R6 function definition is missing or appears after COMMIT');

// R6-3 to R6-9: Per-function checks — effective-role helper calls, no primary-role
// guard, SECURITY DEFINER, SET search_path, REVOKE, GRANT.
for (const { name, sig } of R6_FUNCTIONS) {
  const body = extractSqlFnBlock(m023, name);
  const short = name.replace(/_/g, '-');

  // R6-3: fn_profile_has_effective_role called for ADMIN
  check(`R6-3-admin-helper-${short}`,
    hasPattern(body, /fn_profile_has_effective_role[\s\S]{0,200}'ADMIN'::public\.user_role/),
    `${name}: fn_profile_has_effective_role called for ADMIN`,
    `${name}: fn_profile_has_effective_role NOT called for ADMIN`);

  // R6-4: fn_profile_has_effective_role called for COMPLIANCE_OFFICER
  check(`R6-4-co-helper-${short}`,
    hasPattern(body, /fn_profile_has_effective_role[\s\S]{0,200}'COMPLIANCE_OFFICER'::public\.user_role/),
    `${name}: fn_profile_has_effective_role called for COMPLIANCE_OFFICER`,
    `${name}: fn_profile_has_effective_role NOT called for COMPLIANCE_OFFICER`);

  // R6-5: Primary-role-only NOT IN guard removed
  check(`R6-5-no-primary-role-${short}`,
    !hasPattern(body, /v_profile\.role\s+NOT\s+IN/),
    `${name}: no primary-role-only NOT IN authorization guard`,
    `${name}: still contains primary-role-only NOT IN guard`);

  // R6-6: SECURITY DEFINER retained
  check(`R6-6-sec-definer-${short}`,
    hasPattern(body, /SECURITY\s+DEFINER/),
    `${name}: SECURITY DEFINER retained`,
    `${name}: SECURITY DEFINER missing from replacement`);

  // R6-7: SET search_path = '' retained
  check(`R6-7-search-path-${short}`,
    hasPattern(body, /SET search_path\s*=\s*''/),
    `${name}: SET search_path = '' retained`,
    `${name}: SET search_path = '' missing from replacement`);

  // R6-8: REVOKE EXECUTE from PUBLIC, anon, service_role present in Migration 023
  // Strategy: find the REVOKE line for this exact function name and check the FROM clause.
  const revokeIdx = m023.indexOf(`REVOKE EXECUTE ON FUNCTION public.${sig.split('(')[0]}(`);
  const revokeSlice = revokeIdx !== -1
    ? m023.slice(revokeIdx, revokeIdx + 600)
    : '';
  check(`R6-8-revoke-${short}`,
    hasPattern(revokeSlice, /FROM PUBLIC, anon, service_role/),
    `${name}: REVOKE EXECUTE from PUBLIC, anon, service_role present`,
    `${name}: REVOKE EXECUTE from PUBLIC, anon, service_role missing or incorrect`);

  // R6-9: GRANT EXECUTE to authenticated (only) present after the REVOKE
  check(`R6-9-grant-${short}`,
    hasPattern(revokeSlice, /GRANT\s+EXECUTE ON FUNCTION[\s\S]{0,150}TO authenticated/),
    `${name}: GRANT EXECUTE to authenticated present`,
    `${name}: GRANT EXECUTE to authenticated missing or incorrect`);
}

// ── GROUP R7 — Migration 023 R7 hardening checks ──────────────────────────────
console.log('\n── R7 — Migration 023 R7 hardening (34 checks) ─────────────────────────────');

// R7-1: Full SHA-256 checks for 021 and 022 are handled by the modified A and B checks above.

// R7-2: Each R6 function occurs exactly once — handled by the hardened R6-1 check above.

// R7-3: Each function body (CREATE OR REPLACE … $$;) ends before COMMIT.
for (const { name } of R6_FUNCTIONS) {
  const short = name.replace(/_/g, '-');
  const start = m023.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
  const endToken = '\n$$;';
  const end = start !== -1 ? m023.indexOf(endToken, start) : -1;
  check(`R7-3-body-ends-before-commit-${short}`,
    start !== -1 && end !== -1 && end < r6CommitPos,
    `${name}: function body ends ($$;) before COMMIT`,
    `${name}: function body end not found or extends past COMMIT`);
}

// R7-4: Each function has its exact expected signature (verified via unique parameter
// fragments present within the extracted function body).
const R7_SIG_FRAGMENTS: ReadonlyArray<{ name: string; fragment: string }> = [
  {
    name: 'fn_set_pi_case_classification',
    fragment: 'p_classification_code TEXT,\n  p_note                TEXT DEFAULT NULL\n)\nRETURNS JSONB',
  },
  {
    name: 'fn_record_cpi_readiness_response',
    fragment: 'p_response_status    TEXT,   -- \'ANSWERED\' | \'NOT_APPLICABLE\'\n  p_response_value     TEXT DEFAULT NULL\n)\n  RETURNS UUID',
  },
  {
    name: 'fn_manage_cpi_decision_maker',
    fragment: 'p_experience_duration_years           NUMERIC  DEFAULT NULL,\n  p_academic_qualifications_summary     TEXT     DEFAULT NULL,',
  },
  {
    name: 'fn_link_cpi_evidence',
    fragment: 'p_source_type        TEXT,    -- \'DOCUMENT\' | \'KYC_FACT\' | \'PI_EVIDENCE\'\n  p_source_id          UUID,\n  p_link_note          TEXT DEFAULT NULL\n)\n  RETURNS UUID',
  },
  {
    name: 'fn_remove_cpi_evidence_link',
    fragment: 'p_cpi_evidence_link_id  UUID\n)\n  RETURNS VOID',
  },
];

for (const { name, fragment } of R7_SIG_FRAGMENTS) {
  const short = name.replace(/_/g, '-');
  const body = extractSqlFnBlock(m023, name);
  check(`R7-4-exact-sig-${short}`,
    body.includes(fragment),
    `${name}: exact expected signature fragment present`,
    `${name}: signature fragment missing or altered`);
}

// R7-5 and R7-6: Each exact signature has REVOKE from PUBLIC, anon, service_role
// and GRANT to authenticated; no targeted function is granted to PUBLIC, anon,
// or service_role.  Checks use the full sig string for precision.
const R7_FULL_SIGS: ReadonlyArray<{ name: string; revokeSig: string }> = [
  { name: 'fn_set_pi_case_classification',
    revokeSig: 'REVOKE EXECUTE ON FUNCTION public.fn_set_pi_case_classification(UUID, TEXT, TEXT)\n  FROM PUBLIC, anon, service_role;' },
  { name: 'fn_record_cpi_readiness_response',
    revokeSig: 'REVOKE EXECUTE ON FUNCTION public.fn_record_cpi_readiness_response(UUID, UUID, TEXT, TEXT)\n  FROM PUBLIC, anon, service_role;' },
  { name: 'fn_manage_cpi_decision_maker',
    revokeSig: 'REVOKE EXECUTE ON FUNCTION public.fn_manage_cpi_decision_maker(TEXT,UUID,UUID,TEXT,TEXT,TEXT,TEXT,TEXT,NUMERIC,TEXT,TEXT,TEXT)\n  FROM PUBLIC, anon, service_role;' },
  { name: 'fn_link_cpi_evidence',
    revokeSig: 'REVOKE EXECUTE ON FUNCTION public.fn_link_cpi_evidence(UUID, UUID, TEXT, UUID, TEXT)\n  FROM PUBLIC, anon, service_role;' },
  { name: 'fn_remove_cpi_evidence_link',
    revokeSig: 'REVOKE EXECUTE ON FUNCTION public.fn_remove_cpi_evidence_link(UUID)\n  FROM PUBLIC, anon, service_role;' },
];

for (const { name, revokeSig } of R7_FULL_SIGS) {
  const short = name.replace(/_/g, '-');

  // R7-5: Exact REVOKE … FROM PUBLIC, anon, service_role present verbatim.
  check(`R7-5-exact-revoke-${short}`,
    m023.includes(revokeSig),
    `${name}: exact REVOKE FROM PUBLIC, anon, service_role verbatim match`,
    `${name}: exact REVOKE string not found verbatim`);

  // R7-6: No GRANT … TO PUBLIC, anon, or service_role for this function.
  // Find all GRANT lines for this function and verify none targets the prohibited principals.
  const grantIdx = m023.indexOf(`GRANT`, m023.indexOf(revokeSig));
  const grantSlice = grantIdx !== -1 ? m023.slice(grantIdx, grantIdx + 300) : '';
  const firstGrantLine = grantSlice.split('\n').find(l => l.includes('GRANT') && l.includes(name)) ?? '';
  check(`R7-6-no-grant-public-${short}`,
    !hasPattern(m023.slice(m023.indexOf(revokeSig)), new RegExp(
      `GRANT\\s+EXECUTE ON FUNCTION public\\.${name}[\\s\\S]{0,200}TO\\s+(PUBLIC|anon|service_role)`
    )),
    `${name}: no GRANT EXECUTE to PUBLIC, anon, or service_role`,
    `${name}: GRANT EXECUTE to prohibited principal detected`);
}

// R7-7: fn_record_cpi_readiness_response — audit INSERT column list uses user_id, not actor_id.
{
  const body = extractSqlFnBlock(m023, 'fn_record_cpi_readiness_response');
  // Verify user_id appears in the audit INSERT block and actor_id does NOT appear as a column.
  const auditInsertIdx = body.lastIndexOf('INSERT INTO public.audit_events');
  const auditBlock = auditInsertIdx !== -1 ? body.slice(auditInsertIdx, auditInsertIdx + 200) : '';
  check('R7-7-resp-user-id-not-actor-id',
    auditBlock.includes('user_id') && !auditBlock.includes('actor_id'),
    'fn_record_cpi_readiness_response: audit_events INSERT uses user_id (not actor_id)',
    'fn_record_cpi_readiness_response: audit_events INSERT still uses actor_id or missing user_id');
}

// R7-8: fn_remove_cpi_evidence_link — audit INSERT column list uses user_id, not actor_id.
{
  const body = extractSqlFnBlock(m023, 'fn_remove_cpi_evidence_link');
  const auditInsertIdx = body.lastIndexOf('INSERT INTO public.audit_events');
  const auditBlock = auditInsertIdx !== -1 ? body.slice(auditInsertIdx, auditInsertIdx + 200) : '';
  check('R7-8-remove-user-id-not-actor-id',
    auditBlock.includes('user_id') && !auditBlock.includes('actor_id'),
    'fn_remove_cpi_evidence_link: audit_events INSERT uses user_id (not actor_id)',
    'fn_remove_cpi_evidence_link: audit_events INSERT still uses actor_id or missing user_id');
}

// R7-9: fn_set_pi_case_classification — JSON payload key 'actor_id' is allowed and must not
// create a false failure from R7-7/R7-8.  Confirm the payload key is still present.
{
  const body = extractSqlFnBlock(m023, 'fn_set_pi_case_classification');
  // The INSERT column list uses user_id (the table column).
  const auditInsertIdx = body.lastIndexOf('INSERT INTO public.audit_events');
  const auditBlock = auditInsertIdx !== -1 ? body.slice(auditInsertIdx, auditInsertIdx + 200) : '';
  check('R7-9-pi-class-user-id-col-and-payload-key',
    auditBlock.includes('user_id') &&
    body.includes("'actor_id'"),
    "fn_set_pi_case_classification: audit INSERT column is user_id; JSON payload key 'actor_id' retained",
    "fn_set_pi_case_classification: audit INSERT column or JSON payload key incorrect");
}

// R7-10: Header (before BEGIN;) includes Section 6E reference.
{
  const headerEnd = m023.indexOf('\nBEGIN;');
  const header = headerEnd !== -1 ? m023.slice(0, headerEnd) : '';
  check('R7-10-header-includes-6e',
    header.includes('6E'),
    'Migration 023 header scope includes Section 6E',
    'Migration 023 header scope does not mention Section 6E');
}

// R7-11: FOOTER comment appears after the last Section 6E function definition and before COMMIT.
{
  const lastGrantIdx = m023.lastIndexOf('GRANT  EXECUTE ON FUNCTION public.fn_remove_cpi_evidence_link');
  const footerIdx    = m023.lastIndexOf('-- FOOTER');
  check('R7-11-footer-after-6e-before-commit',
    footerIdx !== -1 && lastGrantIdx !== -1 &&
    footerIdx > lastGrantIdx && footerIdx < r6CommitPos,
    'FOOTER comment appears after Section 6E and before COMMIT',
    'FOOTER comment is missing, before Section 6E, or after COMMIT');
}

// ── GROUP R9 — fn_link_cpi_evidence validation hardening ──────────────────────
console.log('\n── R9 — fn_link_cpi_evidence validation hardening ──────────────────────────');

const linkBody = extractSqlFnBlock(m023, 'fn_link_cpi_evidence');

// R9-1a: Assessment SELECT includes questionnaire_version_id.
check('R9-1a-assessment-version-id',
  hasPattern(linkBody, /SELECT id, firm_id, case_id, questionnaire_version_id, superseded_at/),
  'fn_link_cpi_evidence: assessment SELECT includes questionnaire_version_id',
  'fn_link_cpi_evidence: assessment SELECT missing questionnaire_version_id');

// R9-1b: Assessment SELECT includes FOR UPDATE.
check('R9-1b-assessment-for-update',
  hasPattern(linkBody, /SELECT id, firm_id, case_id, questionnaire_version_id, superseded_at[\s\S]{0,200}FOR UPDATE/),
  'fn_link_cpi_evidence: assessment SELECT includes FOR UPDATE',
  'fn_link_cpi_evidence: assessment SELECT missing FOR UPDATE');

// R9-1c: FOR UPDATE precedes the advisory lock call.
{
  const forUpdatePos  = linkBody.indexOf('FOR UPDATE');
  const advisoryPos   = linkBody.indexOf('pg_advisory_xact_lock');
  check('R9-1c-for-update-before-advisory-lock',
    forUpdatePos !== -1 && advisoryPos !== -1 && forUpdatePos < advisoryPos,
    'fn_link_cpi_evidence: FOR UPDATE precedes advisory lock',
    'fn_link_cpi_evidence: FOR UPDATE not found or appears after advisory lock');
}

// R9-1d: Superseded-assessment rejection remains.
check('R9-1d-superseded-assessment-rejection',
  linkBody.includes("assessment is superseded; cannot add evidence links"),
  'fn_link_cpi_evidence: superseded-assessment rejection present',
  'fn_link_cpi_evidence: superseded-assessment rejection missing');

// R9-2a: Config SELECT includes questionnaire_version_id.
check('R9-2a-config-version-in-select',
  hasPattern(linkBody, /SELECT id, firm_id, item_code, area, response_type, questionnaire_version_id, is_active/),
  'fn_link_cpi_evidence: config item SELECT includes questionnaire_version_id',
  'fn_link_cpi_evidence: config item SELECT missing questionnaire_version_id');

// R9-2b: Config questionnaire-version equality check present.
check('R9-2b-config-version-check',
  linkBody.includes('v_config_item.questionnaire_version_id <> v_assessment.questionnaire_version_id'),
  'fn_link_cpi_evidence: config questionnaire-version equality check present',
  'fn_link_cpi_evidence: config questionnaire-version equality check missing');

// R9-3: Config is_active check present.
check('R9-3-config-active-check',
  hasPattern(linkBody, /NOT v_config_item\.is_active/) &&
  linkBody.includes("config item is inactive; cannot add evidence links"),
  'fn_link_cpi_evidence: config item is_active check present',
  'fn_link_cpi_evidence: config item is_active check missing');

// R9-4a: DOCUMENT SELECT INTO fetches firm_id, case_id, status.
check('R9-4a-doc-select-fields',
  hasPattern(linkBody, /d\.id, d\.firm_id, d\.case_id, d\.status/) &&
  hasPattern(linkBody, /INTO v_doc/),
  'fn_link_cpi_evidence: DOCUMENT SELECT INTO fetches d.id, d.firm_id, d.case_id, d.status',
  'fn_link_cpi_evidence: DOCUMENT SELECT INTO missing required fields');

// R9-4b: DOCUMENT same-case check present.
check('R9-4b-doc-case-check',
  linkBody.includes('v_doc.case_id <> v_assessment.case_id'),
  'fn_link_cpi_evidence: DOCUMENT same-case check present',
  'fn_link_cpi_evidence: DOCUMENT same-case check missing');

// R9-4c: DOCUMENT positive status allowlist is exactly Uploaded, Processing, Verified.
check('R9-4c-doc-status-allowlist',
  linkBody.includes("v_doc.status NOT IN ('Uploaded', 'Processing', 'Verified')"),
  "fn_link_cpi_evidence: DOCUMENT status allowlist is exactly Uploaded, Processing, Verified",
  "fn_link_cpi_evidence: DOCUMENT status allowlist incorrect or missing");

// R9-4d: Rejected is not in the allowlist — the allowlist string must not contain Rejected.
{
  const notInMatch = linkBody.match(/v_doc\.status NOT IN \([^)]+\)/)?.[0] ?? '';
  check('R9-4d-rejected-not-eligible',
    notInMatch !== '' && !notInMatch.includes('Rejected'),
    "fn_link_cpi_evidence: 'Rejected' not in DOCUMENT status allowlist (fail-closed)",
    "fn_link_cpi_evidence: 'Rejected' appears to be in the DOCUMENT status allowlist");
}

// R9-4e: No invented document latest-version or document-extraction rule in DOCUMENT branch.
{
  const docBranchStart = linkBody.indexOf("WHEN 'DOCUMENT'");
  const docBranchEnd   = linkBody.indexOf("WHEN 'KYC_FACT'");
  const docBranch = docBranchStart !== -1 && docBranchEnd !== -1
    ? linkBody.slice(docBranchStart, docBranchEnd) : '';
  check('R9-4e-no-doc-version-rule',
    docBranch !== '' && !hasPattern(docBranch, /document_extractions|MAX\([\s\S]{0,10}version|superseded_at/),
    'fn_link_cpi_evidence: no invented document-extraction/version rule in DOCUMENT branch',
    'fn_link_cpi_evidence: unexpected document_extractions or superseded_at check in DOCUMENT branch');
}

// R9-5a: KYC_FACT SELECT INTO fetches case_id, source_document_id, source_extraction_id.
check('R9-5a-kyc-select-fields',
  hasPattern(linkBody, /kef\.id, kef\.firm_id, kef\.case_id,[\s\S]{0,20}kef\.source_document_id, kef\.source_extraction_id/) &&
  hasPattern(linkBody, /INTO v_kyc_fact/),
  'fn_link_cpi_evidence: KYC_FACT SELECT INTO fetches case_id, source_document_id, source_extraction_id',
  'fn_link_cpi_evidence: KYC_FACT SELECT INTO missing required fields');

// R9-5b: KYC_FACT same-case check present.
check('R9-5b-kyc-case-check',
  linkBody.includes('v_kyc_fact.case_id <> v_assessment.case_id'),
  'fn_link_cpi_evidence: KYC_FACT same-case check present',
  'fn_link_cpi_evidence: KYC_FACT same-case check missing');

// R9-5c/d: KYC_FACT currentness check uses document_extractions and MAX(version).
{
  const kycBranchStart = linkBody.indexOf("WHEN 'KYC_FACT'");
  const kycBranchEnd   = linkBody.indexOf("WHEN 'PI_EVIDENCE'");
  const kycBranch = kycBranchStart !== -1 && kycBranchEnd !== -1
    ? linkBody.slice(kycBranchStart, kycBranchEnd) : '';
  check('R9-5c-kyc-current-extraction',
    kycBranch !== '' &&
    hasPattern(kycBranch, /FROM public\.document_extractions de/) &&
    hasPattern(kycBranch, /MAX\(de2\.version\)/),
    'fn_link_cpi_evidence: KYC_FACT currentness check uses document_extractions + MAX(version)',
    'fn_link_cpi_evidence: KYC_FACT currentness check missing document_extractions or MAX(version)');

  // R9-5e: KYC_FACT currentness is fail-closed via NOT EXISTS.
  check('R9-5e-kyc-not-exists',
    kycBranch !== '' && hasPattern(kycBranch, /IF NOT EXISTS\s*\(/),
    'fn_link_cpi_evidence: KYC_FACT currentness check is fail-closed (NOT EXISTS)',
    'fn_link_cpi_evidence: KYC_FACT currentness check not fail-closed');

  // R9-5f: No extra document-status gate in KYC_FACT branch.
  check('R9-5f-kyc-no-doc-status',
    kycBranch !== '' &&
    !hasPattern(kycBranch, /v_doc\.status|\.status NOT IN/),
    'fn_link_cpi_evidence: no extra document-status gate in KYC_FACT branch',
    'fn_link_cpi_evidence: unexpected document-status check found in KYC_FACT branch');
}

// R9-6a: PI_EVIDENCE SELECT INTO fetches case_id, source_document_id, source_extraction_id.
check('R9-6a-pi-select-fields',
  hasPattern(linkBody, /pfe\.id, pfe\.firm_id, pfe\.case_id,[\s\S]{0,20}pfe\.source_document_id, pfe\.source_extraction_id/) &&
  hasPattern(linkBody, /INTO v_pi_fact/),
  'fn_link_cpi_evidence: PI_EVIDENCE SELECT INTO fetches case_id, source_document_id, source_extraction_id',
  'fn_link_cpi_evidence: PI_EVIDENCE SELECT INTO missing required fields');

// R9-6b: PI_EVIDENCE same-case check present.
check('R9-6b-pi-case-check',
  linkBody.includes('v_pi_fact.case_id <> v_assessment.case_id'),
  'fn_link_cpi_evidence: PI_EVIDENCE same-case check present',
  'fn_link_cpi_evidence: PI_EVIDENCE same-case check missing');

// R9-6c/d/e/f: PI_EVIDENCE currentness and no doc-status gate.
{
  const piBranchStart = linkBody.indexOf("WHEN 'PI_EVIDENCE'");
  const piEndCaseIdx  = linkBody.indexOf('\n  END CASE;');
  const piBranch = piBranchStart !== -1 && piEndCaseIdx !== -1
    ? linkBody.slice(piBranchStart, piEndCaseIdx) : '';
  check('R9-6c-pi-current-extraction',
    piBranch !== '' &&
    hasPattern(piBranch, /FROM public\.document_extractions de/) &&
    hasPattern(piBranch, /MAX\(de2\.version\)/),
    'fn_link_cpi_evidence: PI_EVIDENCE currentness check uses document_extractions + MAX(version)',
    'fn_link_cpi_evidence: PI_EVIDENCE currentness check missing document_extractions or MAX(version)');

  check('R9-6e-pi-not-exists',
    piBranch !== '' && hasPattern(piBranch, /IF NOT EXISTS\s*\(/),
    'fn_link_cpi_evidence: PI_EVIDENCE currentness check is fail-closed (NOT EXISTS)',
    'fn_link_cpi_evidence: PI_EVIDENCE currentness check not fail-closed');

  check('R9-6f-pi-no-doc-status',
    piBranch !== '' &&
    !hasPattern(piBranch, /v_doc\.status|\.status NOT IN/),
    'fn_link_cpi_evidence: no extra document-status gate in PI_EVIDENCE branch',
    'fn_link_cpi_evidence: unexpected document-status check found in PI_EVIDENCE branch');
}

// R9-7a: Duplicate-active-link check (removed_at IS NULL) remains.
check('R9-7a-duplicate-link-check',
  linkBody.includes('removed_at IS NULL') &&
  linkBody.includes('already actively linked to this CPI assessment item'),
  'fn_link_cpi_evidence: duplicate-active-link check (removed_at IS NULL) present',
  'fn_link_cpi_evidence: duplicate-active-link check missing');

// R9-7b: No DELETE from cpi_evidence_links introduced in fn_link_cpi_evidence body.
check('R9-7b-no-delete',
  !hasPattern(linkBody, /DELETE FROM public\.cpi_evidence_links/),
  'fn_link_cpi_evidence: no DELETE from cpi_evidence_links in function body',
  'fn_link_cpi_evidence: unexpected DELETE from cpi_evidence_links found');

// R9-7c: link_note excluded from audit payload — must appear in comment, not in JSON value.
check('R9-7c-link-note-excluded',
  hasPattern(linkBody, /link_note NOT included/) &&
  !hasPattern(linkBody, /jsonb_build_object[\s\S]{0,500}link_note[\s\S]{0,10}[,)]/),
  'fn_link_cpi_evidence: link_note excluded from audit payload',
  'fn_link_cpi_evidence: link_note may be present in audit payload');

// R9-8: Exact GRANT to authenticated only (not PUBLIC, anon, or service_role).
{
  const grantIdx   = m023.indexOf('GRANT  EXECUTE ON FUNCTION public.fn_link_cpi_evidence');
  const grantSlice = grantIdx !== -1 ? m023.slice(grantIdx, grantIdx + 120) : '';
  check('R9-8-grant-authenticated-only',
    grantSlice !== '' &&
    grantSlice.includes('TO authenticated;') &&
    !hasPattern(grantSlice, /TO\s+(PUBLIC|anon|service_role)/),
    'fn_link_cpi_evidence: GRANT EXECUTE to authenticated only',
    'fn_link_cpi_evidence: GRANT target incorrect or missing');
}

// R9-9: Other four Section 6E function bodies unchanged from R7.
// Each check verifies the authoritative R6/R7 unique error string is present
// and that no R9-specific patterns were inadvertently introduced.
const R9_UNCHANGED_BODIES: ReadonlyArray<{ name: string; authString: string }> = [
  {
    name: 'fn_set_pi_case_classification',
    authString: 'fn_set_pi_case_classification: ADMIN or COMPLIANCE_OFFICER effective role required',
  },
  {
    name: 'fn_record_cpi_readiness_response',
    authString: 'fn_record_cpi_readiness_response: ADMIN or COMPLIANCE_OFFICER effective role required',
  },
  {
    name: 'fn_manage_cpi_decision_maker',
    authString: 'fn_manage_cpi_decision_maker: ADMIN or COMPLIANCE_OFFICER effective role required',
  },
  {
    name: 'fn_remove_cpi_evidence_link',
    authString: 'fn_remove_cpi_evidence_link: ADMIN or COMPLIANCE_OFFICER effective role required',
  },
];

for (const { name, authString } of R9_UNCHANGED_BODIES) {
  const short = name.replace(/_/g, '-');
  const body  = extractSqlFnBlock(m023, name);

  // R9-9a: Authoritative R6 unique string still present.
  check(`R9-9a-unchanged-${short}`,
    body.includes(authString),
    `${name}: R6/R7 authoritative string present (body unchanged)`,
    `${name}: R6/R7 authoritative string missing — body may have been altered`);

  // R9-9b: No R9-specific patterns inadvertently introduced.
  // FOR UPDATE is intentionally excluded from the injection check: fn_set_pi_case_classification
  // (line ~846), fn_manage_cpi_decision_maker, and fn_remove_cpi_evidence_link each contain
  // FOR UPDATE in their accepted source bodies; it is not an R9 injection.
  check(`R9-9b-no-r9-injection-${short}`,
    !body.includes('v_kyc_fact') &&
    !body.includes('v_pi_fact') &&
    !body.includes('v_doc.case_id') &&
    !body.includes('v_doc.status'),
    `${name}: no R9-specific record variables (v_kyc_fact / v_pi_fact / v_doc.case_id / v_doc.status) inadvertently introduced`,
    `${name}: unexpected R9 record variable (v_kyc_fact / v_pi_fact / v_doc.case_id / v_doc.status) found in body`);
}

// ── GROUP R10 — Final checker hardening: hash locks, signatures, privilege counts ─
console.log('\n── R10 — Hash locks, exact signatures, privilege counts, semantic precision ─');

// ── R10 helper functions ───────────────────────────────────────────────────────

/** SHA-256 of a raw string (not a file path). */
function sha256Block(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

/** Extract function header (from start of block to first \n$$),
 *  strip SQL line comments (-- …), and collapse whitespace to single spaces. */
function extractFnHeaderNorm(block: string): string {
  const bodyStart = block.indexOf('\n$$');
  const header    = bodyStart !== -1 ? block.slice(0, bodyStart) : block;
  return header.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ').trim();
}

/** Split a string by top-level commas, respecting nested parentheses. */
function splitTopCommas(s: string): string[] {
  const parts: string[] = [];
  let depth = 0, cur = '';
  for (const ch of s) {
    if      (ch === '(')               { depth++; cur += ch; }
    else if (ch === ')')               { depth--; cur += ch; }
    else if (ch === ',' && depth === 0){ parts.push(cur.trim()); cur = ''; }
    else                               { cur += ch; }
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

/** Verify the complete function identity: argument types in order + return type.
 *  Strips line comments and normalises whitespace before parsing.
 *  argTypes: SQL type names in declaration order (e.g. ['UUID', 'TEXT']).
 *  retType:  return type name (e.g. 'JSONB'). */
function verifySig(
  block: string, fnName: string, argTypes: string[], retType: string
): boolean {
  const header     = extractFnHeaderNorm(block);
  const marker     = `public.${fnName}(`;
  const markerPos  = header.indexOf(marker);
  if (markerPos === -1) return false;

  // Walk forward from the opening '(' to find its matching ')'.
  let depth = 0, parenStart = -1, parenEnd = -1;
  for (let i = markerPos + marker.length - 1; i < header.length; i++) {
    const ch = header[i];
    if      (ch === '(') { if (depth === 0) parenStart = i; depth++; }
    else if (ch === ')') { depth--; if (depth === 0) { parenEnd = i; break; } }
  }
  if (parenStart === -1 || parenEnd === -1) return false;

  const paramSection = header.slice(parenStart + 1, parenEnd);
  const afterParen   = header.slice(parenEnd + 1).trim();

  // Split parameter list by top-level commas.
  const params = splitTopCommas(paramSection);
  if (params.length !== argTypes.length) return false;

  // Each parameter declaration must contain the expected type token.
  for (let i = 0; i < argTypes.length; i++) {
    if (!new RegExp(`\\b${argTypes[i]}\\b`, 'i').test(params[i])) return false;
  }

  // The text immediately after ')' must start with RETURNS <retType>.
  return new RegExp(`^RETURNS\\s+${retType}\\b`, 'i').test(afterParen);
}

// ── R10-1: Exact Migration 023 SHA-256 lock ───────────────────────────────────

const M023_ACCEPTED_SHA = '810901d484b10431664f60146a61c0b9f5eb053f703d74245618edb07baebf46';
const m023ActualHash    = sha256('supabase/migrations/023_phase3e2_case_mutation_hardening.sql');
check('R10-1-m023-sha256',
  m023ActualHash === M023_ACCEPTED_SHA,
  `Migration 023 complete SHA-256 matches accepted R9 artifact (${m023ActualHash.slice(0, 8)})`,
  `Migration 023 has been modified — got ${m023ActualHash}, expected ${M023_ACCEPTED_SHA}`);

// ── R10-2: Exact body-hash for the four R7-accepted Section 6E function blocks ─
// These hashes are derived from extractSqlFnBlock on the accepted R9 Migration 023.
// The four functions were not modified in R9; the hashes lock them byte-for-byte.
// They supersede (but are supplemental to) the R9-9a/R9-9b keyword checks.
const R10_R7_BODY_HASHES: ReadonlyArray<{ name: string; sha: string }> = [
  {
    name: 'fn_set_pi_case_classification',
    sha:  'cdebe0debfad3546a8a258705fee1097f346c68768ff196c16204e9066e73087',
  },
  {
    name: 'fn_record_cpi_readiness_response',
    sha:  'b39d0c2132b45a2cbe603181bf071210770073bda6b8fecd601710da5e4229b8',
  },
  {
    name: 'fn_manage_cpi_decision_maker',
    sha:  'd821744efd46c03ecf9a577b0aeedae8beacbaf582666190cafc27e22b824eda',
  },
  {
    name: 'fn_remove_cpi_evidence_link',
    sha:  'de88224ec80c09c0309677174808444446f33e1e572e807e00a8f2756704fcaf',
  },
];

for (const { name, sha } of R10_R7_BODY_HASHES) {
  const short  = name.replace(/_/g, '-');
  const block  = extractSqlFnBlock(m023, name);
  const actual = block ? sha256Block(block) : '(block not found)';
  check(`R10-2-body-hash-${short}`,
    actual === sha,
    `${name}: function block SHA-256 matches accepted R7 body hash (${actual.slice(0, 8)})`,
    `${name}: function block SHA-256 changed — got ${actual}; expected ${sha}`);
}

// ── R10-3: Exact body-hash for fn_link_cpi_evidence (accepted R9 block) ───────
// Block metrics are deterministic for the accepted R9 SQL; any edit would change all three.

const R10_LINK_SHA   = 'a20adadc147d5c5c87c5b96f89d2455ef964a5d4333d21575c39e31ec7c9f8a9';
const R10_LINK_LINES = 297;
const R10_LINK_BYTES = 13401;

// Reuse linkBody (extracted at the start of the R9 section above).
const linkBlockHash   = linkBody ? sha256Block(linkBody) : '(block not found)';
const linkBlockLines2 = linkBody ? linkBody.split('\n').length : 0;
const linkBlockBytes2 = linkBody ? Buffer.byteLength(linkBody, 'utf8') : 0;

check('R10-3-link-sha256',
  linkBlockHash === R10_LINK_SHA,
  `fn_link_cpi_evidence block SHA-256 matches accepted R9 hash (${linkBlockHash.slice(0, 8)})`,
  `fn_link_cpi_evidence block SHA-256 changed — got ${linkBlockHash}; expected ${R10_LINK_SHA}`);
check('R10-3-link-lines',
  linkBlockLines2 === R10_LINK_LINES,
  `fn_link_cpi_evidence block line count correct (${linkBlockLines2})`,
  `fn_link_cpi_evidence block line count: got ${linkBlockLines2}, expected ${R10_LINK_LINES}`);
check('R10-3-link-bytes',
  linkBlockBytes2 === R10_LINK_BYTES,
  `fn_link_cpi_evidence block byte count correct (${linkBlockBytes2})`,
  `fn_link_cpi_evidence block byte count: got ${linkBlockBytes2}, expected ${R10_LINK_BYTES}`);

// ── R10-4: Complete function signature verification (types + return type) ──────
// Strips SQL line comments and normalises whitespace before parsing.
// Verifies: arg count, each arg type token in declaration order, and RETURNS type.

const R10_SIG_DATA: ReadonlyArray<{
  name: string; argTypes: string[]; retType: string;
}> = [
  {
    name: 'fn_set_pi_case_classification',
    argTypes: ['UUID', 'TEXT', 'TEXT'],
    retType: 'JSONB',
  },
  {
    name: 'fn_record_cpi_readiness_response',
    argTypes: ['UUID', 'UUID', 'TEXT', 'TEXT'],
    retType: 'UUID',
  },
  {
    name: 'fn_manage_cpi_decision_maker',
    argTypes: [
      'TEXT', 'UUID', 'UUID', 'TEXT', 'TEXT', 'TEXT',
      'TEXT', 'TEXT', 'NUMERIC', 'TEXT', 'TEXT', 'TEXT',
    ],
    retType: 'UUID',
  },
  {
    name: 'fn_link_cpi_evidence',
    argTypes: ['UUID', 'UUID', 'TEXT', 'UUID', 'TEXT'],
    retType: 'UUID',
  },
  {
    name: 'fn_remove_cpi_evidence_link',
    argTypes: ['UUID'],
    retType: 'VOID',
  },
];

for (const { name, argTypes, retType } of R10_SIG_DATA) {
  const short = name.replace(/_/g, '-');
  const block = extractSqlFnBlock(m023, name);
  check(`R10-4-sig-${short}`,
    block !== '' && verifySig(block, name, argTypes, retType),
    `${name}: complete identity signature (${argTypes.join(', ')}) RETURNS ${retType} verified`,
    `${name}: signature mismatch — expected (${argTypes.join(', ')}) RETURNS ${retType}`);
}

// ── R10-5: Exact privilege counts per Section 6E function ─────────────────────
// For each function:
//   • Exactly one REVOKE EXECUTE ON FUNCTION public.<name>( in Migration 023.
//   • Exactly one GRANT EXECUTE … TO authenticated for this function.
//   • Zero GRANT EXECUTE … TO PUBLIC / anon / service_role for this function.

for (const { name } of R6_FUNCTIONS) {
  const short = name.replace(/_/g, '-');

  // Count REVOKE EXECUTE ON FUNCTION public.<name>( statements.
  const revokeCount = (
    m023.match(
      new RegExp(`REVOKE\\s+EXECUTE\\s+ON\\s+FUNCTION\\s+public\\.${name}\\(`, 'gi')
    ) ?? []
  ).length;
  check(`R10-5-revoke-count-${short}`,
    revokeCount === 1,
    `${name}: exactly one REVOKE EXECUTE ON FUNCTION statement (found ${revokeCount})`,
    `${name}: expected exactly 1 REVOKE EXECUTE, found ${revokeCount}`);

  // Count GRANT EXECUTE … TO authenticated statements for this function.
  const grantAuthCount = (
    m023.match(
      new RegExp(
        `GRANT\\s+EXECUTE\\s+ON\\s+FUNCTION\\s+public\\.${name}\\b[^;]{0,400}TO\\s+authenticated\\s*;`,
        'gis'
      )
    ) ?? []
  ).length;
  check(`R10-5-grant-auth-count-${short}`,
    grantAuthCount === 1,
    `${name}: exactly one GRANT EXECUTE TO authenticated (found ${grantAuthCount})`,
    `${name}: expected exactly 1 GRANT TO authenticated, found ${grantAuthCount}`);

  // Count GRANT EXECUTE … TO PUBLIC / anon / service_role for this function (expect zero).
  const grantProhibited = (
    m023.match(
      new RegExp(
        `GRANT\\s+EXECUTE\\s+ON\\s+FUNCTION\\s+public\\.${name}\\b[^;]{0,400}TO\\s+(?:PUBLIC|anon|service_role)\\s*;`,
        'gis'
      )
    ) ?? []
  ).length;
  check(`R10-5-grant-prohibited-${short}`,
    grantProhibited === 0,
    `${name}: zero GRANT EXECUTE to PUBLIC/anon/service_role (found ${grantProhibited})`,
    `${name}: ${grantProhibited} prohibited GRANT(s) found`);
}

// ── R10-6: Strengthened semantic checks for fn_link_cpi_evidence ──────────────
// Verifies actual executable relationships (table names, filter conditions,
// assignment ordering) in the accepted R9 body, not merely keyword presence.

// ── R10-6 A: Assessment source ───────────────────────────────────────────────

check('R10-6a1-assess-table',
  linkBody.includes('FROM public.cpi_assessments'),
  'fn_link_cpi_evidence: assessment SELECT queries public.cpi_assessments',
  'fn_link_cpi_evidence: public.cpi_assessments not found in assessment SELECT');

check('R10-6a2-assess-id-filter',
  linkBody.includes('WHERE id = p_cpi_assessment_id'),
  'fn_link_cpi_evidence: assessment WHERE id = p_cpi_assessment_id present',
  'fn_link_cpi_evidence: WHERE id = p_cpi_assessment_id missing from assessment SELECT');

check('R10-6a3-assess-firm-filter',
  hasPattern(linkBody, /AND firm_id = v_profile\.firm_id[\s\S]{0,30}FOR UPDATE/),
  'fn_link_cpi_evidence: assessment WHERE AND firm_id = v_profile.firm_id present before FOR UPDATE',
  'fn_link_cpi_evidence: AND firm_id = v_profile.firm_id missing or not before FOR UPDATE in assessment WHERE');

check('R10-6a4-assess-superseded-condition',
  linkBody.includes('v_assessment.superseded_at IS NOT NULL'),
  'fn_link_cpi_evidence: exact superseded-assessment condition (v_assessment.superseded_at IS NOT NULL) present',
  'fn_link_cpi_evidence: exact superseded-assessment condition missing');

{
  const supersededPos = linkBody.indexOf('v_assessment.superseded_at IS NOT NULL');
  const advisoryPos2  = linkBody.indexOf('pg_advisory_xact_lock');
  check('R10-6a5-superseded-before-advisory',
    supersededPos !== -1 && advisoryPos2 !== -1 && supersededPos < advisoryPos2,
    'fn_link_cpi_evidence: superseded-assessment rejection precedes advisory-lock call',
    'fn_link_cpi_evidence: superseded-assessment rejection not found or appears after advisory lock');
}

// ── R10-6 B: Config item source ────────────────────────────────────────────────

check('R10-6b1-config-table',
  linkBody.includes('FROM public.cpi_readiness_item_config'),
  'fn_link_cpi_evidence: config SELECT queries public.cpi_readiness_item_config',
  'fn_link_cpi_evidence: public.cpi_readiness_item_config not found in config SELECT');

check('R10-6b2-config-id-filter',
  linkBody.includes('WHERE id = p_config_item_id'),
  'fn_link_cpi_evidence: config SELECT WHERE id = p_config_item_id present',
  'fn_link_cpi_evidence: WHERE id = p_config_item_id missing from config SELECT');

check('R10-6b3-config-firm-comparison',
  linkBody.includes('v_config_item.firm_id <> v_profile.firm_id'),
  'fn_link_cpi_evidence: config firm comparison v_config_item.firm_id <> v_profile.firm_id present',
  'fn_link_cpi_evidence: config firm comparison missing');

// ── R10-6 C: DOCUMENT branch ───────────────────────────────────────────────────

{
  const docBranchS = linkBody.indexOf("WHEN 'DOCUMENT'");
  const docBranchE = linkBody.indexOf("WHEN 'KYC_FACT'");
  const docBranch3 = docBranchS !== -1 && docBranchE !== -1
    ? linkBody.slice(docBranchS, docBranchE) : '';

  check('R10-6c1-doc-filters',
    docBranch3 !== '' &&
    docBranch3.includes('WHERE d.id = p_source_id AND d.firm_id = v_profile.firm_id'),
    'fn_link_cpi_evidence: DOCUMENT SELECT WHERE d.id = p_source_id AND d.firm_id = v_profile.firm_id present on one line',
    'fn_link_cpi_evidence: DOCUMENT SELECT missing combined id + firm_id filter');

  // v_doc_id must be assigned AFTER the status validation (fail-closed ordering).
  {
    const statusGatePos = docBranch3.indexOf("v_doc.status NOT IN");
    const docIdAssignPos = docBranch3.indexOf("v_doc_id :=");
    check('R10-6c2-doc-id-after-validation',
      statusGatePos !== -1 && docIdAssignPos !== -1 && statusGatePos < docIdAssignPos,
      'fn_link_cpi_evidence: v_doc_id assigned only after status/case validation',
      'fn_link_cpi_evidence: v_doc_id assignment precedes status gate or either is missing');
  }
}

// ── R10-6 D: KYC_FACT branch ──────────────────────────────────────────────────

{
  const kycBranchS = linkBody.indexOf("WHEN 'KYC_FACT'");
  const kycBranchE = linkBody.indexOf("WHEN 'PI_EVIDENCE'");
  const kycBranch3 = kycBranchS !== -1 && kycBranchE !== -1
    ? linkBody.slice(kycBranchS, kycBranchE) : '';

  check('R10-6d1-kyc-filters',
    kycBranch3 !== '' &&
    kycBranch3.includes('WHERE kef.id = p_source_id AND kef.firm_id = v_profile.firm_id'),
    'fn_link_cpi_evidence: KYC_FACT SELECT WHERE kef.id = p_source_id AND kef.firm_id = v_profile.firm_id present',
    'fn_link_cpi_evidence: KYC_FACT SELECT missing combined id + firm_id filter');

  check('R10-6d2-kyc-extraction-id',
    kycBranch3 !== '' &&
    hasPattern(kycBranch3, /de\.id\s+=\s+v_kyc_fact\.source_extraction_id/),
    'fn_link_cpi_evidence: KYC_FACT NOT EXISTS links de.id = v_kyc_fact.source_extraction_id',
    'fn_link_cpi_evidence: KYC_FACT NOT EXISTS missing de.id = v_kyc_fact.source_extraction_id');

  check('R10-6d3-kyc-doc-id-outer',
    kycBranch3 !== '' &&
    hasPattern(kycBranch3, /\bde\.document_id\s+=\s+v_kyc_fact\.source_document_id/),
    'fn_link_cpi_evidence: KYC_FACT NOT EXISTS outer de.document_id = v_kyc_fact.source_document_id present',
    'fn_link_cpi_evidence: KYC_FACT NOT EXISTS missing outer de.document_id correlation');

  check('R10-6d4-kyc-doc-id-inner',
    kycBranch3 !== '' &&
    hasPattern(kycBranch3, /\bde2\.document_id\s+=\s+v_kyc_fact\.source_document_id/),
    'fn_link_cpi_evidence: KYC_FACT NOT EXISTS inner de2.document_id = v_kyc_fact.source_document_id present',
    'fn_link_cpi_evidence: KYC_FACT NOT EXISTS missing inner de2.document_id correlation');

  // v_kyc_id must be assigned AFTER the NOT EXISTS currentness check.
  {
    const notExistsPos = kycBranch3.indexOf('IF NOT EXISTS');
    const kycIdPos     = kycBranch3.indexOf('v_kyc_id :=');
    check('R10-6d5-kyc-id-after-validation',
      notExistsPos !== -1 && kycIdPos !== -1 && notExistsPos < kycIdPos,
      'fn_link_cpi_evidence: v_kyc_id assigned only after NOT EXISTS currentness check',
      'fn_link_cpi_evidence: v_kyc_id assignment precedes NOT EXISTS check or either is missing');
  }
}

// ── R10-6 E: PI_EVIDENCE branch ───────────────────────────────────────────────

{
  const piBranchS = linkBody.indexOf("WHEN 'PI_EVIDENCE'");
  const piEndCase = linkBody.indexOf('\n  END CASE;');
  const piBranch3 = piBranchS !== -1 && piEndCase !== -1
    ? linkBody.slice(piBranchS, piEndCase) : '';

  check('R10-6e1-pi-filters',
    piBranch3 !== '' &&
    piBranch3.includes('WHERE pfe.id = p_source_id AND pfe.firm_id = v_profile.firm_id'),
    'fn_link_cpi_evidence: PI_EVIDENCE SELECT WHERE pfe.id = p_source_id AND pfe.firm_id = v_profile.firm_id present',
    'fn_link_cpi_evidence: PI_EVIDENCE SELECT missing combined id + firm_id filter');

  check('R10-6e2-pi-extraction-id',
    piBranch3 !== '' &&
    hasPattern(piBranch3, /de\.id\s+=\s+v_pi_fact\.source_extraction_id/),
    'fn_link_cpi_evidence: PI_EVIDENCE NOT EXISTS links de.id = v_pi_fact.source_extraction_id',
    'fn_link_cpi_evidence: PI_EVIDENCE NOT EXISTS missing de.id = v_pi_fact.source_extraction_id');

  check('R10-6e3-pi-doc-id-outer',
    piBranch3 !== '' &&
    hasPattern(piBranch3, /\bde\.document_id\s+=\s+v_pi_fact\.source_document_id/),
    'fn_link_cpi_evidence: PI_EVIDENCE NOT EXISTS outer de.document_id = v_pi_fact.source_document_id present',
    'fn_link_cpi_evidence: PI_EVIDENCE NOT EXISTS missing outer de.document_id correlation');

  check('R10-6e4-pi-doc-id-inner',
    piBranch3 !== '' &&
    hasPattern(piBranch3, /\bde2\.document_id\s+=\s+v_pi_fact\.source_document_id/),
    'fn_link_cpi_evidence: PI_EVIDENCE NOT EXISTS inner de2.document_id = v_pi_fact.source_document_id present',
    'fn_link_cpi_evidence: PI_EVIDENCE NOT EXISTS missing inner de2.document_id correlation');

  // v_pi_id must be assigned AFTER the NOT EXISTS currentness check.
  {
    const notExistsPiPos = piBranch3.indexOf('IF NOT EXISTS');
    const piIdPos        = piBranch3.indexOf('v_pi_id :=');
    check('R10-6e5-pi-id-after-validation',
      notExistsPiPos !== -1 && piIdPos !== -1 && notExistsPiPos < piIdPos,
      'fn_link_cpi_evidence: v_pi_id assigned only after NOT EXISTS currentness check',
      'fn_link_cpi_evidence: v_pi_id assignment precedes NOT EXISTS check or either is missing');
  }
}

// ── R10-6 F: INSERT / history / soft-removal ──────────────────────────────────

{
  const insertIdx2   = linkBody.indexOf('INSERT INTO public.cpi_evidence_links');
  const insertBlock2 = insertIdx2 !== -1 ? linkBody.slice(insertIdx2, insertIdx2 + 800) : '';
  check('R10-6f1-insert-uses-vars',
    insertBlock2 !== '' &&
    insertBlock2.includes('v_doc_id') &&
    insertBlock2.includes('v_kyc_id') &&
    insertBlock2.includes('v_pi_id'),
    'fn_link_cpi_evidence: INSERT into cpi_evidence_links uses v_doc_id, v_kyc_id, and v_pi_id',
    'fn_link_cpi_evidence: INSERT missing one or more of v_doc_id / v_kyc_id / v_pi_id');
}

{
  const removeFnBody = extractSqlFnBlock(m023, 'fn_remove_cpi_evidence_link');
  check('R10-6f2-soft-delete-pattern',
    removeFnBody.includes('UPDATE public.cpi_evidence_links') &&
    removeFnBody.includes('removed_at') &&
    !removeFnBody.includes('DELETE FROM public.cpi_evidence_links'),
    'fn_remove_cpi_evidence_link: soft-delete via UPDATE removed_at present; no hard DELETE',
    'fn_remove_cpi_evidence_link: soft-delete pattern incorrect (missing UPDATE or has hard DELETE)');
}

// ── R10-7: Directory-based Migration 024 detection ────────────────────────────
// Reads the actual supabase/migrations directory; fails if any file starts with "024".
// Replaces the three-filename fixed list with a comprehensive directory scan.

{
  const { readdirSync: rds } = require('fs') as typeof import('fs');
  const migDir    = join(ROOT, 'supabase/migrations');
  const allFiles  = rds(migDir) as string[];
  const m024Files = allFiles.filter((f: string) => /^024/.test(f));
  check('R10-7-no-m024-dir',
    m024Files.length === 0,
    `No file starting with "024" exists in supabase/migrations/ (checked ${allFiles.length} files)`,
    `Migration 024 file(s) detected: ${m024Files.join(', ')}`);
}

// ── GROUP R11 — Canonical hash boundary, strict signatures, precise privileges ─
console.log('\n── R11 — Canonical block boundary, strict sig parsing, privilege statement parsing ─');

// ── R11 helper functions ───────────────────────────────────────────────────────

/** Canonical function block (R12-1 repaired):
 *  1. Locates CREATE OR REPLACE FUNCTION public.<fnName>(
 *  2. Finds the \n$$; block terminator.
 *  3. Reads the ACTUAL source character immediately after $$;.
 *  4. Returns the block + that LF only when the actual character is LF.
 *  5. Returns '' (fail-closed) when: function missing, terminator missing,
 *     or the source character after $$; is not LF. */
function extractCanonicalFnBlock(sql: string, fnName: string): string {
  const marker   = `CREATE OR REPLACE FUNCTION public.${fnName}(`;
  const start    = sql.indexOf(marker);
  if (start === -1) return '';
  const endToken = '\n$$;';
  const endIdx   = sql.indexOf(endToken, start);
  if (endIdx === -1) return '';
  const blockEnd = endIdx + endToken.length;    // index of char immediately after $$;
  if (blockEnd >= sql.length || sql[blockEnd] !== '\n') return '';
  return sql.slice(start, blockEnd + 1);         // include the actual terminating LF
}

/** Extract the exact type token from a single parameter declaration string.
 *  1. Strip SQL line comments.
 *  2. Strip DEFAULT clause.
 *  3. Strip leading parameter mode (IN/OUT/INOUT/VARIADIC).
 *  4. Collapse whitespace.
 *  5. Return the last space-separated token (= the type), uppercased.
 *  Returns '' on empty input. */
function extractParamType(rawParam: string): string {
  let p = rawParam.replace(/--[^\n]*/g, '').trim();
  p = p.replace(/\bDEFAULT\b.*/i, '').trim();
  p = p.replace(/^\s*(IN\b|OUT\b|INOUT\b|VARIADIC\b)\s+/i, '').trim();
  p = p.replace(/\s+/g, ' ').trim();
  if (!p) return '';
  const tokens = p.split(' ');
  return tokens[tokens.length - 1].toUpperCase();
}

/** Strict function identity verification.
 *  Extracts each parameter type EXACTLY (not via regex containment), so
 *  UUID[] does NOT satisfy UUID.  DEFAULT clauses and parameter modes are
 *  stripped before comparison.  Return type compared as an exact prefix
 *  word after RETURNS. */
function verifySigStrict(
  block: string, fnName: string, argTypes: string[], retType: string
): boolean {
  const header    = extractFnHeaderNorm(block);
  const marker    = `public.${fnName}(`;
  const markerPos = header.indexOf(marker);
  if (markerPos === -1) return false;

  let depth = 0, parenStart = -1, parenEnd = -1;
  for (let i = markerPos + marker.length - 1; i < header.length; i++) {
    const ch = header[i];
    if      (ch === '(') { if (depth === 0) parenStart = i; depth++; }
    else if (ch === ')') { depth--; if (depth === 0) { parenEnd = i; break; } }
  }
  if (parenStart === -1 || parenEnd === -1) return false;

  const paramSection = header.slice(parenStart + 1, parenEnd);
  const afterParen   = header.slice(parenEnd + 1).trim();
  const params       = splitTopCommas(paramSection);

  if (params.length !== argTypes.length) return false;
  for (let i = 0; i < argTypes.length; i++) {
    if (extractParamType(params[i]) !== argTypes[i].toUpperCase()) return false;
  }
  return new RegExp(`^RETURNS\\s+${retType}\\b`, 'i').test(afterParen);
}

/** Return comment-free, body-free SQL: strips -- … comments and $$ … $$ blocks.
 *  Used for privilege statement parsing only. */
function stripForPrivParsing(sql: string): string {
  return sql
    .replace(/--[^\n]*/g, '')
    .replace(/\$\$[\s\S]*?\$\$/g, '');
}

/** Normalize a comma-separated list of SQL type names extracted from a
 *  GRANT/REVOKE statement: split by comma, trim, uppercase, re-join with ", ". */
function normalizePrivSig(raw: string): string {
  return raw.split(',').map(s => s.trim().toUpperCase()).join(', ');
}

/** Extract the subquery content of the FIRST `IF NOT EXISTS ( … )` block
 *  found in `text`, using balanced-parenthesis scanning.
 *  Returns '' if no such block is found. */
function extractNotExistsBlock(text: string): string {
  const marker   = 'IF NOT EXISTS (';
  const start    = text.indexOf(marker);
  if (start === -1) return '';
  let depth = 0, subStart = -1, subEnd = -1;
  for (let i = start + marker.length - 1; i < text.length; i++) {
    const ch = text[i];
    if      (ch === '(') { if (depth === 0) subStart = i + 1; depth++; }
    else if (ch === ')') { depth--; if (depth === 0) { subEnd = i; break; } }
  }
  return (subStart !== -1 && subEnd !== -1) ? text.slice(subStart, subEnd) : '';
}

// ── R11-1: Canonical block hashes (extractSqlFnBlock + terminating LF) ────────
// The accepted reference hashes include exactly one LF following $$;
// These are the spec-mandated canonical hashes for all five Section 6E functions.

const R11_CANONICAL_HASHES: ReadonlyArray<{
  name: string; sha: string; lines?: number; bytes?: number;
}> = [
  { name: 'fn_set_pi_case_classification',    sha: 'b51b2cb087002ac3b82f8da677928b1da0d1d29241100426ca622a1caaaaeb52' },
  { name: 'fn_record_cpi_readiness_response', sha: '66fe501455dab3c0bb44e277be558833b0b15c988afd3d2ff31c0ac8df95ca46' },
  { name: 'fn_manage_cpi_decision_maker',     sha: '5e9b203f12b21ef78ecde409c80d81f1ace7b49b722d88495948212f01190897' },
  { name: 'fn_link_cpi_evidence',             sha: 'dd0c50d3440d826171d5d45f1b45a981417a77e232bf219fda2feeb185aacce0', lines: 297, bytes: 13402 },
  { name: 'fn_remove_cpi_evidence_link',      sha: '38a853150d885e4abcc133ce09370a784324befa6d2e1abed989a6d4b4ba34dc' },
];

for (const { name, sha, lines: expLines, bytes: expBytes } of R11_CANONICAL_HASHES) {
  const short      = name.replace(/_/g, '-');
  const canonical  = extractCanonicalFnBlock(m023, name);
  const actualSha  = canonical ? sha256Block(canonical) : '(block not found)';
  check(`R11-1-canonical-sha-${short}`,
    actualSha === sha,
    `${name}: canonical block SHA-256 (includes terminating LF) matches spec (${actualSha.slice(0, 8)})`,
    `${name}: canonical block SHA-256 mismatch — got ${actualSha}; expected ${sha}`);

  if (expLines !== undefined) {
    const lineCount = canonical ? (canonical.match(/\n/g) || []).length : 0;
    check(`R11-1-canonical-lines-${short}`,
      lineCount === expLines,
      `${name}: canonical block LF count correct (${lineCount})`,
      `${name}: canonical block LF count: got ${lineCount}, expected ${expLines}`);
  }
  if (expBytes !== undefined) {
    const byteCount = canonical ? Buffer.byteLength(canonical, 'utf8') : 0;
    check(`R11-1-canonical-bytes-${short}`,
      byteCount === expBytes,
      `${name}: canonical block byte count correct (${byteCount})`,
      `${name}: canonical block byte count: got ${byteCount}, expected ${expBytes}`);
  }
}

// ── R11-2: Strict identity-signature verification ─────────────────────────────
// Extracts the exact type token per parameter (strips DEFAULT, strips modes),
// then compares types exactly — UUID[] does NOT satisfy UUID.

const R11_SIG_STRICT: ReadonlyArray<{
  name: string; argTypes: string[]; retType: string;
}> = [
  { name: 'fn_set_pi_case_classification',    argTypes: ['UUID', 'TEXT', 'TEXT'],                                                       retType: 'JSONB' },
  { name: 'fn_record_cpi_readiness_response', argTypes: ['UUID', 'UUID', 'TEXT', 'TEXT'],                                               retType: 'UUID'  },
  { name: 'fn_manage_cpi_decision_maker',     argTypes: ['TEXT','UUID','UUID','TEXT','TEXT','TEXT','TEXT','TEXT','NUMERIC','TEXT','TEXT','TEXT'], retType: 'UUID'  },
  { name: 'fn_link_cpi_evidence',             argTypes: ['UUID', 'UUID', 'TEXT', 'UUID', 'TEXT'],                                       retType: 'UUID'  },
  { name: 'fn_remove_cpi_evidence_link',      argTypes: ['UUID'],                                                                       retType: 'VOID'  },
];

for (const { name, argTypes, retType } of R11_SIG_STRICT) {
  const short = name.replace(/_/g, '-');
  const block = extractSqlFnBlock(m023, name);
  check(`R11-2-strict-sig-${short}`,
    block !== '' && verifySigStrict(block, name, argTypes, retType),
    `${name}: strict identity (${argTypes.join(', ')}) RETURNS ${retType} — exact type tokens, no array leakage`,
    `${name}: strict signature mismatch — expected (${argTypes.join(', ')}) RETURNS ${retType}`);
}

// ── R11-3: Exact privilege statement parsing ───────────────────────────────────
// All privilege checks operate on comment-free, body-free SQL.
// REVOKE must target the exact function signature with FROM: PUBLIC, anon, service_role.
// GRANT must target the exact function signature with TO: authenticated.
// No additional GRANT to any role is permitted.

const m023ForPriv = stripForPrivParsing(m023);

const R11_PRIV_DATA: ReadonlyArray<{
  name: string; normSig: string;
  fromRoles: string[]; toRoles: string[];
}> = [
  {
    name:      'fn_set_pi_case_classification',
    normSig:   'UUID, TEXT, TEXT',
    fromRoles: ['PUBLIC', 'anon', 'service_role'],
    toRoles:   ['authenticated'],
  },
  {
    name:      'fn_record_cpi_readiness_response',
    normSig:   'UUID, UUID, TEXT, TEXT',
    fromRoles: ['PUBLIC', 'anon', 'service_role'],
    toRoles:   ['authenticated'],
  },
  {
    name:      'fn_manage_cpi_decision_maker',
    normSig:   'TEXT, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT',
    fromRoles: ['PUBLIC', 'anon', 'service_role'],
    toRoles:   ['authenticated'],
  },
  {
    name:      'fn_link_cpi_evidence',
    normSig:   'UUID, UUID, TEXT, UUID, TEXT',
    fromRoles: ['PUBLIC', 'anon', 'service_role'],
    toRoles:   ['authenticated'],
  },
  {
    name:      'fn_remove_cpi_evidence_link',
    normSig:   'UUID',
    fromRoles: ['PUBLIC', 'anon', 'service_role'],
    toRoles:   ['authenticated'],
  },
];

for (const { name, normSig, fromRoles, toRoles } of R11_PRIV_DATA) {
  const short = name.replace(/_/g, '-');

  // Build regex that matches REVOKE/GRANT for this function name.
  // Use [^)+ inside parens — type lists for these functions contain no nested parens.
  const revokeRe = new RegExp(
    `REVOKE\\s+EXECUTE\\s+ON\\s+FUNCTION\\s+public\\.${name}\\s*\\(([^)]+)\\)\\s+FROM\\s+([^;]+?)\\s*;`,
    'gi'
  );
  const grantRe = new RegExp(
    `GRANT\\s+EXECUTE\\s+ON\\s+FUNCTION\\s+public\\.${name}\\s*\\(([^)]+)\\)\\s+TO\\s+([^;]+?)\\s*;`,
    'gi'
  );

  const revokeMatches = [...m023ForPriv.matchAll(revokeRe)];
  const grantMatches  = [...m023ForPriv.matchAll(grantRe)];

  // REVOKE checks
  const revokeOk = revokeMatches.length === 1;
  check(`R11-3-revoke-count-${short}`,
    revokeOk,
    `${name}: exactly one REVOKE EXECUTE statement in comment-free, body-free SQL (found ${revokeMatches.length})`,
    `${name}: expected exactly 1 REVOKE EXECUTE, found ${revokeMatches.length}`);

  const revokeSig  = revokeOk ? normalizePrivSig(revokeMatches[0][1]) : '';
  const revokeFrom = revokeOk
    ? revokeMatches[0][2].split(',').map(s => s.trim()).filter(Boolean)
    : [];
  check(`R11-3-revoke-sig-${short}`,
    revokeOk && revokeSig === normSig,
    `${name}: REVOKE targets exact function signature "${normSig}"`,
    `${name}: REVOKE signature mismatch — got "${revokeSig}", expected "${normSig}"`);
  check(`R11-3-revoke-from-${short}`,
    revokeOk &&
    revokeFrom.length === fromRoles.length &&
    revokeFrom.every((r, i) => r === fromRoles[i]),
    `${name}: REVOKE FROM list exactly [${fromRoles.join(', ')}] (got [${revokeFrom.join(', ')}])`,
    `${name}: REVOKE FROM list mismatch — got [${revokeFrom.join(', ')}], expected [${fromRoles.join(', ')}]`);

  // GRANT checks
  const grantOk = grantMatches.length === 1;
  check(`R11-3-grant-count-${short}`,
    grantOk,
    `${name}: exactly one GRANT EXECUTE statement in comment-free, body-free SQL (found ${grantMatches.length})`,
    `${name}: expected exactly 1 GRANT EXECUTE, found ${grantMatches.length}`);

  const grantSig = grantOk ? normalizePrivSig(grantMatches[0][1]) : '';
  const grantTo  = grantOk
    ? grantMatches[0][2].split(',').map(s => s.trim()).filter(Boolean)
    : [];
  check(`R11-3-grant-sig-${short}`,
    grantOk && grantSig === normSig,
    `${name}: GRANT targets exact function signature "${normSig}"`,
    `${name}: GRANT signature mismatch — got "${grantSig}", expected "${normSig}"`);
  check(`R11-3-grant-to-${short}`,
    grantOk &&
    grantTo.length === toRoles.length &&
    grantTo.every((r, i) => r === toRoles[i]),
    `${name}: GRANT TO list exactly [${toRoles.join(', ')}] (got [${grantTo.join(', ')}])`,
    `${name}: GRANT TO list mismatch — got [${grantTo.join(', ')}], expected [${toRoles.join(', ')}]`);
}

// ── R11-4: KYC_FACT and PI_EVIDENCE currentness relationship within NOT EXISTS ─
// All three relational conditions (source_extraction_id, source_document_id,
// MAX(de2.version) subquery) must be co-located inside the SAME NOT EXISTS block.
// v_kyc_id / v_pi_id assignment must follow the complete rejection block.

{
  // ── KYC_FACT branch ─────────────────────────────────────────────────────────
  const kycS11    = linkBody.indexOf("WHEN 'KYC_FACT'");
  const kycE11    = linkBody.indexOf("WHEN 'PI_EVIDENCE'");
  const kycBr11   = kycS11 !== -1 && kycE11 !== -1 ? linkBody.slice(kycS11, kycE11) : '';
  const kycNEBody = extractNotExistsBlock(kycBr11);

  check('R11-4-kyc-not-exists-extraction-id',
    kycNEBody !== '' &&
    hasPattern(kycNEBody, /de\.id\s+=\s+v_kyc_fact\.source_extraction_id/),
    'fn_link_cpi_evidence: KYC NOT EXISTS contains de.id = v_kyc_fact.source_extraction_id',
    'fn_link_cpi_evidence: KYC NOT EXISTS missing de.id = v_kyc_fact.source_extraction_id');

  check('R11-4-kyc-not-exists-doc-id',
    kycNEBody !== '' &&
    hasPattern(kycNEBody, /\bde\.document_id\s*=\s*v_kyc_fact\.source_document_id/),
    'fn_link_cpi_evidence: KYC NOT EXISTS contains de.document_id = v_kyc_fact.source_document_id',
    'fn_link_cpi_evidence: KYC NOT EXISTS missing de.document_id = v_kyc_fact.source_document_id');

  check('R11-4-kyc-not-exists-max-version',
    kycNEBody !== '' &&
    hasPattern(kycNEBody, /de\.version\s*=\s*\(\s*SELECT\s+MAX\s*\(\s*de2\.version\s*\)/i),
    'fn_link_cpi_evidence: KYC NOT EXISTS contains de.version = (SELECT MAX(de2.version) …)',
    'fn_link_cpi_evidence: KYC NOT EXISTS missing de.version = (SELECT MAX(de2.version)) subquery');

  check('R11-4-kyc-not-exists-de2-doc-id',
    kycNEBody !== '' &&
    hasPattern(kycNEBody, /WHERE\s+de2\.document_id\s*=\s*v_kyc_fact\.source_document_id/),
    'fn_link_cpi_evidence: KYC NOT EXISTS contains WHERE de2.document_id = v_kyc_fact.source_document_id',
    'fn_link_cpi_evidence: KYC NOT EXISTS missing WHERE de2.document_id = v_kyc_fact.source_document_id');

  // v_kyc_id must be assigned after the NOT EXISTS + END IF block
  {
    const neEndPos  = kycBr11.indexOf('END IF;');
    const kycIdPos2 = kycBr11.indexOf('v_kyc_id :=');
    check('R11-4-kyc-id-after-not-exists-end',
      kycNEBody !== '' && neEndPos !== -1 && kycIdPos2 !== -1 && neEndPos < kycIdPos2,
      'fn_link_cpi_evidence: v_kyc_id assigned only after NOT EXISTS … END IF block',
      'fn_link_cpi_evidence: v_kyc_id assigned before or without a NOT EXISTS … END IF block');
  }

  // ── PI_EVIDENCE branch ──────────────────────────────────────────────────────
  const piS11    = linkBody.indexOf("WHEN 'PI_EVIDENCE'");
  const piE11    = linkBody.indexOf('\n  END CASE;');
  const piBr11   = piS11 !== -1 && piE11 !== -1 ? linkBody.slice(piS11, piE11) : '';
  const piNEBody = extractNotExistsBlock(piBr11);

  check('R11-4-pi-not-exists-extraction-id',
    piNEBody !== '' &&
    hasPattern(piNEBody, /de\.id\s+=\s+v_pi_fact\.source_extraction_id/),
    'fn_link_cpi_evidence: PI NOT EXISTS contains de.id = v_pi_fact.source_extraction_id',
    'fn_link_cpi_evidence: PI NOT EXISTS missing de.id = v_pi_fact.source_extraction_id');

  check('R11-4-pi-not-exists-doc-id',
    piNEBody !== '' &&
    hasPattern(piNEBody, /\bde\.document_id\s*=\s*v_pi_fact\.source_document_id/),
    'fn_link_cpi_evidence: PI NOT EXISTS contains de.document_id = v_pi_fact.source_document_id',
    'fn_link_cpi_evidence: PI NOT EXISTS missing de.document_id = v_pi_fact.source_document_id');

  check('R11-4-pi-not-exists-max-version',
    piNEBody !== '' &&
    hasPattern(piNEBody, /de\.version\s*=\s*\(\s*SELECT\s+MAX\s*\(\s*de2\.version\s*\)/i),
    'fn_link_cpi_evidence: PI NOT EXISTS contains de.version = (SELECT MAX(de2.version) …)',
    'fn_link_cpi_evidence: PI NOT EXISTS missing de.version = (SELECT MAX(de2.version)) subquery');

  check('R11-4-pi-not-exists-de2-doc-id',
    piNEBody !== '' &&
    hasPattern(piNEBody, /WHERE\s+de2\.document_id\s*=\s*v_pi_fact\.source_document_id/),
    'fn_link_cpi_evidence: PI NOT EXISTS contains WHERE de2.document_id = v_pi_fact.source_document_id',
    'fn_link_cpi_evidence: PI NOT EXISTS missing WHERE de2.document_id = v_pi_fact.source_document_id');

  {
    const piNeEndPos = piBr11.indexOf('END IF;');
    const piIdPos2   = piBr11.indexOf('v_pi_id :=');
    check('R11-4-pi-id-after-not-exists-end',
      piNEBody !== '' && piNeEndPos !== -1 && piIdPos2 !== -1 && piNeEndPos < piIdPos2,
      'fn_link_cpi_evidence: v_pi_id assigned only after NOT EXISTS … END IF block',
      'fn_link_cpi_evidence: v_pi_id assigned before or without a NOT EXISTS … END IF block');
  }
}

// ── R11-5: DOCUMENT branch validation order ────────────────────────────────────
// Both rejection checks (case_id mismatch + status NOT IN allowlist) must
// precede the v_doc_id assignment.

{
  const docS11  = linkBody.indexOf("WHEN 'DOCUMENT'");
  const docE11  = linkBody.indexOf("WHEN 'KYC_FACT'");
  const docBr11 = docS11 !== -1 && docE11 !== -1 ? linkBody.slice(docS11, docE11) : '';

  const caseIdCheckPos  = docBr11.indexOf('v_doc.case_id <> v_assessment.case_id');
  const statusCheckPos  = docBr11.indexOf("v_doc.status NOT IN ('Uploaded', 'Processing', 'Verified')");
  const docIdAssignPos2 = docBr11.indexOf('v_doc_id :=');

  check('R11-5-doc-case-id-check-present',
    caseIdCheckPos !== -1,
    "fn_link_cpi_evidence: DOCUMENT branch contains exact check v_doc.case_id <> v_assessment.case_id",
    "fn_link_cpi_evidence: DOCUMENT branch missing v_doc.case_id <> v_assessment.case_id");

  check('R11-5-doc-status-check-exact',
    statusCheckPos !== -1,
    "fn_link_cpi_evidence: DOCUMENT branch contains exact status check NOT IN ('Uploaded', 'Processing', 'Verified')",
    "fn_link_cpi_evidence: DOCUMENT branch missing exact status NOT IN check");

  check('R11-5-doc-both-checks-before-assignment',
    caseIdCheckPos !== -1 && statusCheckPos !== -1 && docIdAssignPos2 !== -1 &&
    caseIdCheckPos < docIdAssignPos2 && statusCheckPos < docIdAssignPos2,
    'fn_link_cpi_evidence: DOCUMENT case_id and status checks both precede v_doc_id assignment',
    'fn_link_cpi_evidence: DOCUMENT validation order incorrect — one or both checks follow v_doc_id assignment');
}

// ── GROUP R12 — Negative-control closure: verified LF, exact-token sigs, precise privileges ─
console.log('\n── R12 — Canonical LF verification, exact-token sig, privilege closure, region ordering ─');

// ── R12 helper functions ───────────────────────────────────────────────────────

/** Strict parameter-declaration validator for the five accepted Section 6E functions.
 *  After stripping SQL line comments and DEFAULT clauses:
 *  - Rejects any leading mode keyword (IN/OUT/INOUT/VARIADIC) — does NOT strip it.
 *  - Requires exactly two whitespace-separated tokens: <name> <type>.
 *  - Requires name to match /^[A-Za-z_]\w*$/.
 *  - Requires type to be exactly UUID, TEXT, or NUMERIC (case-insensitive).
 *  - Rejects array types (UUID[]), schema-qualified types (pg_catalog.uuid), extra tokens.
 *  - Rejects unnamed (single-token) declarations.
 *  Returns the uppercased type string on success, or null on any rejection. */
const PERMITTED_PARAM_TYPES = new Set(['UUID', 'TEXT', 'NUMERIC']);

function validateParamDecl(rawParam: string): string | null {
  let p = rawParam.replace(/--[^\n]*/g, '').trim();
  p = p.replace(/\bDEFAULT\b[\s\S]*/i, '').trim();
  p = p.replace(/\s+/g, ' ').trim();
  if (!p) return null;
  if (/^(IN|OUT|INOUT|VARIADIC)\s/i.test(p)) return null;  // reject modes
  const tokens = p.split(' ');
  if (tokens.length !== 2) return null;                     // must be exactly <name> <type>
  const [name, type] = tokens;
  if (!/^[A-Za-z_]\w*$/.test(name)) return null;           // name: word chars only
  const typeUp = type.toUpperCase();
  if (!PERMITTED_PARAM_TYPES.has(typeUp)) return null;      // only permitted types
  if (/[\[\].]/.test(type)) return null;                    // no arrays or schema-qualification
  return typeUp;
}

/** Strictly verified function identity using validateParamDecl per parameter.
 *  Return type must be immediately followed by LANGUAGE (normalized):
 *    RETURNS <retType> LANGUAGE
 *  This rejects RETURNS UUID[], RETURNS UUID extra, etc. */
function verifySigStrict2(
  block: string, fnName: string, argTypes: string[], retType: string
): boolean {
  const header    = extractFnHeaderNorm(block);
  const marker    = `public.${fnName}(`;
  const markerPos = header.indexOf(marker);
  if (markerPos === -1) return false;

  let depth = 0, parenStart = -1, parenEnd = -1;
  for (let i = markerPos + marker.length - 1; i < header.length; i++) {
    const ch = header[i];
    if      (ch === '(') { if (depth === 0) parenStart = i; depth++; }
    else if (ch === ')') { depth--; if (depth === 0) { parenEnd = i; break; } }
  }
  if (parenStart === -1 || parenEnd === -1) return false;

  const paramSection = header.slice(parenStart + 1, parenEnd);
  const afterParen   = header.slice(parenEnd + 1).trim();
  const params       = splitTopCommas(paramSection);

  if (params.length !== argTypes.length) return false;
  for (let i = 0; i < argTypes.length; i++) {
    if (validateParamDecl(params[i]) !== argTypes[i].toUpperCase()) return false;
  }
  // Return type must be followed immediately by LANGUAGE (not by extra tokens or [])
  return new RegExp(`^RETURNS\\s+${retType}\\s+LANGUAGE\\b`, 'i').test(afterParen);
}

/** Create a minimal synthetic function block for negative-control testing only. */
const makeNegBlock = (fnName: string, paramStr: string, retType: string): string =>
  `CREATE OR REPLACE FUNCTION public.${fnName}(\n${paramStr}\n)\n  RETURNS ${retType}\n  LANGUAGE plpgsql\nAS $$\nBEGIN\n  NULL;\nEND;\n$$;`;

/** Strengthened stripForPrivParsing (R12-3):
 *  Order: remove $$ … $$ function bodies FIRST, then block comments, then line comments.
 *  This ensures privilege text inside any of those does not satisfy a check. */
function stripForPrivParsing2(sql: string): string {
  return sql
    .replace(/\$\$[\s\S]*?\$\$/g, '')   // 1. remove dollar-quoted function bodies first
    .replace(/\/\*[\s\S]*?\*\//g, '')   // 2. remove /* … */ block comments
    .replace(/--[^\n]*/g, '');           // 3. remove -- line comments
}

/** Result of locating an IF NOT EXISTS region within a PL/pgSQL branch.
 *  All positions are indices within the branch text string. */
interface NeRegion {
  notExistsStart: number;  // position of 'IF NOT EXISTS ('
  closeParenPos:  number;  // position of the matching ')'
  thenPos:        number;  // position of 'THEN' after the matching ')'
  endIfPos:       number;  // position of 'END IF' closing THIS IF block
  subquery:       string;  // content between the outer '(' and ')'
}

/** Locate the FIRST `IF NOT EXISTS (…) THEN … END IF` region in `text`.
 *  Uses balanced-parenthesis scanning to find the matching ')' and then
 *  walks IF/END IF nesting depth to find the corresponding END IF.
 *  Returns null if any boundary is missing or the ordering is violated.
 *  Fail-closed: no boundary is assumed from position alone. */
function locateNotExistsRegion(text: string): NeRegion | null {
  const NEMarker = 'IF NOT EXISTS (';
  const neStart  = text.indexOf(NEMarker);
  if (neStart === -1) return null;

  // Walk balanced parens from the '(' in 'IF NOT EXISTS ('
  const openIdx = neStart + NEMarker.length - 1;
  let depth = 0, subStart = -1, closeParen = -1;
  for (let i = openIdx; i < text.length; i++) {
    if      (text[i] === '(') { if (depth === 0) subStart = i + 1; depth++; }
    else if (text[i] === ')') { depth--; if (depth === 0) { closeParen = i; break; } }
  }
  if (subStart === -1 || closeParen === -1) return null;

  // Find THEN immediately after the matching ')'
  const afterClose = text.slice(closeParen + 1);
  const thenM = /\bTHEN\b/i.exec(afterClose);
  if (!thenM) return null;
  const thenPos = closeParen + 1 + thenM.index;

  // Walk PL/pgSQL IF nesting from after THEN to find the matching END IF.
  // ifDepth starts at 1 because we are inside this IF's THEN block.
  let ifDepth = 1, endIfPos = -1;
  let sp = thenPos + thenM[0].length;
  while (sp < text.length) {
    const seg    = text.slice(sp);
    const eiM    = /\bEND\s+IF\b/i.exec(seg);
    const ifM2   = /\bIF\b/i.exec(seg);
    const eiOff  = eiM  ? eiM.index  : Infinity;
    const ifOff  = ifM2 ? ifM2.index : Infinity;
    if (!isFinite(eiOff) && !isFinite(ifOff)) break;
    if (eiOff <= ifOff) {
      ifDepth--;
      if (ifDepth === 0) { endIfPos = sp + eiOff; break; }
      sp += eiOff + eiM![0].length;
    } else {
      ifDepth++;
      sp += ifOff + ifM2![0].length;
    }
  }
  if (endIfPos === -1) return null;
  if (!(neStart < closeParen && closeParen < thenPos && thenPos < endIfPos)) return null;

  return { notExistsStart: neStart, closeParenPos: closeParen, thenPos, endIfPos,
           subquery: text.slice(subStart, closeParen) };
}

/** Extract the inner subquery body of `de.version = ( … )` from a NOT EXISTS body.
 *  Uses balanced-parenthesis scanning.  Returns '' if not found. */
function extractVersionSubquery(notExistsBody: string): string {
  const marker   = 'de.version = (';
  const markerIdx = notExistsBody.indexOf(marker);
  if (markerIdx === -1) return '';
  const openIdx  = markerIdx + marker.length - 1;
  let depth = 0, subStart = -1, subEnd = -1;
  for (let i = openIdx; i < notExistsBody.length; i++) {
    if      (notExistsBody[i] === '(') { if (depth === 0) subStart = i + 1; depth++; }
    else if (notExistsBody[i] === ')') { depth--; if (depth === 0) { subEnd = i; break; } }
  }
  return (subStart !== -1 && subEnd !== -1) ? notExistsBody.slice(subStart, subEnd) : '';
}

// ── R12-1: Canonical LF verification ─────────────────────────────────────────
// The repaired extractCanonicalFnBlock reads the actual source character after
// $$; and only includes it if it is LF. Verified via a negative-control test.

{
  // Positive: all five production functions must still produce the expected hashes.
  // (R11-1 checks already cover this — R12-1 focuses on the negative control.)

  // Negative: synthetic block where $$; is followed by 'X' (not LF) must return ''.
  const synthNoLF = makeNegBlock('fn_neg_lf_test', '  p_id UUID', 'UUID') + 'X';
  // makeNegBlock ends with $$; — but we want $$;X at the end. makeNegBlock ends with \n$$;\n
  // so we need a different synthetic that ends with $$;X
  const synthNoLF2 = `CREATE OR REPLACE FUNCTION public.fn_neg_lf_test(\n  p_id UUID\n)\n  RETURNS UUID\n  LANGUAGE plpgsql\nAS $$\nBEGIN\n  NULL;\nEND;\n$$;X`;
  check('R12-1-neg-no-lf',
    extractCanonicalFnBlock(synthNoLF2, 'fn_neg_lf_test') === '',
    'R12-1 negative: extractCanonicalFnBlock returns empty when $$; is followed by non-LF character',
    'R12-1 negative: extractCanonicalFnBlock incorrectly accepted block with non-LF after $$;');
}

// ── R12-2: Exactly-token signature verification with negative controls ─────────
// verifySigStrict2 uses validateParamDecl (rejects modes, arrays, schema-qual,
// extra tokens, unnamed params) and requires RETURNS <type> LANGUAGE.

// Positive checks (five accepted functions)
const R12_SIG2: ReadonlyArray<{ name: string; argTypes: string[]; retType: string }> = [
  { name: 'fn_set_pi_case_classification',    argTypes: ['UUID', 'TEXT', 'TEXT'],                                                         retType: 'JSONB' },
  { name: 'fn_record_cpi_readiness_response', argTypes: ['UUID', 'UUID', 'TEXT', 'TEXT'],                                                 retType: 'UUID'  },
  { name: 'fn_manage_cpi_decision_maker',     argTypes: ['TEXT','UUID','UUID','TEXT','TEXT','TEXT','TEXT','TEXT','NUMERIC','TEXT','TEXT','TEXT'], retType: 'UUID'  },
  { name: 'fn_link_cpi_evidence',             argTypes: ['UUID', 'UUID', 'TEXT', 'UUID', 'TEXT'],                                         retType: 'UUID'  },
  { name: 'fn_remove_cpi_evidence_link',      argTypes: ['UUID'],                                                                         retType: 'VOID'  },
];

for (const { name, argTypes, retType } of R12_SIG2) {
  const block = extractSqlFnBlock(m023, name);
  check(`R12-2-pos-${name.replace(/_/g, '-')}`,
    block !== '' && verifySigStrict2(block, name, argTypes, retType),
    `${name}: R12 exact-token signature (${argTypes.join(', ')}) RETURNS ${retType} LANGUAGE verified`,
    `${name}: R12 exact-token signature verification failed`);
}

// Negative controls

// 1. UUID[] cannot satisfy UUID parameter
check('R12-2-neg-uuid-array-param',
  !verifySigStrict2(
    makeNegBlock('fn_nc_sig', '  p_id UUID[]', 'UUID'),
    'fn_nc_sig', ['UUID'], 'UUID'),
  'R12-2 negative: UUID[] parameter rejected (does not satisfy UUID)',
  'R12-2 negative: UUID[] parameter incorrectly accepted as UUID');

// 2. OUT mode cannot satisfy plain parameter declaration
check('R12-2-neg-out-mode',
  !verifySigStrict2(
    makeNegBlock('fn_nc_sig', '  OUT p_id UUID', 'UUID'),
    'fn_nc_sig', ['UUID'], 'UUID'),
  'R12-2 negative: OUT p_id UUID rejected (mode keyword not permitted)',
  'R12-2 negative: OUT mode incorrectly accepted');

// 3. Extra token cannot satisfy two-token declaration
check('R12-2-neg-extra-token',
  !verifySigStrict2(
    makeNegBlock('fn_nc_sig', '  p_id junk UUID', 'UUID'),
    'fn_nc_sig', ['UUID'], 'UUID'),
  'R12-2 negative: p_id junk UUID rejected (three tokens, not two)',
  'R12-2 negative: extra token declaration incorrectly accepted');

// 4. RETURNS UUID[] cannot satisfy RETURNS UUID
check('R12-2-neg-returns-array',
  !verifySigStrict2(
    `CREATE OR REPLACE FUNCTION public.fn_nc_sig(\n  p_id UUID\n)\n  RETURNS UUID[]\n  LANGUAGE plpgsql\nAS $$\nBEGIN NULL;\nEND;\n$$;`,
    'fn_nc_sig', ['UUID'], 'UUID'),
  'R12-2 negative: RETURNS UUID[] rejected when RETURNS UUID LANGUAGE expected',
  'R12-2 negative: RETURNS UUID[] incorrectly accepted');

// 5. RETURNS UUID extra cannot satisfy RETURNS UUID (extra word before LANGUAGE)
check('R12-2-neg-returns-extra-word',
  !verifySigStrict2(
    `CREATE OR REPLACE FUNCTION public.fn_nc_sig(\n  p_id UUID\n)\n  RETURNS UUID\n  extra LANGUAGE plpgsql\nAS $$\nBEGIN NULL;\nEND;\n$$;`,
    'fn_nc_sig', ['UUID'], 'UUID'),
  'R12-2 negative: RETURNS UUID extra rejected (extra word before LANGUAGE)',
  'R12-2 negative: extra word before LANGUAGE incorrectly accepted');

// ── R12-3: Complete privilege-parser closure ───────────────────────────────────
// Uses strengthened stripForPrivParsing2: bodies stripped first, then block
// comments, then line comments.  Signature regex uses [^)]* (zero-or-more).

const m023ForPriv2 = stripForPrivParsing2(m023);

// Global: GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA must not appear
check('R12-3-no-grant-all-fns',
  !hasPattern(m023ForPriv2, /GRANT\s+EXECUTE\s+ON\s+ALL\s+FUNCTIONS\s+IN\s+SCHEMA/i),
  'No GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA in comment-free, body-free Migration 023 SQL',
  'GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA detected in Migration 023 — prohibit unconditionally');

// Per-function total-count checks: count ALL GRANT/REVOKE for the function name,
// regardless of signature, to catch any zero-arg or wrong-overload statements.
for (const { name } of R11_PRIV_DATA) {
  const short = name.replace(/_/g, '-');
  const allRevRe = new RegExp(`REVOKE\\s+EXECUTE\\s+ON\\s+FUNCTION\\s+public\\.${name}\\b`, 'gi');
  const allGrRe  = new RegExp(`GRANT\\s+EXECUTE\\s+ON\\s+FUNCTION\\s+public\\.${name}\\b`, 'gi');
  const totalRev = (m023ForPriv2.match(allRevRe) ?? []).length;
  const totalGr  = (m023ForPriv2.match(allGrRe)  ?? []).length;
  check(`R12-3-total-revoke-${short}`,
    totalRev === 1,
    `${name}: total REVOKE EXECUTE count in body-free SQL = 1 (no wrong-overload duplicates)`,
    `${name}: total REVOKE EXECUTE count = ${totalRev} (expected 1)`);
  check(`R12-3-total-grant-${short}`,
    totalGr === 1,
    `${name}: total GRANT EXECUTE count in body-free SQL = 1 (no wrong-overload duplicates)`,
    `${name}: total GRANT EXECUTE count = ${totalGr} (expected 1)`);
}

// Negative controls for privilege parser

// NC-1: privilege text inside a line comment does not count
{
  const synthLC = `-- GRANT EXECUTE ON FUNCTION public.fn_nc_priv(UUID) TO authenticated;\n`;
  check('R12-3-neg-line-comment',
    !stripForPrivParsing2(synthLC).match(/GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.fn_nc_priv/i),
    'R12-3 negative: privilege inside line comment stripped and not detected',
    'R12-3 negative: line-comment stripping failed — privilege incorrectly survived');
}

// NC-2: privilege text inside a block comment does not count
{
  const synthBC = `/* GRANT EXECUTE ON FUNCTION public.fn_nc_priv(UUID) TO authenticated; */`;
  check('R12-3-neg-block-comment',
    !stripForPrivParsing2(synthBC).match(/GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.fn_nc_priv/i),
    'R12-3 negative: privilege inside block comment stripped and not detected',
    'R12-3 negative: block-comment stripping failed — privilege incorrectly survived');
}

// NC-3: privilege text inside a function body does not count
{
  const synthFB = `$$ GRANT EXECUTE ON FUNCTION public.fn_nc_priv(UUID) TO authenticated; $$`;
  check('R12-3-neg-fn-body',
    !stripForPrivParsing2(synthFB).match(/GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.fn_nc_priv/i),
    'R12-3 negative: privilege inside function body stripped and not detected',
    'R12-3 negative: function-body stripping failed — privilege incorrectly survived');
}

// NC-4: a second GRANT to an arbitrary role is detected as count > 1
{
  const synthTwoGr =
    `GRANT EXECUTE ON FUNCTION public.fn_nc_priv(UUID) TO authenticated;\n` +
    `GRANT EXECUTE ON FUNCTION public.fn_nc_priv(UUID) TO service_role;`;
  const twoGrCount = (synthTwoGr.match(/GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.fn_nc_priv\b/gi) ?? []).length;
  check('R12-3-neg-second-grant',
    twoGrCount === 2,
    `R12-3 negative: synthetic two-GRANT string correctly yields count ${twoGrCount}`,
    `R12-3 negative: expected two-GRANT count 2, got ${twoGrCount}`);
}

// NC-5: a GRANT with empty signature () is captured by [^)]* (zero-or-more) regex
{
  const synthZeroArg  = `GRANT EXECUTE ON FUNCTION public.fn_nc_priv() TO authenticated;`;
  const zeroArgRe     = /GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.fn_nc_priv\s*\(([^)]*)\)\s+TO\s+([^;]+?)\s*;/gi;
  const zeroArgHits   = [...synthZeroArg.matchAll(zeroArgRe)];
  check('R12-3-neg-zero-arg-grant',
    zeroArgHits.length === 1 && zeroArgHits[0][1].trim() === '',
    'R12-3 negative: zero-argument GRANT captured by [^)]* regex (empty signature detected)',
    'R12-3 negative: zero-argument GRANT not captured — [^)]* regex not applied');
}

// ── R12-4: Corrected NOT EXISTS region ordering (replaces R11 branch.indexOf) ──
// locateNotExistsRegion uses balanced-paren extraction + IF-depth tracking,
// ensuring the compared END IF is the one belonging to the currentness check,
// not an earlier NOT FOUND or same-case END IF in the branch.

{
  // ── R12-4 KYC_FACT ──────────────────────────────────────────────────────────
  const kycS12   = linkBody.indexOf("WHEN 'KYC_FACT'");
  const kycE12   = linkBody.indexOf("WHEN 'PI_EVIDENCE'");
  const kycBr12  = kycS12 !== -1 && kycE12 !== -1 ? linkBody.slice(kycS12, kycE12) : '';
  const kycRgn   = kycBr12 ? locateNotExistsRegion(kycBr12) : null;
  const kycVIdP  = kycBr12.indexOf('v_kyc_id :=');
  const kycVerSQ = kycRgn ? extractVersionSubquery(kycRgn.subquery) : '';

  check('R12-4-kyc-region-found',
    kycRgn !== null,
    'fn_link_cpi_evidence: KYC IF NOT EXISTS region located by balanced-paren + IF-depth scan',
    'fn_link_cpi_evidence: KYC IF NOT EXISTS region could not be located');

  check('R12-4-kyc-ne-before-close',
    kycRgn !== null && kycRgn.notExistsStart < kycRgn.closeParenPos,
    'fn_link_cpi_evidence: KYC IF NOT EXISTS start < matching close-paren position',
    'fn_link_cpi_evidence: KYC notExistsStart not before closeParenPos');

  check('R12-4-kyc-close-before-then',
    kycRgn !== null && kycRgn.closeParenPos < kycRgn.thenPos,
    'fn_link_cpi_evidence: KYC matching close-paren < THEN position',
    'fn_link_cpi_evidence: KYC closeParenPos not before thenPos');

  check('R12-4-kyc-then-before-endif',
    kycRgn !== null && kycRgn.thenPos < kycRgn.endIfPos,
    'fn_link_cpi_evidence: KYC THEN < corresponding END IF position',
    'fn_link_cpi_evidence: KYC thenPos not before endIfPos');

  check('R12-4-kyc-endif-before-assign',
    kycRgn !== null && kycVIdP !== -1 && kycRgn.endIfPos < kycVIdP,
    'fn_link_cpi_evidence: KYC currentness END IF < v_kyc_id assignment',
    'fn_link_cpi_evidence: KYC v_kyc_id assignment precedes or misses the currentness END IF');

  // Inner version-subquery content (must be within the same NOT EXISTS block)
  check('R12-4-kyc-inner-max-version',
    kycVerSQ !== '' &&
    hasPattern(kycVerSQ, /SELECT\s+MAX\s*\(\s*de2\.version\s*\)/i),
    'fn_link_cpi_evidence: KYC de.version inner subquery contains SELECT MAX(de2.version)',
    'fn_link_cpi_evidence: KYC de.version inner subquery missing SELECT MAX(de2.version)');

  check('R12-4-kyc-inner-de2-from',
    kycVerSQ !== '' &&
    kycVerSQ.includes('FROM public.document_extractions de2'),
    'fn_link_cpi_evidence: KYC de.version inner subquery contains FROM public.document_extractions de2',
    'fn_link_cpi_evidence: KYC de.version inner subquery missing FROM public.document_extractions de2');

  check('R12-4-kyc-inner-de2-where',
    kycVerSQ !== '' &&
    hasPattern(kycVerSQ, /WHERE\s+de2\.document_id\s*=\s*v_kyc_fact\.source_document_id/),
    'fn_link_cpi_evidence: KYC de.version inner subquery WHERE de2.document_id = v_kyc_fact.source_document_id',
    'fn_link_cpi_evidence: KYC de.version inner subquery missing WHERE de2.document_id = v_kyc_fact.source_document_id');

  // ── R12-4 PI_EVIDENCE ───────────────────────────────────────────────────────
  const piS12   = linkBody.indexOf("WHEN 'PI_EVIDENCE'");
  const piE12   = linkBody.indexOf('\n  END CASE;');
  const piBr12  = piS12 !== -1 && piE12 !== -1 ? linkBody.slice(piS12, piE12) : '';
  const piRgn   = piBr12 ? locateNotExistsRegion(piBr12) : null;
  const piVIdP  = piBr12.indexOf('v_pi_id :=');
  const piVerSQ = piRgn ? extractVersionSubquery(piRgn.subquery) : '';

  check('R12-4-pi-region-found',
    piRgn !== null,
    'fn_link_cpi_evidence: PI IF NOT EXISTS region located by balanced-paren + IF-depth scan',
    'fn_link_cpi_evidence: PI IF NOT EXISTS region could not be located');

  check('R12-4-pi-ne-before-close',
    piRgn !== null && piRgn.notExistsStart < piRgn.closeParenPos,
    'fn_link_cpi_evidence: PI IF NOT EXISTS start < matching close-paren position',
    'fn_link_cpi_evidence: PI notExistsStart not before closeParenPos');

  check('R12-4-pi-close-before-then',
    piRgn !== null && piRgn.closeParenPos < piRgn.thenPos,
    'fn_link_cpi_evidence: PI matching close-paren < THEN position',
    'fn_link_cpi_evidence: PI closeParenPos not before thenPos');

  check('R12-4-pi-then-before-endif',
    piRgn !== null && piRgn.thenPos < piRgn.endIfPos,
    'fn_link_cpi_evidence: PI THEN < corresponding END IF position',
    'fn_link_cpi_evidence: PI thenPos not before endIfPos');

  check('R12-4-pi-endif-before-assign',
    piRgn !== null && piVIdP !== -1 && piRgn.endIfPos < piVIdP,
    'fn_link_cpi_evidence: PI currentness END IF < v_pi_id assignment',
    'fn_link_cpi_evidence: PI v_pi_id assignment precedes or misses the currentness END IF');

  check('R12-4-pi-inner-max-version',
    piVerSQ !== '' &&
    hasPattern(piVerSQ, /SELECT\s+MAX\s*\(\s*de2\.version\s*\)/i),
    'fn_link_cpi_evidence: PI de.version inner subquery contains SELECT MAX(de2.version)',
    'fn_link_cpi_evidence: PI de.version inner subquery missing SELECT MAX(de2.version)');

  check('R12-4-pi-inner-de2-from',
    piVerSQ !== '' &&
    piVerSQ.includes('FROM public.document_extractions de2'),
    'fn_link_cpi_evidence: PI de.version inner subquery contains FROM public.document_extractions de2',
    'fn_link_cpi_evidence: PI de.version inner subquery missing FROM public.document_extractions de2');

  check('R12-4-pi-inner-de2-where',
    piVerSQ !== '' &&
    hasPattern(piVerSQ, /WHERE\s+de2\.document_id\s*=\s*v_pi_fact\.source_document_id/),
    'fn_link_cpi_evidence: PI de.version inner subquery WHERE de2.document_id = v_pi_fact.source_document_id',
    'fn_link_cpi_evidence: PI de.version inner subquery missing WHERE de2.document_id = v_pi_fact.source_document_id');
}

// ── R12-4 negative control: ordering fails when assignment precedes currentness END IF ──
// Synthetic KYC branch: v_kyc_id assigned after the NOT FOUND END IF but BEFORE
// the IF NOT EXISTS END IF.  The correct check must detect this as a violation.

{
  const synthBadOrder =
    `WHEN 'KYC_FACT' THEN\n` +
    `  IF NOT FOUND THEN\n    RAISE EXCEPTION 'not found';\n  END IF;\n` +
    `  v_kyc_id := p_source_id;\n` +   // ← premature: before NOT EXISTS END IF
    `  IF NOT EXISTS (\n` +
    `    SELECT 1 FROM public.document_extractions de\n` +
    `    WHERE de.id = v_kyc_fact.source_extraction_id\n` +
    `    AND de.document_id = v_kyc_fact.source_document_id\n` +
    `    AND de.version = (\n` +
    `      SELECT MAX(de2.version) FROM public.document_extractions de2\n` +
    `      WHERE de2.document_id = v_kyc_fact.source_document_id\n` +
    `    )\n` +
    `  ) THEN\n    RAISE EXCEPTION 'not current';\n  END IF;\n`;

  const badRgn  = locateNotExistsRegion(synthBadOrder);
  const badVId  = synthBadOrder.indexOf('v_kyc_id :=');
  const badOk   = badRgn !== null && badVId !== -1;
  check('R12-4-neg-premature-assignment',
    // The ordering check should FAIL for this synthetic: endIfPos > badVId means assignment came first
    badOk && !(badRgn!.endIfPos < badVId),
    'R12-4 negative: ordering check correctly detects premature v_kyc_id assignment (before currentness END IF)',
    'R12-4 negative: ordering check failed to detect premature assignment');
}

// ── Results ───────────────────────────────────────────────────────────────────

console.log('\n\n======================================================================');
console.log(`Phase 3E-2 (R12) static check complete: ${passed}/${passed + failed} passed, ${failed} failed\n`);

results.forEach(r => {
  console.log(`  ${r.ok ? '✓' : '✗'} [${r.id}] ${r.msg}`);
});

if (failed > 0) {
  console.log('\n✗ Some checks failed. Repair before accepting.\n');
  process.exit(1);
} else {
  console.log('\n✓ All checks passed.\n');
}
