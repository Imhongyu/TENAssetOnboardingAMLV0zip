/**
 * Task #58 tests — the generic, table-allowlisted fixture/evidence/cleanup
 * transport. Covers the documented representative-subset bootstrap success
 * path, the fail-closed aggregated error for uncovered keys, preflight,
 * ownership revalidation, residue/retained-referent reads, and Class-A
 * cleanup, all against a fake `R2PgConnection` (no real database).
 */
import { createR2LiveFixtureTransport, R2_FIXTURE_INSERT_PLANS, assertR2FixtureCoverageComplete } from "./r2-live-fixture-transport";
import {
  createCommittedFManifest, bindCommittedFAuthUser, COMMITTED_F_PERSONAS,
  type CommittedFManifest, type CommittedFFixtureKey,
} from "./committed-f-contract";
import { MIGRATION_023_SHA256, deterministicUuid } from "./types";
import type { R2PgConnection, R2PgQueryResult } from "./r2-live-pg";

let checks = 0;
const expect = (ok: boolean, message: string): void => {
  checks += 1;
  if (!ok) throw new Error(message);
};
async function throws(action: () => unknown | Promise<unknown>, message: string): Promise<void> {
  try {
    await action();
  } catch {
    checks += 1;
    return;
  }
  throw new Error(message);
}
async function passes<T>(action: () => T | Promise<T>, message: string): Promise<T> {
  try {
    const result = await action();
    checks += 1;
    return result;
  } catch (error) {
    throw new Error(`${message}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

// Task #58R1 raised registry coverage from 11/57 to the full 57/57 committed-F
// keys, so COVERED_KEYS now equals every real fixtureIds key -- there is no
// naturally-occurring uncovered subset left to build a "partial manifest"
// from. buildFullManifest below just returns the real 57-key manifest;
// buildManifestWithBogusKey (further down) is what now exercises the
// fail-closed uncovered-key path, by injecting a synthetic key the registry
// was never meant to cover.
const COVERED_KEYS = Object.keys(R2_FIXTURE_INSERT_PLANS) as CommittedFFixtureKey[];

function buildFullManifest(runId: string): CommittedFManifest {
  let manifest = createCommittedFManifest(runId);
  for (const persona of COMMITTED_F_PERSONAS) {
    manifest = bindCommittedFAuthUser(manifest, persona, deterministicUuid(manifest.runId, `fixture-transport-test:${persona}`));
  }
  return manifest;
}

interface FakeRow {
  readonly table: string;
  readonly id: string;
}

function makeFakeConnection(log: string[], existingRows: FakeRow[]): R2PgConnection {
  return {
    connectionId: "fixture-conn",
    async begin() { log.push("BEGIN"); },
    async commit() { log.push("COMMIT"); },
    async rollback() { log.push("ROLLBACK"); },
    async close() { log.push("CLOSE"); },
    async query<T>(text: string, params?: readonly unknown[]) {
      log.push(text);
      if (text.startsWith("INSERT INTO")) {
        return { rows: [], rowCount: 1 } as R2PgQueryResult<T>;
      }
      if (text.startsWith("SELECT proname FROM pg_proc WHERE proname = $1")) {
        return { rows: params?.[0] === "fn_create_case" ? [{ proname: "fn_create_case" }] : [] } as unknown as R2PgQueryResult<T>;
      }
      if (text.startsWith("SELECT proname FROM pg_proc WHERE proname ILIKE $1")) {
        return { rows: [], rowCount: 0 } as R2PgQueryResult<T>;
      }
      if (text.startsWith("SELECT id FROM")) {
        const table = text.match(/SELECT id FROM (\S+)/)?.[1];
        const id = params?.[0];
        const found = existingRows.some((row) => row.table === table && row.id === id);
        return { rows: found ? [{ id }] : [], rowCount: found ? 1 : 0 } as unknown as R2PgQueryResult<T>;
      }
      if (text.startsWith("SELECT count(*)::text AS count FROM security_events")) {
        return { rows: [{ count: "0" }] as unknown as T[], rowCount: 1 };
      }
      if (text.startsWith("SELECT event_type, actor_user_id")) {
        return { rows: [], rowCount: 0 } as R2PgQueryResult<T>;
      }
      if (text.startsWith("DELETE FROM")) {
        const table = text.match(/DELETE FROM (\S+)/)?.[1];
        const id = params?.[0];
        const existed = existingRows.some((row) => row.table === table && row.id === id);
        return { rows: [], rowCount: existed ? 1 : 0 } as R2PgQueryResult<T>;
      }
      return { rows: [], rowCount: 0 } as R2PgQueryResult<T>;
    },
  };
}

async function main(): Promise<void> {
  // === registry exhaustiveness: every committed-F key has a plan, no stray extras ===
  await passes(async () => assertR2FixtureCoverageComplete(), "assertR2FixtureCoverageComplete must not throw now that the registry covers all 57 committed-F keys");

  // === bootstrapFixtureGraph: success across the full 57/57 committed-F manifest ===
  const bootstrapLog: string[] = [];
  const transport = createR2LiveFixtureTransport({ openConnection: () => makeFakeConnection(bootstrapLog, []) });
  const fullManifest = buildFullManifest("R2LIVEFIXTURETEST00001");
  const bootstrapResult = await passes(
    () => transport.bootstrapFixtureGraph({ manifest: fullManifest }),
    "bootstrapFixtureGraph must succeed for the real, full 57-key manifest now that coverage is complete",
  );
  expect(bootstrapResult.fixtureGraphProvisioned === true, "bootstrapFixtureGraph must report fixtureGraphProvisioned: true");
  expect(bootstrapResult.rows.length === COVERED_KEYS.length, "bootstrapFixtureGraph must materialize exactly one row per covered key");
  expect(bootstrapResult.rows.length === 57, "bootstrapFixtureGraph must materialize exactly 57 rows for the full committed-F manifest");
  // Many of the 57 keys' plans issue more than one INSERT (dedicated support
  // chains for KYC/PI evidence facts and F12 evidence links, shared-catalog
  // rows via getOrCreateShared, dedicated cpi_scope_config rows per
  // assessment-family key) -- so the only structural invariant here is "at
  // least one INSERT per covered key", not a 1:1 count.
  expect(
    bootstrapLog.filter((l) => l.startsWith("INSERT INTO")).length >= COVERED_KEYS.length,
    "bootstrapFixtureGraph must issue at least one INSERT per covered key",
  );
  expect(bootstrapLog.includes("COMMIT"), "bootstrapFixtureGraph must commit on success");
  // FIRM_A must be inserted before F1_CASE (dependency ordering).
  const firmAIndex = bootstrapLog.findIndex((l) => l.startsWith("INSERT INTO firms") && l.includes("id"));
  const caseIndex = bootstrapLog.findIndex((l) => l.startsWith("INSERT INTO cases"));
  expect(firmAIndex !== -1 && caseIndex !== -1 && firmAIndex < caseIndex, "topologicalInsertOrder must insert FIRM_A before F1_CASE");
  // Every one of the 57 keys' rows must actually be present, not just the count.
  expect(
    COVERED_KEYS.every((key) => bootstrapResult.rows.some((row) => row.key === key)),
    "bootstrapFixtureGraph must materialize a row for every one of the 57 committed-F keys, not just a representative subset",
  );

  // === bootstrapFixtureGraph: fail-closed, aggregated error when a key is uncovered ===
  // The real registry is now exhaustive (57/57), so this path is exercised by
  // injecting a manifest whose fixtureIds carries one synthetic key the
  // registry was never meant to know about -- proving the fail-closed gap
  // detection still works even though it can no longer be triggered by any
  // real committed-F manifest.
  const bogusManifest = buildFullManifest("R2LIVEFIXTURETEST00002");
  const manifestWithBogusKey = Object.freeze({
    ...bogusManifest,
    fixtureIds: Object.freeze({ ...bogusManifest.fixtureIds, BOGUS_UNCOVERED_KEY: "00000000-0000-0000-0000-000000000000" }),
  }) as unknown as CommittedFManifest;
  const bogusLog: string[] = [];
  const bogusTransport = createR2LiveFixtureTransport({ openConnection: () => makeFakeConnection(bogusLog, []) });
  let caughtMessage = "";
  try {
    await bogusTransport.bootstrapFixtureGraph({ manifest: manifestWithBogusKey });
    throw new Error("expected bootstrapFixtureGraph to fail closed on a manifest carrying an uncovered key");
  } catch (error) {
    caughtMessage = error instanceof Error ? error.message : String(error);
  }
  checks += 1;
  const requiredKeyCount = Object.keys(manifestWithBogusKey.fixtureIds).length;
  expect(caughtMessage.includes(`${COVERED_KEYS.length} of`), "the fail-closed error must state how many keys are covered");
  expect(caughtMessage.includes(`${requiredKeyCount}`), "the fail-closed error must state the total required key count");
  expect(caughtMessage.includes("BOGUS_UNCOVERED_KEY"), "the fail-closed error must name the missing key");
  expect(bogusLog.filter((l) => l.startsWith("INSERT INTO")).length === 0, "a fail-closed bootstrap must not have issued any INSERT before detecting the gap");

  // === preflightCommittedF =====================================================
  const preflightLog: string[] = [];
  const preflightTransport = createR2LiveFixtureTransport({ openConnection: () => makeFakeConnection(preflightLog, []) });
  const preflight = await passes(() => preflightTransport.preflightCommittedF(), "preflightCommittedF must succeed when fn_create_case is present and no migration_024 routine exists");
  expect(preflight.projectRef === "mponcjvkshoohlilgjcz", "preflightCommittedF must report the R2 project ref");
  expect(preflight.migration023Sha256 === MIGRATION_023_SHA256, "preflightCommittedF must report the frozen migration 023 SHA-256");
  expect(preflight.migration024Absent === true, "preflightCommittedF must report migration024Absent: true when no such routine exists");

  const missingFnLog: string[] = [];
  const missingFnTransport = createR2LiveFixtureTransport({
    openConnection: () => {
      const conn = makeFakeConnection(missingFnLog, []);
      return {
        ...conn,
        query: (async <T,>(text: string, params?: readonly unknown[]): Promise<R2PgQueryResult<T>> =>
          text.includes("proname = $1") ? { rows: [], rowCount: 0 } : conn.query<T>(text, params)) as R2PgConnection["query"],
      };
    },
  });
  await throws(() => missingFnTransport.preflightCommittedF(), "preflightCommittedF must fail when fn_create_case is absent");

  const migration024Log: string[] = [];
  const migration024Transport = createR2LiveFixtureTransport({
    openConnection: () => {
      const conn = makeFakeConnection(migration024Log, []);
      return {
        ...conn,
        query: (async <T,>(text: string, params?: readonly unknown[]): Promise<R2PgQueryResult<T>> =>
          text.includes("ILIKE $1")
            ? ({ rows: [{ proname: "fn_migration_024_marker" }], rowCount: 1 } as unknown as R2PgQueryResult<T>)
            : conn.query<T>(text, params)) as R2PgConnection["query"],
      };
    },
  });
  await throws(() => migration024Transport.preflightCommittedF(), "preflightCommittedF must fail when a migration-024-named routine is found");

  // === revalidateFixtureOwnership =============================================
  const ownershipManifest = buildFullManifest("R2LIVEFIXTURETEST00003");
  const existing: FakeRow[] = [{ table: "cases", id: ownershipManifest.fixtureIds.F1_CASE }];
  const ownershipTransport = createR2LiveFixtureTransport({ openConnection: () => makeFakeConnection([], existing) });
  const makeInstruction = (table: string, id: string, allowedOperation: "delete-exact" | "retain-until-disposal" | "never-mutate") => ({
    class: "A" as const,
    table,
    id,
    ownerProof: ownershipManifest.marker,
    allowedOperation,
    postcondition: "row absent",
  });
  const present = await passes(
    () =>
      ownershipTransport.revalidateFixtureOwnership({
        manifest: ownershipManifest,
        instruction: makeInstruction("cases", ownershipManifest.fixtureIds.F1_CASE, "delete-exact"),
      }),
    "revalidateFixtureOwnership must succeed for an allowlisted table",
  );
  expect(present === true, "revalidateFixtureOwnership must report true for a row that exists");
  const absent = await passes(
    () => ownershipTransport.revalidateFixtureOwnership({ manifest: ownershipManifest, instruction: makeInstruction("cases", "not-a-real-id", "delete-exact") }),
    "revalidateFixtureOwnership must succeed (not throw) for a row that does not exist",
  );
  expect(absent === false, "revalidateFixtureOwnership must report false for a row that does not exist");
  await throws(
    () => ownershipTransport.revalidateFixtureOwnership({ manifest: ownershipManifest, instruction: makeInstruction("not_allowlisted", "x", "delete-exact") }),
    "revalidateFixtureOwnership must refuse a non-allowlisted table",
  );

  // === cleanupClassA ===========================================================
  const cleanupManifest = buildFullManifest("R2LIVEFIXTURETEST00004");
  const cleanupExisting: FakeRow[] = [{ table: "cases", id: cleanupManifest.fixtureIds.F1_CASE }];
  const cleanupLog: string[] = [];
  const cleanupTransport = createR2LiveFixtureTransport({ openConnection: () => makeFakeConnection(cleanupLog, cleanupExisting) });
  const cleanupInstruction = (table: string, id: string, allowedOperation: "delete-exact" | "retain-until-disposal" | "never-mutate") => ({
    class: "A" as const,
    table,
    id,
    ownerProof: cleanupManifest.marker,
    allowedOperation,
    postcondition: "row absent",
  });
  const cleanupResult = await passes(
    () =>
      cleanupTransport.cleanupClassA({
        manifest: cleanupManifest,
        targets: [cleanupInstruction("cases", cleanupManifest.fixtureIds.F1_CASE, "delete-exact")],
      }),
    "cleanupClassA must succeed for an allowlisted, delete-exact target",
  );
  expect(cleanupResult.receipts.length === 1 && cleanupResult.receipts[0].affectedCount === 1, "cleanupClassA must report affectedCount 1 for a row that existed");
  expect(cleanupResult.unexpectedResidueCount === 0, "cleanupClassA must report zero unexpected residue when the delete affected exactly one row");
  expect(cleanupLog.includes("COMMIT"), "cleanupClassA must commit on success");

  await throws(
    () =>
      cleanupTransport.cleanupClassA({
        manifest: cleanupManifest,
        targets: [cleanupInstruction("cases", "x", "retain-until-disposal")],
      }),
    "cleanupClassA must refuse a non-delete-exact operation",
  );

  console.log(`r2-live-fixture-transport.test.ts: ${checks} checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
