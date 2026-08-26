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

export async function executeCommittedFPlan(
  plan: CommittedFPlan,
  adapter: CommittedFExecutionAdapter,
): Promise<CommittedFResult> {
  assertCommittedFPlan(plan, { requireBoundAuth: false });
  const sessions = new Map<string, CommittedFSession>();
  const sessionOwnedAuth = new Map<CommittedFPersona, CommittedFSession>();
  const proofs: CallerAalProof[] = [];
  const receipts: RequestReceipt[] = [];
  const reconciliations: ScenarioReconciliation[] = [];
  const f7Subchecks: CommittedFResult["f7Subchecks"][number][] = [];
  const cleanupReceipts: CommittedFCleanupReceipt[] = [];
  const authClosureReceipts: AuthClosureReceipt[] = [];
  let residue: readonly { readonly table: string; readonly id: string }[] = [];
  let stageFailure: unknown;
  const cleanupFailures: unknown[] = [];
  let workingPlan = plan;
  let preflightEstablished = false;
  let createdAuthUsers: readonly {
    readonly persona: CommittedFPersona;
    readonly actualUserId: string;
    readonly marker: string;
    readonly email: string;
  }[] = [];

  try {
    const bootstrap = await adapter.bootstrapCommittedF({ manifest: plan.manifest });
    if (bootstrap.fixtureGraphProvisioned !== true) {
      throw new Error("Committed-F fixture graph was not provisioned.");
    }
    workingPlan = createCommittedFPlanFromManifest(bootstrap.manifest);
    assertCommittedFPlan(workingPlan);
    createdAuthUsers = bootstrap.createdAuthUsers ?? [];
    const authClosureTargets = preflightEstablished
      ? COMMITTED_F_PERSONAS.map((persona) => ({
        persona,
        actualUserId: workingPlan.manifest.auth[persona].actualUserId as string,
        marker: workingPlan.manifest.auth[persona].marker,
        email: workingPlan.manifest.auth[persona].email,
      }))
      : createdAuthUsers;
    for (const created of authClosureTargets) {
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
  } catch (error) {
    stageFailure = error;
  } finally {
    if (preflightEstablished) {
      for (const scenario of workingPlan.scenarios) {
        for (const instruction of scenario.cleanupInstructions) {
          try {
            if (await adapter.isOwnedFixtureCreated({ instruction, manifest: workingPlan.manifest })) {
              cleanupReceipts.push(await adapter.cleanupInstruction({ instruction, manifest: workingPlan.manifest }));
            }
          } catch (error) {
            cleanupFailures.push(error);
          }
        }
      }
    }
    const authClosureTargets = createdAuthUsers.length > 0
      ? createdAuthUsers
      : preflightEstablished
        ? [...sessionOwnedAuth.values()].map((session) => ({
          persona: session.persona,
          actualUserId: session.userId,
          marker: session.marker,
          email: workingPlan.manifest.auth[session.persona].email,
        }))
        : [];
    for (const created of authClosureTargets) {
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
      residue = await adapter.readUnexpectedResidue({ manifest: workingPlan.manifest });
      assertNoUnexpectedResidue(residue);
    } catch (error) {
      cleanupFailures.push(error);
    }
  }
  if (stageFailure || cleanupFailures.length > 0) {
    const stageMessage = stageFailure instanceof Error ? stageFailure.message : "committed-F execution failed";
    throw new Error(
      cleanupFailures.length > 0
        ? `${stageMessage}; cleanup/Auth reconciliation also failed.`
        : stageMessage,
    );
  }
  const result: CommittedFResult = Object.freeze({
    lane: "committed-f",
    runId: plan.runId,
    projectRef: plan.projectRef,
    resolvedManifest: workingPlan.manifest,
    callerAalProof: Object.freeze(proofs),
    requestReceipts: Object.freeze(receipts),
    scenarioReconciliations: Object.freeze(reconciliations),
    f7Subchecks: Object.freeze(f7Subchecks),
    cleanupReceipts: Object.freeze(cleanupReceipts),
    authClosureReceipts: Object.freeze(authClosureReceipts),
    retainedReferents: workingPlan.scenarios.flatMap((scenario) => scenario.retainedReferents),
    unexpectedResidueCount: residue.length,
    sanitizedDiagnostic: sanitizeCommittedFDiagnostic({
      lane: "committed-f",
      scenarios: reconciliations.map((item) => ({ id: item.scenarioId, passed: item.passed })),
    }),
  });
  assertCommittedFResult(workingPlan, result);
  return result;
}