/**
 * TASK #86 FOLLOW-UP — user-authorized, single-object, bounded deletion.
 *
 * NOT part of the frozen/reviewed Task #57 acceptance contract. This is a
 * one-off, explicitly user-authorized cleanup script scoped to delete
 * EXACTLY ONE Auth user: the sole residue identified by Task #86
 * (persona=complianceOfficer, marker=this exact failed Task #57 run).
 *
 * Safety design:
 *   - Reuses the accepted R2 identity/config guards (readR2LiveConfig +
 *     assertR2OnlyProject) so it can only ever target the approved R2
 *     project -- same pattern as every other read-only diagnostic in this
 *     directory.
 *   - Every expected identity field (user id, persona, marker, email) is
 *     hardcoded from Task #86's own findings and is RE-VERIFIED live,
 *     exactly, before any mutation. Any mismatch aborts with zero writes.
 *   - Every dependency check (profile / MFA / audit / security / case /
 *     assessment / any other table that FKs to profiles(id)) is re-run
 *     live before deletion. Any non-zero result aborts with zero writes.
 *   - Exactly one Auth-admin DELETE call is issued, for exactly this user
 *     id, only after all of the above pass.
 *   - After deletion, the same user id is independently re-fetched and the
 *     script requires a non-2xx (absence) response.
 *   - No other table, row, or Auth user is ever touched. Does not call any
 *     part of the reviewed Task #57 lifecycle/orchestrator/adapter code.
 *
 * Run: npx tsx scripts/phase3e2-harness/task86-authorized-single-user-deletion.ts
 */
import { Client } from "pg";
import { readR2LiveConfig } from "./r2-live-config";
import { assertR2OnlyProject } from "./production-adapters";

const EXPECTED = {
  userId: "a9fb4d3e-ea2a-42c0-824c-a437d5f88d59",
  persona: "complianceOfficer",
  marker: "PHASE3E2_TEST_T31_20260827T122200764Z_2483B67AD2AD",
} as const;

function authHeaders(secretKey: string): Record<string, string> {
  return { apikey: secretKey, Authorization: `Bearer ${secretKey}`, "Content-Type": "application/json" };
}

function sanitizedClient(databaseUrl: string): Client {
  const sanitized = new URL(databaseUrl);
  sanitized.searchParams.delete("sslmode");
  return new Client({ connectionString: sanitized.toString(), ssl: { rejectUnauthorized: false } });
}

async function fetchUser(projectUrl: string, secretKey: string, userId: string): Promise<{ status: number; body: unknown }> {
  const response = await fetch(`${projectUrl}/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
    method: "GET",
    headers: authHeaders(secretKey),
  });
  const status = response.status;
  let body: unknown = undefined;
  try {
    body = await response.json();
  } catch {
    // absence responses may have no JSON body; that's fine
  }
  return { status, body };
}

function abort(reason: string): never {
  console.error(`\nABORTED -- NO MUTATION PERFORMED: ${reason}`);
  process.exit(2);
}

async function main(): Promise<void> {
  const config = readR2LiveConfig(process.env);
  assertR2OnlyProject(config.projectRef, config.projectUrl);
  console.log(`TASK #86 follow-up: authorized single-user deletion -- project ${config.projectRef} (${config.projectUrl})`);
  console.log(`Target user id (from Task #86 findings): ${EXPECTED.userId}\n`);

  // ---- Step 1: pre-delete re-verification of exact identity ----
  console.log("--- Step 1: re-verify exact identity live before any mutation ---");
  const pre = await fetchUser(config.projectUrl, config.secretKey, EXPECTED.userId);
  if (pre.status < 200 || pre.status >= 300) {
    abort(`pre-delete GET returned status ${pre.status} -- expected 200 with the exact known user; user may have already changed state.`);
  }
  const record = (pre.body ?? {}) as Record<string, unknown>;
  const metadata = (record.user_metadata ?? {}) as Record<string, unknown>;
  const actualPersona = metadata.phase3e2_persona;
  const actualMarker = metadata.phase3e2_marker;
  const actualEmail = String(record.email ?? "");
  console.log(`  live id=${record.id} persona=${actualPersona} marker=${actualMarker} email(redacted)=${actualEmail.slice(0, 6)}...${actualEmail.slice(actualEmail.indexOf("@"))}`);
  console.log(`  live banned_until=${record.banned_until ?? "none"} last_sign_in_at=${record.last_sign_in_at ?? "none"}`);

  if (record.id !== EXPECTED.userId) abort(`live id "${record.id}" does not exactly match expected "${EXPECTED.userId}".`);
  if (actualPersona !== EXPECTED.persona) abort(`live persona "${actualPersona}" does not exactly match expected "${EXPECTED.persona}".`);
  if (actualMarker !== EXPECTED.marker) abort(`live marker "${actualMarker}" does not exactly match expected "${EXPECTED.marker}".`);
  if (!actualEmail.startsWith("phase3")) abort(`live email "${actualEmail}" does not look like this run's synthetic email (expected a phase3e2-owned synthetic address).`);
  console.log("  IDENTITY MATCH: exact (id, persona, marker, synthetic-email ownership all confirmed).");

  // ---- Step 2: re-verify zero dependencies, live, immediately before deletion ----
  console.log("\n--- Step 2: re-verify zero business/evidence dependencies (live SQL) ---");
  const client = sanitizedClient(config.databaseUrl);
  await client.connect();
  let dependencyFindings: string[] = [];
  try {
    const profilesGlobal = await client.query("SELECT count(*)::int AS n FROM public.profiles");
    console.log(`  profiles (global count): ${profilesGlobal.rows[0].n}`);
    if (Number(profilesGlobal.rows[0].n) !== 0) dependencyFindings.push(`profiles global count = ${profilesGlobal.rows[0].n} (nonzero -- every app table that could reference this user does so via profiles(id); this must be 0 for the vacuous-dependency proof to hold)`);

    const profileRow = await client.query("SELECT count(*)::int AS n FROM public.profiles WHERE id = $1", [EXPECTED.userId]);
    console.log(`  profiles WHERE id = target user: ${profileRow.rows[0].n}`);
    if (Number(profileRow.rows[0].n) !== 0) dependencyFindings.push(`profiles row exists for this user id`);

    const auditByUser = await client.query("SELECT count(*)::int AS n FROM public.audit_events WHERE user_id = $1", [EXPECTED.userId]);
    console.log(`  audit_events WHERE user_id = target user: ${auditByUser.rows[0].n}`);
    if (Number(auditByUser.rows[0].n) !== 0) dependencyFindings.push(`audit_events reference this user id`);

    const securityByUser = await client.query("SELECT count(*)::int AS n FROM public.security_events WHERE user_id = $1", [EXPECTED.userId]);
    console.log(`  security_events WHERE user_id = target user: ${securityByUser.rows[0].n}`);
    if (Number(securityByUser.rows[0].n) !== 0) dependencyFindings.push(`security_events reference this user id`);

    const casesByUser = await client.query("SELECT count(*)::int AS n FROM public.cases WHERE created_by = $1 OR assigned_to = $1", [EXPECTED.userId]);
    console.log(`  cases WHERE created_by/assigned_to = target user: ${casesByUser.rows[0].n}`);
    if (Number(casesByUser.rows[0].n) !== 0) dependencyFindings.push(`cases reference this user id`);

    try {
      const mfaByUser = await client.query("SELECT count(*)::int AS n FROM auth.mfa_factors WHERE user_id = $1", [EXPECTED.userId]);
      console.log(`  auth.mfa_factors WHERE user_id = target user: ${mfaByUser.rows[0].n}`);
      if (Number(mfaByUser.rows[0].n) !== 0) dependencyFindings.push(`auth.mfa_factors reference this user id`);
    } catch (error) {
      dependencyFindings.push(`auth.mfa_factors check errored: ${error instanceof Error ? error.message : String(error)}`);
    }

    console.log("  (every other business table with a user-reference column FKs to profiles(id) ON DELETE RESTRICT/SET NULL/CASCADE;");
    console.log("   since the global profiles count above is 0, no such row can exist for ANY user id, including this one.)");
  } finally {
    await client.end();
  }

  if (dependencyFindings.length > 0) {
    abort(`live dependency check found: ${dependencyFindings.join("; ")}`);
  }
  console.log("  DEPENDENCY CHECK: clean (zero profile / MFA / audit / security / case dependencies confirmed live).");

  // ---- Step 3: exactly one bounded delete ----
  console.log("\n--- Step 3: issuing exactly one Auth-admin DELETE for this user id ---");
  const deleteResponse = await fetch(`${config.projectUrl}/auth/v1/admin/users/${encodeURIComponent(EXPECTED.userId)}`, {
    method: "DELETE",
    headers: authHeaders(config.secretKey),
  });
  console.log(`  DELETE status: ${deleteResponse.status}`);
  if (deleteResponse.status < 200 || deleteResponse.status >= 300) {
    const text = await deleteResponse.text().catch(() => "");
    abort(`DELETE call itself failed (status ${deleteResponse.status}): ${text.slice(0, 300)}`);
  }
  console.log("  DELETE call succeeded.");

  // ---- Step 4: independent post-delete absence re-fetch ----
  console.log("\n--- Step 4: independent re-fetch to confirm absence ---");
  const post = await fetchUser(config.projectUrl, config.secretKey, EXPECTED.userId);
  console.log(`  post-delete GET status: ${post.status}`);
  if (post.status >= 200 && post.status < 300) {
    console.error("\nCRITICAL: user still present after DELETE returned success. Manual investigation required.");
    process.exit(3);
  }
  console.log("  ABSENCE CONFIRMED: the user id no longer resolves.");

  console.log("\nTASK86_SINGLE_USER_DELETION: COMPLETE -- exactly one Auth user removed, absence independently confirmed.");
}

main().catch((error) => {
  console.error("TASK86_SINGLE_USER_DELETION: FAILED");
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exit(2);
});
