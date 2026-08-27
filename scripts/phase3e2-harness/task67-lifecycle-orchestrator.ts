/**
 * Task #67 — lifecycle ordering repair.
 *
 * Task #57 found a genuine correctness bug, not merely a governance gap:
 * `executeCommittedFPlan` closed (deleted) synthetic Auth users in its own
 * `finally` block, immediately after the F1-F12 scenario loop and strictly
 * before G1/G2 ever ran. G1/G2 can attribute their own audit_events/
 * security_events rows to the same personas, so closing a persona before
 * G1/G2 either breaks that later attribution or, per Task #66's decision,
 * simply closes access before the run has actually finished touching that
 * identity. Either way, cleanup/closure must happen strictly after G1/G2.
 *
 * This module is the only place that sequences the corrected full lifecycle:
 *
 *   1. F1-F12            `executeCommittedFPhaseOne` (committed-f-executor.ts)
 *                         -- cleanup/closure/residue deliberately deferred.
 *   2. G1 + G2            one bound `executeG2` dispatch (G1 and G2 are both
 *                         run from that single call; see
 *                         r2-g-production-adapter.ts's module doc for why
 *                         there is no separate G1 entry point).
 *   3. Class-A cleanup    the exact same cleanup instructions/adapter calls
 *                         `executeCommittedFPlan` used to run in its own
 *                         `finally`, run here instead, after G1/G2.
 *   4. Retained-evidence  per persona: does audit_events or security_events
 *      reconciliation     still reference this actualUserId, now that G1/G2
 *                         have run?
 *   5. Auth/MFA closure   access-revocation (Task #66's four frozen
 *                         mechanisms, plus Task #76's future-sign-in denial
 *                         proof inserted between "ban" and "deactivate
 *                         profile") for every persona with retained
 *                         evidence; the existing, untouched hard-delete path
 *                         (`closeAuthUser`) for every other persona.
 *   6. Final residue      `readUnexpectedResidue`, exactly as before.
 *
 * `executeCommittedFPlan` itself is completely unchanged and untouched by
 * this file: every existing caller/test keeps today's exact all-in-one
 * behavior (F -> cleanup -> Auth closure -> residue, in that fixed order).
 * This orchestrator instead calls `executeCommittedFPhaseOne` (F-only, no
 * cleanup/closure/residue) directly, and performs cleanup/closure/residue
 * itself, later, in the corrected order.
 *
 * Fail-closed: if the F-stage failed, G1/G2 did not succeed, or any
 * cleanup/closure/residue step failed, this function always still attempts
 * every remaining cleanup/closure/residue step (the same safety-net
 * property `executeCommittedFPlan`'s old try/finally used to provide) and
 * then throws -- it never returns a result object for a failed run.
 */
import {
  executeCommittedFPhaseOne,
  type CommittedFAuthClosureTarget,
  type CommittedFExecutionAdapter,
  type CommittedFPhaseOneResult,
} from "./committed-f-executor";
import type {
  CommittedFCleanupReceipt,
  CommittedFPersona,
  CommittedFPlan,
} from "./committed-f-contract";
import { COMMITTED_F_PERSONAS } from "./committed-f-contract";
import { assertNoUnexpectedResidue } from "./committed-f-validator";
import {
  assertAccessRevocationClosureReceipt,
  type AccessRevocationClosureReceipt,
  type R2AccessRevocationTransport,
  type R2RetainedEvidenceReader,
  type RetainedIdentityRecord,
} from "./task67-access-revocation-contract";
import { assertR2ProductionGIoBinding } from "./r2-g-production-adapter";
import type { G2Io, G2Request } from "./scenario-executor";
import { redact } from "./safety";

/**
 * Task #87 — a single shared terminal-status vocabulary for both the Auth/
 * MFA safe-closure step and the residue-reconciliation step:
 *
 *   - "not-required": genuinely provable that nothing needed closing/
 *     checking (only reachable when zero owned resources could exist).
 *   - "success": the step ran against a fully known/resolved scope and
 *     found nothing wrong.
 *   - "failed": the step ran (or was owed) and did not reconcile.
 *   - "unknown": the step's own scope cannot be trusted (the opaque-
 *     bootstrap-failure case Task #86 found) -- never collapsed into
 *     "not-required", which would silently re-introduce that exact bug.
 */
export type Task57SafeOutcomeStatus = "not-required" | "success" | "failed" | "unknown";

/**
 * One resolved persona's own closure attempt outcome, reported independently
 * of the overall pass/fail so a caller can see exactly what this layer does
 * and does not know. `absenceIndependentlyProven` is always `false`: Task
 * #87 is deliberately observability/reporting-only and adds no new
 * compensation or verification call (see Task #87 Section 8) -- this field
 * exists so a future task that does add independent re-verification has an
 * honest place to report it, instead of overloading `adapterReportedResult`.
 */
export interface Task57ClosureTargetOutcome {
  readonly persona: CommittedFPersona;
  readonly actualUserId: string;
  readonly marker: string;
  readonly compensationAttempted: boolean;
  readonly adapterReportedResult: "success" | "failed";
  readonly absenceIndependentlyProven: false;
}

export type Task57LifecycleFailureStage = "pre-bootstrap" | "F" | "G" | "cleanup" | "closure" | "residue";

export interface Task57LifecycleFailureDetail {
  readonly stage: Task57LifecycleFailureStage;
  readonly operation: string;
  readonly persona?: CommittedFPersona;
  readonly returnedVsThrown: "returned" | "thrown";
  readonly safeErrorClass: string;
  readonly ownedResourcesKnown: readonly Task57ClosureTargetOutcome[];
  readonly safeClosureAttempted: boolean;
  readonly safeClosureStatus: Task57SafeOutcomeStatus;
  readonly residueReconciliationStatus: Task57SafeOutcomeStatus;
  readonly callOrder: readonly ("F" | "G" | "cleanup" | "closure" | "residue")[];
}

/**
 * Task #87 — replaces the plain `Error` this function used to throw on every
 * failure exit. Every field is already redacted/safe (see `redact()` calls
 * at each throw site below) -- no password, token, MFA secret, Authorization
 * header, or DB/R2 credential can reach `.message` or `.detail`.
 */
export class Task57LifecycleFailure extends Error {
  readonly detail: Task57LifecycleFailureDetail;

  constructor(message: string, detail: Task57LifecycleFailureDetail) {
    super(message);
    this.name = "Task57LifecycleFailure";
    this.detail = detail;
  }
}

function safeErrorClassOf(error: unknown): string {
  return redact(error instanceof Error ? error.name : "UnknownError");
}

export interface Task57LifecycleAdapters {
  readonly execution: CommittedFExecutionAdapter;
  readonly gIoAdapter: G2Io;
  readonly bindGManifest: (manifest: CommittedFPlan["manifest"]) => void;
  readonly accessRevocation: R2AccessRevocationTransport;
  readonly retainedEvidence: R2RetainedEvidenceReader;
}

export interface Task57LifecycleResult {
  readonly lane: "task57-lifecycle";
  readonly runId: string;
  readonly fOutcome: "success";
  readonly gOutcome: "success";
  readonly cleanupReceipts: readonly CommittedFCleanupReceipt[];
  readonly retainedIdentities: readonly RetainedIdentityRecord[];
  readonly closureReceipts: readonly AccessRevocationClosureReceipt[];
  readonly unexpectedResidueCount: number;
  /**
   * The exact sequence of lifecycle stages this run reached, in order.
   * Consulted only by the Task #67 ordering test; pass/fail is always
   * decided independently, from the actual outcomes above, never from this
   * log.
   */
  readonly callOrder: readonly ("F" | "G" | "cleanup" | "closure" | "residue")[];
}

export async function executeTask57Lifecycle(
  plan: CommittedFPlan,
  adapters: Task57LifecycleAdapters,
  g2Request: G2Request,
): Promise<Task57LifecycleResult> {
  const callOrder: ("F" | "G" | "cleanup" | "closure" | "residue")[] = [];

  let phaseOne: CommittedFPhaseOneResult;
  try {
    phaseOne = await executeCommittedFPhaseOne(plan, adapters.execution);
  } catch (error) {
    // Task #86/#87: `executeCommittedFPhaseOne`'s own `assertCommittedFPlan`
    // precondition check runs strictly before its own try block
    // (committed-f-executor.ts), so a throw here means no adapter call --
    // and therefore no owned resource of any kind -- was ever reached. This
    // is the ONLY point in this function where "cleanup not required" is
    // genuinely provable rather than merely unobserved; every other failure
    // exit below goes through an opaque adapter call that may have created
    // real resources before failing (see memory
    // `phase3e2-task86-safe-closure-blindspot`).
    throw new Task57LifecycleFailure(
      redact(error instanceof Error ? `${error.name}: ${error.message}` : "Task 57 lifecycle failed before committed-F phase one could run."),
      {
        stage: "pre-bootstrap",
        operation: "executeCommittedFPhaseOne:precondition",
        returnedVsThrown: "thrown",
        safeErrorClass: safeErrorClassOf(error),
        ownedResourcesKnown: [],
        safeClosureAttempted: false,
        safeClosureStatus: "not-required",
        residueReconciliationStatus: "not-required",
        callOrder: Object.freeze([]),
      },
    );
  }
  callOrder.push("F");

  // Task #86/#87: once phaseOne has been reached, a `{outcome:"error"}`
  // return came from INSIDE `bootstrapCommittedF` (or a later step in that
  // same opaque try block) -- a call that may legitimately have created live
  // resources before failing. A currently-empty `authClosureTargets` here
  // does NOT prove absence of a real resource; only a resolved, known target
  // list is trustworthy. This flag gates every "not-required" claim below so
  // it can never again be reported from unrelated/missing bookkeeping.
  const bootstrapOpaquelyFailed = phaseOne.outcome === "error" && phaseOne.authClosureTargets.length === 0;

  let gOutcome: "success" | "error" = "error";
  let gErrorClass: string | undefined;
  let gReturnedVsThrown: "returned" | "thrown" = "returned";
  if (phaseOne.outcome === "success") {
    // Task #80: a *thrown* exception from any of these three calls must be
    // treated exactly like a returned `{outcome:"error"}` — never allowed to
    // propagate out of this function directly, or the cleanup/closure/
    // residue safety net below would be skipped entirely. The original
    // failure is preserved in `gErrorClass` and still surfaces in the
    // "R2 G1/G2 dispatch did not succeed" error thrown further below.
    try {
      adapters.bindGManifest(phaseOne.workingPlan.manifest);
      assertR2ProductionGIoBinding(adapters.gIoAdapter);
      const gResult = await adapters.gIoAdapter.executeG2(g2Request);
      gOutcome = gResult.outcome;
      gErrorClass = gResult.errorClass;
    } catch (error) {
      gOutcome = "error";
      gErrorClass = error instanceof Error ? error.message : "G1/G2 dispatch threw an unexpected exception";
      gReturnedVsThrown = "thrown";
    }
    callOrder.push("G");
  }

  const cleanupReceipts: CommittedFCleanupReceipt[] = [];
  const failures: unknown[] = [];
  const fixtureCleanupFailures: unknown[] = [];
  if (phaseOne.preflightEstablished) {
    for (const scenario of phaseOne.workingPlan.scenarios) {
      for (const instruction of scenario.cleanupInstructions) {
        try {
          if (
            await adapters.execution.isOwnedFixtureCreated({
              instruction,
              manifest: phaseOne.workingPlan.manifest,
            })
          ) {
            cleanupReceipts.push(
              await adapters.execution.cleanupInstruction({
                instruction,
                manifest: phaseOne.workingPlan.manifest,
              }),
            );
          }
        } catch (error) {
          failures.push(error);
          fixtureCleanupFailures.push(error);
        }
      }
    }
  }
  callOrder.push("cleanup");

  const retainedIdentities: RetainedIdentityRecord[] = [];
  const closureReceipts: AccessRevocationClosureReceipt[] = [];
  const closureOutcomes: Task57ClosureTargetOutcome[] = [];
  const closureFailures: unknown[] = [];
  let firstClosureFailurePersona: CommittedFPersona | undefined;
  for (const target of phaseOne.authClosureTargets) {
    try {
      await closeOnePersona(target, adapters, retainedIdentities, closureReceipts);
      closureOutcomes.push({
        persona: target.persona,
        actualUserId: target.actualUserId,
        marker: target.marker,
        compensationAttempted: true,
        adapterReportedResult: "success",
        absenceIndependentlyProven: false,
      });
    } catch (error) {
      failures.push(error);
      closureFailures.push(error);
      if (firstClosureFailurePersona === undefined) firstClosureFailurePersona = target.persona;
      closureOutcomes.push({
        persona: target.persona,
        actualUserId: target.actualUserId,
        marker: target.marker,
        compensationAttempted: true,
        adapterReportedResult: "failed",
        absenceIndependentlyProven: false,
      });
    }
  }
  callOrder.push("closure");

  const safeClosureAttempted = phaseOne.authClosureTargets.length > 0;
  const safeClosureStatus: Task57SafeOutcomeStatus = bootstrapOpaquelyFailed
    ? "unknown"
    : !safeClosureAttempted
      ? "not-required"
      : closureFailures.length > 0
        ? "failed"
        : "success";

  let residue: readonly { readonly table: string; readonly id: string }[] = [];
  let residueFailed = false;
  let residueError: unknown;
  try {
    residue = await adapters.execution.readUnexpectedResidue({ manifest: phaseOne.workingPlan.manifest });
    assertNoUnexpectedResidue(residue);
  } catch (error) {
    failures.push(error);
    residueFailed = true;
    residueError = error;
  }
  callOrder.push("residue");

  // Task #87: a residue check run against a manifest this layer never
  // confirmed was fully resolved (the opaque-bootstrap-failure case) cannot
  // prove absence of residue for resources it never learned about. Report it
  // as unknown -- never as a trustworthy "reconciled" -- even when the check
  // itself happened to come back clean; see Task #87 Section 11.
  const residueReconciliationStatus: Task57SafeOutcomeStatus = bootstrapOpaquelyFailed
    ? "unknown"
    : residueFailed
      ? "failed"
      : "success";

  if (phaseOne.outcome === "error") {
    const reason = phaseOne.error instanceof Error ? phaseOne.error.message : "committed-F execution failed";
    throw new Task57LifecycleFailure(
      redact(failures.length > 0 ? `${reason}; Task #57 lifecycle cleanup/closure/residue also failed.` : reason),
      {
        stage: "F",
        operation: "committed-f-phase-one:bootstrap-or-scenario-execution",
        returnedVsThrown: "returned",
        safeErrorClass: safeErrorClassOf(phaseOne.error),
        ownedResourcesKnown: Object.freeze(closureOutcomes),
        safeClosureAttempted,
        safeClosureStatus,
        residueReconciliationStatus,
        callOrder: Object.freeze([...callOrder]),
      },
    );
  }
  if (gOutcome !== "success") {
    throw new Task57LifecycleFailure(
      redact(
        `R2 G1/G2 dispatch did not succeed (${gErrorClass ?? "unknown error"})`
        + (failures.length > 0 ? "; Task #57 lifecycle cleanup/closure/residue also failed." : "."),
      ),
      {
        stage: "G",
        operation: "g1-g2-dispatch",
        returnedVsThrown: gReturnedVsThrown,
        safeErrorClass: redact(gErrorClass ?? "UnknownG2Error"),
        ownedResourcesKnown: Object.freeze(closureOutcomes),
        safeClosureAttempted,
        safeClosureStatus,
        residueReconciliationStatus,
        callOrder: Object.freeze([...callOrder]),
      },
    );
  }
  if (failures.length > 0) {
    const primary: { stage: Task57LifecycleFailureStage; operation: string; error: unknown; persona?: CommittedFPersona } =
      fixtureCleanupFailures.length > 0
        ? { stage: "cleanup", operation: "class-a-fixture-cleanup", error: fixtureCleanupFailures[0] }
        : closureFailures.length > 0
          ? { stage: "closure", operation: "auth-mfa-closure", error: closureFailures[0], persona: firstClosureFailurePersona }
          : { stage: "residue", operation: "residue-reconciliation", error: residueError };
    throw new Task57LifecycleFailure(
      redact("Task #57 lifecycle cleanup/closure/residue failed."),
      {
        stage: primary.stage,
        operation: primary.operation,
        persona: primary.persona,
        returnedVsThrown: "thrown",
        safeErrorClass: safeErrorClassOf(primary.error),
        ownedResourcesKnown: Object.freeze(closureOutcomes),
        safeClosureAttempted,
        safeClosureStatus,
        residueReconciliationStatus,
        callOrder: Object.freeze([...callOrder]),
      },
    );
  }

  assertClosureCoverage(phaseOne.authClosureTargets, retainedIdentities, closureReceipts);

  return Object.freeze({
    lane: "task57-lifecycle" as const,
    runId: plan.runId,
    fOutcome: "success" as const,
    gOutcome: "success" as const,
    cleanupReceipts: Object.freeze(cleanupReceipts),
    retainedIdentities: Object.freeze(retainedIdentities),
    closureReceipts: Object.freeze(closureReceipts),
    unexpectedResidueCount: residue.length,
    callOrder: Object.freeze(callOrder),
  });
}

async function closeOnePersona(
  target: CommittedFAuthClosureTarget,
  adapters: Task57LifecycleAdapters,
  retainedIdentities: RetainedIdentityRecord[],
  closureReceipts: AccessRevocationClosureReceipt[],
): Promise<void> {
  const evidence = await adapters.retainedEvidence.readRetainedEvidence(target);
  if (evidence.hasRetainedEvidence) {
    const retained: RetainedIdentityRecord = Object.freeze({
      persona: target.persona,
      actualUserId: target.actualUserId,
      marker: target.marker,
      referencingEventIds: evidence.referencingEventIds,
      classification: "C" as const,
    });
    retainedIdentities.push(retained);
    // Frozen order (phase3e2_task66_auth_mfa_closure_contract.txt Section 3,
    // extended by Task #76): MFA factor removal -> global sign-out -> ban ->
    // future-sign-in denial proof -> profile deactivation. The Task #76 step
    // sits strictly after the ban call it verifies and strictly before
    // profile deactivation, per the Task #76 spec's required ordering.
    const mfa = await adapters.accessRevocation.removeSyntheticMfaFactors(target);
    const revoke = await adapters.accessRevocation.revokeSyntheticUserSessions(target);
    const ban = await adapters.accessRevocation.banSyntheticUser(target);
    const futureSignIn = await adapters.accessRevocation.verifyFutureSignInDenied(target);
    const deactivate = await adapters.accessRevocation.deactivateSyntheticProfile(target);
    const receipt: AccessRevocationClosureReceipt = Object.freeze({
      persona: target.persona,
      actualUserId: target.actualUserId,
      ownershipVerified: true as const,
      action: "access-revoked" as const,
      mfaFactorsRemoved: mfa.factorsRemoved,
      sessionsRevoked: revoke.revoked,
      banned: ban.banned,
      futureSignInDenied: futureSignIn.denied,
      profileDeactivated: deactivate.deactivated,
    });
    assertAccessRevocationClosureReceipt(target, retained, receipt);
    closureReceipts.push(receipt);
  } else {
    const deleted = await adapters.execution.closeAuthUser({
      persona: target.persona,
      actualUserId: target.actualUserId,
      marker: target.marker,
    });
    const receipt: AccessRevocationClosureReceipt = Object.freeze({
      persona: target.persona,
      actualUserId: target.actualUserId,
      ownershipVerified: true as const,
      action: "hard-deleted" as const,
      hardDeleted: deleted.deleted,
    });
    assertAccessRevocationClosureReceipt(target, undefined, receipt);
    closureReceipts.push(receipt);
  }
}

function assertClosureCoverage(
  targets: readonly CommittedFAuthClosureTarget[],
  retainedIdentities: readonly RetainedIdentityRecord[],
  closureReceipts: readonly AccessRevocationClosureReceipt[],
): void {
  if (closureReceipts.length !== targets.length) {
    throw new Error("Task #57 lifecycle did not close exactly one Auth identity per persona.");
  }
  for (const target of targets) {
    if (!(COMMITTED_F_PERSONAS as readonly string[]).includes(target.persona)) {
      throw new Error(`Task #57 lifecycle closure targeted an unknown persona ${target.persona}.`);
    }
    const retained = retainedIdentities.find((item) => item.persona === target.persona);
    const receipt = closureReceipts.find((item) => item.persona === target.persona);
    assertAccessRevocationClosureReceipt(target, retained, receipt);
  }
}
