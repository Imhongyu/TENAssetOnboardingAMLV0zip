import {
  CatalogVerifiedCleanupAdapter,
  InMemoryCatalogCleanupIo,
  type CatalogCleanupIo,
  type ImmutableEvidenceReconciliation,
} from "./cleanup-adapter";
import {
  ExactSyntheticFixtureProvisioner,
  FixtureCollisionError,
  InMemoryExactFixtureStore,
  type SyntheticFixturePayload,
} from "./fixture-provisioner";
import {
  REVIEWED_RUNTIME_FLAG,
  REQUIRED_LANE2_SCENARIO_IDS,
  resolveCliRuntimeOptions,
  runLane2Acceptance,
  serializeRunnerResult,
  type LivePreflightResult,
  type LiveRunContext,
} from "./live-acceptance";
import {
  createReviewedLane2RuntimeFactory,
  createReviewedProductionLane2RuntimeFactory,
  InMemoryAuthLifecycle,
  runBoundAuthorization,
} from "./runtime-factory";
import {
  InMemoryScenarioIo,
  Lane2ScenarioExecutor,
  type BehavioralSession,
  type ScenarioRequest,
} from "./scenario-executor";
import {
  assertSafeCleanupPlan,
  type ParameterizedCleanupOperation,
} from "./safety";
import { buildTypedCleanupPlan } from "./cleanup-design";
import {
  deleteBoundSyntheticUser,
  type AuthLifecycleAdapters,
} from "./provisioning-design";
import type { BoundedCommittedConcurrencyPlan } from "./stages";
import {
  createFixtureManifest,
  MIGRATION_023_SHA256,
  type FixtureManifest,
  type PersonaKey,
} from "./types";

let checks = 0;

function expect(condition: boolean, message: string): void {
  checks += 1;
  if (!condition) throw new Error(message);
}

function expectThrows(action: () => Promise<unknown> | unknown, message: string): Promise<void> {
  return Promise.resolve()
    .then(action)
    .then(
      () => { throw new Error(message); },
      () => { checks += 1; },
    );
}

function validEnvironment(runId: string): NodeJS.ProcessEnv {
  return {
    NODE_ENV: "test",
    PHASE3E2_HARNESS_EXECUTE: "AUTHORIZED_LIVE_ONLY",
    PHASE3E2_HARNESS_LIVE_AUTHORIZATION: runBoundAuthorization(runId),
    SUPABASE_URL: "https://synthetic.invalid.example",
    SUPABASE_ANON_KEY: "synthetic-anon-key",
    SUPABASE_SERVICE_ROLE_KEY: "synthetic-service-role-key",
    PHASE3E2_DATABASE_URL: "postgresql://synthetic.invalid.example/database",
  };
}

function contextFor(runId: string, authorization = runBoundAuthorization(runId)): LiveRunContext {
  const manifest = createFixtureManifest(runId);
  return {
    invocation: { lane: "bounded-committed-concurrency", confirmed: true, runtimeSelection: "external" },
    environment: {
      PHASE3E2_HARNESS_EXECUTE: "AUTHORIZED_LIVE_ONLY",
      PHASE3E2_HARNESS_LIVE_AUTHORIZATION: authorization,
      SUPABASE_URL: "https://synthetic.invalid.example",
      SUPABASE_ANON_KEY: "synthetic-anon-key",
      SUPABASE_SERVICE_ROLE_KEY: "synthetic-service-role-key",
      PHASE3E2_DATABASE_URL: "postgresql://synthetic.invalid.example/database",
    },
    manifest,
    fixturePlan: {
      manifest,
      lane: "bounded-committed-concurrency",
      marker: manifest.marker,
      fixtureKeys: Object.keys(manifest.fixtures),
    },
    approval: `APPROVE_${runId}`,
    redact: () => "[REDACTED]",
  };
}

function lane2Plan(manifest: FixtureManifest): BoundedCommittedConcurrencyPlan {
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

function session(
  manifest: FixtureManifest,
  persona: PersonaKey,
  aal: "aal1" | "aal2",
): BehavioralSession {
  return {
    userId: manifest.users[persona],
    persona,
    marker: manifest.marker,
    clientKind: "user-session",
    aal,
    sessionId: `${aal}:${manifest.runId}:${persona}`,
    origin: aal === "aal1" ? "pre-mfa" : "post-mfa",
    capability: {
      kind: "user-session-capability",
      capabilityId: `local-${aal}:${manifest.runId}:${persona}`,
      subjectUserId: manifest.users[persona],
      assuranceAtAuthentication: aal,
      source: aal === "aal1" ? "pre-mfa-authentication" : "post-mfa-verification",
    },
  };
}

function allAal2(manifest: FixtureManifest): ReadonlyMap<PersonaKey, BehavioralSession> {
  const personas: PersonaKey[] = [
    "admin",
    "complianceOfficer",
    "relationshipManager",
    "viewer",
    "effectiveRole",
    "secondFirm",
    "concurrencyA",
    "concurrencyB",
  ];
  return new Map(personas.map((personaKey) => [personaKey, session(manifest, personaKey, "aal2")]));
}

class FailingFixtureStore extends InMemoryExactFixtureStore {
  constructor(private readonly failKey: string) {
    super();
  }

  override async create(payload: SyntheticFixturePayload): Promise<{ readonly id: string }> {
    if (payload.id === this.failKey) throw new Error("controlled local fixture creation failure");
    return super.create(payload);
  }
}

class TrackingCatalog extends InMemoryCatalogCleanupIo {
  deleteCalls = 0;

  override async deleteExact(target: Parameters<CatalogCleanupIo["deleteExact"]>[0]): Promise<{ readonly affectedCount: number }> {
    this.deleteCalls += 1;
    return super.deleteExact(target);
  }
}

class FlipEvidenceCatalog extends InMemoryCatalogCleanupIo {
  private reads = 0;

  override async readImmutableEvidence(
    manifest: FixtureManifest,
    plan: BoundedCommittedConcurrencyPlan,
  ): Promise<readonly ImmutableEvidenceReconciliation[]> {
    this.reads += 1;
    if (this.reads === 1) return super.readImmutableEvidence(manifest, plan);
    return [{
      runId: manifest.runId,
      actor: null,
      fixtureIds: [manifest.fixtures.activeAssessment],
      eventCategory: "audit",
      eventType: "CASE_UPDATED",
      expectedBoundedCount: 1,
      observedBoundedCount: 0,
      attributionStatus: "COUNT_MISMATCH",
    }];
  }
}

async function fullRun(
  runId: string,
  factory = createReviewedLane2RuntimeFactory(),
): Promise<Awaited<ReturnType<typeof runLane2Acceptance>>> {
  return runLane2Acceptance(
    ["--lane2", "--confirm-live-acceptance", REVIEWED_RUNTIME_FLAG],
    validEnvironment(runId),
    { runIdFactory: () => runId, createRuntime: factory },
  );
}

async function run(): Promise<void> {
  const constructionContext = contextFor("TASK32CONSTRUCT");
  let inspectCalls = 0;
  const constructionStore = new InMemoryExactFixtureStore();
  const originalInspect = constructionStore.inspect.bind(constructionStore);
  constructionStore.inspect = async (target) => {
    inspectCalls += 1;
    return originalInspect(target);
  };
  const factory = createReviewedLane2RuntimeFactory({ fixtureStore: constructionStore });
  await factory(constructionContext);
  expect(inspectCalls === 0, "Runtime construction performed fixture IO.");

  await expectThrows(
    () => createReviewedLane2RuntimeFactory()(contextFor("TASK32BADAUTH", "yes")),
    "Generic live authorization was accepted.",
  );
  await expectThrows(
    () => createReviewedLane2RuntimeFactory()(contextFor("TASK32CROSS", runBoundAuthorization("TASK32OTHER"))),
    "Cross-run authorization was accepted.",
  );
  const validRuntime = await createReviewedLane2RuntimeFactory()(contextFor("TASK32VALID"));
  expect(validRuntime.supportsScenario("G2"), "Valid run-bound authorization did not construct runtime.");
  await expectThrows(
    () => createReviewedProductionLane2RuntimeFactory({} as never),
    "Production runtime accepted an incomplete adapter bundle and could fall back to local mocks.",
  );

  let unexpectedFactoryCalls = 0;
  const missingEnv = await runLane2Acceptance(
    ["--lane2", "--confirm-live-acceptance"],
    {} as NodeJS.ProcessEnv,
    {
      createRuntime: () => {
        unexpectedFactoryCalls += 1;
        return createReviewedLane2RuntimeFactory()(contextFor("TASK32MISSING"));
      },
    },
  );
  expect(missingEnv.classification === "BLOCKED" && unexpectedFactoryCalls === 0, "Missing environment reached runtime construction.");

  const cliOptions = await resolveCliRuntimeOptions([
    "--lane2",
    "--confirm-live-acceptance",
    REVIEWED_RUNTIME_FLAG,
  ]);
  expect(typeof cliOptions.createRuntime === "function", "Reviewed CLI selection did not resolve a runtime factory.");
  const cliSelectedWithoutAdapters = await runLane2Acceptance(
    ["--lane2", "--confirm-live-acceptance", REVIEWED_RUNTIME_FLAG],
    validEnvironment("TASK32CLIBLOCKED"),
    { ...cliOptions, runIdFactory: () => "TASK32CLIBLOCKED" },
  );
  expect(
    cliSelectedWithoutAdapters.classification === "BLOCKED"
      && cliSelectedWithoutAdapters.message.includes("no separately reviewed live adapter bundle"),
    "Reviewed CLI selection did not fail closed before a live adapter bundle was injected.",
  );

  const collisionManifest = createFixtureManifest("TASK32COLLISION");
  const collisionStore = new InMemoryExactFixtureStore();
  const collisionProvisioner = new ExactSyntheticFixtureProvisioner(collisionManifest, collisionStore);
  collisionStore.seed(collisionProvisioner.payload("primaryFirm"));
  await expectThrows(
    () => collisionProvisioner.provision(),
    "Exact fixture collision did not fail closed.",
  );
  expect(
    collisionProvisioner.lifecycle().find((record) => record.key === "primaryFirm")?.state === "FAILED",
    "Collision fixture did not remain failed.",
  );

  const partialManifest = createFixtureManifest("TASK32PARTIAL");
  const failingStore = new FailingFixtureStore(partialManifest.fixtures.primaryFund);
  const partialProvisioner = new ExactSyntheticFixtureProvisioner(partialManifest, failingStore);
  await expectThrows(() => partialProvisioner.provision(), "Partial fixture provisioning unexpectedly passed.");
  const partialRecords = partialProvisioner.lifecycle();
  expect(
    partialRecords.find((record) => record.key === "primaryFirm")?.state === "CREATED"
      && partialRecords.find((record) => record.key === "primaryFund")?.state === "FAILED"
      && partialRecords.find((record) => record.key === "primaryCase")?.state === "PLANNED",
    "Partial fixture lifecycle did not preserve exact CREATED/FAILED/PLANNED states.",
  );
  const compensation = await partialProvisioner.compensateCreated();
  expect(
    compensation.status === "compensated"
      && compensation.cleanedFixtureKeys.includes("primaryFirm")
      && !compensation.cleanedFixtureKeys.includes("primaryCase"),
    "Compensation did not target only proven-created current-run fixtures.",
  );

  const sessionManifest = createFixtureManifest("TASK32SESSIONS");
  const scenarioIo = new InMemoryScenarioIo();
  const executor = new Lane2ScenarioExecutor(scenarioIo, scenarioIo);
  const aal2 = allAal2(sessionManifest);
  const aal1Viewer = session(sessionManifest, "viewer", "aal1");
  const f2Requests: ScenarioRequest[] = [];
  const capturedIo = {
    async execute(request: ScenarioRequest) {
      f2Requests.push(request);
      return scenarioIo.execute(request);
    },
  };
  const captureExecutor = new Lane2ScenarioExecutor(capturedIo, scenarioIo);
  const f2Result = await captureExecutor.run(
    "F2",
    sessionManifest,
    aal2,
    new Map([["viewer", aal1Viewer]]),
    lane2Plan(sessionManifest),
  );
  expect(f2Result.passed && f2Result.expectedDenials === 2, "Expected authorization denials were not classified as passing evidence.");
  const aal1Request = f2Requests.find((request) => request.checkId === "F2-aal1-read");
  const aal2Request = f2Requests.find((request) => request.checkId === "F2-aal2-same-firm-read");
  expect(
    aal1Request?.session?.aal === "aal1"
      && aal1Request.session.origin === "pre-mfa"
      && aal2Request?.session?.aal === "aal2"
      && aal2Request.session.origin === "post-mfa"
      && aal1Request.session.sessionId !== aal2Request.session.sessionId
      && aal1Request.session.capability.assuranceAtAuthentication === "aal1"
      && aal1Request.session.capability.source === "pre-mfa-authentication"
      && aal2Request.session.capability.assuranceAtAuthentication === "aal2"
      && aal2Request.session.capability.source === "post-mfa-verification"
      && aal1Request.session.capability.capabilityId !== aal2Request.session.capability.capabilityId,
    "AAL1 and AAL2 did not use distinct genuine mock session states.",
  );
  expect(
    f2Requests.every((request) => request.actor === "catalog-reader" || request.session?.clientKind === "user-session"),
    "Behavioral executor substituted a control-plane identity.",
  );

  scenarioIo.setOutcome("F1-direct-dml", { outcome: "success" });
  const directDmlResult = await executor.run(
    "F1",
    sessionManifest,
    aal2,
    new Map([["viewer", aal1Viewer]]),
    lane2Plan(sessionManifest),
  );
  expect(
    !directDmlResult.passed && directDmlResult.failureClass === "CRITICAL_UNEXPECTED_SUCCESS_DIRECT_DML",
    "Unexpected direct DML success was not classified as critical.",
  );

  const stoppedIo = new InMemoryScenarioIo();
  stoppedIo.setOutcome("F1-direct-dml", { outcome: "success" });
  const stoppedRun = await fullRun(
    "TASK32STOP",
    createReviewedLane2RuntimeFactory({ scenarioIo: stoppedIo, g2Io: stoppedIo }),
  );
  expect(
    stoppedRun.classification === "FAIL"
      && stoppedRun.scenarioCounts.scheduled === 12 + REQUIRED_LANE2_SCENARIO_IDS.indexOf("F1") + 1,
    "Unexpected negative-scenario success did not stop later scenario execution.",
  );

  const cleanupManifest = createFixtureManifest("TASK32CLEANUP");
  const cleanupStore = new InMemoryExactFixtureStore();
  const cleanupProvisioner = new ExactSyntheticFixtureProvisioner(cleanupManifest, cleanupStore);
  await cleanupProvisioner.provision();
  const cleanupCatalog = new InMemoryCatalogCleanupIo(cleanupStore);
  const cleanupAdapter = new CatalogVerifiedCleanupAdapter(cleanupCatalog, { isClosed: () => true });
  const cleanupPlan = buildTypedCleanupPlan(cleanupManifest);
  const cleanupResult = await cleanupAdapter.cleanup(cleanupManifest, cleanupPlan, lane2Plan(cleanupManifest));
  expect(
    cleanupResult.status === "cleaned"
      && cleanupResult.evidence.every((item) =>
        item.exactId === cleanupManifest.fixtures[
          cleanupPlan.find((operation) => operation.target.fixtureId === item.exactId)!.target.fixtureKey
        ]
        && item.preCleanupCount === 1
        && item.affectedCount === 1
        && item.postCleanupCount === 0,
      ),
    "Cleanup did not return exact per-fixture 1/1/0 evidence.",
  );
  expect(
    cleanupResult.immutableEvidence.every((item) => item.attributionStatus === "ATTRIBUTED")
      && cleanupPlan.every((operation) => operation.kind === "catalog-verification-required"),
    "Immutable evidence was not reconciled separately from mutable cleanup.",
  );
  const evidenceMismatchManifest = createFixtureManifest("TASK32EVIDENCE");
  const evidenceMismatchStore = new InMemoryExactFixtureStore();
  const evidenceMismatchProvisioner = new ExactSyntheticFixtureProvisioner(
    evidenceMismatchManifest,
    evidenceMismatchStore,
  );
  await evidenceMismatchProvisioner.provision();
  const evidenceMismatchCatalog = new InMemoryCatalogCleanupIo(evidenceMismatchStore);
  evidenceMismatchCatalog.setImmutableEvidence(evidenceMismatchManifest.runId, [{
    runId: evidenceMismatchManifest.runId,
    actor: "unrelated-actor",
    fixtureIds: [evidenceMismatchManifest.fixtures.primaryCase],
    eventCategory: "audit",
    eventType: "CASE_UPDATED",
    expectedBoundedCount: 1,
    observedBoundedCount: 1,
    attributionStatus: "ATTRIBUTED",
  }]);
  const evidenceMismatchResult = await new CatalogVerifiedCleanupAdapter(
    evidenceMismatchCatalog,
    { isClosed: () => true },
  ).cleanup(
    evidenceMismatchManifest,
    buildTypedCleanupPlan(evidenceMismatchManifest),
    lane2Plan(evidenceMismatchManifest),
  );
  expect(
    evidenceMismatchResult.status === "failed",
    "Wrong fixture/actor immutable evidence was accepted as run-attributable.",
  );
  const evidenceCoverageManifest = createFixtureManifest("TASK32EVIDENCECOVER");
  const evidenceCoverageStore = new InMemoryExactFixtureStore();
  const evidenceCoverageProvisioner = new ExactSyntheticFixtureProvisioner(
    evidenceCoverageManifest,
    evidenceCoverageStore,
  );
  await evidenceCoverageProvisioner.provision();
  const evidenceCoverageCatalog = new InMemoryCatalogCleanupIo(evidenceCoverageStore);
  evidenceCoverageCatalog.setImmutableEvidence(evidenceCoverageManifest.runId, []);
  const evidenceCoverageResult = await new CatalogVerifiedCleanupAdapter(
    evidenceCoverageCatalog,
    { isClosed: () => true },
  ).cleanup(
    evidenceCoverageManifest,
    buildTypedCleanupPlan(evidenceCoverageManifest),
    lane2Plan(evidenceCoverageManifest),
  );
  expect(
    evidenceCoverageResult.status === "failed",
    "Missing immutable evidence coverage was accepted.",
  );
  const malformedPlan: readonly ParameterizedCleanupOperation[] = [{
    ...cleanupPlan[0],
    target: { ...cleanupPlan[0].target, fixtureId: "*" },
  } as ParameterizedCleanupOperation];
  await expectThrows(
    () => cleanupAdapter.cleanup(cleanupManifest, malformedPlan, lane2Plan(cleanupManifest)),
    "Broad/wildcard cleanup target was accepted.",
  );
  await expectThrows(
    () => assertSafeCleanupPlan("DELETE FROM cases", cleanupManifest.marker),
    "Raw cleanup text was accepted.",
  );

  const authContext = contextFor("TASK32AUTHCLEAN");
  const authLifecycle = new InMemoryAuthLifecycle();
  const authAdapters = authLifecycle.createAdapters("viewer", authContext);
  await authAdapters.createUser({
    id: authContext.manifest.users.viewer,
    email: `${authContext.manifest.marker.toLowerCase()}-viewer@invalid.example`,
    password: "local-only",
    marker: authContext.manifest.marker,
    persona: "viewer",
  });
  await expectThrows(
    () => authAdapters.deleteUser(authContext.manifest.users.admin),
    "Auth deletion accepted a non-owned user ID.",
  );
  let ambiguousDeleteCalls = 0;
  const ambiguousAdapters: AuthLifecycleAdapters = {
    kind: "local-mock",
    assertMutationAuthorized() {},
    async createUser() { return { userId: authContext.manifest.users.viewer }; },
    async deleteUser() { ambiguousDeleteCalls += 1; },
    async fetchUserBinding() {
      return { userId: authContext.manifest.users.viewer, persona: "viewer", marker: "PHASE3E2_TEST_OTHER" };
    },
    async signIn() {},
    async currentSessionIdentity() { return { userId: authContext.manifest.users.viewer, persona: "viewer", marker: authContext.manifest.marker }; },
    async mfaEnroll() { return { factorId: "fake", totpSecret: "JBSWY3DPEHPK3PXP" }; },
    async mfaChallenge() { return { challengeId: "fake" }; },
    async mfaVerify() {},
    async currentAal() { return "aal2" as const; },
    async signOut() {},
  };
  await expectThrows(
    () => deleteBoundSyntheticUser(ambiguousAdapters, authContext.manifest, "viewer"),
    "Ambiguous Auth ownership was accepted.",
  );
  expect(ambiguousDeleteCalls === 0, "Ambiguous Auth ownership triggered deletion.");

  const failureStore = new InMemoryExactFixtureStore();
  const failureCatalog = new TrackingCatalog(failureStore);
  const scenarioFailureIo = new InMemoryScenarioIo();
  scenarioFailureIo.setOutcome("F1-direct-dml", { outcome: "error" });
  const failedScenarioRun = await fullRun(
    "TASK32SCENARIOFAIL",
    createReviewedLane2RuntimeFactory({
      fixtureStore: failureStore,
      cleanupCatalog: failureCatalog,
      scenarioIo: scenarioFailureIo,
      g2Io: scenarioFailureIo,
    }),
  );
  expect(
    failedScenarioRun.classification === "FAIL" && failureCatalog.deleteCalls > 0,
    "Scenario failure did not still invoke exact safe cleanup.",
  );

  const incompleteStore = new InMemoryExactFixtureStore();
  const incompleteCatalog: CatalogCleanupIo = {
    async verifyExact(target) {
      const probe = await incompleteStore.inspect({ table: target.table, id: target.exactId });
      return { probe, preCleanupCount: probe.exists ? 1 : 0, ownershipVerified: false };
    },
    async deleteExact() { return { affectedCount: 0 }; },
    async countExact() { return 1; },
    async readImmutableEvidence(manifest, plan) {
      return [{
        runId: manifest.runId,
        actor: null,
        fixtureIds: [manifest.fixtures.activeAssessment],
        eventCategory: "audit",
        eventType: "CASE_UPDATED",
        expectedBoundedCount: plan.expectedFinalCounts.retainedAuditEvents,
        observedBoundedCount: plan.expectedFinalCounts.retainedAuditEvents,
        attributionStatus: "ATTRIBUTED",
      }];
    },
  };
  const incompleteRun = await fullRun(
    "TASK32INCOMPLETE",
    createReviewedLane2RuntimeFactory({ fixtureStore: incompleteStore, cleanupCatalog: incompleteCatalog }),
  );
  expect(incompleteRun.classification === "CLEANUP_INCOMPLETE", "Cleanup failure produced a passing result.");

  const flipStore = new InMemoryExactFixtureStore();
  const flipRun = await fullRun(
    "TASK32FINAL",
    createReviewedLane2RuntimeFactory({
      fixtureStore: flipStore,
      cleanupCatalog: new FlipEvidenceCatalog(flipStore),
    }),
  );
  expect(
    flipRun.classification === "FAIL" && !flipRun.immutableEvidenceReconciled,
    "Final-state immutable-evidence mismatch did not prevent PASS.",
  );

  const successful = await fullRun("TASK32SUCCESS");
  expect(
    successful.classification === "PASS"
      && successful.cleanupStatus === "cleaned"
      && successful.immutableEvidenceReconciled
      && successful.scenarioCounts.passed === REQUIRED_LANE2_SCENARIO_IDS.length + 12,
    "Successful mock Lane 2 flow did not require exact reconciliation.",
  );

  const serialized = serializeRunnerResult(successful);
  expect(
    !serialized.includes("synthetic-anon-key") && !serialized.includes("synthetic-service-role-key"),
    "Serialized result exposed secret-shaped values.",
  );

  const preflight: LivePreflightResult = {
    migrationSha256: MIGRATION_023_SHA256,
    migration023Applied: true,
    migration024Absent: true,
    fixtureIdsAbsent: true,
    lane2Ready: true,
  };
  expect(preflight.migrationSha256 === MIGRATION_023_SHA256, "Local test preflight constant drifted.");

  console.log(`Phase 3E-2 Task 32 local tests: ${checks} / ${checks} PASS`);
  console.log("Live connectivity: not attempted");
}

run().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});