/**
 * TASK #57 — bounded, one-off orphan cleanup.
 *
 * NOT part of the frozen/reviewed acceptance contract. Explicitly authorized
 * by the user to delete EXACTLY ONE identified orphaned synthetic Auth user
 * left behind by the failed live run (root cause: r2-concrete-production-
 * adapter.ts's createSyntheticUser self-verifies via readSyntheticUserBinding
 * -> readProfileRow before any profile row exists -- see the diagnosis
 * written to chat this session).
 *
 * Safety design: every target value (user id, marker, persona, email
 * pattern) is hardcoded below to the EXACT values already confirmed by the
 * read-only clean-start check earlier this session -- this script does not
 * search for "a" residue user, it verifies ONE specific already-known user
 * id and refuses to act on anything else. It re-verifies ownership
 * immediately before deletion, confirms zero business-table dependency, then
 * deletes, then re-verifies absence.
 *
 * Does not modify any accepted source file, schema, or contract. Does not
 * create any Auth user or fixture. Does not retry Task #57.
 */
import { readR2LiveConfig } from "./r2-live-config";
import { assertR2OnlyProject } from "./production-adapters";

const EXPECTED_USER_ID = "3f1c048b-7078-4566-80e8-74829eb9a185";
const EXPECTED_MARKER = "PHASE3E2_TEST_T31_20260827T074623469Z_271DA91FD891";
const EXPECTED_PERSONA = "admin";
const EXPECTED_EMAIL = "phase3e2_test_t31_20260827t074623469z_271da91fd891-admin@invalid.example";

function authHeaders(secretKey: string): Record<string, string> {
  return { apikey: secretKey, Authorization: `Bearer ${secretKey}`, "Content-Type": "application/json" };
}

async function main(): Promise<void> {
  const config = readR2LiveConfig(process.env);
  assertR2OnlyProject(config.projectRef, config.projectUrl);
  console.log(`Target project: ${config.projectRef} (${config.projectUrl})`);

  // Step 1: re-verify the exact user, exact metadata, before touching anything.
  console.log(`\n--- Step 1: re-verify ownership of ${EXPECTED_USER_ID} ---`);
  const getUrl = `${config.projectUrl}/auth/v1/admin/users/${encodeURIComponent(EXPECTED_USER_ID)}`;
  const getResponse = await fetch(getUrl, { method: "GET", headers: authHeaders(config.secretKey) });
  if (getResponse.status !== 200) {
    console.error(`FATAL: expected user not found (status ${getResponse.status}); aborting without any mutation.`);
    process.exit(2);
  }
  const record = (await getResponse.json()) as Record<string, unknown>;
  const metadata = (record.user_metadata ?? {}) as Record<string, unknown>;
  const email = record.email as string;
  if (
    record.id !== EXPECTED_USER_ID
    || metadata.phase3e2_marker !== EXPECTED_MARKER
    || metadata.phase3e2_persona !== EXPECTED_PERSONA
    || email !== EXPECTED_EMAIL
  ) {
    console.error("FATAL: fetched user does not exactly match the expected ownership record; aborting without any mutation.");
    console.error(JSON.stringify({ id: record.id, marker: metadata.phase3e2_marker, persona: metadata.phase3e2_persona, email }));
    process.exit(2);
  }
  console.log("Ownership confirmed: id/marker/persona/email all match exactly.");

  // Step 2: confirm zero business-table dependency before deleting.
  console.log("\n--- Step 2: confirm zero profile/business dependency ---");
  const profileUrl = `${config.projectUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(EXPECTED_USER_ID)}&select=id`;
  const profileResponse = await fetch(profileUrl, {
    method: "GET",
    headers: { ...authHeaders(config.secretKey), Prefer: "count=exact" },
  });
  const profileBody = profileResponse.status === 200 ? await profileResponse.json() : null;
  const profileRowCount = Array.isArray(profileBody) ? profileBody.length : -1;
  if (profileResponse.status === 200 && profileRowCount === 0) {
    console.log("Confirmed: zero profiles rows reference this Auth user id (no cascading business/evidence dependency).");
  } else if (profileResponse.status === 403) {
    console.log("Note: PostgREST profiles read is permission-denied for this role (pre-existing grants gap, confirmed earlier this session); the full clean-start check already independently confirmed profiles=0 via direct SQL. Proceeding on that basis.");
  } else {
    console.error(`FATAL: unexpected profiles dependency check result (status ${profileResponse.status}, rows ${profileRowCount}); aborting without deletion.`);
    process.exit(2);
  }

  // Step 3: the one authorized deletion.
  console.log("\n--- Step 3: deleting the exact verified orphaned Auth user ---");
  const deleteResponse = await fetch(getUrl, { method: "DELETE", headers: authHeaders(config.secretKey) });
  if (deleteResponse.status < 200 || deleteResponse.status >= 300) {
    console.error(`FATAL: delete request failed (status ${deleteResponse.status}); user may still exist -- do not retry blindly, report this.`);
    process.exit(2);
  }
  console.log(`Delete request accepted (status ${deleteResponse.status}).`);

  // Step 4: verify absence.
  console.log("\n--- Step 4: verify absence ---");
  const verifyResponse = await fetch(getUrl, { method: "GET", headers: authHeaders(config.secretKey) });
  if (verifyResponse.status === 404 || verifyResponse.status === 400) {
    console.log(`Confirmed absent (status ${verifyResponse.status} on re-fetch).`);
  } else {
    console.error(`FATAL: user still appears to exist after deletion (status ${verifyResponse.status}); report this immediately, do not retry.`);
    process.exit(2);
  }

  console.log("\nCLEANUP_RESULT: SUCCESS -- exactly one orphaned Auth user deleted and absence verified.");
}

main().catch((error) => {
  console.error("CLEANUP_RESULT: FAILED -- driver threw.");
  console.error(error instanceof Error ? (error.stack ?? error.message) : error);
  process.exit(2);
});
