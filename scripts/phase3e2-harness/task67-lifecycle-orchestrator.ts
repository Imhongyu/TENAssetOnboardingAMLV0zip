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
} from "./committed-f-executor";
import type {
  CommittedFCleanupReceipt,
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

  const phaseOne = await executeCommittedFPhaseOne(plan, adapters.execution);
  callOrder.push("F");

  let gOutcome: "success" | "error" = "error";
  let gErrorClass: string | undefined;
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
    }
    callOrder.push("G");
  }

  const cleanupReceipts: CommittedFCleanupReceipt[] = [];
  const failures: unknown[] = [];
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
        }
      }
    }
  }
  callOrder.push("cleanup");

  const retainedIdentities: RetainedIdentityRecord[] = [];
  const closureReceipts: AccessRevocationClosureReceipt[] = [];
  for (const target of phaseOne.authClosureTargets) {
    try {
      await closeOnePersona(target, adapters, retainedIdentities, closureReceipts);
    } catch (error) {
      failures.push(error);
    }
  }
  callOrder.push("closure");

  let residue: readonly { readonly table: string; readonly id: string }[] = [];
  try {
    residue = await adapters.execution.readUnexpectedResidue({ manifest: phaseOne.workingPlan.manifest });
    assertNoUnexpectedResidue(residue);
  } catch (error) {
    failures.push(error);
  }
  callOrder.push("residue");

  if (phaseOne.outcome === "error") {
    const reason = phaseOne.error instanceof Error ? phaseOne.error.message : "committed-F execution failed";
    throw new Error(
      failures.length > 0 ? `${reason}; Task #57 lifecycle cleanup/closure/residue also failed.` : reason,
    );
  }
  if (gOutcome !== "success") {
    throw new Error(
      `R2 G1/G2 dispatch did not succeed (${gErrorClass ?? "unknown error"})`
      + (failures.length > 0 ? "; Task #57 lifecycle cleanup/closure/residue also failed." : "."),
    );
  }
  if (failures.length > 0) {
    throw new Error("Task #57 lifecycle cleanup/closure/residue failed.");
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
