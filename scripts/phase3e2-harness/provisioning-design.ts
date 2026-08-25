import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { randomBytes, createHmac, timingSafeEqual } from "node:crypto";
import type { FixtureManifest, PersonaKey } from "./types";
import {
  assertExplicitExecutionApproval,
  assertManifestIsTestScoped,
} from "./safety";

export interface EphemeralSession {
  readonly userId: string;
  readonly persona: PersonaKey;
  readonly marker: string;
  readonly clientKind: "user-session";
  readonly aal: "aal1" | "aal2";
}

export type ProvisioningFailurePoint =
  | "user-create"
  | "sign-in"
  | "mfa-enroll"
  | "mfa-factor"
  | "mfa-challenge"
  | "mfa-verify"
  | "aal-check"
  | "persona-binding"
  | "acceptance-setup"
  | "delete-user";

export interface SyntheticPersonaBinding {
  readonly userId: string;
  readonly persona: PersonaKey;
  readonly marker: string;
}

export interface LifecycleFailurePlan {
  readonly failurePoint: ProvisioningFailurePoint;
  readonly requiresCheckedUserCleanup: boolean;
  readonly preservesSessionSecretsInMemoryOnly: true;
}

export const LIFECYCLE_FAILURE_PLANS: readonly LifecycleFailurePlan[] = [
  { failurePoint: "user-create", requiresCheckedUserCleanup: false, preservesSessionSecretsInMemoryOnly: true },
  { failurePoint: "sign-in", requiresCheckedUserCleanup: true, preservesSessionSecretsInMemoryOnly: true },
  { failurePoint: "mfa-enroll", requiresCheckedUserCleanup: true, preservesSessionSecretsInMemoryOnly: true },
  { failurePoint: "mfa-factor", requiresCheckedUserCleanup: true, preservesSessionSecretsInMemoryOnly: true },
  { failurePoint: "mfa-challenge", requiresCheckedUserCleanup: true, preservesSessionSecretsInMemoryOnly: true },
  { failurePoint: "mfa-verify", requiresCheckedUserCleanup: true, preservesSessionSecretsInMemoryOnly: true },
  { failurePoint: "aal-check", requiresCheckedUserCleanup: true, preservesSessionSecretsInMemoryOnly: true },
  { failurePoint: "persona-binding", requiresCheckedUserCleanup: true, preservesSessionSecretsInMemoryOnly: true },
  { failurePoint: "acceptance-setup", requiresCheckedUserCleanup: true, preservesSessionSecretsInMemoryOnly: true },
  { failurePoint: "delete-user", requiresCheckedUserCleanup: true, preservesSessionSecretsInMemoryOnly: true },
];

/**
 * Injected Auth/MFA lifecycle boundary.
 *
 * Every mutation the lifecycle performs goes through this interface, so the
 * actual lifecycle, its compensation branches, and its end-of-run cleanup can
 * be exercised locally with mock adapters. Live adapters are constructed only
 * by the uninvoked factory below and require the run-scoped approval.
 */
export interface AuthLifecycleAdapters {
  readonly kind: "local-mock" | "live";
  /**
   * Rechecked immediately before every mutation-capable adapter call. Local
   * mocks no-op; the only live factory supplies an opaque authorization gate.
   */
  assertMutationAuthorized(): void;
  createUser(request: {
    readonly id: string;
    readonly email: string;
    readonly password: string;
    readonly marker: string;
    readonly persona: PersonaKey;
  }): Promise<{ readonly userId: string }>;
  deleteUser(userId: string): Promise<void>;
  fetchUserBinding(userId: string): Promise<SyntheticPersonaBinding>;
  signIn(email: string, password: string): Promise<void>;
  /** Identity the user-session client is currently authenticated as. */
  currentSessionIdentity(): Promise<SyntheticPersonaBinding>;
  mfaEnroll(): Promise<{ readonly factorId: string; readonly totpSecret: string }>;
  mfaChallenge(factorId: string): Promise<{ readonly challengeId: string }>;
  mfaVerify(factorId: string, challengeId: string, code: string): Promise<void>;
  currentAal(): Promise<"aal1" | "aal2">;
  signOut(): Promise<void>;
}

export type CreateSyntheticUserRequest = {
  readonly id: string;
  readonly email: string;
  readonly password: string;
  readonly marker: string;
  readonly persona: PersonaKey;
};

export type CompensationOutcome =
  | { readonly status: "not-required" }
  | { readonly status: "compensated"; readonly deletedUserId: string }
  | { readonly status: "compensation-failed"; readonly reason: string };

export class LifecycleError extends Error {
  constructor(
    readonly failurePoint: ProvisioningFailurePoint,
    message: string,
    readonly compensation: CompensationOutcome,
  ) {
    super(message);
    this.name = "LifecycleError";
  }
}

export type EndOfRunSignOutOutcome =
  | { readonly status: "signed-out" }
  | { readonly status: "signout-failed"; readonly reason: "signout-failed" };

export type EndOfRunDeletionOutcome =
  | { readonly status: "deleted"; readonly deletedUserId: string }
  | { readonly status: "deletion-failed"; readonly reason: "checked-bound-user-deletion-failed" };

export interface EndOfRunCleanupResult {
  readonly status: "cleaned" | "cleaned-with-signout-failure";
  readonly deletedUserId: string;
  readonly signOut: EndOfRunSignOutOutcome;
  readonly deletion: Extract<EndOfRunDeletionOutcome, { readonly status: "deleted" }>;
}

export class EndOfRunCleanupError extends Error {
  constructor(readonly outcome: {
    readonly signOut: EndOfRunSignOutOutcome;
    readonly deletion: Extract<EndOfRunDeletionOutcome, { readonly status: "deletion-failed" }>;
  }) {
    super("End-of-run checked synthetic-user deletion failed; persistent synthetic resource requires review.");
    this.name = "EndOfRunCleanupError";
  }
}

const LIVE_EXECUTION_ENABLEMENT = "AUTHORIZED_LIVE_ONLY";
export const LIVE_AUTH_MUTATION_SECRET_ENV = "PHASE3E2_HARNESS_LIVE_AUTHORIZATION_SECRET";

/**
 * A future live run needs two independent approvals: the reviewed run-scoped
 * approval and an opaque HMAC authorization derived from a dedicated secret.
 * The authorization is run/persona/marker-bound, cannot be derived from a
 * manifest, and is intentionally absent in review/local environments.
 */
function assertLiveAuthMutationAuthorization(
  manifest: FixtureManifest,
  persona: PersonaKey,
  liveAuthorization: string | undefined,
): void {
  const enabled = process.env.PHASE3E2_HARNESS_EXECUTE;
  const authorizationSecret = process.env[LIVE_AUTH_MUTATION_SECRET_ENV];
  if (
    enabled !== LIVE_EXECUTION_ENABLEMENT
    || !authorizationSecret
    || !liveAuthorization
  ) {
    throw new Error("Live Auth mutation requires separately provisioned execution authorization.");
  }
  const expected = createHmac("sha256", authorizationSecret)
    .update(`${manifest.runId}\u0000${manifest.marker}\u0000${persona}`)
    .digest();
  const supplied = Buffer.from(liveAuthorization, "base64url");
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    throw new Error("Live Auth mutation authorization is invalid for this run and persona.");
  }
}

function assertAdapterMutationAuthorized(adapters: AuthLifecycleAdapters): void {
  adapters.assertMutationAuthorized();
}

export interface LiveAuthMutationGuard {
  assertAuthorized(): void;
  assertCreateRequest(request: CreateSyntheticUserRequest): void;
  assertDeleteUserId(userId: string): void;
}

function assertFactoryBoundCreateRequest(
  manifest: FixtureManifest,
  persona: PersonaKey,
  request: CreateSyntheticUserRequest,
): void {
  if (
    request.id !== manifest.users[persona]
    || request.email !== syntheticEmail(manifest, persona)
    || request.marker !== manifest.marker
    || request.persona !== persona
  ) {
    throw new Error("Live Auth creation request is not bound to this factory's exact manifest user and persona.");
  }
}

/**
 * Factory seam evaluated before any Supabase client is created. It is also
 * re-used by every live mutation, allowing local tests to prove the exact
 * authorization and identity binding without constructing a client.
 */
export function createLiveAuthMutationGuard(
  manifest: FixtureManifest,
  persona: PersonaKey,
  liveAuthorization: string | undefined,
): LiveAuthMutationGuard {
  return {
    assertAuthorized() {
      assertLiveAuthMutationAuthorization(manifest, persona, liveAuthorization);
    },
    assertCreateRequest(request) {
      assertLiveAuthMutationAuthorization(manifest, persona, liveAuthorization);
      assertFactoryBoundCreateRequest(manifest, persona, request);
    },
    assertDeleteUserId(userId) {
      assertLiveAuthMutationAuthorization(manifest, persona, liveAuthorization);
      assertFactoryBoundDeleteUserId(manifest, persona, userId);
    },
  };
}

function assertFactoryBoundDeleteUserId(
  manifest: FixtureManifest,
  persona: PersonaKey,
  userId: string,
): void {
  if (userId !== manifest.users[persona]) {
    throw new Error("Live Auth deletion request is not bound to this factory's exact manifest user.");
  }
}

function createPassword(): string {
  return randomBytes(32).toString("base64url");
}

function base32Decode(input: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const normalized = input.replace(/=+$/g, "").toUpperCase();
  let bits = "";
  for (const char of normalized) {
    const index = alphabet.indexOf(char);
    if (index < 0) throw new Error("Invalid TOTP secret encoding.");
    bits += index.toString(2).padStart(5, "0");
  }
  const bytes: number[] = [];
  for (let offset = 0; offset + 8 <= bits.length; offset += 8) {
    bytes.push(Number.parseInt(bits.slice(offset, offset + 8), 2));
  }
  return Buffer.from(bytes);
}

/** RFC 6238 TOTP, kept in memory only and never returned or logged. */
export function totpCode(secret: string, now = Date.now()): string {
  const counter = Math.floor(now / 30_000);
  const buffer = Buffer.alloc(8);
  buffer.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac("sha1", base32Decode(secret)).update(buffer).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const value = ((digest[offset] & 0x7f) << 24)
    | (digest[offset + 1] << 16)
    | (digest[offset + 2] << 8)
    | digest[offset + 3];
  return String(value % 1_000_000).padStart(6, "0");
}

function syntheticEmail(manifest: FixtureManifest, persona: PersonaKey): string {
  return `${manifest.marker.toLowerCase()}-${persona}@invalid.example`;
}

export function assertSyntheticPersonaBinding(
  binding: SyntheticPersonaBinding,
  manifest: FixtureManifest,
  persona: PersonaKey,
): void {
  if (
    binding.userId !== manifest.users[persona]
    || binding.persona !== persona
    || binding.marker !== manifest.marker
  ) {
    throw new Error("Synthetic Auth user is not bound to the exact run and persona.");
  }
}

export function assertBehavioralSessionContext(
  context: Pick<EphemeralSession, "userId" | "persona" | "marker" | "clientKind" | "aal">,
  manifest: FixtureManifest,
): void {
  if (context.clientKind !== "user-session") {
    throw new Error("Behavioral acceptance must use a genuine user-session client.");
  }
  assertSyntheticPersonaBinding(context, manifest, context.persona);
  if (context.aal !== "aal1" && context.aal !== "aal2") {
    throw new Error("Behavioral acceptance requires a genuine AAL state.");
  }
}

/**
 * Checked ownership-bound deletion. The adapter's own record of the user must
 * match the exact manifest identity, persona, and marker before deleteUser is
 * ever called; a failed deletion is surfaced, never swallowed.
 */
export async function deleteBoundSyntheticUser(
  adapters: AuthLifecycleAdapters,
  manifest: FixtureManifest,
  persona: PersonaKey,
): Promise<void> {
  const binding = await adapters.fetchUserBinding(manifest.users[persona]);
  assertSyntheticPersonaBinding(binding, manifest, persona);
  assertAdapterMutationAuthorized(adapters);
  await adapters.deleteUser(binding.userId);
}

/**
 * Compensation always targets the ACTUAL created user ID, never the manifest
 * ID by assumption. Deletion happens only after a binding read proves the
 * created ID carries this run's exact marker and persona; otherwise the
 * outcome is compensation-failed (unreconciled residue) and nothing —
 * in particular no user holding the manifest ID — is deleted.
 */
async function compensateCreatedUser(
  adapters: AuthLifecycleAdapters,
  manifest: FixtureManifest,
  persona: PersonaKey,
  createdUserId: string,
): Promise<CompensationOutcome> {
  try {
    const binding = await adapters.fetchUserBinding(createdUserId);
    if (
      binding.userId !== createdUserId
      || binding.marker !== manifest.marker
      || binding.persona !== persona
    ) {
      return {
        status: "compensation-failed",
        reason:
          "Created user is not provably owned by this run/persona; leaving unreconciled residue instead of deleting.",
      };
    }
    assertAdapterMutationAuthorized(adapters);
    await adapters.deleteUser(createdUserId);
    return { status: "compensated", deletedUserId: createdUserId };
  } catch (error) {
    return {
      status: "compensation-failed",
      reason: error instanceof Error ? error.message : "unknown compensation failure",
    };
  }
}

async function step<T>(
  failurePoint: ProvisioningFailurePoint,
  compensate: () => Promise<CompensationOutcome>,
  action: () => Promise<T>,
): Promise<T> {
  try {
    return await action();
  } catch (error) {
    const compensation = await compensate();
    throw new LifecycleError(
      failurePoint,
      error instanceof Error ? error.message : `Lifecycle step ${failurePoint} failed.`,
      compensation,
    );
  }
}

/**
 * The actual MFA-capable lifecycle. It requires the manifest, persona, exact
 * synthetic identity, exact marker, and explicit run-scoped approval before
 * any mutation; every failure after user creation runs checked compensating
 * cleanup through the injected adapters. Passwords, TOTP secrets/codes, and
 * factor/challenge IDs stay in local variables only.
 */
export async function runMfaLifecycle(
  manifest: FixtureManifest,
  persona: PersonaKey,
  approval: string | undefined,
  adapters: AuthLifecycleAdapters,
  targetAal: "aal1" | "aal2" = "aal2",
): Promise<EphemeralSession> {
  assertManifestIsTestScoped(manifest);
  assertExplicitExecutionApproval(manifest, approval);
  if (!manifest.users[persona]) {
    throw new Error("Persona has no exact synthetic user identity in the manifest.");
  }

  const email = syntheticEmail(manifest, persona);
  const password = createPassword();

  let created: { userId: string };
  try {
    assertAdapterMutationAuthorized(adapters);
    created = await adapters.createUser({
      id: manifest.users[persona],
      email,
      password,
      marker: manifest.marker,
      persona,
    });
  } catch (error) {
    throw new LifecycleError(
      "user-create",
      error instanceof Error ? error.message : "Synthetic Auth user provisioning failed.",
      { status: "not-required" },
    );
  }
  // All compensation is bound to the ID the adapter actually reported as
  // created — a mismatched create response must never trigger deletion of a
  // user holding the manifest ID.
  const compensate = () => compensateCreatedUser(adapters, manifest, persona, created.userId);
  if (created.userId !== manifest.users[persona]) {
    const compensation = await compensate();
    throw new LifecycleError(
      "persona-binding",
      "Created Auth user does not match the exact manifest identity.",
      compensation,
    );
  }

  await step("sign-in", compensate, () => {
    assertAdapterMutationAuthorized(adapters);
    return adapters.signIn(email, password);
  });

  // Identity proof: the user-session client must currently be authenticated
  // as the exact manifest user, persona, and marker. This runs immediately
  // after sign-in and before any MFA mutation; a wrong real-session identity
  // fails closed and compensates.
  await step("persona-binding", compensate, async () => {
    const identity = await adapters.currentSessionIdentity();
    assertSyntheticPersonaBinding(identity, manifest, persona);
  });

  const session: EphemeralSession = {
    userId: created.userId,
    persona,
    marker: manifest.marker,
    clientKind: "user-session",
    aal: "aal1",
  };
  if (targetAal === "aal1") return session;

  const factor = await step("mfa-enroll", compensate, () => {
    assertAdapterMutationAuthorized(adapters);
    return adapters.mfaEnroll();
  });
  if (!factor.factorId || !factor.totpSecret) {
    const compensation = await compensate();
    throw new LifecycleError("mfa-factor", "Enrollment returned an unusable factor.", compensation);
  }
  const challenge = await step("mfa-challenge", compensate, () => {
    assertAdapterMutationAuthorized(adapters);
    return adapters.mfaChallenge(factor.factorId);
  });
  await step("mfa-verify", compensate, () =>
    {
      assertAdapterMutationAuthorized(adapters);
      return adapters.mfaVerify(factor.factorId, challenge.challengeId, totpCode(factor.totpSecret));
    });
  const aal = await step("aal-check", compensate, () => adapters.currentAal());
  if (aal !== "aal2") {
    const compensation = await compensate();
    throw new LifecycleError("aal-check", "Synthetic session did not reach AAL2.", compensation);
  }
  return { ...session, aal: "aal2" };
}

/**
 * End-of-run cleanup: after proving the exact session binding, attempt sign
 * out and checked ownership-bound deletion independently. A signout failure
 * never suppresses deletion; a deletion failure remains a typed persistent
 * synthetic-resource cleanup error.
 */
export async function endOfRunPersonaCleanup(
  session: EphemeralSession,
  manifest: FixtureManifest,
  adapters: AuthLifecycleAdapters,
): Promise<EndOfRunCleanupResult> {
  assertSyntheticPersonaBinding(session, manifest, session.persona);
  let signOut: EndOfRunSignOutOutcome = { status: "signed-out" };
  try {
    assertAdapterMutationAuthorized(adapters);
    await adapters.signOut();
  } catch {
    signOut = { status: "signout-failed", reason: "signout-failed" };
  }

  try {
    await deleteBoundSyntheticUser(adapters, manifest, session.persona);
  } catch {
    throw new EndOfRunCleanupError({
      signOut,
      deletion: {
        status: "deletion-failed",
        reason: "checked-bound-user-deletion-failed",
      },
    });
  }
  return {
    status: signOut.status === "signed-out" ? "cleaned" : "cleaned-with-signout-failure",
    deletedUserId: session.userId,
    signOut,
    deletion: { status: "deleted", deletedUserId: session.userId },
  };
}

/**
 * Proposed, uninvoked live adapter factory. It creates no client unless both
 * the normal run approval and a separate opaque live authorization succeed.
 * The returned adapter rechecks that opaque gate immediately before every
 * mutation, so review-only mode is never treated as a permit condition.
 */
export function createLiveAuthLifecycleAdapters(
  manifest: FixtureManifest,
  persona: PersonaKey,
  approval: string | undefined,
  liveAuthorization: string | undefined,
): AuthLifecycleAdapters {
  assertManifestIsTestScoped(manifest);
  assertExplicitExecutionApproval(manifest, approval);
  const mutationGuard = createLiveAuthMutationGuard(manifest, persona, liveAuthorization);
  mutationGuard.assertAuthorized();
  const { SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("Required Supabase environment is unavailable.");
  }
  const clientOptions = {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  };
  const admin: SupabaseClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, clientOptions);
  const userClient: SupabaseClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, clientOptions);
  const assertLiveMutationAuthorized = () => mutationGuard.assertAuthorized();
  let hasFactoryBoundSession = false;
  const assertFactoryBoundLiveSession = async (): Promise<void> => {
    if (!hasFactoryBoundSession) {
      throw new Error("Live MFA mutation requires a previously verified factory-bound session.");
    }
    const { data, error } = await userClient.auth.getUser();
    if (error || !data.user) {
      hasFactoryBoundSession = false;
      throw new Error("Factory-bound session could not be re-proven before live MFA mutation.");
    }
    try {
      assertSyntheticPersonaBinding(
        {
          userId: data.user.id,
          persona: String(data.user.user_metadata?.persona ?? "") as PersonaKey,
          marker: String(data.user.user_metadata?.phase3e2_marker ?? ""),
        },
        manifest,
        persona,
      );
    } catch {
      hasFactoryBoundSession = false;
      throw new Error("Live MFA session is not bound to this factory's exact manifest user and persona.");
    }
  };

  return {
    kind: "live",
    assertMutationAuthorized() {
      assertLiveMutationAuthorized();
    },
    async createUser(request) {
      mutationGuard.assertCreateRequest(request);
      const { data, error } = await admin.auth.admin.createUser({
        id: request.id,
        email: request.email,
        password: request.password,
        email_confirm: true,
        user_metadata: { phase3e2_marker: request.marker, persona: request.persona },
      });
      if (error || !data.user) throw new Error("Synthetic Auth user provisioning failed.");
      return { userId: data.user.id };
    },
    async deleteUser(userId) {
      mutationGuard.assertDeleteUserId(userId);
      const { data, error: readError } = await admin.auth.admin.getUserById(userId);
      if (
        readError
        || !data.user
        || data.user.id !== manifest.users[persona]
        || String(data.user.user_metadata?.persona ?? "") !== persona
        || String(data.user.user_metadata?.phase3e2_marker ?? "") !== manifest.marker
      ) {
        throw new Error("Live Auth deletion ownership proof failed.");
      }
      const { error } = await admin.auth.admin.deleteUser(userId);
      if (error) throw new Error("Synthetic Auth cleanup failed.");
    },
    async fetchUserBinding(userId) {
      const { data, error } = await admin.auth.admin.getUserById(userId);
      if (error || !data.user) throw new Error("Synthetic Auth user could not be re-read for ownership check.");
      return {
        userId: data.user.id,
        persona: String(data.user.user_metadata?.persona ?? "") as PersonaKey,
        marker: String(data.user.user_metadata?.phase3e2_marker ?? ""),
      };
    },
    async signIn(email, password) {
      assertLiveMutationAuthorized();
      if (email !== syntheticEmail(manifest, persona)) {
        throw new Error("Live Auth sign-in request is not bound to this factory's exact synthetic persona.");
      }
      const { data, error } = await userClient.auth.signInWithPassword({ email, password });
      if (error || !data.session) throw new Error("Synthetic AAL1 session could not be established.");
      const { data: identity, error: identityError } = await userClient.auth.getUser();
      if (identityError || !identity.user) {
        throw new Error("Factory-bound session identity could not be read after sign-in.");
      }
      assertSyntheticPersonaBinding(
        {
          userId: identity.user.id,
          persona: String(identity.user.user_metadata?.persona ?? "") as PersonaKey,
          marker: String(identity.user.user_metadata?.phase3e2_marker ?? ""),
        },
        manifest,
        persona,
      );
      hasFactoryBoundSession = true;
    },
    async currentSessionIdentity() {
      const { data, error } = await userClient.auth.getUser();
      if (error || !data.user) throw new Error("Current session identity could not be read.");
      return {
        userId: data.user.id,
        persona: String(data.user.user_metadata?.persona ?? "") as PersonaKey,
        marker: String(data.user.user_metadata?.phase3e2_marker ?? ""),
      };
    },
    async mfaEnroll() {
      assertLiveMutationAuthorized();
      await assertFactoryBoundLiveSession();
      const { data, error } = await userClient.auth.mfa.enroll({
        factorType: "totp",
        friendlyName: `Phase3E2 disposable factor ${manifest.marker}-${persona}`,
      });
      if (error || !data?.id || !data.totp?.secret) throw new Error("Synthetic TOTP enrollment failed.");
      return { factorId: data.id, totpSecret: data.totp.secret };
    },
    async mfaChallenge(factorId) {
      assertLiveMutationAuthorized();
      await assertFactoryBoundLiveSession();
      const { data, error } = await userClient.auth.mfa.challenge({ factorId });
      if (error || !data?.id) throw new Error("Synthetic TOTP challenge failed.");
      return { challengeId: data.id };
    },
    async mfaVerify(factorId, challengeId, code) {
      assertLiveMutationAuthorized();
      await assertFactoryBoundLiveSession();
      const { error } = await userClient.auth.mfa.verify({ factorId, challengeId, code });
      if (error) throw new Error("Synthetic TOTP verification failed.");
    },
    async currentAal() {
      const { data, error } = await userClient.auth.mfa.getAuthenticatorAssuranceLevel();
      const level = data?.currentLevel;
      if (error || (level !== "aal1" && level !== "aal2")) {
        throw new Error("Synthetic AAL state could not be read.");
      }
      return level as "aal1" | "aal2";
    },
    async signOut() {
      assertLiveMutationAuthorized();
      try {
        const { error } = await userClient.auth.signOut();
        if (error) throw new Error("Synthetic session sign-out failed.");
      } finally {
        hasFactoryBoundSession = false;
      }
    },
  };
}
