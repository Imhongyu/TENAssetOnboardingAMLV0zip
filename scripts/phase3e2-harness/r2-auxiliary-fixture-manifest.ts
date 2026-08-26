import type { CommittedFFixtureKey, CommittedFManifest, CommittedFPersona } from "./committed-f-contract";
import { COMMITTED_F_BOOTSTRAP_FIRM_ID, COMMITTED_F_PERSONAS } from "./committed-f-contract";
import { deterministicUuid } from "./types";

export const R2_AUXILIARY_FIXTURE_KEYS = [
  "FUND_A", "FUND_B",
  "PROFILE_ADMIN", "PROFILE_COMPLIANCE_OFFICER", "PROFILE_RELATIONSHIP_MANAGER", "PROFILE_VIEWER", "PROFILE_EFFECTIVE_ROLE", "PROFILE_SECOND_FIRM",
  "QUESTIONNAIRE_A_ACTIVE", "QUESTIONNAIRE_A_INACTIVE", "QUESTIONNAIRE_B_ACTIVE",
  "DOCUMENT_EXTRACTION_CURRENT", "DOCUMENT_EXTRACTION_STALE", "EFFECTIVE_ROLE_GRANT",
  "G1_LOCKED_ASSESSMENT", "G2_PRIOR_ASSESSMENT", "G2_SUCCESSOR_ASSESSMENT",
] as const;
export type R2AuxiliaryFixtureKey = typeof R2_AUXILIARY_FIXTURE_KEYS[number];
export type R2FixtureClass = "A" | "B" | "C" | "D";
export type CommittedFixtureRef = { readonly namespace: "COMMITTED_F"; readonly key: CommittedFFixtureKey; readonly id: string };
export type AuxiliaryFixtureRef = { readonly namespace: "R2_AUXILIARY"; readonly key: R2AuxiliaryFixtureKey; readonly id: string };
export type AuthPersonaRef = { readonly namespace: "COMMITTED_F_AUTH"; readonly persona: CommittedFPersona; readonly actualUserId: string };
export type CombinedFixtureRef = CommittedFixtureRef | AuxiliaryFixtureRef | AuthPersonaRef;
export interface R2AuxiliaryFixture {
  readonly key: R2AuxiliaryFixtureKey; readonly table: string; readonly id: string; readonly marker: string;
  readonly firmId: string; readonly profileId?: string; readonly parents: readonly CombinedFixtureRef[];
  readonly children: readonly CombinedFixtureRef[]; readonly consumers: readonly ("F-support" | "G1" | "G2" | "cleanup/reconciliation" | "Auth/profile binding")[];
  readonly mutable: boolean; readonly cleanupClass: R2FixtureClass; readonly retentionReason: string;
  readonly immutableEventReferences: readonly string[]; readonly finalState: string;
}
export interface R2AuxiliaryFixtureManifest {
  readonly runId: string; readonly marker: string; readonly records: Readonly<Record<R2AuxiliaryFixtureKey, R2AuxiliaryFixture>>;
}
export interface R2CombinedFixtureView { readonly committedF: CommittedFManifest; readonly auxiliary: R2AuxiliaryFixtureManifest; }

const profileKey: Record<CommittedFPersona, R2AuxiliaryFixtureKey> = {
  admin: "PROFILE_ADMIN", complianceOfficer: "PROFILE_COMPLIANCE_OFFICER", relationshipManager: "PROFILE_RELATIONSHIP_MANAGER",
  viewer: "PROFILE_VIEWER", effectiveRole: "PROFILE_EFFECTIVE_ROLE", secondFirm: "PROFILE_SECOND_FIRM",
};
const profileClass: Record<CommittedFPersona, R2FixtureClass> = {
  admin: "B", complianceOfficer: "B", relationshipManager: "B", viewer: "A", effectiveRole: "B", secondFirm: "A",
};
const tableFor = (key: R2AuxiliaryFixtureKey): string =>
  key.startsWith("FUND") ? "funds" : key.startsWith("PROFILE") ? "profiles"
    : key.startsWith("QUESTIONNAIRE") ? "cpi_questionnaire_versions"
      : key.startsWith("DOCUMENT_EXTRACTION") ? "document_extractions"
        : key === "EFFECTIVE_ROLE_GRANT" ? "profile_additional_roles" : "cpi_assessments";
const classFor = (key: R2AuxiliaryFixtureKey): R2FixtureClass =>
  key === "FUND_A" || key.startsWith("PROFILE_") && !["PROFILE_VIEWER", "PROFILE_SECOND_FIRM"].includes(key)
    || key === "QUESTIONNAIRE_A_ACTIVE" || key === "EFFECTIVE_ROLE_GRANT" || key === "G2_PRIOR_ASSESSMENT" ? "B"
    : key === "FUND_B" || key === "G1_LOCKED_ASSESSMENT" || key === "G2_SUCCESSOR_ASSESSMENT" ? "A" : "C";

export function createR2AuxiliaryFixtureManifest(committedF: CommittedFManifest): R2AuxiliaryFixtureManifest {
  const records = {} as Record<R2AuxiliaryFixtureKey, R2AuxiliaryFixture>;
  for (const key of R2_AUXILIARY_FIXTURE_KEYS) {
    const persona = (Object.keys(profileKey) as CommittedFPersona[]).find((item) => profileKey[item] === key);
    const firmId = key === "FUND_B" || key === "QUESTIONNAIRE_B_ACTIVE" || key === "PROFILE_SECOND_FIRM"
      ? committedF.fixtureIds.FIRM_B : committedF.fixtureIds.FIRM_A;
    const id = persona ? committedF.auth[persona].actualUserId : deterministicUuid(committedF.runId, `auxiliary:${key}`);
    if (!id) throw new Error("R2 auxiliary profile requires a captured Auth identity.");
    const firmKey = firmId === committedF.fixtureIds.FIRM_A ? "FIRM_A" : "FIRM_B";
    const parents: CombinedFixtureRef[] = [{ namespace: "COMMITTED_F", key: firmKey, id: firmId }];
    if (persona) parents.push({ namespace: "COMMITTED_F_AUTH", persona, actualUserId: id });
    if (key === "DOCUMENT_EXTRACTION_CURRENT") parents.push({ namespace: "COMMITTED_F", key: "F10_KYC_CURRENT", id: committedF.fixtureIds.F10_KYC_CURRENT });
    if (key === "DOCUMENT_EXTRACTION_STALE") parents.push({ namespace: "COMMITTED_F", key: "F10_KYC_STALE", id: committedF.fixtureIds.F10_KYC_STALE });
    if (key === "EFFECTIVE_ROLE_GRANT") parents.push({ namespace: "R2_AUXILIARY", key: "PROFILE_EFFECTIVE_ROLE", id: committedF.auth.effectiveRole.actualUserId as string });
    records[key] = Object.freeze({
      key, table: tableFor(key), id, marker: committedF.marker, firmId, ...(persona ? { profileId: id } : {}),
      parents: Object.freeze(parents), children: Object.freeze([]),
      consumers: Object.freeze((key.startsWith("G1") ? ["G1"] : key.startsWith("G2") ? ["G2"] : persona ? ["Auth/profile binding", "F-support"] : ["F-support", "cleanup/reconciliation"]) as R2AuxiliaryFixture["consumers"]),
      mutable: classFor(key) === "A", cleanupClass: persona ? profileClass[persona] : classFor(key),
      retentionReason: classFor(key) === "A" ? "exact cleanup after bounded consumer" : "retained immutable history",
      immutableEventReferences: Object.freeze([]), finalState: classFor(key) === "A" ? "absent after cleanup" : "retained",
    });
  }
  return Object.freeze({ runId: committedF.runId, marker: committedF.marker, records: Object.freeze(records) });
}
export function createR2CombinedFixtureView(committedF: CommittedFManifest, auxiliary: R2AuxiliaryFixtureManifest): R2CombinedFixtureView {
  if (committedF.runId !== auxiliary.runId || committedF.marker !== auxiliary.marker) throw new Error("R2 combined manifests have different run attribution.");
  const ids = [...Object.values(committedF.fixtureIds), ...Object.values(auxiliary.records).map((row) => row.id)];
  if (new Set(ids).size !== ids.length || ids.includes(COMMITTED_F_BOOTSTRAP_FIRM_ID)) throw new Error("R2 manifest IDs collide or claim the bootstrap anchor.");
  return Object.freeze({ committedF, auxiliary });
}
export function validateCombinedFixtureRef(view: R2CombinedFixtureView, ref: CombinedFixtureRef): void {
  if (ref.namespace === "COMMITTED_F" && view.committedF.fixtureIds[ref.key] !== ref.id) throw new Error("Unknown committed fixture reference.");
  if (ref.namespace === "R2_AUXILIARY" && view.auxiliary.records[ref.key]?.id !== ref.id) throw new Error("Unknown auxiliary fixture reference.");
  if (ref.namespace === "COMMITTED_F_AUTH" && view.committedF.auth[ref.persona].actualUserId !== ref.actualUserId) throw new Error("Unknown Auth reference.");
}