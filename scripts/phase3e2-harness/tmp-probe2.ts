import { createCommittedFManifest, createCommittedFPlanFromManifest } from "./committed-f-contract";

const manifest = createCommittedFManifest("PROBE_RUN_2");
const plan = createCommittedFPlanFromManifest(manifest);
const deleteExact = plan.scenarios
  .flatMap((s) => s.cleanupInstructions)
  .filter((i) => i.allowedOperation === "delete-exact");
console.log("deleteExact count =", deleteExact.length);
for (const i of deleteExact.slice(0, 20)) {
  console.log(i.table, JSON.stringify(i.id));
}
