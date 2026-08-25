import type { ParameterizedCleanupOperation, TypedCleanupTarget } from "./safety";
import { assertManifestIsTestScoped } from "./safety";
import type {
  BoundedCommittedConcurrencyPlan,
  Lane2FinalState,
  RetainedImmutableEvidence,
} from "./stages";
import type { FixtureKey, FixtureManifest } from "./types";
import type {
  ExactFixtureProbe,
  ExactFixtureStore,
  SyntheticFixturePayload,
} from "./fixture-provisioner";
import { tableForFixtureKind } from "./fixture-provisioner";

export type CleanupEvidenceResult = "CLEANED" | "ALREADY_ABSENT" | "CLEANUP_INCOMPLETE";

export interface PerFixtureCleanupEvidence {
  readonly objectType: string;
  readonly table: string;
  readonly exactId: string;
  readonly runId: string;
  readonly ownershipVerified: boolean;
  readonly preCleanupCount: number;
  readonly affectedCount: number;
  readonly postCleanupCount: number;
  readonly result: CleanupEvidenceResult;
}

export interface ImmutableEvidenceReconciliation {
  readonly runId: string;
  readonly actor: string | null;
  readonly fixtureIds: readonly string[];
  readonly eventCategory: "audit" | "security";
  readonly eventType: string;
  readonly expectedBoundedCount: number;
  readonly observedBoundedCount: number;
  readonly attributionStatus: "ATTRIBUTED" | "UNATTRIBUTED" | "COUNT_MISMATCH";
}

export interface CleanupReconciliation {
  readonly status: "cleaned" | "failed";
  readonly evidence: readonly PerFixtureCleanupEvidence[];
  readonly immutableEvidence: readonly ImmutableEvidenceReconciliation[];
  readonly affectedOperationCount: number;
  readonly unresolvedFixtureKeys: readonly FixtureKey[];
}

export interface CatalogExactTarget {
  readonly table: TypedCleanupTarget["table"];
  readonly exactId: string;
  readonly runId: string;
  readonly marker: string;
  readonly fixtureKey: FixtureKey;
}

export interface CatalogCleanupIo {
  verifyExact(target: CatalogExactTarget): Promise<{
    readonly probe: ExactFixtureProbe;
    readonly preCleanupCount: number;
    readonly ownershipVerified: boolean;
  }>;
  deleteExact(target: CatalogExactTarget): Promise<{ readonly affectedCount: number }>;
  countExact(target: CatalogExactTarget): Promise<number>;
  readImmutableEvidence(
    manifest: FixtureManifest,
    plan: BoundedCommittedConcurrencyPlan,
  ): Promise<readonly ImmutableEvidenceReconciliation[]>;
}

export interface AuthClosureReader {
  isClosed(manifest: FixtureManifest): boolean;
}

/**
 * Evidence observations must match the approved declaration one-for-one.
 * Category/count similarities are never enough to attribute retained evidence
 * to this synthetic run.
 */
export function assertImmutableEvidenceReconciliation(
  manifest: FixtureManifest,
  plan: BoundedCommittedConcurrencyPlan,
  observed: readonly ImmutableEvidenceReconciliation[],
): void {
  if (observed.length !== plan.retainedImmutableEvidence.length) {
    throw new Error("Immutable evidence coverage does not match the approved declaration.");
  }
  const matched = new Set<number>();
  for (const item of observed) {
    if (
      item.runId !== manifest.runId
      || item.attributionStatus !== "ATTRIBUTED"
      || item.observedBoundedCount !== item.expectedBoundedCount
      || !Number.isInteger(item.observedBoundedCount)
      || item.observedBoundedCount < 1
      || item.fixtureIds.length !== 1
    ) {
      throw new Error("Immutable evidence observation is incomplete or not attributable.");
    }
    const index = plan.retainedImmutableEvidence.findIndex(
      (expected, position) =>
        !matched.has(position)
        && expected.category === item.eventCategory
        && expected.eventType === item.eventType
        && expected.actorProfileId === item.actor
        && expected.fixtureId === item.fixtureIds[0]
        && expected.expectedCount === item.expectedBoundedCount,
    );
    if (index < 0) {
      throw new Error("Immutable evidence observation is outside the approved declaration.");
    }
    matched.add(index);
  }
}

function targetFromOperation(operation: ParameterizedCleanupOperation): CatalogExactTarget {
  return {
    table: operation.target.table,
    exactId: operation.target.fixtureId,
    runId: operation.target.runMarker.startsWith("PHASE3E2_TEST_")
      ? operation.target.runMarker.slice("PHASE3E2_TEST_".length)
      : "",
    marker: operation.target.runMarker,
    fixtureKey: operation.target.fixtureKey,
  };
}

function payloadFromProbe(target: CatalogExactTarget, probe: ExactFixtureProbe): SyntheticFixturePayload {
  if (!probe.ownership) throw new Error("Exact fixture ownership metadata is absent.");
  return {
    id: target.exactId,
    runId: probe.ownership.runId,
    marker: probe.ownership.marker,
    objectType: probe.ownership.objectType,
    table: probe.ownership.table,
    expectedDisposition: "remove",
    attributes: {},
  };
}

/**
 * Catalog cleanup consumes only the typed, non-executable operations produced
 * by the reviewed cleanup model. The catalog adapter is the sole IO boundary;
 * it has no broad or raw-query method.
 */
export class CatalogVerifiedCleanupAdapter {
  constructor(
    private readonly catalog: CatalogCleanupIo,
    private readonly authClosure: AuthClosureReader,
    private readonly onFixtureCleaned?: (fixtureKey: FixtureKey) => void,
  ) {}

  async cleanup(
    manifest: FixtureManifest,
    plan: readonly ParameterizedCleanupOperation[],
    approvedPlan: BoundedCommittedConcurrencyPlan,
  ): Promise<CleanupReconciliation> {
    assertManifestIsTestScoped(manifest);
    const evidence: PerFixtureCleanupEvidence[] = [];
    const unresolvedFixtureKeys: FixtureKey[] = [];

    for (const operation of plan) {
      if (
        operation.kind !== "catalog-verification-required"
        || operation.executable !== false
        || operation.target.fixtureId !== manifest.fixtures[operation.target.fixtureKey]
        || operation.target.runMarker !== manifest.marker
        || operation.target.table !== tableForFixtureKind(manifest.fixtureDescriptors[operation.target.fixtureKey].kind)
      ) {
        throw new Error("Cleanup operation is not an exact, manifest-bound typed target.");
      }

      const target = targetFromOperation(operation);
      const verified = await this.catalog.verifyExact(target);
      if (!verified.ownershipVerified && verified.preCleanupCount > 0) {
        evidence.push({
          objectType: manifest.fixtureDescriptors[target.fixtureKey].kind,
          table: target.table,
          exactId: target.exactId,
          runId: target.runId,
          ownershipVerified: false,
          preCleanupCount: verified.preCleanupCount,
          affectedCount: 0,
          postCleanupCount: verified.preCleanupCount,
          result: "CLEANUP_INCOMPLETE",
        });
        unresolvedFixtureKeys.push(target.fixtureKey);
        continue;
      }
      if (verified.preCleanupCount === 0) {
        evidence.push({
          objectType: manifest.fixtureDescriptors[target.fixtureKey].kind,
          table: target.table,
          exactId: target.exactId,
          runId: target.runId,
          ownershipVerified: verified.ownershipVerified,
          preCleanupCount: 0,
          affectedCount: 0,
          postCleanupCount: 0,
          result: "ALREADY_ABSENT",
        });
        continue;
      }
      if (!verified.ownershipVerified) {
        unresolvedFixtureKeys.push(target.fixtureKey);
        continue;
      }

      const deletion = await this.catalog.deleteExact(target);
      const postCleanupCount = await this.catalog.countExact(target);
      const clean = verified.preCleanupCount === 1
        && deletion.affectedCount === 1
        && postCleanupCount === 0;
      evidence.push({
        objectType: manifest.fixtureDescriptors[target.fixtureKey].kind,
        table: target.table,
        exactId: target.exactId,
        runId: target.runId,
        ownershipVerified: true,
        preCleanupCount: verified.preCleanupCount,
        affectedCount: deletion.affectedCount,
        postCleanupCount,
        result: clean ? "CLEANED" : "CLEANUP_INCOMPLETE",
      });
      if (clean) this.onFixtureCleaned?.(target.fixtureKey);
      else unresolvedFixtureKeys.push(target.fixtureKey);
    }

    const immutableEvidence = await this.catalog.readImmutableEvidence(manifest, approvedPlan);
    let immutableOkay = true;
    try {
      assertImmutableEvidenceReconciliation(manifest, approvedPlan, immutableEvidence);
    } catch {
      immutableOkay = false;
    }
    return {
      status: unresolvedFixtureKeys.length === 0 && immutableOkay ? "cleaned" : "failed",
      evidence: Object.freeze(evidence),
      immutableEvidence: Object.freeze(immutableEvidence),
      affectedOperationCount: evidence.filter((item) => item.result === "CLEANED").length,
      unresolvedFixtureKeys: Object.freeze(unresolvedFixtureKeys),
    };
  }

  async readFinalState(
    manifest: FixtureManifest,
    plan: BoundedCommittedConcurrencyPlan,
  ): Promise<Lane2FinalState> {
    assertManifestIsTestScoped(manifest);
    const removableBusinessEffects = await Promise.all(
      plan.removableBusinessEffects.map(async (effect) => {
        const target: CatalogExactTarget = {
          table: tableForFixtureKind(manifest.fixtureDescriptors[effect.fixtureKey].kind),
          exactId: effect.fixtureId,
          runId: manifest.runId,
          marker: manifest.marker,
          fixtureKey: effect.fixtureKey,
        };
        const count = await this.catalog.countExact(target);
        return { ...effect, observedResidualState: count === 0 ? "absent" as const : "present" as const };
      }),
    );
    const immutableEvidence = await this.catalog.readImmutableEvidence(manifest, plan);
    assertImmutableEvidenceReconciliation(manifest, plan, immutableEvidence);
    if (removableBusinessEffects.some((effect) => effect.observedResidualState === "present")) {
      throw new Error("An approved removable synthetic effect remains after cleanup.");
    }
    return {
      lane: "bounded-committed-concurrency",
      residualFixtureRows: 0,
      removableBusinessEffects,
      retainedImmutableEvidence: plan.retainedImmutableEvidence as readonly RetainedImmutableEvidence[],
    };
  }
}

/**
 * Local catalog fake backed by exact fixture rows. It intentionally derives
 * ownership from a single exact probe and cannot perform a broad lookup.
 */
export class InMemoryCatalogCleanupIo implements CatalogCleanupIo {
  private readonly evidenceOverrides = new Map<string, ImmutableEvidenceReconciliation[]>();

  constructor(private readonly store: ExactFixtureStore) {}

  setImmutableEvidence(
    runId: string,
    evidence: readonly ImmutableEvidenceReconciliation[],
  ): void {
    this.evidenceOverrides.set(runId, [...evidence]);
  }

  async verifyExact(target: CatalogExactTarget): Promise<{
    readonly probe: ExactFixtureProbe;
    readonly preCleanupCount: number;
    readonly ownershipVerified: boolean;
  }> {
    const probe = await this.store.inspect({ table: target.table, id: target.exactId });
    const preCleanupCount = probe.exists && probe.id === target.exactId ? 1 : 0;
    const ownershipVerified = preCleanupCount === 0
      || (
        probe.ownership?.runId === target.runId
        && probe.ownership.marker === target.marker
        && probe.ownership.table === target.table
      );
    return { probe, preCleanupCount, ownershipVerified };
  }

  async deleteExact(target: CatalogExactTarget): Promise<{ readonly affectedCount: number }> {
    const verified = await this.verifyExact(target);
    if (!verified.ownershipVerified || verified.preCleanupCount === 0) return { affectedCount: 0 };
    return this.store.deleteExact(payloadFromProbe(target, verified.probe));
  }

  async countExact(target: CatalogExactTarget): Promise<number> {
    const probe = await this.store.inspect({ table: target.table, id: target.exactId });
    return probe.exists && probe.id === target.exactId ? 1 : 0;
  }

  async readImmutableEvidence(
    manifest: FixtureManifest,
    plan: BoundedCommittedConcurrencyPlan,
  ): Promise<readonly ImmutableEvidenceReconciliation[]> {
    const override = this.evidenceOverrides.get(manifest.runId);
    if (override) return Object.freeze([...override]);
    return Object.freeze(plan.retainedImmutableEvidence.map((item) => ({
      runId: manifest.runId,
      actor: item.actorProfileId,
      fixtureIds: [item.fixtureId],
      eventCategory: item.category,
      eventType: item.eventType,
      expectedBoundedCount: item.expectedCount,
      observedBoundedCount: item.expectedCount,
      attributionStatus: "ATTRIBUTED" as const,
    })));
  }
}