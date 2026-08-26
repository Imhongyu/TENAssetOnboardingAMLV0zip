import {
  COMMITTED_F_PROJECT_REF,
  type CommittedFPlan,
  type CommittedFRequest,
  type CommittedFScenario,
  type RequestReceipt,
} from "./committed-f-contract";
import { deterministicUuid } from "./types";
import type { Lane2RuntimeBundle } from "./lane2-runtime-bridge";
import type { CommittedFExecutionAdapter } from "./committed-f-executor";
import type { CommittedFSession } from "./production-adapters";

function receipt(plan: CommittedFPlan, request: CommittedFRequest): RequestReceipt {
  if (request.expectedOutcome === "success") return {
    requestId: request.requestId, statusClass: "2xx",
    returnedId: deterministicUuid(plan.manifest.runId, `local:${request.requestId}`),
    returnedObject: true, attempts: 1, sanitizedBody: { id: "local-captured" },
  };
  if (request.expectedOutcome === "empty-result") return {
    requestId: request.requestId, statusClass: "2xx", returnedObject: false,
    attempts: 1, sanitizedBody: [],
  };
  return {
    requestId: request.requestId, statusClass: "4xx",
    normalizedClass: "AUTHORIZATION_OR_VALIDATION", returnedObject: false,
    attempts: 1, sanitizedBody: { code: "local-redacted" },
  };
}

function audits(scenario: CommittedFScenario) {
  return scenario.expectedAuditEvents.map((event) => ({
    eventType: event.eventType, actorUserId: event.actorUserId as string,
    firmId: event.firmId, ...(event.caseId ? { caseId: event.caseId } : {}),
    entityType: event.entityType, entityId: event.entityId,
    payload: { actor_user_id: event.actorUserId, firm_id: event.firmId, entity_id: event.entityId },
  }));
}

export function createLocalLane2RuntimeBundle(plan: CommittedFPlan): Lane2RuntimeBundle {
  const f7 = plan.scenarios.find((scenario) => scenario.id === "F7");
  if (!f7) throw new Error("LOCAL_RUNTIME_BUNDLE_INCOMPLETE: F7 contract is unavailable.");
  const committedF: CommittedFExecutionAdapter = {
    async bootstrapCommittedF({ manifest }) { return { manifest, fixtureGraphProvisioned: true }; },
    async preflightCommittedF() {
      return { projectRef: COMMITTED_F_PROJECT_REF, projectUrl: `https://${COMMITTED_F_PROJECT_REF}.supabase.co`,
        migration023Sha256: plan.migration023Sha256, migration024Absent: true };
    },
    async createUserSession({ persona, aal }) {
      return {
        kind: "committed-f-user-session", userId: plan.manifest.auth[persona].actualUserId as string,
        persona, marker: plan.marker, firm: persona === "secondFirm" ? "firm-b" : "firm-a",
        aal, origin: aal === "aal1" ? "pre-mfa" : "post-mfa", clientKind: "user-session",
      } satisfies CommittedFSession;
    },
    async executeRequest({ request }) { return receipt(plan, request); },
    async readScenarioObservation(scenario) {
      return { actualMutations: scenario.expectedMutations, actualAuditEvents: audits(scenario), actualSecurityEventCount: 0 };
    },
    async readF7SubcheckObservation(request) {
      const index = f7.requests.findIndex((item) => item.requestId === request.requestId);
      const id = deterministicUuid(plan.manifest.runId, `local:${request.requestId}`);
      if (index === 0) {
        const event = f7.expectedAuditEvents[0];
        return { actualMutations: [{ ...f7.expectedMutations[0], rowId: id }],
          actualAuditEvents: [{ ...audits(f7)[0], entityId: id, payload: { actor_user_id: event.actorUserId, firm_id: event.firmId, entity_id: id } }],
          actualSecurityEventCount: 0 };
      }
      return { actualMutations: index === 4 ? [f7.expectedMutations[1]] : [],
        actualAuditEvents: index === 4 ? [audits(f7)[1]] : [], actualSecurityEventCount: 0 };
    },
    async isOwnedFixtureCreated() { return true; },
    async cleanupInstruction({ instruction }) {
      return { class: instruction.class, table: instruction.table, id: instruction.id, ownershipVerified: true,
        action: instruction.allowedOperation === "delete-exact" ? "deleted-exact" : instruction.allowedOperation === "retain-until-disposal" ? "retained-for-disposal" : "not-mutate",
        postconditionSatisfied: true } as const;
    },
    async closeAuthUser({ persona, actualUserId }) { return { persona, actualUserId, ownershipVerified: true, deleted: true } as const; },
    async readUnexpectedResidue() { return []; },
  };
  return { mode: "local-mock", environmentIdentity: "synthetic-local", committedF,
    g1: { async run() { return { passed: true } as const; } },
    g2: { async run() { return { passed: true } as const; } } };
}