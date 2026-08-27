import {
  bindCommittedFAuthUser,
  COMMITTED_F_PERSONAS,
  createCommittedFManifest,
  createCommittedFPlanFromManifest,
  type CommittedFPlan,
} from "./committed-f-contract";
import type { CommittedFExecutionAdapter } from "./committed-f-executor";
import { executeTask57Lifecycle, type Task57LifecycleAdapters } from "./task67-lifecycle-orchestrator";
import { R2_PRODUCTION_G_IO_BRAND } from "./r2-g-production-adapter";
import type { G2Io, G2Request } from "./scenario-executor";
import { deterministicUuid } from "./types";

function boundPlan(runId: string): CommittedFPlan {
  let manifest = createCommittedFManifest(runId);
  for (const persona of COMMITTED_F_PERSONAS) {
    manifest = bindCommittedFAuthUser(manifest, persona, deterministicUuid(runId, `runtime-auth:${persona}`));
  }
  return createCommittedFPlanFromManifest(manifest);
}

async function main() {
  const plan = boundPlan("TASK84PROBE");
  // Fake execution adapter whose bootstrapCommittedF fails on the SECOND
  // persona, exactly like the real bug: creates persona 1, then throws.
  const deletedIds: string[] = [];
  const execution: CommittedFExecutionAdapter = {
    async bootstrapCommittedF() {
      throw new Error("R2 Auth admin createSyntheticUser failed (status 500).");
    },
    async preflightCommittedF() {
      return { projectRef: plan.projectRef, projectUrl: "x", migration023Sha256: plan.migration023Sha256, migration024Absent: true };
    },
    async createUserSession() { throw new Error("should not be called"); },
    async executeRequest() { throw new Error("should not be called"); },
    async readScenarioObservation() { throw new Error("should not be called"); },
    async readF7SubcheckObservation() { throw new Error("should not be called"); },
    async isOwnedFixtureCreated() { return false; },
    async cleanupInstruction() { throw new Error("should not be called"); },
    async closeAuthUser(request) {
      deletedIds.push(request.actualUserId);
      return { persona: request.persona, actualUserId: request.actualUserId, ownershipVerified: true, deleted: true };
    },
    async readUnexpectedResidue() { return []; },
  };

  const gIoAdapter = {
    [R2_PRODUCTION_G_IO_BRAND]: true as const,
    async executeG2(_request: G2Request) { return { outcome: "success" as const }; },
  } as unknown as G2Io;

  const adapters: Task57LifecycleAdapters = {
    execution,
    gIoAdapter,
    bindGManifest: () => {},
    accessRevocation: {
      removeSyntheticMfaFactors: async () => ({ factorsRemoved: [] }),
      revokeSyntheticUserSessions: async () => ({ revoked: true as const }),
      banSyntheticUser: async () => ({ banned: true as const }),
      verifyFutureSignInDenied: async () => ({ denied: true as const }),
      deactivateSyntheticProfile: async () => ({ deactivated: true as const }),
    },
    retainedEvidence: { readRetainedEvidence: async () => ({ hasRetainedEvidence: false, referencingEventIds: [] }) },
  };

  try {
    await executeTask57Lifecycle(plan, adapters, { marker: plan.marker } as unknown as G2Request);
    console.log("UNEXPECTED: did not throw");
  } catch (error) {
    console.log("THREW:", error instanceof Error ? error.message : error);
  }
  console.log("closeAuthUser called for:", deletedIds);
}

main().catch((e) => { console.error(e); process.exit(1); });
