import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import {
  exitCodeFor,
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
import {
  type AuthLifecycleAdapters,
  type EphemeralSession,
  type SyntheticPersonaBinding,
} from "./provisioning-design";
import type { BoundedCommittedConcurrencyPlan, Lane2FinalState } from "./stages";
import { deterministicUuid, MIGRATION_023_SHA256, type PersonaKey } from "./types";
import type { ParameterizedCleanupOperation } from "./safety";
import {
  COMMITTED_F_PERSONAS,
  bindCommittedFAuthUser,
  createCommittedFManifest,
  createCommittedFPlanFromManifest,
  type CommittedFPlan,
} from "./committed-f-contract";
import { createLocalLane2RuntimeBundle } from "./lane2-local-runtime-bundle";
import { runLocalLane2Bridge } from "./lane2-runtime-bridge";

let checks = 0;

function expect(condition: boolean, message: string): void {
  checks += 1;
  if (!condition) throw new Error(message);
}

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

interface FakeRuntimeOptions {
  readonly failScenario?: string;
  readonly cleanupFails?: boolean;
  readonly finalStateFails?: boolean;
  readonly provisionFails?: boolean;
  readonly failAuthPersona?: PersonaKey;
  readonly committedF?: boolean;
}

class FakeLane2Runtime implements LiveAcceptanceRuntime {
  readonly supportedScenarioIds = new Set<string>(REQUIRED_LANE2_SCENARIO_IDS);
  readonly scheduled: string[] = [];
  readonly cleanupPlans: ParameterizedCleanupOperation[][] = [];
  readonly createdUserIds = new Set<string>();
  readonly deletedUserIds = new Set<string>();
  fixturesProvisioned = false;
  executeCommittedF?: (context: LiveRunContext) => Promise<Awaited<ReturnType<typeof runLocalLane2Bridge>>["committedF"]>;

  private readonly options: FakeRuntimeOptions;

  constructor(options: FakeRuntimeOptions = {}) {
    this.options = { committedF: true, ...options };
    if (this.options.committedF) {
      this.executeCommittedF = async (context) => {
        const plan = this.createCommittedFPlan(context);
        return (await runLocalLane2Bridge(createLocalLane2RuntimeBundle(plan), plan)).committedF;
      };
    }
  }

  supportsScenario(scenarioId: string): boolean {
    return this.supportedScenarioIds.has(scenarioId);
  }

  async preflight(_context: LiveRunContext): Promise<LivePreflightResult> {
    return {
      migrationSha256: MIGRATION_023_SHA256,
      migration023Applied: true,
      migration024Absent: true,
      fixtureIdsAbsent: true,
      lane2Ready: true,
    };
  }

  createLane2Plan(context: LiveRunContext): BoundedCommittedConcurrencyPlan {
    return {
      lane: "bounded-committed-concurrency",
      marker: context.manifest.marker,
      fixtureKeys: ["activeAssessment"],
      fixtureIds: { activeAssessment: context.manifest.fixtures.activeAssessment },
      removableBusinessEffects: [{
        fixtureKey: "activeAssessment",
        fixtureId: context.manifest.fixtures.activeAssessment,
        effect: "superseded-assessment-removed",
      }],
      retainedImmutableEvidence: [{
        category: "audit",
        eventType: "CASE_UPDATED",
        fixtureKey: "activeAssessment",
        fixtureId: context.manifest.fixtures.activeAssessment,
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

  createCommittedFPlan(context: LiveRunContext): CommittedFPlan {
    let manifest = createCommittedFManifest(context.manifest.runId);
    for (const persona of COMMITTED_F_PERSONAS) {
      manifest = bindCommittedFAuthUser(
        manifest, persona, deterministicUuid(context.manifest.runId, `committed-local:${persona}`),
      );
    }
    return createCommittedFPlanFromManifest(manifest);
  }


  createAuthAdapters(persona: PersonaKey, context: LiveRunContext): AuthLifecycleAdapters {
    const userId = context.manifest.users[persona];
    const calls = this;
    let signedIn = false;
    const adapters: AuthLifecycleAdapters = {
      kind: "local-mock",
      assertMutationAuthorized() {},
      async createUser(request) {
        calls.createdUserIds.add(request.id);
        return { userId: request.id };
      },
      async deleteUser(id) {
        calls.deletedUserIds.add(id);
      },
      async fetchUserBinding(id): Promise<SyntheticPersonaBinding> {
        return { userId: id, persona, marker: context.manifest.marker };
      },
      async signIn() {
        signedIn = true;
      },
      async currentSessionIdentity(): Promise<SyntheticPersonaBinding> {
        return { userId, persona, marker: context.manifest.marker };
      },
      async mfaEnroll() {
        if (persona === calls.options.failAuthPersona) {
          throw new Error("synthetic mfa enrollment failure");
        }
        return { factorId: "FAKE_FACTOR", totpSecret: "JBSWY3DPEHPK3PXP" };
      },
      async mfaChallenge() {
        return { challengeId: "FAKE_CHALLENGE" };
      },
      async mfaVerify() {
        if (!signedIn) throw new Error("mock session absent");
      },
      async currentAal() {
        return "aal2";
      },
      async signOut() {},
    };
    return adapters;
  }

  async provisionFixtures(): Promise<void> {
    this.fixturesProvisioned = true;
    if (this.options.provisionFails) {
      throw new Error("synthetic partial fixture provisioning failure");
    }
  }

  async runScenario(
    scenarioId: string,
    _context: LiveRunContext,
    _sessions: ReadonlyMap<PersonaKey, EphemeralSession>,
  ): Promise<ScenarioObservation> {
    this.scheduled.push(scenarioId);
    if (scenarioId === this.options.failScenario) {
      return { passed: false, failureClass: "synthetic-controlled-failure" };
    }
    return { passed: true };
  }

  async cleanupFixtures(
    plan: readonly ParameterizedCleanupOperation[],
  ): Promise<CleanupResult> {
    this.cleanupPlans.push([...plan]);
    if (this.options.cleanupFails) throw new Error("synthetic cleanup failure");
    return { status: "cleaned", affectedOperationCount: plan.length };
  }

  async readLane2FinalState(
    context: LiveRunContext,
    plan: BoundedCommittedConcurrencyPlan,
  ): Promise<Lane2FinalState> {
    if (this.options.finalStateFails) {
      return {
        lane: "bounded-committed-concurrency",
        residualFixtureRows: 1 as never,
        removableBusinessEffects: [],
        retainedImmutableEvidence: plan.retainedImmutableEvidence,
      };
    }
    return {
      lane: "bounded-committed-concurrency",
      residualFixtureRows: 0,
      removableBusinessEffects: plan.removableBusinessEffects.map((effect) => ({
        ...effect,
        observedResidualState: "absent",
      })),
      retainedImmutableEvidence: plan.retainedImmutableEvidence,
    };
  }
}

async function run(): Promise<void> {
  const noArgs = await runLane2Acceptance([], validEnvironment());
  expect(noArgs.classification === "BLOCKED", "No-argument invocation was not blocked.");
  expect(exitCodeFor(noArgs) === 2, "Blocked invocation did not return exit code 2.");

  const missingConfirmation = await runLane2Acceptance(["--lane2"], validEnvironment());
  expect(missingConfirmation.classification === "BLOCKED", "Missing confirmation was accepted.");

  const unsupportedLane = await runLane2Acceptance(
    ["--lane1", "--confirm-live-acceptance"],
    validEnvironment(),
  );
  expect(unsupportedLane.classification === "BLOCKED", "Lane 1 was not blocked.");

  const conflictingFlags = await runLane2Acceptance(
    ["--lane2", "--lane2", "--confirm-live-acceptance"],
    validEnvironment(),
  );
  expect(conflictingFlags.classification === "BLOCKED", "Duplicate flags were accepted.");

  const opaqueArgument = await runLane2Acceptance(
    ["--authorization=opaque-test-secret"],
    validEnvironment(),
  );
  expect(opaqueArgument.classification === "BLOCKED", "Opaque unsupported argument was accepted.");
  expect(!serializeRunnerResult(opaqueArgument).includes("opaque-test-secret"), "Unsupported argument was echoed.");

  let factoryCalls = 0;
  const missingEnvironment = await runLane2Acceptance(
    ["--lane2", "--confirm-live-acceptance"],
    {} as NodeJS.ProcessEnv,
    { createRuntime: () => {
      factoryCalls += 1;
      return new FakeLane2Runtime();
    } },
  );
  expect(missingEnvironment.classification === "BLOCKED", "Missing environment was not blocked.");
  expect(factoryCalls === 0, "Runtime factory was called before environment validation.");

  const malformedDatabaseUrl = await runLane2Acceptance(
    ["--lane2", "--confirm-live-acceptance"],
    { ...validEnvironment(), PHASE3E2_DATABASE_URL: "postgresql://" },
    { createRuntime: () => {
      factoryCalls += 1;
      return new FakeLane2Runtime();
    } },
  );
  expect(malformedDatabaseUrl.classification === "BLOCKED", "Malformed database URL was accepted.");
  expect(factoryCalls === 0, "Runtime factory was called for malformed database URL.");

  const malformedRun = await runLane2Acceptance(
    ["--lane2", "--confirm-live-acceptance"],
    validEnvironment(),
    { runIdFactory: () => "bad" },
  );
  expect(malformedRun.classification === "BLOCKED", "Malformed run configuration was accepted.");

  const importProbe = spawnSync(
    process.execPath,
    [resolve("node_modules/tsx/dist/cli.mjs"), "-e", "import('./scripts/phase3e2-harness/live-acceptance.ts')"],
    { cwd: process.cwd(), env: { ...process.env, ...validEnvironment() }, encoding: "utf8" },
  );
  expect(importProbe.status === 0, "Import-time side-effect probe failed.");
  expect(importProbe.stdout === "" && importProbe.stderr === "", "Import produced output or side effects.");

  const successfulRuntime = new FakeLane2Runtime();
  const successful = await runLane2Acceptance(
    ["--lane2", "--confirm-live-acceptance"],
    validEnvironment(),
    {
      runIdFactory: () => "TASK31SUCCESS",
      createRuntime: () => successfulRuntime,
    },
  );
  expect(successful.classification === "PASS", "Mocked Lane 2 flow did not pass.");
  const committedRuntime = new FakeLane2Runtime({ committedF: true });
  const committed = await runLane2Acceptance(
    ["--lane2", "--confirm-live-acceptance"],
    validEnvironment(),
    {
      runIdFactory: () => "TASK45R1NORMAL",
      createRuntime: () => committedRuntime,
    },
  );
  expect(committed.classification === "PASS", `Normal Lane 2 flow did not aggregate committed-F: ${committed.message}`);
  expect(committed.scenarioCounts.scheduled === REQUIRED_LANE2_SCENARIO_IDS.length + 12,
    "Normal Lane 2 flow did not schedule all committed-F scenarios.");
  const failedCommittedRuntime = new FakeLane2Runtime({ committedF: true });
  const validCommittedExecution = failedCommittedRuntime.executeCommittedF as NonNullable<typeof failedCommittedRuntime.executeCommittedF>;
  failedCommittedRuntime.executeCommittedF = async (context: LiveRunContext) => {
    const value = await validCommittedExecution(context);
    return {
      ...value,
      scenarioReconciliations: value.scenarioReconciliations.map((item, index) =>
        index === 0 ? { ...item, passed: false } : item,
      ),
    };
  };
  const failedCommitted = await runLane2Acceptance(
    ["--lane2", "--confirm-live-acceptance"], validEnvironment(),
    { runIdFactory: () => "TASK45R1FAILREC", createRuntime: () => failedCommittedRuntime },
  );
  expect(failedCommitted.classification === "FAIL", "Failed committed-F reconciliation reached Lane 2 PASS.");
  const failedF7Runtime = new FakeLane2Runtime({ committedF: true });
  const validF7Execution = failedF7Runtime.executeCommittedF as NonNullable<typeof failedF7Runtime.executeCommittedF>;
  failedF7Runtime.executeCommittedF = async (context: LiveRunContext) => {
    const value = await validF7Execution(context);
    return { ...value, f7Subchecks: value.f7Subchecks.map((item, index) =>
      index === 0 ? { ...item, passed: false } : item,
    ) };
  };
  const failedF7 = await runLane2Acceptance(
    ["--lane2", "--confirm-live-acceptance"], validEnvironment(),
    { runIdFactory: () => "TASK45R1FAILF7", createRuntime: () => failedF7Runtime },
  );
  expect(failedF7.classification === "FAIL", "Failed F7 subcheck reached Lane 2 PASS.");
  expect(successful.scenarioCounts.passed === REQUIRED_LANE2_SCENARIO_IDS.length + 12, "Not all scenarios passed.");
  const missingCommittedRuntime = new FakeLane2Runtime({ committedF: false });
  const missingCommitted = await runLane2Acceptance(
    ["--lane2", "--confirm-live-acceptance"], validEnvironment(),
    { runIdFactory: () => "TASK45R1NOF", createRuntime: () => missingCommittedRuntime },
  );
  expect(
    missingCommitted.classification === "BLOCKED"
      && missingCommitted.message.includes("Committed-F runtime bundle is not registered"),
    "Lane 2 accepted a runtime that omitted committed-F execution.",
  );
  expect(successful.cleanupStatus === "cleaned", "Successful flow did not reconcile cleanup.");
  expect(successful.immutableEvidenceReconciled, "Successful flow did not reconcile immutable evidence.");
  expect(successfulRuntime.cleanupPlans.length === 1, "Cleanup was not invoked exactly once.");
  expect(successfulRuntime.cleanupPlans[0].every((operation) =>
    operation.target.fixtureId.length > 0 && operation.target.runMarker.startsWith("PHASE3E2_TEST_")),
  "Cleanup contained an unscoped target.");
  expect(successfulRuntime.createdUserIds.size === 8, "Expected eight synthetic Auth users were not provisioned.");
  expect(successfulRuntime.deletedUserIds.size === 8, "Owned synthetic Auth users were not cleaned.");

  const failedRuntime = new FakeLane2Runtime({ failScenario: REQUIRED_LANE2_SCENARIO_IDS[1] });
  const failed = await runLane2Acceptance(
    ["--lane2", "--confirm-live-acceptance"],
    validEnvironment(),
    { runIdFactory: () => "TASK31FAILURE", createRuntime: () => failedRuntime },
  );
  expect(failed.classification === "FAIL", "Scenario failure did not return FAIL.");
  expect(failedRuntime.scheduled.length === 2, "Later scenarios were scheduled after hard failure.");
  expect(failedRuntime.cleanupPlans.length === 1, "Owned cleanup was not attempted after failure.");

  const cleanupFailed = await runLane2Acceptance(
    ["--lane2", "--confirm-live-acceptance"],
    validEnvironment(),
    {
      runIdFactory: () => "TASK31CLEANUP",
      createRuntime: () => new FakeLane2Runtime({ cleanupFails: true }),
    },
  );
  expect(cleanupFailed.classification === "CLEANUP_INCOMPLETE", "Cleanup failure returned PASS or FAIL.");
  expect(exitCodeFor(cleanupFailed) === 3, "Cleanup failure did not return exit code 3.");

  const partialProvisionRuntime = new FakeLane2Runtime({ provisionFails: true });
  const partialProvision = await runLane2Acceptance(
    ["--lane2", "--confirm-live-acceptance"],
    validEnvironment(),
    { runIdFactory: () => "TASK31PARTIAL", createRuntime: () => partialProvisionRuntime },
  );
  expect(partialProvision.classification === "CLEANUP_INCOMPLETE", "Partial provisioning did not fail closed.");
  expect(partialProvisionRuntime.cleanupPlans.length === 1, "Partial provisioning did not attempt exact cleanup.");

  // Task #80: an mfa-enroll failure is compensated internally by
  // `runMfaLifecycle` itself (the exact created user is deleted before the
  // `LifecycleError` is thrown), so once the outer flow trusts that reported
  // compensation outcome instead of a crude session/adapter map-size
  // heuristic, this is a reconciled failure — classification FAIL with a
  // reconciled cleanup, never CLEANUP_INCOMPLETE. See Task #80 Section 15
  // ("Failure propagation": compensation success must not conceal the
  // original failure, but must also not be misreported as unreconciled).
  const failedAuthRuntime = new FakeLane2Runtime({ failAuthPersona: "viewer" });
  const failedAuthLifecycle = await runLane2Acceptance(
    ["--lane2", "--confirm-live-acceptance"],
    validEnvironment(),
    {
      runIdFactory: () => "TASK31AUTHFAIL",
      createRuntime: () => failedAuthRuntime,
    },
  );
  expect(
    failedAuthLifecycle.classification === "FAIL",
    "A compensated Auth lifecycle failure was not reported as a reconciled FAIL.",
  );
  expect(
    failedAuthLifecycle.cleanupStatus === "cleaned",
    "A compensated Auth lifecycle failure did not report a reconciled cleanup.",
  );
  expect(
    failedAuthRuntime.createdUserIds.size === 4,
    "Expected exactly the four personas reached before the mfa-enroll failure to create a synthetic user.",
  );
  expect(
    failedAuthRuntime.deletedUserIds.size === 4
      && [...failedAuthRuntime.createdUserIds].every((id) => failedAuthRuntime.deletedUserIds.has(id)),
    "Every created synthetic Auth user (three successful personas plus the compensated viewer) was not deleted.",
  );

  const reconciliationFailed = await runLane2Acceptance(
    ["--lane2", "--confirm-live-acceptance"],
    validEnvironment(),
    {
      runIdFactory: () => "TASK31FINALSTATE",
      createRuntime: () => new FakeLane2Runtime({ finalStateFails: true }),
    },
  );
  expect(reconciliationFailed.classification === "FAIL", "Final reconciliation failure returned PASS.");
  expect(!reconciliationFailed.immutableEvidenceReconciled, "Failed reconciliation was marked as reconciled.");

  const serialized = serializeRunnerResult({
    ...successful,
    message: "safe result",
  });
  expect(!serialized.includes("synthetic-service-role-key"), "Runner serialization exposed a secret.");

  console.log(`Phase 3E-2 runner local tests: ${checks} / ${checks} PASS`);
  console.log("Live connectivity: not attempted");
}

run().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});