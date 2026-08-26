import {
  assertProductionBundleUnregistered,
  validateLane2RuntimeBundle,
} from "./lane2-runtime-bridge";

let checks = 0;
function expectThrows(action: () => unknown, message: string): void {
  try { action(); } catch { checks += 1; return; }
  throw new Error(message);
}

function run(): void {
  expectThrows(
    () => validateLane2RuntimeBundle({} as never),
    "Missing local runtime bundle capabilities were accepted.",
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

run();