/**
 * Task #67 — live GoTrue/PostgREST transport for access-revocation closure
 * and retained-evidence reconciliation.
 *
 * Reuses the exact fetchJson/authHeaders/asRecord/requireString helpers from
 * r2-live-auth-transport.ts (Task #58): every call goes through an injected
 * `R2FetchLike`, no environment reads, no fallback, one attempt per call.
 * Implements the four mechanisms frozen in
 * phase3e2_task66_auth_mfa_closure_contract.txt Section 3, plus the Task #76
 * future-sign-in denial proof:
 *
 *   1. MFA factor removal   DELETE /auth/v1/admin/users/{id}/factors/{fid}
 *   2. Global sign-out      POST   /auth/v1/logout?scope=global
 *                           (jwt = the persona's OWN access token captured
 *                           at sign-in -- GoTrue's admin API has no
 *                           by-user-id session-revocation endpoint; the
 *                           frozen contract requires the persona's captured
 *                           token here, not the secret key)
 *   3. Ban future sign-in   PUT    /auth/v1/admin/users/{id}  {ban_duration}
 *   4. Future sign-in proof POST   /auth/v1/token?grant_type=password
 *                           (Task #76 -- goes through the exact
 *                           same `requestPasswordGrant` call
 *                           r2-live-auth-transport.ts's own
 *                           `signInWithPassword` uses for the initial
 *                           Task #57 login; there is only ever one concrete
 *                           R2 password-sign-in transport, never a second
 *                           one built for this proof. The credential is
 *                           recomputed via `deriveR2SyntheticPassword`
 *                           (same deterministic function used to create it);
 *                           nothing is stored or looked up. Denial is
 *                           verified semantically -- non-2xx AND no
 *                           access_token/refresh_token in the body -- never
 *                           by matching a specific error string.)
 *   5. Profile deactivation PATCH  /rest/v1/profiles?id=eq.{id} {is_active:false}
 *
 * `resolveAccessToken` is a required composition-time input: the executor
 * layer's `CommittedFSession` is deliberately token-free (see
 * production-adapters.ts), so only the composition site that actually opened
 * each persona's user session can supply its captured access token here.
 *
 * Retained-evidence reads use the same secret-key PostgREST GET pattern
 * already used throughout r2-live-fixture-transport.ts, against
 * `audit_events`/`security_events` (both have a `user_id` column -- see
 * migration 001).
 */
import type { R2FetchLike } from "./r2-live-http-transport";
import { asRecord, authHeaders, deriveR2SyntheticPassword, fetchJson, requestPasswordGrant, requireString } from "./r2-live-auth-transport";
import type {
  AccessRevocationOwnershipTarget,
  R2AccessRevocationTransport,
  R2RetainedEvidenceReader,
} from "./task67-access-revocation-contract";
import type { CommittedFPersona } from "./committed-f-contract";

export interface R2LiveAccessRevocationConfiguration {
  readonly fetchImpl: R2FetchLike;
  readonly projectUrl: string;
  readonly secretKey: string;
  /**
   * Returns the persona's own access token, captured by the composition
   * site at sign-in time. Must throw rather than return an empty/undefined
   * token -- global sign-out with no token would be a silent no-op, not a
   * safe default.
   */
  readonly resolveAccessToken: (request: AccessRevocationOwnershipTarget) => string;
}

async function assertOwnedUser(
  configuration: R2LiveAccessRevocationConfiguration,
  request: AccessRevocationOwnershipTarget,
): Promise<void> {
  const { status, body } = await fetchJson(
    configuration.fetchImpl,
    `${configuration.projectUrl}/auth/v1/admin/users/${encodeURIComponent(request.actualUserId)}`,
    "GET",
    authHeaders(configuration.secretKey),
  );
  if (status < 200 || status >= 300) {
    throw new Error(`R2 access-revocation ownership re-check failed (status ${status}).`);
  }
  const record = asRecord(body);
  const metadata = asRecord(record.user_metadata ?? {});
  if (metadata.phase3e2_marker !== request.marker || metadata.phase3e2_persona !== request.persona) {
    throw new Error("R2 access-revocation refused: ownership re-check failed for this actualUserId.");
  }
  if (request.email !== undefined && record.email !== request.email) {
    throw new Error("R2 access-revocation refused: synthetic email re-check failed for this actualUserId.");
  }
}

export function createR2LiveAccessRevocationTransport(
  configuration: R2LiveAccessRevocationConfiguration,
): R2AccessRevocationTransport {
  return Object.freeze({
    async removeSyntheticMfaFactors(request: AccessRevocationOwnershipTarget) {
      await assertOwnedUser(configuration, request);
      const { status, body } = await fetchJson(
        configuration.fetchImpl,
        `${configuration.projectUrl}/auth/v1/admin/users/${encodeURIComponent(request.actualUserId)}`,
        "GET",
        authHeaders(configuration.secretKey),
      );
      if (status < 200 || status >= 300) {
        throw new Error(`R2 access-revocation removeSyntheticMfaFactors: could not read factors (status ${status}).`);
      }
      const factors = asRecord(body).factors;
      const factorIds = Array.isArray(factors)
        ? factors.map((factor) => requireString(asRecord(factor), "id", "admin user factors"))
        : [];
      const removed: string[] = [];
      for (const factorId of factorIds) {
        const deleteResult = await fetchJson(
          configuration.fetchImpl,
          `${configuration.projectUrl}/auth/v1/admin/users/${encodeURIComponent(request.actualUserId)}/factors/${encodeURIComponent(factorId)}`,
          "DELETE",
          authHeaders(configuration.secretKey),
        );
        if (deleteResult.status < 200 || deleteResult.status >= 300) {
          throw new Error(
            `R2 access-revocation removeSyntheticMfaFactors failed for factor ${factorId} (status ${deleteResult.status}).`,
          );
        }
        removed.push(factorId);
      }
      return { factorsRemoved: Object.freeze(removed) };
    },
    async revokeSyntheticUserSessions(request: AccessRevocationOwnershipTarget) {
      await assertOwnedUser(configuration, request);
      const personaAccessToken = configuration.resolveAccessToken(request);
      if (!personaAccessToken) {
        throw new Error("R2 access-revocation revokeSyntheticUserSessions: no captured access token for this persona.");
      }
      const { status } = await fetchJson(
        configuration.fetchImpl,
        `${configuration.projectUrl}/auth/v1/logout?scope=global`,
        "POST",
        authHeaders(configuration.secretKey, personaAccessToken),
      );
      if (status < 200 || status >= 300) {
        throw new Error(`R2 access-revocation revokeSyntheticUserSessions failed (status ${status}).`);
      }
      // Postcondition (Section 10/18): the previously valid session token
      // must no longer permit access. GoTrue's own /auth/v1/user endpoint,
      // called with the same stale bearer token, is the narrowest available
      // proof of this that needs no application-level RLS/RPC access -- if
      // it still returns 2xx, the sign-out did not actually take effect and
      // this must fail closed rather than report a false "revoked".
      const probe = await fetchJson(
        configuration.fetchImpl,
        `${configuration.projectUrl}/auth/v1/user`,
        "GET",
        authHeaders(configuration.secretKey, personaAccessToken),
      );
      if (probe.status >= 200 && probe.status < 300) {
        throw new Error(
          "R2 access-revocation revokeSyntheticUserSessions postcondition failed: the stale session token still permits access.",
        );
      }
      return { revoked: true as const };
    },
    async banSyntheticUser(request: AccessRevocationOwnershipTarget) {
      await assertOwnedUser(configuration, request);
      const { status, body } = await fetchJson(
        configuration.fetchImpl,
        `${configuration.projectUrl}/auth/v1/admin/users/${encodeURIComponent(request.actualUserId)}`,
        "PUT",
        authHeaders(configuration.secretKey),
        { ban_duration: "876000h" },
      );
      if (status < 200 || status >= 300) {
        throw new Error(`R2 access-revocation banSyntheticUser failed (status ${status}).`);
      }
      const bannedUntil = asRecord(body).banned_until;
      if (typeof bannedUntil !== "string" || bannedUntil.length === 0) {
        throw new Error("R2 access-revocation banSyntheticUser: GoTrue did not confirm a banned_until timestamp.");
      }
      return { banned: true as const };
    },
    async verifyFutureSignInDenied(request: AccessRevocationOwnershipTarget) {
      await assertOwnedUser(configuration, request);
      const email = request.email;
      if (!email) {
        throw new Error("R2 access-revocation verifyFutureSignInDenied requires the synthetic identity's email.");
      }
      // Recomputed, never stored: the exact same deterministic function used
      // to create this persona's synthetic credential in the first place
      // (r2-live-auth-transport.ts). Passing marker/persona/email straight
      // through means there is no new credential registry to keep in sync
      // and nothing new to accidentally leak or persist.
      const password = deriveR2SyntheticPassword({ persona: request.persona, marker: request.marker, email });
      const { status, body } = await requestPasswordGrant(configuration, { email, password });
      // Semantic postcondition (Section 7/8 of the Task #76 spec): denial
      // means no session was created. Checked as "no 2xx status AND no
      // access_token/refresh_token field in the body", never by matching a
      // specific GoTrue error string/code -- those are an implementation
      // detail this proof must not depend on.
      const record = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : undefined;
      const accessTokenIssued = typeof record?.access_token === "string" && record.access_token.length > 0;
      const refreshTokenIssued = typeof record?.refresh_token === "string" && record.refresh_token.length > 0;
      if ((status >= 200 && status < 300) || accessTokenIssued || refreshTokenIssued) {
        throw new Error(
          "R2 access-revocation verifyFutureSignInDenied postcondition failed: a banned synthetic identity was still able to sign in (a session/token was issued).",
        );
      }
      return { denied: true as const };
    },
    async deactivateSyntheticProfile(request: AccessRevocationOwnershipTarget) {
      await assertOwnedUser(configuration, request);
      const { status, body } = await fetchJson(
        configuration.fetchImpl,
        `${configuration.projectUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(request.actualUserId)}`,
        "PATCH",
        { ...authHeaders(configuration.secretKey), Prefer: "return=representation" },
        { is_active: false },
      );
      if (status < 200 || status >= 300) {
        throw new Error(`R2 access-revocation deactivateSyntheticProfile failed (status ${status}).`);
      }
      if (!Array.isArray(body) || body.length !== 1) {
        throw new Error("R2 access-revocation deactivateSyntheticProfile did not affect exactly one owned profile row.");
      }
      const row = asRecord(body[0]);
      if (row.id !== request.actualUserId || row.is_active !== false) {
        throw new Error("R2 access-revocation deactivateSyntheticProfile postcondition failed.");
      }
      return { deactivated: true as const };
    },
  });
}

async function readReferencingIds(
  configuration: R2LiveAccessRevocationConfiguration,
  table: "audit_events" | "security_events",
  actualUserId: string,
): Promise<readonly string[]> {
  const url = `${configuration.projectUrl}/rest/v1/${table}?user_id=eq.${encodeURIComponent(actualUserId)}&select=id&limit=50`;
  const { status, body } = await fetchJson(
    configuration.fetchImpl,
    url,
    "GET",
    { apikey: configuration.secretKey, Authorization: `Bearer ${configuration.secretKey}`, Accept: "application/json" },
  );
  if (status < 200 || status >= 300) {
    throw new Error(`R2 retained-evidence read of ${table} failed (status ${status}).`);
  }
  if (!Array.isArray(body)) {
    throw new Error(`R2 retained-evidence read of ${table} returned an unexpected (non-array) shape.`);
  }
  return Object.freeze(body.map((row) => requireString(asRecord(row), "id", table)));
}

export function createR2LiveRetainedEvidenceReader(
  configuration: R2LiveAccessRevocationConfiguration,
): R2RetainedEvidenceReader {
  return Object.freeze({
    async readRetainedEvidence(request: AccessRevocationOwnershipTarget) {
      const [auditIds, securityIds] = await Promise.all([
        readReferencingIds(configuration, "audit_events", request.actualUserId),
        readReferencingIds(configuration, "security_events", request.actualUserId),
      ]);
      const referencingEventIds = Object.freeze([...auditIds, ...securityIds]);
      return {
        hasRetainedEvidence: referencingEventIds.length > 0,
        referencingEventIds,
      };
    },
  });
}
