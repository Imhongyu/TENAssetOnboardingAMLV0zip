/**
 * Task #58 tests — concrete GoTrue (Supabase Auth) transport.
 * Covers admin user create/read-binding/delete ownership checks, password
 * sign-in, MFA enroll/challenge/verify using a real RFC 6238 TOTP code,
 * currentAal/decodeAalClaim, and the secret-redaction-relevant property that
 * every outgoing request carries `apikey` (never a bare bearer-only call).
 */
import {
  createR2LiveAdminAuthTransport,
  createR2LiveUserSessionTransport,
  decodeAalClaim,
  deriveR2SyntheticPassword,
  type R2LiveAuthTransportConfiguration,
} from "./r2-live-auth-transport";
import { totp } from "./r2-live-totp";
import type { R2FetchLike, R2FetchResponse } from "./r2-live-http-transport";

let checks = 0;
const expect = (ok: boolean, message: string): void => {
  checks += 1;
  if (!ok) throw new Error(message);
};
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

function makeJwt(payload: Record<string, unknown>): string {
  const b64 = (obj: unknown) => Buffer.from(JSON.stringify(obj)).toString("base64url");
  return `${b64({ alg: "HS256" })}.${b64(payload)}.signature`;
}

async function main(): Promise<void> {
  // --- decodeAalClaim ---------------------------------------------------------
  expect(decodeAalClaim(makeJwt({ aal: "aal1" })) === "aal1", "decodeAalClaim must read aal1");
  expect(decodeAalClaim(makeJwt({ aal: "aal2" })) === "aal2", "decodeAalClaim must read aal2");
  expect(decodeAalClaim(makeJwt({})) === "aal1", "decodeAalClaim must default to aal1 when the claim is absent");
  await throws(async () => decodeAalClaim("not-a-jwt"), "decodeAalClaim must reject a non-JWT token");

  // --- Admin: createSyntheticUser + apikey/secret-key header discipline ------
  const adminCalls: { readonly url: string; readonly init: { readonly method: string; readonly headers: Record<string, string> } }[] = [];
  const secretKey = "sb_secret_test12345678";
  const adminFetch: R2FetchLike = async (url, init) => {
    adminCalls.push({ url, init: init as { readonly method: string; readonly headers: Record<string, string> } });
    if (url.endsWith("/auth/v1/admin/users") && init.method === "POST") {
      return jsonResponse(200, { id: "user-abc", email: "marker-admin@invalid.example" });
    }
    if (url.includes("/auth/v1/admin/users/user-abc") && init.method === "GET") {
      return jsonResponse(200, {
        id: "user-abc",
        email: "marker-admin@invalid.example",
        user_metadata: { phase3e2_persona: "admin", phase3e2_marker: "TASK58MARKER" },
      });
    }
    if (url.includes("/rest/v1/profiles")) {
      return jsonResponse(200, [{ id: "profile-1", firm_id: "firm-a-id", role: "ADMIN" }]);
    }
    if (url.includes("/rest/v1/profile_additional_roles")) {
      return jsonResponse(200, [{ role: "COMPLIANCE_OFFICER" }]);
    }
    if (url.includes("/auth/v1/admin/users/user-abc") && init.method === "DELETE") {
      return jsonResponse(200, {});
    }
    throw new Error(`unexpected admin fetch: ${init.method} ${url}`);
  };
  const authConfig: R2LiveAuthTransportConfiguration = {
    fetchImpl: adminFetch,
    projectUrl: "https://mponcjvkshoohlilgjcz.supabase.co",
    secretKey,
  };
  const admin = createR2LiveAdminAuthTransport(authConfig);

  const created = await passes(
    () => admin.createSyntheticUser({ persona: "admin", email: "marker-admin@invalid.example", marker: "TASK58MARKER", password: "Aa1!secret" }),
    "createSyntheticUser must succeed against a well-formed admin response",
  );
  expect(created.actualUserId === "user-abc", "createSyntheticUser must return the id from the GoTrue response");
  expect(adminCalls.every((call) => call.init.headers.apikey === secretKey), "every admin request must carry apikey: <secretKey>");

  // --- Task #82: readSyntheticUserCreationRecord is profile-independent ------
  // Uses a transport whose fetch throws on any `profiles`/`profile_additional_roles`
  // read, proving the lightweight creation-record path never touches them --
  // the exact property that fixes the real ordering defect (createSyntheticUser
  // used to self-verify via the full, profile-requiring check before any
  // profile row could possibly exist).
  const noProfileFetch: R2FetchLike = async (url, init) => {
    if (url.includes("/rest/v1/profiles") || url.includes("/rest/v1/profile_additional_roles")) {
      throw new Error("readSyntheticUserCreationRecord must never query profiles");
    }
    if (url.includes("/auth/v1/admin/users/user-abc") && init.method === "GET") {
      return jsonResponse(200, {
        id: "user-abc",
        email: "marker-admin@invalid.example",
        user_metadata: { phase3e2_persona: "admin", phase3e2_marker: "TASK58MARKER" },
      });
    }
    if (url.includes("/auth/v1/admin/users/user-abc") && init.method === "DELETE") {
      return jsonResponse(200, {});
    }
    throw new Error(`unexpected creation-record fetch: ${init.method} ${url}`);
  };
  const noProfileAdmin = createR2LiveAdminAuthTransport({ fetchImpl: noProfileFetch, projectUrl: "https://mponcjvkshoohlilgjcz.supabase.co", secretKey });
  const creationRecord = await passes(
    () => noProfileAdmin.readSyntheticUserCreationRecord({ actualUserId: "user-abc", marker: "TASK58MARKER", persona: "admin" }),
    "readSyntheticUserCreationRecord must succeed with no profile row present (Task #82 ordering fix)",
  );
  expect(
    creationRecord.actualUserId === "user-abc" && creationRecord.email === "marker-admin@invalid.example"
    && creationRecord.persona === "admin" && creationRecord.marker === "TASK58MARKER",
    "readSyntheticUserCreationRecord must return the exact identity facts from the GoTrue user record",
  );
  await throws(
    () => noProfileAdmin.readSyntheticUserCreationRecord({ actualUserId: "user-abc", marker: "WRONG-MARKER", persona: "admin" }),
    "readSyntheticUserCreationRecord must refuse a marker mismatch (ownership check)",
  );
  // The full binding check, against the same profile-less transport, must
  // still fail closed once it actually needs a profile row.
  await throws(
    () => noProfileAdmin.readSyntheticUserBinding({ actualUserId: "user-abc", marker: "TASK58MARKER", persona: "admin" }),
    "readSyntheticUserBinding must still fail closed when no profile row exists",
  );
  // ...but deletion (compensation) must still work with no profile row,
  // since it re-checks ownership through the same lightweight path.
  const compensated = await passes(
    () => noProfileAdmin.deleteOwnedSyntheticUser({ actualUserId: "user-abc", marker: "TASK58MARKER", persona: "admin" }),
    "deleteOwnedSyntheticUser must succeed with no profile row present (Task #82 compensation)",
  );
  expect(compensated.deleted === true, "deleteOwnedSyntheticUser must report deleted: true even with no profile row");

  const binding = await passes(
    () => admin.readSyntheticUserBinding({ actualUserId: "user-abc", marker: "TASK58MARKER", persona: "admin" }),
    "readSyntheticUserBinding must succeed when marker/persona match",
  );
  expect(binding.profileId === "profile-1", "readSyntheticUserBinding must attach the profile row's id");
  expect(binding.firm === "firm-a", "readSyntheticUserBinding must derive firm from persona");
  expect(binding.primaryRole === "ADMIN", "readSyntheticUserBinding must read primaryRole from profiles.role, not a nonexistent primary_role column");
  expect(
    binding.additionalRoles.length === 1 && binding.additionalRoles[0] === "COMPLIANCE_OFFICER",
    "readSyntheticUserBinding must read additionalRoles from active (revoked_at IS NULL) profile_additional_roles grants",
  );

  await throws(
    () => admin.readSyntheticUserBinding({ actualUserId: "user-abc", marker: "WRONG-MARKER", persona: "admin" }),
    "readSyntheticUserBinding must refuse a marker mismatch (ownership check)",
  );

  const deleted = await passes(
    () => admin.deleteOwnedSyntheticUser({ actualUserId: "user-abc", marker: "TASK58MARKER", persona: "admin" }),
    "deleteOwnedSyntheticUser must succeed when the ownership re-check passes",
  );
  expect(deleted.deleted === true, "deleteOwnedSyntheticUser must report deleted: true");

  await throws(
    () => admin.deleteOwnedSyntheticUser({ actualUserId: "user-abc", marker: "WRONG-MARKER", persona: "admin" }),
    "deleteOwnedSyntheticUser must refuse deletion when the ownership re-check fails",
  );

  // --- Password sign-in / MFA (TOTP) full life cycle -------------------------
  const totpSecretBase32 = "JBSWY3DPEHPK3PXP"; // arbitrary valid base32 test secret
  let issuedAccessToken = makeJwt({ aal: "aal1", sub: "user-abc" });
  const sessionCalls: string[] = [];
  const sessionFetch: R2FetchLike = async (url, init) => {
    sessionCalls.push(`${init.method} ${new URL(url).pathname}`);
    if (url.includes("/auth/v1/token?grant_type=password")) {
      return jsonResponse(200, { access_token: issuedAccessToken, user: { id: "user-abc", email: "marker-admin@invalid.example" } });
    }
    if (url.endsWith("/auth/v1/user")) {
      return jsonResponse(200, {
        id: "user-abc",
        email: "marker-admin@invalid.example",
        user_metadata: { phase3e2_persona: "admin", phase3e2_marker: "TASK58MARKER" },
      });
    }
    if (url.includes("/rest/v1/profiles")) {
      return jsonResponse(200, [{ id: "profile-1", firm_id: "firm-a-id", role: "ADMIN" }]);
    }
    if (url.includes("/rest/v1/profile_additional_roles")) {
      return jsonResponse(200, []);
    }
    if (url.endsWith("/auth/v1/factors") && init.method === "POST") {
      return jsonResponse(200, { id: "factor-1", totp: { secret: totpSecretBase32 } });
    }
    if (url.endsWith("/auth/v1/factors/factor-1/challenge")) {
      return jsonResponse(200, { id: "challenge-1" });
    }
    if (url.endsWith("/auth/v1/factors/factor-1/verify")) {
      const body = JSON.parse((init as { readonly body?: string }).body ?? "{}");
      const expectedCode = totp(totpSecretBase32, Math.floor(Date.now() / 1000));
      if (body.code !== expectedCode) return jsonResponse(400, { message: "invalid TOTP code" });
      issuedAccessToken = makeJwt({ aal: "aal2", sub: "user-abc" });
      return jsonResponse(200, { access_token: issuedAccessToken });
    }
    throw new Error(`unexpected session fetch: ${init.method} ${url}`);
  };
  const session = createR2LiveUserSessionTransport({
    fetchImpl: sessionFetch,
    projectUrl: "https://mponcjvkshoohlilgjcz.supabase.co",
    secretKey,
  });

  await passes(() => session.signInWithPassword({ email: "marker-admin@invalid.example", password: "Aa1!secret" }), "signInWithPassword must succeed");
  const identity = await passes(() => session.currentIdentity(), "currentIdentity must succeed after sign-in");
  expect(identity.marker === "TASK58MARKER", "currentIdentity must surface the ownership marker");
  expect((await passes(() => session.currentAal(), "currentAal must succeed before MFA")) === "aal1", "currentAal must read aal1 before MFA verification");

  const enrollment = await passes(() => session.enrollTotp(), "enrollTotp must succeed");
  expect(enrollment.factorId === "factor-1", "enrollTotp must return the factor id");
  expect(enrollment.secret === totpSecretBase32, "enrollTotp must return the base32 TOTP secret");
  const challenge = await passes(() => session.challengeTotp({ factorId: enrollment.factorId }), "challengeTotp must succeed");
  await passes(
    () => session.verifyTotp({ factorId: enrollment.factorId, challengeId: challenge.challengeId, code: totp(enrollment.secret, Math.floor(Date.now() / 1000)) }),
    "verifyTotp must succeed with a real, correctly-computed RFC 6238 code",
  );
  expect((await passes(() => session.currentAal(), "currentAal must succeed after MFA")) === "aal2", "currentAal must read aal2 after a successful TOTP verification upgrades the session");

  // A wrong TOTP code must be rejected, proving the fake server (and thus the
  // transport's plumbing of the code) is not trivially permissive.
  const freshSession = createR2LiveUserSessionTransport({ fetchImpl: sessionFetch, projectUrl: "https://mponcjvkshoohlilgjcz.supabase.co", secretKey });
  await passes(() => freshSession.signInWithPassword({ email: "marker-admin@invalid.example", password: "Aa1!secret" }), "second sign-in must succeed");
  await throws(
    () => freshSession.verifyTotp({ factorId: "factor-1", challengeId: "challenge-1", code: "000000" }),
    "verifyTotp with an incorrect code must fail",
  );

  // --- deriveR2SyntheticPassword determinism ---------------------------------
  const p1 = deriveR2SyntheticPassword({ persona: "admin", email: "a@b.example", marker: "TASK58MARKER" });
  const p2 = deriveR2SyntheticPassword({ persona: "admin", email: "a@b.example", marker: "TASK58MARKER" });
  const p3 = deriveR2SyntheticPassword({ persona: "secondFirm", email: "a@b.example", marker: "TASK58MARKER" });
  expect(p1 === p2, "deriveR2SyntheticPassword must be deterministic for identical input");
  expect(p1 !== p3, "deriveR2SyntheticPassword must differ across personas");

  console.log(`r2-live-auth-transport.test.ts: ${checks} checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
