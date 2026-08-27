/**
 * TASK #86 — bounded, READ-ONLY forensic reconciliation check.
 *
 * NOT part of the frozen/reviewed Task #57 acceptance contract -- a one-off
 * diagnostic requested by the Task #86 spec (Sections 1-4). Performs ONLY
 * SELECT queries and Auth-admin GET requests -- no INSERT, UPDATE, DELETE,
 * or Auth mutation of any kind. Reuses the accepted R2 identity/config
 * guards so it can only ever target the approved R2 project (same pattern
 * as task57-live-clean-start-check.ts).
 *
 * Run: npx tsx scripts/phase3e2-harness/task86-forensic-readonly-check.ts
 */
import { Client } from "pg";
import { readR2LiveConfig } from "./r2-live-config";
import { assertR2OnlyProject } from "./production-adapters";

const EXPECTED_BASELINE_FIRM = {
  id: "f1000000-0000-0000-0000-000000000001",
  name: "PHASE3E2 Acceptance Synthetic Firm",
  short_name: "P3E2SYN",
};

function authHeaders(secretKey: string): Record<string, string> {
  return { apikey: secretKey, Authorization: `Bearer ${secretKey}`, "Content-Type": "application/json" };
}

async function listAuthUsers(projectUrl: string, secretKey: string): Promise<Array<Record<string, unknown>>> {
  const users: Array<Record<string, unknown>> = [];
  let page = 1;
  const perPage = 200;
  for (;;) {
    const response = await fetch(`${projectUrl}/auth/v1/admin/users?page=${page}&per_page=${perPage}`, {
      method: "GET",
      headers: authHeaders(secretKey),
    });
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`Auth admin list users failed (status ${response.status}): ${await response.text()}`);
    }
    const body = (await response.json()) as unknown;
    const pageUsers: unknown[] = Array.isArray(body)
      ? body
      : Array.isArray((body as Record<string, unknown>)?.users)
        ? ((body as Record<string, unknown>).users as unknown[])
        : [];
    for (const u of pageUsers) users.push(u as Record<string, unknown>);
    if (pageUsers.length < perPage) break;
    page += 1;
    if (page > 50) throw new Error("exceeded 50 pages -- aborting as unexpected.");
  }
  return users;
}

function sanitizedClient(databaseUrl: string): Client {
  const sanitized = new URL(databaseUrl);
  sanitized.searchParams.delete("sslmode");
  return new Client({ connectionString: sanitized.toString(), ssl: { rejectUnauthorized: false } });
}

async function main(): Promise<void> {
  const config = readR2LiveConfig(process.env);
  assertR2OnlyProject(config.projectRef, config.projectUrl);
  console.log(`TASK #86 forensic read-only check -- project ${config.projectRef} (${config.projectUrl})`);
  console.log("READ-ONLY ONLY: SELECT + Auth-admin GET. No writes issued.\n");

  const client = sanitizedClient(config.databaseUrl);
  await client.connect();
  try {
    console.log("--- Section 1/2: firms row (baseline identity check) ---");
    const firms = await client.query("SELECT id, name, short_name FROM public.firms");
    for (const row of firms.rows) {
      const isBaseline =
        row.id === EXPECTED_BASELINE_FIRM.id &&
        row.name === EXPECTED_BASELINE_FIRM.name &&
        row.short_name === EXPECTED_BASELINE_FIRM.short_name;
      console.log(`  firm id=${row.id} name=${JSON.stringify(row.name)} short_name=${JSON.stringify(row.short_name)} MATCHES_EXPECTED_BASELINE=${isBaseline}`);
    }
    console.log(`  total firms rows: ${firms.rowCount}`);

    console.log("\n--- Section 1: pi_classification_config rows (firm_id linkage) ---");
    const pcc = await client.query("SELECT id, firm_id, classification_code, label, pi_tier, is_active FROM public.pi_classification_config ORDER BY classification_code");
    for (const row of pcc.rows) {
      console.log(`  id=${row.id} firm_id=${row.firm_id} code=${row.classification_code} label=${JSON.stringify(row.label)} tier=${row.pi_tier} active=${row.is_active}`);
    }

    console.log("\n--- Section 1: cpi_questionnaire_versions rows (firm_id linkage) ---");
    const qv = await client.query("SELECT id, firm_id, version_code, label, effective_from, is_active FROM public.cpi_questionnaire_versions");
    for (const row of qv.rows) {
      console.log(`  id=${row.id} firm_id=${row.firm_id} version_code=${row.version_code} label=${JSON.stringify(row.label)} effective_from=${row.effective_from} active=${row.is_active}`);
    }

    console.log("\n--- Section 1: cpi_readiness_item_config rows (firm_id + questionnaire_version_id linkage) ---");
    const ric = await client.query("SELECT id, firm_id, questionnaire_version_id, item_code, area, label FROM public.cpi_readiness_item_config ORDER BY item_code");
    for (const row of ric.rows) {
      console.log(`  id=${row.id} firm_id=${row.firm_id} qv_id=${row.questionnaire_version_id} item_code=${row.item_code} area=${row.area}`);
    }

    console.log("\n--- Section 4: profiles / cases / cpi_assessments counts ---");
    for (const table of ["profiles", "cases", "cpi_assessments", "audit_events", "security_events"]) {
      const result = await client.query(`SELECT count(*)::int AS n FROM public.${table}`);
      console.log(`  ${table}: ${result.rows[0].n}`);
    }

    console.log("\n--- Section 3: Auth users (admin GET only) ---");
    const users = await listAuthUsers(config.projectUrl, config.secretKey);
    console.log(`  Total Auth users on project: ${users.length}`);
    for (const u of users) {
      const metadata = (u.user_metadata ?? {}) as Record<string, unknown>;
      const email = String(u.email ?? "");
      const redactedEmail = email.length > 6 ? `${email.slice(0, 6)}...${email.slice(email.indexOf("@"))}` : email;
      console.log(
        `  user id=${u.id} email(redacted)=${redactedEmail} created_at=${u.created_at} `
          + `phase3e2_marker=${metadata.phase3e2_marker ?? "(none)"} phase3e2_persona=${metadata.phase3e2_persona ?? "(none)"} `
          + `banned_until=${u.banned_until ?? "none"} confirmed_at=${u.confirmed_at ?? "(none)"} last_sign_in_at=${u.last_sign_in_at ?? "(none)"}`,
      );

      console.log("\n  --- Section 4: dependency checks for this specific Auth user id ---");
      const userId = String(u.id);
      const profileCheck = await client.query("SELECT count(*)::int AS n FROM public.profiles WHERE id = $1", [userId]);
      console.log(`    profiles WHERE id = user_id: ${profileCheck.rows[0].n}`);
      const auditCheck = await client.query("SELECT count(*)::int AS n FROM public.audit_events WHERE user_id = $1", [userId]);
      console.log(`    audit_events WHERE user_id = user_id: ${auditCheck.rows[0].n}`);
      const casesCheck = await client.query("SELECT count(*)::int AS n FROM public.cases WHERE created_by = $1", [userId]);
      console.log(`    cases WHERE created_by = user_id: ${casesCheck.rows[0].n}`);
      try {
        const mfaCheck = await client.query("SELECT count(*)::int AS n FROM auth.mfa_factors WHERE user_id = $1", [userId]);
        console.log(`    auth.mfa_factors WHERE user_id = user_id: ${mfaCheck.rows[0].n}`);
      } catch (error) {
        console.log(`    auth.mfa_factors: ERROR (${error instanceof Error ? error.message : String(error)})`);
      }
    }

    console.log("\n--- Section 4 (firm-scoped): dependency checks for the sole firms row ---");
    if (firms.rows.length > 0) {
      const firmId = firms.rows[0].id;
      const casesForFirm = await client.query("SELECT count(*)::int AS n FROM public.cases WHERE firm_id = $1", [firmId]);
      console.log(`  cases WHERE firm_id = firm_id: ${casesForFirm.rows[0].n}`);
      const assessmentsForFirm = await client.query("SELECT count(*)::int AS n FROM public.cpi_assessments WHERE firm_id = $1", [firmId]);
      console.log(`  cpi_assessments WHERE firm_id = firm_id: ${assessmentsForFirm.rows[0].n}`);
      const auditForFirm = await client.query("SELECT count(*)::int AS n FROM public.audit_events WHERE firm_id = $1", [firmId]);
      console.log(`  audit_events WHERE firm_id = firm_id: ${auditForFirm.rows[0].n}`);
    }

    console.log("\nTASK86_READONLY_CHECK: COMPLETE");
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error("TASK86_READONLY_CHECK: FAILED");
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exit(2);
});
