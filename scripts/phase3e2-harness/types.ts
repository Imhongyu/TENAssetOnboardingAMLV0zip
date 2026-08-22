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
  | "documentExtractionCurrent"
  | "documentExtractionStale"
  | "documentFieldCurrent"
  | "documentFieldStale"
  | "kycCurrent"
  | "kycStale"
  | "piCurrent"
  | "piStale"
  | "activeEvidenceLink"
  | "removedEvidenceLink"
  | "effectiveRoleGrant";

export type FixtureKind =
  | "firm"
  | "fund"
  | "case"
  | "questionnaire-version"
  | "cpi-config"
  | "cpi-assessment"
  | "document"
  | "document-extraction"
  | "document-field"
  | "kyc-fact"
  | "pi-evidence"
  | "evidence-link"
  | "profile-role";

export interface FixtureDescriptor {
  readonly key: FixtureKey;
  readonly id: string;
  readonly kind: FixtureKind;
  readonly dependsOn: readonly FixtureKey[];
  readonly cleanupPhase: number;
  readonly removable: boolean;
  readonly immutableEvidence: boolean;
}

export interface FixtureManifest {
  readonly runId: string;
  readonly marker: string;
  readonly users: Readonly<Record<PersonaKey, string>>;
  readonly profiles: Readonly<Record<PersonaKey, string>>;
  readonly fixtures: Readonly<Record<FixtureKey, string>>;
  readonly fixtureDescriptors: Readonly<Record<FixtureKey, FixtureDescriptor>>;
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
    "documentExtractionCurrent",
    "documentExtractionStale",
    "documentFieldCurrent",
    "documentFieldStale",
    "kycCurrent",
    "kycStale",
    "piCurrent",
    "piStale",
    "activeEvidenceLink",
    "removedEvidenceLink",
    "effectiveRoleGrant",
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

  const dependencies: Record<FixtureKey, readonly FixtureKey[]> = {
    primaryFirm: [],
    secondFirm: [],
    primaryFund: ["primaryFirm"],
    secondFund: ["secondFirm"],
    primaryCase: ["primaryFirm", "primaryFund"],
    secondCase: ["secondFirm", "secondFund"],
    questionnaireVersion: ["primaryFirm"],
    inactiveQuestionnaireVersion: ["primaryFirm"],
    activeConfig: ["primaryFirm", "questionnaireVersion"],
    inactiveConfig: ["primaryFirm", "questionnaireVersion"],
    otherFirmConfig: ["secondFirm", "questionnaireVersion"],
    activeAssessment: ["primaryFirm", "primaryCase", "activeConfig"],
    supersededAssessment: ["primaryFirm", "primaryCase", "activeConfig", "activeAssessment"],
    documentEligible: ["primaryFirm", "primaryCase"],
    documentRejected: ["primaryFirm", "primaryCase"],
    documentOtherCase: ["primaryFirm", "secondCase"],
    documentExtractionCurrent: ["documentEligible"],
    documentExtractionStale: ["documentEligible"],
    documentFieldCurrent: ["documentExtractionCurrent"],
    documentFieldStale: ["documentExtractionStale"],
    kycCurrent: ["primaryFirm", "primaryCase", "documentEligible", "documentExtractionCurrent"],
    kycStale: ["primaryFirm", "primaryCase", "documentEligible", "documentExtractionStale"],
    piCurrent: ["primaryFirm", "primaryCase", "documentEligible", "documentExtractionCurrent"],
    piStale: ["primaryFirm", "primaryCase", "documentEligible", "documentExtractionStale"],
    activeEvidenceLink: ["primaryFirm", "activeAssessment", "kycCurrent", "piCurrent"],
    removedEvidenceLink: ["primaryFirm", "activeAssessment", "kycCurrent"],
    // F7 effective additional-role matrix. The granted profile row itself is
    // persona-owned (profiles.id = auth user id) and is cleaned through the
    // checked Auth lifecycle, not through the fixture cleanup plan.
    effectiveRoleGrant: ["primaryFirm"],
  };
  const kinds: Record<FixtureKey, FixtureKind> = {
    primaryFirm: "firm",
    secondFirm: "firm",
    primaryFund: "fund",
    secondFund: "fund",
    primaryCase: "case",
    secondCase: "case",
    questionnaireVersion: "questionnaire-version",
    inactiveQuestionnaireVersion: "questionnaire-version",
    activeConfig: "cpi-config",
    inactiveConfig: "cpi-config",
    otherFirmConfig: "cpi-config",
    activeAssessment: "cpi-assessment",
    supersededAssessment: "cpi-assessment",
    documentEligible: "document",
    documentRejected: "document",
    documentOtherCase: "document",
    documentExtractionCurrent: "document-extraction",
    documentExtractionStale: "document-extraction",
    documentFieldCurrent: "document-field",
    documentFieldStale: "document-field",
    kycCurrent: "kyc-fact",
    kycStale: "kyc-fact",
    piCurrent: "pi-evidence",
    piStale: "pi-evidence",
    activeEvidenceLink: "evidence-link",
    removedEvidenceLink: "evidence-link",
    effectiveRoleGrant: "profile-role",
  };
  const cleanupPhase: Record<FixtureKey, number> = {
    primaryFirm: 90,
    secondFirm: 90,
    primaryFund: 80,
    secondFund: 80,
    primaryCase: 70,
    secondCase: 70,
    questionnaireVersion: 60,
    inactiveQuestionnaireVersion: 60,
    activeConfig: 50,
    inactiveConfig: 50,
    otherFirmConfig: 50,
    activeAssessment: 40,
    supersededAssessment: 40,
    documentEligible: 30,
    documentRejected: 30,
    documentOtherCase: 30,
    documentExtractionCurrent: 25,
    documentExtractionStale: 25,
    documentFieldCurrent: 20,
    documentFieldStale: 20,
    kycCurrent: 15,
    kycStale: 15,
    piCurrent: 15,
    piStale: 15,
    activeEvidenceLink: 10,
    removedEvidenceLink: 10,
    // Deleted before firms (90) and before persona-owned profiles, which the
    // Auth lifecycle removes only after all fixture rows are gone.
    effectiveRoleGrant: 85,
  };
  const fixtureDescriptors = Object.fromEntries(
    fixtureKeys.map((key) => [
      key,
      Object.freeze({
        key,
        id: fixtures[key],
        kind: kinds[key],
        dependsOn: Object.freeze([...dependencies[key]]),
        cleanupPhase: cleanupPhase[key],
        removable: true,
        immutableEvidence: false,
      }),
    ]),
  ) as Record<FixtureKey, FixtureDescriptor>;

  return Object.freeze({
    runId,
    marker: testMarker(runId),
    users: Object.freeze(users),
    profiles: Object.freeze(profiles),
    fixtures: Object.freeze(fixtures),
    fixtureDescriptors: Object.freeze(fixtureDescriptors),
  });
}