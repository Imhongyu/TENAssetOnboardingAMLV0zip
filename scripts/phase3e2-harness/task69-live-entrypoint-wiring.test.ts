/**
 * Task #69 tests -- real Task #57 entrypoint wiring + live session token
 * continuity repair.
 *
 * Every I/O boundary here is a local fake (in-memory Lane 2 outer transports,
 * plus fake fetch/pg for the R2 live composition sections); nothing in this
 * file performs a real network, database, Auth, or MFA call.
 *
 * Sections:
 *  1. Full call-graph order + happy-path lifecycle, entered through the real
 *     live entrypoint (`createReviewedProductionLane2RuntimeFactory` ->
 *     `ReviewedLane2Runtime` -> `runLane2Acceptance`/`executeAcceptanceFlow`),
 *     never calling `executeTask57Lifecycle` directly.
 *  2. Proof that this composition does NOT invoke the old whole-lifecycle
 *     `executeCommittedFPlan`/`createCommittedFExecutionAdapter` path.
 *  3. Access-token registry fail-closed cases (6+).
 *  4. Token-never-serialized proof.
 *  5. Stale-token negative test (composition-level `registry.clear` wiring).
 *  6. Full local dry-run composition test (zero I/O at construction).
 */
import {
  bindCommittedFAuthUser,
  COMMITTED_F_PERSONAS,
  createCommittedFManifest,
  createCommittedFPlanFromManifest,
  COMMITTED_F_PROJECT_REF,
  type CommittedFPlan,
  type CommittedFPersona,
  type CommittedFRequest,
  type RequestReceipt,
} from "./committed-f-contract";
import type { CommittedFExecutionAdapter } from "./committed-f-executor";
import type { CommittedFSession } from "./production-adapters";
import { deterministicUuid, MIGRATION_023_SHA256 } from "./types";
import {
  InMemoryAuthLifecycle,
  createReviewedProductionLane2RuntimeFactory,
  runBoundAuthorization,
  type Task57LifecycleWiring,
} from "./runtime-factory";
import { InMemoryExactFixtureStore } from "./fixture-provisioner";
import { InMemoryScenarioIo } from "./scenario-executor";
import { InMemoryCatalogCleanupIo } from "./cleanup-adapter";
import {
  LIVE_EXECUTION_ENABLEMENT,
  REQUIRED_LANE2_SCENARIO_IDS,
  REVIEWED_RUNTIME_FLAG,
  runLane2Acceptance,
} from "./live-acceptance";
import { R2_PRODUCTION_G_IO_BRAND } from "./r2-g-production-adapter";
import type { G2Io, G2Request } from "./scenario-executor";
import type { Task57LifecycleAdapters } from "./task67-lifecycle-orchestrator";
import type {
  AccessRevocationClosureReceipt,
  R2AccessRevocationTransport,
  R2RetainedEvidenceReader,
} from "./task67-access-revocation-contract";
import { createAccessTokenRegistry } from "./access-token-registry";
import { createR2LiveTask57Adapters } from "./r2-live-task57-composition";
import { R2_PROJECT_URL } from "./r2-live-config";
import type { R2LiveActivationConfiguration } from "./r2-live-composition";
import type { R2FetchLike, R2FetchResponse } from "./r2-live-http-transport";
import type { R2PgClientLike, R2PgClientConstructor } from "./r2-live-pg";

let checks = 0;
const expect = (ok: boolean, message: string): void => {
  checks += 1;
  if (!ok) throw new Error(`FAILED: ${message}`);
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

// === Shared committed-F fakes (mirrors task67-lifecycle-orchestrator.test.ts) ===

function boundPlan(runId: string): CommittedFPlan {
  let manifest = createCommittedFManifest(runId);
  for (const persona of COMMITTED_F_PERSONAS) {
    manifest = bindCommittedFAuthUser(manifest, persona, deterministicUuid(runId, `task69-auth:${persona}`));
  }
  return createCommittedFPlanFromManifest(manifest);
}

function receiptFor(request: CommittedFRequest): RequestReceipt {
  if (request.expectedOutcome === "success") {
    return {
      requestId: request.requestId,
      statusClass: "2xx",
      returnedId: deterministicUuid("TASK69RECEIPT", request.requestId),
      returnedObject: true,
      attempts: 1,
      sanitizedBody: { id: "captured" },
    };
  }
  if (request.expectedOutcome === "empty-result") {
    return { requestId: request.requestId, statusClass: "2xx", returnedObject: false, attempts: 1, sanitizedBody: [] };
  }
  return {
    requestId: request.requestId,
    statusClass: "4xx",
    normalizedClass: "AUTHORIZATION_OR_VALIDATION",
    returnedObject: false,
    attempts: 1,
    sanitizedBody: { code: "redacted" },
  };
}

function payloadsFor(scenario: CommittedFPlan["scenarios"][number]) {
  return scenario.expectedAuditEvents.map((auditEvent) => ({
    eventType: auditEvent.eventType,
    actorUserId: auditEvent.actorUserId as string,
    firmId: auditEvent.firmId,
    ...(auditEvent.caseId ? { caseId: auditEvent.caseId } : {}),
    entityType: auditEvent.entityType,
    entityId: auditEvent.entityId,
    payload: { actor_user_id: auditEvent.actorUserId, firm_id: auditEvent.firmId, entity_id: auditEvent.entityId },
  }));
}

function sessionFor(
  plan: CommittedFPlan,
  persona: CommittedFPersona,
  aal: "aal1" | "aal2",
  firm: "firm-a" | "firm-b" = persona === "secondFirm" ? "firm-b" : "firm-a",
): CommittedFSession {
  return {
    kind: "committed-f-user-session",
    userId: plan.manifest.auth[persona].actualUserId as string,
    persona,
    marker: plan.marker,
    firm,
    aal,
    origin: aal === "aal1" ? "pre-mfa" : "post-mfa",
    clientKind: "user-session",
  };
}

function baseExecutionAdapter(plan: CommittedFPlan, f7: CommittedFPlan["scenarios"][number]): CommittedFExecutionAdapter {
  return {
    // Bootstrap deliberately returns this adapter's OWN self-consistent
    // manifest (with its own bound Auth actualUserIds), not an echo of the
    // caller-supplied one -- exactly like a real bootstrap that provisions
    // its own synthetic Auth users and reports back what it actually bound.
    // `executeCommittedFPhaseOne` re-derives `workingPlan` from whatever
    // `bootstrapCommittedF` returns, so every later session/request check is
    // validated against this adapter's own manifest, not the caller's.
    async bootstrapCommittedF() {
      return { manifest: plan.manifest, fixtureGraphProvisioned: true };
    },
    async preflightCommittedF() {
      return {
        projectRef: plan.projectRef,
        projectUrl: "https://mponcjvkshoohlilgjcz.supabase.co",
        migration023Sha256: plan.migration023Sha256,
        migration024Absent: true,
      };
    },
    async createUserSession({ persona, aal }) {
      return sessionFor(plan, persona, aal);
    },
    async executeRequest({ request }) {
      return receiptFor(request);
    },
    async readScenarioObservation(scenario) {
      return { actualMutations: scenario.expectedMutations, actualAuditEvents: payloadsFor(scenario), actualSecurityEventCount: 0 };
    },
    async readF7SubcheckObservation(request) {
      const index = f7.requests.findIndex((item) => item.requestId === request.requestId);
      const capturedId = deterministicUuid("TASK69RECEIPT", request.requestId);
      return {
        actualMutations: index === 0
          ? [{ ...f7.expectedMutations[0], rowId: capturedId }]
          : index === 4 ? [f7.expectedMutations[1]] : [],
        actualAuditEvents: index === 0
          ? [{ ...payloadsFor(f7)[0], entityId: capturedId, payload: {
            actor_user_id: f7.expectedAuditEvents[0].actorUserId,
            firm_id: f7.expectedAuditEvents[0].firmId,
            entity_id: capturedId,
          } }]
          : index === 4 ? [payloadsFor(f7)[1]] : [],
        actualSecurityEventCount: 0,
      };
    },
    async isOwnedFixtureCreated() { return true; },
    async cleanupInstruction({ instruction }) {
      return {
        class: instruction.class,
        table: instruction.table,
        id: instruction.id,
        ownershipVerified: true,
        action: instruction.allowedOperation === "delete-exact"
          ? "deleted-exact"
          : instruction.allowedOperation === "retain-until-disposal" ? "retained-for-disposal" : "not-mutate",
        postconditionSatisfied: true,
      };
    },
    async closeAuthUser({ persona }) {
      return { persona, actualUserId: plan.manifest.auth[persona].actualUserId as string, ownershipVerified: true, deleted: true };
    },
    async readUnexpectedResidue() { return []; },
  };
}

function fakeGIoAdapter(order: string[], outcome: "success" | "error" = "success"): { io: G2Io; calls: G2Request[] } {
  const calls: G2Request[] = [];
  const io = {
    [R2_PRODUCTION_G_IO_BRAND]: true as const,
    async executeG2(request: G2Request) {
      order.push("G");
      calls.push(request);
      return outcome === "success" ? { outcome: "success" as const } : { outcome: "error" as const, errorClass: "SYNTHETIC_G_FAILURE" };
    },
  } as unknown as G2Io;
  return { io, calls };
}

function evidenceReader(retainedPersonas: readonly CommittedFPersona[]): R2RetainedEvidenceReader {
  return {
    async readRetainedEvidence(request) {
      return retainedPersonas.includes(request.persona)
        ? { hasRetainedEvidence: true, referencingEventIds: [`evt-${request.persona}`] }
        : { hasRetainedEvidence: false, referencingEventIds: [] };
    },
  };
}

function fakeAccessRevocation(order: string[]): { transport: R2AccessRevocationTransport; calls: string[] } {
  const calls: string[] = [];
  const transport: R2AccessRevocationTransport = {
    async removeSyntheticMfaFactors(request) {
      order.push("closure:access-revoked");
      calls.push(`mfa:${request.persona}`);
      return { factorsRemoved: ["factor-1"] };
    },
    async revokeSyntheticUserSessions(request) {
      calls.push(`logout:${request.persona}`);
      return { revoked: true as const };
    },
    async banSyntheticUser(request) {
      calls.push(`ban:${request.persona}`);
      return { banned: true as const };
    },
    async verifyFutureSignInDenied(request) {
      calls.push(`future-signin:${request.persona}`);
      return { denied: true as const };
    },
    async deactivateSyntheticProfile(request) {
      calls.push(`deactivate:${request.persona}`);
      return { deactivated: true as const };
    },
  };
  return { transport, calls };
}

/** Builds a complete, valid `ReviewedRuntimeDependencies` object using
 * in-memory outer Lane 2 transports (the same convention Task #54's tests
 * use for the outer 8-persona machinery, which has never been built as a
 * real R2 transport in this harness -- see Task #69's scope decision) and a
 * `task57LifecycleWiring` built from local fakes for the inner F/G/closure
 * seam. `staleCreateCommittedFExecutionAdapter` throws immediately if
 * invoked, so any test using this factory that reaches PASS status
 * doubles as proof the old whole-lifecycle path was never called. */
function buildDependencies(order: string[], options: {
  readonly retainedPersonas?: readonly CommittedFPersona[];
  readonly gOutcome?: "success" | "error";
} = {}) {
  const runId = "TASK69ENTRYPOINT";
  const plan = boundPlan(runId);
  const f7 = plan.scenarios.find((scenario) => scenario.id === "F7")!;
  const execution = baseExecutionAdapter(plan, f7);
  const wrappedExecution: CommittedFExecutionAdapter = {
    ...execution,
    async executeRequest(request) {
      order.push("F");
      return execution.executeRequest(request);
    },
    async cleanupInstruction(request) {
      order.push("cleanup");
      return execution.cleanupInstruction(request);
    },
    async closeAuthUser(request) {
      order.push("closure:hard-delete");
      return execution.closeAuthUser(request);
    },
    async readUnexpectedResidue(request) {
      order.push("residue");
      return execution.readUnexpectedResidue(request);
    },
  };
  const { io: gIoAdapter, calls: gCalls } = fakeGIoAdapter(order, options.gOutcome ?? "success");
  const { transport: accessRevocation, calls: revocationCalls } = fakeAccessRevocation(order);
  const adapters: Task57LifecycleAdapters = {
    execution: wrappedExecution,
    gIoAdapter,
    bindGManifest: () => {},
    accessRevocation,
    retainedEvidence: evidenceReader(options.retainedPersonas ?? []),
  };
  const task57LifecycleWiring: Task57LifecycleWiring = {
    adapters,
    buildG2Request: (lane2Plan, manifest) => ({ plan: lane2Plan, marker: manifest.marker } as unknown as G2Request),
  };

  let staleAdapterInvoked = false;
  const auth = new InMemoryAuthLifecycle();
  const store = new InMemoryExactFixtureStore();
  const scenarioIo = new InMemoryScenarioIo();

  const dependencies = {
    createAuthAdapters: (persona: any, context: any) => auth.createAdapters(persona, context),
    createAal1Session: (persona: any, context: any) => auth.createAal1Session(persona, context),
    createAal2Session: (persona: any, session: any, context: any) => auth.createAal2Session(persona, session, context),
    preflight: async () => ({ migrationSha256: MIGRATION_023_SHA256, migration023Applied: true, migration024Absent: true, fixtureIdsAbsent: true, lane2Ready: true }),
    fixtureStore: store,
    scenarioIo,
    g2Io: scenarioIo,
    cleanupCatalog: new InMemoryCatalogCleanupIo(store),
    authClosure: auth,
    createCommittedFExecutionAdapter: (): CommittedFExecutionAdapter => {
      staleAdapterInvoked = true;
      throw new Error("must not be reached: the old whole-lifecycle path must not be invoked when task57LifecycleWiring is supplied.");
    },
    task57LifecycleWiring,
  };

  return { dependencies, runId, gCalls, revocationCalls, wasStaleAdapterInvoked: () => staleAdapterInvoked };
}

async function main(): Promise<void> {
  // === Section 1: full call-graph order + happy-path, through the real live
  //     entrypoint (never calling executeTask57Lifecycle directly) ==========
  {
    const order: string[] = [];
    const { dependencies, runId, gCalls, revocationCalls, wasStaleAdapterInvoked } = buildDependencies(order);
    const factory = createReviewedProductionLane2RuntimeFactory(dependencies as any);
    const report = await runLane2Acceptance(
      ["--lane2", "--confirm-live-acceptance", REVIEWED_RUNTIME_FLAG],
      {
        NODE_ENV: "test",
        PHASE3E2_HARNESS_EXECUTE: LIVE_EXECUTION_ENABLEMENT,
        PHASE3E2_HARNESS_LIVE_AUTHORIZATION: runBoundAuthorization(runId),
        SUPABASE_URL: "https://synthetic.invalid.example",
        SUPABASE_ANON_KEY: "fake",
        SUPABASE_SERVICE_ROLE_KEY: "fake",
        PHASE3E2_DATABASE_URL: "postgresql://synthetic.invalid.example/database",
      },
      { runIdFactory: () => runId, createRuntime: factory },
    );

    expect(report.classification === "PASS", `Full Task #57 lifecycle through the real live entrypoint did not pass: ${report.message}`);
    expect(
      report.scenarioCounts.scheduled === REQUIRED_LANE2_SCENARIO_IDS.length + 12,
      "F1-F12 were not scheduled alongside the reviewed Lane 2 scenario set when using task57LifecycleWiring.",
    );
    expect(gCalls.length === 1, "G1/G2 was not dispatched exactly once through the real entrypoint.");
    expect(revocationCalls.length === 0, "Access-revocation ran despite no persona having retained evidence.");

    // Call-graph order: F (all 12), then G, then cleanup, then Auth closure,
    // then the final residue read -- exactly the corrected Task #57 order.
    expect(order[0] === "F", "F did not run first through the real entrypoint.");
    const gIndex = order.indexOf("G");
    const firstCleanupIndex = order.indexOf("cleanup");
    const firstClosureIndex = order.findIndex((item) => item.startsWith("closure"));
    const residueIndex = order.indexOf("residue");
    expect(gIndex > 0 && gIndex < firstCleanupIndex, "G did not run strictly between F and cleanup through the real entrypoint.");
    expect(firstCleanupIndex < firstClosureIndex, "Cleanup did not run strictly before Auth closure through the real entrypoint.");
    expect(firstClosureIndex < residueIndex, "Auth closure did not run strictly before the final residue read through the real entrypoint.");

    // === Section 2: proof the old whole-lifecycle path was never invoked ===
    expect(!wasStaleAdapterInvoked(), "The legacy createCommittedFExecutionAdapter/executeCommittedFPlan path was invoked despite task57LifecycleWiring being supplied.");
  }

  // === Section 1b: G2 is not re-dispatched a second time for the
  //     REQUIRED_LANE2_SCENARIO_IDS "G2" entry ================================
  {
    const order: string[] = [];
    const { dependencies, runId, gCalls } = buildDependencies(order);
    const factory = createReviewedProductionLane2RuntimeFactory(dependencies as any);
    const report = await runLane2Acceptance(
      ["--lane2", "--confirm-live-acceptance", REVIEWED_RUNTIME_FLAG],
      {
        NODE_ENV: "test",
        PHASE3E2_HARNESS_EXECUTE: LIVE_EXECUTION_ENABLEMENT,
        PHASE3E2_HARNESS_LIVE_AUTHORIZATION: runBoundAuthorization(runId),
        SUPABASE_URL: "https://synthetic.invalid.example",
        SUPABASE_ANON_KEY: "fake",
        SUPABASE_SERVICE_ROLE_KEY: "fake",
        PHASE3E2_DATABASE_URL: "postgresql://synthetic.invalid.example/database",
      },
      { runIdFactory: () => runId, createRuntime: factory },
    );
    expect(report.classification === "PASS", `Report did not pass on the G2-reuse check: ${report.message}`);
    expect(gCalls.length === 1, `The shared R2 G-dispatch slot must be called exactly once total, not once per lifecycle plus once again for the "G2" scenario id (saw ${gCalls.length}).`);
  }

  // === Section 1c: happy path with a retained-evidence persona still passes,
  //     and access-revocation (not hard-delete) is used for that persona ===
  {
    const order: string[] = [];
    const { dependencies, runId, revocationCalls } = buildDependencies(order, { retainedPersonas: ["admin"] });
    const factory = createReviewedProductionLane2RuntimeFactory(dependencies as any);
    const report = await runLane2Acceptance(
      ["--lane2", "--confirm-live-acceptance", REVIEWED_RUNTIME_FLAG],
      {
        NODE_ENV: "test",
        PHASE3E2_HARNESS_EXECUTE: LIVE_EXECUTION_ENABLEMENT,
        PHASE3E2_HARNESS_LIVE_AUTHORIZATION: runBoundAuthorization(runId),
        SUPABASE_URL: "https://synthetic.invalid.example",
        SUPABASE_ANON_KEY: "fake",
        SUPABASE_SERVICE_ROLE_KEY: "fake",
        PHASE3E2_DATABASE_URL: "postgresql://synthetic.invalid.example/database",
      },
      { runIdFactory: () => runId, createRuntime: factory },
    );
    expect(report.classification === "PASS", `Report did not pass with a retained-evidence persona present: ${report.message}`);
    expect(revocationCalls.filter((c) => c.endsWith(":admin")).length === 5, "Access-revocation did not run all five mechanisms for the retained persona through the real entrypoint.");
  }

  // === Section 3: access-token registry fail-closed cases (6+) ==============
  {
    const marker = "TASK69TOKENMARK";
    const userA = "user-a-id";
    const userB = "user-b-id";

    // 1. No token captured at all.
    await throws(() => createAccessTokenRegistry().resolve({ actualUserId: userA, persona: "admin", marker }),
      "Registry resolved a token with nothing captured.");

    // 2. Wrong persona.
    {
      const registry = createAccessTokenRegistry();
      registry.capture({ actualUserId: userA, persona: "admin", marker, email: "admin@example.com", accessToken: "tok-1" });
      await throws(() => registry.resolve({ actualUserId: userA, persona: "complianceOfficer", marker }),
        "Registry resolved a token captured for a different persona.");
    }

    // 3. Wrong run marker.
    {
      const registry = createAccessTokenRegistry();
      registry.capture({ actualUserId: userA, persona: "admin", marker, email: "admin@example.com", accessToken: "tok-1" });
      await throws(() => registry.resolve({ actualUserId: userA, persona: "admin", marker: "OTHER-MARKER" }),
        "Registry resolved a token captured for a different run marker.");
    }

    // 4. Wrong user id.
    {
      const registry = createAccessTokenRegistry();
      registry.capture({ actualUserId: userA, persona: "admin", marker, email: "admin@example.com", accessToken: "tok-1" });
      await throws(() => registry.resolve({ actualUserId: userB, persona: "admin", marker }),
        "Registry resolved a token for the wrong actualUserId.");
    }

    // 5. Wrong email.
    {
      const registry = createAccessTokenRegistry();
      registry.capture({ actualUserId: userA, persona: "admin", marker, email: "admin@example.com", accessToken: "tok-1" });
      await throws(() => registry.resolve({ actualUserId: userA, persona: "admin", marker, email: "someone-else@example.com" }),
        "Registry resolved a token for the wrong synthetic email.");
    }

    // 6. Multiple ambiguous candidates (genuinely different token values for
    //    the same identity -- distinct from the AAL1->AAL2 append pattern,
    //    which reuses the exact same token value and must NOT be ambiguous).
    {
      const registry = createAccessTokenRegistry();
      registry.capture({ actualUserId: userA, persona: "admin", marker, email: "admin@example.com", accessToken: "tok-1" });
      registry.capture({ actualUserId: userA, persona: "admin", marker, email: "admin@example.com", accessToken: "tok-2-different" });
      await throws(() => registry.resolve({ actualUserId: userA, persona: "admin", marker }),
        "Registry resolved despite multiple ambiguous distinct-token candidates.");
    }

    // 7. Ambiguous lifecycle state via a genuinely different run marker
    //    captured under the same actualUserId (e.g. a reused synthetic id
    //    across two different runs) must not leak across markers.
    {
      const registry = createAccessTokenRegistry();
      registry.capture({ actualUserId: userA, persona: "admin", marker: "RUN-ONE", email: "admin@example.com", accessToken: "tok-run-one" });
      registry.capture({ actualUserId: userA, persona: "admin", marker: "RUN-TWO", email: "admin@example.com", accessToken: "tok-run-two" });
      await throws(() => registry.resolve({ actualUserId: userA, persona: "admin", marker: "RUN-THREE" }),
        "Registry resolved for a third, uncaptured run marker despite two other markers being present for this identity.");
      expect(registry.resolve({ actualUserId: userA, persona: "admin", marker: "RUN-ONE" }) === "tok-run-one", "Registry did not correctly disambiguate RUN-ONE by marker.");
    }

    // Positive control: AAL1 + AAL2 capture with the SAME token value must
    // resolve cleanly (append-only, not upsert, and not ambiguous).
    {
      const registry = createAccessTokenRegistry();
      registry.capture({ actualUserId: userA, persona: "admin", marker, email: "admin@example.com", accessToken: "tok-same" });
      registry.capture({ actualUserId: userA, persona: "admin", marker, email: "admin@example.com", accessToken: "tok-same" });
      const resolved = registry.resolve({ actualUserId: userA, persona: "admin", marker });
      expect(resolved === "tok-same", "Registry did not resolve the identical AAL1/AAL2 token value cleanly.");
    }

    // Positive control: clear() then resolve() fails closed (unit-level
    // proof of the same property Section 5 exercises through composition).
    {
      const registry = createAccessTokenRegistry();
      registry.capture({ actualUserId: userA, persona: "admin", marker, email: "admin@example.com", accessToken: "tok-1" });
      registry.clear(userA);
      await throws(() => registry.resolve({ actualUserId: userA, persona: "admin", marker }),
        "Registry resolved a token for an identity after clear() removed it.");
    }
  }

  // === Section 4: token-never-serialized proof ===============================
  {
    // 4a. The registry's own surface exposes no bulk-enumeration method that
    //     could leak every captured raw token at once.
    const registry = createAccessTokenRegistry();
    const surface = Object.keys(registry).sort();
    expect(
      surface.length === 3 && surface.includes("capture") && surface.includes("resolve") && surface.includes("clear"),
      `Registry surface must be exactly {capture, resolve, clear}, found: ${surface.join(", ")}`,
    );

    // 4b. A full happy-path run's public report/result never contains the
    //     raw captured token substring, even though a token was genuinely
    //     captured and used internally during the run.
    const order: string[] = [];
    const { dependencies, runId } = buildDependencies(order);
    const factory = createReviewedProductionLane2RuntimeFactory(dependencies as any);
    const report = await runLane2Acceptance(
      ["--lane2", "--confirm-live-acceptance", REVIEWED_RUNTIME_FLAG],
      {
        NODE_ENV: "test",
        PHASE3E2_HARNESS_EXECUTE: LIVE_EXECUTION_ENABLEMENT,
        PHASE3E2_HARNESS_LIVE_AUTHORIZATION: runBoundAuthorization(runId),
        SUPABASE_URL: "https://synthetic.invalid.example",
        SUPABASE_ANON_KEY: "fake",
        SUPABASE_SERVICE_ROLE_KEY: "fake",
        PHASE3E2_DATABASE_URL: "postgresql://synthetic.invalid.example/database",
      },
      { runIdFactory: () => runId, createRuntime: factory },
    );
    const serialized = JSON.stringify(report);
    expect(!serialized.includes("fake-token"), "Serialized report unexpectedly contained a raw access-token-like substring.");

    // 4c. Direct proof against the live R2 composition: a captured token
    //     value never appears in JSON.stringify of the composition's own
    //     lifecycle adapters object (which is what would be logged/reported
    //     if a future change accidentally attached the registry to it).
    const composition = createR2LiveTask57Adapters(minimalActivationConfiguration());
    composition.tokenRegistry.capture({
      actualUserId: "user-serial-check", persona: "admin", marker: "SERIALCHECK",
      email: "admin@example.com", accessToken: "super-secret-real-looking-token-value",
    });
    let serializationError: unknown;
    let serializedAdapters = "";
    try {
      serializedAdapters = JSON.stringify(composition.lifecycleAdapters, (_key, value) => (typeof value === "function" ? "[function]" : value));
    } catch (error) {
      serializationError = error;
    }
    expect(!serializationError, "Serializing the composed lifecycle adapters unexpectedly threw.");
    expect(!serializedAdapters.includes("super-secret-real-looking-token-value"), "The captured access token leaked into JSON.stringify of the composed lifecycle adapters.");
  }

  // === Section 5 & 6: composition-level stale-token test + zero-I/O dry run =
  {
    const fetchCalls: string[] = [];
    const configuration = minimalActivationConfiguration(fetchCalls);
    const composition = createR2LiveTask57Adapters(configuration);

    // Section 6: constructing the composition performs zero I/O.
    expect(fetchCalls.length === 0, "Constructing createR2LiveTask57Adapters performed I/O before any method was called.");
    expect(typeof composition.lifecycleAdapters.execution.executeRequest === "function", "Composed lifecycleAdapters.execution is not shaped correctly.");
    expect(typeof composition.lifecycleAdapters.gIoAdapter.executeG2 === "function", "Composed lifecycleAdapters.gIoAdapter is not shaped correctly.");
    expect(typeof composition.lifecycleAdapters.accessRevocation.revokeSyntheticUserSessions === "function", "Composed lifecycleAdapters.accessRevocation is not shaped correctly.");
    expect(typeof composition.lifecycleAdapters.retainedEvidence.readRetainedEvidence === "function", "Composed lifecycleAdapters.retainedEvidence is not shaped correctly.");

    // Section 5: capture a token directly (bypassing the full sign-in flow,
    // which is out of scope for this composition-only test -- see Task #69's
    // documented CLI-reachability/outer-transport scope decision), revoke,
    // and prove the registry no longer resolves for that identity afterward
    // -- the "future sign-in denied"/"old session unusable" distinction:
    // the underlying transport's own stale-token re-probe already proves the
    // OLD session is unusable; this proves a FUTURE resolve attempt for the
    // same identity is independently denied by the composition's own wiring.
    const target = { actualUserId: "user-stale-check", persona: "admin" as CommittedFPersona, marker: "STALECHECK", email: "admin@example.com" };
    composition.tokenRegistry.capture({ ...target, accessToken: "tok-stale-check" });
    expect(composition.tokenRegistry.resolve(target) === "tok-stale-check", "Registry did not resolve the freshly captured token before revocation.");

    const outcome = await composition.lifecycleAdapters.accessRevocation.revokeSyntheticUserSessions(target);
    expect(outcome.revoked === true, "revokeSyntheticUserSessions did not report success against the fake transport.");
    expect(fetchCalls.some((c) => c.includes("/auth/v1/logout")), "revokeSyntheticUserSessions did not reach the fake global-sign-out endpoint.");
    expect(fetchCalls.some((c) => c.includes("/auth/v1/user")), "revokeSyntheticUserSessions did not reach the fake stale-token re-probe endpoint.");

    await throws(() => composition.tokenRegistry.resolve(target),
      "Registry still resolved a token for this identity after a successful revocation cleared it (future resolve was not denied).");
  }

  console.log(`Task #69 live entrypoint wiring tests: ${checks} / ${checks} PASS`);
}

function jsonResponse(status: number, body: unknown): R2FetchResponse {
  const raw = body === undefined ? "" : JSON.stringify(body);
  return {
    status,
    headers: { get: (name: string) => (name.toLowerCase() === "content-type" ? "application/json" : null) },
    text: async () => raw,
  };
}

/**
 * A minimal fake fetch/pg configuration sufficient for the construction-only
 * (Section 6) and access-revocation-only (Section 5) tests. It intentionally
 * does NOT implement the full F1-F12/G1/G2 HTTP surface -- those are already
 * exhaustively covered by r2-live-full-composition.test.ts and
 * r2-live-g-transport.test.ts; this file only needs enough to exercise
 * `revokeSyntheticUserSessions`'s ownership re-check, global-sign-out, and
 * stale-token re-probe calls.
 */
function minimalActivationConfiguration(fetchCalls: string[] = []): R2LiveActivationConfiguration {
  const fetchImpl: R2FetchLike = async (url, init) => {
    fetchCalls.push(`${init.method} ${url}`);
    if (url.includes("/auth/v1/admin/users/") && init.method === "GET") {
      return jsonResponse(200, {
        id: "user-stale-check",
        email: "admin@example.com",
        user_metadata: { phase3e2_persona: "admin", phase3e2_marker: "STALECHECK" },
      });
    }
    if (url.includes("/auth/v1/logout") && init.method === "POST") {
      return jsonResponse(204, undefined);
    }
    if (url.endsWith("/auth/v1/user") && init.method === "GET") {
      // Stale token: GoTrue must no longer accept it after global sign-out.
      return jsonResponse(401, { message: "invalid token" });
    }
    throw new Error(`unhandled fake fetch call in minimalActivationConfiguration: ${init.method} ${url}`);
  };
  class NoOpPgClient implements R2PgClientLike {
    async connect(): Promise<void> {}
    async end(): Promise<void> {}
    async query<T>(): Promise<{ rows: readonly T[]; rowCount: number }> {
      return { rows: [], rowCount: 0 };
    }
  }
  return {
    projectRef: COMMITTED_F_PROJECT_REF,
    projectUrl: R2_PROJECT_URL,
    databaseUrl: `postgresql://postgres.${COMMITTED_F_PROJECT_REF}:pw@aws-0-region.pooler.supabase.com:5432/postgres`,
    secretKey: "sb_secret_TASK69FAKESECRET",
    publishableKey: "sb_publishable_TASK69FAKEPUB",
    fetchImpl,
    pgClientConstructor: NoOpPgClient as unknown as R2PgClientConstructor,
  };
}

main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
