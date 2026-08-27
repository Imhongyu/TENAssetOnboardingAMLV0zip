/**
 * Task #67 tests -- lifecycle ordering repair + access-revocation wiring.
 *
 * Uses the same full F1-F12 committed-F plan and fake per-request
 * receipt/session helpers as committed-f-local.test.ts (Task #44), since
 * `executeCommittedFPhaseOne` runs `assertCommittedFPlan` against the real
 * frozen scenario set. All I/O here is an in-memory fake; nothing in this
 * file performs network or database access.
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
import { deterministicUuid } from "./types";
import { executeTask57Lifecycle, type Task57LifecycleAdapters } from "./task67-lifecycle-orchestrator";
import type {
  AccessRevocationClosureReceipt,
  R2AccessRevocationTransport,
  R2RetainedEvidenceReader,
} from "./task67-access-revocation-contract";
import type { G2Io, G2Request } from "./scenario-executor";
import { R2_PRODUCTION_G_IO_BRAND } from "./r2-g-production-adapter";

let checks = 0;
function expect(condition: boolean, message: string): void {
  checks += 1;
  if (!condition) throw new Error(message);
}
async function expectThrows(action: () => unknown | Promise<unknown>, message: string): Promise<void> {
  try {
    await action();
  } catch {
    checks += 1;
    return;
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
      returnedId: deterministicUuid("TASK67RECEIPT", request.requestId),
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
      const capturedId = deterministicUuid("TASK67RECEIPT", request.requestId);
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
  // Carries the same production brand Task #54's own fake-but-branded test
  // transports use (r2-g-production-adapter.ts's no-fallback gate), so this
  // in-memory fake can pass `assertR2ProductionGIoBinding` in these tests.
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

async function run(): Promise<void> {
  const plan = boundPlan("TASK67BOUND");
  const f7 = plan.scenarios.find((scenario) => scenario.id === "F7");
  if (!f7) throw new Error("F7 fixture is unavailable.");

  // --- 1. Ordering: F, then G, then cleanup, then closure, then residue -----
  {
    let manifestBoundAt: number | null = null;
    const order: string[] = [];
    const { io: gIoAdapter, calls: gCalls } = fakeGIoAdapter("success");
    const retainedPersonas: CommittedFPersona[] = ["admin"];
    const { transport: accessRevocation, calls: revocationCalls } = fakeAccessRevocation();
    const execution = baseExecutionAdapter(plan, f7);
    const wrappedExecution: CommittedFExecutionAdapter = {
      ...execution,
      async executeRequest(request) {
        order.push("F");
        return execution.executeRequest(request);
      },
      async closeAuthUser(request) {
        order.push("closure:hard-delete");
        return execution.closeAuthUser(request);
      },
      async readUnexpectedResidue(request) {
        order.push("residue");
        return execution.readUnexpectedResidue(request);
      },
      async cleanupInstruction(request) {
        order.push("cleanup");
        return execution.cleanupInstruction(request);
      },
    };
    const adapters: Task57LifecycleAdapters = {
      execution: wrappedExecution,
      gIoAdapter: {
        [R2_PRODUCTION_G_IO_BRAND]: true as const,
        async executeG2(request: G2Request) {
          order.push("G");
          return gIoAdapter.executeG2(request);
        },
      } as unknown as G2Io,
      bindGManifest: () => { manifestBoundAt = order.length; },
      accessRevocation: {
        removeSyntheticMfaFactors: async (request) => { order.push(`closure:mfa:${request.persona}`); return accessRevocation.removeSyntheticMfaFactors(request); },
        revokeSyntheticUserSessions: (request) => accessRevocation.revokeSyntheticUserSessions(request),
        banSyntheticUser: (request) => accessRevocation.banSyntheticUser(request),
        verifyFutureSignInDenied: (request) => accessRevocation.verifyFutureSignInDenied(request),
        deactivateSyntheticProfile: (request) => accessRevocation.deactivateSyntheticProfile(request),
      },
      retainedEvidence: evidenceReader(retainedPersonas),
    };
    const result = await executeTask57Lifecycle(plan, adapters, { marker: plan.marker } as unknown as G2Request);
    expect(result.fOutcome === "success" && result.gOutcome === "success", "Lifecycle did not report success for a clean run.");
    expect(gCalls.length === 1, "G2 dispatch was not called exactly once.");
    expect(manifestBoundAt !== null, "bindGManifest was never called.");
    expect(order[0] === "F", "F did not run first.");
    const gIndex = order.indexOf("G");
    const firstCleanupIndex = order.indexOf("cleanup");
    const firstClosureIndex = order.findIndex((item) => item.startsWith("closure"));
    const residueIndex = order.indexOf("residue");
    expect(gIndex > 0 && gIndex < firstCleanupIndex, "G did not run strictly between F and cleanup.");
    expect(firstCleanupIndex < firstClosureIndex, "Cleanup did not run strictly before Auth closure.");
    expect(firstClosureIndex < residueIndex, "Auth closure did not run strictly before the final residue read.");
    expect(
      result.retainedIdentities.length === 1 && result.retainedIdentities[0].persona === "admin",
      "Retained-identity reconciliation did not flag the persona with retained evidence.",
    );
    expect(
      revocationCalls.filter((call) => call.endsWith(":admin")).length === 5,
      "Access-revocation did not invoke all five mechanisms for the retained persona.",
    );
    const banIndex = revocationCalls.findIndex((call) => call === "ban:admin");
    const futureSignInIndex = revocationCalls.findIndex((call) => call === "future-signin:admin");
    const deactivateIndex = revocationCalls.findIndex((call) => call === "deactivate:admin");
    expect(
      banIndex >= 0 && banIndex < futureSignInIndex && futureSignInIndex < deactivateIndex,
      "Future-sign-in denial proof did not run strictly between ban and profile deactivation.",
    );
    const adminReceipt = result.closureReceipts.find((receipt) => receipt.persona === "admin");
    expect(!!adminReceipt && adminReceipt.action === "access-revoked", "Retained persona was not access-revoked.");
    const otherReceipts = result.closureReceipts.filter((receipt) => receipt.persona !== "admin");
    expect(
      otherReceipts.every((receipt) => receipt.action === "hard-deleted"),
      "Non-evidence personas were not hard-deleted.",
    );
    expect(result.unexpectedResidueCount === 0, "Unexpected residue was reported for a clean run.");
  }

  // --- 2. All personas hard-deleted when nobody has retained evidence ------
  {
    const { io: gIoAdapter } = fakeGIoAdapter("success");
    const { transport: accessRevocation, calls } = fakeAccessRevocation();
    const adapters: Task57LifecycleAdapters = {
      execution: baseExecutionAdapter(plan, f7),
      gIoAdapter,
      bindGManifest: () => {},
      accessRevocation,
      retainedEvidence: evidenceReader([]),
    };
    const result = await executeTask57Lifecycle(plan, adapters, { marker: plan.marker } as unknown as G2Request);
    expect(calls.length === 0, "Access-revocation was invoked despite no retained evidence anywhere.");
    expect(
      result.closureReceipts.every((receipt) => receipt.action === "hard-deleted"),
      "A persona was access-revoked despite no retained evidence.",
    );
    expect(result.retainedIdentities.length === 0, "Retained-identity list was non-empty with no retained evidence.");
  }

  // --- 3. Fail-closed: G failure still runs cleanup/closure/residue, then throws
  {
    const { io: gIoAdapter } = fakeGIoAdapter("error");
    const { transport: accessRevocation, calls } = fakeAccessRevocation();
    const adapters: Task57LifecycleAdapters = {
      execution: baseExecutionAdapter(plan, f7),
      gIoAdapter,
      bindGManifest: () => {},
      accessRevocation,
      retainedEvidence: evidenceReader(["admin"]),
    };
    await expectThrows(
      () => executeTask57Lifecycle(plan, adapters, { marker: plan.marker } as unknown as G2Request),
      "Lifecycle did not throw when G1/G2 dispatch failed.",
    );
    expect(calls.filter((call) => call.endsWith(":admin")).length === 5, "Closure safety net did not still run after a G failure.");
  }

  // --- 4. Fail-closed: F failure still runs closure using phase-one's own
  //         best-effort targets, then throws -------------------------------
  {
    const execution = baseExecutionAdapter(plan, f7);
    let requestCount = 0;
    const failingExecution: CommittedFExecutionAdapter = {
      ...execution,
      async executeRequest(request) {
        requestCount += 1;
        if (requestCount > 3) throw new Error("synthetic F-stage failure");
        return execution.executeRequest(request);
      },
    };
    const { io: gIoAdapter, calls: gCalls } = fakeGIoAdapter("success");
    const adapters: Task57LifecycleAdapters = {
      execution: failingExecution,
      gIoAdapter,
      bindGManifest: () => {},
      accessRevocation: fakeAccessRevocation().transport,
      retainedEvidence: evidenceReader([]),
    };
    await expectThrows(
      () => executeTask57Lifecycle(plan, adapters, { marker: plan.marker } as unknown as G2Request),
      "Lifecycle did not throw when the F stage failed.",
    );
    expect(gCalls.length === 0, "G1/G2 was dispatched despite the F stage failing.");
  }

  // --- 5. Access-revocation receipt validator rejects a mistargeted receipt -
  {
    const { assertAccessRevocationClosureReceipt } = await import("./task67-access-revocation-contract");
    const target = { persona: "admin" as CommittedFPersona, actualUserId: "user-1" };
    const retained = {
      persona: "admin" as CommittedFPersona,
      actualUserId: "user-1",
      marker: "MARK",
      referencingEventIds: ["evt-1"],
      classification: "C" as const,
    };
    const wrongAction: AccessRevocationClosureReceipt = {
      persona: "admin",
      actualUserId: "user-1",
      ownershipVerified: true,
      action: "hard-deleted",
      hardDeleted: true,
    };
    let threw = false;
    try {
      assertAccessRevocationClosureReceipt(target, retained, wrongAction);
    } catch {
      threw = true;
    }
    expect(threw, "Validator accepted a hard-delete receipt for a persona with retained evidence.");
    checks += 1;
  }

  // --- 6. Task #76 fail-closed: ban reports success but the future-sign-in
  //         denial proof fails (i.e. the ban was not actually enforced) ----
  //         must fail the whole lifecycle closed, not silently continue. ---
  {
    const { io: gIoAdapter } = fakeGIoAdapter("success");
    const { transport: baseTransport, calls } = fakeAccessRevocation();
    const banNotEnforcedTransport: R2AccessRevocationTransport = {
      ...baseTransport,
      async verifyFutureSignInDenied(request) {
        calls.push(`future-signin:${request.persona}`);
        throw new Error("synthetic: banned identity could still sign in");
      },
    };
    const adapters: Task57LifecycleAdapters = {
      execution: baseExecutionAdapter(plan, f7),
      gIoAdapter,
      bindGManifest: () => {},
      accessRevocation: banNotEnforcedTransport,
      retainedEvidence: evidenceReader(["admin"]),
    };
    await expectThrows(
      () => executeTask57Lifecycle(plan, adapters, { marker: plan.marker } as unknown as G2Request),
      "Lifecycle did not fail closed when the post-ban future-sign-in denial proof failed.",
    );
    expect(
      calls.some((call) => call === "future-signin:admin"),
      "The future-sign-in denial proof was never attempted for the retained persona.",
    );
    expect(
      !calls.some((call) => call === "deactivate:admin"),
      "Profile deactivation ran even though the future-sign-in denial proof (which must precede it) failed.",
    );
  }

  console.log(`\nTask #67 lifecycle-orchestrator local check complete: ${checks} checks passed.\n`);
}

run().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
