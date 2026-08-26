import type { CommittedFFixtureKey, CommittedFManifest, CommittedFPersona } from "./committed-f-contract";
import { COMMITTED_F_BOOTSTRAP_FIRM_ID, COMMITTED_F_PERSONAS } from "./committed-f-contract";
import { deterministicUuid } from "./types";

export const R2_AUXILIARY_FIXTURE_KEYS = [
  "FUND_A", "FUND_B",
  "PROFILE_ADMIN", "PROFILE_COMPLIANCE_OFFICER", "PROFILE_RELATIONSHIP_MANAGER", "PROFILE_VIEWER", "PROFILE_EFFECTIVE_ROLE", "PROFILE_SECOND_FIRM",
  "QUESTIONNAIRE_A_ACTIVE", "QUESTIONNAIRE_A_INACTIVE", "QUESTIONNAIRE_B_ACTIVE",
  "DOCUMENT_EXTRACTION_CURRENT", "DOCUMENT_EXTRACTION_STALE", "EFFECTIVE_ROLE_GRANT",
  "G1_LOCKED_ASSESSMENT", "G2_PRIOR_ASSESSMENT", "G2_SUCCESSOR_ASSESSMENT",
  // --- Task 52 dedicated G-ancestry supplement (frozen, see phase3e2_task52_*.txt) ---
  "G1_CASE", "G1_PI_CLASSIFICATION_CONFIG", "G1_PI_CASE_CLASSIFICATION", "G1_CPI_SCOPE_CONFIG", "G1_QUESTIONNAIRE_VERSION",
  "G2_CASE", "G2_PI_CLASSIFICATION_CONFIG", "G2_PI_CASE_CLASSIFICATION", "G2_CPI_SCOPE_CONFIG", "G2_QUESTIONNAIRE_VERSION",
] as const;
export type R2AuxiliaryFixtureKey = typeof R2_AUXILIARY_FIXTURE_KEYS[number];
export type R2FixtureClass = "A" | "B" | "C" | "D";
export type R2AuxiliaryFixtureProvenance = "TASK51" | "TASK52";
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
  readonly provenance: R2AuxiliaryFixtureProvenance;
}
export interface R2AuxiliaryFixtureManifest {
  readonly runId: string; readonly marker: string; readonly records: Readonly<Record<R2AuxiliaryFixtureKey, R2AuxiliaryFixture>>;
}
export interface R2CombinedFixtureView { readonly committedF: CommittedFManifest; readonly auxiliary: R2AuxiliaryFixtureManifest; }

/** The original Task 51 base set (17 keys), frozen and unchanged by Task 52. */
export const R2_AUXILIARY_TASK51_KEYS: readonly R2AuxiliaryFixtureKey[] = Object.freeze([
  "FUND_A", "FUND_B",
  "PROFILE_ADMIN", "PROFILE_COMPLIANCE_OFFICER", "PROFILE_RELATIONSHIP_MANAGER", "PROFILE_VIEWER", "PROFILE_EFFECTIVE_ROLE", "PROFILE_SECOND_FIRM",
  "QUESTIONNAIRE_A_ACTIVE", "QUESTIONNAIRE_A_INACTIVE", "QUESTIONNAIRE_B_ACTIVE",
  "DOCUMENT_EXTRACTION_CURRENT", "DOCUMENT_EXTRACTION_STALE", "EFFECTIVE_ROLE_GRANT",
  "G1_LOCKED_ASSESSMENT", "G2_PRIOR_ASSESSMENT", "G2_SUCCESSOR_ASSESSMENT",
]);
/** The Task 52 dedicated G-ancestry supplement (10 keys). */
export const R2_AUXILIARY_TASK52_KEYS: readonly R2AuxiliaryFixtureKey[] = Object.freeze([
  "G1_CASE", "G1_PI_CLASSIFICATION_CONFIG", "G1_PI_CASE_CLASSIFICATION", "G1_CPI_SCOPE_CONFIG", "G1_QUESTIONNAIRE_VERSION",
  "G2_CASE", "G2_PI_CLASSIFICATION_CONFIG", "G2_PI_CASE_CLASSIFICATION", "G2_CPI_SCOPE_CONFIG", "G2_QUESTIONNAIRE_VERSION",
]);
const TASK52_KEY_SET = new Set<R2AuxiliaryFixtureKey>(R2_AUXILIARY_TASK52_KEYS);

/** G1's chain materializes case/config/scope/version before classification before the assessment. */
export const R2_G1_MATERIALIZATION_ORDER: readonly R2AuxiliaryFixtureKey[] = Object.freeze([
  "G1_CASE", "G1_PI_CLASSIFICATION_CONFIG", "G1_CPI_SCOPE_CONFIG", "G1_QUESTIONNAIRE_VERSION",
  "G1_PI_CASE_CLASSIFICATION", "G1_LOCKED_ASSESSMENT",
]);
/** G1 cleans up in exact reverse of materialization: assessment first, roots last. */
export const R2_G1_CLEANUP_ORDER: readonly R2AuxiliaryFixtureKey[] = Object.freeze([
  "G1_LOCKED_ASSESSMENT", "G1_PI_CASE_CLASSIFICATION", "G1_QUESTIONNAIRE_VERSION", "G1_CPI_SCOPE_CONFIG", "G1_PI_CLASSIFICATION_CONFIG", "G1_CASE",
]);
export const R2_G2_MATERIALIZATION_ORDER: readonly R2AuxiliaryFixtureKey[] = Object.freeze([
  "G2_CASE", "G2_PI_CLASSIFICATION_CONFIG", "G2_CPI_SCOPE_CONFIG", "G2_QUESTIONNAIRE_VERSION",
  "G2_PI_CASE_CLASSIFICATION", "G2_PRIOR_ASSESSMENT", "G2_SUCCESSOR_ASSESSMENT",
]);
/** Only the successor (Class A) is ever cleaned up; the prior chain (Class B/C) is retained forever. */
export const R2_G2_CLEANUP_ORDER: readonly R2AuxiliaryFixtureKey[] = Object.freeze(["G2_SUCCESSOR_ASSESSMENT"]);
/** G2's protected ancestry: a "PASS" means zero unapproved residue, never a deletion attempt on these. */
export const R2_G2_PROTECTED_KEYS: readonly R2AuxiliaryFixtureKey[] = Object.freeze([
  "G2_CASE", "G2_PI_CLASSIFICATION_CONFIG", "G2_PI_CASE_CLASSIFICATION", "G2_CPI_SCOPE_CONFIG", "G2_QUESTIONNAIRE_VERSION", "G2_PRIOR_ASSESSMENT",
]);

const profileKey: Record<CommittedFPersona, R2AuxiliaryFixtureKey> = {
  admin: "PROFILE_ADMIN", complianceOfficer: "PROFILE_COMPLIANCE_OFFICER", relationshipManager: "PROFILE_RELATIONSHIP_MANAGER",
  viewer: "PROFILE_VIEWER", effectiveRole: "PROFILE_EFFECTIVE_ROLE", secondFirm: "PROFILE_SECOND_FIRM",
};
const profileClass: Record<CommittedFPersona, R2FixtureClass> = {
  admin: "B", complianceOfficer: "B", relationshipManager: "B", viewer: "A", effectiveRole: "B", secondFirm: "A",
};
const G_CASE_KEYS = new Set<R2AuxiliaryFixtureKey>(["G1_CASE", "G2_CASE"]);
const G_CONFIG_KEYS = new Set<R2AuxiliaryFixtureKey>(["G1_PI_CLASSIFICATION_CONFIG", "G2_PI_CLASSIFICATION_CONFIG"]);
const G_CLASSIFICATION_KEYS = new Set<R2AuxiliaryFixtureKey>(["G1_PI_CASE_CLASSIFICATION", "G2_PI_CASE_CLASSIFICATION"]);
const G_SCOPE_KEYS = new Set<R2AuxiliaryFixtureKey>(["G1_CPI_SCOPE_CONFIG", "G2_CPI_SCOPE_CONFIG"]);
const G_VERSION_KEYS = new Set<R2AuxiliaryFixtureKey>(["G1_QUESTIONNAIRE_VERSION", "G2_QUESTIONNAIRE_VERSION"]);
const G1_CHAIN_KEYS = new Set<R2AuxiliaryFixtureKey>([
  "G1_CASE", "G1_PI_CLASSIFICATION_CONFIG", "G1_PI_CASE_CLASSIFICATION", "G1_CPI_SCOPE_CONFIG", "G1_QUESTIONNAIRE_VERSION", "G1_LOCKED_ASSESSMENT",
]);
const G2_CLASS_B_KEYS = new Set<R2AuxiliaryFixtureKey>([
  "G2_CASE", "G2_PI_CASE_CLASSIFICATION", "G2_CPI_SCOPE_CONFIG", "G2_QUESTIONNAIRE_VERSION", "G2_PRIOR_ASSESSMENT",
]);

const tableFor = (key: R2AuxiliaryFixtureKey): string =>
  key.startsWith("FUND") ? "funds" : key.startsWith("PROFILE") ? "profiles"
    : key.startsWith("QUESTIONNAIRE") || G_VERSION_KEYS.has(key) ? "cpi_questionnaire_versions"
      : key.startsWith("DOCUMENT_EXTRACTION") ? "document_extractions"
        : key === "EFFECTIVE_ROLE_GRANT" ? "profile_additional_roles"
          : G_CASE_KEYS.has(key) ? "cases"
            : G_CONFIG_KEYS.has(key) ? "pi_classification_config"
              : G_CLASSIFICATION_KEYS.has(key) ? "pi_case_classifications"
                : G_SCOPE_KEYS.has(key) ? "cpi_scope_config" : "cpi_assessments";

const classFor = (key: R2AuxiliaryFixtureKey): R2FixtureClass => {
  if (G1_CHAIN_KEYS.has(key)) return "A";
  if (G2_CLASS_B_KEYS.has(key)) return "B";
  if (key === "G2_PI_CLASSIFICATION_CONFIG") return "C";
  if (key === "G2_SUCCESSOR_ASSESSMENT") return "A";
  if (
    key === "FUND_A"
    || (key.startsWith("PROFILE_") && !["PROFILE_VIEWER", "PROFILE_SECOND_FIRM"].includes(key))
    || key === "QUESTIONNAIRE_A_ACTIVE"
    || key === "EFFECTIVE_ROLE_GRANT"
  ) return "B";
  if (key === "FUND_B") return "A";
  return "C";
};

function auxIdFor(committedF: CommittedFManifest, key: R2AuxiliaryFixtureKey): string {
  const persona = (Object.keys(profileKey) as CommittedFPersona[]).find((item) => profileKey[item] === key);
  if (persona) {
    const id = committedF.auth[persona].actualUserId;
    if (!id) throw new Error("R2 auxiliary profile requires a captured Auth identity.");
    return id;
  }
  return deterministicUuid(committedF.runId, `auxiliary:${key}`);
}
function auxRef(committedF: CommittedFManifest, key: R2AuxiliaryFixtureKey): AuxiliaryFixtureRef {
  return { namespace: "R2_AUXILIARY", key, id: auxIdFor(committedF, key) };
}

/** Builds the ordered parent list for one auxiliary fixture; extended in Task 52 with real G-ancestry. */
function parentsFor(committedF: CommittedFManifest, key: R2AuxiliaryFixtureKey): CombinedFixtureRef[] {
  const persona = (Object.keys(profileKey) as CommittedFPersona[]).find((item) => profileKey[item] === key);
  const firmId = key === "FUND_B" || key === "QUESTIONNAIRE_B_ACTIVE" || key === "PROFILE_SECOND_FIRM"
    ? committedF.fixtureIds.FIRM_B : committedF.fixtureIds.FIRM_A;
  const firmKey = firmId === committedF.fixtureIds.FIRM_A ? "FIRM_A" : "FIRM_B";
  const parents: CombinedFixtureRef[] = [{ namespace: "COMMITTED_F", key: firmKey, id: firmId }];
  if (persona) parents.push({ namespace: "COMMITTED_F_AUTH", persona, actualUserId: auxIdFor(committedF, key) });
  if (key === "DOCUMENT_EXTRACTION_CURRENT") parents.push({ namespace: "COMMITTED_F", key: "F10_KYC_CURRENT", id: committedF.fixtureIds.F10_KYC_CURRENT });
  if (key === "DOCUMENT_EXTRACTION_STALE") parents.push({ namespace: "COMMITTED_F", key: "F10_KYC_STALE", id: committedF.fixtureIds.F10_KYC_STALE });
  if (key === "EFFECTIVE_ROLE_GRANT") parents.push(auxRef(committedF, "PROFILE_EFFECTIVE_ROLE"));
  // --- Task 52 dedicated G-ancestry (never reuses F1-F12, never shared between G1 and G2) ---
  if (key === "G1_CASE" || key === "G2_CASE") {
    parents.push(auxRef(committedF, "FUND_A"), auxRef(committedF, "PROFILE_ADMIN"));
  }
  if (key === "G1_PI_CASE_CLASSIFICATION") {
    parents.push(auxRef(committedF, "G1_CASE"), auxRef(committedF, "G1_PI_CLASSIFICATION_CONFIG"), auxRef(committedF, "PROFILE_ADMIN"));
  }
  if (key === "G2_PI_CASE_CLASSIFICATION") {
    parents.push(auxRef(committedF, "G2_CASE"), auxRef(committedF, "G2_PI_CLASSIFICATION_CONFIG"), auxRef(committedF, "PROFILE_ADMIN"));
  }
  if (key === "G1_LOCKED_ASSESSMENT") {
    parents.push(
      auxRef(committedF, "G1_CASE"), auxRef(committedF, "G1_PI_CASE_CLASSIFICATION"),
      auxRef(committedF, "G1_CPI_SCOPE_CONFIG"), auxRef(committedF, "G1_QUESTIONNAIRE_VERSION"), auxRef(committedF, "PROFILE_ADMIN"),
    );
  }
  // G2_SUCCESSOR_ASSESSMENT deliberately shares the exact same ancestry refs as G2_PRIOR_ASSESSMENT
  // (never QUESTIONNAIRE_A_ACTIVE) -- this is what makes the dedicated-version guarantee structural,
  // not just asserted: see assertGAncestryIntegrity below.
  if (key === "G2_PRIOR_ASSESSMENT" || key === "G2_SUCCESSOR_ASSESSMENT") {
    parents.push(
      auxRef(committedF, "G2_CASE"), auxRef(committedF, "G2_PI_CASE_CLASSIFICATION"),
      auxRef(committedF, "G2_CPI_SCOPE_CONFIG"), auxRef(committedF, "G2_QUESTIONNAIRE_VERSION"), auxRef(committedF, "PROFILE_ADMIN"),
    );
  }
  return parents;
}

export function createR2AuxiliaryFixtureManifest(committedF: CommittedFManifest): R2AuxiliaryFixtureManifest {
  const records = {} as Record<R2AuxiliaryFixtureKey, R2AuxiliaryFixture>;
  for (const key of R2_AUXILIARY_FIXTURE_KEYS) {
    const persona = (Object.keys(profileKey) as CommittedFPersona[]).find((item) => profileKey[item] === key);
    const firmId = key === "FUND_B" || key === "QUESTIONNAIRE_B_ACTIVE" || key === "PROFILE_SECOND_FIRM"
      ? committedF.fixtureIds.FIRM_B : committedF.fixtureIds.FIRM_A;
    const id = auxIdFor(committedF, key);
    const parents = parentsFor(committedF, key);
    records[key] = Object.freeze({
      key, table: tableFor(key), id, marker: committedF.marker, firmId, ...(persona ? { profileId: id } : {}),
      parents: Object.freeze(parents), children: Object.freeze([]),
      consumers: Object.freeze((key.startsWith("G1") ? ["G1"] : key.startsWith("G2") ? ["G2"] : persona ? ["Auth/profile binding", "F-support"] : ["F-support", "cleanup/reconciliation"]) as R2AuxiliaryFixture["consumers"]),
      mutable: classFor(key) === "A", cleanupClass: persona ? profileClass[persona] : classFor(key),
      retentionReason: classFor(key) === "A" ? "exact cleanup after bounded consumer" : "retained immutable history",
      immutableEventReferences: Object.freeze([]), finalState: classFor(key) === "A" ? "absent after cleanup" : "retained",
      provenance: TASK52_KEY_SET.has(key) ? "TASK52" as const : "TASK51" as const,
    });
  }
  const manifest = Object.freeze({ runId: committedF.runId, marker: committedF.marker, records: Object.freeze(records) });
  assertGAncestryIntegrity(committedF, manifest);
  return manifest;
}

function combinedFixtureRefId(committedF: CommittedFManifest, auxiliary: R2AuxiliaryFixtureManifest, ref: CombinedFixtureRef): string | undefined {
  if (ref.namespace === "COMMITTED_F") return committedF.fixtureIds[ref.key];
  if (ref.namespace === "R2_AUXILIARY") return auxiliary.records[ref.key]?.id;
  return committedF.auth[ref.persona].actualUserId;
}
/** The id a ref carries about itself, regardless of which namespace variant it is. */
function combinedFixtureRefOwnId(ref: CombinedFixtureRef): string {
  return ref.namespace === "COMMITTED_F_AUTH" ? ref.actualUserId : ref.id;
}

/** Stable, order-independent signature for comparing parent sets (used to reject wrong-composition rows). */
export function combinedFixtureRefSignature(ref: CombinedFixtureRef): string {
  if (ref.namespace === "COMMITTED_F_AUTH") return `COMMITTED_F_AUTH:${ref.persona}`;
  return `${ref.namespace}:${ref.key}`;
}

/**
 * Fails closed on any violation of the Task 52 dedicated-chain contract:
 *  - every G1/G2 dedicated-chain fixture is owned by FIRM_A;
 *  - every G1/G2 dedicated-chain fixture's non-root parents are either the shared roots (FIRM_A/FUND_A/PROFILE_ADMIN)
 *    or another fixture in the SAME lane (no F1-F12 reuse, no G1<->G2 sharing);
 *  - every parent ref's id actually matches the fixture/persona it claims to reference;
 *  - G2_SUCCESSOR_ASSESSMENT shares the exact same dedicated ancestry chain as G2_PRIOR_ASSESSMENT
 *    (never re-binds to QUESTIONNAIRE_A_ACTIVE or any other shared version).
 */
export function assertGAncestryIntegrity(committedF: CommittedFManifest, auxiliary: R2AuxiliaryFixtureManifest): void {
  const firmAId = committedF.fixtureIds.FIRM_A;
  const laneKeys = (lane: "G1" | "G2") => R2_AUXILIARY_FIXTURE_KEYS.filter((key) => key.startsWith(lane));
  for (const lane of ["G1", "G2"] as const) {
    for (const key of laneKeys(lane)) {
      const record = auxiliary.records[key];
      if (!record) throw new Error(`R2 ${lane} ancestry fixture ${key} is missing from the auxiliary manifest.`);
      if (record.firmId !== firmAId) throw new Error(`R2 ${lane} ancestry fixture ${key} is not owned by FIRM_A.`);
      // The canonical builder is the single source of truth for what this key's parent SET must be:
      // shared roots only, or siblings within the same lane -- never F1-F12, never the other lane.
      // Comparing against it (rather than re-deriving allow-rules here) catches missing parents,
      // substituted parents, and cross-lane/F-suite substitution all in one exact-set check.
      const expectedSignatures = parentsFor(committedF, key).map(combinedFixtureRefSignature).sort();
      const actualSignatures = record.parents.map(combinedFixtureRefSignature).sort();
      if (JSON.stringify(expectedSignatures) !== JSON.stringify(actualSignatures)) {
        throw new Error(`R2 ${lane} ancestry fixture ${key} does not carry its exact frozen parent set.`);
      }
      for (const parent of record.parents) {
        const actualId = combinedFixtureRefId(committedF, auxiliary, parent);
        if (actualId === undefined || actualId !== combinedFixtureRefOwnId(parent)) {
          throw new Error(`R2 ${lane} ancestry fixture ${key} carries a parent reference with a mismatched id.`);
        }
      }
    }
  }
  const priorSignatures = auxiliary.records.G2_PRIOR_ASSESSMENT.parents.map(combinedFixtureRefSignature).sort();
  const successorSignatures = auxiliary.records.G2_SUCCESSOR_ASSESSMENT.parents.map(combinedFixtureRefSignature).sort();
  if (priorSignatures.length !== successorSignatures.length || !priorSignatures.every((sig, index) => sig === successorSignatures[index])) {
    throw new Error("R2 G2 successor assessment does not share the dedicated ancestry chain with the prior assessment.");
  }
  const forbiddenSharedVersionIds = new Set([
    auxiliary.records.QUESTIONNAIRE_A_ACTIVE.id, auxiliary.records.QUESTIONNAIRE_A_INACTIVE.id, auxiliary.records.QUESTIONNAIRE_B_ACTIVE.id,
  ]);
  const successorVersionRef = auxiliary.records.G2_SUCCESSOR_ASSESSMENT.parents.find(
    (ref): ref is AuxiliaryFixtureRef => ref.namespace === "R2_AUXILIARY" && ref.key === "G2_QUESTIONNAIRE_VERSION",
  );
  if (!successorVersionRef || forbiddenSharedVersionIds.has(successorVersionRef.id)) {
    throw new Error("R2 G2 successor assessment must bind its own dedicated questionnaire version, never a shared one.");
  }
}

/** Fails closed if a caller attempts to clean up any Class B/C fixture in G2's protected, retained ancestry. */
export function assertAuxiliaryCleanupTargetsSafe(
  auxiliary: R2AuxiliaryFixtureManifest,
  targets: readonly R2AuxiliaryFixtureKey[],
): void {
  for (const key of targets) {
    if (R2_G2_PROTECTED_KEYS.includes(key)) {
      throw new Error(`R2 cleanup attempted on protected retained G2 ancestry fixture ${key}.`);
    }
    const record = auxiliary.records[key];
    if (!record || record.cleanupClass !== "A") {
      throw new Error(`R2 cleanup attempted on a non-disposable fixture ${key}.`);
    }
  }
}

export function createR2CombinedFixtureView(committedF: CommittedFManifest, auxiliary: R2AuxiliaryFixtureManifest): R2CombinedFixtureView {
  if (committedF.runId !== auxiliary.runId || committedF.marker !== auxiliary.marker) throw new Error("R2 combined manifests have different run attribution.");
  const ids = [...Object.values(committedF.fixtureIds), ...Object.values(auxiliary.records).map((row) => row.id)];
  if (new Set(ids).size !== ids.length || ids.includes(COMMITTED_F_BOOTSTRAP_FIRM_ID)) throw new Error("R2 manifest IDs collide or claim the bootstrap anchor.");
  assertGAncestryIntegrity(committedF, auxiliary);
  return Object.freeze({ committedF, auxiliary });
}
export function validateCombinedFixtureRef(view: R2CombinedFixtureView, ref: CombinedFixtureRef): void {
  if (ref.namespace === "COMMITTED_F" && view.committedF.fixtureIds[ref.key] !== ref.id) throw new Error("Unknown committed fixture reference.");
  if (ref.namespace === "R2_AUXILIARY" && view.auxiliary.records[ref.key]?.id !== ref.id) throw new Error("Unknown auxiliary fixture reference.");
  if (ref.namespace === "COMMITTED_F_AUTH" && view.committedF.auth[ref.persona].actualUserId !== ref.actualUserId) throw new Error("Unknown Auth reference.");
}
