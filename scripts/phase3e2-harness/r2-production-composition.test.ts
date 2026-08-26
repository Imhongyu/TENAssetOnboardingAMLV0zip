import {
  COMMITTED_F_PERSONAS,
  bindCommittedFAuthUser,
  createCommittedFManifest,
  createCommittedFPlanFromManifest,
  type CommittedFManifest,
  type CommittedFPlan,
  type CommittedFRequest,
  type CommittedFScenario,
  type ExpectedAuditEvent,
  type RequestReceipt,
} from "./committed-f-contract";
import { executeCommittedFPlan } from "./committed-f-executor";
import {
  LIVE_EXECUTION_ENABLEMENT,
  REVIEWED_RUNTIME_FLAG,
  REQUIRED_LANE2_SCENARIO_IDS,
  runLane2Acceptance,
} from "./live-acceptance";
import type {
  BindingProof,
  CommittedFAdapterBundle,
  CommittedFOperationResult,
  CommittedFSession,
} from "./production-adapters";
import {
  composeR2CommittedFExecutionAdapter,
  createDormantR2ProductionAdapterBundle,
  type R2ProductionExecutionSupport,
} from "./r2-production-adapter-bundle";
import {
  createReviewedProductionLane2RuntimeFactory,
  InMemoryAuthLifecycle,
  runBoundAuthorization,
} from "./runtime-factory";
import { InMemoryExactFixtureStore } from "./fixture-provisioner";
import { InMemoryScenarioIo } from "./scenario-executor";
import { InMemoryCatalogCleanupIo } from "./cleanup-adapter";
import { deterministicUuid, MIGRATION_023_SHA256 } from "./types";

let checks = 0;
function expect(value: boolean, message: string): void {
  checks += 1;
  if (!value) throw new Error(message);
}
async function rejects(action: () => Promise<unknown>, message: string): Promise<void> {
  try { await action(); } catch { checks += 1; return; }
  throw new Error(message);
}

function receipt(plan: CommittedFPlan, request: CommittedFRequest): RequestReceipt {
  if (request.expectedOutcome === "success") {
    return {
      requestId: request.requestId, statusClass: "2xx", returnedObject: true, attempts: 1,
      returnedId: deterministicUuid(plan.runId, `production:${request.requestId}`),
      sanitizedBody: { id: "captured" },
    };
  }
  if (request.expectedOutcome === "empty-result") {
    return { requestId: request.requestId, statusClass: "2xx", returnedObject: false, attempts: 1, sanitizedBody: [] };
  }
  return {
    requestId: request.requestId, statusClass: "4xx", normalizedClass: "AUTHORIZATION_OR_VALIDATION",
    returnedObject: false, attempts: 1, sanitizedBody: { code: "redacted" },
  };
}
function audits(events: readonly ExpectedAuditEvent[]) {
  return events.map((event) => ({
    eventType: event.eventType,
    actorUserId: event.actorUserId as string,
    firmId: event.firmId,
    ...(event.caseId ? { caseId: event.caseId } : {}),
    entityType: event.entityType,
    entityId: event.entityId,
    payload: { actor_user_id: event.actorUserId, firm_id: event.firmId, entity_id: event.entityId },
  }));
}

class FakeR2Ports {
  private plan: CommittedFPlan | undefined;
  private requestIndex = 0;
  readonly behavioralCalls: string[] = [];
  readonly created = new Map<string, string>();
  readonly deleted = new Set<string>();
  readonly mode = { network: 0, adminBehavioral: 0, serviceRoleFallback: 0, directDbFallback: 0 };

  private next(): CommittedFOperationResult {
    const plan = this.plan;
    if (!plan) throw new Error("Fake production request arrived before bootstrap.");
    const request = plan.scenarios.flatMap((scenario) => scenario.requests)[this.requestIndex++];
    if (!request) throw new Error("Fake production received an extra behavioral call.");
    return { receipt: receipt(plan, request), mutations: [], auditEvents: [], securityEventCount: 0 };
  }

  readonly auth = {
    createSyntheticUser: async (request: { persona: string; email: string; marker: string }) => {
      const id = deterministicUuid(request.marker, `r2-auth:${request.persona}`);
      this.created.set(request.persona, id);
      return { actualUserId: id };
    },
    readSyntheticUserBinding: async (request: { actualUserId: string; marker: string; persona: string }): Promise<BindingProof> => ({
      actualUserId: request.actualUserId,
      email: `${request.marker.toLowerCase()}-${request.persona}@invalid.example`,
      persona: request.persona as keyof CommittedFManifest["auth"],
      marker: request.marker,
      firm: request.persona === "secondFirm" ? "firm-b" : "firm-a",
      profileId: `profile:${request.persona}`,
      primaryRole: "synthetic",
      additionalRoles: [],
    }),
    createAal1Session: async (request: { persona: keyof CommittedFManifest["auth"] }): Promise<CommittedFSession> => {
      const plan = this.plan;
      if (!plan) throw new Error("No manifest-bound session exists.");
      return {
        kind: "committed-f-user-session", userId: plan.manifest.auth[request.persona].actualUserId as string,
        persona: request.persona, marker: plan.marker, firm: request.persona === "secondFirm" ? "firm-b" : "firm-a",
        aal: "aal1", origin: "pre-mfa", clientKind: "user-session",
      };
    },
    upgradeToAal2: async (request: { persona: keyof CommittedFManifest["auth"]; session: CommittedFSession }): Promise<CommittedFSession> => ({
      ...request.session, aal: "aal2", origin: "post-mfa",
    }),
    deleteOwnedSyntheticUser: async (request: { actualUserId: string }) => {
      this.deleted.add(request.actualUserId);
      return { deleted: true as const };
    },
  };

  readonly behavioral = {
    patchCaseDirectDmlDenied: async () => { this.behavioralCalls.push("F1"); return this.next(); },
    readCaseProjection: async () => { this.behavioralCalls.push("F2"); return this.next(); },
    createCase: async () => { this.behavioralCalls.push("F3"); return this.next(); },
    updateCaseDetails: async () => { this.behavioralCalls.push("F4/F5"); return this.next(); },
    transitionCaseStatus: async () => { this.behavioralCalls.push("F6"); return this.next(); },
    setPiClassification: async () => { throw new Error("F contract does not dispatch classification directly."); },
    recordReadinessResponse: async () => { this.behavioralCalls.push("F7-2"); return this.next(); },
    manageDecisionMaker: async () => { this.behavioralCalls.push("F7-3"); return this.next(); },
    createCpiAssessment: async () => { this.behavioralCalls.push("F8"); return this.next(); },
    linkCpiEvidence: async () => { this.behavioralCalls.push("link"); return this.next(); },
    removeCpiEvidenceLink: async () => { this.behavioralCalls.push("unlink"); return this.next(); },
  };

  readonly evidence = {
    snapshotManifestState: async () => ({ scenarioId: "unused", capturedAt: "pre-state" as const, rows: [] }),
    readEventLedger: async () => ({ scenarioId: "unused", auditEvents: [], securityEventCount: 0 }),
  };
  readonly cleanup = {
    cleanupClassA: async (request: { targets: readonly { class: string; table: string; id: string }[] }) => ({
      receipts: request.targets.map((instruction) => ({
        instruction: instruction as never, ownershipVerified: true as const, affectedCount: 1 as const,
        postconditionSatisfied: true,
      })),
      unexpectedResidueCount: 0,
    }),
  };

  support(): R2ProductionExecutionSupport {
    return {
      bootstrapFixtureGraph: async ({ manifest }) => {
        let bound = manifest;
        for (const persona of COMMITTED_F_PERSONAS) {
          const id = bound.auth[persona].actualUserId;
          if (!id) throw new Error("Production bootstrap did not capture an Auth ID.");
          bound = bindCommittedFAuthUser(bound, persona, id);
        }
        if (COMMITTED_F_PERSONAS.some((persona) => !bound.auth[persona].actualUserId)) {
          throw new Error("Fake production bootstrap returned an unresolved Auth manifest.");
        }
        this.plan = createCommittedFPlanFromManifest(bound);
        return { manifest: bound, fixtureGraphProvisioned: true };
      },
      preflightCommittedF: async () => ({
        projectRef: "mponcjvkshoohlilgjcz",
        projectUrl: "https://mponcjvkshoohlilgjcz.supabase.co",
        migration023Sha256: MIGRATION_023_SHA256,
        migration024Absent: true,
      }),
      readScenarioObservation: async (scenario) => ({
        actualMutations: scenario.expectedMutations,
        actualAuditEvents: audits(scenario.expectedAuditEvents),
        actualSecurityEventCount: 0,
      }),
      readF7SubcheckObservation: async (request) => {
        const plan = this.plan!;
        const scenario = plan.scenarios.find((item) => item.id === "F7")!;
        const index = scenario.requests.findIndex((item) => item.requestId === request.requestId);
        const generatedId = deterministicUuid(plan.runId, `production:${request.requestId}`);
        if (index === 0) {
          const event = scenario.expectedAuditEvents[0];
          return {
            actualMutations: [{ ...scenario.expectedMutations[0], rowId: generatedId }],
            actualAuditEvents: [{ ...audits([event])[0], entityId: generatedId,
              payload: { actor_user_id: event.actorUserId, firm_id: event.firmId, entity_id: generatedId } }],
            actualSecurityEventCount: 0,
          };
        }
        return {
          actualMutations: index === 4 ? [scenario.expectedMutations[1]] : [],
          actualAuditEvents: index === 4 ? [audits([scenario.expectedAuditEvents[1]])[0]] : [],
          actualSecurityEventCount: 0,
        };
      },
      isOwnedFixtureCreated: async () => true,
      readUnexpectedResidue: async () => [],
    };
  }
}

function bundleFor(ports: FakeR2Ports, behavioral = ports.behavioral) {
  return createDormantR2ProductionAdapterBundle({
    projectRef: "mponcjvkshoohlilgjcz",
    projectUrl: "https://mponcjvkshoohlilgjcz.supabase.co",
    credentials: { adminKeyPresent: true, databaseUrlPresent: true, acceptancePasswordPresent: true },
    auth: ports.auth,
    behavioral,
    evidence: ports.evidence,
    cleanup: ports.cleanup,
  });
}

function expectAllCreatedUsersClosed(ports: FakeR2Ports, message: string): void {
  expect(
    ports.created.size === COMMITTED_F_PERSONAS.length
      && [...ports.created.values()].every((actualUserId) => ports.deleted.has(actualUserId)),
    message,
  );
}

async function run(): Promise<void> {
  const ports = new FakeR2Ports();
  const bundle = bundleFor(ports);
  const plan = createCommittedFPlanFromManifest(createCommittedFManifest("TASK46R1COMPOSE"));
  const result = await executeCommittedFPlan(plan, composeR2CommittedFExecutionAdapter(bundle, ports.support()));
  expect(result.scenarioReconciliations.every((item) => item.passed), "Mocked production did not reconcile F1-F12.");
  expect(result.f7Subchecks.length === 5 && result.f7Subchecks.every((item) => item.passed), "F7 subchecks were not independently reconciled.");
  expect(ports.created.size === COMMITTED_F_PERSONAS.length, "Production Auth bootstrap did not create every owned user.");
  expect(ports.deleted.size === COMMITTED_F_PERSONAS.length, "Production Auth closure did not delete every owned user.");
  expect(ports.behavioralCalls.length === result.requestReceipts.length, "Typed production dispatch omitted or duplicated a request.");
  expect(ports.mode.network === 0 && ports.mode.adminBehavioral === 0 && ports.mode.serviceRoleFallback === 0 && ports.mode.directDbFallback === 0,
    "Mocked production composition used an elevated or remote fallback.");

  const normalPorts = new FakeR2Ports();
  const normalBundle = bundleFor(normalPorts);
  const normalAuth = new InMemoryAuthLifecycle();
  const normalFixtureStore = new InMemoryExactFixtureStore();
  const normalScenarioIo = new InMemoryScenarioIo();
  const normalCatalog = new InMemoryCatalogCleanupIo(normalFixtureStore);
  const reviewedFactory = createReviewedProductionLane2RuntimeFactory({
    createAuthAdapters: (persona, context) => normalAuth.createAdapters(persona, context),
    createAal1Session: (persona, context) => normalAuth.createAal1Session(persona, context),
    createAal2Session: (persona, session, context) => normalAuth.createAal2Session(persona, session, context),
    preflight: async () => ({
      migrationSha256: MIGRATION_023_SHA256,
      migration023Applied: true,
      migration024Absent: true,
      fixtureIdsAbsent: true,
      lane2Ready: true,
    }),
    fixtureStore: normalFixtureStore,
    scenarioIo: normalScenarioIo,
    g2Io: normalScenarioIo,
    cleanupCatalog: normalCatalog,
    authClosure: normalAuth,
    createCommittedFExecutionAdapter: () =>
      composeR2CommittedFExecutionAdapter(normalBundle, normalPorts.support()),
  });
  const normal = await runLane2Acceptance(
    ["--lane2", "--confirm-live-acceptance", REVIEWED_RUNTIME_FLAG],
    {
      NODE_ENV: "test",
      PHASE3E2_HARNESS_EXECUTE: LIVE_EXECUTION_ENABLEMENT,
      PHASE3E2_HARNESS_LIVE_AUTHORIZATION: runBoundAuthorization("TASK46R1NORMAL"),
      SUPABASE_URL: "https://synthetic.invalid.example",
      SUPABASE_ANON_KEY: "synthetic-anon-key",
      SUPABASE_SERVICE_ROLE_KEY: "synthetic-service-role-key",
      PHASE3E2_DATABASE_URL: "postgresql://synthetic.invalid.example/database",
    },
    {
      runIdFactory: () => "TASK46R1NORMAL",
      createRuntime: reviewedFactory,
    },
  );
  expect(normal.classification === "PASS", `Normal Lane 2 did not aggregate composed production F: ${normal.message}`);
  expect(normal.scenarioCounts.scheduled === REQUIRED_LANE2_SCENARIO_IDS.length + 12,
    "Normal Lane 2 did not schedule its frozen G1/G2 scope and all F1-F12.");
  expect(normalPorts.mode.network === 0, "Normal mocked-production runner made a network attempt.");

  const bootstrapFailurePorts = new FakeR2Ports();
  const bootstrapFailureSupport = bootstrapFailurePorts.support();
  await rejects(
    () => executeCommittedFPlan(
      plan,
      composeR2CommittedFExecutionAdapter(bundleFor(bootstrapFailurePorts), {
        ...bootstrapFailureSupport,
        bootstrapFixtureGraph: async () => { throw new Error("injected fixture bootstrap failure"); },
      }),
    ),
    "Fixture bootstrap failure was not propagated.",
  );
  expectAllCreatedUsersClosed(bootstrapFailurePorts, "Fixture bootstrap failure leaked created synthetic Auth users.");

  const preflightFailurePorts = new FakeR2Ports();
  const preflightFailureSupport = preflightFailurePorts.support();
  await rejects(
    () => executeCommittedFPlan(
      plan,
      composeR2CommittedFExecutionAdapter(bundleFor(preflightFailurePorts), {
        ...preflightFailureSupport,
        preflightCommittedF: async () => { throw new Error("injected preflight failure"); },
      }),
    ),
    "Preflight failure was not propagated.",
  );
  expectAllCreatedUsersClosed(preflightFailurePorts, "Preflight failure leaked created synthetic Auth users.");

  const requestFailurePorts = new FakeR2Ports();
  await rejects(
    () => executeCommittedFPlan(
      plan,
      composeR2CommittedFExecutionAdapter(
        bundleFor(requestFailurePorts, {
          ...requestFailurePorts.behavioral,
          patchCaseDirectDmlDenied: async () => { throw new Error("injected early request failure"); },
        }),
        requestFailurePorts.support(),
      ),
    ),
    "Early request failure was not propagated.",
  );
  expectAllCreatedUsersClosed(requestFailurePorts, "Early request failure leaked not-yet-sessioned synthetic Auth users.");

  const unknownPorts = new FakeR2Ports();
  const unknownAdapter = composeR2CommittedFExecutionAdapter(bundleFor(unknownPorts), unknownPorts.support());
  const unknownBootstrap = await unknownAdapter.bootstrapCommittedF({ manifest: plan.manifest });
  const unknownSession = await unknownAdapter.createUserSession({ persona: "viewer", aal: "aal2" });
  const unknownRequest = { ...plan.scenarios[0].requests[0], requestId: "UNKNOWN" } as CommittedFRequest;
  await rejects(
    () => unknownAdapter.executeRequest({
      scenario: plan.scenarios[0],
      request: unknownRequest,
      session: unknownSession,
    }),
    "Unknown request ID was not rejected.",
  );
  for (const persona of COMMITTED_F_PERSONAS) {
    await unknownAdapter.closeAuthUser({
      persona,
      actualUserId: unknownBootstrap.manifest.auth[persona].actualUserId as string,
      marker: unknownBootstrap.manifest.marker,
    });
  }
  expectAllCreatedUsersClosed(unknownPorts, "Direct unknown request test did not close its synthetic Auth users.");
  console.log(`Phase 3E-2 Task 46R1 production composition tests: ${checks} / ${checks} PASS`);
  console.log("Real network attempts: 0");
}

run().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });