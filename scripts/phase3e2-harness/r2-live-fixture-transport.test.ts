/**
 * Task #58 tests — the generic, table-allowlisted fixture/evidence/cleanup
 * transport. Covers the documented representative-subset bootstrap success
 * path, the fail-closed aggregated error for uncovered keys, preflight,
 * ownership revalidation, residue/retained-referent reads, and Class-A
 * cleanup, all against a fake `R2PgConnection` (no real database).
 */
import { createR2LiveFixtureTransport, R2_FIXTURE_INSERT_PLANS } from "./r2-live-fixture-transport";
import { createCommittedFManifest, type CommittedFManifest, type CommittedFFixtureKey } from "./committed-f-contract";
import { MIGRATION_023_SHA256 } from "./types";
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

const COVERED_KEYS = Object.keys(R2_FIXTURE_INSERT_PLANS) as CommittedFFixtureKey[];

/** A hand-built manifest whose fixtureIds contain ONLY the covered keys (a real fixtureIds record has all 57). */
function buildPartialManifest(runId: string): CommittedFManifest {
  const full = createCommittedFManifest(runId);
  const fixtureIds = Object.fromEntries(COVERED_KEYS.map((key) => [key, full.fixtureIds[key]])) as Record<CommittedFFixtureKey, string>;
  return Object.freeze({ ...full, fixtureIds: Object.freeze(fixtureIds) });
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
  // === bootstrapFixtureGraph: success on the documented representative subset ===
  const bootstrapLog: string[] = [];
  const transport = createR2LiveFixtureTransport({ openConnection: () => makeFakeConnection(bootstrapLog, []) });
  const partialManifest = buildPartialManifest("R2LIVEFIXTURETEST00001");
  const bootstrapResult = await passes(
    () => transport.bootstrapFixtureGraph({ manifest: partialManifest }),
    "bootstrapFixtureGraph must succeed for a manifest whose fixtureIds are exactly the covered-key subset",
  );
  expect(bootstrapResult.fixtureGraphProvisioned === true, "bootstrapFixtureGraph must report fixtureGraphProvisioned: true");
  expect(bootstrapResult.rows.length === COVERED_KEYS.length, "bootstrapFixtureGraph must materialize exactly one row per covered key");
  expect(bootstrapLog.filter((l) => l.startsWith("INSERT INTO")).length === COVERED_KEYS.length, "bootstrapFixtureGraph must issue exactly one INSERT per covered key");
  expect(bootstrapLog.includes("COMMIT"), "bootstrapFixtureGraph must commit on success");
  // FIRM_A must be inserted before F1_CASE (dependency ordering).
  const firmAIndex = bootstrapLog.findIndex((l) => l.startsWith("INSERT INTO firms") && l.includes("id"));
  const caseIndex = bootstrapLog.findIndex((l) => l.startsWith("INSERT INTO cases"));
  expect(firmAIndex !== -1 && caseIndex !== -1 && firmAIndex < caseIndex, "topologicalInsertOrder must insert FIRM_A before F1_CASE");

  // === bootstrapFixtureGraph: fail-closed, aggregated error on the full 57-key manifest ===
  const fullManifest = createCommittedFManifest("R2LIVEFIXTURETEST00002");
  const fullLog: string[] = [];
  const fullTransport = createR2LiveFixtureTransport({ openConnection: () => makeFakeConnection(fullLog, []) });
  let caughtMessage = "";
  try {
    await fullTransport.bootstrapFixtureGraph({ manifest: fullManifest });
    throw new Error("expected bootstrapFixtureGraph to fail closed on the full 57-key manifest");
  } catch (error) {
    caughtMessage = error instanceof Error ? error.message : String(error);
  }
  checks += 1;
  const requiredKeyCount = Object.keys(fullManifest.fixtureIds).length;
  const uncoveredKeys = Object.keys(fullManifest.fixtureIds).filter((key) => !COVERED_KEYS.includes(key as CommittedFFixtureKey));
  expect(caughtMessage.includes(`${COVERED_KEYS.length} of`), "the fail-closed error must state how many keys are covered");
  expect(caughtMessage.includes(`${requiredKeyCount}`), "the fail-closed error must state the total required key count");
  expect(uncoveredKeys.every((key) => caughtMessage.includes(key)), "the fail-closed error must name every missing key");
  expect(fullLog.filter((l) => l.startsWith("INSERT INTO")).length === 0, "a fail-closed bootstrap must not have issued any INSERT before detecting the gap");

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
  const ownershipManifest = buildPartialManifest("R2LIVEFIXTURETEST00003");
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
  const cleanupManifest = buildPartialManifest("R2LIVEFIXTURETEST00004");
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
