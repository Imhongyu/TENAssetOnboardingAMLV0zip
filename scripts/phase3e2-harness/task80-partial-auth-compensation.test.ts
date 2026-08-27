/**
 * Task #80 — partial Auth bootstrap compensation + thrown-exception
 * safe-closure repair.
 *
 * Reproduces the exact live Task #57 failure shape at the real high-level
 * composition (`runLane2Acceptance` -> `executeAcceptanceFlow` -> the real,
 * untouched `runMfaLifecycle`), with only the LOW-LEVEL `AuthLifecycleAdapters`
 * transport faked to literally THROW at a chosen point -- never a fake that
 * returns a structured `{ outcome: "error" }` object. See Task #80 Section 14
 * ("Real high-level composition") and Section 9 ("Auth admin error shapes").
 *
 * All I/O in this file is an in-memory fake; nothing here performs network or
 * database access, and PHASE3E2_HARNESS_LIVE_AUTHORIZATION is a synthetic
 * value only ever compared against other synthetic values in-process.
 */
import {
  LIVE_EXECUTION_ENABLEMENT,
  REQUIRED_LANE2_SCENARIO_IDS,
  REQUIRED_LIVE_PERSONAS,
  runLane2Acceptance,
  type CleanupResult,
  type LiveAcceptanceRuntime,
  type LivePreflightResult,
  type LiveRunContext,
  type ScenarioObservation,
} from "./live-acceptance";
import type {
  AuthLifecycleAdapters,
  EphemeralSession,
  SyntheticPersonaBinding,
} from "./provisioning-design";
import type { BoundedCommittedConcurrencyPlan, Lane2FinalState } from "./stages";
import {
  COMMITTED_F_PERSONAS,
  bindCommittedFAuthUser,
  createCommittedFManifest,
  createCommittedFPlanFromManifest,
  type CommittedFPlan,
} from "./committed-f-contract";
import { createLocalLane2RuntimeBundle } from "./lane2-local-runtime-bundle";
import { runLocalLane2Bridge } from "./lane2-runtime-bridge";
import { deterministicUuid, MIGRATION_023_SHA256, type PersonaKey } from "./types";
import type { ParameterizedCleanupOperation } from "./safety";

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

/**
 * Every point a real Supabase Auth Admin/GoTrue call can occur inside
 * `runMfaLifecycle`. Each injected failure THROWS a plain `Error` from the
 * low-level adapter method, exactly like a real Auth SDK rejection -- never a
 * returned error-shaped object (Task #80 Section 9).
 */
type FailPoint = "createUser" | "signIn" | "mfaEnroll" | "mfaChallenge" | "mfaVerify" | "currentAal";

interface PersonaFailure {
  readonly persona: PersonaKey;
  readonly point: FailPoint;
}

class Task80Runtime implements LiveAcceptanceRuntime {
  readonly supportedScenarioIds = new Set<string>(REQUIRED_LANE2_SCENARIO_IDS);
  readonly createdUserIds = new Set<string>();
  readonly deletedUserIds = new Set<string>();
  readonly signedInPersonas = new Set<PersonaKey>();
  readonly cleanupPlans: ParameterizedCleanupOperation[][] = [];
  readonly executeCommittedF: (context: LiveRunContext) => Promise<Awaited<ReturnType<typeof runLocalLane2Bridge>>["committedF"]>;

  private readonly failures: readonly PersonaFailure[];

  constructor(failures: readonly PersonaFailure[] = []) {
    this.failures = failures;
    this.executeCommittedF = async (context) => {
      const plan = this.createCommittedFPlan(context);
      return (await runLocalLane2Bridge(createLocalLane2RuntimeBundle(plan), plan)).committedF;
    };
  }

  private failureFor(persona: PersonaKey, point: FailPoint): boolean {
    return this.failures.some((failure) => failure.persona === persona && failure.point === point);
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
        manifest, persona, deterministicUuid(context.manifest.runId, `task80-local:${persona}`),
      );
    }
    return createCommittedFPlanFromManifest(manifest);
  }

  createAuthAdapters(persona: PersonaKey, context: LiveRunContext): AuthLifecycleAdapters {
    const userId = context.manifest.users[persona];
    const marker = context.manifest.marker;
    const runtime = this;
    let enrolledFactorId: string | undefined;
    const adapters: AuthLifecycleAdapters = {
      kind: "local-mock",
      assertMutationAuthorized() {},
      async createUser(request) {
        if (runtime.failureFor(persona, "createUser")) {
          throw new Error(`synthetic Auth admin createUser failure for ${persona}`);
        }
        runtime.createdUserIds.add(request.id);
        // Task #80 Section 2: ownership (Auth user ID/persona/marker) must be
        // capturable the instant this call resolves -- exercised end-to-end
        // by every scenario below, since every later throw must still result
        // in this exact ID being deleted.
        return { userId: request.id };
      },
      async deleteUser(id) {
        runtime.deletedUserIds.add(id);
      },
      async fetchUserBinding(id): Promise<SyntheticPersonaBinding> {
        return { userId: id, persona, marker };
      },
      async signIn() {
        if (runtime.failureFor(persona, "signIn")) {
          throw new Error(`synthetic Auth admin sign-in failure for ${persona}`);
        }
        runtime.signedInPersonas.add(persona);
      },
      async currentSessionIdentity(): Promise<SyntheticPersonaBinding> {
        return { userId, persona, marker };
      },
      async mfaEnroll() {
        if (runtime.failureFor(persona, "mfaEnroll")) {
          throw new Error(`synthetic Auth admin mfa-enroll failure for ${persona}`);
        }
        enrolledFactorId = "TASK80_FAKE_FACTOR_SENTINEL";
        return { factorId: enrolledFactorId, totpSecret: "JBSWY3DPEHPK3PXP" };
      },
      async mfaChallenge(factorId) {
        if (runtime.failureFor(persona, "mfaChallenge")) {
          throw new Error(`synthetic Auth admin mfa-challenge failure for ${persona}`);
        }
        return { challengeId: `TASK80_FAKE_CHALLENGE_${factorId}` };
      },
      async mfaVerify() {
        if (runtime.failureFor(persona, "mfaVerify")) {
          throw new Error(`synthetic Auth admin mfa-verify failure for ${persona}`);
        }
      },
      async currentAal() {
        if (runtime.failureFor(persona, "currentAal")) {
          throw new Error(`synthetic Auth admin AAL-read failure for ${persona}`);
        }
        return "aal2";
      },
      async signOut() {},
    };
    return adapters;
  }

  async provisionFixtures(): Promise<void> {}

  async runScenario(
    scenarioId: string,
    _context: LiveRunContext,
    _sessions: ReadonlyMap<PersonaKey, EphemeralSession>,
  ): Promise<ScenarioObservation> {
    return { passed: true };
  }

  async cleanupFixtures(plan: readonly ParameterizedCleanupOperation[]): Promise<CleanupResult> {
    this.cleanupPlans.push([...plan]);
    return { status: "cleaned", affectedOperationCount: plan.length };
  }

  async readLane2FinalState(
    _context: LiveRunContext,
    plan: BoundedCommittedConcurrencyPlan,
  ): Promise<Lane2FinalState> {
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

async function runOne(
  runId: string,
  failures: readonly PersonaFailure[],
): Promise<{ readonly runtime: Task80Runtime; readonly outcome: Awaited<ReturnType<typeof runLane2Acceptance>> }> {
  const runtime = new Task80Runtime(failures);
  const outcome = await runLane2Acceptance(
    ["--lane2", "--confirm-live-acceptance"],
    validEnvironment(),
    { runIdFactory: () => runId, createRuntime: () => runtime },
  );
  return { runtime, outcome };
}

async function run(): Promise<void> {
  const admin: PersonaKey = REQUIRED_LIVE_PERSONAS[0];
  const complianceOfficer: PersonaKey = REQUIRED_LIVE_PERSONAS[1];
  const relationshipManager: PersonaKey = REQUIRED_LIVE_PERSONAS[2];
  const viewer: PersonaKey = REQUIRED_LIVE_PERSONAS[3];
  expect(admin === "admin", "Persona ordering assumption drifted from REQUIRED_LIVE_PERSONAS.");

  // --- Section 10: user created, ownership captured, THEN sign-in throws ---
  {
    const { runtime, outcome } = await runOne("TASK80SIGNINTHROW", [{ persona: admin, point: "signIn" }]);
    expect(runtime.createdUserIds.size === 1, "Exactly one persona's Auth user should have been created before the throw.");
    const [createdId] = [...runtime.createdUserIds];
    expect(runtime.deletedUserIds.has(createdId),
      "The exact created Auth user was not deleted after a thrown sign-in failure.");
    expect(!runtime.signedInPersonas.has(admin), "No session should be assumed after sign-in throws.");
    expect(outcome.classification === "FAIL",
      `Original acceptance result must be FAIL, not ${outcome.classification} (Task #80 Section 10/15).`);
    expect(outcome.cleanupStatus !== "failed",
      "Unapproved Auth residue must be zero: cleanup must not report failed for a compensated sign-in throw.");
  }

  // --- Section 11: user + session established, THEN MFA enrollment throws -
  {
    const { runtime, outcome } = await runOne("TASK80MFATHROW", [{ persona: admin, point: "mfaEnroll" }]);
    expect(runtime.signedInPersonas.has(admin), "Sign-in must have succeeded before MFA enrollment threw.");
    expect(runtime.createdUserIds.size === 1, "Exactly one persona's Auth user should have been created.");
    const [createdId] = [...runtime.createdUserIds];
    expect(runtime.deletedUserIds.has(createdId),
      "The owned Auth user was not deleted after a thrown post-session MFA failure.");
    expect(outcome.classification === "FAIL", "A compensated session+MFA failure must still report FAIL.");
    expect(outcome.cleanupStatus !== "failed", "A compensated session+MFA failure left unapproved residue.");
  }

  // --- Section 12: MFA factor exists, THEN a later MFA operation throws ----
  {
    const { runtime, outcome } = await runOne("TASK80FACTORTHROW", [{ persona: admin, point: "mfaVerify" }]);
    expect(runtime.signedInPersonas.has(admin), "Sign-in must have succeeded before the factor-stage failure.");
    expect(runtime.createdUserIds.size === 1, "Exactly one persona's Auth user should have been created.");
    const [createdId] = [...runtime.createdUserIds];
    expect(runtime.deletedUserIds.has(createdId),
      "The owned Auth user was not deleted after an MFA-verify throw with an existing factor.");
    expect(outcome.classification === "FAIL", "A compensated post-factor failure must still report FAIL.");
    expect(outcome.cleanupStatus !== "failed", "A compensated post-factor failure left unapproved residue.");
  }

  // --- Section 13: multi-persona -- A fully created, B partially created ---
  //     then throws. No created user may disappear from cleanup tracking. --
  {
    const { runtime, outcome } = await runOne("TASK80MULTIPERSONA", [{ persona: viewer, point: "mfaChallenge" }]);
    // admin, complianceOfficer, relationshipManager precede viewer in
    // REQUIRED_LIVE_PERSONAS and must have fully bootstrapped before the
    // viewer's mfa-challenge throws and aborts the loop.
    expect(runtime.signedInPersonas.has(admin) && runtime.signedInPersonas.has(complianceOfficer)
      && runtime.signedInPersonas.has(relationshipManager) && runtime.signedInPersonas.has(viewer),
      "All four reached personas should have completed sign-in.");
    expect(runtime.createdUserIds.size === 4, "Exactly the four reached personas should have created a synthetic user.");
    expect(
      [...runtime.createdUserIds].every((id) => runtime.deletedUserIds.has(id)),
      "Every created persona (fully bootstrapped or partially created) must be reconciled -- none may disappear from cleanup tracking.",
    );
    expect(outcome.classification === "FAIL", "Multi-persona partial failure must still report FAIL.");
    expect(outcome.cleanupStatus !== "failed", "Multi-persona partial failure left unapproved residue.");
  }

  // --- Section 9/14 sanity: a pre-creation throw needs no compensation and
  //     deletes nothing, proving cleanup does not over-report residue either.
  {
    const { runtime, outcome } = await runOne("TASK80PRECREATE", [{ persona: admin, point: "createUser" }]);
    expect(runtime.createdUserIds.size === 0, "No synthetic user should exist when creation itself throws.");
    expect(runtime.deletedUserIds.size === 0, "A pre-creation failure must not attempt any deletion.");
    expect(outcome.classification === "FAIL", "A pre-creation failure must still report FAIL.");
    expect(outcome.cleanupStatus !== "failed", "A pre-creation failure incorrectly reported unreconciled residue.");
  }

  console.log(`\nTask #80 partial-auth-compensation local check complete: ${checks} checks passed.\n`);
}

run().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
