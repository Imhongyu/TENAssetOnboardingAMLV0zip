import type { FixtureKey, FixtureManifest } from "./types";
import { PHASE3E2_MARKER_PREFIX, testMarker } from "./types";

export const REDACTED = "[REDACTED]";

const SENSITIVE_KEY_PARTS = new Set([
  "password",
  "passwd",
  "secret",
  "servicerole",
  "anonkey",
  "apikey",
  "accesstoken",
  "refreshtoken",
  "authorization",
  "jwt",
  "totp",
  "factorid",
  "challengeid",
  "otp",
  "recoverycodes",
]);

/**
 * MFA-shaped generic code keys. Supabase SDK responses carry verification
 * codes under generic names like `code`, so any key whose normalized form is
 * or ends with "code" is structurally redacted. Over-redaction is the safe
 * direction for harness artifacts.
 */
function isMfaShapedCodeKey(normalized: string): boolean {
  return normalized === "code" || normalized === "otp" || normalized.endsWith("code");
}

export const NEVER_PRINT_KEYS = new Set([
  "PHASE3E2_DATABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "SUPABASE_ANON_KEY",
  "SESSION_SECRET",
  ...SENSITIVE_KEY_PARTS,
]);

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g;
const DATABASE_URL_PATTERN = /\b(?:postgres(?:ql)?|supabase):\/\/[^\s'"`]+/gi;
const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi;
const OTPAUTH_URI_PATTERN = /\botpauth:\/\/[^\s'"`]+/gi;
const SUPABASE_SECRET_KEY_PATTERN = /\bsb_(?:secret|publishable)_[A-Za-z0-9_-]+/g;
const SUPABASE_ACCESS_TOKEN_PATTERN = /\bsbp_[A-Za-z0-9]{8,}\b/g;

function normalizedKey(key: string): string {
  return key.replace(/[^a-z0-9]/gi, "").toLowerCase();
}

function isSensitiveKey(key: string): boolean {
  const normalized = normalizedKey(key);
  if (isMfaShapedCodeKey(normalized)) return true;
  return [...SENSITIVE_KEY_PARTS].some((part) => normalized.includes(part));
}

function redactString(value: string): string {
  return value
    .replace(DATABASE_URL_PATTERN, REDACTED)
    .replace(OTPAUTH_URI_PATTERN, REDACTED)
    .replace(SUPABASE_SECRET_KEY_PATTERN, REDACTED)
    .replace(SUPABASE_ACCESS_TOKEN_PATTERN, REDACTED)
    .replace(BEARER_PATTERN, `Bearer ${REDACTED}`)
    .replace(JWT_PATTERN, REDACTED);
}

/**
 * Redacts structured data before serialization. It only reads enumerable
 * object properties and never mutates the original input.
 */
export function redactStructured(value: unknown, seen = new WeakSet<object>()): unknown {
  if (typeof value === "string") {
    try {
      return redactStructured(JSON.parse(value), seen);
    } catch {
      return redactString(value);
    }
  }
  if (value === null || typeof value !== "object") return value;
  if (seen.has(value)) return "[CIRCULAR]";
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((entry) => redactStructured(entry, seen));
  }

  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    result[key] = isSensitiveKey(key) ? REDACTED : redactStructured(entry, seen);
  }
  return result;
}

export function redact(value: unknown): string {
  const redacted = redactStructured(value);
  return typeof redacted === "string" ? redacted : JSON.stringify(redacted);
}

export function assertReviewOnlyMode(): void {
  if (process.env.PHASE3E2_HARNESS_EXECUTE) {
    throw new Error(
      "Live execution is disabled for this review package. Remove PHASE3E2_HARNESS_EXECUTE and use dry-run only.",
    );
  }
}

/**
 * Future live execution requires a separately reviewed, run-scoped approval.
 * It is deliberately not derived from a default or environment-only value.
 */
export function assertExplicitExecutionApproval(
  manifest: FixtureManifest,
  approval: string | undefined,
): void {
  const expected = `APPROVE_${manifest.runId}`;
  if (approval !== expected) {
    throw new Error("Explicit run-scoped execution approval is required.");
  }
}

export function assertManifestIsTestScoped(manifest: FixtureManifest): void {
  if (!manifest.marker.startsWith(PHASE3E2_MARKER_PREFIX)) {
    throw new Error("Fixture marker is not Phase 3E-2 scoped.");
  }
  if (manifest.marker !== testMarker(manifest.runId)) {
    throw new Error("Fixture manifest marker does not match its run ID.");
  }

  const userIds = Object.values(manifest.users);
  const profileIds = Object.values(manifest.profiles);
  const fixtureIds = Object.values(manifest.fixtures);
  if (new Set(userIds).size !== userIds.length) {
    throw new Error("Fixture manifest contains duplicate Auth-user IDs.");
  }
  if (new Set(fixtureIds).size !== fixtureIds.length) {
    throw new Error("Fixture manifest contains duplicate database fixture IDs.");
  }
  if (fixtureIds.some((id) => userIds.includes(id))) {
    throw new Error("A database fixture ID collides with an Auth-user ID.");
  }
  for (const [persona, userId] of Object.entries(manifest.users)) {
    if (manifest.profiles[persona as keyof typeof manifest.profiles] !== userId) {
      throw new Error("Each synthetic profile must match its synthetic Auth-user ID.");
    }
  }
  if (new Set(profileIds).size !== profileIds.length) {
    throw new Error("Fixture manifest contains duplicate profile IDs.");
  }
  const fixtureKeys = Object.keys(manifest.fixtures) as FixtureKey[];
  if (Object.keys(manifest.fixtureDescriptors).length !== fixtureKeys.length) {
    throw new Error("Fixture manifest descriptor coverage is incomplete.");
  }
  for (const key of fixtureKeys) {
    if (!manifest.fixtureDescriptors[key]) {
      throw new Error(`Fixture manifest is missing descriptor coverage for ${key}.`);
    }
  }
  for (const [key, descriptor] of Object.entries(manifest.fixtureDescriptors) as [
    FixtureKey,
    FixtureManifest["fixtureDescriptors"][FixtureKey],
  ][]) {
    if (descriptor.id !== manifest.fixtures[key] || descriptor.key !== key) {
      throw new Error(`Fixture descriptor mismatch for ${key}.`);
    }
    if (descriptor.dependsOn.includes(key)) {
      throw new Error(`Fixture ${key} cannot depend on itself.`);
    }
    for (const dependency of descriptor.dependsOn) {
      if (!manifest.fixtureDescriptors[dependency]) {
        throw new Error(`Fixture ${key} has an unknown dependency.`);
      }
    }
  }
}

export type CleanupTable =
  | "cpi_evidence_links"
  | "cpi_readiness_responses"
  | "cpi_decision_makers"
  | "cpi_assessments"
  | "cpi_readiness_item_config"
  | "cpi_questionnaire_versions"
  | "kyc_evidence_facts"
  | "pi_financial_evidence"
  | "document_extracted_fields"
  | "document_extractions"
  | "documents"
  | "cases"
  | "funds"
  | "firms"
  | "profile_additional_roles";

interface CleanupTableSpec {
  readonly primaryKey: "id";
  readonly allowedFixtureKinds: readonly string[];
}

const CLEANUP_TABLES: Readonly<Record<CleanupTable, CleanupTableSpec>> = {
  cpi_evidence_links: { primaryKey: "id", allowedFixtureKinds: ["evidence-link"] },
  cpi_readiness_responses: { primaryKey: "id", allowedFixtureKinds: [] },
  cpi_decision_makers: { primaryKey: "id", allowedFixtureKinds: [] },
  cpi_assessments: { primaryKey: "id", allowedFixtureKinds: ["cpi-assessment"] },
  cpi_readiness_item_config: { primaryKey: "id", allowedFixtureKinds: ["cpi-config"] },
  cpi_questionnaire_versions: { primaryKey: "id", allowedFixtureKinds: ["questionnaire-version"] },
  kyc_evidence_facts: { primaryKey: "id", allowedFixtureKinds: ["kyc-fact"] },
  pi_financial_evidence: { primaryKey: "id", allowedFixtureKinds: ["pi-evidence"] },
  document_extracted_fields: { primaryKey: "id", allowedFixtureKinds: ["document-field"] },
  document_extractions: { primaryKey: "id", allowedFixtureKinds: ["document-extraction"] },
  documents: { primaryKey: "id", allowedFixtureKinds: ["document"] },
  cases: { primaryKey: "id", allowedFixtureKinds: ["case"] },
  funds: { primaryKey: "id", allowedFixtureKinds: ["fund"] },
  firms: { primaryKey: "id", allowedFixtureKinds: ["firm"] },
  profile_additional_roles: { primaryKey: "id", allowedFixtureKinds: ["profile-role"] },
};

export interface TypedCleanupTarget {
  readonly table: CleanupTable;
  readonly primaryKey: "id";
  readonly fixtureKey: FixtureKey;
  readonly fixtureId: string;
  readonly runMarker: string;
  readonly cleanupPhase: number;
}

export interface ParameterizedCleanupOperation {
  readonly kind: "catalog-verification-required";
  readonly table: CleanupTable;
  readonly sqlTemplate: string;
  readonly parameters: readonly [string, string];
  readonly target: TypedCleanupTarget;
  readonly executable: false;
  readonly hardStopReason: string;
}

export function createTypedCleanupTarget(
  manifest: FixtureManifest,
  table: CleanupTable,
  fixtureKey: FixtureKey,
): TypedCleanupTarget {
  assertManifestIsTestScoped(manifest);
  const spec = CLEANUP_TABLES[table];
  if (!spec) throw new Error("Cleanup table is not allowlisted.");
  const descriptor = manifest.fixtureDescriptors[fixtureKey];
  if (!descriptor || !spec.allowedFixtureKinds.includes(descriptor.kind)) {
    throw new Error("Cleanup target does not match the allowlisted fixture kind.");
  }
  if (!UUID_PATTERN.test(descriptor.id)) throw new Error("Cleanup fixture ID is malformed.");
  if (!manifest.marker || manifest.marker !== testMarker(manifest.runId)) {
    throw new Error("Cleanup run marker is missing or mismatched.");
  }
  return Object.freeze({
    table,
    primaryKey: spec.primaryKey,
    fixtureKey,
    fixtureId: descriptor.id,
    runMarker: manifest.marker,
    cleanupPhase: descriptor.cleanupPhase,
  });
}

/**
 * This produces a parameterized, non-executable cleanup representation. The
 * repository has no universal confirmed run-marker column, so the operation
 * intentionally hard-stops until a future read-only catalog check supplies a
 * table-specific ownership predicate. It is never raw caller SQL.
 */
export function generateCleanupOperation(target: TypedCleanupTarget): ParameterizedCleanupOperation {
  const spec = CLEANUP_TABLES[target.table];
  if (!spec || target.primaryKey !== spec.primaryKey) {
    throw new Error("Cleanup primary-key column is not allowlisted.");
  }
  if (!UUID_PATTERN.test(target.fixtureId)) throw new Error("Cleanup fixture ID is malformed.");
  if (!target.runMarker.startsWith(PHASE3E2_MARKER_PREFIX)) {
    throw new Error("Cleanup run marker is malformed.");
  }
  return Object.freeze({
    kind: "catalog-verification-required",
    table: target.table,
    sqlTemplate: `DELETE FROM public.${target.table} WHERE id = $1 AND <catalog_verified_run_marker_predicate> = $2`,
    parameters: Object.freeze([target.fixtureId, target.runMarker] as const),
    target,
    executable: false,
    hardStopReason: "No universal run-marker predicate is confirmed by the repository schema.",
  });
}

export function assertCleanupOperationReady(
  operation: ParameterizedCleanupOperation,
  markerPredicateCatalogVerified: boolean,
): never {
  if (!markerPredicateCatalogVerified) {
    throw new Error("Cleanup execution is blocked until the marker predicate is catalog-verified.");
  }
  throw new Error("This review package never executes cleanup operations.");
}

/** Raw cleanup SQL is permanently rejected at this boundary. */
export function assertSafeCleanupPlan(_sql: string, _marker: string): never {
  throw new Error("Raw cleanup SQL is not accepted; use a typed cleanup target.");
}