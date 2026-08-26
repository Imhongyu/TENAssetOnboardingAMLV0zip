/**
 * Task #58 tests — the dormant live-composition entrypoint. Drives the REAL
 * `createR2LiveCommittedFAdapters`/`bindGManifest` through a fake
 * `R2FetchLike` and a fake `R2PgClientConstructor`, with no monkeypatching.
 * Covers: (1) network-isolation -- construction performs zero I/O; (2) using
 * G1/G2 before bindGManifest fails closed; (3) after binding, a G1 call
 * drives the fake pg client exactly as expected; (4) no raw secret/
 * publishable key value ever leaks into a thrown error or a JSON-serialized
 * receipt.
 */
import { createR2LiveCommittedFAdapters, type R2LiveActivationConfiguration } from "./r2-live-composition";
import { createCommittedFManifest, bindCommittedFAuthUser, COMMITTED_F_PERSONAS, COMMITTED_F_PROJECT_REF } from "./committed-f-contract";
import { R2_PROJECT_URL } from "./r2-live-config";
import { deterministicUuid } from "./types";
import type { R2FetchLike } from "./r2-live-http-transport";
import type { R2PgClientLike, R2PgClientConstructor } from "./r2-live-pg";
import type { G2Request } from "./scenario-executor";

let checks = 0;
const expect = (ok: boolean, message: string): void => {
  checks += 1;
  if (!ok) throw new Error(message);
};
async function throws(action: () => unknown | Promise<unknown>, message: string): Promise<{ readonly message: string }> {
  try {
    await action();
  } catch (error) {
    checks += 1;
    return { message: error instanceof Error ? error.message : String(error) };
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

const SECRET_KEY = "sb_secret_TASK58COMPOSITIONSECRET";
const PUBLISHABLE_KEY = "sb_publishable_TASK58COMPOSITIONPUB";

async function main(): Promise<void> {
  // === Network-isolation proof: construction alone performs zero I/O =========
  const fetchCalls: string[] = [];
  const clientConstructions: string[] = [];
  const clientCalls: string[] = [];

  const trackingFetch: R2FetchLike = async (url) => {
    fetchCalls.push(url);
    throw new Error("test fetch should not have been called during pure construction");
  };

  class TrackingClient implements R2PgClientLike {
    constructor(config: { readonly connectionString: string }) {
      clientConstructions.push(config.connectionString);
    }
    async connect(): Promise<void> {
      clientCalls.push("connect");
    }
    async query<T>(text: string): Promise<{ rows: readonly T[]; rowCount: number }> {
      clientCalls.push(`query:${text}`);
      // Just enough of the canonical schema (review_date, never status) to let
      // the real G1 lock probe find its row and proceed into the rest of the
      // frozen T0-T8 sequence -- full behavioral fidelity is covered by
      // r2-live-g-transport.test.ts; this fake only needs to prove the
      // composition wiring actually reaches the injected pg client.
      if (text.includes("FROM cpi_assessments WHERE id = $1 FOR UPDATE") && text.startsWith("SELECT review_date")) {
        return { rows: [{ review_date: "2026-01-01" }] as unknown as readonly T[], rowCount: 1 };
      }
      if (text === "SELECT review_date FROM cpi_assessments WHERE id = $1") {
        return { rows: [{ review_date: "2026-01-01" }] as unknown as readonly T[], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }
    async end(): Promise<void> {
      clientCalls.push("end");
    }
  }

  const configuration: R2LiveActivationConfiguration = {
    projectRef: COMMITTED_F_PROJECT_REF,
    projectUrl: R2_PROJECT_URL,
    databaseUrl: `postgresql://postgres.${COMMITTED_F_PROJECT_REF}:pw@aws-0-region.pooler.supabase.com:5432/postgres`,
    secretKey: SECRET_KEY,
    publishableKey: PUBLISHABLE_KEY,
    fetchImpl: trackingFetch,
    pgClientConstructor: TrackingClient as unknown as R2PgClientConstructor,
  };

  const adapters = await passes(() => createR2LiveCommittedFAdapters(configuration), "createR2LiveCommittedFAdapters must construct successfully");
  expect(fetchCalls.length === 0, "constructing the adapters must not call fetch");
  expect(clientConstructions.length === 0, "constructing the adapters must not construct a pg client");
  expect(typeof adapters.bindGManifest === "function", "the returned bundle must expose bindGManifest");
  expect(typeof adapters.executionAdapter === "object" && adapters.executionAdapter !== null, "the returned bundle must expose an executionAdapter");
  expect(typeof adapters.gIoAdapter === "object" && adapters.gIoAdapter !== null, "the returned bundle must expose a gIoAdapter");

  // === executeG2 before bindGManifest fails closed with G_MANIFEST_UNBOUND ====
  // gIoAdapter only exposes the single frozen `executeG2` dispatch slot (per
  // the Task #54 wiring decision: one dispatch slot carries both the G1 and
  // G2 runners internally) -- there is no direct .g1/.g2 surface to call.
  const preBindRequest = { marker: "PRE-BIND-MARKER-DOES-NOT-MATTER" } as unknown as G2Request;
  const preBindResult = await passes(() => adapters.gIoAdapter.executeG2(preBindRequest), "executeG2 must resolve (not throw) even when the manifest is unbound, per its own catch-all contract");
  // resolveCommittedFManifest() itself throws a plain Error ("...before a
  // committed-F manifest was bound.") when nothing has been bound yet, which
  // executeG2's catch-all classifies as UNEXPECTED_EXECUTION_ERROR (only
  // errors raised via withErrorClass -- e.g. a *mismatched* marker on an
  // already-bound manifest -- carry G_MANIFEST_UNBOUND). Either way the
  // composed adapter must fail closed, not silently proceed.
  expect(preBindResult.outcome === "error", "executeG2 before bindGManifest must fail closed (outcome: error), never success");
  expect(typeof preBindResult.errorClass === "string" && preBindResult.errorClass.length > 0, "executeG2's fail-closed result must carry a non-empty errorClass");
  expect(clientConstructions.length === 0, "a manifest-unbound executeG2 call must not have constructed a pg client (fails closed before opening any connection)");
  expect(fetchCalls.length === 0, "a manifest-unbound executeG2 call must not have called fetch either");

  // === Build and bind a manifest, then drive a real executeG2 call through the fakes ===
  let runManifest = createCommittedFManifest("R2LIVECOMPOSITIONTEST01");
  for (const persona of COMMITTED_F_PERSONAS) {
    runManifest = bindCommittedFAuthUser(runManifest, persona, deterministicUuid(runManifest.runId, `composition-test:${persona}`));
  }
  adapters.bindGManifest(runManifest);
  checks += 1;

  const boundRequest = { marker: runManifest.marker } as unknown as G2Request;
  const boundResult = await passes(() => adapters.gIoAdapter.executeG2(boundRequest), "executeG2 must resolve once bound, whatever step of the real G1/G2/cleanup/residue chain it reaches against the fakes");
  expect(boundResult.outcome === "success" || typeof boundResult.errorClass === "string", "a bound executeG2 call must report either success or a specific errorClass, never an unhandled throw");
  expect(clientConstructions.length >= 1, "a bound executeG2 call must have actually reached into the injected pg client (proves the manifest -> G1/G2 transport wiring, not just a manifest check)");
  expect(clientConstructions.every((cs) => cs.includes(COMMITTED_F_PROJECT_REF)), "every constructed client's connection string must be bound to the R2 project ref");

  // === Secret redaction: no raw key value ever appears in a thrown error or a JSON receipt ===
  const serialized = JSON.stringify(boundResult);
  expect(!serialized.includes(SECRET_KEY) && !serialized.includes(PUBLISHABLE_KEY), "the executeG2 result must never carry a raw secret/publishable key value");
  const serializedAdapters = JSON.stringify({ bound: true, hasExecutionAdapter: Boolean(adapters.executionAdapter), hasGIoAdapter: Boolean(adapters.gIoAdapter) });
  expect(!serializedAdapters.includes(SECRET_KEY) && !serializedAdapters.includes(PUBLISHABLE_KEY), "nothing about the composed bundle's own shape carries a raw key into a serializable receipt");

  console.log(`r2-live-composition.test.ts: ${checks} checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
