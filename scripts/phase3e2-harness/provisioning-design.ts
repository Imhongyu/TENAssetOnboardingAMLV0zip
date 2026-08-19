import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { randomBytes, createHmac } from "node:crypto";
import type { FixtureManifest, PersonaKey } from "./types";
import { assertExplicitExecutionApproval, assertManifestIsTestScoped } from "./safety";

export interface EphemeralSession {
  readonly userId: string;
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly aal: "aal1" | "aal2";
}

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

  const userClient = createClient(env.supabaseUrl, env.anonKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  const { data: signIn, error: signInError } = await userClient.auth.signInWithPassword({
    email: syntheticEmail(manifest, persona),
    password,
  });
  if (signInError || !signIn.session) {
    await admin.auth.admin.deleteUser(created.user.id);
    throw new Error("Synthetic AAL1 session could not be established.");
  }

  return {
    userId: created.user.id,
    accessToken: signIn.session.access_token,
    refreshToken: signIn.session.refresh_token,
    aal: "aal1",
  };
}

/**
 * Proposed, uninvoked AAL2 elevation. It must be called with a real synthetic
 * user session; the service role never enrolls or verifies a factor on behalf
 * of a user.
 */
export async function elevateSyntheticSessionToAal2(
  userClient: SupabaseClient,
): Promise<void> {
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
}