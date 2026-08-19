import type { FixtureManifest } from "./types";
import { PHASE3E2_MARKER_PREFIX, testMarker } from "./types";

export const NEVER_PRINT_KEYS = new Set([
  "PHASE3E2_DATABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "SUPABASE_ANON_KEY",
  "SESSION_SECRET",
  "password",
  "access_token",
  "refresh_token",
  "totp_secret",
  "challenge_id",
]);

export function redact(value: unknown): string {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  if (!text) return "";
  return text
    .replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, "postgresql://[REDACTED]")
    .replace(/(password|access_token|refresh_token|totp_secret|challenge_id)\s*[:=]\s*[^,\s}]+/gi, "$1=[REDACTED]")
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[REDACTED_JWT]");
}

export function assertReviewOnlyMode(): void {
  if (process.env.PHASE3E2_HARNESS_EXECUTE) {
    throw new Error(
      "Live execution is disabled for this review package. Remove PHASE3E2_HARNESS_EXECUTE and use dry-run only.",
    );
  }
}

/**
 * Future live execution must be a deliberate, separately reviewed opt-in.
 * It is intentionally impossible to activate by simply running a script.
 */
export function assertExplicitExecutionApproval(
  manifest: FixtureManifest,
  approval: string | undefined,
): void {
  const expected = `APPROVE_${manifest.runId}`;
  if (approval !== expected) {
    throw new Error("Explicit run-scoped execution approval is required.");
  }
}

export function assertManifestIsTestScoped(manifest: FixtureManifest): void {
  if (!manifest.marker.startsWith(PHASE3E2_MARKER_PREFIX)) {
    throw new Error("Fixture marker is not Phase 3E-2 scoped.");
  }
  if (manifest.marker !== testMarker(manifest.runId)) {
    throw new Error("Fixture manifest marker does not match its run ID.");
  }

  const userIds = Object.values(manifest.users);
  const profileIds = Object.values(manifest.profiles);
  const fixtureIds = Object.values(manifest.fixtures);
  if (new Set(userIds).size !== userIds.length) {
    throw new Error("Fixture manifest contains duplicate Auth-user IDs.");
  }
  if (new Set(fixtureIds).size !== fixtureIds.length) {
    throw new Error("Fixture manifest contains duplicate database fixture IDs.");
  }
  if (fixtureIds.some((id) => userIds.includes(id))) {
    throw new Error("A database fixture ID collides with an Auth-user ID.");
  }
  for (const [persona, userId] of Object.entries(manifest.users)) {
    if (manifest.profiles[persona as keyof typeof manifest.profiles] !== userId) {
      throw new Error("Each synthetic profile must match its synthetic Auth-user ID.");
    }
  }
  if (new Set(profileIds).size !== profileIds.length) {
    throw new Error("Fixture manifest contains duplicate profile IDs.");
  }
}

/**
 * Any future cleanup SQL must be generated from exact manifest UUIDs and must
 * prove the marker on each selected row before deleting it. Broad predicates,
 * blank IDs, and unscoped DELETEs are prohibited.
 */
export function assertSafeCleanupPlan(sql: string, marker: string): void {
  if (!marker.startsWith(PHASE3E2_MARKER_PREFIX) || marker.length <= PHASE3E2_MARKER_PREFIX.length) {
    throw new Error("Cleanup marker is blank or malformed.");
  }
  if (!sql.includes(marker)) {
    throw new Error("Cleanup SQL does not bind the exact run marker.");
  }
  if (/\bDELETE\s+FROM\s+\w+\s*;/i.test(sql)) {
    throw new Error("Cleanup SQL contains an unscoped DELETE.");
  }
  if (/\bCOMMIT\s*;/i.test(sql)) {
    throw new Error("Cleanup SQL must not commit automatically.");
  }
}