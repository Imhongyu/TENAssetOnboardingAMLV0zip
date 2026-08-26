/**
 * Task #58 — R2-only live configuration reader.
 *
 * Fail-closed: this module never reads `process.env` implicitly (callers
 * pass an explicit environment snapshot), never falls back to the generic
 * `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` / `SUPABASE_ANON_KEY` secrets
 * the main app's own Supabase integration uses, and never accepts a
 * forbidden project ref, localhost, or a database URL that does not
 * positively reference the approved R2 project. It performs no network or
 * database I/O -- only shape/identity validation.
 */
import { COMMITTED_F_PROJECT_REF, FORBIDDEN_PROJECT_REFS } from "./committed-f-contract";

export const R2_PROJECT_URL = `https://${COMMITTED_F_PROJECT_REF}.supabase.co` as const;

/**
 * Generic Supabase env vars the main POC's own integration owns. Listed here
 * only so tests can positively assert this module never reads them -- this
 * reader must derive R2 identity solely from the R2-specific vars below.
 */
export const FORBIDDEN_GENERIC_ENV_KEYS = [
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "SUPABASE_ANON_KEY",
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
] as const;

export const R2_DATABASE_URL_ENV_KEY = "PHASE3E2_ACCEPTANCE_R2_DATABASE_URL";
export const R2_SECRET_KEY_ENV_KEY = "PHASE3E2_ACCEPTANCE_R2_SECRET_KEY";
/** Optional: only a genuine anon-equivalent key may drive the unauthenticated F2 read. */
export const R2_PUBLISHABLE_KEY_ENV_KEY = "PHASE3E2_ACCEPTANCE_R2_PUBLISHABLE_KEY";

export interface R2LiveConfig {
  readonly projectRef: typeof COMMITTED_F_PROJECT_REF;
  readonly projectUrl: typeof R2_PROJECT_URL;
  readonly databaseUrl: string;
  readonly secretKey: string;
  readonly publishableKey: string | undefined;
}

function fail(message: string): never {
  throw new Error(`R2 live config: ${message}`);
}

function readEnv(env: Readonly<Record<string, string | undefined>>, key: string): string | undefined {
  const value = env[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function hostAndUser(url: URL): { readonly host: string; readonly user: string } {
  return { host: url.hostname.toLowerCase(), user: decodeURIComponent(url.username).toLowerCase() };
}

function assertR2DatabaseUrl(rawUrl: string): void {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    fail("database URL is malformed.");
  }
  if (!/^postgres(ql)?:$/.test(parsed.protocol)) {
    fail("database URL is not a postgres:// or postgresql:// URL.");
  }
  const { host, user } = hostAndUser(parsed);
  if (host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "") {
    fail("database URL targets a local/empty fallback host, not the approved R2 project.");
  }
  for (const forbidden of FORBIDDEN_PROJECT_REFS) {
    if (host.includes(forbidden) || user.includes(forbidden)) {
      fail("database URL references a forbidden project ref.");
    }
  }
  if (!host.includes(COMMITTED_F_PROJECT_REF) && !user.includes(COMMITTED_F_PROJECT_REF)) {
    fail("database URL does not positively reference the approved R2 project ref in its host or user.");
  }
}

function assertR2SecretKeyShape(key: string): void {
  if (!/^sb_secret_[A-Za-z0-9_-]{8,}$/.test(key)) {
    fail("secret key is not a modern sb_secret_... Supabase API key.");
  }
}

function assertR2PublishableKeyShape(key: string): void {
  if (!/^sb_publishable_[A-Za-z0-9_-]{8,}$/.test(key)) {
    fail("publishable key is not a modern sb_publishable_... Supabase API key.");
  }
}

/**
 * Reads and validates the R2-only live configuration from an explicitly
 * supplied environment snapshot. Never merges in or falls back to any other
 * source; missing/malformed required fields fail closed with no partial
 * config returned.
 */
export function readR2LiveConfig(env: Readonly<Record<string, string | undefined>>): R2LiveConfig {
  const databaseUrl = readEnv(env, R2_DATABASE_URL_ENV_KEY);
  const secretKey = readEnv(env, R2_SECRET_KEY_ENV_KEY);
  const publishableKey = readEnv(env, R2_PUBLISHABLE_KEY_ENV_KEY);
  if (!databaseUrl) fail(`${R2_DATABASE_URL_ENV_KEY} is not present.`);
  if (!secretKey) fail(`${R2_SECRET_KEY_ENV_KEY} is not present.`);
  assertR2DatabaseUrl(databaseUrl);
  assertR2SecretKeyShape(secretKey);
  if (publishableKey) assertR2PublishableKeyShape(publishableKey);
  return Object.freeze({
    projectRef: COMMITTED_F_PROJECT_REF,
    projectUrl: R2_PROJECT_URL,
    databaseUrl,
    secretKey,
    publishableKey,
  });
}

/** True only when every genuine R2 credential (including the optional publishable key) is present. */
export function hasFullR2CredentialPresence(config: R2LiveConfig): boolean {
  return Boolean(config.databaseUrl && config.secretKey && config.publishableKey);
}
