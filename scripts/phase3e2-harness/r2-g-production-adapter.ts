/**
 * Task #54 — concrete production G1/G2 wiring.
 *
 * This is the ONE new production call site that closes the gap Task #53
 * found: executeR2G1T0T8 and executeR2G2T0T10 existed and were correctly
 * unit-tested, but the real Lane 2 acceptance G path only ever reached
 * InMemoryScenarioIo. This file gives the reviewed production runtime a
 * genuine G1/G2 dispatch: it implements the existing G2Io seam
 * (scenario-executor.ts) with an adapter that, in order:
 *
 *   1. resolves + re-validates the frozen Task #52 27-key auxiliary ancestry
 *      against the just-executed committed-F manifest (reusing
 *      assertGAncestryIntegrity, never re-deriving its rules);
 *   2. runs the frozen, untouched executeR2G1T0T8 rollback-isolated proof
 *      through an injected production transport, then guards + performs its
 *      Class-A auxiliary cleanup in the frozen R2_G1_CLEANUP_ORDER;
 *   3. runs the frozen, untouched executeR2G2T0T10 committed-timeline proof
 *      through an injected production connection-pair transport, then guards
 *      + performs the single-key G2 retention cleanup (R2_G2_CLEANUP_ORDER),
 *      leaving every R2_G2_PROTECTED_KEYS row untouched;
 *   4. reconciles final auxiliary residue (no unexpected mutable residue, no
 *      unapproved/missing/foreign retained referent).
 *
 * Design decision (see phase3e2_task54_g_runtime_wiring.txt): the reviewed
 * Lane 2 scenario dispatch (REQUIRED_LANE2_SCENARIO_IDS in live-acceptance.ts)
 * carries a single "G2" scenario id -- there is no separate "G1" id, and
 * Task #54 deliberately does not add one (that would require widening
 * SCENARIO_CHECKS/REQUIRED_LANE2_SCENARIO_IDS well past "narrowest
 * integration" and risk the frozen regression counts). Both G1 and G2 exact
 * runners are therefore invoked from the ONE existing "G2" scenario dispatch,
 * matching Task #54 Section 8's single "production G scenario dispatch" step.
 *
 * G1/G2 never import or call anything from production-adapters.ts (the F1-F12
 * behavioral user-session transport). A G failure can never fall through to
 * the F path and vice versa.
 */
import type { CommittedFManifest } from "./committed-f-contract";
import { COMMITTED_F_BOOTSTRAP_FIRM_ID } from "./committed-f-contract";
import {
  assertAuxiliaryCleanupTargetsSafe,
  assertGAncestryIntegrity,
  createR2AuxiliaryFixtureManifest,
  createR2CombinedFixtureView,
  R2_AUXILIARY_FIXTURE_KEYS,
  R2_G1_CLEANUP_ORDER,
  R2_G2_CLEANUP_ORDER,
  type R2AuxiliaryFixtureKey,
  type R2AuxiliaryFixtureManifest,
} from "./r2-auxiliary-fixture-manifest";
import {
  executeR2G1T0T8,
  executeR2G2T0T10,
  type R2G1ExactConnection,
  type R2G1ExactReaders,
  type R2G2ExactConnection,
  type R2G2ExactReaders,
} from "./r2-concrete-production-adapter";
import { InMemoryScenarioIo, type G2Io, type G2Request } from "./scenario-executor";
import {
  createReviewedProductionLane2RuntimeFactory,
  type ReviewedLiveRuntimeDependencies,
} from "./runtime-factory";
import type { LiveRuntimeFactory } from "./live-acceptance";

/** Marks a G2Io implementation as the genuine, reviewed R2 production adapter. */
export const R2_PRODUCTION_G_IO_BRAND: unique symbol = Symbol("r2-production-g-io");

export interface R2ProductionGIoAdapter extends G2Io {
  readonly [R2_PRODUCTION_G_IO_BRAND]: true;
}

// --- Narrow injected transport ports (exact shape required by the frozen runners) ---

export interface R2G1ProductionTransport {
  openConnection(): R2G1ExactConnection;
  readonly readers: R2G1ExactReaders;
}

export interface R2G2ProductionTransport {
  openConnection(): R2G2ExactConnection;
  readonly readers: R2G2ExactReaders;
}

export interface R2GAuxiliaryCleanupTarget {
  readonly key: R2AuxiliaryFixtureKey;
  readonly table: string;
  readonly id: string;
  readonly marker: string;
  readonly firmId: string;
}

export interface R2GAuxiliaryCleanupReceipt {
  readonly key: R2AuxiliaryFixtureKey;
  readonly deleted: true;
}

/**
 * Task #74 — a positive, read-only confirmation that a target row is
 * already absent. Distinct from R2GAuxiliaryCleanupReceipt: `deleted: true`
 * asserts "I just physically removed this row"; `absent: true` asserts
 * "I observed this row does not exist" without issuing any DELETE. The G2
 * successor chain uses this receipt shape exactly because its one
 * authorized physical delete already happened at G2-T7 (inside the frozen
 * executeR2G2T0T10); nothing downstream may delete it again (Task #73
 * Decision A).
 */
export interface R2GAuxiliaryAbsenceReceipt {
  readonly key: R2AuxiliaryFixtureKey;
  readonly absent: true;
}

export interface R2GAuxiliaryCleanupTransport {
  cleanupAuxiliaryClassA(request: {
    readonly manifest: CommittedFManifest;
    readonly targets: readonly R2GAuxiliaryCleanupTarget[];
  }): Promise<{ readonly receipts: readonly R2GAuxiliaryCleanupReceipt[] }>;
  /**
   * Task #74 — read-only existence check, never a DELETE. Used exclusively
   * for auxiliary rows whose one authorized physical deletion already
   * happened elsewhere (currently: G2_SUCCESSOR_ASSESSMENT at G2-T7). Must
   * throw if the row is unexpectedly still present -- this is what keeps
   * the outer phase a genuine verification, not a no-op (spec Section 7:
   * "later reconciliation proves its result").
   */
  verifyAuxiliaryAbsent(request: {
    readonly manifest: CommittedFManifest;
    readonly targets: readonly R2GAuxiliaryCleanupTarget[];
  }): Promise<{ readonly receipts: readonly R2GAuxiliaryAbsenceReceipt[] }>;
}

export interface R2GAuxiliaryResidueObservation {
  readonly unexpectedMutableResidue: readonly { readonly table: string; readonly id: string; readonly marker: string }[];
  readonly retainedReferents: readonly { readonly table: string; readonly id: string; readonly marker: string }[];
}

export interface R2GAuxiliaryResidueTransport {
  readAuxiliaryResidue(request: {
    readonly manifest: CommittedFManifest;
    readonly auxiliary: R2AuxiliaryFixtureManifest;
  }): Promise<R2GAuxiliaryResidueObservation>;
}

export interface R2GProductionAdapterConfiguration {
  /** Resolves the exact, already-bootstrapped committed-F manifest for the current run. */
  readonly resolveCommittedFManifest: () => CommittedFManifest;
  readonly g1: R2G1ProductionTransport;
  readonly g2: R2G2ProductionTransport;
  readonly cleanup: R2GAuxiliaryCleanupTransport;
  readonly residue: R2GAuxiliaryResidueTransport;
}

function cleanupTargetsFor(
  auxiliary: R2AuxiliaryFixtureManifest,
  keys: readonly R2AuxiliaryFixtureKey[],
): readonly R2GAuxiliaryCleanupTarget[] {
  return keys.map((key) => {
    const record = auxiliary.records[key];
    return { key, table: record.table, id: record.id, marker: record.marker, firmId: record.firmId };
  });
}

function assertExactCleanupOrder(
  label: string,
  expected: readonly R2AuxiliaryFixtureKey[],
  actual: readonly R2AuxiliaryFixtureKey[],
): void {
  if (actual.length !== expected.length || !actual.every((key, index) => key === expected[index])) {
    throw new Error(`${label} is not the exact frozen cleanup order.`);
  }
}

/** Manifest-bound ownership/run/anchor checks, layered on top of the frozen safety guard below. */
function assertAuxiliaryOwnershipProof(
  manifest: CommittedFManifest,
  auxiliary: R2AuxiliaryFixtureManifest,
  keys: readonly R2AuxiliaryFixtureKey[],
): void {
  for (const key of keys) {
    if (!(R2_AUXILIARY_FIXTURE_KEYS as readonly string[]).includes(key)) {
      throw new Error(`R2 G auxiliary cleanup key ${String(key)} is unknown to the auxiliary manifest.`);
    }
    const record = auxiliary.records[key];
    if (!record) throw new Error(`R2 G auxiliary cleanup key ${String(key)} is not present in the manifest.`);
    if (record.marker !== manifest.marker) {
      throw new Error(`R2 G auxiliary cleanup key ${key} is not attributed to the current run.`);
    }
    if (record.firmId !== manifest.fixtureIds.FIRM_A) {
      throw new Error(`R2 G auxiliary cleanup key ${key} is not owned by FIRM_A.`);
    }
    if (record.id === COMMITTED_F_BOOTSTRAP_FIRM_ID) {
      throw new Error(`R2 G auxiliary cleanup refuses to target the protected bootstrap firm anchor.`);
    }
  }
}

/**
 * Guards the G1 auxiliary Class-A cleanup plan before any cleanup transport
 * call: exact frozen order, the existing Task #52 safety guard (Class A only,
 * never a G2-protected key), and manifest-bound ownership/run/anchor proof.
 */
export function assertG1CleanupPlanSafe(
  manifest: CommittedFManifest,
  auxiliary: R2AuxiliaryFixtureManifest,
  keys: readonly R2AuxiliaryFixtureKey[],
): void {
  assertExactCleanupOrder("R2 G1 cleanup plan", R2_G1_CLEANUP_ORDER, keys);
  assertAuxiliaryCleanupTargetsSafe(auxiliary, keys);
  assertAuxiliaryOwnershipProof(manifest, auxiliary, keys);
}

/**
 * Guards the G2 auxiliary retention cleanup plan (only G2_SUCCESSOR_ASSESSMENT
 * is ever disposable) with the same composed checks as G1's cleanup guard.
 */
export function assertG2RetentionPlanSafe(
  manifest: CommittedFManifest,
  auxiliary: R2AuxiliaryFixtureManifest,
  keys: readonly R2AuxiliaryFixtureKey[],
): void {
  assertExactCleanupOrder("R2 G2 retention cleanup plan", R2_G2_CLEANUP_ORDER, keys);
  assertAuxiliaryCleanupTargetsSafe(auxiliary, keys);
  assertAuxiliaryOwnershipProof(manifest, auxiliary, keys);
}

function assertCleanupReceiptsExact(
  targets: readonly R2GAuxiliaryCleanupTarget[],
  receipts: readonly R2GAuxiliaryCleanupReceipt[],
): void {
  if (receipts.length !== targets.length) {
    throw new Error("R2 G auxiliary cleanup receipt count does not match the exact target list.");
  }
  for (let index = 0; index < targets.length; index += 1) {
    if (receipts[index].key !== targets[index].key || receipts[index].deleted !== true) {
      throw new Error("R2 G auxiliary cleanup receipt is not an exact, ordered, positive confirmation.");
    }
  }
}

async function performGuardedCleanup(
  manifest: CommittedFManifest,
  auxiliary: R2AuxiliaryFixtureManifest,
  keys: readonly R2AuxiliaryFixtureKey[],
  transport: R2GAuxiliaryCleanupTransport,
): Promise<void> {
  const targets = cleanupTargetsFor(auxiliary, keys);
  const result = await transport.cleanupAuxiliaryClassA({ manifest, targets });
  assertCleanupReceiptsExact(targets, result.receipts);
}

function assertAbsenceReceiptsExact(
  targets: readonly R2GAuxiliaryCleanupTarget[],
  receipts: readonly R2GAuxiliaryAbsenceReceipt[],
): void {
  if (receipts.length !== targets.length) {
    throw new Error("R2 G auxiliary absence-verification receipt count does not match the exact target list.");
  }
  for (let index = 0; index < targets.length; index += 1) {
    if (receipts[index].key !== targets[index].key || receipts[index].absent !== true) {
      throw new Error("R2 G auxiliary absence-verification receipt is not an exact, ordered, positive confirmation.");
    }
  }
}

/**
 * Task #74 — the G2 successor chain's outer-phase counterpart to
 * performGuardedCleanup: proves (read-only) that G2-T7's own physical
 * deletion already happened, instead of attempting a second, unauthorized
 * physical delete of the same row (Task #73 Decision A).
 */
async function performGuardedAbsenceVerification(
  manifest: CommittedFManifest,
  auxiliary: R2AuxiliaryFixtureManifest,
  keys: readonly R2AuxiliaryFixtureKey[],
  transport: R2GAuxiliaryCleanupTransport,
): Promise<void> {
  const targets = cleanupTargetsFor(auxiliary, keys);
  const result = await transport.verifyAuxiliaryAbsent({ manifest, targets });
  assertAbsenceReceiptsExact(targets, result.receipts);
}

/**
 * Final residue reconciliation: zero unexpected mutable residue; every
 * required (Class B/C) retained referent present exactly once; no
 * unapproved/extra retained referent; nothing foreign to this run or unknown
 * to the combined manifest universe.
 */
export function assertGAuxiliaryResidueReconciled(
  manifest: CommittedFManifest,
  auxiliary: R2AuxiliaryFixtureManifest,
  observation: R2GAuxiliaryResidueObservation,
): void {
  if (observation.unexpectedMutableResidue.length > 0) {
    throw new Error("R2 G auxiliary reconciliation observed unexpected mutable residue.");
  }
  const knownIds = new Set<string>([
    ...Object.values(manifest.fixtureIds),
    ...Object.values(auxiliary.records).map((record) => record.id),
  ]);
  for (const referent of observation.retainedReferents) {
    if (referent.marker !== manifest.marker) {
      throw new Error("R2 G auxiliary reconciliation observed a cross-run retained referent.");
    }
    if (!knownIds.has(referent.id)) {
      throw new Error("R2 G auxiliary reconciliation observed an unknown auxiliary row.");
    }
  }
  const requiredRetained = Object.values(auxiliary.records).filter((record) => record.cleanupClass !== "A");
  for (const record of requiredRetained) {
    const matches = observation.retainedReferents.filter(
      (referent) => referent.id === record.id && referent.table === record.table,
    );
    if (matches.length !== 1) {
      throw new Error(`R2 G auxiliary reconciliation is missing the required retained referent ${record.key}.`);
    }
  }
  const requiredIds = new Set(requiredRetained.map((record) => record.id));
  for (const referent of observation.retainedReferents) {
    if (!requiredIds.has(referent.id)) {
      throw new Error("R2 G auxiliary reconciliation observed an unapproved retained referent.");
    }
  }
}

function withErrorClass(message: string, errorClass: string, cause: unknown): Error {
  return Object.assign(new Error(message), { errorClass, cause });
}

/**
 * The one concrete production G2Io. Constructing it performs no I/O; every
 * transport call happens only when executeG2 is actually invoked by the
 * reviewed Lane 2 scenario dispatch.
 */
export function createR2ProductionGIoAdapter(
  configuration: R2GProductionAdapterConfiguration,
): R2ProductionGIoAdapter {
  return Object.freeze({
    [R2_PRODUCTION_G_IO_BRAND]: true as const,
    async executeG2(request: G2Request) {
      try {
        const manifest = configuration.resolveCommittedFManifest();
        if (!manifest || manifest.marker !== request.marker) {
          throw withErrorClass(
            "R2 G dispatch manifest is not bound to the current run.",
            "G_MANIFEST_UNBOUND",
            undefined,
          );
        }

        // Never recreate manifest semantics: createR2AuxiliaryFixtureManifest
        // and createR2CombinedFixtureView already call assertGAncestryIntegrity.
        const auxiliary = createR2AuxiliaryFixtureManifest(manifest);
        createR2CombinedFixtureView(manifest, auxiliary);
        assertGAncestryIntegrity(manifest, auxiliary);

        try {
          await executeR2G1T0T8(() => configuration.g1.openConnection(), configuration.g1.readers);
        } catch (error) {
          throw withErrorClass("R2 G1 exact rollback-isolated proof failed.", "G1_EXECUTION_FAILURE", error);
        }
        try {
          assertG1CleanupPlanSafe(manifest, auxiliary, R2_G1_CLEANUP_ORDER);
          await performGuardedCleanup(manifest, auxiliary, R2_G1_CLEANUP_ORDER, configuration.cleanup);
        } catch (error) {
          throw withErrorClass("R2 G1 auxiliary cleanup guard failed.", "G1_CLEANUP_GUARD_FAILURE", error);
        }

        try {
          await executeR2G2T0T10(() => configuration.g2.openConnection(), configuration.g2.readers);
        } catch (error) {
          throw withErrorClass("R2 G2 exact committed-timeline proof failed.", "G2_EXECUTION_FAILURE", error);
        }
        try {
          // Task #74: G2-T7 (inside the just-completed, frozen
          // executeR2G2T0T10 above) already performed G2_SUCCESSOR_
          // ASSESSMENT's one authorized physical deletion. This step no
          // longer attempts a second physical delete of the same row --
          // Task #49/#52's own frozen text assigns that deletion solely to
          // G2-T7 and explicitly states "no further deletion in this
          // chain" (Task #73 Decision A). It instead independently proves,
          // read-only, that G2-T7's deletion actually happened.
          assertG2RetentionPlanSafe(manifest, auxiliary, R2_G2_CLEANUP_ORDER);
          await performGuardedAbsenceVerification(manifest, auxiliary, R2_G2_CLEANUP_ORDER, configuration.cleanup);
        } catch (error) {
          throw withErrorClass("R2 G2 auxiliary retention guard failed.", "G2_RETENTION_GUARD_FAILURE", error);
        }

        try {
          const observation = await configuration.residue.readAuxiliaryResidue({ manifest, auxiliary });
          assertGAuxiliaryResidueReconciled(manifest, auxiliary, observation);
        } catch (error) {
          throw withErrorClass("R2 G auxiliary residue reconciliation failed.", "G_RESIDUE_FAILURE", error);
        }

        return { outcome: "success" as const };
      } catch (error) {
        const errorClass = (error as { errorClass?: string } | undefined)?.errorClass ?? "UNEXPECTED_EXECUTION_ERROR";
        return { outcome: "error" as const, errorClass };
      }
    },
  });
}

/**
 * No-in-memory-production-fallback gate (Task #54 Section 4/19). Only the
 * genuinely branded concrete R2 adapter above may pass; a plain
 * InMemoryScenarioIo -- or anything else lacking the brand -- fails closed
 * before any dependency is otherwise used.
 */
export function assertR2ProductionGIoBinding(g2Io: G2Io | undefined): asserts g2Io is R2ProductionGIoAdapter {
  if (g2Io instanceof InMemoryScenarioIo) {
    throw new Error("R2-bound production Lane 2 G dispatch must not use the in-memory scenario adapter.");
  }
  if (!g2Io || (g2Io as Partial<R2ProductionGIoAdapter>)[R2_PRODUCTION_G_IO_BRAND] !== true) {
    throw new Error(
      "R2-bound production Lane 2 G dispatch requires the concrete R2 production G1/G2 adapter; no fallback is permitted.",
    );
  }
}

/**
 * Additive, stricter production factory seam used for genuinely R2-bound Lane
 * 2 runs. It never modifies createReviewedProductionLane2RuntimeFactory or
 * its existing accepted callers -- it only adds the G-binding gate in front
 * of it. State A (no G transport registered) fails synchronously here, before
 * any dependency is otherwise touched; state B (a fake but branded transport,
 * as used by Task #54's own tests) passes through unchanged; state C (a
 * future reviewed live transport) is not implemented by this task, and no
 * environment variable read anywhere in this file can move A to C.
 */
export function createR2BoundProductionLane2RuntimeFactory(
  dependencies: ReviewedLiveRuntimeDependencies,
): LiveRuntimeFactory {
  assertR2ProductionGIoBinding(dependencies.g2Io);
  return createReviewedProductionLane2RuntimeFactory(dependencies);
}
