/**
 * Task #58 — concrete GoTrue (Supabase Auth) transport: admin user
 * lifecycle, password sign-in, MFA (TOTP) enrollment/challenge/verify, and
 * AAL introspection. Implements `R2AdminAuthTransport`, `R2UserAuthTransport`,
 * and `R2AuthTransportPorts` from r2-concrete-production-adapter.ts.
 *
 * All calls go through an injected `R2FetchLike`; this module performs no
 * network I/O of its own and reads no environment variables. Every request
 * always carries `apikey: <secretKey>` -- GoTrue admin endpoints require the
 * secret/service-role key, and password/MFA endpoints accept it as the
 * project-routing key alongside the caller's own bearer token once one
 * exists.
 */
import { createHash } from "node:crypto";
import type { R2FetchLike, R2FetchResponse } from "./r2-live-http-transport";
import { totp } from "./r2-live-totp";
import type {
  R2AdminAuthTransport,
  R2AuthTransportPorts,
  R2SessionIdentityProof,
  R2SyntheticUserCreationRecord,
  R2UserAuthTransport,
} from "./r2-concrete-production-adapter";
import type { AuthUserCreation, BindingProof } from "./production-adapters";
import type { CommittedFPersona } from "./committed-f-contract";

export async function readJson(response: R2FetchResponse): Promise<unknown> {
  const raw = await response.text();
  if (raw.length === 0) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error("R2 Auth transport received a non-JSON body from GoTrue.");
  }
}

export function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("R2 Auth transport received an unexpected (non-object) GoTrue response shape.");
  }
  return value as Record<string, unknown>;
}

export function requireString(record: Record<string, unknown>, key: string, context: string): string {
  const value = record[key];
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`R2 Auth transport response for ${context} is missing string field "${key}".`);
  }
  return value;
}

/** Decodes the `aal` claim out of a GoTrue access token without verifying the signature (verification is GoTrue's job; we only read our own freshly-issued token to know which branch to take next). */
export function decodeAalClaim(accessToken: string): "aal1" | "aal2" {
  const segments = accessToken.split(".");
  if (segments.length !== 3) throw new Error("R2 Auth transport received a malformed access token (not a JWT).");
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(Buffer.from(segments[1], "base64url").toString("utf8"));
  } catch {
    throw new Error("R2 Auth transport could not decode the access token payload.");
  }
  const aal = payload.aal;
  if (aal === "aal2") return "aal2";
  return "aal1";
}

export interface R2LiveAuthTransportConfiguration {
  readonly fetchImpl: R2FetchLike;
  readonly projectUrl: string;
  readonly secretKey: string;
  readonly clockNowSeconds?: () => number;
}

export function authHeaders(secretKey: string, bearer?: string): Record<string, string> {
  return {
    apikey: secretKey,
    Authorization: `Bearer ${bearer ?? secretKey}`,
    "Content-Type": "application/json",
  };
}

export async function fetchJson(
  fetchImpl: R2FetchLike,
  url: string,
  method: string,
  headers: Record<string, string>,
  body?: unknown,
): Promise<{ readonly status: number; readonly body: unknown }> {
  let response: R2FetchResponse;
  try {
    response = await fetchImpl(url, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  } catch (error) {
    throw new Error(`R2 Auth transport request failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  return { status: response.status, body: await readJson(response) };
}

/**
 * Reads the fixture-owning profile row for a synthetic user through
 * PostgREST using the secret key (service role bypasses RLS for this
 * read-only ownership check, matching how `readSyntheticUserBinding` is
 * used only by the harness's own bootstrap/cleanup bookkeeping, never by a
 * behavioral scenario request).
 *
 * Confirmed against migration 001 (`profiles`) and migration 022
 * (`profile_additional_roles`): there is no `primary_role`/`additional_roles`
 * column pair on `profiles`. The single current role lives in `profiles.role`;
 * any *additional* roles are separate, individually-granted rows in
 * `profile_additional_roles` with `revoked_at IS NULL` marking an active
 * grant. Two PostgREST reads are combined here; `BindingProof`'s field names
 * (`primaryRole`/`additionalRoles`) are kept as-is since only their SQL
 * source changed, not the shape callers depend on.
 */
async function readProfileRow(
  configuration: R2LiveAuthTransportConfiguration,
  userId: string,
): Promise<{ readonly firmId: string; readonly profileId: string; readonly primaryRole: string; readonly additionalRoles: readonly string[] }> {
  const profileUrl = `${configuration.projectUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=id,firm_id,role`;
  const profileResult = await fetchJson(configuration.fetchImpl, profileUrl, "GET", {
    apikey: configuration.secretKey,
    Authorization: `Bearer ${configuration.secretKey}`,
    Accept: "application/json",
  });
  if (profileResult.status < 200 || profileResult.status >= 300) {
    throw new Error(`R2 Auth transport could not read the profile row for binding (status ${profileResult.status}).`);
  }
  if (!Array.isArray(profileResult.body) || profileResult.body.length !== 1) {
    throw new Error("R2 Auth transport did not find exactly one owned profile row.");
  }
  const row = asRecord(profileResult.body[0]);
  const profileId = requireString(row, "id", "profiles");

  const grantsUrl = `${configuration.projectUrl}/rest/v1/profile_additional_roles?profile_id=eq.${encodeURIComponent(profileId)}&revoked_at=is.null&select=role`;
  const grantsResult = await fetchJson(configuration.fetchImpl, grantsUrl, "GET", {
    apikey: configuration.secretKey,
    Authorization: `Bearer ${configuration.secretKey}`,
    Accept: "application/json",
  });
  if (grantsResult.status < 200 || grantsResult.status >= 300) {
    throw new Error(`R2 Auth transport could not read active additional-role grants (status ${grantsResult.status}).`);
  }
  if (!Array.isArray(grantsResult.body)) {
    throw new Error("R2 Auth transport received an unexpected additional-role grants response shape.");
  }
  const additionalRoles = grantsResult.body.map((grant) => requireString(asRecord(grant), "role", "profile_additional_roles"));

  return {
    firmId: requireString(row, "firm_id", "profiles"),
    profileId,
    primaryRole: requireString(row, "role", "profiles"),
    additionalRoles: Object.freeze(additionalRoles),
  };
}

function firmForPersona(persona: CommittedFPersona): "firm-a" | "firm-b" {
  return persona === "secondFirm" ? "firm-b" : "firm-a";
}

/**
 * Task #82 — the single live GET-user-and-check-ownership call shared by
 * `readSyntheticUserCreationRecord`, `readSyntheticUserBinding`, and
 * `deleteOwnedSyntheticUser`'s pre-delete re-check. Deliberately reads
 * nothing from `profiles`: it proves only that a real, owned Auth user
 * still exists with matching marker/persona metadata, which is true from
 * the instant `createSyntheticUser` resolves -- independent of whether a
 * `profiles` row has been provisioned yet.
 */
async function fetchOwnedUserRecord(
  configuration: R2LiveAuthTransportConfiguration,
  request: { readonly actualUserId: string; readonly marker: string; readonly persona: CommittedFPersona },
  context: string,
): Promise<{ readonly email: string }> {
  const { status, body } = await fetchJson(
    configuration.fetchImpl,
    `${configuration.projectUrl}/auth/v1/admin/users/${encodeURIComponent(request.actualUserId)}`,
    "GET",
    authHeaders(configuration.secretKey),
  );
  if (status < 200 || status >= 300) throw new Error(`R2 Auth admin ${context} failed (status ${status}).`);
  const record = asRecord(body);
  const metadata = asRecord(record.user_metadata ?? {});
  if (metadata.phase3e2_marker !== request.marker || metadata.phase3e2_persona !== request.persona) {
    throw new Error(`R2 Auth admin ${context}: returned user is not owned by this run's marker/persona.`);
  }
  return { email: requireString(record, "email", context) };
}

export function createR2LiveAdminAuthTransport(configuration: R2LiveAuthTransportConfiguration): R2AdminAuthTransport {
  const transport: R2AdminAuthTransport = {
    async createSyntheticUser(request: AuthUserCreation & { readonly password: string }) {
      const { status, body } = await fetchJson(
        configuration.fetchImpl,
        `${configuration.projectUrl}/auth/v1/admin/users`,
        "POST",
        authHeaders(configuration.secretKey),
        {
          email: request.email,
          password: request.password,
          email_confirm: true,
          user_metadata: { phase3e2_persona: request.persona, phase3e2_marker: request.marker },
        },
      );
      if (status < 200 || status >= 300) throw new Error(`R2 Auth admin createSyntheticUser failed (status ${status}).`);
      const record = asRecord(body);
      return { actualUserId: requireString(record, "id", "admin createSyntheticUser") };
    },
    async readSyntheticUserCreationRecord(request: {
      readonly actualUserId: string; readonly marker: string; readonly persona: CommittedFPersona;
    }): Promise<R2SyntheticUserCreationRecord> {
      const owned = await fetchOwnedUserRecord(configuration, request, "readSyntheticUserCreationRecord");
      return Object.freeze({
        actualUserId: request.actualUserId,
        email: owned.email,
        persona: request.persona,
        marker: request.marker,
      });
    },
    async readSyntheticUserBinding(request: { readonly actualUserId: string; readonly marker: string; readonly persona: CommittedFPersona }): Promise<BindingProof> {
      const owned = await fetchOwnedUserRecord(configuration, request, "readSyntheticUserBinding");
      const profile = await readProfileRow(configuration, request.actualUserId);
      return Object.freeze({
        actualUserId: request.actualUserId,
        email: owned.email,
        persona: request.persona,
        marker: request.marker,
        firm: firmForPersona(request.persona),
        profileId: profile.profileId,
        primaryRole: profile.primaryRole,
        additionalRoles: profile.additionalRoles,
      });
    },
    async deleteOwnedSyntheticUser(request: { readonly actualUserId: string; readonly marker: string; readonly persona: CommittedFPersona }) {
      // Task #82 — re-checks live ownership through the same lightweight,
      // profile-independent path as creation, so compensation for a persona
      // whose profile was never created still works.
      await fetchOwnedUserRecord(configuration, request, "deleteOwnedSyntheticUser ownership re-check");
      const deleteResult = await fetchJson(
        configuration.fetchImpl,
        `${configuration.projectUrl}/auth/v1/admin/users/${encodeURIComponent(request.actualUserId)}`,
        "DELETE" as never,
        authHeaders(configuration.secretKey),
      );
      if (deleteResult.status < 200 || deleteResult.status >= 300) {
        throw new Error(`R2 Auth admin deleteOwnedSyntheticUser failed (status ${deleteResult.status}).`);
      }
      return { deleted: true as const };
    },
  };
  return Object.freeze(transport);
}

/**
 * Builds one fresh user-session transport. Its closure holds the session's
 * own access token/identity state -- nothing is shared across sessions, and
 * nothing is cached at module scope.
 */
/**
 * The single, literal password-grant call used by every password sign-in
 * attempt in this harness -- initial Task #57 login (`signInWithPassword`
 * below) and the Task #76 post-ban future-sign-in denial proof
 * (`verifyFutureSignInDenied` in r2-live-access-revocation-transport.ts)
 * both go through this exact function. Deliberately returns the raw
 * status/body rather than throwing, so callers can each apply their own
 * pass/fail semantics (2xx-or-throw for a real login; non-2xx-and-no-token
 * for a denial proof) without duplicating the request itself -- there is
 * only ever one concrete R2 password-sign-in transport, never a second
 * "alternate" one built for the denial proof.
 */
export async function requestPasswordGrant(
  configuration: Pick<R2LiveAuthTransportConfiguration, "fetchImpl" | "projectUrl" | "secretKey">,
  request: { readonly email: string; readonly password: string },
): Promise<{ readonly status: number; readonly body: unknown }> {
  return fetchJson(
    configuration.fetchImpl,
    `${configuration.projectUrl}/auth/v1/token?grant_type=password`,
    "POST",
    { apikey: configuration.secretKey, "Content-Type": "application/json" },
    { email: request.email, password: request.password },
  );
}

export function createR2LiveUserSessionTransport(configuration: R2LiveAuthTransportConfiguration): R2UserAuthTransport {
  let accessToken: string | undefined;
  let identity: { readonly userId: string; readonly email: string } | undefined;
  const transport: R2UserAuthTransport = {
    async signInWithPassword(request: { readonly email: string; readonly password: string }) {
      const { status, body } = await requestPasswordGrant(configuration, request);
      if (status < 200 || status >= 300) throw new Error(`R2 Auth signInWithPassword failed (status ${status}).`);
      const record = asRecord(body);
      accessToken = requireString(record, "access_token", "signInWithPassword");
      const user = asRecord(record.user ?? {});
      identity = { userId: requireString(user, "id", "signInWithPassword.user"), email: requireString(user, "email", "signInWithPassword.user") };
      return { accessToken };
    },
    async currentIdentity(): Promise<R2SessionIdentityProof> {
      if (!accessToken || !identity) throw new Error("R2 Auth currentIdentity called before signInWithPassword.");
      const { status, body } = await fetchJson(
        configuration.fetchImpl,
        `${configuration.projectUrl}/auth/v1/user`,
        "GET",
        authHeaders(configuration.secretKey, accessToken),
      );
      if (status < 200 || status >= 300) throw new Error(`R2 Auth currentIdentity failed (status ${status}).`);
      const record = asRecord(body);
      const metadata = asRecord(record.user_metadata ?? {});
      const persona = metadata.phase3e2_persona;
      const marker = metadata.phase3e2_marker;
      if (typeof persona !== "string" || typeof marker !== "string") {
        throw new Error("R2 Auth currentIdentity: session user is missing phase3e2 ownership metadata.");
      }
      const profile = await readProfileRow(configuration, identity.userId);
      return Object.freeze({
        actualUserId: identity.userId,
        profileUserId: profile.profileId,
        email: identity.email,
        persona: persona as CommittedFPersona,
        marker,
        firm: firmForPersona(persona as CommittedFPersona),
        profileId: profile.profileId,
        primaryRole: profile.primaryRole,
        additionalRoles: profile.additionalRoles,
      });
    },
    async enrollTotp() {
      if (!accessToken) throw new Error("R2 Auth enrollTotp called before signInWithPassword.");
      const { status, body } = await fetchJson(
        configuration.fetchImpl,
        `${configuration.projectUrl}/auth/v1/factors`,
        "POST",
        authHeaders(configuration.secretKey, accessToken),
        { factor_type: "totp" },
      );
      if (status < 200 || status >= 300) throw new Error(`R2 Auth enrollTotp failed (status ${status}).`);
      const record = asRecord(body);
      const totpBlock = asRecord(record.totp ?? {});
      return { factorId: requireString(record, "id", "enrollTotp"), secret: requireString(totpBlock, "secret", "enrollTotp") };
    },
    async challengeTotp(request: { readonly factorId: string }) {
      if (!accessToken) throw new Error("R2 Auth challengeTotp called before signInWithPassword.");
      const { status, body } = await fetchJson(
        configuration.fetchImpl,
        `${configuration.projectUrl}/auth/v1/factors/${encodeURIComponent(request.factorId)}/challenge`,
        "POST",
        authHeaders(configuration.secretKey, accessToken),
      );
      if (status < 200 || status >= 300) throw new Error(`R2 Auth challengeTotp failed (status ${status}).`);
      return { challengeId: requireString(asRecord(body), "id", "challengeTotp") };
    },
    async verifyTotp(request: { readonly factorId: string; readonly challengeId: string; readonly code: string }) {
      if (!accessToken) throw new Error("R2 Auth verifyTotp called before signInWithPassword.");
      const { status, body } = await fetchJson(
        configuration.fetchImpl,
        `${configuration.projectUrl}/auth/v1/factors/${encodeURIComponent(request.factorId)}/verify`,
        "POST",
        authHeaders(configuration.secretKey, accessToken),
        { challenge_id: request.challengeId, code: request.code },
      );
      if (status < 200 || status >= 300) throw new Error(`R2 Auth verifyTotp failed (status ${status}).`);
      const record = asRecord(body);
      const upgraded = typeof record.access_token === "string" ? record.access_token : undefined;
      if (upgraded) accessToken = upgraded;
    },
    async currentAal() {
      if (!accessToken) throw new Error("R2 Auth currentAal called before signInWithPassword.");
      return decodeAalClaim(accessToken);
    },
  };
  return Object.freeze(transport);
}

/**
 * Task #84 repair. Deterministic per-fixture password: same
 * `{marker, persona}` always recomputes to the exact same string, nothing is
 * ever persisted (DB, manifest, artifact, env var, or log) and it is never
 * derived any other way -- this is the sole source for both the initial
 * sign-in password and the Task #76 post-ban future-sign-in denial proof.
 *
 * The prior derivation (`Task58-${marker}-${persona}-Aa1!`) raw-concatenated
 * two variable-length identifiers, so its UTF-8 byte length grew with
 * `marker`/`persona` length with no upper bound. Real GoTrue (bcrypt-backed)
 * silently returns HTTP 500 past 72 UTF-8 bytes -- confirmed by direct
 * reproduction against R2 (Task #57's first live run; see
 * .agents/memory/phase3e2-task57-first-live-run-blocker.md). Longer persona
 * identifiers (e.g. "complianceOfficer", "relationshipManager") pushed real
 * marker lengths over that boundary.
 *
 * This derivation is bounded BY CONSTRUCTION rather than by accident of
 * input length: `marker` and `persona` are folded into a fixed-size SHA-256
 * digest (32 bytes -> 43 base64url characters, no padding) before any
 * fixed-width acceptance-only prefix/suffix is added, so the total length
 * never depends on how long a caller's marker or persona string is.
 * Total length is a compile-time-constant 57 ASCII characters (57 bytes),
 * far under the 72-byte boundary regardless of input length. The literal
 * "R2Accept-"/"-Aa1!" wrapper exists only to satisfy typical Auth password
 * complexity rules (upper/lower/digit/symbol) independent of hash content.
 */
export function deriveR2SyntheticPassword(request: AuthUserCreation): string {
  const digest = createHash("sha256")
    .update(`phase3e2-r2-synthetic-acceptance-password:${request.marker}:${request.persona}`, "utf8")
    .digest("base64url");
  return `R2Accept-${digest}-Aa1!`;
}

export function createR2LiveAuthTransportPorts(configuration: R2LiveAuthTransportConfiguration): R2AuthTransportPorts {
  const clockNowSeconds = configuration.clockNowSeconds ?? (() => Math.floor(Date.now() / 1000));
  return Object.freeze({
    admin: createR2LiveAdminAuthTransport(configuration),
    openUserSession: () => createR2LiveUserSessionTransport(configuration),
    passwordFor: deriveR2SyntheticPassword,
    totpCode: (secret: string) => totp(secret, clockNowSeconds()),
  });
}
