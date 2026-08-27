/**
 * Task #87 -- regression suite for the Task #86 `cleanupStatus` reporting
 * repair: real lifecycle/safe-closure outcome propagation, never unrelated
 * bookkeeping, and never a "not-required" fallback for an unproven scope.
 *
 * Section A exercises `executeTask57Lifecycle` directly (task67-lifecycle-
 * orchestrator.ts) to prove `Task57LifecycleFailure.detail` is computed
 * correctly for every stage. Section B exercises `runLane2Acceptance`
 * (live-acceptance.ts) end-to-end with a minimal fake runtime whose
 * `executeTask57Lifecycle` throws a controlled `Task57LifecycleFailure`
 * directly, proving the outer folding/reporting repair itself -- the exact
 * seam Task #86 found broken.
 *
 * Everything here is local, in-memory, no-I/O -- no live Supabase/HTTP/DB/
 * Auth/MFA, no F1-F12/G1/G2 live dispatch, matching Task #87's explicit
 * scope boundary.
 */
import {
  bindCommittedFAuthUser,
  COMMITTED_F_PERSONAS,
  createCommittedFManifest,
  createCommittedFPlanFromManifest,
  type CommittedFPlan,
  type CommittedFPersona,
  type CommittedFRequest,
  type RequestReceipt,
} from "./committed-f-contract";
import type { CommittedFExecutionAdapter } from "./committed-f-executor";
import type { CommittedFSession } from "./production-adapters";
import { deterministicUuid, MIGRATION_023_SHA256 } from "./types";
import {
  executeTask57Lifecycle,
  Task57LifecycleFailure,
  type Task57LifecycleAdapters,
  type Task57LifecycleFailureDetail,
} from "./task67-lifecycle-orchestrator";
import type {
  R2AccessRevocationTransport,
  R2RetainedEvidenceReader,
} from "./task67-access-revocation-contract";
import type { G2Io, G2Request } from "./scenario-executor";
import { R2_PRODUCTION_G_IO_BRAND } from "./r2-g-production-adapter";
import {
  LIVE_EXECUTION_ENABLEMENT,
  REQUIRED_LANE2_SCENARIO_IDS,
  runLane2Acceptance,
  serializeRunnerResult,
  type CleanupResult,
  type LiveAcceptanceRuntime,
  type LivePreflightResult,
  type LiveRunContext,
  type ScenarioObservation,
} from "./live-acceptance";
import type { AuthLifecycleAdapters, EphemeralSession, SyntheticPersonaBinding } from "./provisioning-design";
import type { BoundedCommittedConcurrencyPlan, Lane2FinalState } from "./stages";
import type { PersonaKey } from "./types";
import type { ParameterizedCleanupOperation } from "./safety";

let checks = 0;
function expect(condition: boolean, message: string): void {
  checks += 1;
  if (!condition) throw new Error(message);
}
async function expectFailure(
  action: () => Promise<unknown>,
  message: string,
): Promise<Task57LifecycleFailureDetail> {
  try {
    await action();
  } catch (error) {
    checks += 1;
    if (!(error instanceof Task57LifecycleFailure)) {
      throw new Error(`${message} (threw a non-Task57LifecycleFailure error: ${String(error)})`);
    }
    return error.detail;
  }
  throw new Error(message);
}

function boundPlan(runId: string): CommittedFPlan {
  let manifest = createCommittedFManifest(runId);
  for (const persona of COMMITTED_F_PERSONAS) {
    manifest = bindCommittedFAuthUser(manifest, persona, deterministicUuid(runId, `runtime-auth:${persona}`));
  }
  return createCommittedFPlanFromManifest(manifest);
}

function receiptFor(request: CommittedFRequest): RequestReceipt {
  if (request.expectedOutcome === "success") {
    return {
      requestId: request.requestId,
      statusClass: "2xx",
      returnedId: deterministicUuid("TASK87RECEIPT", request.requestId),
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
    async bootstrapCommittedF({ manifest }) {
      return { manifest, fixtureGraphProvisioned: true };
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
      const capturedId = deterministicUuid("TASK87RECEIPT", request.requestId);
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

function fakeGIoAdapter(outcome: "success" | "error" = "success"): { io: G2Io; calls: G2Request[] } {
  const calls: G2Request[] = [];
  const io = {
    [R2_PRODUCTION_G_IO_BRAND]: true as const,
    async executeG2(request: G2Request) {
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

function fakeAccessRevocation(): { transport: R2AccessRevocationTransport; calls: string[] } {
  const calls: string[] = [];
  const transport: R2AccessRevocationTransport = {
    async removeSyntheticMfaFactors(request) {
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

// ===========================================================================
// Section B helpers -- a minimal LiveAcceptanceRuntime whose
// `executeTask57Lifecycle` throws a controlled `Task57LifecycleFailure`
// directly, to exercise `runLane2Acceptance`'s own folding/reporting logic
// in isolation from the full committed-f-executor plumbing.
// ===========================================================================
function validEnvironment(): NodeJS.ProcessEnv {
  return {
    NODE_ENV: "test",
    PHASE3E2_HARNESS_EXECUTE: LIVE_EXECUTION_ENABLEMENT,
    PHASE3E2_HARNESS_LIVE_AUTHORIZATION: "opaque-test-authorization",
    SUPABASE_URL: "https://synthetic.invalid.example",
    SUPABASE_ANON_KEY: "synthetic-anon-key",
    SUPABASE_SERVICE_ROLE_KEY: "synthetic-service-role-key",
    PHASE3E2_DATABASE_URL: "postgresql://synthetic.invalid.example/database",
  };
}

function baseDetail(overrides: Partial<Task57LifecycleFailureDetail>): Task57LifecycleFailureDetail {
  return {
    stage: "F",
    operation: "committed-f-phase-one:bootstrap-or-scenario-execution",
    returnedVsThrown: "returned",
    safeErrorClass: "Error",
    ownedResourcesKnown: [],
    safeClosureAttempted: false,
    safeClosureStatus: "not-required",
    residueReconciliationStatus: "not-required",
    callOrder: ["F"],
    ...overrides,
  };
}

/**
 * `executeTask57Lifecycle` is invoked (and throws here) strictly before
 * `executeAcceptanceFlow`'s own persona/session bootstrap loop ever runs
 * (see live-acceptance.ts's stage ordering), so every scenario below always
 * observes an empty `sessions`/`adapters` bookkeeping set on the outer
 * flow's side. That is exactly the shape of the real Task #86 defect: the
 * ONLY signal available to `cleanupOwnedResources` for this failure mode is
 * `task57FailureDetail` itself, never outer bookkeeping.
 */
class Task57ThrowingRuntime implements LiveAcceptanceRuntime {
  readonly supportedScenarioIds = new Set<string>(REQUIRED_LANE2_SCENARIO_IDS);

  constructor(
    private readonly failureMessage: string,
    private readonly detail: Task57LifecycleFailureDetail,
  ) {}

  supportsScenario(scenarioId: string): boolean {
    return this.supportedScenarioIds.has(scenarioId);
  }

  async preflight(): Promise<LivePreflightResult> {
    return {
      migrationSha256: MIGRATION_023_SHA256,
      migration023Applied: true,
      migration024Absent: true,
      fixtureIdsAbsent: true,
      lane2Ready: true,
    };
  }

  async executeTask57Lifecycle(): Promise<never> {
    throw new Task57LifecycleFailure(this.failureMessage, this.detail);
  }

  createLane2Plan(context: LiveRunContext): BoundedCommittedConcurrencyPlan {
    return {
      lane: "bounded-committed-concurrency",
      marker: context.manifest.marker,
      fixtureKeys: ["activeAssessment"],
      fixtureIds: { activeAssessment: context.manifest.fixtures.activeAssessment },
      removableBusinessEffects: [],
      retainedImmutableEvidence: [],
      expectedFinalCounts: { retainedAuditEvents: 0, retainedSecurityEvents: 0, residualBusinessRows: 0 },
    };
  }

  createAuthAdapters(persona: PersonaKey, context: LiveRunContext): AuthLifecycleAdapters {
    // Never actually reached in this file's scenarios: `executeTask57Lifecycle`
    // always throws before `executeAcceptanceFlow` reaches its persona/session
    // bootstrap loop. Present only to satisfy `LiveAcceptanceRuntime`'s shape.
    return {
      kind: "local-mock",
      assertMutationAuthorized() {},
      async createUser(request) {
        return { userId: request.id };
      },
      async deleteUser() {},
      async fetchUserBinding(id): Promise<SyntheticPersonaBinding> {
        return { userId: id, persona, marker: context.manifest.marker };
      },
      async signIn() {},
      async currentSessionIdentity(): Promise<SyntheticPersonaBinding> {
        return { userId: "unreachable", persona, marker: context.manifest.marker };
      },
      async mfaEnroll() {
        return { factorId: "FAKE_FACTOR", totpSecret: "JBSWY3DPEHPK3PXP" };
      },
      async mfaChallenge() { return { challengeId: "FAKE_CHALLENGE" }; },
      async mfaVerify() {},
      async currentAal() { return "aal2" as const; },
      async signOut() {},
    };
  }

  async provisionFixtures(): Promise<void> {}

  async runScenario(): Promise<ScenarioObservation> {
    return { passed: true };
  }

  async cleanupFixtures(plan: readonly ParameterizedCleanupOperation[]): Promise<CleanupResult> {
    return { status: "cleaned", affectedOperationCount: plan.length };
  }

  async readLane2FinalState(context: LiveRunContext, plan: BoundedCommittedConcurrencyPlan): Promise<Lane2FinalState> {
    return {
      lane: "bounded-committed-concurrency",
      residualFixtureRows: 0,
      removableBusinessEffects: [],
      retainedImmutableEvidence: plan.retainedImmutableEvidence,
    };
  }
}

async function runSectionA(): Promise<void> {
  const plan = boundPlan("TASK87BOUND");
  const f7 = plan.scenarios.find((scenario) => scenario.id === "F7");
  if (!f7) throw new Error("F7 fixture is unavailable.");

  // --- A0. Clean success run: Task #87 must not touch the existing
  //         `Task57LifecycleResult` success shape, and must never construct
  //         a `Task57LifecycleFailure` when nothing failed. ----------------
  {
    const { io: gIoAdapter } = fakeGIoAdapter("success");
    const adapters: Task57LifecycleAdapters = {
      execution: baseExecutionAdapter(plan, f7),
      gIoAdapter,
      bindGManifest: () => {},
      accessRevocation: fakeAccessRevocation().transport,
      retainedEvidence: evidenceReader([]),
    };
    const successResult = await executeTask57Lifecycle(plan, adapters, { marker: plan.marker } as unknown as G2Request);
    expect(successResult.fOutcome === "success" && successResult.gOutcome === "success", "A clean run no longer reports success.");
    expect(successResult.unexpectedResidueCount === 0, "A clean run no longer reports zero residue.");
    expect(
      successResult.closureReceipts.length === COMMITTED_F_PERSONAS.length,
      "A clean run's closure receipt count changed.",
    );
    expect(
      !("stage" in successResult) && !("safeClosureStatus" in successResult),
      "Task #87 leaked failure-detail-shaped fields into the unchanged success result.",
    );
  }

  // --- A1. The exact Task #86 structural bug: bootstrapCommittedF throws,
  //         so `authClosureTargets` is empty -- must report "unknown", never
  //         "not-required". ------------------------------------------------
  {
    const execution: CommittedFExecutionAdapter = {
      ...baseExecutionAdapter(plan, f7),
      async bootstrapCommittedF() {
        throw new Error("synthetic: bootstrapCommittedF failed opaquely, possibly after creating live resources");
      },
    };
    const { io: gIoAdapter, calls: gCalls } = fakeGIoAdapter("success");
    const adapters: Task57LifecycleAdapters = {
      execution,
      gIoAdapter,
      bindGManifest: () => {},
      accessRevocation: fakeAccessRevocation().transport,
      retainedEvidence: evidenceReader([]),
    };
    const detail = await expectFailure(
      () => executeTask57Lifecycle(plan, adapters, { marker: plan.marker } as unknown as G2Request),
      "Lifecycle did not throw a Task57LifecycleFailure for an opaque bootstrap failure.",
    );
    expect(gCalls.length === 0, "G1/G2 was dispatched despite the F stage failing.");
    expect(detail.stage === "F", `Expected stage F, got ${detail.stage}`);
    expect(detail.ownedResourcesKnown.length === 0, "Opaque bootstrap failure reported known owned resources it cannot prove.");
    expect(
      detail.safeClosureStatus === "unknown",
      `Task #86 bug reproduction: expected safeClosureStatus "unknown", got "${detail.safeClosureStatus}".`,
    );
    expect(
      detail.residueReconciliationStatus === "unknown",
      `Task #86 bug reproduction: expected residueReconciliationStatus "unknown", got "${detail.residueReconciliationStatus}".`,
    );
  }

  // --- A2. Legitimate not-required: a synchronously-invalid plan means
  //         `executeCommittedFPhaseOne` throws before any adapter call. ----
  {
    const { io: gIoAdapter, calls: gCalls } = fakeGIoAdapter("success");
    const adapters: Task57LifecycleAdapters = {
      execution: baseExecutionAdapter(plan, f7),
      gIoAdapter,
      bindGManifest: () => {},
      accessRevocation: fakeAccessRevocation().transport,
      retainedEvidence: evidenceReader([]),
    };
    const invalidPlan: CommittedFPlan = { ...plan, scenarios: [] };
    const detail = await expectFailure(
      () => executeTask57Lifecycle(invalidPlan, adapters, { marker: plan.marker } as unknown as G2Request),
      "Lifecycle did not throw for a structurally invalid plan.",
    );
    expect(gCalls.length === 0, "G1/G2 was dispatched despite a pre-bootstrap precondition failure.");
    expect(detail.stage === "pre-bootstrap", `Expected stage pre-bootstrap, got ${detail.stage}`);
    expect(
      detail.safeClosureStatus === "not-required" && detail.residueReconciliationStatus === "not-required",
      "A genuinely provable zero-owned-resource failure was not reported as not-required.",
    );
    expect(detail.ownedResourcesKnown.length === 0, "Pre-bootstrap failure reported owned resources.");
  }

  // --- A3. G failure, closure and residue both succeed: independent
  //         "success" status must be preserved even though the run fails. -
  {
    const { io: gIoAdapter } = fakeGIoAdapter("error");
    const adapters: Task57LifecycleAdapters = {
      execution: baseExecutionAdapter(plan, f7),
      gIoAdapter,
      bindGManifest: () => {},
      accessRevocation: fakeAccessRevocation().transport,
      retainedEvidence: evidenceReader([]),
    };
    const detail = await expectFailure(
      () => executeTask57Lifecycle(plan, adapters, { marker: plan.marker } as unknown as G2Request),
      "Lifecycle did not throw when G1/G2 dispatch failed.",
    );
    expect(detail.stage === "G", `Expected stage G, got ${detail.stage}`);
    expect(detail.returnedVsThrown === "returned", "A returned G error was misclassified as thrown.");
    expect(detail.safeClosureStatus === "success", `Expected safeClosureStatus success, got ${detail.safeClosureStatus}`);
    expect(detail.residueReconciliationStatus === "success", `Expected residueReconciliationStatus success, got ${detail.residueReconciliationStatus}`);
    expect(detail.ownedResourcesKnown.length === COMMITTED_F_PERSONAS.length, "Not every persona's closure outcome was reported.");
    expect(detail.ownedResourcesKnown.every((item) => item.adapterReportedResult === "success"), "A closure outcome was misreported as failed.");
  }

  // --- A4. G failure AND closure failure: both preserved independently. ---
  {
    const { io: gIoAdapter } = fakeGIoAdapter("error");
    const execution = baseExecutionAdapter(plan, f7);
    const failingExecution: CommittedFExecutionAdapter = {
      ...execution,
      async closeAuthUser(request) {
        if (request.persona === "viewer") throw new Error("synthetic: closeAuthUser failed for viewer");
        return execution.closeAuthUser(request);
      },
    };
    const adapters: Task57LifecycleAdapters = {
      execution: failingExecution,
      gIoAdapter,
      bindGManifest: () => {},
      accessRevocation: fakeAccessRevocation().transport,
      retainedEvidence: evidenceReader([]),
    };
    const detail = await expectFailure(
      () => executeTask57Lifecycle(plan, adapters, { marker: plan.marker } as unknown as G2Request),
      "Lifecycle did not throw when G1/G2 failed and closure also failed.",
    );
    expect(detail.stage === "G", `Primary stage should stay G (the earliest real failure), got ${detail.stage}`);
    expect(
      detail.safeClosureStatus === "failed",
      `Expected safeClosureStatus failed, got ${detail.safeClosureStatus} -- a second, independent closure failure must not be hidden behind the G failure.`,
    );
    const viewerOutcome = detail.ownedResourcesKnown.find((item) => item.persona === "viewer");
    expect(!!viewerOutcome && viewerOutcome.adapterReportedResult === "failed", "The specific failing persona was not reported.");
  }

  // --- A5. Closure succeeds, residue check fails: "reported success but
  //         residue found" must never be masked as a clean closure. -------
  {
    const { io: gIoAdapter } = fakeGIoAdapter("success");
    const execution = baseExecutionAdapter(plan, f7);
    const residueFailingExecution: CommittedFExecutionAdapter = {
      ...execution,
      async readUnexpectedResidue() {
        return [{ table: "cases", id: "unexpected-row" }];
      },
    };
    const adapters: Task57LifecycleAdapters = {
      execution: residueFailingExecution,
      gIoAdapter,
      bindGManifest: () => {},
      accessRevocation: fakeAccessRevocation().transport,
      retainedEvidence: evidenceReader([]),
    };
    const detail = await expectFailure(
      () => executeTask57Lifecycle(plan, adapters, { marker: plan.marker } as unknown as G2Request),
      "Lifecycle did not throw when unexpected residue was found.",
    );
    expect(detail.stage === "residue", `Expected stage residue, got ${detail.stage}`);
    expect(detail.safeClosureStatus === "success", `Expected safeClosureStatus success, got ${detail.safeClosureStatus}`);
    expect(detail.residueReconciliationStatus === "failed", `Expected residueReconciliationStatus failed, got ${detail.residueReconciliationStatus}`);
  }

  // --- A6. A Class-A fixture-cleanup failure is its own distinct stage,
  //         independent of Auth closure and residue (both of which still
  //         succeed). ------------------------------------------------------
  {
    const { io: gIoAdapter } = fakeGIoAdapter("success");
    const execution = baseExecutionAdapter(plan, f7);
    const cleanupFailingExecution: CommittedFExecutionAdapter = {
      ...execution,
      async cleanupInstruction() {
        throw new Error("synthetic: Class-A fixture cleanup failed");
      },
    };
    const adapters: Task57LifecycleAdapters = {
      execution: cleanupFailingExecution,
      gIoAdapter,
      bindGManifest: () => {},
      accessRevocation: fakeAccessRevocation().transport,
      retainedEvidence: evidenceReader([]),
    };
    const detail = await expectFailure(
      () => executeTask57Lifecycle(plan, adapters, { marker: plan.marker } as unknown as G2Request),
      "Lifecycle did not throw when Class-A fixture cleanup failed.",
    );
    expect(detail.stage === "cleanup", `Expected stage cleanup, got ${detail.stage}`);
    expect(detail.safeClosureStatus === "success", `Expected safeClosureStatus success, got ${detail.safeClosureStatus}`);
    expect(detail.residueReconciliationStatus === "success", `Expected residueReconciliationStatus success, got ${detail.residueReconciliationStatus}`);
  }
}

async function runSectionB(): Promise<void> {
  // --- B1. Exact Task #86 bug, end-to-end through runLane2Acceptance: an
  //         "unknown" safe-closure/residue outcome must surface as
  //         CLEANUP_INCOMPLETE with cleanupStatus "unknown" -- never a
  //         silently-passed "not-required". -------------------------------
  {
    const runtime = new Task57ThrowingRuntime(
      "synthetic opaque bootstrap failure",
      baseDetail({ stage: "F", safeClosureStatus: "unknown", residueReconciliationStatus: "unknown" }),
    );
    const reportValue = await runLane2Acceptance(
      ["--lane2", "--confirm-live-acceptance"],
      validEnvironment(),
      { runIdFactory: () => "TASK87B1", createRuntime: () => runtime },
    );
    expect(
      reportValue.classification === "CLEANUP_INCOMPLETE",
      `Task #86 bug reproduction end-to-end: expected CLEANUP_INCOMPLETE, got ${reportValue.classification}: ${reportValue.message}`,
    );
    expect(
      reportValue.cleanupStatus === "unknown",
      `Task #86 bug reproduction end-to-end: expected cleanupStatus "unknown", got "${reportValue.cleanupStatus}" (this exact value used to be the false "not-required").`,
    );
    expect(reportValue.task57FailureDetail?.stage === "F", "task57FailureDetail was not attached to the CLEANUP_INCOMPLETE result.");
  }

  // --- B2. Failure + cleanup success: the original acceptance failure must
  //         be preserved (classification FAIL) even though the safe-closure
  //         mechanism itself fully reconciled. -----------------------------
  {
    const runtime = new Task57ThrowingRuntime(
      "synthetic G1/G2 dispatch failure",
      baseDetail({ stage: "G", returnedVsThrown: "returned", safeClosureStatus: "success", residueReconciliationStatus: "success" }),
    );
    const reportValue = await runLane2Acceptance(
      ["--lane2", "--confirm-live-acceptance"],
      validEnvironment(),
      { runIdFactory: () => "TASK87B2", createRuntime: () => runtime },
    );
    expect(
      reportValue.classification === "FAIL",
      `Expected FAIL (acceptance failure preserved despite reconciled cleanup), got ${reportValue.classification}: ${reportValue.message}`,
    );
    expect(
      reportValue.cleanupStatus === "cleaned",
      `Expected cleanupStatus "cleaned" for a fully reconciled safe-closure/residue outcome, got "${reportValue.cleanupStatus}".`,
    );
    expect(reportValue.task57FailureDetail?.stage === "G", "task57FailureDetail was not attached to the FAIL result.");
  }

  // --- B3. Failure + cleanup failure: both failures preserved, never
  //         swallowed, never a fallback to "not-required". ------------------
  {
    const runtime = new Task57ThrowingRuntime(
      "synthetic G1/G2 dispatch failure, closure also failed",
      baseDetail({ stage: "G", returnedVsThrown: "returned", safeClosureStatus: "failed", safeClosureAttempted: true, residueReconciliationStatus: "success" }),
    );
    const reportValue = await runLane2Acceptance(
      ["--lane2", "--confirm-live-acceptance"],
      validEnvironment(),
      { runIdFactory: () => "TASK87B3", createRuntime: () => runtime },
    );
    expect(
      reportValue.classification === "CLEANUP_INCOMPLETE",
      `Expected CLEANUP_INCOMPLETE, got ${reportValue.classification}: ${reportValue.message}`,
    );
    expect(reportValue.cleanupStatus === "failed", `Expected cleanupStatus "failed", got "${reportValue.cleanupStatus}".`);
    expect(
      reportValue.task57FailureDetail?.stage === "G" && reportValue.task57FailureDetail.safeClosureStatus === "failed",
      "The original G-stage failure and the independent closure failure were not both preserved.",
    );
  }

  // --- B4. Legitimate not-required, end-to-end: the only case where
  //         "not-required" is an accepted terminal value. -------------------
  {
    const runtime = new Task57ThrowingRuntime(
      "synthetic pre-bootstrap precondition failure",
      baseDetail({ stage: "pre-bootstrap", returnedVsThrown: "thrown", safeClosureStatus: "not-required", residueReconciliationStatus: "not-required" }),
    );
    const reportValue = await runLane2Acceptance(
      ["--lane2", "--confirm-live-acceptance"],
      validEnvironment(),
      { runIdFactory: () => "TASK87B4", createRuntime: () => runtime },
    );
    expect(reportValue.classification === "FAIL", `Expected FAIL, got ${reportValue.classification}: ${reportValue.message}`);
    expect(reportValue.cleanupStatus === "not-required", `Expected cleanupStatus "not-required", got "${reportValue.cleanupStatus}".`);
  }

  // --- B5. Secret redaction: a raw error message shaped like a live secret
  //         must never reach the serialized report. -------------------------
  {
    const secretShapedMessage = "Bearer sb_secret_should_never_leak_ABCDEF123456";
    const runtime = new Task57ThrowingRuntime(
      secretShapedMessage,
      baseDetail({ stage: "G", safeErrorClass: secretShapedMessage, safeClosureStatus: "success", residueReconciliationStatus: "success" }),
    );
    const reportValue = await runLane2Acceptance(
      ["--lane2", "--confirm-live-acceptance"],
      validEnvironment(),
      { runIdFactory: () => "TASK87B5", createRuntime: () => runtime },
    );
    const serialized = serializeRunnerResult(reportValue);
    expect(!serialized.includes("sb_secret_should_never_leak"), "A secret-shaped value leaked into the serialized runner result.");
  }
}

async function run(): Promise<void> {
  await runSectionA();
  await runSectionB();
  console.log(`\nTask #87 failure-outcome-propagation local check complete: ${checks} checks passed.\n`);
}

run().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
