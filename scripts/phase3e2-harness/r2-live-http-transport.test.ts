/**
 * Task #58 tests — concrete R2 HTTP transport.
 * Covers 2xx/4xx/5xx status mapping, ambiguous multi-row 2xx rejection,
 * non-JSON body rejection, the frozen request-order cursor, apikey header
 * injection, and the unauthenticated-without-publishable-key tripwire (a
 * network-isolation-relevant safety property: no request is ever sent).
 */
import {
  COMMITTED_F_REQUEST_ORDER,
  createR2LiveHttpTransport,
  createR2RequestSequenceCursor,
  mapR2ResponseToOperationResult,
  type R2FetchLike,
  type R2FetchResponse,
} from "./r2-live-http-transport";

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

function fakeResponse(status: number, body: string, contentType: string | null = "application/json"): R2FetchResponse {
  return {
    status,
    headers: { get: (name: string) => (name.toLowerCase() === "content-type" ? contentType : null) },
    text: async () => body,
  };
}

async function main(): Promise<void> {
  // --- COMMITTED_F_REQUEST_ORDER / cursor ------------------------------------
  expect(COMMITTED_F_REQUEST_ORDER.length > 0, "the frozen request order must be non-empty");
  expect(new Set(COMMITTED_F_REQUEST_ORDER).size === COMMITTED_F_REQUEST_ORDER.length, "the frozen request order must have no duplicate request IDs");

  const cursor = createR2RequestSequenceCursor();
  expect(cursor.position === 0, "a fresh cursor must start at position 0");
  const first = cursor.next();
  expect(first === COMMITTED_F_REQUEST_ORDER[0], "cursor.next() must return the first frozen request ID first");
  expect(cursor.position === 1, "cursor.position must advance after next()");
  for (let i = 1; i < COMMITTED_F_REQUEST_ORDER.length; i += 1) cursor.next();
  await throws(async () => cursor.next(), "cursor must throw once every frozen request ID has been consumed");

  // --- mapR2ResponseToOperationResult status classes -------------------------
  const okSingle = await mapR2ResponseToOperationResult("req-1", fakeResponse(200, JSON.stringify([{ id: "row-1" }])));
  expect(okSingle.receipt.statusClass === "2xx", "a 200 with a single-element array must map to statusClass 2xx");
  expect(okSingle.receipt.returnedObject === true, "a single-row 2xx array must report returnedObject: true");
  expect((okSingle.receipt as { returnedId?: string }).returnedId === "row-1", "returnedId must be extracted from the single returned row");

  const okEmpty = await mapR2ResponseToOperationResult("req-2", fakeResponse(200, JSON.stringify([])));
  expect(okEmpty.receipt.returnedObject === false, "an empty 2xx array must report returnedObject: false");

  const clientError = await mapR2ResponseToOperationResult("req-3", fakeResponse(403, JSON.stringify({ message: "forbidden" })));
  expect(clientError.receipt.statusClass === "4xx", "a 403 must map to statusClass 4xx");

  const serverError = await mapR2ResponseToOperationResult("req-4", fakeResponse(503, ""));
  expect(serverError.receipt.statusClass === "5xx", "a 503 must map to statusClass 5xx");
  expect(serverError.receipt.sanitizedBody === undefined, "a 5xx result must not attempt to parse a body");

  await throws(
    async () => mapR2ResponseToOperationResult("req-5", fakeResponse(200, JSON.stringify([{ id: "a" }, { id: "b" }]))),
    "an ambiguous multi-row 2xx response must throw rather than guess",
  );
  await throws(
    async () => mapR2ResponseToOperationResult("req-6", fakeResponse(200, "<html>not json</html>", "text/html")),
    "a non-JSON 2xx body must throw rather than be silently accepted",
  );
  await throws(
    async () => mapR2ResponseToOperationResult("req-7", fakeResponse(200, "{not valid json", null)),
    "a body that fails to JSON.parse must throw",
  );
  await throws(
    async () => mapR2ResponseToOperationResult("req-8", fakeResponse(101, "")),
    "an unhandled ambiguous status code must throw rather than be silently mapped",
  );

  // --- createR2LiveHttpTransport dispatch: apikey injection + happy path -----
  const calls: { readonly url: string; readonly init: unknown }[] = [];
  const fetchImpl: R2FetchLike = async (url, init) => {
    calls.push({ url, init });
    return fakeResponse(200, JSON.stringify([{ id: "case-1" }]));
  };
  const transport = createR2LiveHttpTransport({
    fetchImpl,
    secretKey: "sb_secret_test12345678",
    publishableKey: "sb_publishable_test12345678",
    cursor: createR2RequestSequenceCursor(),
  });

  await passes(
    () =>
      transport.dispatchAuthenticated({
        url: "https://mponcjvkshoohlilgjcz.supabase.co/rest/v1/cases",
        method: "GET",
        headers: { Authorization: "Bearer user-jwt", Accept: "application/json" },
      }),
    "authenticated dispatch of a well-formed request must succeed",
  );
  expect(calls.length === 1, "authenticated dispatch must call fetch exactly once (no retries)");
  const authHeaders = (calls[0].init as { readonly headers: Record<string, string> }).headers;
  expect(authHeaders.apikey === "sb_secret_test12345678", "authenticated dispatch must inject the secret key as apikey");
  expect(authHeaders.Authorization === "Bearer user-jwt", "authenticated dispatch must preserve the caller-supplied bearer token (RLS identity)");

  await passes(
    () =>
      transport.dispatchUnauthenticated({
        url: "https://mponcjvkshoohlilgjcz.supabase.co/rest/v1/cases",
        method: "GET",
        headers: { Accept: "application/json" },
      }),
    "unauthenticated dispatch with a genuine publishable key configured must succeed",
  );
  const unauthHeaders = (calls[1].init as { readonly headers: Record<string, string> }).headers;
  expect(unauthHeaders.apikey === "sb_publishable_test12345678", "unauthenticated dispatch must use the publishable key, never the secret key");

  // --- Unauthenticated-without-publishable-key tripwire: network isolation ---
  const noFetchCalls: unknown[] = [];
  const shouldNeverFire: R2FetchLike = async (url, init) => {
    noFetchCalls.push({ url, init });
    return fakeResponse(200, "[]");
  };
  const noPublishableTransport = createR2LiveHttpTransport({
    fetchImpl: shouldNeverFire,
    secretKey: "sb_secret_test12345678",
    publishableKey: undefined,
    cursor: createR2RequestSequenceCursor(),
  });
  await throws(
    () =>
      noPublishableTransport.dispatchUnauthenticated({
        url: "https://mponcjvkshoohlilgjcz.supabase.co/rest/v1/cases",
        method: "GET",
        headers: { Accept: "application/json" },
      }),
    "unauthenticated dispatch without a genuine publishable key must refuse rather than silently substitute the secret key",
  );
  expect(noFetchCalls.length === 0, "the refused unauthenticated dispatch must never have called fetch at all (network-isolation proof)");

  // --- Network exception surfaces as a thrown error, not a silent result ----
  const throwingTransport = createR2LiveHttpTransport({
    fetchImpl: async () => {
      throw new Error("simulated network failure");
    },
    secretKey: "sb_secret_test12345678",
    publishableKey: undefined,
    cursor: createR2RequestSequenceCursor(),
  });
  await throws(
    () =>
      throwingTransport.dispatchAuthenticated({
        url: "https://mponcjvkshoohlilgjcz.supabase.co/rest/v1/cases",
        method: "GET",
        headers: { Authorization: "Bearer x", Accept: "application/json" },
      }),
    "a fetch-level network exception must surface as a thrown error",
  );

  console.log(`r2-live-http-transport.test.ts: ${checks} checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
