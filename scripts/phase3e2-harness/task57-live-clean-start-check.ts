/**
 * TASK #57 — bounded, READ-ONLY clean-start verification.
 *
 * NOT part of the frozen/reviewed Task #57 acceptance contract. This is a
 * one-off diagnostic requested by the Task #57 live-execution spec (Section
 * 2) because no generic run-marker column exists on any business table
 * (confirmed: `safety.ts` intentionally refuses to guess at a marker
 * predicate -- see `.agents/memory/phase3e2-task81-review-lessons.md` and
 * prior review artifacts). This script performs ONLY GET requests -- no
 * INSERT, UPDATE, DELETE, or Auth mutation of any kind -- and reuses the
 * accepted R2 identity/config guards so it can only ever target the
 * approved R2 project.
 *
 * Checks:
 *   1. Lists R2 Auth users (paginated) and reports any whose
 *      `user_metadata.phase3e2_marker` is present (the exact field the
 *      accepted contract already uses for ownership binding).
 *   2. Reads an exact row count (via PostgREST `Prefer: count=exact`) for
 *      every table the fixture-bootstrap transport is allowed to write to,
 *      plus `audit_events` and `security_events` (written by triggers/RPCs
 *      during F1-F12, not by fixture bootstrap).
 *
 * Run: npx tsx scripts/phase3e2-harness/task57-live-clean-start-check.ts
 */
import { Client } from "pg";
import { readR2LiveConfig } from "./r2-live-config";
import { assertR2OnlyProject } from "./production-adapters";

const BUSINESS_TABLES = [
  "firms",
  "profiles",
  "profile_additional_roles",
  "cases",
  "documents",
  "document_extractions",
  "document_extracted_fields",
  "funds",
  "pi_classification_config",
  "pi_case_classifications",
  "pi_financial_evidence",
  "kyc_evidence_facts",
  "cpi_scope_config",
  "cpi_questionnaire_versions",
  "cpi_readiness_item_config",
  "cpi_assessments",
  "cpi_evidence_links",
  "audit_events",
  "security_events",
] as const;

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
    if (page > 50) throw new Error("Auth admin list users: exceeded 50 pages (10,000 users) -- aborting as unexpected.");
  }
  return users;
}

async function readExactCount(projectUrl: string, secretKey: string, table: string): Promise<number | { readonly error: string }> {
  const response = await fetch(`${projectUrl}/rest/v1/${table}?select=id`, {
    method: "GET",
    headers: { ...authHeaders(secretKey), Prefer: "count=exact", Range: "0-0" },
  });
  if (response.status < 200 || response.status >= 300) {
    return { error: `status ${response.status}: ${(await response.text()).slice(0, 200)}` };
  }
  const contentRange = response.headers.get("content-range") ?? "";
  const match = /\/(\d+|\*)$/.exec(contentRange);
  if (!match || match[1] === "*") return { error: `unparseable content-range "${contentRange}"` };
  await response.text();
  return Number(match[1]);
}

/**
 * Read-only fallback for tables where the PostgREST `service_role` lacks a
 * `GRANT SELECT` (a pre-existing R2 schema-grants gap, unrelated to run
 * residue -- see migrations 001/etc. vs. 012/014's explicit grants). Uses
 * the same TLS workaround as Task #65's first live-transport contact:
 * `sslmode` in the connection string overrides a sibling `ssl` option, so it
 * must be stripped and replaced with an explicit `rejectUnauthorized: false`.
 * Issues only `SELECT count(*)` -- no other statement is ever sent.
 */
async function pgExactCount(databaseUrl: string, table: string): Promise<number> {
  const sanitized = new URL(databaseUrl);
  sanitized.searchParams.delete("sslmode");
  const client = new Client({ connectionString: sanitized.toString(), ssl: { rejectUnauthorized: false } });
  await client.connect();
  try {
    const result = await client.query(`SELECT count(*)::int AS n FROM public.${table}`);
    return Number(result.rows[0].n);
  } finally {
    await client.end();
  }
}

async function main(): Promise<void> {
  const config = readR2LiveConfig(process.env);
  assertR2OnlyProject(config.projectRef, config.projectUrl);

  console.log(`R2 clean-start check -- project ${config.projectRef} (${config.projectUrl})`);
  console.log("This script performs READ-ONLY requests only.\n");

  console.log("--- Auth users ---");
  const users = await listAuthUsers(config.projectUrl, config.secretKey);
  console.log(`Total Auth users on project: ${users.length}`);
  const markedUsers = users.filter((u) => {
    const metadata = (u.user_metadata ?? {}) as Record<string, unknown>;
    return metadata.phase3e2_marker !== undefined || metadata.phase3e2_persona !== undefined;
  });
  console.log(`Users with phase3e2_marker/phase3e2_persona metadata: ${markedUsers.length}`);
  for (const u of markedUsers) {
    const metadata = (u.user_metadata ?? {}) as Record<string, unknown>;
    console.log(
      `  RESIDUE-CANDIDATE user id=${u.id} email=${u.email} created_at=${u.created_at} `
        + `phase3e2_marker=${metadata.phase3e2_marker} phase3e2_persona=${metadata.phase3e2_persona} `
        + `factors=${Array.isArray(u.factors) ? u.factors.length : "n/a"} banned_until=${u.banned_until ?? "none"}`,
    );
  }
  if (users.length > 0 && markedUsers.length === 0) {
    console.log("  (Non-marked users exist but are out of scope for this check -- likely unrelated/manual accounts, not this harness's synthetic personas.)");
  }

  console.log("\n--- Business table row counts (PostgREST) ---");
  const nonZero: string[] = [];
  const errors: string[] = [];
  const needsPgFallback: string[] = [];
  for (const table of BUSINESS_TABLES) {
    const result = await readExactCount(config.projectUrl, config.secretKey, table);
    if (typeof result === "number") {
      console.log(`  ${table}: ${result}`);
      if (result > 0) nonZero.push(`${table}=${result}`);
    } else {
      console.log(`  ${table}: PostgREST ERROR (${result.error}) -- will retry via direct read-only SQL count`);
      needsPgFallback.push(table);
    }
  }

  if (needsPgFallback.length > 0) {
    console.log("\n--- Business table row counts (direct read-only SQL fallback) ---");
    for (const table of needsPgFallback) {
      try {
        const n = await pgExactCount(config.databaseUrl, table);
        console.log(`  ${table}: ${n}`);
        if (n > 0) nonZero.push(`${table}=${n}`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.log(`  ${table}: ERROR (${message})`);
        errors.push(`${table}: ${message}`);
      }
    }
  }

  console.log("\n--- Summary ---");
  console.log(`Marked (phase3e2) Auth user residue: ${markedUsers.length}`);
  console.log(`Non-empty business tables: ${nonZero.length > 0 ? nonZero.join(", ") : "none"}`);
  console.log(`Read errors: ${errors.length > 0 ? errors.join("; ") : "none"}`);
  const clean = markedUsers.length === 0 && nonZero.length === 0 && errors.length === 0;
  console.log(`\nCLEAN_START_CHECK: ${clean ? "CLEAN" : "RESIDUE_OR_ERROR_FOUND"}`);
  process.exit(clean ? 0 : 1);
}

main().catch((error) => {
  console.error("CLEAN_START_CHECK: FAILED");
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exit(2);
});
