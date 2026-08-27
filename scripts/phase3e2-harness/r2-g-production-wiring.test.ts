/**
 * Task #54 tests: production G1/G2 wiring + auxiliary cleanup/retention
 * integration. Every transport here is a local fake; no network, database,
 * Auth, or MFA call is ever made.
 */
import {
  bindCommittedFAuthUser,
  COMMITTED_F_BOOTSTRAP_FIRM_ID,
  COMMITTED_F_PERSONAS,
  createCommittedFManifest,
  createCommittedFPlanFromManifest,
  type CommittedFManifest,
  type CommittedFPlan,
  type CommittedFRequest,
  type ExpectedAuditEvent,
} from "./committed-f-contract";
import { deterministicUuid, MIGRATION_023_SHA256 } from "./types";
import {
  assertAuxiliaryCleanupTargetsSafe,
  assertGAncestryIntegrity,
  createR2AuxiliaryFixtureManifest,
  R2_G1_CLEANUP_ORDER,
  R2_G2_CLEANUP_ORDER,
  type AuxiliaryFixtureRef,
  type R2AuxiliaryFixtureKey,
  type R2AuxiliaryFixtureManifest,
} from "./r2-auxiliary-fixture-manifest";
import {
  assertG1CleanupPlanSafe,
  assertG2RetentionPlanSafe,
  assertGAuxiliaryResidueReconciled,
  assertR2ProductionGIoBinding,
  createR2BoundProductionLane2RuntimeFactory,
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
import { createR2ConcreteProductionAdapterBundle, type R2ConcreteProductionAdapterConfiguration } from "./r2-concrete-production-adapter";
import { composeR2CommittedFExecutionAdapter, type R2ProductionExecutionSupport } from "./r2-production-adapter-bundle";
import { InMemoryAuthLifecycle, runBoundAuthorization } from "./runtime-factory";
import { InMemoryExactFixtureStore } from "./fixture-provisioner";
import { InMemoryScenarioIo, type G2Request } from "./scenario-executor";
import { InMemoryCatalogCleanupIo } from "./cleanup-adapter";
import {
  LIVE_EXECUTION_ENABLEMENT,
  REQUIRED_LANE2_SCENARIO_IDS,
  REVIEWED_RUNTIME_FLAG,
  runLane2Acceptance,
} from "./live-acceptance";
import type { BindingProof, CommittedFOperationResult } from "./production-adapters";

let checks = 0;
const expect = (ok: boolean, message: string): void => {
  checks += 1;
  if (!ok) throw new Error(message);
};
async function throws(action: () => unknown | Promise<unknown>, message: string): Promise<void> {
  try {
    await action();
  } catch {
    checks += 1;
    return;
  }
  throw new Error(message);
}
async function passes(action: () => unknown | Promise<unknown>, message: string): Promise<void> {
  try {
    await action();
    checks += 1;
  } catch (error) {
    throw new Error(`${message}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function buildManifest(runId: string): CommittedFManifest {
  let manifest = createCommittedFManifest(runId);
  for (const persona of COMMITTED_F_PERSONAS) {
    manifest = bindCommittedFAuthUser(manifest, persona, deterministicUuid(runId, `g-wiring:${persona}`));
  }
  return manifest;
}

const g2Request = (marker: string): G2Request => ({ marker } as unknown as G2Request);

// --- fake G1/G2/cleanup/residue transports -----------------------------------

function makeG1Connection(id: string, calls: string[], patch: Partial<R2G1ExactConnection> = {}): R2G1ExactConnection {
  return {
    connectionId: id,
    begin: async () => { calls.push(`${id}.begin`); },
    lockLockedAssessment: async () => { calls.push(`${id}.lock`); },
    attemptConflictingUpdate: async () => { calls.push(`${id}.attempt`); return "blocked-timeout" as const; },
    assertNoWrite: async () => { calls.push(`${id}.no-write`); },
    assertLockedRowUnchanged: async () => { calls.push(`${id}.unchanged`); },
    rollback: async () => { calls.push(`${id}.rollback`); },
    ...patch,
  };
}
function goodG1Readers(): R2G1ExactReaders {
  return {
    readT0: async () => ({ unchanged: true, auditCount: 0, securityCount: 0, residueCount: 0 }),
    readT8: async () => ({ unchanged: true, auditCount: 0, securityCount: 0, referentCount: 0, residueCount: 0 }),
  };
}
function g1Transport(calls: string[], options: {
  readonly connectionPatchA?: Partial<R2G1ExactConnection>;
  readonly connectionPatchB?: Partial<R2G1ExactConnection>;
  readonly readers?: R2G1ExactReaders;
  readonly sameId?: boolean;
} = {}): R2G1ProductionTransport {
  let opened = 0;
  return {
    openConnection: () => {
      opened += 1;
      const id = options.sameId ? "g1-conn-shared" : `g1-conn-${opened}`;
      return makeG1Connection(id, calls, opened === 1 ? options.connectionPatchA : options.connectionPatchB);
    },
    readers: options.readers ?? goodG1Readers(),
  };
}

function makeG2Connection(id: string, calls: string[], patch: Partial<R2G2ExactConnection> = {}): R2G2ExactConnection {
  return {
    connectionId: id,
    begin: async () => { calls.push(`${id}.begin`); },
    writeSupersession: async () => { calls.push(`${id}.write`); },
    commit: async () => { calls.push(`${id}.commit`); },
    observeCommittedSupersession: async () => { calls.push(`${id}.observe`); },
    rejectStaleAction: async () => { calls.push(`${id}.reject`); },
    rollback: async () => { calls.push(`${id}.rollback`); },
    cleanupRemovableSuccessorEffects: async () => { calls.push(`${id}.cleanup`); },
    ...patch,
  };
}
function goodG2Readers(): R2G2ExactReaders {
  return {
    readT0: async () => ({ priorUnsuperseded: true, successorAbsent: true }),
    readT8: async () => ({ priorRetained: true, successorEffectsAbsent: true }),
    readT9: async () => ({ auditCount: 1, securityCount: 0, privacySafe: true }),
    readT10: async () => ({ exactReferents: true, residueCount: 0 }),
  };
}
function g2Transport(calls: string[], options: {
  readonly connectionPatchA?: Partial<R2G2ExactConnection>;
  readonly connectionPatchB?: Partial<R2G2ExactConnection>;
  readonly readers?: R2G2ExactReaders;
  readonly sameId?: boolean;
} = {}): R2G2ProductionTransport {
  let opened = 0;
  return {
    openConnection: () => {
      opened += 1;
      const id = options.sameId ? "g2-conn-shared" : `g2-conn-${opened}`;
      return makeG2Connection(id, calls, opened === 1 ? options.connectionPatchA : options.connectionPatchB);
    },
    readers: options.readers ?? goodG2Readers(),
  };
}

function goodCleanupTransport(calls: string[]): R2GAuxiliaryCleanupTransport {
  return {
    cleanupAuxiliaryClassA: async ({ targets }) => {
      calls.push(...targets.map((target) => `cleanup:${target.key}`));
      return { receipts: targets.map((target) => ({ key: target.key, deleted: true as const })) };
    },
    // Task #74 -- read-only counterpart: the G2 successor's one authorized
    // physical delete already happened at G2-T7, so this fake reports
    // absence without ever deleting anything itself.
    verifyAuxiliaryAbsent: async ({ targets }) => {
      calls.push(...targets.map((target) => `verify-absent:${target.key}`));
      return { receipts: targets.map((target) => ({ key: target.key, absent: true as const })) };
    },
  };
}
function failingCleanupTransport(): R2GAuxiliaryCleanupTransport {
  return {
    cleanupAuxiliaryClassA: async () => { throw new Error("cleanup transport denied."); },
    verifyAuxiliaryAbsent: async () => { throw new Error("absence verification transport denied."); },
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

function goodAdapterConfig(manifest: CommittedFManifest, auxiliary: R2AuxiliaryFixtureManifest, calls: string[]) {
  return {
    resolveCommittedFManifest: () => manifest,
    g1: g1Transport(calls),
    g2: g2Transport(calls),
    cleanup: goodCleanupTransport(calls),
    residue: goodResidueTransport(auxiliary),
  };
}

async function run(): Promise<void> {
  // === Section 16/17: production G1 and G2 call-graph proofs ===============
  {
    const manifest = buildManifest("TASK54G1CALL");
    const auxiliary = createR2AuxiliaryFixtureManifest(manifest);
    const calls: string[] = [];
    const adapter = createR2ProductionGIoAdapter(goodAdapterConfig(manifest, auxiliary, calls));
    const response = await adapter.executeG2(g2Request(manifest.marker));
    expect(response.outcome === "success", "Production G1/G2 dispatch did not succeed on the fully-fake good path.");

    const reachedG1 = calls.some((c) => c.endsWith(".lock")) && calls.some((c) => c.endsWith(".attempt")) && calls.some((c) => c.endsWith(".no-write"));
    expect(reachedG1, "Production G1 dispatch did not reach executeR2G1T0T8 through the injected fake connection.");
    const twoG1Connections = new Set(calls.filter((c) => c.startsWith("g1-conn-")).map((c) => c.split(".")[0]));
    expect(twoG1Connections.size === 2, "Production G1 dispatch did not open exactly two distinct fake connections.");

    const reachedG2 = calls.some((c) => c.endsWith(".write")) && calls.some((c) => c.endsWith(".commit")) && calls.some((c) => c.endsWith(".observe")) && calls.some((c) => c.endsWith(".reject"));
    expect(reachedG2, "Production G2 dispatch did not reach executeR2G2T0T10 through the injected fake connection pair.");
    const twoG2Connections = new Set(calls.filter((c) => c.startsWith("g2-conn-")).map((c) => c.split(".")[0]));
    expect(twoG2Connections.size === 2, "Production G2 dispatch did not open exactly two distinct fake connections.");

    // The proof must fail if G1/G2 were replaced by InMemoryScenarioIo: that
    // adapter never touches any transport, so its call trace is empty and the
    // same call-graph assertion rejects it.
    const assertReached = (trace: readonly string[]) => {
      if (!trace.some((c) => c.endsWith(".lock")) || !trace.some((c) => c.endsWith(".write"))) {
        throw new Error("call graph not reached");
      }
    };
    await passes(() => assertReached(calls), "Call-graph assertion incorrectly rejected the genuine production trace.");
    await throws(() => assertReached([]), "Call-graph assertion did not fail against an InMemoryScenarioIo-equivalent empty trace.");
  }

  // === Section 18: no monkey-patch ==========================================
  {
    const manifest = buildManifest("TASK54NOMONKEY");
    const auxiliary = createR2AuxiliaryFixtureManifest(manifest);
    const calls: string[] = [];
    const adapter = createR2ProductionGIoAdapter(goodAdapterConfig(manifest, auxiliary, calls));
    expect(Object.isFrozen(adapter), "Production G IO adapter must be frozen against post-construction replacement.");
    await throws(() => {
      (adapter as unknown as { executeG2: unknown }).executeG2 = async () => ({ outcome: "success" as const });
    }, "Production G IO adapter allowed its executeG2 method to be monkey-patched after construction.");
  }

  // === Section 19: in-memory rejection / fail closed ========================
  {
    await throws(() => assertR2ProductionGIoBinding(new InMemoryScenarioIo()), "assertR2ProductionGIoBinding accepted an in-memory scenario adapter.");
    await throws(() => assertR2ProductionGIoBinding(undefined), "assertR2ProductionGIoBinding accepted a missing G transport.");

    const store = new InMemoryExactFixtureStore();
    const auth = new InMemoryAuthLifecycle();
    const scenarioIo = new InMemoryScenarioIo();
    await throws(() => createR2BoundProductionLane2RuntimeFactory({
      createAuthAdapters: (persona, context) => auth.createAdapters(persona, context),
      createAal1Session: (persona, context) => auth.createAal1Session(persona, context),
      createAal2Session: (persona, session, context) => auth.createAal2Session(persona, session, context),
      preflight: async () => ({ migrationSha256: MIGRATION_023_SHA256, migration023Applied: true, migration024Absent: true, fixtureIdsAbsent: true, lane2Ready: true }),
      fixtureStore: store,
      scenarioIo,
      g2Io: scenarioIo,
      cleanupCatalog: new InMemoryCatalogCleanupIo(store),
      authClosure: auth,
      createCommittedFExecutionAdapter: () => { throw new Error("must not be reached: construction must fail before this is used."); },
    }), "R2-bound production factory silently accepted an in-memory G2 fallback instead of failing closed.");
  }

  // === Section 20: G1 cleanup call site ======================================
  {
    const manifest = buildManifest("TASK54G1CLEANUP");
    const auxiliary = createR2AuxiliaryFixtureManifest(manifest);

    await passes(() => assertG1CleanupPlanSafe(manifest, auxiliary, R2_G1_CLEANUP_ORDER), "Valid G1 cleanup plan was rejected.");
    await throws(() => assertG1CleanupPlanSafe(manifest, auxiliary, [...R2_G1_CLEANUP_ORDER].reverse()), "G1 cleanup guard accepted an out-of-order cleanup plan.");

    const nonClassA: R2AuxiliaryFixtureManifest = {
      ...auxiliary,
      records: { ...auxiliary.records, G1_LOCKED_ASSESSMENT: { ...auxiliary.records.G1_LOCKED_ASSESSMENT, cleanupClass: "B" } },
    };
    await throws(() => assertG1CleanupPlanSafe(manifest, nonClassA, R2_G1_CLEANUP_ORDER), "G1 cleanup guard accepted a non-Class-A key.");

    const wrongOwner: R2AuxiliaryFixtureManifest = {
      ...auxiliary,
      records: { ...auxiliary.records, G1_LOCKED_ASSESSMENT: { ...auxiliary.records.G1_LOCKED_ASSESSMENT, firmId: manifest.fixtureIds.FIRM_B } },
    };
    await throws(() => assertG1CleanupPlanSafe(manifest, wrongOwner, R2_G1_CLEANUP_ORDER), "G1 cleanup guard accepted a target not owned by FIRM_A.");

    await throws(() => assertAuxiliaryCleanupTargetsSafe(auxiliary, ["G2_CASE" as R2AuxiliaryFixtureKey]), "The shared cleanup safety guard (composed into the G1 call site) accepted a G2-protected key.");
    await throws(() => assertAuxiliaryCleanupTargetsSafe(auxiliary, ["NOT_A_REAL_KEY" as R2AuxiliaryFixtureKey]), "The shared cleanup safety guard (composed into the G1 call site) accepted an unknown key.");

    const anchorPatched: R2AuxiliaryFixtureManifest = {
      ...auxiliary,
      records: { ...auxiliary.records, G1_LOCKED_ASSESSMENT: { ...auxiliary.records.G1_LOCKED_ASSESSMENT, id: COMMITTED_F_BOOTSTRAP_FIRM_ID } },
    };
    await throws(() => assertG1CleanupPlanSafe(manifest, anchorPatched, R2_G1_CLEANUP_ORDER), "G1 cleanup guard accepted the protected bootstrap firm anchor as a target.");

    // Call-site proof: when the guard would reject, the cleanup transport must never be reached.
    const calls: string[] = [];
    const badAuxiliaryAdapter = createR2ProductionGIoAdapter({
      resolveCommittedFManifest: () => manifest,
      g1: g1Transport(calls),
      g2: g2Transport(calls),
      cleanup: failingCleanupTransport(),
      residue: goodResidueTransport(auxiliary),
    });
    const response = await badAuxiliaryAdapter.executeG2(g2Request(manifest.marker));
    expect(response.outcome === "error" && response.errorClass === "G1_CLEANUP_GUARD_FAILURE", "Production G1 path did not fail through the cleanup guard/transport call site.");
  }

  // === Section 21: G2 retention call site ====================================
  {
    const manifest = buildManifest("TASK54G2RETENTION");
    const auxiliary = createR2AuxiliaryFixtureManifest(manifest);

    await passes(
      () => assertGAuxiliaryResidueReconciled(manifest, auxiliary, { unexpectedMutableResidue: [], retainedReferents: requiredRetainedReferents(auxiliary) }),
      "Approved Class B/C retained graph was rejected.",
    );
    await throws(() => assertG2RetentionPlanSafe(manifest, auxiliary, ["G2_CASE" as R2AuxiliaryFixtureKey]), "G2 retention guard accepted an attempted protected-key deletion.");

    const missing = requiredRetainedReferents(auxiliary).slice(1);
    await throws(
      () => assertGAuxiliaryResidueReconciled(manifest, auxiliary, { unexpectedMutableResidue: [], retainedReferents: missing }),
      "G2 retention reconciliation accepted a missing required retained referent.",
    );

    const extra = [...requiredRetainedReferents(auxiliary), { table: "cases", id: deterministicUuid(manifest.runId, "bogus-extra-referent"), marker: manifest.marker }];
    await throws(
      () => assertGAuxiliaryResidueReconciled(manifest, auxiliary, { unexpectedMutableResidue: [], retainedReferents: extra }),
      "G2 retention reconciliation accepted an unapproved extra retained referent.",
    );
  }

  // === Section 22: Task #52 dedicated questionnaire-version binding =========
  {
    const manifest = buildManifest("TASK54QVERSION");
    const auxiliary = createR2AuxiliaryFixtureManifest(manifest);
    const successorVersionRef = auxiliary.records.G2_SUCCESSOR_ASSESSMENT.parents.find(
      (ref): ref is AuxiliaryFixtureRef => ref.namespace === "R2_AUXILIARY" && ref.key === "G2_QUESTIONNAIRE_VERSION",
    );
    expect(!!successorVersionRef && successorVersionRef.id === auxiliary.records.G2_QUESTIONNAIRE_VERSION.id, "G2 successor did not bind its own dedicated Task #52 questionnaire version.");
    const sharedIds = new Set([auxiliary.records.QUESTIONNAIRE_A_ACTIVE.id, auxiliary.records.QUESTIONNAIRE_A_INACTIVE.id, auxiliary.records.QUESTIONNAIRE_B_ACTIVE.id]);
    expect(!!successorVersionRef && !sharedIds.has(successorVersionRef.id), "G2 successor bound a shared F questionnaire version instead of its dedicated Task #52 version.");

    const calls: string[] = [];
    const adapter = createR2ProductionGIoAdapter(goodAdapterConfig(manifest, auxiliary, calls));
    const response = await adapter.executeG2(g2Request(manifest.marker));
    expect(response.outcome === "success", "Real mocked production G2 path did not pass with the genuine dedicated questionnaire-version binding.");

    const corrupted: R2AuxiliaryFixtureManifest = {
      ...auxiliary,
      records: {
        ...auxiliary.records,
        G2_SUCCESSOR_ASSESSMENT: {
          ...auxiliary.records.G2_SUCCESSOR_ASSESSMENT,
          parents: auxiliary.records.G2_SUCCESSOR_ASSESSMENT.parents.map((ref) => (
            ref.namespace === "R2_AUXILIARY" && ref.key === "G2_QUESTIONNAIRE_VERSION"
              ? { ...ref, id: auxiliary.records.QUESTIONNAIRE_A_ACTIVE.id }
              : ref
          )),
        },
      },
    };
    await throws(
      () => assertGAncestryIntegrity(manifest, corrupted),
      "The exact same ancestry check the real production G2 path runs did not reject a shared-version-bound successor.",
    );
  }

  // === Section 24: failure propagation =======================================
  {
    const manifest = buildManifest("TASK54G1CONNFAIL");
    const auxiliary = createR2AuxiliaryFixtureManifest(manifest);
    const calls: string[] = [];
    const adapter = createR2ProductionGIoAdapter({
      resolveCommittedFManifest: () => manifest,
      g1: g1Transport(calls, { connectionPatchA: { begin: async () => { throw new Error("connection refused"); } } }),
      g2: g2Transport(calls),
      cleanup: goodCleanupTransport(calls),
      residue: goodResidueTransport(auxiliary),
    });
    const response = await adapter.executeG2(g2Request(manifest.marker));
    expect(response.outcome === "error" && response.errorClass === "G1_EXECUTION_FAILURE", "G1 connection failure did not propagate as a Lane 2 failure.");
  }
  {
    const manifest = buildManifest("TASK54G1ROLLBACKFAIL");
    const auxiliary = createR2AuxiliaryFixtureManifest(manifest);
    const calls: string[] = [];
    const adapter = createR2ProductionGIoAdapter({
      resolveCommittedFManifest: () => manifest,
      g1: g1Transport(calls, { connectionPatchA: { rollback: async () => { throw new Error("rollback failed"); } } }),
      g2: g2Transport(calls),
      cleanup: goodCleanupTransport(calls),
      residue: goodResidueTransport(auxiliary),
    });
    const response = await adapter.executeG2(g2Request(manifest.marker));
    expect(response.outcome === "error" && response.errorClass === "G1_EXECUTION_FAILURE", "G1 rollback failure did not propagate as a Lane 2 failure.");
  }
  {
    const manifest = buildManifest("TASK54G1MISMATCH");
    const auxiliary = createR2AuxiliaryFixtureManifest(manifest);
    const calls: string[] = [];
    const badReaders: R2G1ExactReaders = {
      readT0: async () => ({ unchanged: true, auditCount: 0, securityCount: 0, residueCount: 0 }),
      readT8: async () => ({ unchanged: false, auditCount: 0, securityCount: 0, referentCount: 0, residueCount: 0 } as unknown as Awaited<ReturnType<R2G1ExactReaders["readT8"]>>),
    };
    const adapter = createR2ProductionGIoAdapter({
      resolveCommittedFManifest: () => manifest,
      g1: g1Transport(calls, { readers: badReaders }),
      g2: g2Transport(calls),
      cleanup: goodCleanupTransport(calls),
      residue: goodResidueTransport(auxiliary),
    });
    const response = await adapter.executeG2(g2Request(manifest.marker));
    expect(response.outcome === "error" && response.errorClass === "G1_EXECUTION_FAILURE", "G1 post-rollback mismatch did not propagate as a Lane 2 failure.");
  }
  {
    const manifest = buildManifest("TASK54G2SAMECONN");
    const auxiliary = createR2AuxiliaryFixtureManifest(manifest);
    const calls: string[] = [];
    const adapter = createR2ProductionGIoAdapter({
      resolveCommittedFManifest: () => manifest,
      g1: g1Transport(calls),
      g2: g2Transport(calls, { sameId: true }),
      cleanup: goodCleanupTransport(calls),
      residue: goodResidueTransport(auxiliary),
    });
    const response = await adapter.executeG2(g2Request(manifest.marker));
    expect(response.outcome === "error" && response.errorClass === "G2_EXECUTION_FAILURE", "G2 same-connection-identity did not propagate as a Lane 2 failure.");
  }
  {
    const manifest = buildManifest("TASK54G2TIMELINE");
    const auxiliary = createR2AuxiliaryFixtureManifest(manifest);
    const calls: string[] = [];
    const adapter = createR2ProductionGIoAdapter({
      resolveCommittedFManifest: () => manifest,
      g1: g1Transport(calls),
      g2: g2Transport(calls, { connectionPatchA: { writeSupersession: async () => { throw new Error("timeline step failed"); } } }),
      cleanup: goodCleanupTransport(calls),
      residue: goodResidueTransport(auxiliary),
    });
    const response = await adapter.executeG2(g2Request(manifest.marker));
    expect(response.outcome === "error" && response.errorClass === "G2_EXECUTION_FAILURE", "G2 timeline failure did not propagate as a Lane 2 failure.");
  }
  {
    const manifest = buildManifest("TASK54G2FINALMISMATCH");
    const auxiliary = createR2AuxiliaryFixtureManifest(manifest);
    const calls: string[] = [];
    const badReaders: R2G2ExactReaders = {
      ...goodG2Readers(),
      readT8: async () => ({ priorRetained: true, successorEffectsAbsent: false } as unknown as Awaited<ReturnType<R2G2ExactReaders["readT8"]>>),
    };
    const adapter = createR2ProductionGIoAdapter({
      resolveCommittedFManifest: () => manifest,
      g1: g1Transport(calls),
      g2: g2Transport(calls, { readers: badReaders }),
      cleanup: goodCleanupTransport(calls),
      residue: goodResidueTransport(auxiliary),
    });
    const response = await adapter.executeG2(g2Request(manifest.marker));
    expect(response.outcome === "error" && response.errorClass === "G2_EXECUTION_FAILURE", "G2 final-state mismatch did not propagate as a Lane 2 failure.");
  }
  {
    const manifest = buildManifest("TASK54G2REFERENTMISMATCH");
    const auxiliary = createR2AuxiliaryFixtureManifest(manifest);
    const calls: string[] = [];
    const badReaders: R2G2ExactReaders = {
      ...goodG2Readers(),
      readT10: async () => ({ exactReferents: true, residueCount: 1 } as unknown as Awaited<ReturnType<R2G2ExactReaders["readT10"]>>),
    };
    const adapter = createR2ProductionGIoAdapter({
      resolveCommittedFManifest: () => manifest,
      g1: g1Transport(calls),
      g2: g2Transport(calls, { readers: badReaders }),
      cleanup: goodCleanupTransport(calls),
      residue: goodResidueTransport(auxiliary),
    });
    const response = await adapter.executeG2(g2Request(manifest.marker));
    expect(response.outcome === "error" && response.errorClass === "G2_EXECUTION_FAILURE", "G2 retained-referent mismatch did not propagate as a Lane 2 failure.");
  }
  {
    const manifest = buildManifest("TASK54GCLEANUPGUARD");
    const auxiliary = createR2AuxiliaryFixtureManifest(manifest);
    const calls: string[] = [];
    let residueReached = false;
    const adapter = createR2ProductionGIoAdapter({
      resolveCommittedFManifest: () => manifest,
      g1: g1Transport(calls),
      g2: g2Transport(calls),
      cleanup: failingCleanupTransport(),
      residue: { readAuxiliaryResidue: async () => { residueReached = true; return { unexpectedMutableResidue: [], retainedReferents: requiredRetainedReferents(auxiliary) }; } },
    });
    const response = await adapter.executeG2(g2Request(manifest.marker));
    expect(response.outcome === "error" && response.errorClass === "G1_CLEANUP_GUARD_FAILURE", "Auxiliary cleanup guard failure did not propagate as a Lane 2 failure.");
    expect(!residueReached, "Residue reconciliation was reached after the cleanup guard failed.");
  }
  {
    const manifest = buildManifest("TASK54GRESIDUEFAIL");
    const auxiliary = createR2AuxiliaryFixtureManifest(manifest);
    const calls: string[] = [];
    const adapter = createR2ProductionGIoAdapter({
      resolveCommittedFManifest: () => manifest,
      g1: g1Transport(calls),
      g2: g2Transport(calls),
      cleanup: goodCleanupTransport(calls),
      residue: { readAuxiliaryResidue: async () => ({ unexpectedMutableResidue: [{ table: "cases", id: "leftover", marker: manifest.marker }], retainedReferents: requiredRetainedReferents(auxiliary) }) },
    });
    const response = await adapter.executeG2(g2Request(manifest.marker));
    expect(response.outcome === "error" && response.errorClass === "G_RESIDUE_FAILURE", "Auxiliary residue failure did not propagate as a Lane 2 failure.");
  }

  // === Section 23: full normal Lane 2 path, mocked production ===============
  {
    const audit = (events: readonly ExpectedAuditEvent[]) => events.map((event) => ({
      eventType: event.eventType, actorUserId: event.actorUserId as string, firmId: event.firmId,
      ...(event.caseId ? { caseId: event.caseId } : {}), entityType: event.entityType, entityId: event.entityId,
      payload: { actor_user_id: event.actorUserId, firm_id: event.firmId, entity_id: event.entityId },
    }));

    class ConcretePorts {
      plan: CommittedFPlan | undefined;
      index = 0;
      private readonly users = new Map<string, BindingProof>();
      private receipt(request: CommittedFRequest) {
        if (request.expectedOutcome === "success") return {
          requestId: request.requestId, statusClass: "2xx" as const, returnedObject: true, attempts: 1 as const,
          returnedId: deterministicUuid(this.plan!.runId, `http:${request.requestId}`), sanitizedBody: { id: "fake" },
        };
        if (request.expectedOutcome === "empty-result") return {
          requestId: request.requestId, statusClass: "2xx" as const, returnedObject: false, attempts: 1 as const, sanitizedBody: [],
        };
        return {
          requestId: request.requestId, statusClass: "4xx" as const, normalizedClass: "AUTHORIZATION_OR_VALIDATION" as const,
          returnedObject: false, attempts: 1 as const, sanitizedBody: { token: "must-redact" },
        };
      }
      private next(): CommittedFOperationResult {
        const request = this.plan?.scenarios.flatMap((s) => s.requests)[this.index++];
        if (!request) throw new Error("Unexpected concrete HTTP call.");
        return { receipt: this.receipt(request), mutations: [], auditEvents: [], securityEventCount: 0 };
      }
      configuration(): R2ConcreteProductionAdapterConfiguration {
        return {
          projectRef: "mponcjvkshoohlilgjcz", projectUrl: "https://mponcjvkshoohlilgjcz.supabase.co",
          auth: {
            passwordFor: () => "local-password",
            totpCode: () => "000000",
            admin: {
              createSyntheticUser: async (request) => {
                const actualUserId = deterministicUuid(request.marker, `auth:${request.persona}`);
                this.users.set(request.persona, {
                  actualUserId, email: request.email, persona: request.persona, marker: request.marker,
                  firm: request.persona === "secondFirm" ? "firm-b" : "firm-a", profileId: `profile-${request.persona}`,
                  primaryRole: "FAKE", additionalRoles: [],
                });
                return { actualUserId };
              },
              readSyntheticUserCreationRecord: async (request) => {
                const proof = this.users.get(request.persona);
                if (!proof || proof.actualUserId !== request.actualUserId || proof.marker !== request.marker) throw new Error("unowned");
                return { actualUserId: proof.actualUserId, email: proof.email, persona: proof.persona, marker: proof.marker };
              },
              readSyntheticUserBinding: async (request) => {
                const proof = this.users.get(request.persona);
                if (!proof || proof.actualUserId !== request.actualUserId || proof.marker !== request.marker) throw new Error("unowned");
                return proof;
              },
              deleteOwnedSyntheticUser: async (request) => {
                const proof = this.users.get(request.persona);
                if (!proof || proof.actualUserId !== request.actualUserId) throw new Error("unowned");
                this.users.delete(request.persona); return { deleted: true as const };
              },
            },
            openUserSession: () => {
              let active: BindingProof | undefined;
              let aal: "aal1" | "aal2" = "aal1";
              return {
                signInWithPassword: async ({ email }) => {
                  active = [...this.users.values()].find((proof) => proof.email === email);
                  if (!active) throw new Error("password failure");
                  aal = "aal1"; return { accessToken: `fake-token-${active.persona}` };
                },
                currentIdentity: async () => {
                  if (!active) throw new Error("no identity");
                  return { ...active, profileUserId: active.actualUserId };
                },
                enrollTotp: async () => ({ factorId: "factor", secret: "secret" }),
                challengeTotp: async () => ({ challengeId: "challenge" }),
                verifyTotp: async () => { aal = "aal2"; },
                currentAal: async () => aal,
              };
            },
          },
          http: { dispatchAuthenticated: async () => this.next() },
          unauthenticatedHttp: { dispatchUnauthenticated: async () => this.next() },
          evidence: {
            snapshotManifestState: async () => ({ scenarioId: "unused", capturedAt: "pre-state", rows: [] }),
            readEventLedger: async () => ({ scenarioId: "unused", auditEvents: [], securityEventCount: 0 }),
          },
          cleanup: { cleanupClassA: async (request) => ({
            receipts: request.targets.map((instruction) => ({ instruction, ownershipVerified: true as const, affectedCount: 1 as const, postconditionSatisfied: true })),
            unexpectedResidueCount: 0,
          }) },
        };
      }
      support(): R2ProductionExecutionSupport {
        return {
          bootstrapFixtureGraph: async ({ manifest }) => {
            let bound = manifest;
            for (const persona of COMMITTED_F_PERSONAS) bound = bindCommittedFAuthUser(bound, persona, bound.auth[persona].actualUserId as string);
            this.plan = createCommittedFPlanFromManifest(bound);
            return { manifest: bound, fixtureGraphProvisioned: true };
          },
          preflightCommittedF: async () => ({ projectRef: "mponcjvkshoohlilgjcz", projectUrl: "https://mponcjvkshoohlilgjcz.supabase.co", migration023Sha256: MIGRATION_023_SHA256, migration024Absent: true }),
          readScenarioObservation: async (scenario) => ({ actualMutations: scenario.expectedMutations, actualAuditEvents: audit(scenario.expectedAuditEvents), actualSecurityEventCount: 0 }),
          readF7SubcheckObservation: async (request) => {
            const scenario = this.plan!.scenarios.find((item) => item.id === "F7")!;
            const index = scenario.requests.findIndex((item) => item.requestId === request.requestId);
            if (index === 0) {
              const id = deterministicUuid(this.plan!.runId, `http:${request.requestId}`); const event = scenario.expectedAuditEvents[0];
              return { actualMutations: [{ ...scenario.expectedMutations[0], rowId: id }], actualAuditEvents: [{ ...audit([event])[0], entityId: id, payload: { actor_user_id: event.actorUserId, firm_id: event.firmId, entity_id: id } }], actualSecurityEventCount: 0 };
            }
            return { actualMutations: index === 4 ? [scenario.expectedMutations[1]] : [], actualAuditEvents: index === 4 ? [audit([scenario.expectedAuditEvents[1]])[0]] : [], actualSecurityEventCount: 0 };
          },
          isOwnedFixtureCreated: async () => true, readUnexpectedResidue: async () => [],
        };
      }
    }

    const ports = new ConcretePorts();
    const bundle = createR2ConcreteProductionAdapterBundle(ports.configuration());
    const auth = new InMemoryAuthLifecycle();
    const store = new InMemoryExactFixtureStore();
    const scenarioIo = new InMemoryScenarioIo();
    const gCalls: string[] = [];
    const gIo = createR2ProductionGIoAdapter({
      resolveCommittedFManifest: () => ports.plan!.manifest,
      g1: g1Transport(gCalls),
      g2: g2Transport(gCalls),
      cleanup: goodCleanupTransport(gCalls),
      residue: { readAuxiliaryResidue: async ({ auxiliary }) => ({ unexpectedMutableResidue: [], retainedReferents: requiredRetainedReferents(auxiliary) }) },
    });
    const factory = createR2BoundProductionLane2RuntimeFactory({
      createAuthAdapters: (persona, context) => auth.createAdapters(persona, context),
      createAal1Session: (persona, context) => auth.createAal1Session(persona, context),
      createAal2Session: (persona, session, context) => auth.createAal2Session(persona, session, context),
      preflight: async () => ({ migrationSha256: MIGRATION_023_SHA256, migration023Applied: true, migration024Absent: true, fixtureIdsAbsent: true, lane2Ready: true }),
      fixtureStore: store, scenarioIo, g2Io: gIo, cleanupCatalog: new InMemoryCatalogCleanupIo(store), authClosure: auth,
      createCommittedFExecutionAdapter: () => composeR2CommittedFExecutionAdapter(bundle, ports.support()),
    });
    const report = await runLane2Acceptance(["--lane2", "--confirm-live-acceptance", REVIEWED_RUNTIME_FLAG], {
      NODE_ENV: "test", PHASE3E2_HARNESS_EXECUTE: LIVE_EXECUTION_ENABLEMENT,
      PHASE3E2_HARNESS_LIVE_AUTHORIZATION: runBoundAuthorization("TASK54FULLPATH"),
      SUPABASE_URL: "https://synthetic.invalid.example", SUPABASE_ANON_KEY: "fake", SUPABASE_SERVICE_ROLE_KEY: "fake", PHASE3E2_DATABASE_URL: "postgresql://synthetic.invalid.example/database",
    }, { runIdFactory: () => "TASK54FULLPATH", createRuntime: factory });

    expect(report.classification === "PASS", `Full mocked-production Lane 2 path (F1-F12 + G1 + G2 + cleanup/retention reconciliation) did not pass: ${report.message}`);
    expect(report.scenarioCounts.scheduled === REQUIRED_LANE2_SCENARIO_IDS.length + 12, "F1-F12 were not all scheduled alongside the reviewed Lane 2 scenario set.");
    expect(gCalls.some((c) => c.endsWith(".lock")) && gCalls.some((c) => c.endsWith(".write")), "Full normal path did not reach the concrete G1/G2 exact runners.");
    expect(gCalls.some((c) => c.startsWith("cleanup:")), "Full normal path did not reach the auxiliary cleanup/retention call site.");
    // Task #74: the G1 chain is still physically deleted by the outer
    // cleanup call, but the G2 successor must NOT be -- its one authorized
    // physical delete already happened at G2-T7 (the ".cleanup" trace entry
    // from the fake G2 connection above). The outer phase must only verify
    // its absence.
    expect(!gCalls.includes("cleanup:G2_SUCCESSOR_ASSESSMENT"), "Full normal path issued a duplicate outer physical delete for the G2 successor.");
    expect(gCalls.includes("verify-absent:G2_SUCCESSOR_ASSESSMENT"), "Full normal path did not run the outer read-only absence verification for the G2 successor.");
    expect(gCalls.some((c) => c.endsWith(".cleanup")), "Full normal path did not reach G2-T7's own internal successor cleanup.");
  }

  console.log(`Task 54 production G1/G2 wiring tests: ${checks} / ${checks} PASS`);
}

run().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
