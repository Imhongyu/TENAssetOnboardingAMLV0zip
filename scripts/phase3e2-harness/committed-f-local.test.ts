import {
  bindCommittedFAuthUser,
  COMMITTED_F_BOOTSTRAP_FIRM_ID,
  COMMITTED_F_PERSONAS,
  createCommittedFManifest,
  createCommittedFPlan,
  createCommittedFPlanFromManifest,
  type CommittedFPlan,
  type CommittedFRequest,
  type RequestReceipt,
} from "./committed-f-contract";
import {
  assertBehavioralPersona,
  assertCallerAalProof,
  assertCommittedFEnvironment,
  assertCommittedFPlan,
  assertCommittedFResult,
  assertNoUnexpectedResidue,
  reconcileCommittedFScenario,
  sanitizeCommittedFDiagnostic,
} from "./committed-f-validator";
import {
  assertRequestSession,
  assertR2OnlyProject,
  type CommittedFSession,
} from "./production-adapters";
import {
  REQUIRED_LANE2_SCENARIO_IDS,
  runCommittedFLocalMock,
  validateCommittedFLocalDryPlan,
} from "./live-acceptance";
import { assertTransactionallyPossibleTimeline, CONCURRENCY_PLAN } from "./concurrency-design";
import { deterministicUuid } from "./types";

let checks = 0;

function expect(condition: boolean, message: string): void {
  checks += 1;
  if (!condition) throw new Error(message);
}

async function expectThrows(
  action: () => unknown | Promise<unknown>,
  message: string,
): Promise<void> {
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
    manifest = bindCommittedFAuthUser(
      manifest,
      persona,
      deterministicUuid(runId, `runtime-auth:${persona}`),
    );
  }
  return createCommittedFPlanFromManifest(manifest);
}

function receiptFor(request: CommittedFRequest): RequestReceipt {
  if (request.expectedOutcome === "success") {
    return {
      requestId: request.requestId,
      statusClass: "2xx",
      returnedId: deterministicUuid("TASK44RECEIPT", request.requestId),
      returnedObject: true,
      attempts: 1,
      sanitizedBody: { id: "captured" },
    };
  }
  if (request.expectedOutcome === "empty-result") {
    return {
      requestId: request.requestId,
      statusClass: "2xx",
      returnedObject: false,
      attempts: 1,
      sanitizedBody: [],
    };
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
    payload: {
      actor_user_id: auditEvent.actorUserId,
      firm_id: auditEvent.firmId,
      entity_id: auditEvent.entityId,
    },
  }));
}

function sessionFor(
  plan: CommittedFPlan,
  persona: "admin" | "complianceOfficer" | "relationshipManager" | "viewer" | "effectiveRole" | "secondFirm",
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

async function run(): Promise<void> {
  const dry = createCommittedFPlan("TASK44DRY");
  validateCommittedFLocalDryPlan(dry);
  expect(dry.scenarios.length === 12, "Local dry plan does not include all F1–F12 scenarios.");
  await expectThrows(
    () => assertCommittedFPlan(dry),
    "A plan without runtime-bound Auth IDs was accepted for behavioral execution.",
  );

  const plan = boundPlan("TASK44BOUND");
  assertCommittedFPlan(plan);
  expect(
    plan.scenarios.map((scenario) => scenario.id).join(",") === "F1,F2,F3,F4,F5,F6,F7,F8,F9,F10,F11,F12",
    "Normative scenario order drifted.",
  );
  expect(
    REQUIRED_LANE2_SCENARIO_IDS.includes("F1")
      && REQUIRED_LANE2_SCENARIO_IDS.includes("F2")
      && REQUIRED_LANE2_SCENARIO_IDS.includes("G2")
      && !REQUIRED_LANE2_SCENARIO_IDS.includes("F3"),
    "Committed F scenarios re-entered the legacy G2 runner.",
  );
  expect(
    plan.manifest.auth.admin.actualUserId !== plan.manifest.fixtureIds.F1_CASE,
    "Runtime Auth user IDs were not separate from deterministic non-Auth fixture IDs.",
  );

  const f1 = plan.scenarios[0];
  expect(
    f1.requests[0].method === "PATCH"
      && f1.requests[0].endpoint.startsWith("/rest/v1/cases")
      && f1.requests[0].expectedOutcome === "denial",
    "F1 direct-DML denial definition drifted.",
  );
  const f2 = plan.scenarios[1];
  expect(
    f2.requests.length === 4
      && f2.requests[0].expectedStatus === "4xx"
      && f2.requests[1].expectedOutcome === "empty-result"
      && f2.requests[2].expectedOutcome === "success"
      && f2.requests[3].expectedOutcome === "empty-result",
    "F2 complete unauth/AAL1/AAL2/tenant matrix drifted.",
  );
  const f3 = plan.scenarios[2];
  const f4 = plan.scenarios[3];
  const f5 = plan.scenarios[4];
  const f6 = plan.scenarios[5];
  const f7 = plan.scenarios[6];
  const f8 = plan.scenarios[7];
  const f9 = plan.scenarios[8];
  const f10 = plan.scenarios[9];
  const f11 = plan.scenarios[10];
  const f12 = plan.scenarios[11];
  expect(f3.requests[0].endpoint.endsWith("fn_create_case") && f3.expectedAuditEvents[0].eventType === "CASE_CREATED", "F3 exact create contract drifted.");
  expect(f4.requests[0].endpoint.endsWith("fn_update_case_details") && f4.requests[1].expectedOutcome === "denial", "F4 exact update contract drifted.");
  expect(f5.requests.length === 2 && f5.expectedAuditEvents.length === 2, "F5 no longer contains both privacy actions.");
  expect(
    f5.expectedAuditEvents.every((event) => event.forbiddenValueTokens.length === 2),
    "F5 audit privacy sentinels are not explicit.",
  );
  expect(f6.requests[0].endpoint.endsWith("fn_transition_case_workflow_status"), "F6 transition contract drifted.");
  expect(
    f7.requests.length === 5
      && new Set(f7.requests.map((request) => request.requestId)).size === 5
      && f7.requests[0].callerPersona === "effectiveRole"
      && f7.requests[4].callerPersona === "admin",
    "F7 does not preserve five individual subchecks.",
  );
  expect(
    f8.requests[0].endpoint.endsWith("fn_create_cpi_assessment")
      && !f8.purpose.toLowerCase().includes("supersession"),
    "F8 does not use assessment creation.",
  );
  expect(f9.requests[0].payload.p_source_type === "DOCUMENT", "F9 document-link contract drifted.");
  expect(f10.requests[0].payload.p_source_type === "KYC_FACT", "F10 KYC_FACT-link contract drifted.");
  expect(f11.requests[0].payload.p_source_type === "PI_EVIDENCE", "F11 PI_EVIDENCE-link contract drifted.");
  expect(
    f12.requests.length === 3
      && f12.requests[0].expectedOutcome === "denial"
      && f12.requests[1].endpoint.endsWith("fn_remove_cpi_evidence_link")
      && f12.requests[2].expectedOutcome === "success",
    "F12 duplicate/remove/relink contract drifted.",
  );

  for (const scenario of plan.scenarios) {
    const reconciliation = reconcileCommittedFScenario(
      scenario,
      scenario.requests.map(receiptFor),
      {
        actualMutations: scenario.expectedMutations,
        actualAuditEvents: payloadsFor(scenario),
        actualSecurityEventCount: 0,
      },
    );
    expect(reconciliation.passed, `${scenario.id} did not reconcile in the local success fake.`);
  }

  const f3Success = f3.requests[0];
  const f3Session = sessionFor(plan, "admin", "aal2");
  assertRequestSession(f3Success, f3Session, plan.manifest);
  await expectThrows(
    () => assertRequestSession(f3Success, sessionFor(plan, "viewer", "aal2"), plan.manifest),
    "Wrong persona reached the behavioral request boundary.",
  );
  await expectThrows(
    () => assertRequestSession(f3Success, sessionFor(plan, "admin", "aal1"), plan.manifest),
    "Wrong AAL reached the behavioral request boundary.",
  );
  await expectThrows(
    () => assertRequestSession(f3Success, sessionFor(plan, "admin", "aal2", "firm-b"), plan.manifest),
    "Wrong tenant relation reached the behavioral request boundary.",
  );
  await expectThrows(
    () => assertBehavioralPersona("admin", "service-role"),
    "Service-role behavioral impersonation was accepted.",
  );
  assertCallerAalProof({
    requestId: "F3-admin-create",
    persona: "admin",
    userId: plan.manifest.auth.admin.actualUserId,
    firm: "firm-a",
    aal: "aal2",
    sessionOrigin: "post-mfa",
    genuineUserSession: true,
  }, plan.manifest);
  await expectThrows(
    () => assertCallerAalProof({
      requestId: "F3-admin-create",
      persona: "admin",
      userId: plan.manifest.auth.admin.actualUserId,
      firm: "firm-a",
      aal: "aal2",
      sessionOrigin: "pre-mfa",
      genuineUserSession: true,
    }, plan.manifest),
    "Invalid AAL2 origin was accepted.",
  );

  const f4Receipts = f4.requests.map(receiptFor);
  const unexpectedMutation = reconcileCommittedFScenario(f4, f4Receipts, {
    actualMutations: [...f4.expectedMutations, { ...f4.expectedMutations[0], column: "status" }],
    actualAuditEvents: payloadsFor(f4),
    actualSecurityEventCount: 0,
  });
  expect(!unexpectedMutation.passed && unexpectedMutation.unexpectedBusinessDeltaCount === 1, "Unexpected business mutation was accepted.");
  const missingMutation = reconcileCommittedFScenario(f4, f4Receipts, {
    actualMutations: [],
    actualAuditEvents: payloadsFor(f4),
    actualSecurityEventCount: 0,
  });
  expect(!missingMutation.passed && missingMutation.missingMutationCount === 1, "Missing business mutation was accepted.");
  const wrongAuditCount = reconcileCommittedFScenario(f4, f4Receipts, {
    actualMutations: f4.expectedMutations,
    actualAuditEvents: [...payloadsFor(f4), payloadsFor(f4)[0]],
    actualSecurityEventCount: 0,
  });
  expect(!wrongAuditCount.passed && wrongAuditCount.unexpectedAuditEventCount === 1, "Wrong audit count was accepted.");
  const missingAuditPaths = reconcileCommittedFScenario(f4, f4Receipts, {
    actualMutations: f4.expectedMutations,
    actualAuditEvents: [{ ...payloadsFor(f4)[0], payload: {} }],
    actualSecurityEventCount: 0,
  });
  expect(
    !missingAuditPaths.passed && missingAuditPaths.missingAuditPayloadPathCount === 3,
    "Missing required audit payload paths were accepted.",
  );
  const privacyLeak = reconcileCommittedFScenario(f5, f5.requests.map(receiptFor), {
    actualMutations: f5.expectedMutations,
    actualAuditEvents: [{
      ...payloadsFor(f5)[0],
      payload: { nested: { forbidden: `${plan.marker}_F5_CASE_NOTE` } },
    }, payloadsFor(f5)[1]],
    actualSecurityEventCount: 0,
  });
  expect(!privacyLeak.passed && privacyLeak.privacyLeakCount === 1, "Structured audit privacy leak was accepted.");
  const unexpectedSecurity = reconcileCommittedFScenario(f6, f6.requests.map(receiptFor), {
    actualMutations: f6.expectedMutations,
    actualAuditEvents: payloadsFor(f6),
    actualSecurityEventCount: 1,
  });
  expect(!unexpectedSecurity.passed && unexpectedSecurity.unexpectedSecurityEventCount === 1, "Unexpected security event was accepted.");

  const unknownReferentPlan = {
    ...plan,
    scenarios: plan.scenarios.map((scenario) => scenario.id === "F3"
      ? { ...scenario, retainedReferents: [{ ...scenario.retainedReferents[0], sourceScenario: "F4" as const }] }
      : scenario),
  } as CommittedFPlan;
  await expectThrows(
    () => assertCommittedFPlan(unknownReferentPlan),
    "Unknown retained referent was accepted.",
  );
  const cleanupOwnershipPlan = {
    ...plan,
    scenarios: plan.scenarios.map((scenario) => scenario.id === "F4"
      ? { ...scenario, cleanupInstructions: [{ ...scenario.cleanupInstructions[0], ownerProof: "marker only" }] }
      : scenario),
  } as CommittedFPlan;
  await expectThrows(
    () => assertCommittedFPlan(cleanupOwnershipPlan),
    "Cleanup ownership ambiguity was accepted.",
  );
  await expectThrows(
    () => assertNoUnexpectedResidue([{ table: "cases", id: plan.manifest.fixtureIds.F4_CASE }]),
    "Unexpected residue was accepted.",
  );
  assertNoUnexpectedResidue([]);

  assertCommittedFEnvironment("mponcjvkshoohlilgjcz", "https://mponcjvkshoohlilgjcz.supabase.co");
  await expectThrows(
    () => assertCommittedFEnvironment("vwfrvxjiaoqhjaerbwau", "https://vwfrvxjiaoqhjaerbwau.supabase.co"),
    "Main POC identity was accepted.",
  );
  await expectThrows(
    () => assertCommittedFEnvironment("tllpcjwhqmvfkietzghq", "https://tllpcjwhqmvfkietzghq.supabase.co"),
    "Old disposable identity was accepted.",
  );
  await expectThrows(
    () => assertR2OnlyProject("mponcjvkshoohlilgjcz", "https://generic.supabase.co"),
    "Generic fallback URL was accepted.",
  );
  await expectThrows(
    () => assertCommittedFEnvironment("mponcjvkshoohlilgjcz", "https://mponcjvkshoohlilgjcz.example.com"),
    "Non-canonical R2 hostname was accepted.",
  );
  await expectThrows(
    () => assertCommittedFPlan({ ...plan, migration023Sha256: "0".repeat(64) } as unknown as CommittedFPlan),
    "Non-canonical Migration 023 hash was accepted.",
  );
  const bootstrapPlan = {
    ...plan,
    manifest: {
      ...plan.manifest,
      fixtureIds: { ...plan.manifest.fixtureIds, F1_CASE: COMMITTED_F_BOOTSTRAP_FIRM_ID },
    },
  } as CommittedFPlan;
  await expectThrows(
    () => assertCommittedFPlan(bootstrapPlan),
    "Bootstrap firm was accepted as a mutable run fixture.",
  );

  const sanitized = sanitizeCommittedFDiagnostic({
    password: "local-secret",
    access_token: "local-token",
    nested: { authorization: "Bearer local-session" },
  });
  expect(!sanitized.includes("local-secret") && !sanitized.includes("local-token"), "Structural secret redaction failed.");

  const g1 = CONCURRENCY_PLAN.find((scenario) => scenario.id === "G1");
  const g2 = CONCURRENCY_PLAN.find((scenario) => scenario.id === "G2");
  if (!g1 || !g2) throw new Error("G1/G2 regression fixtures are unavailable.");
  assertTransactionallyPossibleTimeline(g1);
  assertTransactionallyPossibleTimeline(g2);
  expect(g1.lane === "rollback-isolated" && g2.lane === "bounded-committed-concurrency", "G1/G2 lane semantics drifted.");

  const executed = await runCommittedFLocalMock(plan, {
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
      return {
        actualMutations: scenario.expectedMutations,
        actualAuditEvents: payloadsFor(scenario),
        actualSecurityEventCount: 0,
      };
    },
    async readF7SubcheckObservation(request) {
      const index = f7.requests.findIndex((item) => item.requestId === request.requestId);
      const capturedId = deterministicUuid("TASK44RECEIPT", request.requestId);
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
          : instruction.allowedOperation === "retain-until-disposal"
            ? "retained-for-disposal"
            : "not-mutate",
        postconditionSatisfied: true,
      };
    },
    async closeAuthUser({ persona }) {
      return {
        persona,
        actualUserId: plan.manifest.auth[persona].actualUserId as string,
        ownershipVerified: true,
        deleted: true,
      };
    },
    async readUnexpectedResidue() {
      return [];
    },
  });
  assertCommittedFResult(plan, executed);
  expect(
    executed.requestReceipts.length === plan.scenarios.flatMap((scenario) => scenario.requests).length,
    "Committed-F executor did not retain every request receipt.",
  );

  let preflightCleanupCalls = 0;
  let preflightClosureCalls = 0;
  await expectThrows(
    () => runCommittedFLocalMock(plan, {
      async bootstrapCommittedF({ manifest }) {
        return { manifest, fixtureGraphProvisioned: true };
      },
      async preflightCommittedF() {
        return {
          projectRef: plan.projectRef,
          projectUrl: "https://mponcjvkshoohlilgjcz.example.com",
          migration023Sha256: plan.migration023Sha256,
          migration024Absent: true,
        };
      },
      async createUserSession() { throw new Error("must not create a session after preflight failure"); },
      async executeRequest() { throw new Error("must not execute after preflight failure"); },
      async readScenarioObservation() { throw new Error("must not observe after preflight failure"); },
      async readF7SubcheckObservation() { throw new Error("must not observe after preflight failure"); },
      async isOwnedFixtureCreated() { return false; },
      async cleanupInstruction({ instruction }) {
        preflightCleanupCalls += 1;
        return {
          class: instruction.class,
          table: instruction.table,
          id: instruction.id,
          ownershipVerified: true,
          action: instruction.allowedOperation === "delete-exact" ? "deleted-exact" : "retained-for-disposal",
          postconditionSatisfied: true,
        };
      },
      async closeAuthUser({ persona }) {
        preflightClosureCalls += 1;
        return {
          persona,
          actualUserId: plan.manifest.auth[persona].actualUserId as string,
          ownershipVerified: true,
          deleted: true,
        };
      },
      async readUnexpectedResidue() { return []; },
    }),
    "Rejected R2 preflight did not fail closed.",
  );
  expect(
    preflightCleanupCalls === 0 && preflightClosureCalls === 0,
    "Rejected preflight attempted to compensate resources that were never created.",
  );

  let requestCleanupCalls = 0;
  let requestClosureCalls = 0;
  await expectThrows(
    () => runCommittedFLocalMock(plan, {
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
      async createUserSession({ persona, aal }) { return sessionFor(plan, persona, aal); },
      async executeRequest() { throw new Error("synthetic request failure"); },
      async readScenarioObservation() { throw new Error("must not observe after request failure"); },
      async readF7SubcheckObservation() { throw new Error("must not observe after request failure"); },
      async isOwnedFixtureCreated() { return false; },
      async cleanupInstruction({ instruction }) {
        requestCleanupCalls += 1;
        return {
          class: instruction.class,
          table: instruction.table,
          id: instruction.id,
          ownershipVerified: true,
          action: instruction.allowedOperation === "delete-exact" ? "deleted-exact" : "retained-for-disposal",
          postconditionSatisfied: true,
        };
      },
      async closeAuthUser({ persona }) {
        requestClosureCalls += 1;
        return {
          persona,
          actualUserId: plan.manifest.auth[persona].actualUserId as string,
          ownershipVerified: true,
          deleted: true,
        };
      },
      async readUnexpectedResidue() { return []; },
    }),
    "Rejected behavioral request did not fail closed.",
  );
  expect(
    requestCleanupCalls === 0 && requestClosureCalls === 1,
    "Request failure did not compensate only the created caller session.",
  );

  console.log(`Phase 3E-2 Task 44 committed-F local tests: ${checks} / ${checks} PASS`);
  console.log("Live connectivity: not attempted");
}

run().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});