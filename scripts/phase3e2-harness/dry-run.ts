import { assertManifestIsTestScoped, assertReviewOnlyMode, assertSafeCleanupPlan } from "./safety";
import { ACCEPTANCE_CASE_IDS, HARNESS_STAGES, planForReview } from "./stages";
import { assertRunId, createFixtureManifest, testMarker } from "./types";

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

function main(): void {
  assertReviewOnlyMode();
  const manifest = createFixtureManifest("REVIEW_20260819");
  const plan = planForReview(manifest);

  expect(manifest.marker === testMarker(manifest.runId), "run marker mismatch");
  expect(new Set(ACCEPTANCE_CASE_IDS).size === 20, "acceptance matrix is incomplete");
  expect(HARNESS_STAGES.every((stage) => stage.stopOnFailure), "a stage is not fail-closed");
  expect(HARNESS_STAGES.some((stage) => stage.name === "concurrency"), "concurrency stage absent");
  expect(HARNESS_STAGES.some((stage) => stage.name === "zero-residue"), "zero-residue stage absent");
  assertSafeCleanupPlan(
    `DELETE FROM public.cpi_evidence_links WHERE id = 'fixture-id' AND link_note = '${manifest.marker}'; ROLLBACK;`,
    manifest.marker,
  );
  expectThrows(() => assertRunId("bad"), "malformed run ID was accepted");
  expectThrows(
    () => assertSafeCleanupPlan("DELETE FROM cases;", manifest.marker),
    "unscoped cleanup was accepted",
  );
  expectThrows(
    () => assertSafeCleanupPlan(`DELETE FROM cases WHERE id = 'fixture'; COMMIT; -- ${manifest.marker}`, manifest.marker),
    "automatic cleanup commit was accepted",
  );
  expectThrows(
    () => assertManifestIsTestScoped({ ...manifest, marker: "NOT_A_TEST_MARKER" }),
    "wrong fixture marker was accepted",
  );

  console.log("Phase 3E-2 harness local dry-run: PASS");
  console.log(`Stages validated: ${plan.length}`);
  console.log(`Acceptance groups validated: ${ACCEPTANCE_CASE_IDS.join(", ")}`);
  console.log("Live connectivity: not attempted");
}

main();