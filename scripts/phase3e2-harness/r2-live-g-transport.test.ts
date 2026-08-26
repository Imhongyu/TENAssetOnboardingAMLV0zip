/**
 * Task #58R1 tests — concrete Postgres transports for G1/G2 and the
 * auxiliary Class-A cleanup/residue transports, repaired against the Task
 * #60 canonical schema (review_date / superseded_at / superseded_by /
 * audit_events.entity_id / security_events.resource_id, never
 * cpi_assessments.status or case_audit_log). Drives a small in-memory fake
 * Postgres so no real database is touched, while exercising the real
 * SAVEPOINT/rollback and INSERT/UPDATE control flow this module implements,
 * and runs the actual frozen executeR2G1T0T8 / executeR2G2T0T10 sequences
 * end-to-end against it.
 */
import {
  createR2LiveG1Transport,
  createR2LiveG2Transport,
  createR2LiveGAuxiliaryCleanupTransport,
  createR2LiveGAuxiliaryResidueTransport,
} from "./r2-live-g-transport";
import { executeR2G1T0T8, executeR2G2T0T10 } from "./r2-concrete-production-adapter";
import type { R2PgConnection, R2PgQueryResult } from "./r2-live-pg";
import { createCommittedFManifest, bindCommittedFAuthUser, COMMITTED_F_PERSONAS } from "./committed-f-contract";
import { deterministicUuid } from "./types";
import { createR2AuxiliaryFixtureManifest } from "./r2-auxiliary-fixture-manifest";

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

function buildManifest(runId: string) {
  let manifest = createCommittedFManifest(runId);
  for (const persona of COMMITTED_F_PERSONAS) {
    manifest = bindCommittedFAuthUser(manifest, persona, deterministicUuid(runId, `g-transport-test:${persona}`));
  }
  return manifest;
}

// --- A tiny in-memory relational fake standing in for cpi_assessments / audit_events / security_events ---

interface FakeAssessmentRow {
  review_date: string | null;
  superseded_at: string | null;
  superseded_by: string | null;
  firm_id: string; case_id: string; pi_case_classification_id: string; classification_code_snapshot: string;
  cpi_scope_config_id: string; scope_code_snapshot: string; scope_label_snapshot: string; questionnaire_version_id: string; created_by: string;
}
interface FakeDb {
  assessments: Map<string, FakeAssessmentRow>;
  auditEvents: { entity_id: string }[];
  securityEvents: { resource_id: string }[];
}

function makeFakeDb(): FakeDb {
  return { assessments: new Map(), auditEvents: [], securityEvents: [] };
}

function baseAssessmentRow(overrides: Partial<FakeAssessmentRow> = {}): FakeAssessmentRow {
  return {
    review_date: "2026-01-01", superseded_at: null, superseded_by: null,
    firm_id: "firm-1", case_id: "case-1", pi_case_classification_id: "pic-1", classification_code_snapshot: "RETAIL",
    cpi_scope_config_id: "scope-1", scope_code_snapshot: "FULL", scope_label_snapshot: "Full CPI", questionnaire_version_id: "qv-1", created_by: "user-1",
    ...overrides,
  };
}

/** Backs an `R2PgConnection` with the shared `db`, honoring statement_timeout-triggered lock contention on the row-lock/no-op-UPDATE pair G1 relies on. */
function makeFakeConnection(connectionId: string, calls: string[], db: FakeDb, lockedBy: { current: string | undefined }): R2PgConnection {
  let statementTimeoutMs: number | undefined;
  return {
    connectionId,
    async begin() { calls.push(`${connectionId}.BEGIN`); },
    async commit() { calls.push(`${connectionId}.COMMIT`); },
    async rollback() { calls.push(`${connectionId}.ROLLBACK`); },
    async close() { calls.push(`${connectionId}.CLOSE`); },
    async query<T>(text: string, params: readonly unknown[] = []): Promise<R2PgQueryResult<T>> {
      calls.push(`${connectionId}.QUERY ${text}`);
      const empty = { rows: [], rowCount: 0 } as R2PgQueryResult<T>;

      if (text.startsWith("SET LOCAL statement_timeout")) {
        statementTimeoutMs = Number(text.match(/= (\d+)/)?.[1]);
        return empty;
      }
      if (text.startsWith("SAVEPOINT") || text.startsWith("ROLLBACK TO SAVEPOINT")) return empty;

      if (text === "SELECT review_date FROM cpi_assessments WHERE id = $1 FOR UPDATE") {
        const row = db.assessments.get(params[0] as string);
        if (!row) return empty;
        lockedBy.current = connectionId;
        return { rows: [{ review_date: row.review_date }] as unknown as T[], rowCount: 1 };
      }
      if (text === "UPDATE cpi_assessments SET review_date = review_date WHERE id = $1") {
        // Simulates a second connection blocked by another connection's row lock, timing out.
        if (lockedBy.current && lockedBy.current !== connectionId && statementTimeoutMs !== undefined) {
          const error = new Error("canceling statement due to statement timeout") as Error & { code: string };
          error.code = "57014";
          throw error;
        }
        if (statementTimeoutMs === undefined) throw new Error("test connection issued a conflicting update without setting a statement_timeout first");
        return { rows: [], rowCount: 1 };
      }
      if (text === "SELECT review_date FROM cpi_assessments WHERE id = $1") {
        const row = db.assessments.get(params[0] as string);
        return row ? { rows: [{ review_date: row.review_date }] as unknown as T[], rowCount: 1 } : empty;
      }

      if (text === "UPDATE cpi_assessments SET review_date = review_date WHERE id = $1 AND superseded_at IS NULL") {
        const row = db.assessments.get(params[0] as string);
        return { rows: [], rowCount: row && row.superseded_at === null ? 1 : 0 };
      }

      if (text.startsWith("SELECT firm_id, case_id, pi_case_classification_id") && text.includes("FOR UPDATE")) {
        const row = db.assessments.get(params[0] as string);
        return row ? { rows: [{ ...row }] as unknown as T[], rowCount: 1 } : empty;
      }
      if (text.startsWith("INSERT INTO cpi_assessments")) {
        const [id, firm_id, case_id, pi_case_classification_id, classification_code_snapshot, cpi_scope_config_id, scope_code_snapshot, scope_label_snapshot, questionnaire_version_id, created_by] = params as string[];
        if (db.assessments.has(id)) throw new Error("duplicate key value violates unique constraint");
        db.assessments.set(id, baseAssessmentRow({
          firm_id, case_id, pi_case_classification_id, classification_code_snapshot,
          cpi_scope_config_id, scope_code_snapshot, scope_label_snapshot, questionnaire_version_id, created_by,
          review_date: null, superseded_at: null, superseded_by: null,
        }));
        return { rows: [], rowCount: 1 };
      }
      if (text === "UPDATE cpi_assessments SET superseded_at = now(), superseded_by = $2 WHERE id = $1") {
        const row = db.assessments.get(params[0] as string);
        if (!row) return { rows: [], rowCount: 0 };
        row.superseded_at = "2026-08-26T00:00:00Z";
        row.superseded_by = params[1] as string;
        return { rows: [], rowCount: 1 };
      }
      if (text.startsWith("INSERT INTO audit_events")) {
        db.auditEvents.push({ entity_id: params[3] as string });
        return { rows: [], rowCount: 1 };
      }
      if (text === "SELECT superseded_at FROM cpi_assessments WHERE id = $1") {
        const row = db.assessments.get(params[0] as string);
        return row ? { rows: [{ superseded_at: row.superseded_at }] as unknown as T[], rowCount: 1 } : empty;
      }
      if (text.startsWith("SELECT superseded_at, (SELECT count")) {
        const prior = db.assessments.get(params[0] as string);
        const successorExists = db.assessments.has(params[1] as string);
        return { rows: [{ superseded_at: prior?.superseded_at ?? null, successor: successorExists ? "1" : "0" }] as unknown as T[], rowCount: 1 };
      }
      if (text === "SELECT count(*)::text AS count FROM cpi_assessments WHERE id = $1") {
        return { rows: [{ count: db.assessments.has(params[0] as string) ? "1" : "0" }] as unknown as T[], rowCount: 1 };
      }
      if (text === "UPDATE cpi_assessments SET superseded_by = NULL WHERE id = $1 AND superseded_by = $2") {
        const row = db.assessments.get(params[0] as string);
        if (row && row.superseded_by === params[1]) { row.superseded_by = null; return { rows: [], rowCount: 1 }; }
        return { rows: [], rowCount: 0 };
      }
      if (text === "DELETE FROM cpi_assessments WHERE id = $1") {
        const existed = db.assessments.delete(params[0] as string);
        return { rows: [], rowCount: existed ? 1 : 0 };
      }
      if (text === "SELECT count(*)::text AS count FROM audit_events WHERE entity_id = $1") {
        return { rows: [{ count: String(db.auditEvents.filter((e) => e.entity_id === params[0]).length) }] as unknown as T[], rowCount: 1 };
      }
      if (text === "SELECT count(*)::text AS count FROM security_events WHERE resource_id = $1") {
        return { rows: [{ count: String(db.securityEvents.filter((e) => e.resource_id === params[0]).length) }] as unknown as T[], rowCount: 1 };
      }
      throw new Error(`unhandled fake query in r2-live-g-transport.test.ts: ${text}`);
    },
  };
}

async function main(): Promise<void> {
  // === G1: lock-timeout / SAVEPOINT behavior, run through the real executeR2G1T0T8 sequence =====
  const g1Db = makeFakeDb();
  g1Db.assessments.set("assessment-locked-1", baseAssessmentRow());
  const g1Calls: string[] = [];
  const g1Locked = { current: undefined as string | undefined };
  let g1Opened = 0;
  const g1Transport = createR2LiveG1Transport({
    openConnection: () => { g1Opened += 1; return makeFakeConnection(`g1-conn-${g1Opened}`, g1Calls, g1Db, g1Locked); },
    lockedAssessmentId: () => "assessment-locked-1",
  });
  await passes(
    () => executeR2G1T0T8(() => g1Transport.openConnection(), g1Transport.readers),
    "executeR2G1T0T8 must complete against the fake review_date/audit/security-backed transport",
  );
  expect(g1Calls.some((c) => c.includes("SAVEPOINT r2_g1_conflicting_update") && !c.includes("ROLLBACK")), "attemptConflictingUpdate must open a SAVEPOINT before the risky UPDATE");
  expect(g1Calls.some((c) => c.includes("ROLLBACK TO SAVEPOINT r2_g1_conflicting_update")), "attemptConflictingUpdate must roll back to the savepoint after a 57014, keeping the outer transaction usable");
  expect(g1Db.assessments.get("assessment-locked-1")?.review_date === "2026-01-01", "G1's whole rollback-isolated sequence must leave review_date unchanged");

  // A non-57014 error during the conflicting update must propagate, not be swallowed as blocked-timeout.
  const throwingDb = makeFakeDb();
  throwingDb.assessments.set("assessment-locked-1", baseAssessmentRow());
  let thirdOpened = 0;
  const throwingTransport = createR2LiveG1Transport({
    openConnection: () => {
      thirdOpened += 1;
      const conn = makeFakeConnection(`g1-throw-${thirdOpened}`, [], throwingDb, { current: undefined });
      return { ...conn, query: async (text: string, params?: readonly unknown[]) => {
        if (text.startsWith("UPDATE cpi_assessments SET review_date = review_date WHERE id = $1") && !text.includes("AND superseded_at")) {
          throw new Error("simulated unrelated failure, not a timeout");
        }
        return conn.query(text, params);
      } };
    },
    lockedAssessmentId: () => "assessment-locked-1",
  });
  const throwingConn = throwingTransport.openConnection();
  await throwingConn.begin();
  await throws(() => throwingConn.attemptConflictingUpdate(), "a non-57014 error during the conflicting update must propagate, not be treated as blocked-timeout");
  await throwingConn.rollback();

  // === G2: supersede + rollback, run through the real executeR2G2T0T10 sequence =================
  const g2Db = makeFakeDb();
  g2Db.assessments.set("assessment-prior-1", baseAssessmentRow());
  const g2Calls: string[] = [];
  let g2Opened = 0;
  const g2Transport = createR2LiveG2Transport({
    openConnection: () => { g2Opened += 1; return makeFakeConnection(`g2-conn-${g2Opened}`, g2Calls, g2Db, { current: undefined }); },
    priorAssessmentId: () => "assessment-prior-1",
    successorAssessmentId: () => "assessment-successor-1",
  });
  await passes(
    () => executeR2G2T0T10(() => g2Transport.openConnection(), g2Transport.readers),
    "executeR2G2T0T10 must complete against the fake superseded_at/superseded_by/audit_events-backed transport",
  );
  const priorFinal = g2Db.assessments.get("assessment-prior-1");
  expect(!!priorFinal?.superseded_at, "the prior assessment row must be retained and marked superseded after the full G2 sequence");
  expect(!g2Db.assessments.has("assessment-successor-1"), "the successor row's effects must be gone after cleanupRemovableSuccessorEffects");
  expect(g2Db.auditEvents.filter((e) => e.entity_id === "assessment-prior-1").length === 1, "writeSupersession must record exactly one audit_events row keyed by the prior assessment's id");
  expect(g2Calls.some((c) => c.includes("SAVEPOINT r2_g2_stale_action")), "rejectStaleAction must use a SAVEPOINT");
  expect(g2Calls.some((c) => c.includes("UPDATE cpi_assessments SET superseded_by = NULL WHERE id = $1 AND superseded_by = $2")), "cleanupRemovableSuccessorEffects must clear the prior row's superseded_by FK before deleting the successor row");

  // A stale supersede attempt against an already-superseded row must be rejected (0 rows matched), never silently accepted.
  const staleDb = makeFakeDb();
  staleDb.assessments.set("already-superseded", baseAssessmentRow({ superseded_at: "2026-01-01T00:00:00Z", superseded_by: "some-successor" }));
  const staleTransport = createR2LiveG2Transport({
    openConnection: () => makeFakeConnection("g2-stale-1", [], staleDb, { current: undefined }),
    priorAssessmentId: () => "already-superseded",
    successorAssessmentId: () => "unused-successor",
  });
  const staleConn = staleTransport.openConnection();
  await staleConn.begin();
  await passes(() => staleConn.rejectStaleAction(), "rejectStaleAction must resolve (not throw) when it correctly finds zero matching rows to reject");
  await staleConn.rollback();

  // === Auxiliary Class-A cleanup transport ===================================
  const manifest = buildManifest("R2LIVEGTRANSPORTTEST01");
  const cleanupCalls: string[] = [];
  const deletedIds = new Set<string>();
  const cleanupConn: R2PgConnection = {
    connectionId: "cleanup-1",
    async begin() { cleanupCalls.push("BEGIN"); },
    async commit() { cleanupCalls.push("COMMIT"); },
    async rollback() { cleanupCalls.push("ROLLBACK"); },
    async close() { cleanupCalls.push("CLOSE"); },
    async query<T>(text: string, params?: readonly unknown[]) {
      cleanupCalls.push(text);
      if (text.startsWith("DELETE FROM")) {
        deletedIds.add(String(params?.[0]));
        return { rows: [], rowCount: 1 } as R2PgQueryResult<T>;
      }
      return { rows: [], rowCount: 0 } as R2PgQueryResult<T>;
    },
  };
  const cleanupTransport = createR2LiveGAuxiliaryCleanupTransport({ openConnection: () => cleanupConn });
  const cleanupResult = await passes(
    () =>
      cleanupTransport.cleanupAuxiliaryClassA({
        manifest,
        targets: [{ key: "FUND_A", table: "cases", id: "row-1", marker: manifest.marker, firmId: manifest.fixtureIds.FIRM_A }],
      }),
    "cleanupAuxiliaryClassA must succeed for an allowlisted table with a marker matching the manifest",
  );
  expect(cleanupResult.receipts.length === 1 && cleanupResult.receipts[0].deleted, "cleanupAuxiliaryClassA must report a deleted receipt");
  expect(deletedIds.has("row-1"), "cleanupAuxiliaryClassA must actually issue the DELETE with the target id");

  await throws(
    () =>
      cleanupTransport.cleanupAuxiliaryClassA({
        manifest,
        targets: [{ key: "FUND_A", table: "not_an_allowlisted_table", id: "row-2", marker: manifest.marker, firmId: manifest.fixtureIds.FIRM_A }],
      }),
    "cleanupAuxiliaryClassA must refuse a non-allowlisted table",
  );
  await throws(
    () =>
      cleanupTransport.cleanupAuxiliaryClassA({
        manifest,
        targets: [{ key: "FUND_A", table: "cases", id: "row-3", marker: "SOME-OTHER-MARKER", firmId: manifest.fixtureIds.FIRM_A }],
      }),
    "cleanupAuxiliaryClassA must refuse a target whose marker does not match the current manifest",
  );

  // === Auxiliary residue transport ===========================================
  const auxiliary = createR2AuxiliaryFixtureManifest(manifest);
  const existingIds = new Set<string>();
  // Pretend every non-Class-A record still exists except the first one encountered.
  let firstSeen = false;
  const residueConn: R2PgConnection = {
    connectionId: "residue-1",
    async begin() {},
    async commit() {},
    async rollback() {},
    async close() {},
    async query<T>(text: string, params?: readonly unknown[]) {
      if (text.startsWith("SELECT id FROM")) {
        if (!firstSeen) {
          firstSeen = true;
          return { rows: [], rowCount: 0 } as R2PgQueryResult<T>; // unexpectedly missing -> residue
        }
        existingIds.add(String(params?.[0]));
        return { rows: [{ id: params?.[0] }] as unknown as T[], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 } as R2PgQueryResult<T>;
    },
  };
  const residueTransport = createR2LiveGAuxiliaryResidueTransport({ openConnection: () => residueConn });
  const residueObservation = await passes(
    () => residueTransport.readAuxiliaryResidue({ manifest, auxiliary }),
    "readAuxiliaryResidue must succeed against allowlisted tables",
  );
  expect(residueObservation.unexpectedMutableResidue.length === 1, "readAuxiliaryResidue must report exactly the one candidate whose row was unexpectedly missing");
  expect(
    residueObservation.retainedReferents.length === Object.values(auxiliary.records).filter((r) => r.cleanupClass !== "A").length,
    "readAuxiliaryResidue must consider every non-Class-A record a retained candidate",
  );

  console.log(`r2-live-g-transport.test.ts: ${checks} checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
