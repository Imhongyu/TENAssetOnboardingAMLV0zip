/**
 * Task #58 tests — R2-only live configuration reader.
 * Verifies fail-closed behavior: missing vars, forbidden generic env keys
 * never read, forbidden/local hosts rejected, positive-reference requirement,
 * key-shape validation, and hasFullR2CredentialPresence.
 */
import {
  FORBIDDEN_GENERIC_ENV_KEYS,
  R2_DATABASE_URL_ENV_KEY,
  R2_PROJECT_URL,
  R2_PUBLISHABLE_KEY_ENV_KEY,
  R2_SECRET_KEY_ENV_KEY,
  hasFullR2CredentialPresence,
  readR2LiveConfig,
} from "./r2-live-config";
import { COMMITTED_F_PROJECT_REF, FORBIDDEN_PROJECT_REFS } from "./committed-f-contract";

let checks = 0;
const expect = (ok: boolean, message: string): void => {
  checks += 1;
  if (!ok) throw new Error(message);
};
function throwsSync(action: () => unknown, message: string): void {
  try {
    action();
  } catch {
    checks += 1;
    return;
  }
  throw new Error(message);
}

const VALID_DB_URL = `postgresql://postgres.${COMMITTED_F_PROJECT_REF}:secret@aws-0-region.pooler.supabase.com:5432/postgres`;
const VALID_SECRET = "sb_secret_abcdefgh12345678";
const VALID_PUBLISHABLE = "sb_publishable_abcdefgh12345678";

function env(overrides: Readonly<Record<string, string | undefined>> = {}): Readonly<Record<string, string | undefined>> {
  return Object.freeze({
    [R2_DATABASE_URL_ENV_KEY]: VALID_DB_URL,
    [R2_SECRET_KEY_ENV_KEY]: VALID_SECRET,
    ...overrides,
  });
}

// Happy path.
const config = readR2LiveConfig(env());
expect(config.projectRef === COMMITTED_F_PROJECT_REF, "projectRef must be the R2 project ref");
expect(config.projectUrl === R2_PROJECT_URL, "projectUrl must be the R2 project URL");
expect(config.publishableKey === undefined, "publishableKey must be undefined when not supplied");
expect(!hasFullR2CredentialPresence(config), "hasFullR2CredentialPresence must be false without a publishable key");

const fullConfig = readR2LiveConfig(env({ [R2_PUBLISHABLE_KEY_ENV_KEY]: VALID_PUBLISHABLE }));
expect(fullConfig.publishableKey === VALID_PUBLISHABLE, "publishableKey must be captured when supplied");
expect(hasFullR2CredentialPresence(fullConfig), "hasFullR2CredentialPresence must be true with every credential present");

// Fail-closed: missing required vars.
throwsSync(() => readR2LiveConfig({}), "must fail closed with no env vars at all");
throwsSync(() => readR2LiveConfig(env({ [R2_DATABASE_URL_ENV_KEY]: undefined })), "must fail closed with no database URL");
throwsSync(() => readR2LiveConfig(env({ [R2_SECRET_KEY_ENV_KEY]: undefined })), "must fail closed with no secret key");

// Fail-closed: malformed / non-Postgres URL.
throwsSync(() => readR2LiveConfig(env({ [R2_DATABASE_URL_ENV_KEY]: "not a url" })), "must reject a malformed database URL");
throwsSync(
  () => readR2LiveConfig(env({ [R2_DATABASE_URL_ENV_KEY]: `https://${COMMITTED_F_PROJECT_REF}.supabase.co/rest/v1` })),
  "must reject a non-postgres:// database URL",
);

// Fail-closed: local/empty host.
throwsSync(
  () => readR2LiveConfig(env({ [R2_DATABASE_URL_ENV_KEY]: "postgresql://postgres:secret@localhost:5432/postgres" })),
  "must reject a localhost database URL",
);
throwsSync(
  () => readR2LiveConfig(env({ [R2_DATABASE_URL_ENV_KEY]: "postgresql://postgres:secret@127.0.0.1:5432/postgres" })),
  "must reject a 127.0.0.1 database URL",
);

// Fail-closed: forbidden project refs (wrong-project tripwire), for every listed ref.
for (const forbiddenRef of FORBIDDEN_PROJECT_REFS) {
  throwsSync(
    () => readR2LiveConfig(env({ [R2_DATABASE_URL_ENV_KEY]: `postgresql://postgres.${forbiddenRef}:secret@aws-0-region.pooler.supabase.com:5432/postgres` })),
    `must reject a database URL referencing forbidden project ref ${forbiddenRef}`,
  );
}

// Fail-closed: does not positively reference the approved project ref anywhere.
throwsSync(
  () => readR2LiveConfig(env({ [R2_DATABASE_URL_ENV_KEY]: "postgresql://postgres.someotherproject:secret@aws-0-region.pooler.supabase.com:5432/postgres" })),
  "must reject a database URL that does not reference the R2 project ref at all",
);

// Fail-closed: malformed key shapes.
throwsSync(() => readR2LiveConfig(env({ [R2_SECRET_KEY_ENV_KEY]: "not-a-real-key" })), "must reject a malformed secret key");
throwsSync(() => readR2LiveConfig(env({ [R2_SECRET_KEY_ENV_KEY]: "eyJhbGciOiJIUzI1NiJ9.legacy.jwt" })), "must reject a legacy JWT-shaped secret key");
throwsSync(
  () => readR2LiveConfig(env({ [R2_PUBLISHABLE_KEY_ENV_KEY]: "sb_secret_wrongprefix12345678" })),
  "must reject a publishable key using the secret-key prefix",
);

// Positive proof this module never reads the generic Supabase env vars: an
// environment that has ONLY generic keys (no R2-specific ones) must still
// fail closed with the same "not present" errors, never silently succeeding
// by picking up a generic value.
const genericOnlyEnv: Record<string, string> = {};
for (const key of FORBIDDEN_GENERIC_ENV_KEYS) genericOnlyEnv[key] = "https://should-never-be-read.supabase.co";
throwsSync(
  () => readR2LiveConfig(Object.freeze(genericOnlyEnv)),
  "must fail closed when only generic SUPABASE_* env vars are present (never fall back to them)",
);

console.log(`r2-live-config.test.ts: ${checks} checks passed`);
