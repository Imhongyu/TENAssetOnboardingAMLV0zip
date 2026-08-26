/**
 * Task #58 tests — concrete Postgres transports for G1/G2 and the auxiliary
 * Class-A cleanup/residue transports. Drives fake `R2PgConnection`s so no
 * real database is touched, while exercising the real SAVEPOINT/rollback
 * and supersede/rollback control flow this module implements.
 */
import {
  createR2LiveG1Transport,
  createR2LiveG2Transport,
  createR2LiveGAuxiliaryCleanupTransport,
  createR2LiveGAuxiliaryResidueTransport,
} from "./r2-live-g-transport";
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

/** A fake connection backed by an in-memory `status` cell and a simulated statement_timeout. */
function makeFakeConnection(connectionId: string, calls: string[], state: { status: string }): R2PgConnection {
  let statementTimeoutMs: number | undefined;
  return {
    connectionId,
    async begin() {
      calls.push(`${connectionId}.BEGIN`);
    },
    async commit() {
      calls.push(`${connectionId}.COMMIT`);
    },
    async rollback() {
      calls.push(`${connectionId}.ROLLBACK`);
    },
    async close() {
      calls.push(`${connectionId}.CLOSE`);
    },
    async query<T>(text: string, params?: readonly unknown[]): Promise<R2PgQueryResult<T>> {
      calls.push(`${connectionId}.QUERY ${text}`);
      if (text.startsWith("SET LOCAL statement_timeout")) {
        statementTimeoutMs = Number(text.match(/= (\d+)/)?.[1]);
        return { rows: [], rowCount: 0 } as R2PgQueryResult<T>;
      }
      if (text.startsWith("SAVEPOINT") || text.startsWith("ROLLBACK TO SAVEPOINT")) {
        return { rows: [], rowCount: 0 } as R2PgQueryResult<T>;
      }
      if (text.startsWith("SELECT status FROM cpi_assessments WHERE id = $1 FOR UPDATE")) {
        return { rows: [{ status: state.status }] as unknown as T[], rowCount: 1 };
      }
      if (text.startsWith("UPDATE cpi_assessments SET status = status WHERE id = $1")) {
        // Simulates a second connection blocked by the row lock, timing out.
        if (statementTimeoutMs !== undefined) {
          const error = new Error("canceling statement due to statement timeout") as Error & { code: string };
          error.code = "57014";
          throw error;
        }
        throw new Error("test connection issued a conflicting update without setting a statement_timeout first");
      }
      if (text.startsWith("SELECT status FROM cpi_assessments WHERE id = $1") && !text.includes("FOR UPDATE")) {
        return { rows: [{ status: state.status }] as unknown as T[], rowCount: 1 };
      }
      if (text.startsWith("SELECT count(*)::text AS count FROM case_audit_log") || text.startsWith("SELECT count(*)::text AS count FROM security_events")) {
        return { rows: [{ count: "0" }] as unknown as T[], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 } as R2PgQueryResult<T>;
    },
  };
}

async function main(): Promise<void> {
  // === G1: lock-timeout / SAVEPOINT behavior =================================
  const g1Calls: string[] = [];
  const g1State = { status: "ACTIVE" };
  let g1Opened = 0;
  const g1Transport = createR2LiveG1Transport({
    openConnection: () => {
      g1Opened += 1;
      return makeFakeConnection(`g1-conn-${g1Opened}`, g1Calls, g1State);
    },
    lockedAssessmentId: () => "assessment-locked-1",
  });

  const lockingConn = g1Transport.openConnection();
  await passes(() => lockingConn.begin(), "G1 locking connection begin() must succeed");
  await passes(() => lockingConn.lockLockedAssessment(), "G1 lockLockedAssessment must succeed and capture the baseline status");

  const blockedConn = g1Transport.openConnection();
  await passes(() => blockedConn.begin(), "G1 blocked connection begin() must succeed");
  const outcome = await passes(() => blockedConn.attemptConflictingUpdate(), "attemptConflictingUpdate must resolve, not throw, on a simulated 57014 timeout");
  expect(outcome === "blocked-timeout", "attemptConflictingUpdate must report blocked-timeout on statement_timeout (57014)");
  expect(g1Calls.some((c) => c.includes("SAVEPOINT r2_g1_conflicting_update") && !c.includes("ROLLBACK")), "attemptConflictingUpdate must open a SAVEPOINT before the risky UPDATE");
  expect(g1Calls.some((c) => c.includes("ROLLBACK TO SAVEPOINT r2_g1_conflicting_update")), "attemptConflictingUpdate must roll back to the savepoint after a 57014, keeping the outer transaction usable");

  // The blocked connection's outer transaction must still be usable afterward.
  await passes(() => blockedConn.assertNoWrite(), "assertNoWrite must still work on the blocked connection after the savepoint rollback (transaction not aborted)");
  await passes(() => lockingConn.assertLockedRowUnchanged(), "assertLockedRowUnchanged must succeed on the locking connection");

  // A non-57014 error must propagate rather than being swallowed.
  let thirdOpened = 0;
  const throwingTransport = createR2LiveG1Transport({
    openConnection: () => {
      thirdOpened += 1;
      const conn = makeFakeConnection(`g1-throw-${thirdOpened}`, [], { status: "ACTIVE" });
      return {
        ...conn,
        query: async (text: string, params?: readonly unknown[]) => {
          if (text.startsWith("UPDATE cpi_assessments")) throw new Error("simulated unrelated failure, not a timeout");
          return conn.query(text, params);
        },
      };
    },
    lockedAssessmentId: () => "assessment-locked-1",
  });
  const throwingConn = throwingTransport.openConnection();
  await throwingConn.begin();
  await throws(() => throwingConn.attemptConflictingUpdate(), "a non-57014 error during the conflicting update must propagate, not be treated as blocked-timeout");

  // === G2: supersede + rollback ==============================================
  const g2State = { status: "ACTIVE" };
  const g2Calls: string[] = [];
  let g2Opened = 0;
  let supersedeCalled = 0;
  const g2Transport = createR2LiveG2Transport({
    openConnection: () => {
      g2Opened += 1;
      return makeFakeConnection(`g2-conn-${g2Opened}`, g2Calls, g2State);
    },
    priorAssessmentId: () => "assessment-prior-1",
    successorAssessmentId: () => "assessment-successor-1",
    supersedeRpc: async () => {
      supersedeCalled += 1;
      g2State.status = "SUPERSEDED";
    },
  });
  const g2conn = g2Transport.openConnection();
  await passes(() => g2conn.begin(), "G2 begin() must succeed");
  await passes(() => g2conn.writeSupersession(), "G2 writeSupersession must delegate to the injected supersedeRpc");
  expect(supersedeCalled === 1, "writeSupersession must call the supersede RPC exactly once");
  await passes(() => g2conn.commit(), "G2 commit() must succeed");
  await passes(() => g2conn.observeCommittedSupersession(), "observeCommittedSupersession must see the committed SUPERSEDED status");
  await passes(() => g2conn.rejectStaleAction(), "rejectStaleAction must run under a savepoint and roll back cleanly");
  expect(g2Calls.some((c) => c.includes("SAVEPOINT r2_g2_stale_action")), "rejectStaleAction must use a SAVEPOINT");
  await passes(() => g2conn.rollback(), "G2 rollback() must succeed and close the connection");
  expect(g2Calls.some((c) => c === "g2-conn-1.CLOSE"), "G2 rollback() must close the underlying connection");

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
        targets: [{ key: "FUND_A", table: "cpi_evidence_links", id: "row-3", marker: "SOME-OTHER-MARKER", firmId: manifest.fixtureIds.FIRM_A }],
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
