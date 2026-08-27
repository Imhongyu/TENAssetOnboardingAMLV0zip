/**
 * Task #71 — genuine full-composition integration test through the REAL
 * CLI entrypoint seam.
 *
 * Unlike r2-live-full-composition.test.ts (Task #58R1/#63), which calls
 * `createR2LiveCommittedFAdapters`/`executeCommittedFPlan` directly, this
 * test enters through the actual production call path an authorized
 * operator would use:
 *
 *   resolveCliRuntimeOptions(argv, env, entrypointOverrides)
 *     -> r2-live-task57-entrypoint.ts (real, this Task's new file)
 *     -> r2-live-task57-composition.ts (Task #69, real)
 *     -> task67-lifecycle-orchestrator.ts (Task #67, real, untouched)
 *     -> committed-f-executor.ts / r2-g-production-adapter.ts /
 *        r2-live-access-revocation-transport.ts (all real, untouched)
 *   -> runLane2Acceptance(argv, environment, options)
 *     -> executeAcceptanceFlow (live-acceptance.ts, real, untouched)
 *
 * Only the two lowest-level I/O primitives are faked, exactly as Section 8
 * requires: `R2FetchLike` (HTTP/Auth/PostgREST) and `R2PgClientConstructor`
 * (raw Postgres). `env` is also an explicit fake object, never
 * `process.env` — this test performs zero real network, database, or Auth
 * calls; every request is answered locally by the two fakes below.
 *
 * Scope boundary (see r2-live-task57-entrypoint.ts's own header and
 * committed-f-contract.ts's `REQUIRED_LANE2_SCENARIO_IDS`): the OUTER Lane 2
 * scaffolding (E1-E6/F1-F2 catalog/rollback-isolated scenarios, the 8-persona
 * outer fixture/session machinery) uses the existing accepted in-memory
 * implementations and never touches these fakes. Only the Task-57-owned
 * path (sign-in -> MFA -> AAL2 -> F1-F12 -> G1/G2 -> Class-A cleanup ->
 * retained-evidence reconciliation -> Auth/MFA closure -> residue) is
 * exercised against these fakes, because that is exactly the path Task #71
 * makes genuinely R2-backed.
 *
 * Ordering proof strategy: rather than parsing every SQL/HTTP call's intent
 * after the fact, this test precomputes the exact (table, id) cleanup
 * targets committed-F's OWN plan will use (the same trick
 * r2-live-full-composition.test.ts already uses), and tags fetch/pg calls
 * into five buckets as they happen: F (behavioral dispatch), G
 * (distinctive G1/G2 SQL text this file special-cases), cleanup-F (a delete
 * matching a precomputed committed-F Class-A target), closure (the four
 * access-revocation HTTP calls plus the hard-delete DELETE), and residue
 * (anything after the last closure call). The real orchestrator's fixed
 * stage order (task67-lifecycle-orchestrator.ts) is what this test verifies
 * actually held for a real run through the real composition -- not
 * re-derived, just observed.
 */
import {
  resolveCliRuntimeOptions,
  runLane2Acceptance,
  LIVE_LANE_FLAG,
  LIVE_APPROVAL_FLAG,
  REVIEWED_RUNTIME_FLAG,
  R2_LIVE_TASK57_FLAG,
  LIVE_EXECUTION_ENABLEMENT,
} from "./live-acceptance";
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
import { COMMITTED_F_REQUEST_ORDER } from "./r2-live-http-transport";
import { totp } from "./r2-live-totp";
import type { R2FetchLike, R2FetchResponse } from "./r2-live-http-transport";
import type { R2PgClientLike, R2PgClientConstructor } from "./r2-live-pg";
import { deterministicUuid } from "./types";
import { R2_DATABASE_URL_ENV_KEY, R2_SECRET_KEY_ENV_KEY, R2_PUBLISHABLE_KEY_ENV_KEY } from "./r2-live-config";
import { runBoundAuthorization } from "./runtime-factory";
import { deriveR2SyntheticPassword } from "./r2-live-auth-transport";

let checks = 0;
const expect = (ok: boolean, message: string): void => {
  checks += 1;
  if (!ok) throw new Error(`FAILED: ${message}`);
};

const RUN_ID = "T71REALENTRYPOINTINTEGRATION01";
const SECRET_KEY = "sb_secret_TASK71REALENTRYPOINTFAKE01";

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

interface LogEntry { readonly index: number; readonly stage: "bootstrap" | "F" | "G" | "cleanup-F" | "closure" | "residue" | "other"; readonly detail: string; }

/**
 * Task #78 — `scenario` selects which real, low-level GoTrue response the
 * post-ban password-grant call receives, through the exact same real
 * composition (real Task #57 orchestrator, real Auth/MFA closure
 * implementation, real `verifyFutureSignInDenied`, real
 * `requestPasswordGrant`) this file already exercises end to end:
 *
 *   "ban-enforced"     (default, the original Task #71/#76 regression):
 *     every banned persona's post-ban sign-in is denied by the fake GoTrue
 *     -- the happy-path companion required by Task #78 section 9.
 *   "ban-not-enforced" (new, Task #78 section 3):
 *     exactly one designated banned persona's post-ban sign-in fake
 *     response is a 2xx with a real-shaped access_token/refresh_token,
 *     simulating GoTrue accepting the ban but not actually enforcing it.
 *     Every other persona still behaves exactly as in "ban-enforced".
 *
 * Only this one fake HTTP response branches on `scenario`; nothing about
 * the real production call graph changes.
 */
async function main(scenario: "ban-enforced" | "ban-not-enforced" = "ban-enforced"): Promise<void> {
  const combinedLog: LogEntry[] = [];
  function log(stage: LogEntry["stage"], detail: string): number {
    const index = combinedLog.length;
    combinedLog.push({ index, stage, detail });
    return index;
  }

  // ------------------------------------------------------------------
  // Auth/PostgREST state
  // ------------------------------------------------------------------
  interface UserRecord { readonly persona: string; readonly marker: string; readonly email: string; }
  const usersById = new Map<string, UserRecord>();
  const usersByEmail = new Map<string, string>();
  const deletedUserIds = new Set<string>();
  const bannedUserIds = new Set<string>();
  const deactivatedProfileIds = new Set<string>();
  const futureSignInAttempts: { userId: string; email: string; password: string }[] = [];
  // Task #78: the single persona (in "ban-not-enforced" mode only) whose
  // post-ban password grant simulates GoTrue accepting the ban but still
  // issuing a valid session -- set to the first persona actually banned
  // during this run, never chosen in advance, so the scenario tracks
  // whichever persona the real retained-evidence classification selects.
  let notEnforcedTargetUserId: string | undefined;
  const revokedTokens = new Set<string>();
  const factorSecrets = new Map<string, string>();
  const factorsByUser = new Map<string, string[]>();
  let userCounter = 0;
  let factorCounter = 0;

  const behavioralLog: { requestId: string; url: string; method: string }[] = [];
  const generatedIds = new Map<string, string>();
  const auditEventsByEntityId = new Map<string, { eventType: string; actorUserId: string | undefined; firmId: string; caseId?: string; entityType: string; entityId: string }[]>();
  const auditEventsByActor = new Map<string, string[]>();
  let liveManifest!: CommittedFManifest;
  function refreshAuditIndex(): void {
    auditEventsByEntityId.clear();
    auditEventsByActor.clear();
    for (const scenario of createCommittedFPlanFromManifest(liveManifest).scenarios) {
      for (const event of scenario.expectedAuditEvents) {
        const bucket = auditEventsByEntityId.get(event.entityId) ?? [];
        bucket.push(event);
        auditEventsByEntityId.set(event.entityId, bucket);
        if (event.actorUserId) {
          const actorBucket = auditEventsByActor.get(event.actorUserId) ?? [];
          actorBucket.push(`${event.entityId}:${event.eventType}`);
          auditEventsByActor.set(event.actorUserId, actorBucket);
        }
      }
    }
  }

  const probePlan = createCommittedFPlanFromManifest(createCommittedFManifest("OUTCOME-PROBE-T71"));
  const outcomeById = new Map<string, "success" | "empty-result" | "denial">();
  for (const scenario of probePlan.scenarios) {
    for (const request of scenario.requests) outcomeById.set(request.requestId, request.expectedOutcome);
  }
  expect(outcomeById.size === COMMITTED_F_REQUEST_ORDER.length, "the outcome-probe plan must cover every frozen request ID");
  let behavioralIndex = 0;

  const liveRows = new Set<string>();
  const rowsByTableId = new Map<string, Record<string, unknown>>();
  const clientConstructions: string[] = [];
  let insertCount = 0;
  let cleanupFDeleteCount = 0;

  const fetchImpl: R2FetchLike = async (url, init) => {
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
      log("bootstrap", `create-user ${metadata.phase3e2_persona}`);
      return jsonResponse(200, { id: userId, email: body.email });
    }
    const factorsListMatch = url.match(/\/auth\/v1\/admin\/users\/([^/]+)\/factors\/([^/]+)$/);
    if (factorsListMatch && method === "DELETE") {
      const [, userId, factorId] = factorsListMatch;
      const list = factorsByUser.get(decodeURIComponent(userId)) ?? [];
      factorsByUser.set(decodeURIComponent(userId), list.filter((id) => id !== decodeURIComponent(factorId)));
      log("closure", `mfa-factor-delete ${factorId}`);
      return jsonResponse(200, {});
    }
    if (url.includes("/auth/v1/admin/users/") && method === "GET") {
      const userId = decodeURIComponent(url.split("/auth/v1/admin/users/")[1]);
      const record = usersById.get(userId);
      if (!record) return jsonResponse(404, { message: "not found" });
      return jsonResponse(200, {
        id: userId,
        email: record.email,
        user_metadata: { phase3e2_persona: record.persona, phase3e2_marker: record.marker },
        factors: (factorsByUser.get(userId) ?? []).map((id) => ({ id })),
      });
    }
    if (url.includes("/auth/v1/admin/users/") && method === "PUT") {
      const userId = decodeURIComponent(url.split("/auth/v1/admin/users/")[1]);
      bannedUserIds.add(userId);
      if (scenario === "ban-not-enforced" && notEnforcedTargetUserId === undefined) {
        notEnforcedTargetUserId = userId;
      }
      log("closure", `ban ${userId}`);
      return jsonResponse(200, { id: userId, banned_until: "2099-01-01T00:00:00.000Z" });
    }
    if (url.includes("/auth/v1/admin/users/") && method === "DELETE") {
      const userId = decodeURIComponent(url.split("/auth/v1/admin/users/")[1]);
      deletedUserIds.add(userId);
      log("closure", `hard-delete ${userId}`);
      return jsonResponse(200, {});
    }
    if (url.endsWith("/auth/v1/user") && method === "GET") {
      const token = (headers.Authorization ?? "").replace("Bearer ", "");
      if (revokedTokens.has(token)) return jsonResponse(401, { message: "session revoked" });
      const userId = decodeSub(token);
      const record = usersById.get(userId);
      if (!record) return jsonResponse(404, { message: "not found" });
      return jsonResponse(200, { id: userId, email: record.email, user_metadata: { phase3e2_persona: record.persona, phase3e2_marker: record.marker } });
    }
    if (url.endsWith("/auth/v1/logout?scope=global") && method === "POST") {
      const token = (headers.Authorization ?? "").replace("Bearer ", "");
      revokedTokens.add(token);
      log("closure", "logout");
      return jsonResponse(204, undefined);
    }
    if (url.includes("/rest/v1/profiles") && method === "GET") {
      const userId = decodeURIComponent((url.match(/id=eq\.([^&]+)/) ?? [])[1] ?? "");
      const record = usersById.get(userId);
      const persona = record?.persona ?? "viewer";
      return jsonResponse(200, [{ id: userId, firm_id: persona === "secondFirm" ? "firm-b-id" : "firm-a-id", role: roleForPersona(persona) }]);
    }
    if (url.includes("/rest/v1/profiles") && method === "PATCH") {
      const userId = decodeURIComponent((url.match(/id=eq\.([^&]+)/) ?? [])[1] ?? "");
      deactivatedProfileIds.add(userId);
      log("closure", `deactivate-profile ${userId}`);
      return jsonResponse(200, [{ id: userId, is_active: false }]);
    }
    if (url.includes("/rest/v1/profile_additional_roles") && method === "GET") {
      return jsonResponse(200, []);
    }
    if (url.includes("/rest/v1/audit_events") && method === "GET" && url.includes("user_id=eq.")) {
      const userId = decodeURIComponent((url.match(/user_id=eq\.([^&]+)/) ?? [])[1] ?? "");
      const ids = auditEventsByActor.get(userId) ?? [];
      return jsonResponse(200, ids.map((id) => ({ id })));
    }
    if (url.includes("/rest/v1/security_events") && method === "GET" && url.includes("user_id=eq.")) {
      return jsonResponse(200, []);
    }
    if (url.includes("/auth/v1/token?grant_type=password") && method === "POST") {
      const body = JSON.parse(init.body ?? "{}");
      const userId = usersByEmail.get(body.email);
      if (!userId) return jsonResponse(400, { message: "invalid credentials" });
      if (bannedUserIds.has(userId)) {
        futureSignInAttempts.push({ userId, email: body.email, password: body.password });
        // Task #78: for the one designated persona in "ban-not-enforced"
        // mode, simulate GoTrue accepting the ban admin call but NOT
        // actually enforcing it -- the same valid credential still signs
        // in successfully, with a real-shaped access_token/refresh_token.
        // Every other persona (including every persona in "ban-enforced"
        // mode) keeps the original Task #76 denial below unchanged.
        if (scenario === "ban-not-enforced" && userId === notEnforcedTargetUserId) {
          log("closure", `future-signin-NOT-enforced ${userId}`);
          return jsonResponse(200, {
            access_token: makeJwt({ sub: userId, aal: "aal1" }),
            refresh_token: "fake-refresh-token-ban-not-enforced",
            user: { id: userId, email: body.email },
          });
        }
        // Task #76: models real GoTrue behavior for a banned user -- no
        // session/access token/refresh token is ever issued. Deliberately a
        // different error shape from the "unknown email" branch above, to
        // prove the real transport denies by absence-of-token, not by
        // matching this specific message string.
        log("closure", `future-signin-denied ${userId}`);
        return jsonResponse(403, { error_code: "user_banned", weird_field: true });
      }
      const token = makeJwt({ sub: userId, aal: "aal1" });
      return jsonResponse(200, { access_token: token, user: { id: userId, email: body.email } });
    }
    if (url.endsWith("/auth/v1/factors") && method === "POST") {
      const factorId = `factor-${++factorCounter}`;
      const secret = "JBSWY3DPEHPK3PXP";
      factorSecrets.set(factorId, secret);
      const owner = decodeSub((headers.Authorization ?? "").replace("Bearer ", ""));
      const list = factorsByUser.get(owner) ?? [];
      list.push(factorId);
      factorsByUser.set(owner, list);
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
      log("F", requestId);
      const outcome = outcomeById.get(requestId);
      if (outcome === "success") {
        const id = deterministicUuid(RUN_ID, `behavioral:${requestId}`);
        generatedIds.set(requestId, id);
        const generatedKey = COMMITTED_F_GENERATED_BINDINGS[requestId as keyof typeof COMMITTED_F_GENERATED_BINDINGS];
        if (generatedKey) {
          liveManifest = captureCommittedFGeneratedFixtureId(liveManifest, generatedKey, id);
          refreshAuditIndex();
        }
        applyBehavioralMutation(requestId, id);
        return jsonResponse(200, [{ id }]);
      }
      if (outcome === "empty-result") return jsonResponse(200, []);
      return jsonResponse(403, { message: "denied" });
    }
    throw new Error(`unhandled fake fetch call: ${method} ${url}`);
  };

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
        return;
    }
  }

  // Derived fresh from `liveManifest` at every DELETE (not precomputed once
  // before the run): committed-F's dynamic fixture ids (e.g. F3/F4's
  // created cases) are only captured into `liveManifest` DURING F1-F12
  // dispatch (see captureCommittedFGeneratedFixtureId above), so the exact
  // (table, id) pairs committed-F's own Class-A cleanup plan will target
  // are only known once F dispatch has finished -- which is provably true
  // by the time cleanup deletes run, per the F-before-G-before-cleanup
  // ordering this file already asserts below. Recomputing per-call (cheap,
  // fixed-size plan) avoids relying on any separate out-of-band assignment
  // ever running before the SQL handler needs it.
  const expectedCleanupFTargetsNow = (): Set<string> => new Set(
    createCommittedFPlanFromManifest(liveManifest).scenarios.flatMap((s) => s.cleanupInstructions).map((i) => `${i.table}:${i.id}`),
  );
  let firstCleanupFDeleteIndex: number | undefined;
  let lastGIndex: number | undefined;
  let firstClosureIndex: number | undefined;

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

      // --- G1: row-lock probe (special-cased: fixed baseline value) -----
      if (text === "SELECT review_date FROM cpi_assessments WHERE id = $1 FOR UPDATE") {
        log("G", "g1-lock");
        return { rows: [{ review_date: "2026-01-01" }] as unknown as readonly T[], rowCount: 1 };
      }
      if (text === "SELECT review_date FROM cpi_assessments WHERE id = $1") {
        log("G", "g1-reread");
        return { rows: [{ review_date: "2026-01-01" }] as unknown as readonly T[], rowCount: 1 };
      }
      // --- G1: conflicting update always blocks (simulates a genuine lock
      // timeout deterministically; this fake is single-process so it cannot
      // model real two-connection contention, but it produces the exact
      // Postgres 57014 signal the real code branches on). ------------------
      if (text === "UPDATE cpi_assessments SET review_date = review_date WHERE id = $1") {
        log("G", "g1-conflicting-update-timeout");
        throw Object.assign(new Error("simulated statement_timeout"), { code: "57014" });
      }

      // --- G2: T0 compound pre-state read --------------------------------
      if (text.startsWith("SELECT superseded_at, (SELECT count(*)::text FROM cpi_assessments WHERE id = $2) AS successor FROM cpi_assessments WHERE id = $1")) {
        const priorRow = rowsByTableId.get(`cpi_assessments:${String(params[0])}`);
        const successorExists = liveRows.has(`cpi_assessments:${String(params[1])}`);
        log("G", "g2-t0");
        return {
          rows: [{ superseded_at: priorRow?.superseded_at ?? null, successor: successorExists ? "1" : "0" }] as unknown as readonly T[],
          rowCount: 1,
        };
      }
      // --- G2: writeSupersession's prior-row FOR UPDATE read -------------
      if (text.startsWith("SELECT firm_id, case_id, pi_case_classification_id") && text.includes("FOR UPDATE")) {
        const row = rowsByTableId.get(`cpi_assessments:${String(params[0])}`);
        log("G", "g2-writeSupersession-read-prior");
        if (!row) return { rows: [], rowCount: 0 };
        return { rows: [row] as unknown as readonly T[], rowCount: 1 };
      }
      // --- G2: writeSupersession's UPDATE marking the prior superseded ---
      if (text === "UPDATE cpi_assessments SET superseded_at = now(), superseded_by = $2 WHERE id = $1") {
        upsertRow("cpi_assessments", String(params[0]), { superseded_at: new Date().toISOString(), superseded_by: params[1] });
        log("G", "g2-mark-superseded");
        return { rows: [], rowCount: 1 };
      }
      // --- G2: writeSupersession's audit_events INSERT (irregular column/
      // param alignment -- two literal values are interspersed with $N
      // placeholders in the real SQL text, so this cannot use the generic
      // positional INSERT handler below). ---------------------------------
      if (text.startsWith("INSERT INTO audit_events (firm_id, case_id, user_id, event_type, entity_type, entity_id, description, old_value, new_value)")) {
        const [firmId, , actorUserId, entityId] = params as string[];
        void firmId;
        auditEventsByEntityId.set(entityId, [
          ...(auditEventsByEntityId.get(entityId) ?? []),
          { eventType: "CPI_ASSESSMENT_SUPERSEDED", actorUserId, firmId: String(params[0]), entityType: "cpi_assessments", entityId },
        ]);
        auditEventsByActor.set(actorUserId, [...(auditEventsByActor.get(actorUserId) ?? []), `${entityId}:CPI_ASSESSMENT_SUPERSEDED`]);
        log("G", "g2-audit-insert");
        return { rows: [], rowCount: 1 };
      }
      // --- G2: rejectStaleAction's guarded UPDATE (must match zero rows
      // once the prior row is already superseded). ------------------------
      if (text === "UPDATE cpi_assessments SET review_date = review_date WHERE id = $1 AND superseded_at IS NULL") {
        const row = rowsByTableId.get(`cpi_assessments:${String(params[0])}`);
        log("G", "g2-reject-stale");
        return { rows: [], rowCount: row?.superseded_at ? 0 : 1 };
      }
      // --- G2: cleanupRemovableSuccessorEffects's UPDATE nulling the FK --
      if (text === "UPDATE cpi_assessments SET superseded_by = NULL WHERE id = $1 AND superseded_by = $2") {
        const row = rowsByTableId.get(`cpi_assessments:${String(params[0])}`);
        log("G", "g2-null-fk");
        if (row && row.superseded_by === params[1]) {
          upsertRow("cpi_assessments", String(params[0]), { superseded_by: null });
          return { rows: [], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }
      // --- generic count-by-id (G1/G2 T8/T10 successor-absence checks) ---
      const countByIdMatch = text.match(/^SELECT count\(\*\)::text AS count FROM (\S+) WHERE id = \$1$/);
      if (countByIdMatch) {
        const table = countByIdMatch[1];
        const found = liveRows.has(`${table}:${String(params[0])}`);
        log("G", `count-by-id ${table}`);
        return { rows: [{ count: found ? "1" : "0" }] as unknown as readonly T[], rowCount: 1 };
      }
      // --- generic count-by-entity_id / resource_id (G1/G2 audit/security) --
      if (text === "SELECT count(*)::text AS count FROM audit_events WHERE entity_id = $1") {
        const entityId = String(params[0]);
        const count = (auditEventsByEntityId.get(entityId) ?? []).length;
        log("G", "g-audit-count");
        return { rows: [{ count: String(count) }] as unknown as readonly T[], rowCount: 1 };
      }
      if (text === "SELECT count(*)::text AS count FROM security_events WHERE resource_id = $1") {
        log("G", "g-security-count");
        return { rows: [{ count: "0" }] as unknown as readonly T[], rowCount: 1 };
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
      const selectColumnsMatch = text.match(/^SELECT ([a-z_, ]+) FROM (\S+) WHERE id = \$1(?:\s+FOR UPDATE)?$/);
      if (selectColumnsMatch) {
        const columns = selectColumnsMatch[1].split(",").map((c) => c.trim());
        const table = selectColumnsMatch[2];
        const row = rowsByTableId.get(`${table}:${String(params[0])}`);
        // F8-F11's own authorization logic legitimately reads cpi_assessments
        // (checking current/stale/config status) before any real G1/G2 call
        // is ever made, so this SQL shape alone cannot tell an F read apart
        // from a genuine G1/G2 read on the same table. Disambiguate using
        // whether F1-F12 dispatch has already fully finished, matching the
        // ordering this file itself proves elsewhere (F entirely precedes G).
        if (selectColumnsMatch[0].includes("cpi_assessments")) {
          log(behavioralIndex < COMMITTED_F_REQUEST_ORDER.length ? "F" : "G", `select-columns ${table}`);
        }
        if (!row) return { rows: [], rowCount: 0 };
        const projected: Record<string, unknown> = {};
        for (const c of columns) projected[c] = row[c] ?? null;
        return { rows: [projected] as unknown as readonly T[], rowCount: 1 };
      }
      const deleteMatch = text.match(/^DELETE FROM (\S+) WHERE id = \$1$/);
      if (deleteMatch) {
        const table = deleteMatch[1];
        const id = String(params[0]);
        const key = `${table}:${id}`;
        const existed = liveRows.delete(key);
        if (expectedCleanupFTargetsNow().has(key)) {
          cleanupFDeleteCount += 1;
          const idx = log("cleanup-F", key);
          if (firstCleanupFDeleteIndex === undefined) firstCleanupFDeleteIndex = idx;
        } else {
          log("G", `delete ${key}`);
        }
        return { rows: [], rowCount: existed ? 1 : 0 };
      }
      if (text.startsWith("SELECT count(*)::text AS count FROM security_events")) {
        return { rows: [{ count: "0" }] as unknown as readonly T[], rowCount: 1 };
      }
      // --- committed-F's own per-entity audit_events read (r2-live-fixture-
      // transport.ts's readObservationForEntities). Answered from the SAME
      // frozen `expectedAuditEvents` contract this file already indexes by
      // entityId -- exactly the pattern r2-live-full-composition.test.ts
      // already uses successfully for a genuine PASS. ---------------------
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
      return { rows: [], rowCount: 0 };
    }
  }

  const fakeEnv = Object.freeze({
    [R2_DATABASE_URL_ENV_KEY]: `postgresql://postgres.${COMMITTED_F_PROJECT_REF}:fakepw@aws-0-region.pooler.supabase.com:5432/postgres`,
    [R2_SECRET_KEY_ENV_KEY]: SECRET_KEY,
    [R2_PUBLISHABLE_KEY_ENV_KEY]: "sb_publishable_TASK71REALENTRYPOINTFAKE01",
  }) as unknown as NodeJS.ProcessEnv;

  const options = await resolveCliRuntimeOptions(
    [LIVE_LANE_FLAG, LIVE_APPROVAL_FLAG, REVIEWED_RUNTIME_FLAG, R2_LIVE_TASK57_FLAG],
    fakeEnv,
    { fetchImpl, pgClientConstructor: FullFakeClient as unknown as R2PgClientConstructor },
  );
  expect(typeof options.createRuntime === "function", "resolveCliRuntimeOptions must return a real createRuntime factory for the new flag combination");
  expect(clientConstructions.length === 0, "resolving CLI runtime options must perform zero I/O by itself");

  // The outer generic REQUIRED_LIVE_ENVIRONMENT vars: format-validated only,
  // never read by the R2-specific path above (which reads exclusively from
  // `fakeEnv` via the `env` parameter). Dummy values are safe here.
  const outerEnvironment = {
    PHASE3E2_HARNESS_EXECUTE: LIVE_EXECUTION_ENABLEMENT,
    PHASE3E2_HARNESS_LIVE_AUTHORIZATION: runBoundAuthorization(RUN_ID),
    SUPABASE_URL: "https://outer-generic-project.supabase.co",
    SUPABASE_ANON_KEY: "outer-generic-anon-key",
    SUPABASE_SERVICE_ROLE_KEY: "outer-generic-service-role-key",
    PHASE3E2_DATABASE_URL: "postgresql://outer-generic-host:5432/postgres",
  } as unknown as NodeJS.ProcessEnv;

  // Snapshot manifest state right before the run so the plan-derived
  // manifest matches what committed-F's own createCommittedFPlan builds:
  // `createCommittedFManifest(runId)` with runId = RUN_ID (fixed below).
  liveManifest = createCommittedFManifest(RUN_ID);
  refreshAuditIndex();

  const report = await runLane2Acceptance(
    [LIVE_LANE_FLAG, LIVE_APPROVAL_FLAG, REVIEWED_RUNTIME_FLAG, R2_LIVE_TASK57_FLAG],
    outerEnvironment,
    { ...options, runIdFactory: () => RUN_ID },
  );

  if (process.env.DEBUG_TASK71) {
    console.log("report:", JSON.stringify(report, null, 2));
    console.log("stage log:", combinedLog.map((e) => `${e.index}:${e.stage}:${e.detail}`).join("\n"));
    console.log("insertCount", insertCount, "behavioralIndex", behavioralIndex, "usersById.size", usersById.size);
  }

  // === Section 8/9 ("ban-enforced") / Task #78 section 2-4 ("ban-not-
  // enforced"): the real composition reaches the expected terminal
  // classification for this scenario ======================================
  if (scenario === "ban-enforced") {
    expect(report.classification === "PASS", `expected PASS through the real CLI seam, got ${report.classification}: ${report.message}`);
    expect(report.cleanupStatus === "cleaned" || report.cleanupStatus === "not-required", `expected reconciled cleanup status, got ${report.cleanupStatus}`);
  } else {
    // Task #78/#87: when the real, low-level GoTrue response simulates a
    // ban that was accepted but not enforced (the post-ban password grant
    // for `notEnforcedTargetUserId` still returns a 2xx access_token/
    // refresh_token), the REAL Task #57 orchestrator
    // (executeTask57Lifecycle -> closeOnePersona) throws for that persona.
    // Before Task #87, `executeAcceptanceFlow`'s own top-level try/catch
    // (live-acceptance.ts) caught it and reported cleanupStatus
    // "not-required" purely because the Task #57 lifecycle path never
    // populates the outer flow's own fixtures/sessions bookkeeping -- the
    // exact Task #86 structural bug. Task #87 repairs this: the real
    // closure failure now folds into the reported cleanup status via
    // `task57FailureDetail`, so this run is reported as CLEANUP_INCOMPLETE
    // with cleanupStatus "failed" -- never PASS, never a silently-absorbed
    // "not-required", and never the original FAIL/not-required pairing that
    // used to conceal a real, unreconciled closure failure.
    expect(
      report.classification === "CLEANUP_INCOMPLETE",
      `Task #78/#87: expected the whole real Task #57 lifecycle to report an unreconciled cleanup when a ban is accepted but not enforced, got ${report.classification}: ${report.message}`,
    );
    expect(report.cleanupStatus === "failed", `expected the real cleanupOwnedResources outcome for the Task #57 lifecycle path, got ${report.cleanupStatus}`);
    expect(
      report.task57FailureDetail !== undefined
        && report.task57FailureDetail.stage === "closure"
        && report.task57FailureDetail.safeClosureStatus === "failed",
      `Task #87: expected a structured closure-stage failure detail, got ${JSON.stringify(report.task57FailureDetail)}`,
    );
    expect(
      report.task57FailureDetail !== undefined
        && report.task57FailureDetail.ownedResourcesKnown.some(
          (item) => item.actualUserId === notEnforcedTargetUserId && item.adapterReportedResult === "failed",
        ),
      "Task #87: expected the not-enforced persona to appear as a known, failed closure target.",
    );
  }

  // === Bootstrap + F1-F12 dispatch proof =================================
  expect(insertCount >= 57, `bootstrap must have issued at least one INSERT per fixture key (saw ${insertCount})`);
  expect(usersById.size === 6, `bootstrap must create exactly 6 synthetic committed-F Auth users (saw ${usersById.size})`);
  for (const persona of COMMITTED_F_PERSONAS) {
    expect([...usersById.values()].some((u) => u.persona === persona), `a synthetic user for persona ${persona} must have been created`);
  }
  expect(behavioralIndex === COMMITTED_F_REQUEST_ORDER.length, `every one of the ${COMMITTED_F_REQUEST_ORDER.length} frozen F1-F12 requests must dispatch exactly once through the real CLI seam (dispatched ${behavioralIndex})`);
  expect(behavioralLog.every((entry, index) => entry.requestId === COMMITTED_F_REQUEST_ORDER[index]), "F1-F12 requests must dispatch in the exact frozen order");

  // === G1/G2 dispatch proof ===============================================
  const gEntries = combinedLog.filter((e) => e.stage === "G");
  expect(gEntries.length > 0, "the real G1/G2 dispatch must have issued at least one distinctive SQL call through the real CLI seam");
  lastGIndex = gEntries.length > 0 ? gEntries[gEntries.length - 1].index : undefined;

  // === Class-A committed-F cleanup proof ==================================
  expect(cleanupFDeleteCount > 0, "committed-F Class-A cleanup must have deleted at least one owned fixture row through the real CLI seam");
  expect(deletedUserIds.size + bannedUserIds.size === 6 || deletedUserIds.size === 6, "closure bookkeeping must cover all 6 committed-F personas");

  // === Auth/MFA closure proof (both mechanisms genuinely exercised) ======
  const closureEntries = combinedLog.filter((e) => e.stage === "closure");
  expect(closureEntries.length > 0, "at least one real access-revocation/hard-delete closure call must have been made");
  firstClosureIndex = closureEntries[0]?.index;
  expect(deletedUserIds.size + [...usersById.keys()].filter((id) => bannedUserIds.has(id)).length === 6, "every one of the 6 committed-F personas must be closed via exactly one of hard-delete or access-revocation");
  expect(deletedUserIds.size > 0, "at least one persona with no retained evidence must be hard-deleted (regression proof that the hard-delete path still works)");
  expect(bannedUserIds.size > 0, "at least one persona with retained evidence must go through the real access-revocation chain (ban observed)");
  if (scenario === "ban-enforced") {
    expect(bannedUserIds.size === deactivatedProfileIds.size, "every banned (access-revoked) persona must also have its profile deactivated");
  } else {
    // Task #78 section 5: a still-succeeding post-ban sign-in for
    // `notEnforcedTargetUserId` must prevent THAT persona's profile
    // deactivation, while every other banned persona (whose post-ban
    // sign-in is still correctly denied) must complete normally --
    // proving the failure is real and localized, not a blanket abort.
    expect(notEnforcedTargetUserId !== undefined, "Task #78: the ban-not-enforced scenario must have designated a target persona");
    expect(
      !deactivatedProfileIds.has(notEnforcedTargetUserId as string),
      "Task #78: the persona whose ban was not enforced must NEVER reach profile deactivation -- masking by later profile deactivation is exactly what must not happen",
    );
    expect(
      deactivatedProfileIds.size === bannedUserIds.size - 1,
      `Task #78: every OTHER banned persona must still complete profile deactivation normally (saw ${deactivatedProfileIds.size} deactivated of ${bannedUserIds.size} banned)`,
    );
  }
  for (const userId of bannedUserIds) {
    expect(!deletedUserIds.has(userId), "an access-revoked persona must never also be hard-deleted");
  }
  for (const userId of deletedUserIds) {
    expect(!bannedUserIds.has(userId), "a hard-deleted persona must never also be access-revoked");
  }

  // === Task #76: post-ban future-sign-in denial proof, genuinely exercised
  // through the real CLI seam =============================================
  expect(
    futureSignInAttempts.length === bannedUserIds.size,
    `every banned (access-revoked) persona must have attempted exactly one post-ban sign-in (saw ${futureSignInAttempts.length} attempts for ${bannedUserIds.size} banned personas)`,
  );
  for (const userId of bannedUserIds) {
    const attempt = futureSignInAttempts.find((entry) => entry.userId === userId);
    expect(!!attempt, `banned persona ${userId} must have had a real post-ban sign-in attempt`);
    const record = usersById.get(userId);
    expect(!!record, `banned persona ${userId} must still exist in usersById (never hard-deleted)`);
    if (record && attempt) {
      const expectedPassword = deriveR2SyntheticPassword({
        persona: record.persona as CommittedFPersona,
        marker: record.marker,
        email: record.email,
      });
      expect(attempt.email === record.email, `post-ban sign-in for ${userId} must use the identity's own real synthetic email, not a substitute`);
      expect(
        attempt.password === expectedPassword,
        `post-ban sign-in for ${userId} must use the exact same current-run valid synthetic credential (Section 17), not a deliberately wrong password`,
      );
    }
  }

  // === Order proof: F entirely precedes G, G entirely precedes cleanup-F,
  // cleanup-F entirely precedes closure ===================================
  const lastF = Math.max(...combinedLog.filter((e) => e.stage === "F").map((e) => e.index));
  const firstG = Math.min(...gEntries.map((e) => e.index));
  expect(lastF < firstG, `every F1-F12 request must dispatch strictly before the first G1/G2 call (lastF=${lastF}, firstG=${firstG})`);
  expect((lastGIndex as number) < (firstCleanupFDeleteIndex ?? Infinity), `G1/G2 must fully finish before committed-F Class-A cleanup begins (lastG=${lastGIndex}, firstCleanupF=${firstCleanupFDeleteIndex})`);
  expect((firstCleanupFDeleteIndex as number) < (firstClosureIndex ?? Infinity), `committed-F Class-A cleanup must fully finish before Auth/MFA closure begins (firstCleanupF=${firstCleanupFDeleteIndex}, firstClosure=${firstClosureIndex})`);
  const lastClosure = Math.max(...closureEntries.map((e) => e.index));
  const residueLikeAfterClosure = combinedLog.filter((e) => e.index > lastClosure && (e.stage === "cleanup-F" || e.stage === "F" || e.stage === "G")).length;
  expect(residueLikeAfterClosure === 0, "no F/G/cleanup-F activity may occur after Auth/MFA closure begins (residue reconciliation is the only permitted final stage)");

  // === Task #76 order proof: for each banned persona, the future-sign-in
  // proof runs strictly after "ban"; for a normally-enforced persona it also
  // runs strictly before "deactivate-profile". Task #78 section 5: for the
  // one not-enforced persona (only in that scenario), profile deactivation
  // must never occur at all. ================================================
  for (const userId of bannedUserIds) {
    const banIndex = closureEntries.find((e) => e.detail === `ban ${userId}`)?.index;
    if (scenario === "ban-not-enforced" && userId === notEnforcedTargetUserId) {
      const notEnforcedIndex = closureEntries.find((e) => e.detail === `future-signin-NOT-enforced ${userId}`)?.index;
      const deactivateIndex = closureEntries.find((e) => e.detail === `deactivate-profile ${userId}`)?.index;
      expect(
        banIndex !== undefined && notEnforcedIndex !== undefined && banIndex < notEnforcedIndex,
        `Task #78: for the not-enforced persona ${userId}, the still-succeeding post-ban sign-in must be observed strictly after ban (ban=${banIndex}, notEnforced=${notEnforcedIndex})`,
      );
      expect(
        deactivateIndex === undefined,
        `Task #78: the not-enforced persona ${userId} must never reach profile deactivation (found index ${deactivateIndex})`,
      );
      continue;
    }
    const futureSignInIndex = closureEntries.find((e) => e.detail === `future-signin-denied ${userId}`)?.index;
    const deactivateIndex = closureEntries.find((e) => e.detail === `deactivate-profile ${userId}`)?.index;
    expect(
      banIndex !== undefined && futureSignInIndex !== undefined && deactivateIndex !== undefined
      && banIndex < futureSignInIndex && futureSignInIndex < deactivateIndex,
      `for persona ${userId}, the future-sign-in denial proof must run strictly between ban and profile deactivation (ban=${banIndex}, futureSignIn=${futureSignInIndex}, deactivate=${deactivateIndex})`,
    );
  }

  // === Regression proof: the legacy whole-lifecycle path was never invoked
  // ========================================================================
  // r2-live-task57-entrypoint.ts wires `createCommittedFExecutionAdapter` to
  // an always-throwing guard specifically because `ReviewedLane2Runtime`'s
  // constructor checks `task57LifecycleWiring` first (runtime-factory.ts),
  // making that guard structurally unreachable whenever `task57LifecycleWiring`
  // is present, as it always is on this route. A PASS classification here is
  // itself the observable proof: invoking that guard throws synchronously
  // with a distinctive message, which would have surfaced as a non-PASS
  // classification carrying that exact text, not a clean PASS.
  expect(!report.message.includes("must never be invoked"), "the legacy whole-lifecycle execution adapter guard must never have fired");

  console.log(`task71-real-entrypoint-integration.test.ts [scenario=${scenario}]: ${checks} checks passed so far`);
}

async function runAllScenarios(): Promise<void> {
  // Section 10 (Task #78) / Section 8-9 (Task #71/#76): the unmodified
  // "ban-enforced" run is both the Task #71 real-entrypoint regression and
  // the Task #78 happy-path companion (ban succeeds -> post-ban sign-in
  // denied -> closure continues -> profile inactive -> residue -> final
  // PASS), through the exact same integration boundary as the new negative
  // scenario below.
  await main("ban-enforced");
  // Section 2-8 (Task #78): the new negative seam proof -- same real
  // orchestrator, same real Auth/MFA closure implementation, same real
  // verifyFutureSignInDenied and requestPasswordGrant, only the low-level
  // GoTrue response for one persona's post-ban sign-in is faked to still
  // succeed. Must fail closed.
  await main("ban-not-enforced");
  console.log(`task71-real-entrypoint-integration.test.ts: ${checks} total checks passed across both scenarios (ban-enforced, ban-not-enforced)`);
}

runAllScenarios().catch((error) => {
  console.error(error);
  process.exit(1);
});
