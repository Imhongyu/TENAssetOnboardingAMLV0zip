/**
 * scripts/phase3e2_C_preflight.ts
 *
 * Phase 3E-2 — Phase C: Synthetic-Fixture Safety Preflight
 *
 * Probes the live database for available synthetic/test structures
 * required to run the full behavioral acceptance harness (Phases F-G).
 * Runs READ-ONLY; does not create or modify any data.
 * A separate transactional preflight is written to a .sql file for
 * manual verification.
 *
 * Usage: npx tsx scripts/phase3e2_C_preflight.ts
 */

import { createClient } from '@supabase/supabase-js';
import * as fs from 'fs';
import * as path from 'path';

const SUPABASE_URL              = process.env.SUPABASE_URL!;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('ERROR: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set');
  process.exit(1);
}

const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

let passed = 0, failed = 0;
const failures: string[] = [];
const LINES: string[] = [];

function rec(l: string) { LINES.push(l); console.log(l); }
function ok(id: string, m: string)  { rec(`  PASS [${id}] ${m}`); passed++; }
function ko(id: string, m: string, r: string) {
  rec(`  FAIL [${id}] ${m} — ${r}`); failed++; failures.push(`[${id}] ${r}`);
}

async function qry<T>(table: string, select: string,
    filters: Record<string, string | boolean | null> = {}): Promise<T[]> {
  let q = admin.from(table as never).select(select);
  for (const [col, val] of Object.entries(filters)) {
    q = val === null ? q.is(col, null) : q.eq(col, val as string | boolean);
  }
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return (data ?? []) as T[];
}

// ─────────────────────────────────────────────────────────────────────────────

async function main() {
  rec('\n══════════════════════════════════════════════════════════════════');
  rec('Phase 3E-2 — Phase C: Synthetic-Fixture Safety Preflight');
  rec(`Timestamp: ${new Date().toISOString()}`);
  rec('══════════════════════════════════════════════════════════════════\n');

  // ── C1: Discover available firms ─────────────────────────────────────────────
  rec('▸ C1. Available firms\n');

  let firmId = '';
  let diffFirmId = '';
  try {
    const firms = await qry<{ id: string; name: string }>(
      'firms', 'id, name', { is_active: true }
    );
    rec(`    ${firms.length} active firm(s) found`);
    if (firms.length >= 1) { firmId = firms[0].id; ok('C1-firm', `Primary firm: ${firmId}`); }
    else                    { ko('C1-firm', 'Primary firm', 'No active firm found'); }
    if (firms.length >= 2) { diffFirmId = firms[1].id; ok('C1-diff-firm', `Different firm: ${diffFirmId}`); }
    else                    { ko('C1-diff-firm', 'Different firm', 'Need ≥2 firms for tenant-isolation tests'); }
  } catch (e) { ko('C1-firms', 'Firms query', String(e)); }

  // ── C2: Discover profiles with roles ─────────────────────────────────────────
  rec('\n▸ C2. Profile role inventory\n');

  type Profile = { id: string; firm_id: string; role: string; is_active: boolean };
  let profiles: Profile[] = [];
  try {
    profiles = await qry<Profile>('profiles', 'id, firm_id, role, is_active');
    rec(`    ${profiles.length} total profile(s)`);
    const byRole: Record<string, number> = {};
    for (const p of profiles) { byRole[p.role] = (byRole[p.role] ?? 0) + 1; }
    for (const [role, n] of Object.entries(byRole)) { rec(`      ${role}: ${n}`); }
  } catch (e) { ko('C2-profiles', 'Profiles query', String(e)); }

  const primary = profiles.filter(p => p.firm_id === firmId && p.is_active);
  const adminProf  = primary.find(p => p.role === 'ADMIN' || p.role === 'COMPLIANCE_OFFICER');
  const rmProf     = primary.find(p => p.role === 'RELATIONSHIP_MANAGER');
  const unAuthProf = primary.find(p => p.role === 'VIEWER' || p.role === 'RESPONSIBLE_OFFICER');

  if (adminProf)   ok('C2-admin',   `ADMIN/CO profile: ${adminProf.id}`);
  else             ko('C2-admin',   'ADMIN/CO profile', 'None found in primary firm');
  if (rmProf)      ok('C2-rm',      `RM profile: ${rmProf.id}`);
  else             ko('C2-rm',      'RM profile', 'None found in primary firm');
  if (unAuthProf)  ok('C2-unauth',  `Unauthorized-role profile: ${unAuthProf.id}`);
  else             ko('C2-unauth',  'Unauthorized-role profile', 'No VIEWER/RESPONSIBLE_OFFICER in primary firm');

  const diffFirmProf = diffFirmId
    ? profiles.find(p => p.firm_id === diffFirmId && p.is_active)
    : undefined;
  if (diffFirmProf) ok('C2-difffirm', `Different-firm profile: ${diffFirmProf.id}`);
  else              ko('C2-difffirm', 'Different-firm profile', diffFirmId ? 'None in firm ' + diffFirmId : 'No second firm');

  // ── C3: Discover funds ────────────────────────────────────────────────────────
  rec('\n▸ C3. Funds\n');

  type Fund = { id: string; firm_id: string };
  let funds: Fund[] = [];
  try {
    funds = await qry<Fund>('funds', 'id, firm_id');
    const sameFund = funds.find(f => f.firm_id === firmId);
    const diffFund = funds.find(f => f.firm_id !== firmId);
    if (sameFund) ok('C3-same-fund', `Same-firm fund: ${sameFund.id}`);
    else          ko('C3-same-fund', 'Same-firm fund', 'No fund found for primary firm');
    if (diffFund) ok('C3-diff-fund', `Cross-firm fund: ${diffFund.id}`);
    else          ko('C3-diff-fund', 'Cross-firm fund', 'No cross-firm fund for tenant-isolation test');
    rec(`    Total funds: ${funds.length}`);
  } catch (e) { ko('C3-funds', 'Funds query', String(e)); }

  // ── C4: Cases ─────────────────────────────────────────────────────────────────
  rec('\n▸ C4. Cases\n');

  type Case = { id: string; firm_id: string; status: string };
  let cases: Case[] = [];
  try {
    cases = await qry<Case>('cases', 'id, firm_id, status');
    rec(`    Total cases accessible: ${cases.length}`);
    const sameFirmCase = cases.find(c => c.firm_id === firmId);
    if (sameFirmCase) ok('C4-case', `Same-firm case: ${sameFirmCase.id} status=${sameFirmCase.status}`);
    else              ko('C4-case', 'Same-firm case', 'None found');
  } catch (e) {
    // RLS may block service_role count — note it
    rec(`    Cases: ${String(e).substring(0, 80)} (may be RLS restricted)`);
    ko('C4-case', 'Cases query', String(e).substring(0, 120));
  }

  // ── C5: CPI structures ────────────────────────────────────────────────────────
  rec('\n▸ C5. CPI questionnaire / assessment structures\n');

  type CpiAssessment = { id: string; firm_id: string; superseded_at: string | null; questionnaire_version_id: string };
  let assessments: CpiAssessment[] = [];
  try {
    assessments = await qry<CpiAssessment>(
      'cpi_assessments', 'id, firm_id, superseded_at, questionnaire_version_id'
    );
    rec(`    CPI assessments: ${assessments.length}`);
    const active = assessments.find(a => a.firm_id === firmId && !a.superseded_at);
    const superseded = assessments.find(a => a.firm_id === firmId && a.superseded_at);
    if (active)     ok('C5-active-assess',     `Active assessment: ${active.id}`);
    else            ko('C5-active-assess',     'Active assessment', 'None found');
    if (superseded) ok('C5-superseded-assess', `Superseded assessment: ${superseded.id}`);
    else            ko('C5-superseded-assess', 'Superseded assessment', 'None (needed for F8)');
  } catch (e) { ko('C5-assessments', 'CPI assessments query', String(e)); }

  type ReadinessConfig = { id: string; firm_id: string; questionnaire_version_id: string; is_active: boolean };
  let configs: ReadinessConfig[] = [];
  try {
    configs = await qry<ReadinessConfig>(
      'cpi_readiness_item_configs', 'id, firm_id, questionnaire_version_id, is_active'
    );
    const activeConf = configs.find(c => c.firm_id === firmId && c.is_active);
    const inactiveConf = configs.find(c => c.firm_id === firmId && !c.is_active);
    if (activeConf)   ok('C5-active-config',   `Active config item: ${activeConf.id}`);
    else              ko('C5-active-config',   'Active config item', 'None found');
    if (inactiveConf) ok('C5-inactive-config', `Inactive config item: ${inactiveConf.id}`);
    else              ko('C5-inactive-config', 'Inactive config item', 'None (needed for F8)');
  } catch (e) { ko('C5-configs', 'Readiness config query', String(e)); }

  // ── C6: Document extractions (version diversity) ──────────────────────────────
  rec('\n▸ C6. Document extractions (KYC/PI version diversity)\n');

  type Extraction = { id: string; document_id: string; version: number };
  let extractions: Extraction[] = [];
  try {
    extractions = await qry<Extraction>('document_extractions', 'id, document_id, version');
    rec(`    Total extractions: ${extractions.length}`);
    // Check for multi-version documents
    const byDoc: Record<string, Extraction[]> = {};
    for (const e of extractions) {
      if (!byDoc[e.document_id]) byDoc[e.document_id] = [];
      byDoc[e.document_id].push(e);
    }
    const multiVersion = Object.entries(byDoc).find(([, exts]) => exts.length >= 2);
    if (multiVersion) {
      ok('C6-multi-version', `Document with ≥2 extraction versions: ${multiVersion[0]}`);
    } else {
      ko('C6-multi-version', 'Multi-version document', 'No document has ≥2 extraction versions — needed for F10/F11');
    }
  } catch (e) { ko('C6-extractions', 'Extractions query', String(e)); }

  // ── C7: KYC / PI evidence facts ───────────────────────────────────────────────
  rec('\n▸ C7. KYC and PI evidence facts\n');

  try {
    const kyc = await qry<{ id: string; case_id: string }>('kyc_evidence_facts', 'id, case_id');
    rec(`    KYC evidence facts: ${kyc.length}`);
    if (kyc.length >= 1) ok('C7-kyc', `KYC evidence facts available: ${kyc.length}`);
    else                  ko('C7-kyc', 'KYC evidence facts', 'None found — needed for F10');
  } catch (e) { ko('C7-kyc', 'KYC facts query', String(e)); }

  try {
    const pi = await qry<{ id: string; case_id: string }>('pi_financial_evidence', 'id, case_id');
    rec(`    PI financial evidence: ${pi.length}`);
    if (pi.length >= 1) ok('C7-pi', `PI evidence available: ${pi.length}`);
    else                 ko('C7-pi', 'PI evidence', 'None — needed for F11');
  } catch (e) { ko('C7-pi', 'PI evidence query', String(e)); }

  // ── C8: Evidence links ────────────────────────────────────────────────────────
  rec('\n▸ C8. Existing CPI evidence links\n');

  type EvidenceLink = { id: string; removed_at: string | null };
  try {
    const links = await qry<EvidenceLink>('cpi_evidence_links', 'id, removed_at');
    const active  = links.filter(l => !l.removed_at);
    const removed = links.filter(l => l.removed_at);
    rec(`    Active links: ${active.length}, Removed links: ${removed.length}`);
    ok('C8-links', `CPI evidence links: ${links.length} total (${active.length} active, ${removed.length} removed)`);
  } catch (e) { ko('C8-links', 'Evidence links query', String(e)); }

  // ── Summary ───────────────────────────────────────────────────────────────────
  rec('\n══════════════════════════════════════════════════════════════════');
  rec(`Phase C preflight: ${passed} PASS, ${failed} FAIL`);
  if (failed > 0) {
    rec('Preflight gaps (may require synthetic fixture construction):');
    failures.forEach(f => rec(`  ${f}`));
  }
  rec('══════════════════════════════════════════════════════════════════\n');

  // Write preflight output as artifact
  fs.writeFileSync(
    path.join(process.cwd(), 'phase3e2_023_preapply_catalog.txt'),
    LINES.join('\n') + '\n'
  );
  rec('Artifact written: phase3e2_023_preapply_catalog.txt');
}

main().catch(e => { console.error(e); process.exit(2); });
