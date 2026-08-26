import type { CommittedFPlan, CommittedFResult } from "./committed-f-contract";
import {
  runCommittedFLocalMock,
} from "./live-acceptance";
import type { CommittedFExecutionAdapter } from "./committed-f-executor";

export interface Lane2RuntimeBundle {
  readonly mode: "local-mock" | "production";
  readonly environmentIdentity: "synthetic-local" | "r2-production";
  readonly committedF: CommittedFExecutionAdapter;
  readonly g1: { readonly run: () => Promise<{ readonly passed: true }> };
  readonly g2: { readonly run: () => Promise<{ readonly passed: true }> };
}

export interface LocalLane2BridgeResult {
  readonly mode: "local-mock";
  readonly committedF: CommittedFResult;
  readonly g1Boundary: "separate";
  readonly g2Boundary: "separate";
}

export function validateLane2RuntimeBundle(bundle: Lane2RuntimeBundle): void {
  if (bundle.mode !== "local-mock" || bundle.environmentIdentity !== "synthetic-local") {
    throw new Error("LOCAL_RUNTIME_BUNDLE_REJECTED: production identity or mode is not permitted.");
  }
  if (!bundle.committedF || !bundle.g1 || !bundle.g2) {
    throw new Error("LOCAL_RUNTIME_BUNDLE_INCOMPLETE: required F/G adapters are missing.");
  }
  for (const method of [
    "bootstrapCommittedF",
    "preflightCommittedF",
    "createUserSession",
    "executeRequest",
    "readScenarioObservation",
    "readF7SubcheckObservation",
    "isOwnedFixtureCreated",
    "cleanupInstruction",
    "closeAuthUser",
    "readUnexpectedResidue",
  ]) {
    if (typeof bundle.committedF[method as keyof CommittedFExecutionAdapter] !== "function") {
      throw new Error(`LOCAL_RUNTIME_BUNDLE_INCOMPLETE: committedF.${method} is not registered.`);
    }
  }
}

export async function runLocalLane2Bridge(
  bundle: Lane2RuntimeBundle,
  plan: CommittedFPlan,
): Promise<LocalLane2BridgeResult> {
  validateLane2RuntimeBundle(bundle);
  const committedF = await runCommittedFLocalMock(plan, bundle.committedF);
  return Object.freeze({
    mode: "local-mock",
    committedF,
    g1Boundary: "separate",
    g2Boundary: "separate",
  });
}

export function assertProductionBundleUnregistered(
  bundle: Lane2RuntimeBundle | undefined,
): never {
  if (bundle?.mode === "production") {
    throw new Error("LIVE_RUNTIME_BUNDLE_NOT_REGISTERED");
  }
  throw new Error("LIVE_RUNTIME_BUNDLE_NOT_REGISTERED");
}