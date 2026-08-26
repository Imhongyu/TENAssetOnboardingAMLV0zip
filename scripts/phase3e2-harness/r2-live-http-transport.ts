/**
 * Task #58 — concrete, injectable-fetch HTTP transport for R2's authenticated
 * PostgREST/RPC surface (`R2AuthenticatedHttpTransport`) and the single
 * frozen anonymous read path (`R2UnauthenticatedHttpTransport`), both defined
 * in r2-concrete-production-adapter.ts.
 *
 * Design notes:
 *  - `fetch` is injected (never read from `globalThis` implicitly at import
 *    time), so every test drives a fake and this module never performs a
 *    real network call on its own.
 *  - One attempt, no retry: a single `fetch` call is made per dispatch; any
 *    network exception, non-JSON body, or shape ambiguity (e.g. an array
 *    with more than one row where exactly zero-or-one is expected) is
 *    surfaced as a thrown error rather than guessed at or silently retried.
 *  - `dispatchAuthenticated`'s frozen header shape has no `apikey` field (see
 *    R2AuthenticatedHttpTransport); this module adds the project's secret
 *    key as `apikey` internally. Because the caller-supplied `Authorization:
 *    Bearer <user JWT>` always accompanies it, PostgREST/GoTrue still resolve
 *    the acting role and RLS identity from the JWT, not from `apikey` -- the
 *    secret key here only authenticates project routing.
 *  - `dispatchUnauthenticated` is the one anonymous-role read in the entire
 *    committed-F contract (F2-unauthenticated-read). It refuses to fall back
 *    to the secret key: without a genuine `sb_publishable_...` key configured
 *    it would otherwise send a bare secret-key request that many gateways
 *    treat as an implicit service-role call, silently turning an "anonymous
 *    access should be denied" check into a service-role bypass. That failure
 *    mode is the whole point of the F2 check, so this transport fails closed
 *    instead of substituting a different key.
 *  - Per-call `requestId` stamping: R2AuthenticatedHttpTransport/
 *    R2UnauthenticatedHttpTransport intentionally carry no `requestId` (only
 *    url/method/headers/body) -- CommittedFRequest order is a static
 *    property of createCommittedFScenarios, invariant across every manifest
 *    (only fixture *values* vary per run, never array order or which
 *    request comes next). This module therefore derives the canonical
 *    request-ID sequence once, purely, from a throwaway manifest, and
 *    stamps each dispatch with the next ID in that fixed order. The real
 *    executor (committed-f-executor.ts) calls exactly one behavioral action
 *    per request, strictly serially, in this same order, so the mapping is
 *    exact -- not a heuristic.
 */
import type { CommittedFOperationResult } from "./production-adapters";
import { createCommittedFManifest, createCommittedFPlanFromManifest } from "./committed-f-contract";

/** Minimal Response-shaped surface so tests can inject a fake without a real `fetch`. */
export interface R2FetchResponse {
  readonly status: number;
  readonly headers: { get(name: string): string | null };
  text(): Promise<string>;
}
export type R2FetchLike = (
  url: string,
  init: { readonly method: string; readonly headers: Readonly<Record<string, string>>; readonly body?: string },
) => Promise<R2FetchResponse>;

/** The exact, invariant order in which committed-F requests are dispatched. Computed once, purely. */
export const COMMITTED_F_REQUEST_ORDER: readonly string[] = Object.freeze(
  createCommittedFPlanFromManifest(createCommittedFManifest("TASK58-REQUEST-ORDER-PROBE"))
    .scenarios.flatMap((scenario) => scenario.requests.map((request) => request.requestId)),
);

export interface R2RequestSequenceCursor {
  /** Returns the next request ID in the frozen order and advances the cursor. */
  next(): string;
  readonly position: number;
}

export function createR2RequestSequenceCursor(): R2RequestSequenceCursor {
  let position = 0;
  return {
    next(): string {
      if (position >= COMMITTED_F_REQUEST_ORDER.length) {
        throw new Error("R2 HTTP transport received more dispatches than the frozen committed-F request order has.");
      }
      const id = COMMITTED_F_REQUEST_ORDER[position];
      position += 1;
      return id;
    },
    get position() {
      return position;
    },
  };
}

function looksLikeJson(contentType: string | null): boolean {
  return contentType !== null && /application\/(vnd\.pgrst\.object\+)?json/i.test(contentType);
}

async function parseBody(response: R2FetchResponse): Promise<unknown> {
  const raw = await response.text();
  if (raw.length === 0) return undefined;
  const contentType = response.headers.get("content-type");
  if (!looksLikeJson(contentType) && contentType !== null) {
    throw new Error(`R2 HTTP transport received an ambiguous non-JSON response (content-type: ${contentType}).`);
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error("R2 HTTP transport received a body that claimed to be JSON but did not parse.");
  }
}

function idFrom(value: unknown): string | undefined {
  if (value && typeof value === "object" && !Array.isArray(value) && typeof (value as { id?: unknown }).id === "string") {
    return (value as { id: string }).id;
  }
  return undefined;
}

/**
 * Maps one real HTTP response into the exact `RequestReceipt` shape the
 * committed-F validator expects. This is the single place that translates
 * "what actually happened over the wire" into the frozen receipt vocabulary
 * -- it makes no assumption about what the *caller* expected.
 */
export async function mapR2ResponseToOperationResult(
  requestId: string,
  response: R2FetchResponse,
): Promise<CommittedFOperationResult> {
  const status = response.status;
  if (status >= 500) {
    return Object.freeze({
      receipt: Object.freeze({ requestId, statusClass: "5xx" as const, returnedObject: false, attempts: 1, sanitizedBody: undefined }),
      mutations: Object.freeze([]),
      auditEvents: Object.freeze([]),
      securityEventCount: 0 as const,
    });
  }
  const body = await parseBody(response);
  if (status >= 400) {
    return Object.freeze({
      receipt: Object.freeze({
        requestId,
        statusClass: "4xx" as const,
        normalizedClass: "AUTHORIZATION_OR_VALIDATION" as const,
        returnedObject: false,
        attempts: 1,
        sanitizedBody: body,
      }),
      mutations: Object.freeze([]),
      auditEvents: Object.freeze([]),
      securityEventCount: 0 as const,
    });
  }
  if (status < 200 || status >= 300) {
    throw new Error(`R2 HTTP transport received an unhandled ambiguous status ${status}.`);
  }
  let returnedObject = false;
  let returnedId: string | undefined;
  if (Array.isArray(body)) {
    if (body.length > 1) throw new Error("R2 HTTP transport received an ambiguous multi-row 2xx response.");
    returnedObject = body.length === 1;
    returnedId = body.length === 1 ? idFrom(body[0]) : undefined;
  } else if (body !== undefined && body !== null) {
    returnedObject = true;
    returnedId = idFrom(body);
  }
  return Object.freeze({
    receipt: Object.freeze({
      requestId,
      statusClass: "2xx" as const,
      returnedObject,
      ...(returnedId ? { returnedId } : {}),
      attempts: 1,
      sanitizedBody: body,
    }),
    mutations: Object.freeze([]),
    auditEvents: Object.freeze([]),
    securityEventCount: 0 as const,
  });
}

export interface R2LiveHttpTransportConfiguration {
  readonly fetchImpl: R2FetchLike;
  readonly secretKey: string;
  readonly publishableKey: string | undefined;
  readonly cursor: R2RequestSequenceCursor;
}

export interface R2LiveHttpTransportBundle {
  dispatchAuthenticated(request: {
    readonly url: string;
    readonly method: "GET" | "PATCH" | "POST";
    readonly headers: Readonly<{ readonly Authorization: string; readonly Accept: "application/json"; readonly "Content-Type"?: "application/json" }>;
    readonly body?: Readonly<Record<string, unknown>>;
  }): Promise<CommittedFOperationResult>;
  dispatchUnauthenticated(request: {
    readonly url: string;
    readonly method: "GET";
    readonly headers: Readonly<{ readonly Accept: "application/json" }>;
  }): Promise<CommittedFOperationResult>;
}

/**
 * Builds the concrete HTTP transport bundle. Constructing it performs no I/O;
 * every `fetch` call happens only when a dispatch method is actually invoked.
 */
export function createR2LiveHttpTransport(configuration: R2LiveHttpTransportConfiguration): R2LiveHttpTransportBundle {
  const bundle: R2LiveHttpTransportBundle = {
    async dispatchAuthenticated(request: {
      readonly url: string;
      readonly method: "GET" | "PATCH" | "POST";
      readonly headers: Readonly<{ readonly Authorization: string; readonly Accept: "application/json"; readonly "Content-Type"?: "application/json" }>;
      readonly body?: Readonly<Record<string, unknown>>;
    }) {
      const requestId = configuration.cursor.next();
      let response: R2FetchResponse;
      try {
        response = await configuration.fetchImpl(request.url, {
          method: request.method,
          headers: {
            ...request.headers,
            apikey: configuration.secretKey,
            Prefer: request.method === "POST" || request.method === "PATCH" ? "return=representation" : "",
          },
          ...(request.body ? { body: JSON.stringify(request.body) } : {}),
        });
      } catch (error) {
        throw new Error(`R2 authenticated HTTP dispatch failed: ${error instanceof Error ? error.message : String(error)}`);
      }
      return mapR2ResponseToOperationResult(requestId, response);
    },
    async dispatchUnauthenticated(request: {
      readonly url: string;
      readonly method: "GET";
      readonly headers: Readonly<{ readonly Accept: "application/json" }>;
    }) {
      const requestId = configuration.cursor.next();
      if (!configuration.publishableKey) {
        throw new Error(
          "R2 unauthenticated HTTP dispatch requires a genuine publishable (anon-equivalent) key; " +
            "the secret key is never substituted because that would silently grant service-role access " +
            "to a check whose purpose is to prove anonymous access is restricted.",
        );
      }
      let response: R2FetchResponse;
      try {
        response = await configuration.fetchImpl(request.url, {
          method: request.method,
          headers: { ...request.headers, apikey: configuration.publishableKey },
        });
      } catch (error) {
        throw new Error(`R2 unauthenticated HTTP dispatch failed: ${error instanceof Error ? error.message : String(error)}`);
      }
      return mapR2ResponseToOperationResult(requestId, response);
    },
  };
  return Object.freeze(bundle);
}
