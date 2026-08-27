import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import {
  endOfRunPersonaCleanup,
  runMfaLifecycle,
  LifecycleError,
  type AuthLifecycleAdapters,
  type EphemeralSession,
} from "./provisioning-design";
import {
  CONCURRENCY_PLAN,
  assertTransactionallyPossibleTimeline,
} from "./concurrency-design";
import {
  assertBoundedCommittedConcurrencyPlan,
  assertLaneFinalState,
  gateLiveMutation,
  type BoundedCommittedConcurrencyPlan,
  type Lane2FinalState,
} from "./stages";
import {
  buildTypedCleanupPlan,
  verifyLaneFinalState,
} from "./cleanup-design";
import { ACCEPTANCE_PLAN } from "./acceptance-design";
import {
  assertManifestIsTestScoped,
  redact,
  type ParameterizedCleanupOperation,
} from "./safety";
import type { FixtureManifest } from "./types";
import {
  assertRunId,
  createFixtureManifest,
  MIGRATION_023_SHA256,
  type PersonaKey,
} from "./types";
import {
  createCommittedFPlanFromManifest,
  type CommittedFPlan,
  type CommittedFResult,
} from "./committed-f-contract";
import { assertCommittedFPlan, assertCommittedFResult } from "./committed-f-validator";
import {
  executeCommittedFPlan,
  type CommittedFExecutionAdapter,
} from "./committed-f-executor";
import {
  Task57LifecycleFailure,
  type Task57LifecycleFailureDetail,
  type Task57LifecycleResult,
} from "./task67-lifecycle-orchestrator";

export const LIVE_EXECUTION_ENABLEMENT = "AUTHORIZED_LIVE_ONLY";
export const LIVE_LANE = "bounded-committed-concurrency" as const;
export const LIVE_APPROVAL_FLAG = "--confirm-live-acceptance";
export const LIVE_LANE_FLAG = "--lane2";
export const REVIEWED_RUNTIME_FLAG = "--reviewed-lane2-runtime";
/**
 * Task #71 — explicit, additive CLI selector for the real R2 Task #57
 * production composition (r2-live-task57-entrypoint.ts). It has no effect on
 * its own: `resolveCliRuntimeOptions` only inspects it once
 * `REVIEWED_RUNTIME_FLAG` is also present, and every existing invocation
 * that omits it keeps today's exact `createExplicitlySelectedReviewedRuntimeFactory`
 * (always-throwing) behavior unchanged.
 */
export const R2_LIVE_TASK57_FLAG = "--r2-live-task57";

export const REQUIRED_LIVE_ENVIRONMENT = [
  "PHASE3E2_HARNESS_EXECUTE",
  "PHASE3E2_HARNESS_LIVE_AUTHORIZATION",
  "SUPABASE_URL",
  "SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "PHASE3E2_DATABASE_URL",
] as const;

export const OPTIONAL_LIVE_ENVIRONMENT = [] as const;

export const REQUIRED_LIVE_PERSONAS: readonly PersonaKey[] = [
  "admin",
  "complianceOfficer",
  "relationshipManager",
  "viewer",
  "effectiveRole",
  "secondFirm",
  "concurrencyA",
  "concurrencyB",
];

/**
 * Lane 1 is intentionally absent. The accepted catalog and authenticated
 * scenario definitions remain the source of truth. F3–F12 use the separate
 * committed-F executor and must never be routed through G2's runScenario API.
 */
export const REQUIRED_LANE2_SCENARIO_IDS = Object.freeze([
  ...ACCEPTANCE_PLAN
    .filter((scenario) => scenario.lane !== "bounded-committed-f")
    .map((scenario) => scenario.id),
  "G2",
] as const);

export type LiveScenarioId = (typeof REQUIRED_LANE2_SCENARIO_IDS)[number];

export type RunnerClassification =
  | "PASS"
  | "FAIL"
  | "BLOCKED"
  | "CLEANUP_INCOMPLETE";

export type CleanupStatus =
  | "not-started"
  | "not-required"
  | "cleaned"
  | "failed"
  /**
   * Task #87 — reserved for exactly one case: `executeTask57Lifecycle`
   * failed opaquely (Task #86's proven blind spot) and this layer cannot
   * prove whether owned live resources remain. Never a fallback for
   * ordinary missing bookkeeping -- see `cleanupOwnedResources` below.
   */
  | "unknown";

export interface RunnerScenarioCounts {
  readonly scheduled: number;
  readonly passed: number;
  readonly failed: number;
  readonly unsupported: number;
}

export interface RunnerResult {
  readonly classification: RunnerClassification;
  readonly lane: typeof LIVE_LANE;
  readonly runId?: string;
  readonly marker?: string;
  readonly scenarioCounts: RunnerScenarioCounts;
  readonly cleanupStatus: CleanupStatus;
  readonly immutableEvidenceReconciled: boolean;
  readonly message: string;
  /**
   * Task #87 — present only when `runtime.executeTask57Lifecycle` threw a
   * `Task57LifecycleFailure`. Carries the independent, already-redacted
   * stage/operation/persona/returned-vs-thrown/safe-closure/residue
   * breakdown, so a caller never has to re-derive it from `message` or from
   * unrelated bookkeeping.
   */
  readonly task57FailureDetail?: Task57LifecycleFailureDetail;
}

export interface LiveInvocation {
  readonly lane: typeof LIVE_LANE;
  readonly confirmed: true;
  readonly runtimeSelection: "external" | "reviewed-cli";
}

export interface ValidatedLiveEnvironment {
  readonly PHASE3E2_HARNESS_EXECUTE: string;
  readonly PHASE3E2_HARNESS_LIVE_AUTHORIZATION: string;
  readonly SUPABASE_URL: string;
  readonly SUPABASE_ANON_KEY: string;
  readonly SUPABASE_SERVICE_ROLE_KEY: string;
  readonly PHASE3E2_DATABASE_URL: string;
}

export interface FrozenFixturePlan {
  readonly manifest: FixtureManifest;
  readonly lane: typeof LIVE_LANE;
  readonly marker: string;
  readonly fixtureKeys: readonly string[];
}

export interface LiveRunContext {
  readonly invocation: LiveInvocation;
  readonly environment: ValidatedLiveEnvironment;
  readonly manifest: FixtureManifest;
  readonly fixturePlan: FrozenFixturePlan;
  readonly approval: string;
  readonly redact: (value: unknown) => string;
}

export interface LivePreflightResult {
  readonly migrationSha256: string;
  readonly migration023Applied: true;
  readonly migration024Absent: true;
  readonly fixtureIdsAbsent: true;
  readonly lane2Ready: true;
}

export interface ScenarioObservation {
  readonly passed: boolean;
  readonly failureClass?: string;
}

export interface CleanupResult {
  readonly status: "cleaned";
  readonly affectedOperationCount: number;
}

export interface LiveAcceptanceRuntime {
  /**
   * This capability check is evaluated before fixture/Auth provisioning. A
   * runtime must return false rather than fake support for an unimplemented
   * scenario, especially for rollback-isolated F cases in a Lane 2 run.
   */
  supportsScenario(scenarioId: LiveScenarioId): boolean;
  /**
   * Dedicated committed-F contract. It is deliberately separate from G2's
   * BoundedCommittedConcurrencyPlan and is construction-only in this task.
   */
  createCommittedFPlan?(context: LiveRunContext): CommittedFPlan;
  executeCommittedF?(context: LiveRunContext): Promise<CommittedFResult>;
  /**
   * Task #69 — the corrected Task #57 lifecycle (F -> G1/G2 -> Class-A
   * cleanup -> retained-evidence reconciliation -> Auth/MFA closure ->
   * residue check), reported by `runtime-factory.ts`'s `ReviewedLane2Runtime`
   * only when its `task57LifecycleWiring` dependency is supplied. When
   * present, `executeAcceptanceFlow` uses this instead of `executeCommittedF`
   * for the committed-F stage, and reuses its already-captured G2 outcome
   * for the "G2" entry in `REQUIRED_LANE2_SCENARIO_IDS` rather than
   * dispatching G2 a second time.
   */
  executeTask57Lifecycle?(context: LiveRunContext): Promise<Task57LifecycleResult>;
  preflight(context: LiveRunContext): Promise<LivePreflightResult>;
  createLane2Plan(context: LiveRunContext): BoundedCommittedConcurrencyPlan;
  createAuthAdapters(
    persona: PersonaKey,
    context: LiveRunContext,
  ): AuthLifecycleAdapters;
  provisionFixtures(
    context: LiveRunContext,
    sessions: ReadonlyMap<PersonaKey, EphemeralSession>,
  ): Promise<void>;
  runScenario(
    scenarioId: LiveScenarioId,
    context: LiveRunContext,
    sessions: ReadonlyMap<PersonaKey, EphemeralSession>,
  ): Promise<ScenarioObservation>;
  cleanupFixtures(
    plan: readonly ParameterizedCleanupOperation[],
    context: LiveRunContext,
  ): Promise<CleanupResult>;
  readLane2FinalState(
    context: LiveRunContext,
    plan: BoundedCommittedConcurrencyPlan,
  ): Promise<Lane2FinalState>;
}

export type LiveRuntimeFactory = (
  context: LiveRunContext,
) => LiveAcceptanceRuntime | Promise<LiveAcceptanceRuntime>;

/**
 * Local-only dry validation of the frozen committed-F contract. It neither
 * reads environment values nor creates network/Auth/database clients.
 */
export function validateCommittedFLocalDryPlan(plan: CommittedFPlan): void {
  assertCommittedFPlan(plan, { requireBoundAuth: false });
}

/**
 * Explicit local/mock committed-F execution path. It deliberately accepts an
 * injected in-memory adapter and never reads process environment or creates a
 * live transport. A future live binding must be independently reviewed before
 * it invokes the same executor with a production adapter bundle.
 */
export function runCommittedFLocalMock(
  plan: CommittedFPlan,
  adapter: CommittedFExecutionAdapter,
) {
  return executeCommittedFPlan(plan, adapter);
}

export interface RunLane2Options {
  readonly createRuntime?: LiveRuntimeFactory;
  readonly runIdFactory?: () => string;
}

class BlockedInputError extends Error {
  constructor(readonly reason: string) {
    super(reason);
    this.name = "BlockedInputError";
  }
}

type MutableRunnerScenarioCounts = {
  -readonly [Key in keyof RunnerScenarioCounts]: RunnerScenarioCounts[Key];
};

function emptyCounts(): MutableRunnerScenarioCounts {
  return { scheduled: 0, passed: 0, failed: 0, unsupported: 0 };
}

type RunnerResultFields = Partial<Pick<
  RunnerResult,
  "runId" | "marker" | "scenarioCounts" | "cleanupStatus" | "immutableEvidenceReconciled" | "task57FailureDetail"
>>;

function result(
  classification: RunnerClassification,
  message: string,
  fields: RunnerResultFields = {},
): RunnerResult {
  return {
    classification,
    lane: LIVE_LANE,
    scenarioCounts: fields.scenarioCounts ?? emptyCounts(),
    cleanupStatus: fields.cleanupStatus ?? "not-started",
    immutableEvidenceReconciled: fields.immutableEvidenceReconciled ?? false,
    message,
    ...(fields.runId ? { runId: fields.runId } : {}),
    ...(fields.marker ? { marker: fields.marker } : {}),
    ...(fields.task57FailureDetail ? { task57FailureDetail: fields.task57FailureDetail } : {}),
  };
}

function blocked(
  message: string,
  fields: RunnerResultFields = {},
): RunnerResult {
  return result("BLOCKED", message, fields);
}

export function parseLiveInvocation(argv: readonly string[]): LiveInvocation {
  if (argv.length === 0) {
    throw new BlockedInputError(
      "Explicit Lane 2 and live-confirmation flags are required; default invocation is blocked.",
    );
  }

  const seen = new Set<string>();
  for (const argument of argv) {
    if (
      argument !== LIVE_LANE_FLAG
      && argument !== LIVE_APPROVAL_FLAG
      && argument !== REVIEWED_RUNTIME_FLAG
      && argument !== R2_LIVE_TASK57_FLAG
    ) {
      if (argument === "--lane1") {
        throw new BlockedInputError("Lane 1 live execution is unsupported.");
      }
      throw new BlockedInputError("Unsupported or malformed argument was supplied.");
    }
    if (seen.has(argument)) {
      throw new BlockedInputError("Duplicate or conflicting arguments were supplied.");
    }
    seen.add(argument);
  }

  if (!seen.has(LIVE_LANE_FLAG)) {
    throw new BlockedInputError("Explicit --lane2 is required.");
  }
  if (!seen.has(LIVE_APPROVAL_FLAG)) {
    throw new BlockedInputError("Explicit --confirm-live-acceptance is required.");
  }

  return Object.freeze({
    lane: LIVE_LANE,
    confirmed: true,
    runtimeSelection: seen.has(REVIEWED_RUNTIME_FLAG) ? "reviewed-cli" : "external",
  });
}

function requiredNonEmpty(
  environment: NodeJS.ProcessEnv,
  key: (typeof REQUIRED_LIVE_ENVIRONMENT)[number],
): string {
  const value = environment[key];
  if (!value || value.trim().length === 0) {
    throw new BlockedInputError(`Required live environment input is missing: ${key}`);
  }
  return value;
}

function validateHttpsUrl(value: string, key: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new BlockedInputError(`Required live environment input is malformed: ${key}`);
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    throw new BlockedInputError(`Required live environment input is malformed: ${key}`);
  }
  return value;
}

function validateDatabaseUrl(value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new BlockedInputError("Required live environment input is malformed: PHASE3E2_DATABASE_URL");
  }
  if (
    (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:")
    || !parsed.hostname
  ) {
    throw new BlockedInputError("Required live environment input is malformed: PHASE3E2_DATABASE_URL");
  }
  return value;
}

export function validateLiveEnvironment(
  environment: NodeJS.ProcessEnv,
): ValidatedLiveEnvironment {
  const execution = requiredNonEmpty(environment, "PHASE3E2_HARNESS_EXECUTE");
  if (execution !== LIVE_EXECUTION_ENABLEMENT) {
    throw new BlockedInputError(
      "PHASE3E2_HARNESS_EXECUTE must equal the explicit live enablement value.",
    );
  }

  return Object.freeze({
    PHASE3E2_HARNESS_EXECUTE: execution,
    PHASE3E2_HARNESS_LIVE_AUTHORIZATION: requiredNonEmpty(
      environment,
      "PHASE3E2_HARNESS_LIVE_AUTHORIZATION",
    ),
    SUPABASE_URL: validateHttpsUrl(requiredNonEmpty(environment, "SUPABASE_URL"), "SUPABASE_URL"),
    SUPABASE_ANON_KEY: requiredNonEmpty(environment, "SUPABASE_ANON_KEY"),
    SUPABASE_SERVICE_ROLE_KEY: requiredNonEmpty(environment, "SUPABASE_SERVICE_ROLE_KEY"),
    PHASE3E2_DATABASE_URL: validateDatabaseUrl(
      requiredNonEmpty(environment, "PHASE3E2_DATABASE_URL"),
    ),
  });
}

export function generateRunId(
  now: Date = new Date(),
  randomSuffix = randomBytes(6).toString("hex").toUpperCase(),
): string {
  const timestamp = now.toISOString().replace(/[^0-9TZ]/g, "");
  const runId = `T31_${timestamp}_${randomSuffix}`;
  assertRunId(runId);
  return runId;
}

function freezeFixturePlan(manifest: FixtureManifest): FrozenFixturePlan {
  assertManifestIsTestScoped(manifest);
  return Object.freeze({
    manifest,
    lane: LIVE_LANE,
    marker: manifest.marker,
    fixtureKeys: Object.freeze(Object.keys(manifest.fixtures)),
  });
}

function validatePreflight(preflight: LivePreflightResult): void {
  if (
    preflight.migrationSha256 !== MIGRATION_023_SHA256
    || preflight.migration023Applied !== true
    || preflight.migration024Absent !== true
    || preflight.fixtureIdsAbsent !== true
    || preflight.lane2Ready !== true
  ) {
    throw new BlockedInputError("Live preflight did not prove the accepted Lane 2 prerequisites.");
  }
}

function validateScenarioScope(runtime: LiveAcceptanceRuntime): readonly LiveScenarioId[] {
  return REQUIRED_LANE2_SCENARIO_IDS.filter((scenarioId) => !runtime.supportsScenario(scenarioId));
}

/**
 * Task #87 — folds `Task57LifecycleFailure.detail` (the F1-F12/G1/G2
 * committed-F persona set's own safe-closure/residue outcome) into the
 * overall reported `CleanupStatus`. This is a SEPARATE resource/persona set
 * from the `sessions`/`adapters` maps this function already reconciles
 * below (Lane 2's outer concurrencyA/concurrencyB personas) -- see Task #86
 * (memory `phase3e2-task86-safe-closure-blindspot`) for why the two must
 * never be conflated: this function's own `sessions.size > 0` check has zero
 * visibility into the Task 57 lifecycle path, and must never be trusted as
 * a stand-in "not-required" verdict for it.
 */
function foldTask57ClosureIntoCleanupStatus(
  base: CleanupStatus,
  task57FailureDetail: Task57LifecycleFailureDetail | undefined,
): CleanupStatus {
  if (!task57FailureDetail) return base;
  const { safeClosureStatus, residueReconciliationStatus } = task57FailureDetail;
  if (base === "failed" || safeClosureStatus === "failed" || residueReconciliationStatus === "failed") {
    return "failed";
  }
  if (safeClosureStatus === "unknown" || residueReconciliationStatus === "unknown") {
    return "unknown";
  }
  // Both are "not-required" or "success" here. If either genuinely
  // performed reconciliation work, the combined status must say so rather
  // than falling back to whatever the (unrelated) base status happened to
  // be computed from.
  if (safeClosureStatus === "success" || residueReconciliationStatus === "success") {
    return "cleaned";
  }
  return base;
}

async function cleanupOwnedResources(
  context: LiveRunContext,
  runtime: LiveAcceptanceRuntime,
  cleanupPlan: readonly ParameterizedCleanupOperation[],
  sessions: ReadonlyMap<PersonaKey, EphemeralSession>,
  adapters: ReadonlyMap<PersonaKey, AuthLifecycleAdapters>,
  fixtureCleanupRequired: boolean,
  fixtureProvisioningUnreconciled: boolean,
  authProvisioningUnreconciled: boolean,
  task57FailureDetail?: Task57LifecycleFailureDetail,
): Promise<{ readonly status: CleanupStatus; readonly reason?: string }> {
  let fixtureCleanupFailed = false;
  if (fixtureCleanupRequired) {
    try {
      const cleanup = await runtime.cleanupFixtures(cleanupPlan, context);
      if (cleanup.status !== "cleaned" || cleanup.affectedOperationCount !== cleanupPlan.length) {
        fixtureCleanupFailed = true;
      }
    } catch {
      fixtureCleanupFailed = true;
    }
  }

  let authCleanupFailed = false;
  for (const persona of REQUIRED_LIVE_PERSONAS) {
    const session = sessions.get(persona);
    const personaAdapters = adapters.get(persona);
    if (!session || !personaAdapters) continue;
    try {
      await endOfRunPersonaCleanup(session, context.manifest, personaAdapters);
    } catch {
      authCleanupFailed = true;
    }
  }

  if (
    fixtureCleanupFailed
    || authCleanupFailed
    || fixtureProvisioningUnreconciled
    || authProvisioningUnreconciled
  ) {
    return {
      status: foldTask57ClosureIntoCleanupStatus("failed", task57FailureDetail),
      reason: "Exact owned-fixture or synthetic-Auth cleanup did not reconcile.",
    };
  }
  const base: CleanupStatus = fixtureCleanupRequired || sessions.size > 0 ? "cleaned" : "not-required";
  const status = foldTask57ClosureIntoCleanupStatus(base, task57FailureDetail);
  return status === "failed"
    ? { status, reason: "Task 57 lifecycle safe-closure or residue reconciliation did not reconcile." }
    : status === "unknown"
      ? { status, reason: "Task 57 lifecycle failed before its own safe-closure/residue scope could be trusted; owned-resource state is unproven." }
      : { status };
}

/**
 * Task #69 — local, no-I/O acceptance check for `Task57LifecycleResult`.
 * Deliberately not `assertCommittedFResult`/`committed-f-validator.ts`: that
 * validator's `AuthClosureReceipt` shape is uniform hard-delete-only and is
 * structurally incompatible with Task #67's mixed
 * hard-delete/access-revoked-and-retained closure receipts.
 */
function assertTask57LifecycleResult(runId: string, resultValue: Task57LifecycleResult): void {
  if (resultValue.lane !== "task57-lifecycle" || resultValue.runId !== runId) {
    throw new Error("Task 57 lifecycle result is not bound to this run.");
  }
  if (resultValue.fOutcome !== "success" || resultValue.gOutcome !== "success") {
    throw new Error("Task 57 lifecycle did not report a successful F/G outcome.");
  }
  if (resultValue.unexpectedResidueCount !== 0) {
    throw new Error("Task 57 lifecycle reported unexpected residual rows.");
  }
}

async function executeAcceptanceFlow(
  context: LiveRunContext,
  runtime: LiveAcceptanceRuntime,
): Promise<RunnerResult> {
  const counts = emptyCounts();
  const sessions = new Map<PersonaKey, EphemeralSession>();
  const adapters = new Map<PersonaKey, AuthLifecycleAdapters>();
  // Task #80: per-persona Auth residue tracking, populated the instant an
  // adapter is created (see the persona-bootstrap loop below) rather than
  // inferred afterwards from `sessions`/`adapters` map sizes.
  const authResidueStatus = new Map<PersonaKey, "reconciled" | "unreconciled">();
  let fixturesProvisioned = false;
  let fixtureProvisioningStarted = false;
  let fixtureProvisioningUnreconciled = false;
  let authProvisioningUnreconciled = false;
  let cleanupPlan: readonly ParameterizedCleanupOperation[] = [];
  let lane2Plan: BoundedCommittedConcurrencyPlan | undefined;
  let stageFailure: RunnerResult | undefined;
  // Task #69: set only when `runtime.executeTask57Lifecycle` was used for the
  // committed-F stage. Its G1/G2 dispatch already ran once as part of that
  // single lifecycle call; the "G2" entry in REQUIRED_LANE2_SCENARIO_IDS
  // below must reuse this outcome rather than invoking runtime.runScenario
  // ("G2", ...) a second time against the same shared R2 G-dispatch slot.
  let task57GOutcome: "success" | undefined;
  // Task #87: captured independently of `stageFailure`'s generic message so
  // the real Task 57 lifecycle outcome (stage/operation/persona/returned-vs-
  // thrown/safe-closure/residue) is never lost to the outer catch below.
  let task57FailureDetail: Task57LifecycleFailureDetail | undefined;

  try {
    const unsupported = validateScenarioScope(runtime);
    if (unsupported.length > 0) {
      return blocked(
        "Required reviewed scenarios are unsupported by the supplied runtime; no live mutation was started.",
        {
          runId: context.manifest.runId,
          marker: context.manifest.marker,
          scenarioCounts: { ...counts, unsupported: unsupported.length },
        },
      );
    }
    if (!runtime.executeCommittedF && !runtime.executeTask57Lifecycle) {
      return blocked(
        "Committed-F runtime bundle is not registered; Lane 2 acceptance remains blocked.",
        {
          runId: context.manifest.runId,
          marker: context.manifest.marker,
          scenarioCounts: { ...counts },
        },
      );
    }

    const preflight = await runtime.preflight(context);
    validatePreflight(preflight);
    if (runtime.executeTask57Lifecycle) {
      let task57Result: Task57LifecycleResult;
      try {
        task57Result = await runtime.executeTask57Lifecycle(context);
      } catch (error) {
        if (error instanceof Task57LifecycleFailure) {
          task57FailureDetail = error.detail;
        }
        throw error;
      }
      assertTask57LifecycleResult(context.manifest.runId, task57Result);
      task57GOutcome = task57Result.gOutcome;
      counts.scheduled += 12;
      counts.passed += 12;
    } else {
      const committedPlan = runtime.createCommittedFPlan?.(context) ?? (() => {
        throw new BlockedInputError("Committed-F runtime did not supply its validated plan.");
      })();
      assertCommittedFPlan(committedPlan);
      const committedF = await runtime.executeCommittedF!(context);
      // Production bootstrap owns the runtime Auth IDs, so the executor may
      // resolve the supplied plan to a manifest with newly captured IDs.
      // Validate the initial plan before execution and the result against the
      // result's own resolved manifest after execution.
      assertCommittedFResult(
        createCommittedFPlanFromManifest(committedF.resolvedManifest),
        committedF,
      );
      counts.scheduled += 12;
      counts.passed += 12;
    }
    cleanupPlan = buildTypedCleanupPlan(context.manifest);
    lane2Plan = runtime.createLane2Plan(context);
    assertBoundedCommittedConcurrencyPlan(context.manifest, lane2Plan);

    for (const persona of REQUIRED_LIVE_PERSONAS) {
      const personaAdapters = runtime.createAuthAdapters(persona, context);
      adapters.set(persona, personaAdapters);
      // Task #80: recorded as unreconciled the instant this persona's Auth
      // adapter exists, independent of whether sign-in/MFA ever completes.
      // Cleanup eligibility must never depend on reaching a later successful
      // lifecycle state (see the Governing Principle in the Task #80 spec).
      authResidueStatus.set(persona, "unreconciled");
      try {
        const session = await runMfaLifecycle(
          context.manifest,
          persona,
          context.approval,
          personaAdapters,
          "aal2",
        );
        sessions.set(persona, session);
        authResidueStatus.set(persona, "reconciled");
      } catch (error) {
        // `runMfaLifecycle` already ran its own checked compensation before
        // throwing. Trust its reported outcome instead of re-deriving
        // reconciliation from unrelated map sizes: "not-required" means
        // nothing was ever created, "compensated" means the exact created
        // user was already deleted, and only "compensation-failed" leaves
        // real residue behind. Any other thrown shape stays unreconciled
        // (fail closed) and the original error is always rethrown unchanged.
        if (error instanceof LifecycleError && error.compensation.status !== "compensation-failed") {
          authResidueStatus.set(persona, "reconciled");
        }
        throw error;
      }
    }

    fixtureProvisioningStarted = true;
    await runtime.provisionFixtures(context, sessions);
    fixturesProvisioned = true;

    for (const scenarioId of REQUIRED_LANE2_SCENARIO_IDS) {
      counts.scheduled += 1;
      const observation = scenarioId === "G2" && task57GOutcome !== undefined
        ? { passed: task57GOutcome === "success" }
        : await runtime.runScenario(scenarioId, context, sessions);
      if (!observation.passed) {
        counts.failed += 1;
        stageFailure = result("FAIL", "A reviewed behavioral scenario failed; later scenarios were not scheduled.", {
          runId: context.manifest.runId,
          marker: context.manifest.marker,
          scenarioCounts: { ...counts },
          cleanupStatus: "not-started",
        });
        break;
      }
      counts.passed += 1;
    }
  } catch (error) {
    if (fixtureProvisioningStarted && !fixturesProvisioned) {
      fixtureProvisioningUnreconciled = true;
    }
    if ([...authResidueStatus.values()].some((status) => status === "unreconciled")) {
      authProvisioningUnreconciled = true;
    }
    const message = error instanceof BlockedInputError
      ? error.reason
      : task57FailureDetail
        ? `A reviewed acceptance stage failed (Task 57 lifecycle stage: ${task57FailureDetail.stage}, operation: ${task57FailureDetail.operation}); later scenarios were not scheduled.`
        : "A reviewed acceptance stage failed; later scenarios were not scheduled.";
    stageFailure = result(
      error instanceof BlockedInputError ? "BLOCKED" : "FAIL",
      message,
      {
        runId: context.manifest.runId,
        marker: context.manifest.marker,
        scenarioCounts: { ...counts },
        ...(task57FailureDetail ? { task57FailureDetail } : {}),
      },
    );
  }

  const cleanup = await cleanupOwnedResources(
    context,
    runtime,
    cleanupPlan,
    sessions,
    adapters,
    fixturesProvisioned || fixtureProvisioningStarted,
    fixtureProvisioningUnreconciled,
    authProvisioningUnreconciled,
    task57FailureDetail,
  );
  if (cleanup.status === "failed" || cleanup.status === "unknown") {
    return result("CLEANUP_INCOMPLETE", cleanup.reason ?? "Cleanup did not reconcile.", {
      runId: context.manifest.runId,
      marker: context.manifest.marker,
      scenarioCounts: { ...counts },
      cleanupStatus: cleanup.status,
      ...(task57FailureDetail ? { task57FailureDetail } : {}),
    });
  }

  if (stageFailure) {
    return {
      ...stageFailure,
      cleanupStatus: cleanup.status,
    };
  }

  if (!lane2Plan) {
    return blocked("Lane 2 plan was not established.", {
      runId: context.manifest.runId,
      marker: context.manifest.marker,
      scenarioCounts: { ...counts },
      cleanupStatus: cleanup.status,
    });
  }

  try {
    const finalState = await runtime.readLane2FinalState(context, lane2Plan);
    assertLaneFinalState(context.manifest, finalState, lane2Plan);
    verifyLaneFinalState(context.manifest, finalState, lane2Plan);
    return result("PASS", "Lane 2 acceptance passed after exact cleanup and final-state reconciliation.", {
      runId: context.manifest.runId,
      marker: context.manifest.marker,
      scenarioCounts: { ...counts },
      cleanupStatus: cleanup.status,
      immutableEvidenceReconciled: true,
    });
  } catch {
    return result("FAIL", "Lane 2 final-state or immutable-evidence reconciliation failed.", {
      runId: context.manifest.runId,
      marker: context.manifest.marker,
      scenarioCounts: { ...counts },
      cleanupStatus: cleanup.status,
    });
  }
}

export async function runLane2Acceptance(
  argv: readonly string[],
  environment: NodeJS.ProcessEnv,
  options: RunLane2Options = {},
): Promise<RunnerResult> {
  let invocation: LiveInvocation;
  let validatedEnvironment: ValidatedLiveEnvironment;
  try {
    invocation = parseLiveInvocation(argv);
    validatedEnvironment = validateLiveEnvironment(environment);
  } catch (error) {
    return blocked(error instanceof BlockedInputError ? error.reason : "Live invocation was blocked.");
  }

  let runId: string;
  let manifest: FixtureManifest;
  try {
    runId = (options.runIdFactory ?? generateRunId)();
    assertRunId(runId);
    manifest = createFixtureManifest(runId);
    assertManifestIsTestScoped(manifest);
  } catch {
    return blocked("Generated run configuration was malformed; no live action was started.");
  }

  const fixturePlan = freezeFixturePlan(manifest);
  const approval = `APPROVE_${runId}`;
  const context: LiveRunContext = Object.freeze({
    invocation,
    environment: validatedEnvironment,
    manifest,
    fixturePlan,
    approval,
    redact,
  });

  try {
    gateLiveMutation(manifest, approval);
    const reviewedG2 = CONCURRENCY_PLAN.find((scenario) => scenario.id === "G2");
    if (!reviewedG2) {
      throw new BlockedInputError("Reviewed Lane 2 concurrency definition is unavailable.");
    }
    assertTransactionallyPossibleTimeline(reviewedG2);
  } catch {
    return blocked("Run-scoped live mutation authorization could not be established.", {
      runId,
      marker: manifest.marker,
    });
  }

  if (!options.createRuntime) {
    return blocked(
      invocation.runtimeSelection === "reviewed-cli"
        ? "Reviewed Lane 2 runtime was selected but no reviewed live adapter bundle is registered."
        : "No reviewed live runtime factory is registered; live acceptance remains blocked.",
      { runId, marker: manifest.marker },
    );
  }

  try {
    const runtime = await options.createRuntime(context);
    return await executeAcceptanceFlow(context, runtime);
  } catch (error) {
    if (error instanceof Error && error.name === "ReviewedRuntimeUnavailableError") {
      return blocked(error.message, { runId, marker: manifest.marker });
    }
    return result("FAIL", "Live runtime construction or orchestration failed closed.", {
      runId,
      marker: manifest.marker,
    });
  }
}

export function exitCodeFor(resultValue: RunnerResult): 0 | 1 | 2 | 3 {
  switch (resultValue.classification) {
    case "PASS":
      return 0;
    case "FAIL":
      return 1;
    case "BLOCKED":
      return 2;
    case "CLEANUP_INCOMPLETE":
      return 3;
  }
}

export function serializeRunnerResult(resultValue: RunnerResult): string {
  return redact({
    classification: resultValue.classification,
    lane: resultValue.lane,
    runId: resultValue.runId,
    marker: resultValue.marker,
    scenarioCounts: resultValue.scenarioCounts,
    cleanupStatus: resultValue.cleanupStatus,
    immutableEvidenceReconciled: resultValue.immutableEvidenceReconciled,
    message: resultValue.message,
    // Already redacted at construction time (see Task57LifecycleFailure);
    // passed through `redact()` again here as defense in depth.
    task57FailureDetail: resultValue.task57FailureDetail,
  });
}

/**
 * Task #71 — `env` and `entrypointOverrides` are additive, optional
 * parameters. Every existing caller (main() below, and every prior test that
 * calls `resolveCliRuntimeOptions(argv)` with one argument) keeps its exact
 * prior behavior: `env` defaults to `process.env`, and
 * `entrypointOverrides` is only ever consulted on the new
 * `R2_LIVE_TASK57_FLAG` branch, and only actually replaces the real `fetch`/
 * `pg.Client` transports when a caller (a test) explicitly supplies it. The
 * real CLI path (`main()`) never supplies `entrypointOverrides`, so a live
 * invocation always uses the real transports.
 */
export async function resolveCliRuntimeOptions(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
  entrypointOverrides?: import("./r2-live-task57-entrypoint").R2LiveTask57EntrypointOverrides,
): Promise<RunLane2Options> {
  if (!argv.includes(REVIEWED_RUNTIME_FLAG)) return {};
  if (argv.includes(R2_LIVE_TASK57_FLAG)) {
    const entrypoint = await import("./r2-live-task57-entrypoint");
    const configuration = entrypoint.buildR2LiveTask57ActivationConfiguration(env, entrypointOverrides ?? {});
    return {
      createRuntime: entrypoint.createR2LiveTask57ProductionRuntimeFactory(configuration),
    };
  }
  const runtimeFactory = await import("./runtime-factory");
  return {
    createRuntime: runtimeFactory.createExplicitlySelectedReviewedRuntimeFactory(),
  };
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const options = await resolveCliRuntimeOptions(argv);
  const runnerResult = await runLane2Acceptance(argv, process.env, options);
  process.stdout.write(`${serializeRunnerResult(runnerResult)}\n`);
  process.exitCode = exitCodeFor(runnerResult);
}

const invokedFile = process.argv[1] ? resolve(process.argv[1]) : undefined;
if (invokedFile && invokedFile === fileURLToPath(import.meta.url)) {
  void main().catch(() => {
    const failure = result("FAIL", "Runner terminated before producing a classified result.");
    process.stdout.write(`${serializeRunnerResult(failure)}\n`);
    process.exitCode = exitCodeFor(failure);
  });
}