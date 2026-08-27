import type {
  AuthLifecycleAdapters,
  EphemeralSession,
  SyntheticPersonaBinding,
} from "./provisioning-design";
import {
  assertBehavioralSessionContext,
} from "./provisioning-design";
import {
  InMemoryExactFixtureStore,
  ExactSyntheticFixtureProvisioner,
  type ExactFixtureStore,
} from "./fixture-provisioner";
import {
  CatalogVerifiedCleanupAdapter,
  InMemoryCatalogCleanupIo,
  type AuthClosureReader,
  type CatalogCleanupIo,
  type CleanupReconciliation,
} from "./cleanup-adapter";
import {
  InMemoryScenarioIo,
  Lane2ScenarioExecutor,
  type BehavioralSession,
  type G2Io,
  type G2Request,
  type ScenarioIo,
  type UserSessionCapability,
} from "./scenario-executor";
import {
  CONCURRENCY_PLAN,
  assertTransactionallyPossibleTimeline,
} from "./concurrency-design";
import type {
  BoundedCommittedConcurrencyPlan,
  Lane2FinalState,
} from "./stages";
import {
  assertManifestIsTestScoped,
  assertExplicitExecutionApproval,
} from "./safety";
import {
  REQUIRED_LANE2_SCENARIO_IDS,
  REQUIRED_LIVE_PERSONAS,
  type LiveAcceptanceRuntime,
  type LivePreflightResult,
  type LiveRunContext,
  type LiveRuntimeFactory,
  type LiveScenarioId,
  type ScenarioObservation,
} from "./live-acceptance";
import type { FixtureManifest, PersonaKey } from "./types";
import { assertRunId } from "./types";
import {
  COMMITTED_F_PERSONAS,
  bindCommittedFAuthUser,
  createCommittedFManifest,
  createCommittedFPlanFromManifest,
  type CommittedFPlan,
} from "./committed-f-contract";
import { deterministicUuid } from "./types";
import { createLocalLane2RuntimeBundle } from "./lane2-local-runtime-bundle";
import { runLocalLane2Bridge } from "./lane2-runtime-bridge";
import {
  executeCommittedFPlan,
  type CommittedFExecutionAdapter,
} from "./committed-f-executor";
import {
  executeTask57Lifecycle,
  type Task57LifecycleAdapters,
  type Task57LifecycleResult,
} from "./task67-lifecycle-orchestrator";

export const LIVE_RUN_AUTHORIZATION_PREFIX = "PHASE3E2_LIVE_ACCEPT:";

export function runBoundAuthorization(runId: string): string {
  assertRunId(runId);
  return `${LIVE_RUN_AUTHORIZATION_PREFIX}${runId}`;
}

export function assertRunBoundAuthorization(runId: string, authorization: string): void {
  assertRunId(runId);
  if (
    typeof authorization !== "string"
    || authorization !== runBoundAuthorization(runId)
    || !/^PHASE3E2_LIVE_ACCEPT:[A-Z0-9][A-Z0-9_-]{7,48}$/.test(authorization)
  ) {
    throw new Error("Live authorization is not the exact run-bound acceptance value.");
  }
}

export interface ReviewedRuntimeDependencies {
  readonly createAuthAdapters?: (
    persona: PersonaKey,
    context: LiveRunContext,
  ) => AuthLifecycleAdapters;
  readonly createAal1Session?: (
    persona: PersonaKey,
    context: LiveRunContext,
  ) => Promise<BehavioralSession>;
  readonly createAal2Session?: (
    persona: PersonaKey,
    session: EphemeralSession,
    context: LiveRunContext,
  ) => Promise<BehavioralSession>;
  readonly preflight?: (context: LiveRunContext) => Promise<LivePreflightResult>;
  readonly fixtureStore?: ExactFixtureStore;
  readonly scenarioIo?: ScenarioIo;
  readonly g2Io?: G2Io;
  readonly cleanupCatalog?: CatalogCleanupIo;
  readonly authClosure?: AuthClosureReader;
  /**
   * The production-only committed-F seam. It is deliberately injected rather
   * than discovered from environment variables, so construction remains inert
   * and the ordinary reviewed CLI selection cannot activate R2.
   *
   * Task #69: when `task57LifecycleWiring` below is also supplied, it takes
   * priority and this dependency is not invoked for that runtime instance
   * (existing callers that supply only this one keep today's exact
   * `executeCommittedFPlan` whole-lifecycle behavior unchanged).
   */
  readonly createCommittedFExecutionAdapter?: (
    context: LiveRunContext,
  ) => CommittedFExecutionAdapter;
  /**
   * Task #69 — the corrected, ordering-safe replacement for the Task #57
   * lifecycle (F1-F12 -> G1/G2 -> Class-A cleanup -> retained-evidence
   * reconciliation -> Auth/MFA closure -> final residue), used ONLY by the
   * runtime instance this dependency is supplied to. Deliberately a
   * separate, additive optional field: no other caller of
   * `ReviewedRuntimeDependencies`/`ReviewedLiveRuntimeDependencies` is
   * affected by adding it, and `executeCommittedFPlan` (the frozen,
   * unmodified whole-lifecycle function) remains exactly as every other
   * caller uses it today.
   */
  readonly task57LifecycleWiring?: Task57LifecycleWiring;
}

/**
 * Everything `executeTask57Lifecycle` needs beyond the `CommittedFPlan`
 * itself: the real adapter bundle, and a way to construct the `G2Request`
 * that its single G1+G2 dispatch requires. `buildG2Request` exists as a
 * separate step (rather than a fixed value) because the request's
 * `sessionA`/`sessionB` fields are constructed by the composition layer,
 * not the orchestrator -- see r2-live-task57-composition.ts's module doc for
 * why those two fields are verified-unused placeholders for the concrete R2
 * G1/G2 adapter.
 */
export interface Task57LifecycleWiring {
  readonly adapters: Task57LifecycleAdapters;
  readonly buildG2Request: (
    lane2Plan: BoundedCommittedConcurrencyPlan,
    manifest: FixtureManifest,
  ) => G2Request;
}

/**
 * The production composition has no local fallbacks. Every side-effecting
 * boundary must be supplied by a separately reviewed adapter bundle.
 * `task57LifecycleWiring` stays optional even here: it is an
 * alternative to `createCommittedFExecutionAdapter`, not an addition to the
 * required set, so every existing caller of
 * `createReviewedProductionLane2RuntimeFactory` (which supplies only the
 * pre-Task-#69 fields) keeps compiling and behaving unchanged.
 */
export type ReviewedLiveRuntimeDependencies =
  Required<Omit<ReviewedRuntimeDependencies, "task57LifecycleWiring">>
  & Pick<ReviewedRuntimeDependencies, "task57LifecycleWiring">;

function assertCompleteLiveRuntimeDependencies(
  dependencies: ReviewedRuntimeDependencies,
): asserts dependencies is ReviewedLiveRuntimeDependencies {
  const functionDependencies: readonly (keyof ReviewedRuntimeDependencies)[] = [
    "createAuthAdapters",
    "createAal1Session",
    "createAal2Session",
    "preflight",
    "createCommittedFExecutionAdapter",
  ];
  const objectDependencies: readonly (keyof ReviewedRuntimeDependencies)[] = [
    "fixtureStore",
    "scenarioIo",
    "g2Io",
    "cleanupCatalog",
    "authClosure",
  ];
  for (const key of functionDependencies) {
    if (typeof dependencies[key] !== "function") {
      throw new Error(`Production Lane 2 runtime requires the reviewed ${key} dependency.`);
    }
  }
  for (const key of objectDependencies) {
    if (!dependencies[key]) {
      throw new Error(`Production Lane 2 runtime requires the reviewed ${key} dependency.`);
    }
  }
}

function validateReviewedRuntimeContext(context: LiveRunContext): void {
  assertManifestIsTestScoped(context.manifest);
  assertRunId(context.manifest.runId);
  assertExplicitExecutionApproval(context.manifest, context.approval);
  if (context.invocation.lane !== "bounded-committed-concurrency" || context.invocation.confirmed !== true) {
    throw new Error("Reviewed runtime accepts only confirmed Lane 2 invocation.");
  }
  if (
    context.fixturePlan.lane !== "bounded-committed-concurrency"
    || context.fixturePlan.marker !== context.manifest.marker
    || context.fixturePlan.fixtureKeys.length !== Object.keys(context.manifest.fixtures).length
  ) {
    throw new Error("Reviewed runtime requires a frozen manifest-bound Lane 2 fixture plan.");
  }
  for (const key of context.fixturePlan.fixtureKeys) {
    if (context.manifest.fixtures[key as keyof typeof context.manifest.fixtures] === undefined) {
      throw new Error("Reviewed runtime fixture plan contains an unknown fixture key.");
    }
  }
  assertRunBoundAuthorization(
    context.manifest.runId,
    context.environment.PHASE3E2_HARNESS_LIVE_AUTHORIZATION,
  );
}

interface StoredAuthUser {
  readonly binding: SyntheticPersonaBinding;
  signedIn: boolean;
  aal: "aal1" | "aal2";
  factorEnrolled: boolean;
  preMfaCapability?: UserSessionCapability;
  postMfaCapability?: UserSessionCapability;
}

/**
 * Local Auth lifecycle fake. It mirrors the reviewed lifecycle contract while
 * making every user and MFA transition observable without a service call.
 */
export class InMemoryAuthLifecycle implements AuthClosureReader {
  private readonly users = new Map<string, StoredAuthUser>();

  createAdapters(persona: PersonaKey, context: LiveRunContext): AuthLifecycleAdapters {
    const expectedUserId = context.manifest.users[persona];
    let signedIn = false;
    const store = this;
    return {
      kind: "local-mock",
      assertMutationAuthorized() {},
      async createUser(request) {
        if (
          request.id !== expectedUserId
          || request.marker !== context.manifest.marker
          || request.persona !== persona
        ) {
          throw new Error("Local synthetic Auth request is not manifest-bound.");
        }
        if (store.users.has(request.id)) throw new Error("Synthetic Auth exact-ID collision.");
        store.users.set(request.id, {
          binding: { userId: request.id, persona, marker: request.marker },
          signedIn: false,
          aal: "aal1",
          factorEnrolled: false,
        });
        return { userId: request.id };
      },
      async deleteUser(userId) {
        const user = store.users.get(userId);
        if (!user || user.binding.userId !== expectedUserId || user.binding.persona !== persona || user.binding.marker !== context.manifest.marker) {
          throw new Error("Synthetic Auth ownership could not be proven.");
        }
        store.users.delete(userId);
        signedIn = false;
      },
      async fetchUserBinding(userId) {
        const user = store.users.get(userId);
        if (!user) throw new Error("Synthetic Auth user does not exist.");
        return user.binding;
      },
      async signIn(email) {
        const expectedEmail = `${context.manifest.marker.toLowerCase()}-${persona}@invalid.example`;
        if (email !== expectedEmail) throw new Error("Synthetic Auth email is not manifest-bound.");
        const user = store.users.get(expectedUserId);
        if (!user) throw new Error("Synthetic Auth user does not exist.");
        user.signedIn = true;
        user.preMfaCapability = Object.freeze({
          kind: "user-session-capability",
          capabilityId: `local-pre-mfa:${context.manifest.runId}:${persona}`,
          subjectUserId: expectedUserId,
          assuranceAtAuthentication: "aal1",
          source: "pre-mfa-authentication",
        });
        signedIn = true;
      },
      async currentSessionIdentity() {
        const user = store.users.get(expectedUserId);
        if (!user || !signedIn) throw new Error("Synthetic user session is not established.");
        return user.binding;
      },
      async mfaEnroll() {
        const user = store.users.get(expectedUserId);
        if (!user || !signedIn) throw new Error("Synthetic AAL1 session is not established.");
        user.factorEnrolled = true;
        return { factorId: `factor:${persona}`, totpSecret: "JBSWY3DPEHPK3PXP" };
      },
      async mfaChallenge(factorId) {
        if (!factorId.startsWith("factor:")) throw new Error("Synthetic MFA factor is invalid.");
        return { challengeId: `challenge:${persona}` };
      },
      async mfaVerify(factorId, challengeId) {
        const user = store.users.get(expectedUserId);
        if (!user || !user.factorEnrolled || factorId !== `factor:${persona}` || challengeId !== `challenge:${persona}`) {
          throw new Error("Synthetic MFA verification failed.");
        }
        user.aal = "aal2";
        user.postMfaCapability = Object.freeze({
          kind: "user-session-capability",
          capabilityId: `local-post-mfa:${context.manifest.runId}:${persona}`,
          subjectUserId: expectedUserId,
          assuranceAtAuthentication: "aal2",
          source: "post-mfa-verification",
        });
      },
      async currentAal() {
        const user = store.users.get(expectedUserId);
        if (!user || !signedIn) throw new Error("Synthetic assurance state is unavailable.");
        return user.aal;
      },
      async signOut() {
        const user = store.users.get(expectedUserId);
        if (user) user.signedIn = false;
        signedIn = false;
      },
    };
  }

  async createAal1Session(persona: PersonaKey, context: LiveRunContext): Promise<BehavioralSession> {
    const userId = context.manifest.users[persona];
    const user = this.users.get(userId);
    if (
      !user
      || user.binding.marker !== context.manifest.marker
      || !user.preMfaCapability
      || user.preMfaCapability.assuranceAtAuthentication !== "aal1"
    ) {
      throw new Error("AAL1 session requires a captured exact pre-MFA synthetic user session.");
    }
    const session: BehavioralSession = {
      userId,
      persona,
      marker: context.manifest.marker,
      clientKind: "user-session",
      aal: "aal1",
      sessionId: `aal1:${context.manifest.runId}:${persona}`,
      origin: "pre-mfa",
      capability: user.preMfaCapability,
    };
    assertBehavioralSessionContext(session, context.manifest);
    return Object.freeze(session);
  }

  async createAal2Session(
    persona: PersonaKey,
    session: EphemeralSession,
    context: LiveRunContext,
  ): Promise<BehavioralSession> {
    const user = this.users.get(context.manifest.users[persona]);
    if (
      !user
      || session.userId !== context.manifest.users[persona]
      || session.aal !== "aal2"
      || user.aal !== "aal2"
      || !user.postMfaCapability
      || user.postMfaCapability.assuranceAtAuthentication !== "aal2"
    ) {
      throw new Error("AAL2 session requires a captured exact post-MFA synthetic user session.");
    }
    const captured: BehavioralSession = {
      userId: session.userId,
      persona,
      marker: context.manifest.marker,
      clientKind: "user-session",
      aal: "aal2",
      sessionId: `aal2:${context.manifest.runId}:${persona}`,
      origin: "post-mfa",
      capability: user.postMfaCapability,
    };
    assertBehavioralSessionContext(captured, context.manifest);
    return Object.freeze(captured);
  }

  isClosed(manifest: FixtureManifest): boolean {
    return Object.values(manifest.users).every((userId) => !this.users.has(userId));
  }
}

function defaultLane2Plan(manifest: FixtureManifest): BoundedCommittedConcurrencyPlan {
  const reviewedG2 = CONCURRENCY_PLAN.find((scenario) => scenario.id === "G2");
  if (!reviewedG2) throw new Error("Reviewed G2 definition is unavailable.");
  assertTransactionallyPossibleTimeline(reviewedG2);
  return {
    lane: "bounded-committed-concurrency",
    marker: manifest.marker,
    fixtureKeys: ["activeAssessment"],
    fixtureIds: { activeAssessment: manifest.fixtures.activeAssessment },
    removableBusinessEffects: [{
      fixtureKey: "activeAssessment",
      fixtureId: manifest.fixtures.activeAssessment,
      effect: "superseded-assessment-removed",
    }],
    retainedImmutableEvidence: [{
      category: "audit",
      eventType: "CASE_UPDATED",
      fixtureKey: "activeAssessment",
      fixtureId: manifest.fixtures.activeAssessment,
      actorProfileId: null,
      caseId: null,
      firmId: null,
      expectedCount: 1,
      retentionReason: "bounded synthetic acceptance evidence",
    }],
    expectedFinalCounts: {
      retainedAuditEvents: 1,
      retainedSecurityEvents: 0,
      residualBusinessRows: 0,
    },
  };
}

class ReviewedLane2Runtime implements LiveAcceptanceRuntime {
  private readonly aal1Sessions = new Map<PersonaKey, BehavioralSession>();
  private readonly aal2Sessions = new Map<PersonaKey, BehavioralSession>();
  private lane2Plan: BoundedCommittedConcurrencyPlan | undefined;
  private cleanupReport: CleanupReconciliation | undefined;
  executeCommittedF?: (context: LiveRunContext) => Promise<Awaited<ReturnType<typeof runLocalLane2Bridge>>["committedF"]>;
  executeTask57Lifecycle?: (context: LiveRunContext) => Promise<Task57LifecycleResult>;

  constructor(
    private readonly context: LiveRunContext,
    private readonly dependencies: Required<Pick<ReviewedRuntimeDependencies, "preflight" | "createAuthAdapters" | "createAal1Session" | "createAal2Session">> & ReviewedRuntimeDependencies,
    private readonly provisioner: ExactSyntheticFixtureProvisioner,
    private readonly scenarioExecutor: Lane2ScenarioExecutor,
    private readonly cleanupAdapter: CatalogVerifiedCleanupAdapter,
    enableLocalCommittedF: boolean,
  ) {
    if (enableLocalCommittedF) {
      this.executeCommittedF = async (context) => {
        if (context !== this.context) throw new Error("Committed-F execution context was substituted.");
        const plan = this.createCommittedFPlan(context);
        return (await runLocalLane2Bridge(createLocalLane2RuntimeBundle(plan), plan)).committedF;
      };
    } else if (this.dependencies.task57LifecycleWiring) {
      // Task #69: this branch is mutually exclusive with the two below --
      // when this dependency is supplied, `executeCommittedF` is left
      // undefined for this runtime instance, so `executeAcceptanceFlow`'s
      // old whole-lifecycle `executeCommittedFPlan` branch is structurally
      // unreachable for it (see live-acceptance.ts). `executeTask57Lifecycle`
      // itself re-validates `wiring.adapters.gIoAdapter`'s production brand
      // on every call (task67-lifecycle-orchestrator.ts), so this branch
      // never needs its own separate fallback gate.
      const wiring = this.dependencies.task57LifecycleWiring;
      this.executeTask57Lifecycle = async (context) => {
        if (context !== this.context) throw new Error("Task 57 lifecycle context was substituted.");
        const plan = this.createCommittedFPlan(context);
        const lane2Plan = defaultLane2Plan(context.manifest);
        const g2Request = wiring.buildG2Request(lane2Plan, context.manifest);
        return executeTask57Lifecycle(plan, wiring.adapters, g2Request);
      };
    } else if (this.dependencies.createCommittedFExecutionAdapter) {
      const createCommittedFExecutionAdapter = this.dependencies.createCommittedFExecutionAdapter;
      this.executeCommittedF = async (context) => {
        if (context !== this.context) throw new Error("Committed-F execution context was substituted.");
        const plan = this.createCommittedFPlan(context);
        return executeCommittedFPlan(
          plan,
          createCommittedFExecutionAdapter(context),
        );
      };
    }
  }

  supportsScenario(scenarioId: LiveScenarioId): boolean {
    return REQUIRED_LANE2_SCENARIO_IDS.includes(scenarioId);
  }

  createCommittedFPlan(context: LiveRunContext): CommittedFPlan {
    if (context !== this.context) throw new Error("Committed-F plan context was substituted.");
    let manifest = createCommittedFManifest(context.manifest.runId);
    for (const persona of COMMITTED_F_PERSONAS) {
      manifest = bindCommittedFAuthUser(
        manifest,
        persona,
        deterministicUuid(context.manifest.runId, `reviewed-local:${persona}`),
      );
    }
    return createCommittedFPlanFromManifest(manifest);
  }

  preflight(context: LiveRunContext): Promise<LivePreflightResult> {
    return this.dependencies.preflight(context);
  }

  createLane2Plan(context: LiveRunContext): BoundedCommittedConcurrencyPlan {
    if (context !== this.context) throw new Error("Runtime context was substituted.");
    const plan = defaultLane2Plan(context.manifest);
    this.lane2Plan = plan;
    return plan;
  }

  createAuthAdapters(persona: PersonaKey, context: LiveRunContext): AuthLifecycleAdapters {
    if (context !== this.context || !REQUIRED_LIVE_PERSONAS.includes(persona)) {
      throw new Error("Auth adapter request is outside the frozen runtime scope.");
    }
    return this.dependencies.createAuthAdapters(persona, context);
  }

  async provisionFixtures(
    context: LiveRunContext,
    sessions: ReadonlyMap<PersonaKey, EphemeralSession>,
  ): Promise<void> {
    if (context !== this.context || sessions.size !== REQUIRED_LIVE_PERSONAS.length) {
      throw new Error("Fixture provisioning requires every exact synthetic AAL2 session.");
    }
    for (const persona of REQUIRED_LIVE_PERSONAS) {
      const session = sessions.get(persona);
      if (!session || session.aal !== "aal2") throw new Error("Fixture provisioning requires AAL2 sessions.");
      assertBehavioralSessionContext(session, context.manifest);
    }
    await this.provisioner.provision();
    const aal1 = await this.dependencies.createAal1Session("viewer", context);
    if (aal1.aal !== "aal1" || aal1.origin !== "pre-mfa" || aal1.userId !== context.manifest.users.viewer) {
      throw new Error("AAL1 session factory did not return the exact pre-MFA session.");
    }
    this.aal1Sessions.set("viewer", aal1);
    for (const persona of REQUIRED_LIVE_PERSONAS) {
      const aal2 = await this.dependencies.createAal2Session(persona, sessions.get(persona)!, context);
      if (
        aal2.aal !== "aal2"
        || aal2.origin !== "post-mfa"
        || aal2.userId !== context.manifest.users[persona]
        || aal2.capability.assuranceAtAuthentication !== "aal2"
      ) {
        throw new Error("AAL2 session factory did not return the exact post-MFA session.");
      }
      this.aal2Sessions.set(persona, aal2);
    }
  }

  async runScenario(
    scenarioId: LiveScenarioId,
    context: LiveRunContext,
    sessions: ReadonlyMap<PersonaKey, EphemeralSession>,
  ): Promise<ScenarioObservation> {
    if (!this.lane2Plan) throw new Error("Lane 2 plan must be created before scenarios.");
    const result = await this.scenarioExecutor.run(
      scenarioId,
      context.manifest,
      this.aal2Sessions,
      this.aal1Sessions,
      this.lane2Plan,
    );
    return {
      passed: result.passed,
      ...(result.failureClass ? { failureClass: result.failureClass } : {}),
    };
  }

  async cleanupFixtures(
    plan: readonly import("./safety").ParameterizedCleanupOperation[],
    context: LiveRunContext,
  ): Promise<{ readonly status: "cleaned"; readonly affectedOperationCount: number }> {
    if (!this.lane2Plan) throw new Error("Cleanup requires the approved Lane 2 plan.");
    this.cleanupReport = await this.cleanupAdapter.cleanup(context.manifest, plan, this.lane2Plan);
    if (this.cleanupReport.status !== "cleaned") {
      throw new Error("Exact fixture cleanup or immutable evidence reconciliation failed.");
    }
    return {
      status: "cleaned",
      affectedOperationCount: this.cleanupReport.affectedOperationCount,
    };
  }

  async readLane2FinalState(
    context: LiveRunContext,
    plan: BoundedCommittedConcurrencyPlan,
  ): Promise<Lane2FinalState> {
    if (!this.cleanupReport || this.cleanupReport.status !== "cleaned") {
      throw new Error("Final state cannot be read before exact cleanup succeeds.");
    }
    if (this.dependencies.authClosure && !this.dependencies.authClosure.isClosed(context.manifest)) {
      throw new Error("Synthetic Auth/MFA lifecycle remains open.");
    }
    return this.cleanupAdapter.readFinalState(context.manifest, plan);
  }
}

/**
 * Construction-only factory. Defaults are entirely in-memory; a future live
 * implementation can supply the same typed dependencies after independent
 * review without changing Task #31's orchestration or safety gates.
 */
function createReviewedLane2RuntimeFactoryInternal(
  supplied: ReviewedRuntimeDependencies = {},
  enableLocalCommittedF: boolean,
): LiveRuntimeFactory {
  return (context: LiveRunContext): LiveAcceptanceRuntime => {
    validateReviewedRuntimeContext(context);
    const auth = supplied.authClosure ? undefined : new InMemoryAuthLifecycle();
    const fixtureStore = supplied.fixtureStore ?? new InMemoryExactFixtureStore();
    const defaultScenarioIo = new InMemoryScenarioIo();
    const scenarioIo = supplied.scenarioIo ?? defaultScenarioIo;
    const g2Io = supplied.g2Io ?? (supplied.scenarioIo ? undefined : defaultScenarioIo);
    if (!g2Io) {
      throw new Error("A reviewed G2 IO adapter is required when supplying a custom scenario adapter.");
    }
    const catalog = supplied.cleanupCatalog ?? new InMemoryCatalogCleanupIo(fixtureStore);
    const createAuthAdapters = supplied.createAuthAdapters
      ?? ((persona: PersonaKey, runtimeContext: LiveRunContext) => {
        if (!auth) throw new Error("An Auth adapter factory is required when Auth closure is supplied.");
        return auth.createAdapters(persona, runtimeContext);
      });
    const createAal1Session = supplied.createAal1Session
      ?? (async (persona: PersonaKey, runtimeContext: LiveRunContext) => {
        if (!auth) throw new Error("An AAL1 session factory is required when Auth closure is supplied.");
        return auth.createAal1Session(persona, runtimeContext);
      });
    const createAal2Session = supplied.createAal2Session
      ?? (async (persona: PersonaKey, session: EphemeralSession, runtimeContext: LiveRunContext) => {
        if (!auth) throw new Error("An AAL2 session factory is required when Auth closure is supplied.");
        return auth.createAal2Session(persona, session, runtimeContext);
      });
    const preflight = supplied.preflight ?? (async (): Promise<LivePreflightResult> => ({
      migrationSha256: "810901d484b10431664f60146a61c0b9f5eb053f703d74245618edb07baebf46",
      migration023Applied: true,
      migration024Absent: true,
      fixtureIdsAbsent: true,
      lane2Ready: true,
    }));
    const provisioner = new ExactSyntheticFixtureProvisioner(context.manifest, fixtureStore);
    const cleanupAdapter = new CatalogVerifiedCleanupAdapter(
      catalog,
      supplied.authClosure ?? auth!,
      (fixtureKey) => provisioner.recordCleaned(fixtureKey),
    );
    const executor = new Lane2ScenarioExecutor(scenarioIo, g2Io);
    return new ReviewedLane2Runtime(
      context,
      {
        ...supplied,
        preflight,
        createAuthAdapters,
        createAal1Session,
        createAal2Session,
        authClosure: supplied.authClosure ?? auth,
      },
      provisioner,
      executor,
      cleanupAdapter,
      enableLocalCommittedF,
    );
  };
}

export function createReviewedLane2RuntimeFactory(
  supplied: ReviewedRuntimeDependencies = {},
): LiveRuntimeFactory {
  return createReviewedLane2RuntimeFactoryInternal(supplied, true);
}

/**
 * Production-only composition seam. Unlike the local factory above, this
 * accepts no in-memory defaults and therefore cannot turn an explicit CLI
 * selection into a mock-backed live PASS.
 */
export function createReviewedProductionLane2RuntimeFactory(
  dependencies: ReviewedLiveRuntimeDependencies,
): LiveRuntimeFactory {
  assertCompleteLiveRuntimeDependencies(dependencies);
  return createReviewedLane2RuntimeFactoryInternal(dependencies, false);
}

/**
 * CLI selection deliberately reaches this factory seam before reporting a
 * BLOCKED result. A future live adapter bundle must be injected through the
 * production-only factory above; this task never registers one implicitly.
 */
export function createExplicitlySelectedReviewedRuntimeFactory(): LiveRuntimeFactory {
  return (context: LiveRunContext): never => {
    validateReviewedRuntimeContext(context);
    const error = new Error(
      "Reviewed Lane 2 runtime is selected but no separately reviewed live adapter bundle is registered.",
    );
    error.name = "ReviewedRuntimeUnavailableError";
    throw error;
  };
}