/**
 * Task #58 tests — pg connection factory. Verifies lazy connection (no
 * `connect()` call until a method actually needs one), the begin/commit/
 * rollback state machine's fail-closed guards, and that constructing the
 * factory itself performs zero I/O (network-isolation proof).
 */
import { createR2PgConnectionFactory, type R2PgClientLike, type R2PgClientConstructor } from "./r2-live-pg";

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
async function passes(action: () => unknown | Promise<unknown>, message: string): Promise<void> {
  try {
    await action();
    checks += 1;
  } catch (error) {
    throw new Error(`${message}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

interface FakeCall {
  readonly kind: "connect" | "query" | "end";
  readonly text?: string;
}

function makeFakeClientConstructor(calls: FakeCall[]): R2PgClientConstructor {
  return class FakeClient implements R2PgClientLike {
    constructor(config: { readonly connectionString: string }) {
      expect(typeof config.connectionString === "string" && config.connectionString.length > 0, "the client must receive a non-empty connection string");
    }
    async connect(): Promise<void> {
      calls.push({ kind: "connect" });
    }
    async query<T>(text: string): Promise<{ rows: readonly T[]; rowCount: number }> {
      calls.push({ kind: "query", text });
      return { rows: [], rowCount: 0 };
    }
    async end(): Promise<void> {
      calls.push({ kind: "end" });
    }
  };
}

async function main(): Promise<void> {
  // --- Network-isolation proof: building the factory performs no I/O --------
  const constructionCalls: FakeCall[] = [];
  const factory = createR2PgConnectionFactory({
    databaseUrl: "postgresql://postgres.mponcjvkshoohlilgjcz:secret@aws-0-region.pooler.supabase.com:5432/postgres",
    ClientConstructor: makeFakeClientConstructor(constructionCalls),
  });
  expect(constructionCalls.length === 0, "constructing the factory must perform zero I/O");

  // --- Lazy connection: instantiating a connection object still performs no I/O ---
  const calls: FakeCall[] = [];
  const lazyFactory = createR2PgConnectionFactory({
    databaseUrl: "postgresql://postgres.mponcjvkshoohlilgjcz:secret@aws-0-region.pooler.supabase.com:5432/postgres",
    ClientConstructor: makeFakeClientConstructor(calls),
  });
  const conn = lazyFactory();
  expect(calls.length === 0, "obtaining a connection handle must not itself connect");
  expect(typeof conn.connectionId === "string" && conn.connectionId.length > 0, "a connection must carry a non-empty connectionId");

  // First real method call triggers exactly one connect().
  await passes(() => conn.query("SELECT 1"), "a query on a fresh connection must succeed");
  expect(calls.filter((c) => c.kind === "connect").length === 1, "the first query must trigger exactly one connect()");
  await passes(() => conn.query("SELECT 2"), "a second query must succeed");
  expect(calls.filter((c) => c.kind === "connect").length === 1, "a second query must not reconnect");

  // Each factory invocation yields a distinct connectionId.
  const connA = lazyFactory();
  const connB = lazyFactory();
  expect(connA.connectionId !== connB.connectionId, "distinct factory invocations must yield distinct connectionIds");

  // --- begin/commit/rollback state machine guards ---------------------------
  const txCalls: FakeCall[] = [];
  const txFactory = createR2PgConnectionFactory({
    databaseUrl: "postgresql://postgres.mponcjvkshoohlilgjcz:secret@aws-0-region.pooler.supabase.com:5432/postgres",
    ClientConstructor: makeFakeClientConstructor(txCalls),
  });
  const txConn = txFactory();
  await throws(() => txConn.commit(), "commit() before begin() must throw");
  await passes(() => txConn.rollback(), "rollback() with no open transaction must be a no-op, not throw");
  await passes(() => txConn.begin(), "begin() must succeed");
  await throws(() => txConn.begin(), "a second begin() on the same connection must throw (no nested transactions)");
  await passes(() => txConn.commit(), "commit() after begin() must succeed");
  await throws(() => txConn.commit(), "a second commit() with no open transaction must throw");
  await passes(() => txConn.close(), "close() must succeed and call end()");
  expect(txCalls.some((c) => c.kind === "end"), "close() must have called end() on the underlying client");
  expect(txCalls.some((c) => c.text === "BEGIN"), "begin() must issue a BEGIN statement");
  expect(txCalls.some((c) => c.text === "COMMIT"), "commit() must issue a COMMIT statement");

  console.log(`r2-live-pg.test.ts: ${checks} checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
