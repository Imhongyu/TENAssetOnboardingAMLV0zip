import { createHash } from "node:crypto";

export const MIGRATION_023_SHA256 =
  "810901d484b10431664f60146a61c0b9f5eb053f703d74245618edb07baebf46";

export const PHASE3E2_MARKER_PREFIX = "PHASE3E2_TEST_";

export type PersonaKey =
  | "admin"
  | "complianceOfficer"
  | "relationshipManager"
  | "viewer"
  | "effectiveRole"
  | "secondFirm"
  | "concurrencyA"
  | "concurrencyB";

export type FixtureKey =
  | "primaryFirm"
  | "secondFirm"
  | "primaryFund"
  | "secondFund"
  | "primaryCase"
  | "secondCase"
  | "questionnaireVersion"
  | "inactiveQuestionnaireVersion"
  | "activeConfig"
  | "inactiveConfig"
  | "otherFirmConfig"
  | "activeAssessment"
  | "supersededAssessment"
  | "documentEligible"
  | "documentRejected"
  | "documentOtherCase"
  | "kycCurrent"
  | "kycStale"
  | "piCurrent"
  | "piStale"
  | "activeEvidenceLink"
  | "removedEvidenceLink";

export interface FixtureManifest {
  readonly runId: string;
  readonly marker: string;
  readonly users: Readonly<Record<PersonaKey, string>>;
  readonly profiles: Readonly<Record<PersonaKey, string>>;
  readonly fixtures: Readonly<Record<FixtureKey, string>>;
}

/**
 * The only accepted run-id grammar. It is intentionally narrow so every
 * generated email, name, SQL predicate, and cleanup record is reviewable.
 */
export function assertRunId(runId: string): void {
  if (!/^[A-Z0-9][A-Z0-9_-]{7,48}$/.test(runId)) {
    throw new Error(
      "runId must be 8–49 uppercase letters, digits, underscores, or hyphens.",
    );
  }
}

export function testMarker(runId: string): string {
  assertRunId(runId);
  return `${PHASE3E2_MARKER_PREFIX}${runId}`;
}

/**
 * Deterministic UUIDs make cleanup exact and auditable. They are identifiers,
 * not credentials, and must still be checked against a run-specific marker
 * before any future live mutation.
 */
export function deterministicUuid(runId: string, label: string): string {
  assertRunId(runId);
  const bytes = createHash("sha256")
    .update(`phase3e2:${runId}:${label}`)
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function createFixtureManifest(runId: string): FixtureManifest {
  const userKeys: PersonaKey[] = [
    "admin",
    "complianceOfficer",
    "relationshipManager",
    "viewer",
    "effectiveRole",
    "secondFirm",
    "concurrencyA",
    "concurrencyB",
  ];
  const fixtureKeys: FixtureKey[] = [
    "primaryFirm",
    "secondFirm",
    "primaryFund",
    "secondFund",
    "primaryCase",
    "secondCase",
    "questionnaireVersion",
    "inactiveQuestionnaireVersion",
    "activeConfig",
    "inactiveConfig",
    "otherFirmConfig",
    "activeAssessment",
    "supersededAssessment",
    "documentEligible",
    "documentRejected",
    "documentOtherCase",
    "kycCurrent",
    "kycStale",
    "piCurrent",
    "piStale",
    "activeEvidenceLink",
    "removedEvidenceLink",
  ];

  const users = Object.fromEntries(
    userKeys.map((key) => [key, deterministicUuid(runId, `auth-user:${key}`)]),
  ) as Record<PersonaKey, string>;
  const profiles = Object.fromEntries(
    userKeys.map((key) => [key, users[key]]),
  ) as Record<PersonaKey, string>;
  const fixtures = Object.fromEntries(
    fixtureKeys.map((key) => [key, deterministicUuid(runId, `fixture:${key}`)]),
  ) as Record<FixtureKey, string>;

  return Object.freeze({
    runId,
    marker: testMarker(runId),
    users: Object.freeze(users),
    profiles: Object.freeze(profiles),
    fixtures: Object.freeze(fixtures),
  });
}