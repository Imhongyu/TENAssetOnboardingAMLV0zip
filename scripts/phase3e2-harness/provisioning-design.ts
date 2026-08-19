import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { randomBytes, createHmac } from "node:crypto";
import type { FixtureManifest, PersonaKey } from "./types";
import { assertExplicitExecutionApproval, assertManifestIsTestScoped } from "./safety";

export interface EphemeralSession {
  readonly userId: string;
  readonly persona: PersonaKey;
  readonly marker: string;
  readonly userClient: SupabaseClient;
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
  { failurePoint: "persona-binding", requiresCheckedUserCleanup: true, preservesSessionSecretsInMemoryOnly: true },
  { failurePoint: "acceptance-setup", requiresCheckedUserCleanup: true, preservesSessionSecretsInMemoryOnly: true },
  { failurePoint: "delete-user", requiresCheckedUserCleanup: true, preservesSessionSecretsInMemoryOnly: true },
];

interface ProvisioningEnvironment {
  readonly supabaseUrl: string;
  readonly anonKey: string;
  readonly serviceRoleKey: string;
}

function requiredEnvironment(): ProvisioningEnvironment {
  const { SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("Required Supabase environment is unavailable.");
  }
  return {
    supabaseUrl: SUPABASE_URL,
    anonKey: SUPABASE_ANON_KEY,
    serviceRoleKey: SUPABASE_SERVICE_ROLE_KEY,
  };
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
function totpCode(secret: string, now = Date.now()): string {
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

async function deleteBoundSyntheticUser(
  admin: SupabaseClient,
  user: { id: string; user_metadata?: Record<string, unknown> },
  manifest: FixtureManifest,
  persona: PersonaKey,
): Promise<void> {
  const binding: SyntheticPersonaBinding = {
    userId: user.id,
    persona: String(user.user_metadata?.persona ?? "") as PersonaKey,
    marker: String(user.user_metadata?.phase3e2_marker ?? ""),
  };
  assertSyntheticPersonaBinding(binding, manifest, persona);
  const { error } = await admin.auth.admin.deleteUser(user.id);
  if (error) throw new Error("Synthetic Auth cleanup failed.");
}

/**
 * Proposed, uninvoked live provisioner.
 *
 * It intentionally requires a separate run-scoped approval. Passwords, TOTP
 * secrets/codes, and bearer tokens are only local variables; callers receive
 * sessions for in-memory test use and must not serialize them to artifacts.
 */
export async function provisionSyntheticPersona(
  manifest: FixtureManifest,
  persona: PersonaKey,
  approval: string | undefined,
): Promise<EphemeralSession> {
  assertManifestIsTestScoped(manifest);
  assertExplicitExecutionApproval(manifest, approval);

  const env = requiredEnvironment();
  const password = createPassword();
  const admin = createClient(env.supabaseUrl, env.serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });

  const { data: created, error: createError } = await admin.auth.admin.createUser({
    id: manifest.users[persona],
    email: syntheticEmail(manifest, persona),
    password,
    email_confirm: true,
    user_metadata: { phase3e2_marker: manifest.marker, persona },
  });
  if (createError || !created.user || created.user.id !== manifest.users[persona]) {
    throw new Error("Synthetic Auth user provisioning failed.");
  }
  const createdUser = created.user;

  const userClient = createClient(env.supabaseUrl, env.anonKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  const { data: signIn, error: signInError } = await userClient.auth.signInWithPassword({
    email: syntheticEmail(manifest, persona),
    password,
  });
  if (signInError || !signIn.session) {
    await deleteBoundSyntheticUser(admin, createdUser, manifest, persona);
    throw new Error("Synthetic AAL1 session could not be established.");
  }

  return {
    userId: createdUser.id,
    persona,
    marker: manifest.marker,
    userClient,
    clientKind: "user-session",
    aal: "aal1",
  };
}

/**
 * Proposed, uninvoked AAL2 elevation. It must be called with a real synthetic
 * user session; the service role never enrolls or verifies a factor on behalf
 * of a user.
 */
export async function elevateSyntheticSessionToAal2(
  session: EphemeralSession,
): Promise<EphemeralSession> {
  if (session.aal !== "aal1" || session.persona.length === 0 || session.marker.length === 0) {
    throw new Error("A genuine bound AAL1 user session is required for MFA elevation.");
  }
  const userClient = session.userClient;
  const { data: factor, error: enrollError } = await userClient.auth.mfa.enroll({
    factorType: "totp",
    friendlyName: "Phase3E2 disposable factor",
  });
  if (enrollError || !factor?.id || !factor.totp?.secret) {
    throw new Error("Synthetic TOTP enrollment failed.");
  }
  const { data: challenge, error: challengeError } = await userClient.auth.mfa.challenge({
    factorId: factor.id,
  });
  if (challengeError || !challenge?.id) throw new Error("Synthetic TOTP challenge failed.");
  const { error: verifyError } = await userClient.auth.mfa.verify({
    factorId: factor.id,
    challengeId: challenge.id,
    code: totpCode(factor.totp.secret),
  });
  if (verifyError) throw new Error("Synthetic TOTP verification failed.");

  const { data: aal, error: aalError } = await userClient.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aalError || aal?.currentLevel !== "aal2") {
    throw new Error("Synthetic session did not reach AAL2.");
  }
  return { ...session, aal: "aal2" };
}