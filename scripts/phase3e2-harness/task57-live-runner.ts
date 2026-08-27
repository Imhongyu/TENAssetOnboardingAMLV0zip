/**
 * TASK #57 — real live-run driver.
 *
 * NOT part of the frozen/reviewed acceptance contract itself; this is thin
 * CLI glue that composes only already-exported, already-accepted functions
 * exactly the way `scripts/phase3e2-harness/task71-real-entrypoint-integration.test.ts`
 * already does for its dry run (same argv, same env-splitting pattern, same
 * `runIdFactory` injection) -- the only difference is that no
 * `entrypointOverrides` (fetchImpl/pgClientConstructor) are supplied, so
 * `resolveCliRuntimeOptions` falls through to the REAL `fetch` global and the
 * REAL `pg.Client`, i.e. genuine live R2 I/O.
 *
 * Why a driver instead of `main()` directly: the real CLI's `main()` always
 * calls the exported `generateRunId()` internally with no way to learn the
 * value in advance, but `PHASE3E2_HARNESS_LIVE_AUTHORIZATION` must equal
 * `PHASE3E2_LIVE_ACCEPT:<that exact runId>` (`assertRunBoundAuthorization`,
 * runtime-factory.ts). This driver generates the runId itself (via the same
 * accepted `generateRunId()` export -- not inventing a new format), builds
 * the matching authorization value, and passes an explicit `runIdFactory`
 * to `runLane2Acceptance` so the two agree. This exact pattern (generate a
 * fixed run id, derive `runBoundAuthorization(RUN_ID)`, pass
 * `{ ...options, runIdFactory: () => RUN_ID }`) is already how the accepted
 * Task #71 integration test drives this same composition.
 *
 * Outer generic env (SUPABASE_URL / SUPABASE_ANON_KEY /
 * SUPABASE_SERVICE_ROLE_KEY / PHASE3E2_DATABASE_URL) is deliberately set to
 * safe, format-valid DUMMY values, not the real main-POC secrets --
 * `r2-live-config.ts` proves the R2 composition never reads them, and using
 * fake values here is strict defense-in-depth against any accidental
 * main-POC contact (matches Task #71's own test, which uses
 * "outer-generic-project.supabase.co" etc.).
 *
 * Confirmed (independent-review trace, this run): the real R2 Task 57
 * composition does not invoke `provisioning-design.ts`'s
 * `createLiveAuthLifecycleAdapters`/HMAC path, so
 * `PHASE3E2_HARNESS_LIVE_AUTHORIZATION_SECRET` is not required for this
 * entrypoint.
 *
 * Run: npx tsx scripts/phase3e2-harness/task57-live-runner.ts
 */
import {
  LIVE_LANE_FLAG,
  LIVE_APPROVAL_FLAG,
  REVIEWED_RUNTIME_FLAG,
  R2_LIVE_TASK57_FLAG,
  LIVE_EXECUTION_ENABLEMENT,
  generateRunId,
  resolveCliRuntimeOptions,
  runLane2Acceptance,
  serializeRunnerResult,
  exitCodeFor,
} from "./live-acceptance";
import { runBoundAuthorization } from "./runtime-factory";
import {
  R2_DATABASE_URL_ENV_KEY,
  R2_SECRET_KEY_ENV_KEY,
  R2_PUBLISHABLE_KEY_ENV_KEY,
} from "./r2-live-config";

const ARGV = [LIVE_LANE_FLAG, LIVE_APPROVAL_FLAG, REVIEWED_RUNTIME_FLAG, R2_LIVE_TASK57_FLAG] as const;

function requireRealEnv(key: string): string {
  const value = process.env[key];
  if (!value) {
    console.error(`Missing required real secret: ${key}`);
    process.exit(2);
  }
  return value;
}

async function main(): Promise<void> {
  const RUN_ID = generateRunId();
  console.log(`TASK 57 LIVE RUN -- runId=${RUN_ID}`);
  console.log("Target project ref: mponcjvkshoohlilgjcz (only, enforced by r2-live-config.ts + production-adapters.ts)");

  // Real R2 credentials only -- this is the env the R2-specific composition
  // reads from via `readR2LiveConfig`. Never merged with the outer generic
  // environment below.
  const r2Env = Object.freeze({
    [R2_DATABASE_URL_ENV_KEY]: requireRealEnv("PHASE3E2_ACCEPTANCE_R2_DATABASE_URL"),
    [R2_SECRET_KEY_ENV_KEY]: requireRealEnv("PHASE3E2_ACCEPTANCE_R2_SECRET_KEY"),
    [R2_PUBLISHABLE_KEY_ENV_KEY]: requireRealEnv("PHASE3E2_ACCEPTANCE_R2_PUBLISHABLE_KEY"),
  }) as unknown as NodeJS.ProcessEnv;

  // Outer generic env: format-valid dummies only, deliberately NOT the real
  // main-POC secrets -- defense in depth, matching Task #71's own test.
  const outerEnvironment = {
    PHASE3E2_HARNESS_EXECUTE: LIVE_EXECUTION_ENABLEMENT,
    PHASE3E2_HARNESS_LIVE_AUTHORIZATION: runBoundAuthorization(RUN_ID),
    SUPABASE_URL: "https://outer-generic-project.supabase.co",
    SUPABASE_ANON_KEY: "outer-generic-anon-key",
    SUPABASE_SERVICE_ROLE_KEY: "outer-generic-service-role-key",
    PHASE3E2_DATABASE_URL: "postgresql://outer-generic-host:5432/postgres",
  } as unknown as NodeJS.ProcessEnv;

  console.log("Resolving CLI runtime options against the REAL R2 composition (no fetch/pg overrides supplied)...");
  const options = await resolveCliRuntimeOptions([...ARGV], r2Env);
  if (typeof options.createRuntime !== "function") {
    console.error("resolveCliRuntimeOptions did not return a real runtime factory; aborting before any mutation.");
    process.exit(2);
  }

  console.log("Starting live acceptance run now...\n");
  const runnerResult = await runLane2Acceptance([...ARGV], outerEnvironment, {
    ...options,
    runIdFactory: () => RUN_ID,
  });

  console.log("\n=== FINAL RESULT ===");
  const serialized = serializeRunnerResult(runnerResult);
  console.log(serialized);
  process.exitCode = exitCodeFor(runnerResult);
}

main().catch((error) => {
  console.error("TASK 57 LIVE RUN -- driver threw before producing a classified result.");
  console.error(error instanceof Error ? (error.stack ?? error.message) : error);
  process.exit(2);
});
