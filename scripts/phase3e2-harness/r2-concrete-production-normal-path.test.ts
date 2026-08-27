/**
 * Local-only literal production-factory seam test.  Every transport is a fake;
 * this test deliberately imports neither a Supabase client nor network code.
 */
import {
  COMMITTED_F_PERSONAS, bindCommittedFAuthUser, createCommittedFPlanFromManifest,
  type CommittedFManifest, type CommittedFPlan, type CommittedFRequest, type ExpectedAuditEvent,
} from "./committed-f-contract";
import { deterministicUuid, MIGRATION_023_SHA256 } from "./types";
import { composeR2CommittedFExecutionAdapter, type R2ProductionExecutionSupport } from "./r2-production-adapter-bundle";
import { createR2ConcreteProductionAdapterBundle, type R2ConcreteProductionAdapterConfiguration } from "./r2-concrete-production-adapter";
import { createReviewedProductionLane2RuntimeFactory, InMemoryAuthLifecycle, runBoundAuthorization } from "./runtime-factory";
import { InMemoryExactFixtureStore } from "./fixture-provisioner";
import { InMemoryScenarioIo } from "./scenario-executor";
import { InMemoryCatalogCleanupIo } from "./cleanup-adapter";
import { LIVE_EXECUTION_ENABLEMENT, REVIEWED_RUNTIME_FLAG, REQUIRED_LANE2_SCENARIO_IDS, runLane2Acceptance } from "./live-acceptance";
import type { BindingProof, CommittedFOperationResult } from "./production-adapters";

let checks = 0;
const expect = (ok: boolean, message: string): void => { checks += 1; if (!ok) throw new Error(message); };
const audit = (events: readonly ExpectedAuditEvent[]) => events.map((event) => ({
  eventType: event.eventType, actorUserId: event.actorUserId as string, firmId: event.firmId,
  ...(event.caseId ? { caseId: event.caseId } : {}), entityType: event.entityType, entityId: event.entityId,
  payload: { actor_user_id: event.actorUserId, firm_id: event.firmId, entity_id: event.entityId },
}));

class ConcretePorts {
  plan: CommittedFPlan | undefined;
  index = 0;
  readonly http: { url: string; method: string; authorization: string }[] = [];
  private readonly users = new Map<string, BindingProof>();
  private active: BindingProof | undefined;
  private aal: "aal1" | "aal2" = "aal1";
  private receipt(request: CommittedFRequest) {
    if (request.expectedOutcome === "success") return {
      requestId: request.requestId, statusClass: "2xx" as const, returnedObject: true, attempts: 1 as const,
      returnedId: deterministicUuid(this.plan!.runId, `http:${request.requestId}`), sanitizedBody: { id: "fake" },
    };
    if (request.expectedOutcome === "empty-result") return {
      requestId: request.requestId, statusClass: "2xx" as const, returnedObject: false, attempts: 1 as const, sanitizedBody: [],
    };
    return {
      requestId: request.requestId, statusClass: "4xx" as const, normalizedClass: "AUTHORIZATION_OR_VALIDATION" as const,
      returnedObject: false, attempts: 1 as const, sanitizedBody: { token: "must-redact" },
    };
  }
  private next(): CommittedFOperationResult {
    const request = this.plan?.scenarios.flatMap((s) => s.requests)[this.index++];
    if (!request) throw new Error("Unexpected concrete HTTP call.");
    return { receipt: this.receipt(request), mutations: [], auditEvents: [], securityEventCount: 0 };
  }
  configuration(): R2ConcreteProductionAdapterConfiguration {
    return {
      projectRef: "mponcjvkshoohlilgjcz", projectUrl: "https://mponcjvkshoohlilgjcz.supabase.co",
      auth: {
        passwordFor: () => "local-password",
        totpCode: () => "000000",
        admin: {
          createSyntheticUser: async (request) => {
            const actualUserId = deterministicUuid(request.marker, `auth:${request.persona}`);
            this.users.set(request.persona, {
              actualUserId, email: request.email, persona: request.persona, marker: request.marker,
              firm: request.persona === "secondFirm" ? "firm-b" : "firm-a", profileId: `profile-${request.persona}`,
              primaryRole: "FAKE", additionalRoles: [],
            });
            return { actualUserId };
          },
          readSyntheticUserCreationRecord: async (request) => {
            const proof = this.users.get(request.persona);
            if (!proof || proof.actualUserId !== request.actualUserId || proof.marker !== request.marker) throw new Error("unowned");
            return { actualUserId: proof.actualUserId, email: proof.email, persona: proof.persona, marker: proof.marker };
          },
          readSyntheticUserBinding: async (request) => {
            const proof = this.users.get(request.persona);
            if (!proof || proof.actualUserId !== request.actualUserId || proof.marker !== request.marker) throw new Error("unowned");
            return proof;
          },
          deleteOwnedSyntheticUser: async (request) => {
            const proof = this.users.get(request.persona);
            if (!proof || proof.actualUserId !== request.actualUserId) throw new Error("unowned");
            this.users.delete(request.persona); return { deleted: true as const };
          },
        },
        openUserSession: () => {
          let active: BindingProof | undefined;
          let aal: "aal1" | "aal2" = "aal1";
          return {
            signInWithPassword: async ({ email }) => {
              active = [...this.users.values()].find((proof) => proof.email === email);
              if (!active) throw new Error("password failure");
              aal = "aal1"; return { accessToken: `fake-token-${active.persona}` };
            },
            currentIdentity: async () => {
              if (!active) throw new Error("no identity");
              return { ...active, profileUserId: active.actualUserId };
            },
            enrollTotp: async () => ({ factorId: "factor", secret: "secret" }),
            challengeTotp: async () => ({ challengeId: "challenge" }),
            verifyTotp: async () => { aal = "aal2"; },
            currentAal: async () => aal,
          };
        },
      },
      http: { dispatchAuthenticated: async (request) => {
        this.http.push({ url: request.url, method: request.method, authorization: request.headers.Authorization });
        return this.next();
      } },
      unauthenticatedHttp: { dispatchUnauthenticated: async () => this.next() },
      evidence: {
        snapshotManifestState: async () => ({ scenarioId: "unused", capturedAt: "pre-state", rows: [] }),
        readEventLedger: async () => ({ scenarioId: "unused", auditEvents: [], securityEventCount: 0 }),
      },
      cleanup: { cleanupClassA: async (request) => ({
        receipts: request.targets.map((instruction) => ({ instruction, ownershipVerified: true as const, affectedCount: 1 as const, postconditionSatisfied: true })),
        unexpectedResidueCount: 0,
      }) },
    };
  }
  support(): R2ProductionExecutionSupport {
    return {
      bootstrapFixtureGraph: async ({ manifest }) => {
        let bound = manifest;
        for (const persona of COMMITTED_F_PERSONAS) bound = bindCommittedFAuthUser(bound, persona, bound.auth[persona].actualUserId as string);
        this.plan = createCommittedFPlanFromManifest(bound);
        return { manifest: bound, fixtureGraphProvisioned: true };
      },
      preflightCommittedF: async () => ({ projectRef: "mponcjvkshoohlilgjcz", projectUrl: "https://mponcjvkshoohlilgjcz.supabase.co", migration023Sha256: MIGRATION_023_SHA256, migration024Absent: true }),
      readScenarioObservation: async (scenario) => ({ actualMutations: scenario.expectedMutations, actualAuditEvents: audit(scenario.expectedAuditEvents), actualSecurityEventCount: 0 }),
      readF7SubcheckObservation: async (request) => {
        const scenario = this.plan!.scenarios.find((item) => item.id === "F7")!;
        const index = scenario.requests.findIndex((item) => item.requestId === request.requestId);
        if (index === 0) {
          const id = deterministicUuid(this.plan!.runId, `http:${request.requestId}`); const event = scenario.expectedAuditEvents[0];
          return { actualMutations: [{ ...scenario.expectedMutations[0], rowId: id }], actualAuditEvents: [{ ...audit([event])[0], entityId: id, payload: { actor_user_id: event.actorUserId, firm_id: event.firmId, entity_id: id } }], actualSecurityEventCount: 0 };
        }
        return { actualMutations: index === 4 ? [scenario.expectedMutations[1]] : [], actualAuditEvents: index === 4 ? [audit([scenario.expectedAuditEvents[1]])[0]] : [], actualSecurityEventCount: 0 };
      },
      isOwnedFixtureCreated: async () => true, readUnexpectedResidue: async () => [],
    };
  }
}

async function run(): Promise<void> {
  const ports = new ConcretePorts();
  const bundle = createR2ConcreteProductionAdapterBundle(ports.configuration());
  const auth = new InMemoryAuthLifecycle(); const store = new InMemoryExactFixtureStore(); const scenarioIo = new InMemoryScenarioIo();
  const factory = createReviewedProductionLane2RuntimeFactory({
    createAuthAdapters: (persona, context) => auth.createAdapters(persona, context),
    createAal1Session: (persona, context) => auth.createAal1Session(persona, context),
    createAal2Session: (persona, session, context) => auth.createAal2Session(persona, session, context),
    preflight: async () => ({ migrationSha256: MIGRATION_023_SHA256, migration023Applied: true, migration024Absent: true, fixtureIdsAbsent: true, lane2Ready: true }),
    fixtureStore: store, scenarioIo, g2Io: scenarioIo, cleanupCatalog: new InMemoryCatalogCleanupIo(store), authClosure: auth,
    createCommittedFExecutionAdapter: () => composeR2CommittedFExecutionAdapter(bundle, ports.support()),
  });
  const report = await runLane2Acceptance(["--lane2", "--confirm-live-acceptance", REVIEWED_RUNTIME_FLAG], {
    NODE_ENV: "test", PHASE3E2_HARNESS_EXECUTE: LIVE_EXECUTION_ENABLEMENT,
    PHASE3E2_HARNESS_LIVE_AUTHORIZATION: runBoundAuthorization("TASK47R1PATH"),
    SUPABASE_URL: "https://synthetic.invalid.example", SUPABASE_ANON_KEY: "fake", SUPABASE_SERVICE_ROLE_KEY: "fake", PHASE3E2_DATABASE_URL: "postgresql://synthetic.invalid.example/database",
  }, { runIdFactory: () => "TASK47R1PATH", createRuntime: factory });
  expect(report.classification === "PASS", `Literal normal path did not pass: ${report.message}`);
  expect(report.scenarioCounts.scheduled === REQUIRED_LANE2_SCENARIO_IDS.length + 12, "F1-F12 were not all scheduled.");
  expect(ports.index === ports.plan!.scenarios.flatMap((scenario) => scenario.requests).length, "Concrete HTTP did not dispatch each frozen F request exactly once.");
  expect(ports.http.every((request) => request.url.startsWith("https://mponcjvkshoohlilgjcz.supabase.co/rest/v1/") && request.authorization.startsWith("Bearer fake-token-")), "Concrete HTTP did not use exact R2 URLs and user tokens.");
  expect(ports.http.some((request) => request.url.includes("/rpc/fn_create_case")) && ports.http.some((request) => request.url.includes("/cases?id=eq.")), "Concrete bundle did not map REST and RPC paths.");
  console.log(`Task 47R1 concrete normal-path integration test: ${checks} / ${checks} PASS`);
}
run().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });