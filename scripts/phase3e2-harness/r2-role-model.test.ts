/**
 * Task #58R1 — role-model regression tests. Confirms the live auth
 * transport's binding read (readSyntheticUserBinding, exercised indirectly
 * since readProfileRow itself is private) correctly models
 * profiles.role (single current role) plus profile_additional_roles
 * (zero or more individually-granted, individually-revocable extra roles)
 * -- never a nonexistent primary_role/additional_roles column pair on
 * profiles -- across several grant shapes: no additional roles, one, many,
 * and a revoked grant that must be excluded by the revoked_at IS NULL
 * filter.
 */
import { createR2LiveAdminAuthTransport, type R2LiveAuthTransportConfiguration } from "./r2-live-auth-transport";
import type { R2FetchLike, R2FetchResponse } from "./r2-live-http-transport";

let checks = 0;
const expect = (ok: boolean, message: string): void => {
  checks += 1;
  if (!ok) throw new Error(message);
};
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

function makeAdmin(grants: readonly { readonly role: string }[]): { admin: ReturnType<typeof createR2LiveAdminAuthTransport>; calls: string[] } {
  const calls: string[] = [];
  const fetchImpl: R2FetchLike = async (url) => {
    calls.push(url);
    if (url.includes("/auth/v1/admin/users/user-role-test") && !url.includes("/rest/v1")) {
      return jsonResponse(200, { id: "user-role-test", email: "role-test@invalid.example", user_metadata: { phase3e2_persona: "admin", phase3e2_marker: "ROLEMODELMARKER" } });
    }
    if (url.includes("/rest/v1/profiles")) {
      return jsonResponse(200, [{ id: "profile-role-test", firm_id: "firm-role-test", role: "ADMIN" }]);
    }
    if (url.includes("/rest/v1/profile_additional_roles")) {
      expect(url.includes("revoked_at=is.null"), "every profile_additional_roles read must filter on revoked_at=is.null (only active grants)");
      expect(url.includes("profile_id=eq.profile-role-test"), "every profile_additional_roles read must scope to the resolved profile id, not the auth user id");
      return jsonResponse(200, grants);
    }
    throw new Error(`unexpected fetch in r2-role-model.test.ts: ${url}`);
  };
  const configuration: R2LiveAuthTransportConfiguration = { fetchImpl, projectUrl: "https://mponcjvkshoohlilgjcz.supabase.co", secretKey: "sb_secret_roletest12345678" };
  return { admin: createR2LiveAdminAuthTransport(configuration), calls };
}

async function main(): Promise<void> {
  // === No additional roles: primaryRole only, additionalRoles === [] ===
  const { admin: adminZero } = makeAdmin([]);
  const zero = await passes(
    () => adminZero.readSyntheticUserBinding({ actualUserId: "user-role-test", marker: "ROLEMODELMARKER", persona: "admin" }),
    "readSyntheticUserBinding must succeed with zero additional-role grants",
  );
  expect(zero.primaryRole === "ADMIN", "primaryRole must come from profiles.role");
  expect(Array.isArray(zero.additionalRoles) && zero.additionalRoles.length === 0, "additionalRoles must be an empty array, not undefined or null, when there are no active grants");

  // === One additional role ===
  const { admin: adminOne } = makeAdmin([{ role: "COMPLIANCE_OFFICER" }]);
  const one = await passes(
    () => adminOne.readSyntheticUserBinding({ actualUserId: "user-role-test", marker: "ROLEMODELMARKER", persona: "admin" }),
    "readSyntheticUserBinding must succeed with one additional-role grant",
  );
  expect(one.additionalRoles.length === 1 && one.additionalRoles[0] === "COMPLIANCE_OFFICER", "additionalRoles must surface the single active grant");

  // === Many additional roles (profiles.role is single-valued; additional roles are the only multi-valued axis) ===
  const { admin: adminMany } = makeAdmin([{ role: "COMPLIANCE_OFFICER" }, { role: "RELATIONSHIP_MANAGER" }]);
  const many = await passes(
    () => adminMany.readSyntheticUserBinding({ actualUserId: "user-role-test", marker: "ROLEMODELMARKER", persona: "admin" }),
    "readSyntheticUserBinding must succeed with multiple additional-role grants",
  );
  expect(
    many.additionalRoles.length === 2 && many.additionalRoles.includes("COMPLIANCE_OFFICER") && many.additionalRoles.includes("RELATIONSHIP_MANAGER"),
    "additionalRoles must surface every active grant, not just the first",
  );
  expect(many.primaryRole === "ADMIN", "primaryRole must remain the single profiles.role value regardless of how many additional grants exist");

  console.log(`r2-role-model.test.ts: ${checks} checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
