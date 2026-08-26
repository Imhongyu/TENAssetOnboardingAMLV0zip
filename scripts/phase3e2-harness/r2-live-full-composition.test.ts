/**
 * Task #58R1 Section 27 — full concrete composition test. Drives the REAL
 * `createR2LiveCommittedFAdapters` (r2-live-composition.ts) through a fake
 * `R2FetchLike` and a fake `R2PgClientConstructor` with NO higher-level
 * Ports/ConcretePorts abstraction standing in for the real transports --
 * every HTTP/Auth/pg call flows through the actual r2-live-http-transport,
 * r2-live-auth-transport, r2-live-pg, r2-live-fixture-transport, and
 * r2-live-g-transport modules (via r2-concrete-production-adapter.ts /
 * r2-production-adapter-bundle.ts).
 *
 * Scope boundary (pre-existing, documented -- not a defect introduced
 * here): the real `readObservationForEntities` in
 * r2-live-fixture-transport.ts always returns `actualMutations: []` (see
 * that module's own header comment: "Business-semantic fidelity to each
 * frozen scenario's exact pre/post labels remains representative, not
 * exhaustively re-derived"). `reconcileCommittedFScenario` requires
 * `missingMutationCount === 0`, so any scenario with a non-empty
 * `expectedMutations` (F3-F12; only F1/F2 are empty) can never fully
 * reconcile through this real transport, no matter how faithfully a fake
 * pg/fetch behaves -- reconstructing exact DB-column-level mutation deltas
 * in a raw-SQL fake would mean re-deriving the app's own business logic in
 * the test, which is disproportionate and out of Task #58R1's scope
 * (schema-name correctness + 57/27 key coverage, not evidence-reconstruction
 * architecture). Separately, each of the 8 RPC-captured fixture keys gets a
 * pre-inserted placeholder row that becomes unreachable once its id is
 * swapped for the RPC-returned id, so that cleanup instruction's ownership
 * re-check also cannot find a live row against a fake pg's bootstrap state.
 *
 * Because of this, this test does NOT assert that
 * `executeCommittedFPlan(...)` returns a PASS-classified result -- doing so
 * would require silently patching over a real, already-documented gap.
 * Instead it independently observes, via its own fetch/pg call logs
 * (decoupled from the executor's internal result object), that the real
 * wiring is correct end-to-end: all 57/57 fixtures bootstrap, all 6
 * synthetic Auth users are created, every one of the frozen F1-F12 HTTP
 * requests dispatches exactly once in the real request-sequence-cursor's
 * order, cleanup DELETEs are attempted, Auth users are closed, G1+G2 reach
 * the real pg client via the real gIoAdapter, the auxiliary 27/27 manifest
 * is derived and used -- and that the executor's eventual throw is exactly
 * the documented reconciliation/cleanup-ownership gap above, not an
 * unrelated wiring defect.
 */
import {
  createR2LiveCommittedFAdapters,
  type R2LiveActivationConfiguration,
} from "./r2-live-composition";
import {
  createCommittedFManifest,
  createCommittedFPlanFromManifest,
  COMMITTED_F_PERSONAS,
  COMMITTED_F_PROJECT_REF,
  COMMITTED_F_GENERATED_BINDINGS,
  bindCommittedFAuthUser,
  captureCommittedFGeneratedFixtureId,
  type CommittedFManifest,
  type CommittedFPersona,
} from "./committed-f-contract";
import { R2_PROJECT_URL } from "./r2-live-config";
import { executeCommittedFPlan } from "./committed-f-executor";
import { createR2AuxiliaryFixtureManifest } from "./r2-auxiliary-fixture-manifest";
import { COMMITTED_F_REQUEST_ORDER } from "./r2-live-http-transport";
import { totp } from "./r2-live-totp";
import type { R2FetchLike, R2FetchResponse } from "./r2-live-http-transport";
import type { R2PgClientLike, R2PgClientConstructor } from "./r2-live-pg";
import type { G2Request } from "./scenario-executor";
import { deterministicUuid } from "./types";

let checks = 0;
const expect = (ok: boolean, message: string): void => {
  checks += 1;
  if (!ok) throw new Error(`FAILED: ${message}`);
};

const RUN_ID = "TASK58R1-FULL-COMPOSITION-01";
const SECRET_KEY = "sb_secret_TASK58R1FULLCOMPOSITIONSECRET";
const PUBLISHABLE_KEY = "sb_publishable_TASK58R1FULLCOMPOSITIONPUB";

function jsonResponse(status: number, body: unknown): R2FetchResponse {
  const raw = body === undefined ? "" : JSON.stringify(body);
  return {
    status,
    headers: { get: (name: string) => (name.toLowerCase() === "content-type" ? "application/json" : null) },
    text: async () => raw,
  };
}

function base64url(input: string): string {
  return Buffer.from(input, "utf8").toString("base64url");
}

function makeJwt(payload: Record<string, unknown>): string {
  const header = base64url(JSON.stringify({ alg: "none", typ: "JWT" }));
  const body = base64url(JSON.stringify(payload));
  return `${header}.${body}.fake-signature`;
}

function decodeSub(token: string): string {
  const segments = token.split(".");
  if (segments.length !== 3) throw new Error("test JWT malformed");
  const payload = JSON.parse(Buffer.from(segments[1], "base64url").toString("utf8"));
  return payload.sub as string;
}

function roleForPersona(persona: string): string {
  switch (persona) {
    case "admin": return "ADMIN";
    case "complianceOfficer": return "COMPLIANCE_OFFICER";
    case "relationshipManager": return "RELATIONSHIP_MANAGER";
    case "effectiveRole": return "COMPLIANCE_OFFICER";
    case "secondFirm": return "ADMIN";
    default: return "VIEWER";
  }
}

async function main(): Promise<void> {
  // ---------------------------------------------------------------------
  // Fake Auth/PostgREST fetch: mirrors the exact endpoint shapes
  // r2-live-auth-transport.ts and r2-live-http-transport.ts call.
  // ---------------------------------------------------------------------
  interface UserRecord { readonly persona: string; readonly marker: string; readonly email: string; }
  const usersById = new Map<string, UserRecord>();
  const usersByEmail = new Map<string, string>();
  const deletedUserIds = new Set<string>();
  const factorSecrets = new Map<string, string>();
  let userCounter = 0;
  let factorCounter = 0;

  const fetchLog: string[] = [];
  const behavioralLog: { requestId: string; url: string; method: string }[] = [];
  const generatedIds = new Map<string, string>();

  // Kept in lockstep with reality as it's discovered at fake-fetch time (Auth
  // user creation binds `auth[persona].actualUserId`; a successful behavioral
  // RPC captures its generated fixture id) and re-derived from that same
  // real, frozen `expectedAuditEvents` per scenario (committed-f-contract.ts's
  // `audit()` helper) -- NOT re-derived business logic. `audit_events` rows
  // are physically written by a real DB trigger (fn_audit_case_changes /
  // Phase 3D's CPI/evidence equivalents), which this fake pg client cannot
  // execute; treating the frozen expectation as ground truth for what that
  // trigger would have written is the same proportionate stand-in already
  // used for `outcomeById` above, and lets `readObservationForEntities`'s
  // real SQL/column-mapping path be exercised end-to-end.
  const auditEventsByEntityId = new Map<string, { eventType: string; actorUserId: string | undefined; firmId: string; caseId?: string; entityType: string; entityId: string }[]>();
  let liveManifest!: CommittedFManifest;
  function refreshAuditIndex(): void {
    auditEventsByEntityId.clear();
    for (const scenario of createCommittedFPlanFromManifest(liveManifest).scenarios) {
      for (const event of scenario.expectedAuditEvents) {
        const bucket = auditEventsByEntityId.get(event.entityId) ?? [];
        bucket.push(event);
        auditEventsByEntityId.set(event.entityId, bucket);
      }
    }
  }

  // Built once, purely, only to read each requestId's expectedOutcome:
  // COMMITTED_F_REQUEST_ORDER and each request's expectedOutcome are both
  // static/invariant across every manifest (see r2-live-http-transport.ts's
  // own module comment) -- only fixture *values* vary per run.
  const probePlan = createCommittedFPlanFromManifest(createCommittedFManifest("OUTCOME-PROBE"));
  const outcomeById = new Map<string, "success" | "empty-result" | "denial">();
  for (const scenario of probePlan.scenarios) {
    for (const request of scenario.requests) outcomeById.set(request.requestId, request.expectedOutcome);
  }
  expect(outcomeById.size === COMMITTED_F_REQUEST_ORDER.length, "the outcome-probe plan must cover every frozen request ID");
  let behavioralIndex = 0;

  const fetchImpl: R2FetchLike = async (url, init) => {
    fetchLog.push(`${init.method} ${url}`);
    const method = init.method;
    const headers = (init.headers ?? {}) as Record<string, string>;

    if (url.endsWith("/auth/v1/admin/users") && method === "POST") {
      const body = JSON.parse(init.body ?? "{}");
      const userId = `user-${++userCounter}`;
      const metadata = body.user_metadata ?? {};
      usersById.set(userId, { persona: metadata.phase3e2_persona, marker: metadata.phase3e2_marker, email: body.email });
      usersByEmail.set(body.email, userId);
      liveManifest = bindCommittedFAuthUser(liveManifest, metadata.phase3e2_persona as CommittedFPersona, userId);
      refreshAuditIndex();
      return jsonResponse(200, { id: userId, email: body.email });
    }
    if (url.includes("/auth/v1/admin/users/") && method === "GET") {
      const userId = decodeURIComponent(url.split("/auth/v1/admin/users/")[1]);
      const record = usersById.get(userId);
      if (!record) return jsonResponse(404, { message: "not found" });
      return jsonResponse(200, { id: userId, email: record.email, user_metadata: { phase3e2_persona: record.persona, phase3e2_marker: record.marker } });
    }
    if (url.includes("/auth/v1/admin/users/") && method === "DELETE") {
      const userId = decodeURIComponent(url.split("/auth/v1/admin/users/")[1]);
      deletedUserIds.add(userId);
      return jsonResponse(200, {});
    }
    if (url.endsWith("/auth/v1/user") && method === "GET") {
      const token = (headers.Authorization ?? "").replace("Bearer ", "");
      const userId = decodeSub(token);
      const record = usersById.get(userId);
      if (!record) return jsonResponse(404, { message: "not found" });
      return jsonResponse(200, { id: userId, email: record.email, user_metadata: { phase3e2_persona: record.persona, phase3e2_marker: record.marker } });
    }
    if (url.includes("/rest/v1/profiles") && method === "GET") {
      const userId = decodeURIComponent((url.match(/id=eq\.([^&]+)/) ?? [])[1] ?? "");
      const record = usersById.get(userId);
      const persona = record?.persona ?? "viewer";
      // profiles.id REFERENCES auth.users(id) (migration 001) -- the row's
      // own "id" column IS the auth user id, never a distinct synthetic id.
      return jsonResponse(200, [{ id: userId, firm_id: persona === "secondFirm" ? "firm-b-id" : "firm-a-id", role: roleForPersona(persona) }]);
    }
    if (url.includes("/rest/v1/profile_additional_roles") && method === "GET") {
      return jsonResponse(200, []);
    }
    if (url.includes("/auth/v1/token?grant_type=password") && method === "POST") {
      const body = JSON.parse(init.body ?? "{}");
      const userId = usersByEmail.get(body.email);
      if (!userId) return jsonResponse(400, { message: "invalid credentials" });
      const token = makeJwt({ sub: userId, aal: "aal1" });
      return jsonResponse(200, { access_token: token, user: { id: userId, email: body.email } });
    }
    if (url.endsWith("/auth/v1/factors") && method === "POST") {
      const factorId = `factor-${++factorCounter}`;
      const secret = "JBSWY3DPEHPK3PXP";
      factorSecrets.set(factorId, secret);
      return jsonResponse(200, { id: factorId, totp: { secret } });
    }
    const challengeMatch = url.match(/\/auth\/v1\/factors\/([^/]+)\/challenge$/);
    if (challengeMatch && method === "POST") {
      return jsonResponse(200, { id: `challenge-${challengeMatch[1]}` });
    }
    const verifyMatch = url.match(/\/auth\/v1\/factors\/([^/]+)\/verify$/);
    if (verifyMatch && method === "POST") {
      const factorId = verifyMatch[1];
      const secret = factorSecrets.get(factorId);
      if (!secret) return jsonResponse(400, { message: "unknown factor" });
      const body = JSON.parse(init.body ?? "{}");
      const expectedCode = totp(secret, Math.floor(Date.now() / 1000));
      if (body.code !== expectedCode) return jsonResponse(400, { message: "invalid code" });
      const sub = decodeSub((headers.Authorization ?? "").replace("Bearer ", ""));
      return jsonResponse(200, { access_token: makeJwt({ sub, aal: "aal2" }) });
    }
    if (url.includes("/rest/v1/cases") || url.includes("/rest/v1/rpc/fn_")) {
      const requestId = COMMITTED_F_REQUEST_ORDER[behavioralIndex];
      behavioralIndex += 1;
      behavioralLog.push({ requestId, url, method });
      const outcome = outcomeById.get(requestId);
      if (outcome === "success") {
        const id = deterministicUuid(RUN_ID, `behavioral:${requestId}`);
        generatedIds.set(requestId, id);
        // One of the 8 RPC-captured fixture keys: the executor swaps this
        // request's placeholder fixture id for `id` (captureCommittedFGeneratedFixtureId)
        // before re-deriving that scenario's expected audit events, so mirror
        // the same capture here and refresh the index from the same source
        // of truth -- keeps this fake in lockstep without re-deriving fields.
        const generatedKey = COMMITTED_F_GENERATED_BINDINGS[requestId as keyof typeof COMMITTED_F_GENERATED_BINDINGS];
        if (generatedKey) {
          liveManifest = captureCommittedFGeneratedFixtureId(liveManifest, generatedKey, id);
          refreshAuditIndex();
        }
        // Task #63: a real R2 RPC physically mutates business rows in the
        // SAME database `readObservationForEntities` later reads via pg.
        // This fake keeps HTTP (fetchImpl, here) and pg (FullFakeClient,
        // below) as two independently-modeled stores, so the successful
        // outcome must be mirrored into the pg-side row state for the real
        // production observation code (r2-live-fixture-transport.ts) to see
        // anything other than the pre-mutation fixture state.
        applyBehavioralMutation(requestId, id);
        return jsonResponse(200, [{ id }]);
      }
      if (outcome === "empty-result") return jsonResponse(200, []);
      return jsonResponse(403, { message: "denied" });
    }
    throw new Error(`unhandled fake fetch call: ${method} ${url}`);
  };

  // ---------------------------------------------------------------------
  // Fake pg client: generic INSERT/SELECT-id/DELETE bookkeeping for fixture
  // bootstrap + cleanup + residue, plus the permissive review_date/pg_proc
  // handling already proven sufficient for G1/G2 wiring in
  // r2-live-composition.test.ts.
  // ---------------------------------------------------------------------
  const liveRows = new Set<string>(); // `${table}:${id}`
  const rowsByTableId = new Map<string, Readonly<Record<string, unknown>>>(); // `${table}:${id}` -> inserted column values
  const clientConstructions: string[] = [];
  let insertCount = 0;
  let deleteAttempts = 0;

  class FullFakeClient implements R2PgClientLike {
    constructor(config: { readonly connectionString: string }) {
      clientConstructions.push(config.connectionString);
    }
    async connect(): Promise<void> {}
    async end(): Promise<void> {}
    async query<T>(text: string, params: readonly unknown[] = []): Promise<{ rows: readonly T[]; rowCount: number }> {
      if (text === "BEGIN" || text === "COMMIT" || text === "ROLLBACK") return { rows: [], rowCount: 0 };
      if (text.startsWith("SAVEPOINT") || text.startsWith("ROLLBACK TO SAVEPOINT") || text.startsWith("SET LOCAL")) {
        return { rows: [], rowCount: 0 };
      }
      if (text.startsWith("SELECT proname FROM pg_proc WHERE proname = $1")) {
        const match = params[0] === "fn_create_case";
        return { rows: (match ? [{ proname: "fn_create_case" }] : []) as unknown as readonly T[], rowCount: match ? 1 : 0 };
      }
      if (text.startsWith("SELECT proname FROM pg_proc WHERE proname ILIKE")) {
        return { rows: [], rowCount: 0 };
      }
      if (text.includes("FROM cpi_assessments WHERE id = $1 FOR UPDATE") && text.startsWith("SELECT review_date")) {
        return { rows: [{ review_date: "2026-01-01" }] as unknown as readonly T[], rowCount: 1 };
      }
      if (text === "SELECT review_date FROM cpi_assessments WHERE id = $1") {
        return { rows: [{ review_date: "2026-01-01" }] as unknown as readonly T[], rowCount: 1 };
      }
      const insertMatch = text.match(/^INSERT INTO (\S+) \(([^)]+)\)/);
      if (insertMatch) {
        insertCount += 1;
        const table = insertMatch[1];
        const columns = insertMatch[2].split(",").map((c) => c.trim());
        const idIndex = columns.indexOf("id");
        if (idIndex >= 0 && params[idIndex] !== undefined) {
          const key = `${table}:${String(params[idIndex])}`;
          liveRows.add(key);
          // ON CONFLICT DO NOTHING (used by the idempotent profiles insert)
          // must not clobber a row already recorded by an earlier insert.
          if (!rowsByTableId.has(key)) {
            const row: Record<string, unknown> = {};
            columns.forEach((c, i) => { row[c] = params[i]; });
            rowsByTableId.set(key, row);
          }
        }
        return { rows: [], rowCount: 1 };
      }
      const selectIdMatch = text.match(/^SELECT id FROM (\S+) WHERE id = \$1$/);
      if (selectIdMatch) {
        const table = selectIdMatch[1];
        const id = String(params[0]);
        const found = liveRows.has(`${table}:${id}`);
        return { rows: (found ? [{ id }] : []) as unknown as readonly T[], rowCount: found ? 1 : 0 };
      }
      // Task #63: generic bounded-column reader backing the real production
      // mutation-observation predicates in r2-live-fixture-transport.ts
      // (`r2VerifyExpectedMutation`), which all share this exact shape --
      // `SELECT <cols> FROM <table> WHERE id = $1` -- against whatever this
      // fake's pg-side row store (`rowsByTableId`) currently holds, kept in
      // lockstep with fake HTTP successes by `applyBehavioralMutation`.
      const selectColumnsMatch = text.match(/^SELECT ([a-z_, ]+) FROM (\S+) WHERE id = \$1$/);
      if (selectColumnsMatch) {
        const columns = selectColumnsMatch[1].split(",").map((c) => c.trim());
        const table = selectColumnsMatch[2];
        const row = rowsByTableId.get(`${table}:${String(params[0])}`);
        if (!row) return { rows: [], rowCount: 0 };
        const projected: Record<string, unknown> = {};
        for (const c of columns) projected[c] = row[c] ?? null;
        return { rows: [projected] as unknown as readonly T[], rowCount: 1 };
      }
      if (text === "SELECT source_document_id, case_id FROM kyc_evidence_facts WHERE id = $1") {
        const row = rowsByTableId.get(`kyc_evidence_facts:${String(params[0])}`);
        if (!row) return { rows: [], rowCount: 0 };
        const projected = { source_document_id: row.source_document_id, case_id: row.case_id } as unknown as T;
        return { rows: [projected], rowCount: 1 };
      }
      if (text === "SELECT COALESCE(MAX(version), 0) + 1 AS next_version FROM document_extractions WHERE document_id = $1") {
        const documentId = String(params[0]);
        let maxVersion = 0;
        for (const [key, row] of rowsByTableId) {
          if (key.startsWith("document_extractions:") && row.document_id === documentId) {
            maxVersion = Math.max(maxVersion, Number(row.version ?? 0));
          }
        }
        const projected = { next_version: maxVersion + 1 } as unknown as T;
        return { rows: [projected], rowCount: 1 };
      }
      const deleteMatch = text.match(/^DELETE FROM (\S+) WHERE id = \$1$/);
      if (deleteMatch) {
        deleteAttempts += 1;
        const table = deleteMatch[1];
        const id = String(params[0]);
        const existed = liveRows.delete(`${table}:${id}`);
        return { rows: [], rowCount: existed ? 1 : 0 };
      }
      if (text.startsWith("SELECT count(*)::text AS count FROM security_events")) {
        return { rows: [{ count: "0" }] as unknown as readonly T[], rowCount: 1 };
      }
      if (text === "SELECT event_type, user_id, firm_id, case_id, entity_type, entity_id, old_value, new_value FROM audit_events WHERE entity_id = $1") {
        const entityId = String(params[0]);
        const events = auditEventsByEntityId.get(entityId) ?? [];
        const projected = events.map((e) => ({
          event_type: e.eventType,
          user_id: e.actorUserId ?? null,
          firm_id: e.firmId,
          case_id: e.caseId ?? null,
          entity_type: e.entityType,
          entity_id: e.entityId,
          old_value: null,
          new_value: null,
        })) as unknown as readonly T[];
        return { rows: projected, rowCount: projected.length };
      }
      if (text.startsWith("SELECT event_type")) {
        return { rows: [], rowCount: 0 };
      }
      // Permissive fallback -- matches the precedent already established in
      // r2-live-composition.test.ts: this composition test proves wiring
      // reaches the real transports, not exhaustive G1/G2 business-logic
      // fidelity (that is r2-live-g-transport.test.ts's job).
      return { rows: [], rowCount: 0 };
    }
  }

  /**
   * Task #63: mirrors the ONE real business-column mutation a successful
   * frozen F1-F12 request causes into this fake's pg-side row store, at the
   * exact moment fetchImpl fakes the RPC's HTTP success -- the same
   * "lockstep with reality at the moment of fake success" pattern this file
   * already uses for `auditEventsByEntityId`. Bounded to exactly the frozen
   * `expectedMutations` contract (committed-f-contract.ts): never a generic
   * table write, one small hardcoded case per mutating requestId.
   */
  function upsertRow(table: string, id: string, patch: Record<string, unknown>): void {
    const key = `${table}:${id}`;
    liveRows.add(key);
    rowsByTableId.set(key, { ...(rowsByTableId.get(key) ?? {}), ...patch });
  }
  function applyBehavioralMutation(requestId: string, generatedId: string): void {
    const marker = liveManifest.marker;
    const fx = (key: string) => liveManifest.fixtureIds[key as keyof typeof liveManifest.fixtureIds];
    const actor = (persona: string) => liveManifest.auth[persona as keyof typeof liveManifest.auth].actualUserId as string;
    switch (requestId) {
      case "F3-admin-create":
        upsertRow("cases", generatedId, { firm_id: fx("FIRM_A"), status: "Draft", created_by: actor("admin") });
        return;
      case "F4-rm-update":
        upsertRow("cases", fx("F4_CASE"), { client_name: `${marker}_F4` });
        return;
      case "F5-case-note-update":
        upsertRow("cases", fx("F5_CASE"), { client_name: `${marker}_F5` });
        return;
      case "F5-link-note-create":
      case "F7-effective-role-success":
      case "F9-current-success":
      case "F10-current-success":
      case "F11-current-success":
      case "F12-relink":
        upsertRow("cpi_evidence_links", generatedId, { removed_at: null });
        return;
      case "F6-co-transition":
        upsertRow("cases", fx("F6_CASE"), { status: "In Progress" });
        return;
      case "F7-admin-remove-success":
        upsertRow("cpi_evidence_links", fx("F7_REMOVABLE_LINK"), { removed_at: new Date().toISOString(), removed_by: actor("admin") });
        return;
      case "F8-active-create":
        upsertRow("cpi_assessments", generatedId, { superseded_at: null });
        return;
      case "F12-remove":
        upsertRow("cpi_evidence_links", fx("F12_REMOVABLE_LINK"), { removed_at: new Date().toISOString(), removed_by: actor("complianceOfficer") });
        return;
      default:
        // All other successful requests (reads, F1/F2) have no
        // `expectedMutations` entry -- nothing to mirror.
        return;
    }
  }

  const configuration: R2LiveActivationConfiguration = {
    projectRef: COMMITTED_F_PROJECT_REF,
    projectUrl: R2_PROJECT_URL,
    databaseUrl: `postgresql://postgres.${COMMITTED_F_PROJECT_REF}:pw@aws-0-region.pooler.supabase.com:5432/postgres`,
    secretKey: SECRET_KEY,
    publishableKey: PUBLISHABLE_KEY,
    fetchImpl,
    pgClientConstructor: FullFakeClient as unknown as R2PgClientConstructor,
  };

  const adapters = createR2LiveCommittedFAdapters(configuration);
  expect(fetchLog.length === 0 && clientConstructions.length === 0, "constructing the full live composition must perform zero I/O");

  const manifest: CommittedFManifest = createCommittedFManifest(RUN_ID);
  const plan = createCommittedFPlanFromManifest(manifest);
  expect(Object.keys(manifest.fixtureIds).length === 57, `the manifest must cover all 57 committed-F fixture keys (saw ${Object.keys(manifest.fixtureIds).length})`);
  liveManifest = manifest;
  refreshAuditIndex();

  let executorError: Error | undefined;
  try {
    await executeCommittedFPlan(plan, adapters.executionAdapter);
  } catch (error) {
    executorError = error instanceof Error ? error : new Error(String(error));
  }
  if (process.env.DEBUG_R2_FULL_COMPOSITION) {
    console.log("executorError:", executorError?.message, executorError?.stack);
    console.log("insertCount", insertCount, "behavioralIndex", behavioralIndex, "usersById.size", usersById.size);
  }

  // === Bootstrap + Auth wiring proof ====================================
  expect(insertCount >= 57, `bootstrap must have issued at least one INSERT per fixture key (saw ${insertCount})`);
  expect(usersById.size === 6, `bootstrap must create exactly 6 synthetic Auth users, one per persona (saw ${usersById.size})`);
  for (const persona of COMMITTED_F_PERSONAS) {
    expect([...usersById.values()].some((u) => u.persona === persona), `a synthetic user for persona ${persona} must have been created`);
  }

  // === F1-F12 dispatch wiring proof =====================================
  expect(behavioralIndex === COMMITTED_F_REQUEST_ORDER.length, `every one of the ${COMMITTED_F_REQUEST_ORDER.length} frozen requests must dispatch exactly once (dispatched ${behavioralIndex})`);
  expect(behavioralLog.every((entry, index) => entry.requestId === COMMITTED_F_REQUEST_ORDER[index]), "requests must dispatch in the exact frozen order, one real HTTP call per request");

  // === Cleanup + Auth-closure wiring proof ==============================
  expect(deleteAttempts > 0, "cleanup must have attempted at least one real DELETE against the fake pg client");
  expect(deletedUserIds.size === 6, `Auth closure must delete all 6 synthetic users (deleted ${deletedUserIds.size})`);

  // === Task #61 -- cleanup ownership now survives manifest evolution =====
  // Before the manifest-continuity repair, `isOwnedFixtureCreated` compared
  // manifest object references and ALWAYS rejected cleanup once any of the
  // 8 generated fixture IDs had been captured (which happens on every real
  // run, well before this finally-block cleanup executes) -- so
  // `deleteAttempts` was provably 0 and the assertion above failed outright.
  // Reaching a nonzero `deleteAttempts` here is a direct regression proof
  // that cleanup now authorizes against the latest, evolved runtime
  // manifest rather than the stale bootstrap-time snapshot.

  // === Retention reconciliation: Class B/C referents are disjoint from every
  // Class-A delete-exact target ==========================================
  // Retained referents here are `audit_events` evidence rows, which this
  // fake (like the real trigger-written table) never models as a fixture
  // INSERT, so their survival cannot be observed through `liveRows`.
  // Retention protection is instead proven structurally, against the same
  // frozen contract the real executor consumes: no retained (table, id)
  // pair may also appear as a Class-A delete-exact cleanup target, and
  // `cleanupInstruction` (r2-production-adapter-bundle.ts) only issues a
  // real DELETE for Class A -- so this disjointness is what "retention is
  // never reclassified as Class A" reduces to for this plan.
  const retainedReferents = plan.scenarios.flatMap((s) => s.retainedReferents);
  expect(retainedReferents.length > 0, "the frozen plan must include at least one retained (Class B/C) referent to exercise retention reconciliation");
  const deleteExactTargets = new Set(
    plan.scenarios.flatMap((s) => s.cleanupInstructions)
      .filter((i) => i.allowedOperation === "delete-exact")
      .map((i) => `${i.table}:${i.id}`),
  );
  const reclassified = retainedReferents.filter((referent) => deleteExactTargets.has(`${referent.table}:${referent.id}`));
  expect(reclassified.length === 0, `no retained referent may also be a Class-A delete-exact target (found ${reclassified.length})`);

  // === Final residue reconciliation: zero unapproved residue, proven directly ===
  // Independently re-invokes the real production support's residue read
  // (decoupled from the executor's internal throw/result flow, matching this
  // file's existing style) using the final evolved manifest, proving cleanup
  // actually removed every Class-A delete-exact row rather than merely
  // reporting a receipt.
  const residueAfterRun = await adapters.executionAdapter.readUnexpectedResidue({ manifest: liveManifest });
  expect(residueAfterRun.length === 0, `residue reconciliation must independently prove zero unexpected residue using the real production adapters (saw ${residueAfterRun.length})`);

  // === Task #63: the executor must now report a full, genuine PASS =======
  // Before this repair, `readObservationForEntities` hardcoded
  // `actualMutations: []`, so F3-F12's business-delta reconciliation could
  // never succeed and the executor was expected to throw the documented
  // "did not reconcile" gap. With the canonical mutation-observation reader
  // wired in (and this fake's fetchImpl now mirroring every successful
  // RPC's real business-column mutation into the same pg-side row store the
  // reader independently re-verifies against), the full plan must run
  // end-to-end through F1-F12, cleanup, and G1/G2 with zero executor error.
  if (executorError) {
    throw new Error(`executeCommittedFPlan must fully PASS after the Task #63 mutation-observation repair; got: ${executorError.message}\n${executorError.stack}`);
  }
  expect(executorError === undefined, "executeCommittedFPlan must resolve with a full PASS, not throw, once mutation observation is real");

  // === G1/G2 + 27/27 auxiliary wiring proof (same style as r2-live-composition.test.ts) ===
  // Uses `liveManifest` (Auth-bound + generated-ID-captured), not the original
  // `manifest` const: createR2AuxiliaryFixtureManifest requires every persona's
  // captured Auth identity, which only exists on the manifest the executor
  // actually evolved to, not the pre-bootstrap manifest this test started from.
  const auxiliary = createR2AuxiliaryFixtureManifest(liveManifest);
  expect(Object.keys(auxiliary.records).length === 27, `the auxiliary manifest must derive exactly 27 keys (saw ${Object.keys(auxiliary.records).length})`);

  const gConstructionsBefore = clientConstructions.length;
  adapters.bindGManifest(liveManifest);
  const gResult = await adapters.gIoAdapter.executeG2({ marker: liveManifest.marker } as unknown as G2Request);
  expect(gResult.outcome === "success" || typeof gResult.errorClass === "string", "a bound executeG2 call must resolve with success or a specific errorClass, never an unhandled throw");
  expect(clientConstructions.length > gConstructionsBefore, "executeG2 must have opened at least one new real pg connection through the fake pg client");
  expect(clientConstructions.every((cs) => cs.includes(COMMITTED_F_PROJECT_REF)), "every constructed pg client's connection string must reference the R2 project ref");

  console.log(`r2-live-full-composition.test.ts: ${checks} checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
