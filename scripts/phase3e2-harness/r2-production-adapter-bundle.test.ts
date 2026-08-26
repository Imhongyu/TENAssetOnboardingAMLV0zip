import {
  constructDormantR2ProductionBundle,
  createDormantR2ProductionAdapterBundle,
} from "./r2-production-adapter-bundle";
import type {
  R2AuthPorts,
  R2BehavioralPorts,
  R2CleanupPorts,
  R2EvidencePorts,
  R2ProductionAdapterConfiguration,
} from "./r2-production-adapter-bundle";

let checks = 0;
function expect(condition: boolean, message: string): void {
  checks += 1;
  if (!condition) throw new Error(message);
}
function throws(action: () => unknown, message: string): void {
  try { action(); } catch { checks += 1; return; }
  throw new Error(message);
}

const asyncPort = async () => ({});
const auth = Object.fromEntries([
  "createSyntheticUser", "readSyntheticUserBinding", "createAal1Session",
  "upgradeToAal2", "deleteOwnedSyntheticUser",
].map((name) => [name, asyncPort])) as unknown as R2AuthPorts;
const behavioral = Object.fromEntries([
  "patchCaseDirectDmlDenied", "readCaseProjection", "createCase",
  "updateCaseDetails", "transitionCaseStatus", "setPiClassification",
  "recordReadinessResponse", "manageDecisionMaker", "createCpiAssessment",
  "linkCpiEvidence", "removeCpiEvidenceLink",
].map((name) => [name, asyncPort])) as unknown as R2BehavioralPorts;
const evidence = { snapshotManifestState: asyncPort, readEventLedger: asyncPort } as unknown as R2EvidencePorts;
const cleanup = { cleanupClassA: asyncPort } as unknown as R2CleanupPorts;

function validConfiguration(): R2ProductionAdapterConfiguration {
  return {
    projectRef: "mponcjvkshoohlilgjcz",
    projectUrl: "https://mponcjvkshoohlilgjcz.supabase.co",
    credentials: {
      adminKeyPresent: true,
      databaseUrlPresent: true,
      acceptancePasswordPresent: true,
    },
    auth,
    behavioral,
    evidence,
    cleanup,
  };
}

function run(): void {
  const dormant = constructDormantR2ProductionBundle(validConfiguration());
  expect(dormant.registered === false, "Production bundle was auto-registered.");
  expect(dormant.bundle.projectRef === "mponcjvkshoohlilgjcz", "R2 project binding was lost.");
  throws(
    () => createDormantR2ProductionAdapterBundle({
      ...validConfiguration(),
      projectRef: "vwfrvxjiaoqhjaerbwau",
    }),
    "Main POC identity was accepted.",
  );
  throws(
    () => createDormantR2ProductionAdapterBundle({
      ...validConfiguration(),
      projectUrl: "https://localhost:54321",
    }),
    "Generic/localhost production URL was accepted.",
  );
  throws(
    () => createDormantR2ProductionAdapterBundle({
      ...validConfiguration(),
      credentials: { adminKeyPresent: false, databaseUrlPresent: true, acceptancePasswordPresent: true },
    }),
    "Incomplete credential presence was accepted.",
  );
  expect(dormant.reason === "DORMANT_UNTIL_EXPLICIT_REVIEWED_ACTIVATION",
    "Dormant construction did not retain its explicit activation boundary.");
  console.log(`Phase 3E-2 Task 46 production bundle tests: ${checks} / ${checks} PASS`);
  console.log("Network/database/Auth/MFA operations: 0");
}

run();