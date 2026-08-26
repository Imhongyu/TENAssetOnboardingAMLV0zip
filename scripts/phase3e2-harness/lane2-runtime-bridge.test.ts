import {
  assertProductionBundleUnregistered,
  runLocalLane2Bridge,
  validateLane2RuntimeBundle,
} from "./lane2-runtime-bridge";
import {
  COMMITTED_F_PERSONAS,
  bindCommittedFAuthUser,
  createCommittedFManifest,
  createCommittedFPlanFromManifest,
} from "./committed-f-contract";
import { deterministicUuid } from "./types";
import { createLocalLane2RuntimeBundle } from "./lane2-local-runtime-bundle";

let checks = 0;
function expectThrows(action: () => unknown, message: string): void {
  try { action(); } catch { checks += 1; return; }
  throw new Error(message);
}
async function expectRejects(action: () => Promise<unknown>, message: string): Promise<void> {
  try { await action(); } catch { checks += 1; return; }
  throw new Error(message);
}

async function run(): Promise<void> {
  expectThrows(
    () => validateLane2RuntimeBundle({} as never),
    "Missing local runtime bundle capabilities were accepted.",
  );
  let manifest = createCommittedFManifest("TASK45R1LOCAL");
  for (const persona of COMMITTED_F_PERSONAS) {
    manifest = bindCommittedFAuthUser(
      manifest, persona, deterministicUuid("TASK45R1LOCAL", `auth:${persona}`),
    );
  }
  const plan = createCommittedFPlanFromManifest(manifest);
  const result = await runLocalLane2Bridge(createLocalLane2RuntimeBundle(plan), plan);
  if (
    result.committedF.scenarioReconciliations.length !== 12
    || result.committedF.f7Subchecks.length !== 5
    || result.g1Boundary !== "separate"
    || result.g2Boundary !== "separate"
  ) {
    throw new Error("Normal Lane 2 path did not aggregate committed-F or preserve G boundaries.");
  }
  checks += 1;
  const validBundle = createLocalLane2RuntimeBundle(plan);
  await expectRejects(
    () => runLocalLane2Bridge({
      ...validBundle,
      committedF: {
        ...validBundle.committedF,
        async executeRequest({ request }) {
          return { requestId: request.requestId, statusClass: "2xx", returnedObject: true, attempts: 1, sanitizedBody: {} };
        },
      },
    }, plan),
    "Malformed behavioral receipt did not fail through the Lane 2 bridge.",
  );
  expectThrows(
    () => validateLane2RuntimeBundle({
      mode: "production",
      environmentIdentity: "r2-production",
    } as never),
    "Production identity was accepted by the local bridge.",
  );
  expectThrows(
    () => assertProductionBundleUnregistered(undefined),
    "Unregistered production bundle did not fail closed.",
  );
  console.log(`Phase 3E-2 Task 45 bridge guard tests: ${checks} / ${checks} PASS`);
  console.log("Network/Auth/MFA/database connectivity: not attempted");
}

void run();