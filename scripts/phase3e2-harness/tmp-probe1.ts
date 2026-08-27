import { createCommittedFManifest, createCommittedFPlanFromManifest } from "./committed-f-contract";

try {
  const manifest = createCommittedFManifest("PROBE_RUN_1");
  console.log("manifest.auth.admin.actualUserId =", JSON.stringify(manifest.auth.admin.actualUserId));
  const plan = createCommittedFPlanFromManifest(manifest);
  console.log("plan created OK, scenario count =", plan.scenarios.length);
} catch (e) {
  console.error("THREW:", e instanceof Error ? e.message : e);
  console.error(e instanceof Error ? e.stack : "");
}
