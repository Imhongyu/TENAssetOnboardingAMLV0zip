import type {
  AuthClosureReceipt,
  CallerAalProof,
  CommittedFCleanupReceipt,
  CommittedFPlan,
  CommittedFResult,
  CommittedFScenario,
  CommittedFPersona,
  RequestReceipt,
  ScenarioReconciliation,
} from "./committed-f-contract";
import {
  COMMITTED_F_PERSONAS,
  COMMITTED_F_GENERATED_BINDINGS,
  COMMITTED_F_PROJECT_REF,
  captureCommittedFGeneratedFixtureId,
  createCommittedFPlanFromManifest,
} from "./committed-f-contract";
import type { CommittedFSession } from "./production-adapters";
import {
  assertRequestSession,
} from "./production-adapters";
import {
  assertCommittedFPlan,
  assertCommittedFEnvironment,
  assertCommittedFResult,
  assertNoUnexpectedResidue,
  assertRequestReceipt,
  reconcileCommittedFScenario,
  sanitizeCommittedFDiagnostic,
  type ScenarioStateObservation,
} from "./committed-f-validator";
import { MIGRATION_023_SHA256 } from "./types";

export interface CommittedFExecutionAdapter {
  bootstrapCommittedF(request: {
    readonly manifest: CommittedFPlan["manifest"];
  }): Promise<{
    readonly manifest: CommittedFPlan["manifest"];
    readonly fixtureGraphProvisioned: true;
    readonly createdAuthUsers?: readonly {
      readonly persona: CommittedFPersona;
      readonly actualUserId: string;
      readonly marker: string;
      readonly email: string;
    }[];
  }>;
  preflightCommittedF(): Promise<{
    readonly projectRef: string;
    readonly projectUrl: string;
    readonly migration023Sha256: string;
    readonly migration024Absent: boolean;
  }>;
  createUserSession(request: {
    readonly persona: CommittedFPersona;
    readonly aal: "aal1" | "aal2";
  }): Promise<CommittedFSession>;
  executeRequest(request: {
    readonly scenario: CommittedFScenario;
    readonly request: CommittedFScenario["requests"][number];
    readonly session: CommittedFSession | null;
  }): Promise<RequestReceipt>;
  readScenarioObservation(
    scenario: CommittedFScenario,
  ): Promise<ScenarioStateObservation>;
  readF7SubcheckObservation(
    request: CommittedFScenario["requests"][number],
    subScenario: CommittedFScenario,
  ): Promise<ScenarioStateObservation>;
  isOwnedFixtureCreated(request: {
    readonly instruction: CommittedFScenario["cleanupInstructions"][number];
    readonly manifest: CommittedFPlan["manifest"];
  }): Promise<boolean>;
  cleanupInstruction(request: {
    readonly instruction: CommittedFScenario["cleanupInstructions"][number];
    readonly manifest: CommittedFPlan["manifest"];
  }
  ): Promise<CommittedFCleanupReceipt>;
  closeAuthUser(request: {
    readonly persona: CommittedFPersona;
    readonly actualUserId: string;
    readonly marker: string;
  }): Promise<AuthClosureReceipt>;
  readUnexpectedResidue(request: {
    readonly manifest: CommittedFPlan["manifest"];
  }): Promise<readonly { readonly table: string; readonly id: string }[]>;
}

/**
 * One resolved synthetic Auth identity that still needs closure (cleanup or
 * Auth/MFA action) once the rest of the run has finished with it. Shared by
 * `executeCommittedFPlan`'s own (unchanged) internal closure step and by
 * Task #67's lifecycle orchestrator, which performs closure later, after
 * G1/G2, instead of here.
 */
export interface CommittedFAuthClosureTarget {
  readonly persona: CommittedFPersona;
  readonly actualUserId: string;
  readonly marker: string;
  readonly email: string;
}

function resolveAuthClosureTargets(
  createdAuthUsers: readonly CommittedFAuthClosureTarget[],
  preflightEstablished: boolean,
  sessionOwnedAuth: ReadonlyMap<CommittedFPersona, CommittedFSession>,
  workingPlan: CommittedFPlan,
): readonly CommittedFAuthClosureTarget[] {
  return createdAuthUsers.length > 0
    ? createdAuthUsers
    : preflightEstablished
      ? [...sessionOwnedAuth.values()].map((session) => ({
        persona: session.persona,
        actualUserId: session.userId,
        marker: session.marker,
        email: workingPlan.manifest.auth[session.persona].email,
      }))
      : [];
}

/**
 * Committed-F execution only: bootstrap, preflight, and the full F1-F12
 * scenario loop (including the F7 independent subchecks). Deliberately does
 * NOT perform Class-A cleanup, Auth closure, or residue reconciliation --
 * those used to live in `executeCommittedFPlan`'s own `finally` block, which
 * ran them immediately after this loop and, critically, before G1/G2 could
 * ever run (Task #57's actual lifecycle-ordering defect). Every existing
 * caller keeps using `executeCommittedFPlan` (below) unchanged; this export
 * exists so Task #67's lifecycle orchestrator can run F1-F12 and defer
 * cleanup/closure/residue until after G1/G2.
 *
 * Never throws: F-stage failure is reported via `outcome: "error"` (with the
 * original error attached) rather than a rejected promise, so a caller can
 * still recover `workingPlan`/`authClosureTargets`/`preflightEstablished`
 * for its own cleanup/closure safety net even when the F-stage itself
 * failed -- exactly the property `executeCommittedFPlan`'s old try/finally
 * used to provide internally.
 */
export type CommittedFPhaseOneResult =
  | {
    readonly outcome: "success";
    readonly workingPlan: CommittedFPlan;
    readonly preflightEstablished: true;
    readonly authClosureTargets: readonly CommittedFAuthClosureTarget[];
    readonly proofs: readonly CallerAalProof[];
    readonly receipts: readonly RequestReceipt[];
    readonly reconciliations: readonly ScenarioReconciliation[];
    readonly f7Subchecks: readonly CommittedFResult["f7Subchecks"][number][];
  }
  | {
    readonly outcome: "error";
    readonly error: unknown;
    readonly workingPlan: CommittedFPlan;
    readonly preflightEstablished: boolean;
    readonly authClosureTargets: readonly CommittedFAuthClosureTarget[];
  };

export async function executeCommittedFPhaseOne(
  plan: CommittedFPlan,
  adapter: Pick<
    CommittedFExecutionAdapter,
    | "bootstrapCommittedF"
    | "preflightCommittedF"
    | "createUserSession"
    | "executeRequest"
    | "readScenarioObservation"
    | "readF7SubcheckObservation"
  >,
): Promise<CommittedFPhaseOneResult> {
  assertCommittedFPlan(plan, { requireBoundAuth: false });
  const sessions = new Map<string, CommittedFSession>();
  const sessionOwnedAuth = new Map<CommittedFPersona, CommittedFSession>();
  const proofs: CallerAalProof[] = [];
  const receipts: RequestReceipt[] = [];
  const reconciliations: ScenarioReconciliation[] = [];
  const f7Subchecks: CommittedFResult["f7Subchecks"][number][] = [];
  let workingPlan = plan;
  let preflightEstablished = false;
  let createdAuthUsers: readonly CommittedFAuthClosureTarget[] = [];

  try {
    const bootstrap = await adapter.bootstrapCommittedF({ manifest: plan.manifest });
    if (bootstrap.fixtureGraphProvisioned !== true) {
      throw new Error("Committed-F fixture graph was not provisioned.");
    }
    workingPlan = createCommittedFPlanFromManifest(bootstrap.manifest);
    assertCommittedFPlan(workingPlan);
    createdAuthUsers = bootstrap.createdAuthUsers ?? [];
    const preflightCheckTargets = preflightEstablished
      ? COMMITTED_F_PERSONAS.map((persona) => ({
        persona,
        actualUserId: workingPlan.manifest.auth[persona].actualUserId as string,
        marker: workingPlan.manifest.auth[persona].marker,
        email: workingPlan.manifest.auth[persona].email,
      }))
      : createdAuthUsers;
    for (const created of preflightCheckTargets) {
      const resolved = workingPlan.manifest.auth[created.persona];
      if (
        resolved.actualUserId !== created.actualUserId
        || resolved.marker !== created.marker
        || resolved.email !== created.email
      ) {
        throw new Error("Committed-F bootstrap created-Auth inventory diverges from the resolved manifest.");
      }
    }
    const preflight = await adapter.preflightCommittedF();
    assertCommittedFEnvironment(preflight.projectRef, preflight.projectUrl);
    if (
      preflight.projectRef !== COMMITTED_F_PROJECT_REF
      || preflight.migration023Sha256 !== MIGRATION_023_SHA256
      || preflight.migration024Absent !== true
    ) {
      throw new Error("Committed-F runtime preflight did not establish the frozen R2/migration identity.");
    }
    preflightEstablished = true;
    for (const scenarioId of plan.scenarios.map((scenario) => scenario.id)) {
      let scenario = workingPlan.scenarios.find((item) => item.id === scenarioId);
      if (!scenario) throw new Error(`Resolved committed-F scenario ${scenarioId} is unavailable.`);
      const scenarioReceipts: RequestReceipt[] = [];
      for (const request of scenario.requests) {
        let session: CommittedFSession | null = null;
        if (request.callerPersona) {
          const sessionKey = `${request.callerPersona}:${request.requiredAal}`;
          session = sessions.get(sessionKey) ?? await adapter.createUserSession({
            persona: request.callerPersona,
            aal: request.requiredAal as "aal1" | "aal2",
          });
          sessions.set(sessionKey, session);
          sessionOwnedAuth.set(session.persona, session);
          assertRequestSession(request, session, workingPlan.manifest);
          proofs.push(Object.freeze({
            requestId: request.requestId,
            persona: session.persona,
            userId: session.userId,
            firm: session.firm,
            aal: session.aal,
            sessionOrigin: session.origin,
            genuineUserSession: true,
          }));
        } else {
          assertRequestSession(request, null, workingPlan.manifest);
        }
        const receipt = await adapter.executeRequest({ scenario, request, session });
        assertRequestReceipt(request, receipt);
        receipts.push(receipt);
        scenarioReceipts.push(receipt);
        const generatedKey = COMMITTED_F_GENERATED_BINDINGS[
          request.requestId as keyof typeof COMMITTED_F_GENERATED_BINDINGS
        ];
        if (generatedKey) {
          workingPlan = createCommittedFPlanFromManifest(
            captureCommittedFGeneratedFixtureId(
              workingPlan.manifest,
              generatedKey,
              receipt.returnedId as string,
            ),
          );
          scenario = workingPlan.scenarios.find((item) => item.id === scenarioId) as CommittedFScenario;
        }
      }
      const resolvedScenario = workingPlan.scenarios.find((item) => item.id === scenarioId) as CommittedFScenario;
      const observation = await adapter.readScenarioObservation(resolvedScenario);
      reconciliations.push(reconcileCommittedFScenario(resolvedScenario, scenarioReceipts, observation));
      if (scenarioId === "F7") {
        for (let index = 0; index < resolvedScenario.requests.length; index += 1) {
          const request = resolvedScenario.requests[index];
          const subScenario: CommittedFScenario = {
            ...resolvedScenario,
            requests: [request],
            expectedMutations: index === 0 ? [resolvedScenario.expectedMutations[0]]
              : index === 4 ? [resolvedScenario.expectedMutations[1]] : [],
            expectedAuditEvents: index === 0 ? [resolvedScenario.expectedAuditEvents[0]]
              : index === 4 ? [resolvedScenario.expectedAuditEvents[1]] : [],
          };
          const subResult = reconcileCommittedFScenario(
            subScenario,
            [scenarioReceipts[index]],
            await adapter.readF7SubcheckObservation(request, subScenario),
          );
          f7Subchecks.push(Object.freeze({
            requestId: request.requestId,
            passed: subResult.passed,
            receipt: scenarioReceipts[index],
          }));
        }
      }
    }
    return Object.freeze({
      outcome: "success" as const,
      workingPlan,
      preflightEstablished: true as const,
      authClosureTargets: resolveAuthClosureTargets(createdAuthUsers, preflightEstablished, sessionOwnedAuth, workingPlan),
      proofs: Object.freeze(proofs),
      receipts: Object.freeze(receipts),
      reconciliations: Object.freeze(reconciliations),
      f7Subchecks: Object.freeze(f7Subchecks),
    });
  } catch (error) {
    return Object.freeze({
      outcome: "error" as const,
      error,
      workingPlan,
      preflightEstablished,
      authClosureTargets: resolveAuthClosureTargets(createdAuthUsers, preflightEstablished, sessionOwnedAuth, workingPlan),
    });
  }
}

/**
 * The full, unchanged committed-F contract: bootstrap, F1-F12, Class-A
 * cleanup, Auth closure, residue reconciliation, and `assertCommittedFResult`
 * -- in that exact order, exactly as before Task #67. Every existing caller
 * keeps this behavior byte-for-byte; internally it now delegates the F-only
 * portion to `executeCommittedFPhaseOne` above instead of duplicating it.
 *
 * Task #67's lifecycle orchestrator (task67-lifecycle-orchestrator.ts) does
 * NOT call this function -- it calls `executeCommittedFPhaseOne` directly so
 * it can run G1/G2 before cleanup/closure/residue, which this function's
 * fixed internal order cannot express.
 */
export async function executeCommittedFPlan(
  plan: CommittedFPlan,
  adapter: CommittedFExecutionAdapter,
): Promise<CommittedFResult> {
  const phaseOne = await executeCommittedFPhaseOne(plan, adapter);
  const cleanupReceipts: CommittedFCleanupReceipt[] = [];
  const authClosureReceipts: AuthClosureReceipt[] = [];
  const cleanupFailures: unknown[] = [];
  let residue: readonly { readonly table: string; readonly id: string }[] = [];

  if (phaseOne.preflightEstablished) {
    for (const scenario of phaseOne.workingPlan.scenarios) {
      for (const instruction of scenario.cleanupInstructions) {
        try {
          if (await adapter.isOwnedFixtureCreated({ instruction, manifest: phaseOne.workingPlan.manifest })) {
            cleanupReceipts.push(await adapter.cleanupInstruction({ instruction, manifest: phaseOne.workingPlan.manifest }));
          }
        } catch (error) {
          cleanupFailures.push(error);
        }
      }
    }
  }
  for (const created of phaseOne.authClosureTargets) {
    try {
      authClosureReceipts.push(await adapter.closeAuthUser({
        persona: created.persona,
        actualUserId: created.actualUserId,
        marker: created.marker,
      }));
    } catch (error) {
      cleanupFailures.push(error);
    }
  }
  try {
    residue = await adapter.readUnexpectedResidue({ manifest: phaseOne.workingPlan.manifest });
    assertNoUnexpectedResidue(residue);
  } catch (error) {
    cleanupFailures.push(error);
  }

  if (phaseOne.outcome === "error") {
    const stageMessage = phaseOne.error instanceof Error ? phaseOne.error.message : "committed-F execution failed";
    throw new Error(
      cleanupFailures.length > 0
        ? `${stageMessage}; cleanup/Auth reconciliation also failed.`
        : stageMessage,
    );
  }
  if (cleanupFailures.length > 0) {
    throw new Error("committed-F execution failed; cleanup/Auth reconciliation also failed.");
  }

  const result: CommittedFResult = Object.freeze({
    lane: "committed-f",
    runId: plan.runId,
    projectRef: plan.projectRef,
    resolvedManifest: phaseOne.workingPlan.manifest,
    callerAalProof: phaseOne.proofs,
    requestReceipts: phaseOne.receipts,
    scenarioReconciliations: phaseOne.reconciliations,
    f7Subchecks: phaseOne.f7Subchecks,
    cleanupReceipts: Object.freeze(cleanupReceipts),
    authClosureReceipts: Object.freeze(authClosureReceipts),
    retainedReferents: phaseOne.workingPlan.scenarios.flatMap((scenario) => scenario.retainedReferents),
    unexpectedResidueCount: residue.length,
    sanitizedDiagnostic: sanitizeCommittedFDiagnostic({
      lane: "committed-f",
      scenarios: phaseOne.reconciliations.map((item) => ({ id: item.scenarioId, passed: item.passed })),
    }),
  });
  assertCommittedFResult(phaseOne.workingPlan, result);
  return result;
}
