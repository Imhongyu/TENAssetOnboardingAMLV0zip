import type { FixtureKey, FixtureManifest } from "./types";
import { assertExplicitExecutionApproval, assertManifestIsTestScoped } from "./safety";

export type StageName =
  | "provision"
  | "preapply"
  | "migration-application"
  | "catalog"
  | "behavior"
  | "concurrency"
  | "cleanup"
  | "zero-residue";

export interface HarnessStage {
  readonly name: StageName;
  readonly mode: "local-only" | "live-read-only" | "live-mutation";
  readonly requires: readonly string[];
  readonly produces: readonly string[];
  readonly stopOnFailure: true;
}

export type RollbackSupport = "UNKNOWN" | "SUPPORTED" | "UNSUPPORTED";

export interface RollbackPreflightResult {
  readonly support: RollbackSupport;
  readonly preferenceApplied: string | undefined;
}

export type ImmutableEvidenceCategory = "audit" | "security";

export interface RetainedImmutableEvidence {
  readonly category: ImmutableEvidenceCategory;
  readonly eventType: string;
  readonly fixtureKey: FixtureKey;
  readonly fixtureId: string;
  /** Observed immutable-event actor profile, or null when no profile FK exists. */
  readonly actorProfileId: string | null;
  /** Observed immutable-event case FK, or null when no case FK exists. */
  readonly caseId: string | null;
  /** Observed immutable-event firm FK, or null when no firm FK exists. */
  readonly firmId: string | null;
  readonly expectedCount: number;
  readonly retentionReason: string;
}

/** A committed removable business effect bound to an exact manifest fixture. */
export interface RemovableBusinessEffect {
  readonly fixtureKey: FixtureKey;
  readonly fixtureId: string;
  readonly effect: string;
}

/** A local or future-live observation of one declared removable effect. */
export interface ObservedRemovableBusinessEffect {
  readonly fixtureKey: FixtureKey;
  readonly fixtureId: string;
  readonly effect: string;
  readonly observedResidualState: "absent" | "present";
}

/** Typed final counts for Lane 2. No open string-keyed record is accepted. */
export interface Lane2FinalCounts {
  readonly retainedAuditEvents: number;
  readonly retainedSecurityEvents: number;
  readonly residualBusinessRows: 0;
}

export interface BoundedCommittedConcurrencyPlan {
  readonly lane: "bounded-committed-concurrency";
  readonly marker: string;
  readonly fixtureKeys: readonly FixtureKey[];
  readonly fixtureIds: Readonly<Partial<Record<FixtureKey, string>>>;
  readonly removableBusinessEffects: readonly RemovableBusinessEffect[];
  readonly retainedImmutableEvidence: readonly RetainedImmutableEvidence[];
  readonly expectedFinalCounts: Lane2FinalCounts;
}

export function isRollbackSupported(result: RollbackPreflightResult): boolean {
  return result.support === "SUPPORTED" && result.preferenceApplied === "tx=rollback";
}

export function assertRollbackLaneReady(result: RollbackPreflightResult): void {
  if (!isRollbackSupported(result)) {
    throw new Error("Rollback-isolated acceptance requires verified Preference-Applied: tx=rollback.");
  }
}

function retainedEvidenceReferencesSyntheticCleanupTarget(
  evidence: RetainedImmutableEvidence,
  manifest: FixtureManifest,
): boolean {
  const syntheticProfileIds = new Set(Object.values(manifest.users));
  const syntheticFixtureIds = new Set(Object.values(manifest.fixtures));
  const references = [
    { id: evidence.actorProfileId, syntheticIds: syntheticProfileIds },
    { id: evidence.caseId, syntheticIds: syntheticFixtureIds },
    { id: evidence.firmId, syntheticIds: syntheticFixtureIds },
  ];
  return references.some(({ id, syntheticIds }) => id !== null && (!id || syntheticIds.has(id)));
}

export function assertBoundedCommittedConcurrencyPlan(
  manifest: FixtureManifest,
  plan: BoundedCommittedConcurrencyPlan,
): void {
  assertManifestIsTestScoped(manifest);
  if (plan.lane !== "bounded-committed-concurrency") {
    throw new Error("Committed concurrency plan has the wrong lane.");
  }
  if (plan.marker !== manifest.marker || plan.fixtureKeys.length === 0) {
    throw new Error("Committed concurrency plan must bind exact marker and fixture IDs.");
  }
  for (const key of plan.fixtureKeys) {
    if (!manifest.fixtures[key]) {
      throw new Error("Committed concurrency plan references an unknown fixture key.");
    }
    if (plan.fixtureIds[key] !== manifest.fixtures[key]) {
      throw new Error("Committed concurrency plan fixture UUID does not match the manifest.");
    }
  }
  if (Object.keys(plan.fixtureIds).length !== plan.fixtureKeys.length) {
    throw new Error("Committed concurrency plan carries fixture IDs outside its declared keys.");
  }
  if (plan.removableBusinessEffects.length === 0) {
    throw new Error("Committed concurrency plan must declare its removable business effects.");
  }
  const removableEffectIdentities = new Set<string>();
  for (const effect of plan.removableBusinessEffects) {
    if (!effect.effect) {
      throw new Error("A removable business effect must describe itself.");
    }
    if (!plan.fixtureKeys.includes(effect.fixtureKey)) {
      throw new Error("A removable business effect references a fixture outside the plan.");
    }
    if (effect.fixtureId !== manifest.fixtures[effect.fixtureKey]) {
      throw new Error("A removable business effect UUID does not match the manifest.");
    }
    const identity = `${effect.fixtureKey}\u0000${effect.fixtureId}\u0000${effect.effect}`;
    if (removableEffectIdentities.has(identity)) {
      throw new Error("Committed concurrency plan declares a removable business effect more than once.");
    }
    removableEffectIdentities.add(identity);
  }
  if (plan.retainedImmutableEvidence.length === 0) {
    throw new Error("Committed concurrency plan must declare retained immutable evidence.");
  }
  let expectedAuditTotal = 0;
  let expectedSecurityTotal = 0;
  for (const evidence of plan.retainedImmutableEvidence) {
    if (
      !evidence.eventType
      || !evidence.retentionReason
      || (evidence.category !== "audit" && evidence.category !== "security")
      || !Number.isInteger(evidence.expectedCount)
      || evidence.expectedCount < 1
      || retainedEvidenceReferencesSyntheticCleanupTarget(evidence, manifest)
    ) {
      throw new Error("Retained immutable evidence is not bounded, attributable, or safe to retain after synthetic profile/case/firm cleanup.");
    }
    if (!plan.fixtureKeys.includes(evidence.fixtureKey)) {
      throw new Error("Retained immutable evidence references a fixture outside the plan.");
    }
    if (evidence.fixtureId !== manifest.fixtures[evidence.fixtureKey]) {
      throw new Error("Retained immutable evidence UUID does not match the manifest.");
    }
    if (evidence.category === "audit") expectedAuditTotal += evidence.expectedCount;
    else expectedSecurityTotal += evidence.expectedCount;
  }
  const counts = plan.expectedFinalCounts;
  if (
    !Number.isInteger(counts.retainedAuditEvents)
    || !Number.isInteger(counts.retainedSecurityEvents)
    || counts.retainedAuditEvents < 0
    || counts.retainedSecurityEvents < 0
    || counts.residualBusinessRows !== 0
  ) {
    throw new Error("Committed concurrency final counts are not typed and bounded.");
  }
  if (counts.retainedAuditEvents !== expectedAuditTotal) {
    throw new Error("Audit final count does not reconcile with declared audit evidence.");
  }
  if (counts.retainedSecurityEvents !== expectedSecurityTotal) {
    throw new Error("Security final count does not reconcile with declared security evidence.");
  }
}

/**
 * Lane-aware final-state models. Lane 1 is zero-residue by construction; Lane
 * 2 retains exactly its declared bounded immutable evidence. Immutable
 * evidence is never a deletion target in either lane.
 */
export interface Lane1FinalState {
  readonly lane: "rollback-isolated";
  readonly residualFixtureRows: 0;
  readonly retainedImmutableEvidence: readonly [];
}

export interface Lane2FinalState {
  readonly lane: "bounded-committed-concurrency";
  readonly residualFixtureRows: 0;
  readonly removableBusinessEffects: readonly ObservedRemovableBusinessEffect[];
  readonly retainedImmutableEvidence: readonly RetainedImmutableEvidence[];
}

export type LaneFinalState = Lane1FinalState | Lane2FinalState;

/**
 * Lane 2 final states are only meaningful against the reviewed, approved
 * bounded plan: the actual retained evidence must equal the approved
 * declaration exactly — same identities, same counts, no extras — and the
 * approved typed final counts must reconcile with the observed evidence.
 */
export function assertLaneFinalState(
  manifest: FixtureManifest,
  state: LaneFinalState,
  approvedPlan?: BoundedCommittedConcurrencyPlan,
): void {
  assertManifestIsTestScoped(manifest);
  if (state.residualFixtureRows !== 0) {
    throw new Error("Every lane must end with zero residual synthetic business rows.");
  }
  if (state.lane === "rollback-isolated") {
    if (state.retainedImmutableEvidence.length !== 0) {
      throw new Error("Lane 1 must end with zero retained immutable evidence.");
    }
    return;
  }
  if (!approvedPlan) {
    throw new Error("Lane 2 final state requires the approved bounded concurrency plan.");
  }
  assertBoundedCommittedConcurrencyPlan(manifest, approvedPlan);
  if (state.removableBusinessEffects.length !== approvedPlan.removableBusinessEffects.length) {
    throw new Error("Lane 2 final state does not represent every approved removable business effect exactly once.");
  }
  const matchedRemovableEffects = new Set<number>();
  for (const effect of state.removableBusinessEffects) {
    if (
      !effect.effect
      || effect.fixtureId !== manifest.fixtures[effect.fixtureKey]
      || effect.observedResidualState !== "absent"
    ) {
      throw new Error("Lane 2 removable business effect is not proven absent against its exact manifest fixture.");
    }
    const index = approvedPlan.removableBusinessEffects.findIndex(
      (approved, position) =>
        !matchedRemovableEffects.has(position)
        && approved.fixtureKey === effect.fixtureKey
        && approved.fixtureId === effect.fixtureId
        && approved.effect === effect.effect,
    );
    if (index < 0) {
      throw new Error("Lane 2 final state includes an undeclared or duplicate removable business effect.");
    }
    matchedRemovableEffects.add(index);
  }
  if (state.retainedImmutableEvidence.length === 0) {
    throw new Error("Lane 2 final state must carry its bounded retained evidence.");
  }
  if (state.retainedImmutableEvidence.length !== approvedPlan.retainedImmutableEvidence.length) {
    throw new Error("Lane 2 final state does not match the approved retained-evidence declaration.");
  }
  const matched = new Set<number>();
  let observedAuditTotal = 0;
  let observedSecurityTotal = 0;
  for (const evidence of state.retainedImmutableEvidence) {
    if (
      !evidence.eventType
      || !evidence.retentionReason
      || (evidence.category !== "audit" && evidence.category !== "security")
      || !Number.isInteger(evidence.expectedCount)
      || evidence.expectedCount < 1
      || evidence.fixtureId !== manifest.fixtures[evidence.fixtureKey]
      || retainedEvidenceReferencesSyntheticCleanupTarget(evidence, manifest)
    ) {
      throw new Error("Lane 2 retained evidence is not bounded to the manifest or safe to retain after synthetic profile/case/firm cleanup.");
    }
    const index = approvedPlan.retainedImmutableEvidence.findIndex(
      (approved, position) =>
        !matched.has(position)
        && approved.category === evidence.category
        && approved.eventType === evidence.eventType
        && approved.fixtureKey === evidence.fixtureKey
        && approved.fixtureId === evidence.fixtureId
        && approved.actorProfileId === evidence.actorProfileId
        && approved.caseId === evidence.caseId
        && approved.firmId === evidence.firmId
        && approved.expectedCount === evidence.expectedCount,
    );
    if (index < 0) {
      throw new Error("Lane 2 retained evidence includes an entry outside the approved plan.");
    }
    matched.add(index);
    if (evidence.category === "audit") observedAuditTotal += evidence.expectedCount;
    else observedSecurityTotal += evidence.expectedCount;
  }
  if (
    observedAuditTotal !== approvedPlan.expectedFinalCounts.retainedAuditEvents
    || observedSecurityTotal !== approvedPlan.expectedFinalCounts.retainedSecurityEvents
  ) {
    throw new Error("Lane 2 observed per-category evidence does not reconcile with the approved final counts.");
  }
}

export const HARNESS_STAGES: readonly HarnessStage[] = [
  {
    name: "provision",
    mode: "live-mutation",
    requires: [
      "separate execution authorization",
      "fresh run ID",
      "empty or verified-absent manifest IDs",
      "no real identity selected",
    ],
    produces: ["redacted manifest", "fresh AAL1 sessions", "fresh verified AAL2 sessions"],
    stopOnFailure: true,
  },
  {
    name: "preapply",
    mode: "live-read-only",
    requires: ["valid synthetic personas", "fixture graph", "023 still unapplied"],
    produces: ["pre-application catalog artifact"],
    stopOnFailure: true,
  },
  {
    name: "migration-application",
    mode: "live-mutation",
    requires: ["all preapply checks", "exact immutable SHA-256"],
    produces: ["redacted psql transcript"],
    stopOnFailure: true,
  },
  {
    name: "catalog",
    mode: "live-read-only",
    requires: ["023 application success"],
    produces: ["Phase E catalog results"],
    stopOnFailure: true,
  },
  {
    name: "behavior",
    mode: "live-mutation",
    requires: [
      "catalog pass",
      "real AAL1/AAL2 sessions",
      "rollback support verified for rollback-isolated calls",
    ],
    produces: ["Phase F results using rollback-only audit-producing tests"],
    stopOnFailure: true,
  },
  {
    name: "concurrency",
    mode: "live-mutation",
    requires: [
      "behavior pass",
      "two independent persistent sessions",
      "bounded retained immutable evidence for committed visibility",
    ],
    produces: ["Phase G timing/result artifact"],
    stopOnFailure: true,
  },
  {
    name: "cleanup",
    mode: "live-mutation",
    requires: ["all committed fixture rows are manifest-scoped", "audit treatment accepted"],
    produces: ["redacted cleanup transcript"],
    stopOnFailure: true,
  },
  {
    name: "zero-residue",
    mode: "live-read-only",
    requires: ["cleanup pass"],
    produces: ["zero-residue verification"],
    stopOnFailure: true,
  },
];

export const ACCEPTANCE_CASE_IDS = [
  "E1", "E2", "E3", "E4", "E5", "E6",
  "F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10", "F11", "F12",
  "G1", "G2",
] as const;

export function planForReview(manifest: FixtureManifest): string[] {
  assertManifestIsTestScoped(manifest);
  return HARNESS_STAGES.map(
    (stage) => `${stage.name}: ${stage.mode}; stop-on-failure=${stage.stopOnFailure}`,
  );
}

/**
 * Deliberately has no caller in this review package. Future reviewed runners
 * must call it before a live-mutation stage, then use exact manifest IDs only.
 */
export function gateLiveMutation(
  manifest: FixtureManifest,
  approval: string | undefined,
): void {
  assertManifestIsTestScoped(manifest);
  assertExplicitExecutionApproval(manifest, approval);
}