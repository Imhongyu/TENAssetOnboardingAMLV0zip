/**
 * Task #71 — the real, reachable Task #57 live entrypoint.
 *
 * Task #70 found that `createR2LiveTask57LifecycleWiring`/
 * `createR2LiveTask57Adapters` (Task #69, r2-live-task57-composition.ts) had
 * zero non-test callers: the CLI's only reviewed-runtime branch
 * (`resolveCliRuntimeOptions` -> `createExplicitlySelectedReviewedRuntimeFactory`
 * in runtime-factory.ts) unconditionally threw, so no authorized invocation
 * could ever reach the real R2 Task #57 composition. This file is the
 * missing wiring, added as ONE new branch inside the SAME existing CLI
 * entrypoint (live-acceptance.ts's `resolveCliRuntimeOptions`/`main`) rather
 * than a separate script — see live-acceptance.ts's diff for the call site.
 *
 * Scope boundary (deliberately preserved, matching Task #58R1/#69's own
 * documented decision — see memory `phase3e2-task58-live-transport-lessons`
 * and this file's own module doc precedent): Task #57 is fully self-
 * contained inside `executeTask57Lifecycle` (sign-in -> MFA -> AAL2 ->
 * fixtures -> F1-F12 -> G1/G2 -> Class-A cleanup -> retained-evidence
 * reconciliation -> Auth/MFA closure -> residue). This entrypoint makes
 * exactly THAT path genuinely R2-backed. The OUTER Lane 2 scaffolding
 * (`REQUIRED_LANE2_SCENARIO_IDS`'s E1-E6/F1-F2 catalog/rollback-isolated
 * scenarios, the 8-persona outer fixture/session machinery) is a separate,
 * pre-existing, already-accepted concern that Task #57's own required-order
 * lists never mention; it keeps using the existing accepted in-memory
 * implementations here, exactly as Task #69's own tests do. Building a real
 * R2 transport for that outer scaffolding is out of scope for Task #71 and
 * is not attempted by this file.
 *
 * Every module imported here at the top level performs zero I/O on import
 * (matching r2-live-composition.ts's own contract); the real `fetch` global
 * and a real `pg.Client` are only ever touched when a method on the composed
 * adapters is actually invoked by a genuine Task 57 run.
 */
import { Client as PgClient } from "pg";
import {
  COMMITTED_F_PROJECT_REF,
  FORBIDDEN_PROJECT_REFS,
} from "./committed-f-contract";
import { MIGRATION_023_SHA256 } from "./types";
import {
  createR2LiveTask57LifecycleWiring,
} from "./r2-live-task57-composition";
import type { R2LiveActivationConfiguration } from "./r2-live-composition";
import { readR2LiveConfig } from "./r2-live-config";
import type { R2FetchLike, R2FetchResponse } from "./r2-live-http-transport";
import type { R2PgClientLike, R2PgClientConstructor } from "./r2-live-pg";
import {
  InMemoryAuthLifecycle,
  type ReviewedLiveRuntimeDependencies,
} from "./runtime-factory";
import { createR2BoundProductionLane2RuntimeFactory } from "./r2-g-production-adapter";
import { InMemoryExactFixtureStore } from "./fixture-provisioner";
import { InMemoryScenarioIo } from "./scenario-executor";
import { InMemoryCatalogCleanupIo } from "./cleanup-adapter";
import type { LivePreflightResult, LiveRuntimeFactory } from "./live-acceptance";

const APPROVED_HOST = `${COMMITTED_F_PROJECT_REF}.supabase.co`;

/**
 * Optional test-only injection point. The real CLI path (main() in
 * live-acceptance.ts) never supplies this, so a genuine live invocation
 * always uses the real `fetch` global and the real `pg` package's `Client`
 * below. A test can supply fakes here to drive this exact production
 * composition function without any live network/DB/Auth access, per Task
 * #71 Section 8/9 ("only low-level fetch/pg may be faked").
 */
export interface R2LiveTask57EntrypointOverrides {
  readonly fetchImpl?: R2FetchLike;
  readonly pgClientConstructor?: R2PgClientConstructor;
}

function assertApprovedHost(rawUrl: string): void {
  let host: string;
  try {
    host = new URL(rawUrl).hostname.toLowerCase();
  } catch {
    throw new Error("R2 live Task 57 entrypoint: refusing a malformed request URL.");
  }
  if (host !== APPROVED_HOST) {
    throw new Error(
      `R2 live Task 57 entrypoint: refusing to contact host "${host}"; only ${APPROVED_HOST} is authorized.`,
    );
  }
}

function assertApprovedConnectionString(connectionString: string): void {
  const lower = connectionString.toLowerCase();
  for (const forbidden of FORBIDDEN_PROJECT_REFS) {
    if (lower.includes(forbidden)) {
      throw new Error("R2 live Task 57 entrypoint: refusing a connection string referencing a forbidden project ref.");
    }
  }
  if (!lower.includes(COMMITTED_F_PROJECT_REF)) {
    throw new Error("R2 live Task 57 entrypoint: connection string does not positively reference the approved R2 project ref.");
  }
}

/**
 * The real `fetch`-backed transport. Host-locked to the one approved R2
 * project (defense in depth on top of `readR2LiveConfig`'s own checks, which
 * already construct `projectUrl` solely from the hardcoded, approved
 * `COMMITTED_F_PROJECT_REF` — never from a generic env var).
 */
const realFetchImpl: R2FetchLike = async (url, init) => {
  assertApprovedHost(url);
  const response = await fetch(url, {
    method: init.method,
    headers: init.headers as Record<string, string>,
    ...(init.body !== undefined ? { body: init.body } : {}),
  });
  const fetchResponse: R2FetchResponse = {
    status: response.status,
    headers: { get: (name: string) => response.headers.get(name) },
    text: () => response.text(),
  };
  return fetchResponse;
};

/**
 * Real `pg.Client` wrapper. Mirrors the exact `sslmode`-stripping / explicit
 * `ssl` TLS quirk already discovered and reviewed in Task #65's smoke script
 * (r2-task65-smoke.ts) — see memory `phase3e2-task65-live-transport-first-contact`.
 */
class RealR2PgClient implements R2PgClientLike {
  private readonly real: PgClient;

  constructor(config: { readonly connectionString: string }) {
    assertApprovedConnectionString(config.connectionString);
    let sanitized = config.connectionString;
    try {
      const parsed = new URL(config.connectionString);
      parsed.searchParams.delete("sslmode");
      sanitized = parsed.toString();
    } catch {
      // Malformed URLs are already rejected by readR2LiveConfig before this
      // constructor can ever run against a real configuration; fall through
      // with the original string rather than masking an unexpected shape.
    }
    this.real = new PgClient({ connectionString: sanitized, ssl: { rejectUnauthorized: false } });
  }

  async connect(): Promise<void> {
    await this.real.connect();
  }

  async query<T = Record<string, unknown>>(text: string, params?: readonly unknown[]) {
    const queryResult = await this.real.query(text, params as unknown[] | undefined);
    return { rows: queryResult.rows as T[], rowCount: queryResult.rowCount ?? 0 };
  }

  async end(): Promise<void> {
    await this.real.end();
  }
}

/**
 * Reads the real, explicit R2-only env vars (never a generic SUPABASE_*
 * fallback — see r2-live-config.ts) and attaches the real (or, for tests
 * only, an injected fake) fetch/pg transports. Performs no I/O itself.
 */
export function buildR2LiveTask57ActivationConfiguration(
  env: Readonly<Record<string, string | undefined>>,
  overrides: R2LiveTask57EntrypointOverrides = {},
): R2LiveActivationConfiguration {
  const config = readR2LiveConfig(env);
  return {
    ...config,
    fetchImpl: overrides.fetchImpl ?? realFetchImpl,
    pgClientConstructor: overrides.pgClientConstructor ?? (RealR2PgClient as R2PgClientConstructor),
  };
}

/**
 * Assembles the ONE real Task 57 production runtime factory:
 *   - `task57LifecycleWiring` is the genuine R2 composition (Task #69),
 *     giving `ReviewedLane2Runtime.executeTask57Lifecycle` a real F/G1/G2/
 *     access-revocation/retained-evidence bundle;
 *   - the outer `g2Io` slot reuses that SAME already-branded
 *     `R2ProductionGIoAdapter` (`wiring.adapters.gIoAdapter`) so
 *     `createR2BoundProductionLane2RuntimeFactory`'s stricter no-fallback
 *     gate is satisfied without constructing a second G transport. This "G2"
 *     outer slot is never actually re-dispatched once
 *     `task57LifecycleWiring` is present — `executeAcceptanceFlow` reuses
 *     `task57GOutcome` for the "G2" entry in `REQUIRED_LANE2_SCENARIO_IDS`
 *     instead of calling `runtime.runScenario("G2", ...)` again (see
 *     runtime-factory.ts's `ReviewedLane2Runtime` and Task #69's own
 *     "G2 is not re-dispatched a second time" regression test);
 *   - `preflight` is a genuinely live check: it reads the real committed-F
 *     preflight (project ref/URL/migration 023 SHA/migration 024 absence)
 *     through the same real R2 execution adapter, and fails closed if the
 *     observed migration 023 SHA does not match the accepted value or
 *     migration 024 is not absent, before ever reporting the static `true`
 *     literals `LivePreflightResult` requires;
 *   - every other outer Lane 2 dependency (auth/fixture/scenario/cleanup)
 *     uses the existing accepted in-memory implementations, matching the
 *     documented scope boundary above;
 *   - `createCommittedFExecutionAdapter` is a documented, never-invoked
 *     throwing guard: `ReviewedLane2Runtime`'s constructor checks
 *     `task57LifecycleWiring` before this field (runtime-factory.ts), so it
 *     is structurally unreachable whenever `task57LifecycleWiring` is
 *     supplied, as it always is here. Making it throw (rather than quietly
 *     reusing a real adapter) turns "the old whole-lifecycle path was never
 *     invoked" into an observable, testable property instead of an
 *     unverified assumption.
 */
export function createR2LiveTask57ProductionRuntimeFactory(
  configuration: R2LiveActivationConfiguration,
): LiveRuntimeFactory {
  const task57LifecycleWiring = createR2LiveTask57LifecycleWiring(configuration);

  const preflight = async (): Promise<LivePreflightResult> => {
    const observed = await task57LifecycleWiring.adapters.execution.preflightCommittedF();
    if (observed.migration023Sha256 !== MIGRATION_023_SHA256) {
      throw new Error("R2 live Task 57 entrypoint: observed migration 023 SHA does not match the accepted value.");
    }
    if (observed.migration024Absent !== true) {
      throw new Error("R2 live Task 57 entrypoint: observed migration 024 is not absent.");
    }
    return {
      migrationSha256: observed.migration023Sha256,
      migration023Applied: true,
      migration024Absent: true,
      // The outer Lane 2 fixture/scenario scaffolding below is the
      // in-memory implementation (see this file's scope-boundary note), so
      // "absent"/"ready" are genuinely, statically true for it.
      fixtureIdsAbsent: true,
      lane2Ready: true,
    };
  };

  const auth = new InMemoryAuthLifecycle();
  const fixtureStore = new InMemoryExactFixtureStore();
  const scenarioIo = new InMemoryScenarioIo();

  const dependencies: ReviewedLiveRuntimeDependencies = {
    createAuthAdapters: (persona, context) => auth.createAdapters(persona, context),
    createAal1Session: (persona, context) => auth.createAal1Session(persona, context),
    createAal2Session: (persona, session, context) => auth.createAal2Session(persona, session, context),
    preflight,
    fixtureStore,
    scenarioIo,
    g2Io: task57LifecycleWiring.adapters.gIoAdapter,
    cleanupCatalog: new InMemoryCatalogCleanupIo(fixtureStore),
    authClosure: auth,
    createCommittedFExecutionAdapter: () => {
      throw new Error(
        "R2 live Task 57 entrypoint: the legacy whole-lifecycle committed-F execution adapter must never be invoked when task57LifecycleWiring is registered.",
      );
    },
    task57LifecycleWiring,
  };

  return createR2BoundProductionLane2RuntimeFactory(dependencies);
}
