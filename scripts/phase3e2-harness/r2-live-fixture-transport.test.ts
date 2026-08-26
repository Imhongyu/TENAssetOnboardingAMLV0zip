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
  createCommittedFPlanFromManifest,
  type CommittedFManifest, type CommittedFFixtureKey, type CommittedFScenario,
  type ExpectedMutation, type ExpectedAuditEvent, type RequestReceipt,
} from "./committed-f-contract";
import { reconcileCommittedFScenario, type ScenarioStateObservation } from "./committed-f-validator";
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

  // =========================================================================
  // Task #63 -- canonical mutation-observation repair.
  // =========================================================================
  interface ObservationColumnRow {
    readonly table: string;
    readonly id: string;
    readonly columns: Readonly<Record<string, unknown>>;
  }
  interface ObservationAuditRow {
    readonly event_type: string;
    readonly user_id: string | null;
    readonly firm_id: string;
    readonly case_id: string | null;
    readonly entity_type: string;
    readonly entity_id: string;
    readonly old_value: unknown;
    readonly new_value: unknown;
  }
  function makeObservationConnection(
    columnRows: readonly ObservationColumnRow[],
    auditRows: readonly ObservationAuditRow[],
  ): R2PgConnection {
    const columnMap = new Map(columnRows.map((row) => [`${row.table}:${row.id}`, row.columns]));
    return {
      connectionId: "observation-conn",
      async begin() {},
      async commit() {},
      async rollback() {},
      async close() {},
      async query<T>(text: string, params?: readonly unknown[]) {
        if (text.startsWith("SELECT count(*)::text AS count FROM security_events")) {
          return { rows: [{ count: "0" }] as unknown as T[], rowCount: 1 };
        }
        if (text === "SELECT event_type, user_id, firm_id, case_id, entity_type, entity_id, old_value, new_value FROM audit_events WHERE entity_id = $1") {
          const entityId = String(params?.[0]);
          const rows = auditRows.filter((row) => row.entity_id === entityId);
          return { rows: rows as unknown as T[], rowCount: rows.length } as R2PgQueryResult<T>;
        }
        const columnsMatch = text.match(/^SELECT ([a-z_, ]+) FROM (\S+) WHERE id = \$1$/);
        if (columnsMatch) {
          const columns = columnsMatch[1].split(",").map((c) => c.trim());
          const table = columnsMatch[2];
          const row = columnMap.get(`${table}:${String(params?.[0])}`);
          if (!row) return { rows: [], rowCount: 0 } as R2PgQueryResult<T>;
          const projected: Record<string, unknown> = {};
          for (const c of columns) projected[c] = row[c] ?? null;
          return { rows: [projected] as unknown as T[], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 } as R2PgQueryResult<T>;
      },
    };
  }
  function auditRowFor(event: ExpectedAuditEvent): ObservationAuditRow {
    return {
      event_type: event.eventType,
      user_id: event.actorUserId ?? null,
      firm_id: event.firmId,
      case_id: event.caseId ?? null,
      entity_type: event.entityType,
      entity_id: event.entityId,
      old_value: null,
      new_value: null,
    };
  }
  function satisfyingColumnRow(mutation: ExpectedMutation, actorEvent: ExpectedAuditEvent | undefined): ObservationColumnRow {
    if (mutation.column === "row") {
      if (mutation.table === "cases") {
        const parts = mutation.post.split("/");
        return { table: "cases", id: mutation.rowId, columns: { firm_id: actorEvent?.firmId, status: parts[1], created_by: actorEvent?.actorUserId } };
      }
      if (mutation.table === "cpi_evidence_links") return { table: mutation.table, id: mutation.rowId, columns: { removed_at: null } };
      if (mutation.table === "cpi_assessments") return { table: mutation.table, id: mutation.rowId, columns: { superseded_at: null } };
    }
    if (mutation.column === "removed_at/removed_by") {
      return { table: mutation.table, id: mutation.rowId, columns: { removed_at: "2030-06-01T00:00:00Z", removed_by: actorEvent?.actorUserId } };
    }
    return { table: mutation.table, id: mutation.rowId, columns: { [mutation.column]: mutation.post } };
  }
  function actorEventFor(scenario: CommittedFScenario, mutation: ExpectedMutation): ExpectedAuditEvent | undefined {
    return scenario.expectedAuditEvents.find((event) => event.entityId === mutation.rowId);
  }
  function sameMutationShape(left: ExpectedMutation, right: ExpectedMutation): boolean {
    return left.table === right.table && left.rowId === right.rowId && left.column === right.column
      && left.pre === right.pre && left.post === right.post;
  }

  const observationManifest = buildFullManifest("R2LIVEFIXTURETEST00005");
  const observationPlan = createCommittedFPlanFromManifest(observationManifest);
  const observationScenarioIds = ["F3", "F4", "F5", "F6", "F8", "F9", "F10", "F11", "F12"] as const;

  // === F3 regression: the reader must independently re-verify (not just echo) the row-creation mutation ===
  const f3Scenario = observationPlan.scenarios.find((s) => s.id === "F3") as CommittedFScenario;
  {
    const columnRows = f3Scenario.expectedMutations.map((m) => satisfyingColumnRow(m, actorEventFor(f3Scenario, m)));
    const auditRows = f3Scenario.expectedAuditEvents.map(auditRowFor);
    const transport63 = createR2LiveFixtureTransport({ openConnection: () => makeObservationConnection(columnRows, auditRows) });
    const observation = await passes(() => transport63.readScenarioObservation(f3Scenario), "F3 readScenarioObservation must succeed against a satisfying database state");
    expect(observation.actualMutations.length === 1, `F3 must report exactly its one real created-case mutation (saw ${observation.actualMutations.length})`);
    expect(sameMutationShape(observation.actualMutations[0], f3Scenario.expectedMutations[0]), "F3's observed mutation must be field-identical to the frozen expected mutation, not a reconstruction");
    expect(observation.actualMutations[0] === f3Scenario.expectedMutations[0], "F3's observed mutation must be the exact same frozen object reference (echoed, never rebuilt)");
  }

  // === per-scenario positive reconciliation: F4, F5, F6, F8, F9, F10, F11, F12 ===
  for (const scenarioId of observationScenarioIds) {
    const scenario = observationPlan.scenarios.find((s) => s.id === scenarioId) as CommittedFScenario;
    const columnRows = scenario.expectedMutations.map((m) => satisfyingColumnRow(m, actorEventFor(scenario, m)));
    const auditRows = scenario.expectedAuditEvents.map(auditRowFor);
    const transport63 = createR2LiveFixtureTransport({ openConnection: () => makeObservationConnection(columnRows, auditRows) });
    const observation = await passes(
      () => transport63.readScenarioObservation(scenario),
      `${scenarioId} readScenarioObservation must succeed against a satisfying database state`,
    );
    expect(
      observation.actualMutations.length === scenario.expectedMutations.length,
      `${scenarioId} must report every one of its ${scenario.expectedMutations.length} expected mutations (saw ${observation.actualMutations.length})`,
    );
    for (const mutation of scenario.expectedMutations) {
      expect(
        observation.actualMutations.some((actual) => actual === mutation),
        `${scenarioId} must echo back the exact frozen mutation object for ${mutation.table}/${mutation.rowId}/${mutation.column}`,
      );
    }
  }

  // === F7's two mutating subchecks (index 0 and index 4) via readF7SubcheckObservation ===
  const f7Scenario = observationPlan.scenarios.find((s) => s.id === "F7") as CommittedFScenario;
  const f7Sub0: CommittedFScenario = { ...f7Scenario, expectedMutations: [f7Scenario.expectedMutations[0]], expectedAuditEvents: [f7Scenario.expectedAuditEvents[0]] };
  const f7Sub4: CommittedFScenario = { ...f7Scenario, expectedMutations: [f7Scenario.expectedMutations[1]], expectedAuditEvents: [f7Scenario.expectedAuditEvents[1]] };
  for (const [label, subScenario, requestIndex] of [["F7 subcheck 0 (effective-role link)", f7Sub0, 0], ["F7 subcheck 4 (admin remove)", f7Sub4, 4]] as const) {
    const columnRows = subScenario.expectedMutations.map((m) => satisfyingColumnRow(m, actorEventFor(subScenario, m)));
    const auditRows = subScenario.expectedAuditEvents.map(auditRowFor);
    const transport63 = createR2LiveFixtureTransport({ openConnection: () => makeObservationConnection(columnRows, auditRows) });
    const observation = await passes(
      () => transport63.readF7SubcheckObservation(f7Scenario.requests[requestIndex], subScenario),
      `${label} must succeed against a satisfying database state`,
    );
    expect(observation.actualMutations.length === 1, `${label} must report exactly its one real mutation`);
    expect(observation.actualMutations[0] === subScenario.expectedMutations[0], `${label} must echo back the exact frozen mutation object`);
  }

  // === negative observations: fail closed, never a synthesized match =====
  const negManifest = buildFullManifest("R2LIVEFIXTURETEST00006");
  const negPlan = createCommittedFPlanFromManifest(negManifest);
  const negF3 = negPlan.scenarios.find((s) => s.id === "F3") as CommittedFScenario;
  const negF4 = negPlan.scenarios.find((s) => s.id === "F4") as CommittedFScenario;
  const negF7 = negPlan.scenarios.find((s) => s.id === "F7") as CommittedFScenario;
  const negF9 = negPlan.scenarios.find((s) => s.id === "F9") as CommittedFScenario;

  async function observeWith(scenario: CommittedFScenario, columnRows: readonly ObservationColumnRow[]): Promise<ScenarioStateObservation> {
    const auditRows = scenario.expectedAuditEvents.map(auditRowFor);
    const transport63 = createR2LiveFixtureTransport({ openConnection: () => makeObservationConnection(columnRows, auditRows) });
    return transport63.readScenarioObservation(scenario);
  }

  // Missing row entirely: no column row for the created case at all.
  {
    const observation = await passes(() => observeWith(negF3, []), "F3 negative (missing row) must not throw");
    expect(observation.actualMutations.length === 0, "F3 with no created row must report zero actual mutations, never a fabricated match");
  }
  // Wrong firm.
  {
    const good = satisfyingColumnRow(negF3.expectedMutations[0], actorEventFor(negF3, negF3.expectedMutations[0]));
    const wrongFirm = { ...good, columns: { ...good.columns, firm_id: "00000000-0000-0000-0000-00000000dead" } };
    const observation = await passes(() => observeWith(negF3, [wrongFirm]), "F3 negative (wrong firm) must not throw");
    expect(observation.actualMutations.length === 0, "F3 with a mismatched firm_id must report zero actual mutations");
  }
  // Wrong status.
  {
    const good = satisfyingColumnRow(negF3.expectedMutations[0], actorEventFor(negF3, negF3.expectedMutations[0]));
    const wrongStatus = { ...good, columns: { ...good.columns, status: "Approved" } };
    const observation = await passes(() => observeWith(negF3, [wrongStatus]), "F3 negative (wrong status) must not throw");
    expect(observation.actualMutations.length === 0, "F3 with a mismatched status must report zero actual mutations");
  }
  // Wrong owner (created_by).
  {
    const good = satisfyingColumnRow(negF3.expectedMutations[0], actorEventFor(negF3, negF3.expectedMutations[0]));
    const wrongOwner = { ...good, columns: { ...good.columns, created_by: "00000000-0000-0000-0000-00000000beef" } };
    const observation = await passes(() => observeWith(negF3, [wrongOwner]), "F3 negative (wrong owner) must not throw");
    expect(observation.actualMutations.length === 0, "F3 with a mismatched created_by must report zero actual mutations");
  }
  // Wrong literal field value (F4 client_name).
  {
    const wrongField = { table: "cases", id: negF4.expectedMutations[0].rowId, columns: { client_name: "SOMETHING_ELSE_ENTIRELY" } };
    const observation = await passes(() => observeWith(negF4, [wrongField]), "F4 negative (wrong field value) must not throw");
    expect(observation.actualMutations.length === 0, "F4 with a mismatched client_name must report zero actual mutations");
  }
  // Missing created row (F8-style, checked via F3's row shape already above; here cross-checked for an unrelated table -- cpi_assessments-shaped -- with zero rows).
  {
    const negF8 = negPlan.scenarios.find((s) => s.id === "F8") as CommittedFScenario;
    const observation = await passes(() => observeWith(negF8, []), "F8 negative (missing created assessment row) must not throw");
    expect(observation.actualMutations.length === 0, "F8 with no created assessment row must report zero actual mutations");
  }
  // Wrong soft-delete state: removed_at still null (link never actually removed).
  {
    const removalMutation = negF7.expectedMutations[1];
    const wrongState = { table: removalMutation.table, id: removalMutation.rowId, columns: { removed_at: null, removed_by: null } };
    const subScenario: CommittedFScenario = { ...negF7, expectedMutations: [removalMutation], expectedAuditEvents: [negF7.expectedAuditEvents[1]] };
    const auditRows = subScenario.expectedAuditEvents.map(auditRowFor);
    const transport63 = createR2LiveFixtureTransport({ openConnection: () => makeObservationConnection([wrongState], auditRows) });
    const observation = await passes(
      () => transport63.readF7SubcheckObservation(negF7.requests[4], subScenario),
      "F7 negative (soft-delete never happened) must not throw",
    );
    expect(observation.actualMutations.length === 0, "F7 admin-remove subcheck with removed_at still null must report zero actual mutations");
  }
  // Wrong soft-delete owner: removed_at set, but removed_by does not match the real actor.
  {
    const removalMutation = negF7.expectedMutations[1];
    const wrongOwner = { table: removalMutation.table, id: removalMutation.rowId, columns: { removed_at: "2030-06-01T00:00:00Z", removed_by: "00000000-0000-0000-0000-00000000feed" } };
    const subScenario: CommittedFScenario = { ...negF7, expectedMutations: [removalMutation], expectedAuditEvents: [negF7.expectedAuditEvents[1]] };
    const auditRows = subScenario.expectedAuditEvents.map(auditRowFor);
    const transport63 = createR2LiveFixtureTransport({ openConnection: () => makeObservationConnection([wrongOwner], auditRows) });
    const observation = await passes(
      () => transport63.readF7SubcheckObservation(negF7.requests[4], subScenario),
      "F7 negative (soft-delete wrong owner) must not throw",
    );
    expect(observation.actualMutations.length === 0, "F7 admin-remove subcheck with a mismatched removed_by must report zero actual mutations");
  }
  // Wrong link state: the "active link" row exists but has already been (soft-)removed.
  {
    const linkMutation = negF9.expectedMutations[0];
    const removedLink = { table: linkMutation.table, id: linkMutation.rowId, columns: { removed_at: "2030-06-01T00:00:00Z" } };
    const observation = await passes(() => observeWith(negF9, [removedLink]), "F9 negative (link already removed) must not throw");
    expect(observation.actualMutations.length === 0, "F9 with a removed (not active) link row must report zero actual mutations");
  }
  // Cross-run row: a row with the right shape exists, but keyed under a different (foreign) ID than this mutation's rowId.
  {
    const good = satisfyingColumnRow(negF3.expectedMutations[0], actorEventFor(negF3, negF3.expectedMutations[0]));
    const crossRun = { ...good, id: "11111111-1111-1111-1111-111111111111" };
    const observation = await passes(() => observeWith(negF3, [crossRun]), "F3 negative (cross-run row) must not throw");
    expect(observation.actualMutations.length === 0, "F3 must never match a satisfying row belonging to a different (foreign) row ID");
  }
  // Unexpected extra business delta: reconcileCommittedFScenario (pre-existing, untouched validator code) must
  // still independently reject an observation that reports a mutation the scenario never expected -- proving
  // the new reader's bounded, expected-only design composes correctly with the strict reconciliation gate.
  {
    const f1Scenario = negPlan.scenarios.find((s) => s.id === "F1") as CommittedFScenario;
    const f1Receipt: RequestReceipt = {
      requestId: f1Scenario.requests[0].requestId,
      statusClass: "4xx",
      normalizedClass: "AUTHORIZATION_OR_VALIDATION",
      returnedObject: false,
      attempts: 1,
      sanitizedBody: null,
    };
    const bogusObservation: ScenarioStateObservation = {
      actualMutations: [{ table: "cases", rowId: "unexpected-row", column: "row", pre: "absent", post: "bogus", onDenial: "empty" }],
      actualAuditEvents: [],
      actualSecurityEventCount: 0,
    };
    const reconciliation = reconcileCommittedFScenario(f1Scenario, [f1Receipt], bogusObservation);
    expect(reconciliation.passed === false, "reconcileCommittedFScenario must reject an observation reporting an unexpected mutation");
    expect(reconciliation.unexpectedBusinessDeltaCount === 1, "reconcileCommittedFScenario must count exactly one unexpected business delta for the bogus mutation");
  }

  console.log(`r2-live-fixture-transport.test.ts: ${checks} checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
