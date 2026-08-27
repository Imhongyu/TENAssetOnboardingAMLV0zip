/**
 * Task #67 tests -- live GoTrue/PostgREST access-revocation transport and
 * retained-evidence reader. Same fake-fetch pattern as
 * r2-live-auth-transport.test.ts (Task #58): no real network access.
 */
import {
  createR2LiveAccessRevocationTransport,
  createR2LiveRetainedEvidenceReader,
  type R2LiveAccessRevocationConfiguration,
} from "./r2-live-access-revocation-transport";
import type { R2FetchLike, R2FetchResponse } from "./r2-live-http-transport";

let checks = 0;
function expect(ok: boolean, message: string): void {
  checks += 1;
  if (!ok) throw new Error(message);
}
async function throws(action: () => unknown | Promise<unknown>, message: string): Promise<void> {
  try {
    await action();
  } catch {
    checks += 1;
    return;
  }
  throw new Error(message);
}
async function passes<T>(action: () => T | Promise<T>, message: string): Promise<T> {
  try {
    const result = await action();
    checks += 1;
    return result;
  } catch (error) {
    throw new Error(`${message}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function jsonResponse(status: number, body: unknown): R2FetchResponse {
  const raw = body === undefined ? "" : JSON.stringify(body);
  return { status, headers: { get: (name) => (name.toLowerCase() === "content-type" ? "application/json" : null) }, text: async () => raw };
}

const PROJECT_URL = "https://mponcjvkshoohlilgjcz.supabase.co";
const SECRET_KEY = "sb_secret_test12345678";
const TARGET = { actualUserId: "user-abc", marker: "TASK67MARKER", persona: "admin" as const };

function ownedUserResponder(url: string, method: string, extra: Record<string, unknown> = {}): R2FetchResponse | undefined {
  if (url.endsWith("/auth/v1/admin/users/user-abc") && method === "GET") {
    return jsonResponse(200, {
      id: "user-abc",
      user_metadata: { phase3e2_persona: "admin", phase3e2_marker: "TASK67MARKER" },
      ...extra,
    });
  }
  return undefined;
}

async function main(): Promise<void> {
  // --- removeSyntheticMfaFactors ---------------------------------------------
  {
    const calls: string[] = [];
    const fetchImpl: R2FetchLike = async (url, init) => {
      calls.push(`${init.method} ${new URL(url).pathname}`);
      const owned = ownedUserResponder(url, init.method, { factors: [{ id: "factor-1" }, { id: "factor-2" }] });
      if (owned) return owned;
      if (url.endsWith("/auth/v1/admin/users/user-abc/factors/factor-1") && init.method === "DELETE") return jsonResponse(200, {});
      if (url.endsWith("/auth/v1/admin/users/user-abc/factors/factor-2") && init.method === "DELETE") return jsonResponse(200, {});
      throw new Error(`unexpected fetch: ${init.method} ${url}`);
    };
    const configuration: R2LiveAccessRevocationConfiguration = {
      fetchImpl,
      projectUrl: PROJECT_URL,
      secretKey: SECRET_KEY,
      resolveAccessToken: () => "persona-access-token",
    };
    const transport = createR2LiveAccessRevocationTransport(configuration);
    const result = await passes(
      () => transport.removeSyntheticMfaFactors(TARGET),
      "removeSyntheticMfaFactors must succeed against a well-formed admin response",
    );
    expect(
      result.factorsRemoved.length === 2 && result.factorsRemoved.includes("factor-1") && result.factorsRemoved.includes("factor-2"),
      "removeSyntheticMfaFactors must report every deleted factor id",
    );

    await throws(
      () => transport.removeSyntheticMfaFactors({ ...TARGET, marker: "WRONG-MARKER" }),
      "removeSyntheticMfaFactors must refuse a marker mismatch (ownership check)",
    );
  }

  // --- revokeSyntheticUserSessions: uses the persona's own captured token,
  //     not the secret key, and verifies the token is actually dead after --
  {
    let capturedAuthHeader: string | undefined;
    const fetchImpl: R2FetchLike = async (url, init) => {
      const owned = ownedUserResponder(url, init.method);
      if (owned) return owned;
      if (url.endsWith("/auth/v1/logout?scope=global") && init.method === "POST") {
        capturedAuthHeader = (init.headers as Record<string, string>).Authorization;
        return jsonResponse(204, undefined);
      }
      if (url.endsWith("/auth/v1/user") && init.method === "GET") {
        // Sign-out succeeded: the stale token must now be rejected.
        return jsonResponse(401, { message: "invalid token" });
      }
      throw new Error(`unexpected fetch: ${init.method} ${url}`);
    };
    const configuration: R2LiveAccessRevocationConfiguration = {
      fetchImpl,
      projectUrl: PROJECT_URL,
      secretKey: SECRET_KEY,
      resolveAccessToken: (request) => `token-for-${request.persona}`,
    };
    const transport = createR2LiveAccessRevocationTransport(configuration);
    const result = await passes(() => transport.revokeSyntheticUserSessions(TARGET), "revokeSyntheticUserSessions must succeed");
    expect(result.revoked === true, "revokeSyntheticUserSessions must report revoked: true");
    expect(
      capturedAuthHeader === "Bearer token-for-admin",
      "revokeSyntheticUserSessions must authenticate the global sign-out with the persona's own captured access token, not the admin secret key",
    );

    await throws(
      () =>
        createR2LiveAccessRevocationTransport({
          ...configuration,
          resolveAccessToken: () => "",
        }).revokeSyntheticUserSessions(TARGET),
      "revokeSyntheticUserSessions must refuse to proceed with no captured access token",
    );

    // "session remains valid -> FAIL": the logout call reports success but a
    // follow-up call with the same stale token still succeeds -- this must
    // be treated as a revocation failure, not a false "revoked: true".
    const staleTokenStillWorksFetch: R2FetchLike = async (url, init) => {
      const owned = ownedUserResponder(url, init.method);
      if (owned) return owned;
      if (url.endsWith("/auth/v1/logout?scope=global") && init.method === "POST") return jsonResponse(204, undefined);
      if (url.endsWith("/auth/v1/user") && init.method === "GET") return jsonResponse(200, { id: "user-abc" });
      throw new Error(`unexpected fetch: ${init.method} ${url}`);
    };
    await throws(
      () => createR2LiveAccessRevocationTransport({ ...configuration, fetchImpl: staleTokenStillWorksFetch }).revokeSyntheticUserSessions(TARGET),
      "revokeSyntheticUserSessions must fail closed when the stale token still permits access after sign-out",
    );

    // Ownership re-check must also catch an email mismatch, not just marker/persona.
    await throws(
      () => transport.removeSyntheticMfaFactors({ ...TARGET, email: "not-the-real-email@invalid.example" }),
      "ownership re-check must reject a synthetic-email mismatch even when marker/persona match",
    );
  }

  // --- banSyntheticUser --------------------------------------------------
  {
    const fetchImpl: R2FetchLike = async (url, init) => {
      const owned = ownedUserResponder(url, init.method);
      if (owned) return owned;
      if (url.endsWith("/auth/v1/admin/users/user-abc") && init.method === "PUT") {
        const body = JSON.parse((init as { readonly body?: string }).body ?? "{}");
        expect(body.ban_duration === "876000h", "banSyntheticUser must request an effectively-permanent ban_duration");
        return jsonResponse(200, { id: "user-abc", banned_until: "2100-01-01T00:00:00Z" });
      }
      throw new Error(`unexpected fetch: ${init.method} ${url}`);
    };
    const configuration: R2LiveAccessRevocationConfiguration = {
      fetchImpl,
      projectUrl: PROJECT_URL,
      secretKey: SECRET_KEY,
      resolveAccessToken: () => "token",
    };
    const transport = createR2LiveAccessRevocationTransport(configuration);
    const result = await passes(() => transport.banSyntheticUser(TARGET), "banSyntheticUser must succeed");
    expect(result.banned === true, "banSyntheticUser must report banned: true");

    const noBanConfirmationFetch: R2FetchLike = async (url, init) => {
      const owned = ownedUserResponder(url, init.method);
      if (owned) return owned;
      if (url.endsWith("/auth/v1/admin/users/user-abc") && init.method === "PUT") return jsonResponse(200, { id: "user-abc" });
      throw new Error(`unexpected fetch: ${init.method} ${url}`);
    };
    await throws(
      () => createR2LiveAccessRevocationTransport({ ...configuration, fetchImpl: noBanConfirmationFetch }).banSyntheticUser(TARGET),
      "banSyntheticUser must fail closed when GoTrue does not confirm banned_until",
    );
    await throws(
      () => transport.banSyntheticUser({ ...TARGET, marker: "WRONG-MARKER" }),
      "banSyntheticUser must refuse a marker mismatch (wrong-identity rejection)",
    );
  }

  // --- deactivateSyntheticProfile -----------------------------------------
  {
    const fetchImpl: R2FetchLike = async (url, init) => {
      const owned = ownedUserResponder(url, init.method);
      if (owned) return owned;
      if (url.includes("/rest/v1/profiles") && init.method === "PATCH") {
        const body = JSON.parse((init as { readonly body?: string }).body ?? "{}");
        expect(body.is_active === false, "deactivateSyntheticProfile must PATCH is_active: false");
        return jsonResponse(200, [{ id: "user-abc", is_active: false }]);
      }
      throw new Error(`unexpected fetch: ${init.method} ${url}`);
    };
    const configuration: R2LiveAccessRevocationConfiguration = {
      fetchImpl,
      projectUrl: PROJECT_URL,
      secretKey: SECRET_KEY,
      resolveAccessToken: () => "token",
    };
    const transport = createR2LiveAccessRevocationTransport(configuration);
    const result = await passes(() => transport.deactivateSyntheticProfile(TARGET), "deactivateSyntheticProfile must succeed");
    expect(result.deactivated === true, "deactivateSyntheticProfile must report deactivated: true");

    const zeroRowFetch: R2FetchLike = async (url, init) => {
      const owned = ownedUserResponder(url, init.method);
      if (owned) return owned;
      if (url.includes("/rest/v1/profiles") && init.method === "PATCH") return jsonResponse(200, []);
      throw new Error(`unexpected fetch: ${init.method} ${url}`);
    };
    await throws(
      () => createR2LiveAccessRevocationTransport({ ...configuration, fetchImpl: zeroRowFetch }).deactivateSyntheticProfile(TARGET),
      "deactivateSyntheticProfile must fail closed when the PATCH affects zero owned rows",
    );
    await throws(
      () => transport.deactivateSyntheticProfile({ ...TARGET, marker: "WRONG-MARKER" }),
      "deactivateSyntheticProfile must refuse a marker mismatch (wrong-identity rejection)",
    );
  }

  // --- retained-evidence reader --------------------------------------------
  {
    const calls: string[] = [];
    const fetchImpl: R2FetchLike = async (url, init) => {
      calls.push(url);
      if (url.includes("/rest/v1/audit_events")) return jsonResponse(200, [{ id: "audit-1" }]);
      if (url.includes("/rest/v1/security_events")) return jsonResponse(200, []);
      throw new Error(`unexpected fetch: ${init.method} ${url}`);
    };
    const configuration: R2LiveAccessRevocationConfiguration = {
      fetchImpl,
      projectUrl: PROJECT_URL,
      secretKey: SECRET_KEY,
      resolveAccessToken: () => "token",
    };
    const reader = createR2LiveRetainedEvidenceReader(configuration);
    const result = await passes(() => reader.readRetainedEvidence(TARGET), "readRetainedEvidence must succeed");
    expect(result.hasRetainedEvidence === true, "readRetainedEvidence must report retained evidence when audit_events references the user");
    expect(
      result.referencingEventIds.length === 1 && result.referencingEventIds[0] === "audit-1",
      "readRetainedEvidence must surface the referencing row ids",
    );
    expect(
      calls.some((url) => url.includes("audit_events")) && calls.some((url) => url.includes("security_events")),
      "readRetainedEvidence must check both audit_events and security_events",
    );

    const noneFetch: R2FetchLike = async (url) => {
      if (url.includes("/rest/v1/audit_events") || url.includes("/rest/v1/security_events")) return jsonResponse(200, []);
      throw new Error(`unexpected fetch: ${url}`);
    };
    const emptyResult = await passes(
      () => createR2LiveRetainedEvidenceReader({ ...configuration, fetchImpl: noneFetch }).readRetainedEvidence(TARGET),
      "readRetainedEvidence must succeed when there is no retained evidence",
    );
    expect(emptyResult.hasRetainedEvidence === false, "readRetainedEvidence must report false when neither table references the user");
  }

  console.log(`r2-live-access-revocation-transport.test.ts: ${checks} checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
