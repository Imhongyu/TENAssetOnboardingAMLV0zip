import type { FixtureManifest } from "./types";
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

export interface RetainedImmutableEvidence {
  readonly eventType: string;
  readonly fixtureKey: string;
  readonly expectedCount: number;
  readonly retentionReason: string;
}

export interface BoundedCommittedConcurrencyPlan {
  readonly lane: "bounded-committed-concurrency";
  readonly marker: string;
  readonly fixtureKeys: readonly string[];
  readonly removableBusinessEffects: readonly string[];
  readonly retainedImmutableEvidence: readonly RetainedImmutableEvidence[];
  readonly expectedFinalCounts: Readonly<Record<string, number>>;
}

export function isRollbackSupported(result: RollbackPreflightResult): boolean {
  return result.support === "SUPPORTED" && result.preferenceApplied === "tx=rollback";
}

export function assertRollbackLaneReady(result: RollbackPreflightResult): void {
  if (!isRollbackSupported(result)) {
    throw new Error("Rollback-isolated acceptance requires verified Preference-Applied: tx=rollback.");
  }
}

export function assertBoundedCommittedConcurrencyPlan(
  manifest: FixtureManifest,
  plan: BoundedCommittedConcurrencyPlan,
): void {
  assertManifestIsTestScoped(manifest);
  if (plan.marker !== manifest.marker || plan.fixtureKeys.length === 0) {
    throw new Error("Committed concurrency plan must bind exact marker and fixture IDs.");
  }
  if (plan.retainedImmutableEvidence.length === 0) {
    throw new Error("Committed concurrency plan must declare retained immutable evidence.");
  }
  if (Object.keys(plan.expectedFinalCounts).length === 0) {
    throw new Error("Committed concurrency plan must declare expected final counts.");
  }
  for (const evidence of plan.retainedImmutableEvidence) {
    if (!evidence.eventType || !evidence.fixtureKey || evidence.expectedCount < 0 || !evidence.retentionReason) {
      throw new Error("Retained immutable evidence is not bounded and attributable.");
    }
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