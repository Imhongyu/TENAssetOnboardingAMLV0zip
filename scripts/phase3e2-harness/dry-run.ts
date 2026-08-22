import { assertManifestIsTestScoped, assertReviewOnlyMode } from "./safety";
import { ACCEPTANCE_CASE_IDS, HARNESS_STAGES, planForReview } from "./stages";
import { assertRunId, createFixtureManifest, testMarker } from "./types";
import { runR3LocalSafetyTests } from "./r3-local-tests";

function expect(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

function expectThrows(fn: () => void, message: string): void {
  try {
    fn();
  } catch {
    return;
  }
  throw new Error(message);
}

async function main(): Promise<void> {
  assertReviewOnlyMode();
  const manifest = createFixtureManifest("REVIEW_20260819");
  const plan = planForReview(manifest);

  expect(manifest.marker === testMarker(manifest.runId), "run marker mismatch");
  expect(new Set(ACCEPTANCE_CASE_IDS).size === 20, "acceptance matrix is incomplete");
  expect(HARNESS_STAGES.every((stage) => stage.stopOnFailure), "a stage is not fail-closed");
  expect(HARNESS_STAGES.some((stage) => stage.name === "concurrency"), "concurrency stage absent");
  expect(HARNESS_STAGES.some((stage) => stage.name === "zero-residue"), "zero-residue stage absent");
  expectThrows(() => assertRunId("bad"), "malformed run ID was accepted");
  expectThrows(
    () => assertManifestIsTestScoped({ ...manifest, marker: "NOT_A_TEST_MARKER" }),
    "wrong fixture marker was accepted",
  );
  const r3Checks = await runR3LocalSafetyTests();

  console.log("Phase 3E-2 harness local dry-run: PASS");
  console.log(`Stages validated: ${plan.length}`);
  console.log(`Acceptance groups validated: ${ACCEPTANCE_CASE_IDS.join(", ")}`);
  console.log(`R3 local safety controls validated: ${r3Checks}`);
  console.log("Live connectivity: not attempted");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
