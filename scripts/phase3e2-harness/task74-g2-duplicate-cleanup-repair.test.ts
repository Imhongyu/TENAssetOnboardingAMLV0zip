/**
 * Task #74 — G2 duplicate successor cleanup repair regression.
 *
 * Proves, with an explicit physical-delete counter (not inference from a
 * pass/fail message alone):
 *
 *   1. Reproduction: under the OLD (pre-Task-#74) design -- G2-T7's own
 *      internal deletion followed by a second, outer physical-delete
 *      attempt on the same row -- the second attempt reports zero rows
 *      deleted, which is exactly the condition that used to throw
 *      G2_RETENTION_GUARD_FAILURE and block Task #57.
 *   2. Repaired behavior: driving the ACTUAL current
 *      `createR2ProductionGIoAdapter` (r2-g-production-adapter.ts) shows the
 *      G2 successor is physically deleted exactly once (at G2-T7, inside
 *      the frozen executeR2G2T0T10), and the outer phase performs only a
 *      read-only absence verification -- never a second DELETE -- then
 *      succeeds.
 *   3. The outer absence verification is not a no-op: if the row were
 *      (hypothetically) still present when the outer phase checks, the run
 *      fails closed with the same G2_RETENTION_GUARD_FAILURE error class.
 *
 * No live network, database, Auth, MFA, or Supabase project is touched
 * anywhere in this file -- every transport is a local, in-process fake.
 */
import {
  bindCommittedFAuthUser,
  COMMITTED_F_PERSONAS,
  createCommittedFManifest,
  type CommittedFManifest,
} from "./committed-f-contract";
import { deterministicUuid } from "./types";
import { createR2AuxiliaryFixtureManifest, type R2AuxiliaryFixtureManifest } from "./r2-auxiliary-fixture-manifest";
import {
  createR2ProductionGIoAdapter,
  type R2G1ProductionTransport,
  type R2G2ProductionTransport,
  type R2GAuxiliaryCleanupTransport,
  type R2GAuxiliaryResidueTransport,
} from "./r2-g-production-adapter";
import type {
  R2G1ExactConnection,
  R2G1ExactReaders,
  R2G2ExactConnection,
  R2G2ExactReaders,
} from "./r2-concrete-production-adapter";
import type { G2Request } from "./scenario-executor";

let checks = 0;
const expect = (ok: boolean, message: string): void => {
  checks += 1;
  if (!ok) throw new Error(message);
};

function buildManifest(runId: string): CommittedFManifest {
  let manifest = createCommittedFManifest(runId);
  for (const persona of COMMITTED_F_PERSONAS) {
    manifest = bindCommittedFAuthUser(manifest, persona, deterministicUuid(runId, `task74-test:${persona}`));
  }
  return manifest;
}

const g2Request = (marker: string): G2Request => ({ marker } as unknown as G2Request);

/**
 * Models exactly the real transport's DELETE-by-id semantics
 * (r2-live-g-transport.ts): the first attempt against a present row
 * succeeds (rowCount 1) and flips it absent; every attempt after that
 * reports rowCount 0, matching real Postgres behavior for a row that no
 * longer exists.
 */
function makeSuccessorStore() {
  let present = true;
  let attempts = 0;
  let successes = 0;
  return {
    attemptPhysicalDelete(): { readonly rowCount: number } {
      attempts += 1;
      if (!present) return { rowCount: 0 };
      present = false;
      successes += 1;
      return { rowCount: 1 };
    },
    isPresent: () => present,
    attemptCount: () => attempts,
    successCount: () => successes,
  };
}

function goodG1Transport(): R2G1ProductionTransport {
  const connection = (id: string): R2G1ExactConnection => ({
    connectionId: id,
    begin: async () => {},
    lockLockedAssessment: async () => {},
    attemptConflictingUpdate: async () => "blocked-timeout" as const,
    assertNoWrite: async () => {},
    assertLockedRowUnchanged: async () => {},
    rollback: async () => {},
  });
  let opened = 0;
  return {
    openConnection: () => connection(`g1-conn-${(opened += 1)}`),
    readers: {
      readT0: async () => ({ unchanged: true, auditCount: 0, securityCount: 0, residueCount: 0 }),
      readT8: async () => ({ unchanged: true, auditCount: 0, securityCount: 0, referentCount: 0, residueCount: 0 }),
    } satisfies R2G1ExactReaders,
  };
}

/**
 * The one place this test differs from a generic "good" G2 fake: its
 * connection's `cleanupRemovableSuccessorEffects` is wired to the shared
 * `store`, so the G2-T7 step (inside the frozen, unmodified
 * executeR2G2T0T10) performs a genuine, countable physical delete -- the
 * same one the real live transport performs against Postgres.
 */
function g2TransportWithStore(
  store: ReturnType<typeof makeSuccessorStore>,
  options: { readonly skipInternalCleanup?: boolean } = {},
): R2G2ProductionTransport {
  const connection = (id: string): R2G2ExactConnection => ({
    connectionId: id,
    begin: async () => {},
    writeSupersession: async () => {},
    commit: async () => {},
    observeCommittedSupersession: async () => {},
    rejectStaleAction: async () => {},
    cleanupRemovableSuccessorEffects: async () => {
      if (options.skipInternalCleanup) return;
      const result = store.attemptPhysicalDelete();
      if (result.rowCount !== 1) {
        throw new Error("R2 G2 cleanupRemovableSuccessorEffects expected exactly one deleted row, got " + result.rowCount + ".");
      }
    },
    rollback: async () => {},
  });
  let opened = 0;
  return {
    openConnection: () => connection(`g2-conn-${(opened += 1)}`),
    readers: {
      readT0: async () => ({ priorUnsuperseded: true, successorAbsent: true }),
      readT8: async () => ({ priorRetained: true, successorEffectsAbsent: true }),
      readT9: async () => ({ auditCount: 1, securityCount: 0, privacySafe: true }),
      readT10: async () => ({ exactReferents: true, residueCount: 0 }),
    } satisfies R2G2ExactReaders,
  };
}

function requiredRetainedReferents(auxiliary: R2AuxiliaryFixtureManifest) {
  return Object.values(auxiliary.records)
    .filter((record) => record.cleanupClass !== "A")
    .map((record) => ({ table: record.table, id: record.id, marker: record.marker }));
}

function goodResidueTransport(auxiliary: R2AuxiliaryFixtureManifest): R2GAuxiliaryResidueTransport {
  return {
    readAuxiliaryResidue: async () => ({
      unexpectedMutableResidue: [],
      retainedReferents: requiredRetainedReferents(auxiliary),
    }),
  };
}

async function run(): Promise<void> {
  // === 1. Reproduction: OLD double-physical-delete design fails on the second attempt ===
  {
    const store = makeSuccessorStore();
    const first = store.attemptPhysicalDelete(); // models G2-T7's own, always-authorized deletion
    expect(first.rowCount === 1, "Reproduction: the first (G2-T7) physical delete must report exactly one deleted row.");
    const second = store.attemptPhysicalDelete(); // models the OLD outer "G2 retention cleanup" duplicate attempt
    expect(second.rowCount === 0, "Reproduction: a second physical delete attempt on the same already-deleted row must report zero rows -- this is exactly the condition that used to throw G2_RETENTION_GUARD_FAILURE.");
    expect(store.attemptCount() === 2, "Reproduction must show exactly two physical delete attempts under the OLD double-cleanup design.");
    expect(store.successCount() === 1, "Reproduction must show only the first delete attempt actually removed a row.");
  }

  // === 2. Repaired behavior: the ACTUAL current adapter code, exactly-one physical delete ===
  {
    const manifest = buildManifest("TASK74REPAIR");
    const auxiliary = createR2AuxiliaryFixtureManifest(manifest);
    const store = makeSuccessorStore();
    const calls: string[] = [];

    const cleanup: R2GAuxiliaryCleanupTransport = {
      cleanupAuxiliaryClassA: async ({ targets }) => {
        // Still legitimately used for the unrelated G1 chain; must never be
        // asked to touch the G2 successor after the repair.
        calls.push(...targets.map((target) => `cleanup:${target.key}`));
        return { receipts: targets.map((target) => ({ key: target.key, deleted: true as const })) };
      },
      verifyAuxiliaryAbsent: async ({ targets }) => {
        calls.push(...targets.map((target) => `verify-absent:${target.key}`));
        for (const target of targets) {
          if (target.key === "G2_SUCCESSOR_ASSESSMENT" && store.isPresent()) {
            throw new Error("G2 successor unexpectedly still present at outer absence-verification time.");
          }
        }
        return { receipts: targets.map((target) => ({ key: target.key, absent: true as const })) };
      },
    };

    const adapter = createR2ProductionGIoAdapter({
      resolveCommittedFManifest: () => manifest,
      g1: goodG1Transport(),
      g2: g2TransportWithStore(store),
      cleanup,
      residue: goodResidueTransport(auxiliary),
    });
    const response = await adapter.executeG2(g2Request(manifest.marker));
    expect(response.outcome === "success", `Repaired G2 path did not succeed: ${JSON.stringify(response)}`);
    expect(store.attemptCount() === 1, "Repaired behavior must attempt exactly one physical delete for the G2 successor.");
    expect(store.successCount() === 1, "Repaired behavior's one physical delete must have succeeded.");
    expect(!calls.includes("cleanup:G2_SUCCESSOR_ASSESSMENT"), "Repaired behavior must not issue a second physical delete (cleanupAuxiliaryClassA) for the G2 successor.");
    expect(calls.includes("verify-absent:G2_SUCCESSOR_ASSESSMENT"), "Repaired behavior must run the read-only outer absence verification for the G2 successor.");
  }

  // === 3. Outer verification must fail closed, not become a no-op ===
  {
    const manifest = buildManifest("TASK74FAILCLOSED");
    const auxiliary = createR2AuxiliaryFixtureManifest(manifest);
    const store = makeSuccessorStore();

    const cleanup: R2GAuxiliaryCleanupTransport = {
      cleanupAuxiliaryClassA: async ({ targets }) => ({ receipts: targets.map((target) => ({ key: target.key, deleted: true as const })) }),
      verifyAuxiliaryAbsent: async () => {
        throw new Error("R2 G auxiliary absence verification expected G2_SUCCESSOR_ASSESSMENT to be absent, but found a row.");
      },
    };

    // G2-T7's own internal cleanup is deliberately skipped here to model a
    // hypothetical genuine failure -- proving the outer check still catches
    // it instead of unconditionally passing.
    const adapter = createR2ProductionGIoAdapter({
      resolveCommittedFManifest: () => manifest,
      g1: goodG1Transport(),
      g2: g2TransportWithStore(store, { skipInternalCleanup: true }),
      cleanup,
      residue: goodResidueTransport(auxiliary),
    });
    const response = await adapter.executeG2(g2Request(manifest.marker));
    expect(
      response.outcome === "error" && (response as { errorClass?: string }).errorClass === "G2_RETENTION_GUARD_FAILURE",
      "Outer absence verification did not fail closed when the G2 successor was unexpectedly still present.",
    );
  }

  console.log(`Task 74 G2 duplicate cleanup repair tests: ${checks} / ${checks} PASS`);
}

run().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
