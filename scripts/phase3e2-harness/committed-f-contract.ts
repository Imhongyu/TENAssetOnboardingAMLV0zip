import type { PersonaKey } from "./types";
import {
  assertRunId,
  deterministicUuid,
  MIGRATION_023_SHA256,
  testMarker,
} from "./types";

export const COMMITTED_F_PROJECT_REF = "mponcjvkshoohlilgjcz";
export const COMMITTED_F_BOOTSTRAP_FIRM_ID = "f1000000-0000-0000-0000-000000000001";
export const FORBIDDEN_PROJECT_REFS = [
  "vwfrvxjiaoqhjaerbwau",
  "tllpcjwhqmvfkietzghq",
] as const;
export const COMMITTED_F_MIGRATION_024_ABSENT = true;

export const COMMITTED_F_SCENARIO_IDS = [
  "F1", "F2", "F3", "F4", "F5", "F6",
  "F7", "F8", "F9", "F10", "F11", "F12",
] as const;
export type CommittedFScenarioId = (typeof COMMITTED_F_SCENARIO_IDS)[number];

export const COMMITTED_F_FIXTURE_KEYS = [
  "F1_CASE", "F2_CASE", "F4_CASE", "F5_CASE", "F6_CASE",
  "FIRM_A", "FIRM_B",
  "F6_INVALID_CASE", "F7_CASE", "F8_CASE", "F9_CASE",
  "F10_CASE", "F11_CASE", "F12_CASE",
  "F9_OTHER_CASE", "F10_OTHER_CASE", "F11_OTHER_CASE",
  "F8_PI_CLASSIFICATION", "F8_ACTIVE_CONFIG", "F8_INACTIVE_CONFIG",
  "F8_OTHER_FIRM_CONFIG", "F5_ASSESSMENT", "F7_ASSESSMENT", "F8_ASSESSMENT",
  "F9_ASSESSMENT", "F10_ASSESSMENT", "F11_ASSESSMENT", "F12_ASSESSMENT",
  "F5_ITEM", "F7_ITEM", "F9_ITEM", "F10_ITEM", "F11_ITEM", "F12_ITEM",
  "F5_DOCUMENT", "F7_DOCUMENT_EFFECTIVE", "F7_DOCUMENT_SECOND",
  "F9_DOCUMENT_ELIGIBLE", "F9_DOCUMENT_REJECTED", "F9_DOCUMENT_OTHER_CASE",
  "F10_KYC_CURRENT", "F10_KYC_STALE", "F10_KYC_OTHER_CASE",
  "F11_PI_CURRENT", "F11_PI_STALE", "F11_PI_OTHER_CASE",
  "F5_LINK", "F7_EFFECTIVE_LINK", "F7_REMOVABLE_LINK", "F9_LINK",
  "F10_LINK", "F11_LINK", "F12_ACTIVE_LINK", "F12_REMOVABLE_LINK",
  "F3_CREATED_CASE", "F8_CREATED_ASSESSMENT", "F12_RELINK",
] as const;
export type CommittedFFixtureKey = (typeof COMMITTED_F_FIXTURE_KEYS)[number];

export const COMMITTED_F_GENERATED_BINDINGS = Object.freeze({
  "F3-admin-create": "F3_CREATED_CASE",
  "F5-link-note-create": "F5_LINK",
  "F7-effective-role-success": "F7_EFFECTIVE_LINK",
  "F8-active-create": "F8_CREATED_ASSESSMENT",
  "F9-current-success": "F9_LINK",
  "F10-current-success": "F10_LINK",
  "F11-current-success": "F11_LINK",
  "F12-relink": "F12_RELINK",
} as const satisfies Readonly<Record<string, CommittedFFixtureKey>>);

export const COMMITTED_F_PERSONAS = [
  "admin",
  "complianceOfficer",
  "relationshipManager",
  "viewer",
  "effectiveRole",
  "secondFirm",
] as const satisfies readonly PersonaKey[];
export type CommittedFPersona = (typeof COMMITTED_F_PERSONAS)[number];

export interface CommittedFAuthBinding {
  readonly persona: CommittedFPersona;
  readonly email: string;
  readonly marker: string;
  readonly actualUserId: string | undefined;
}

export interface CommittedFManifest {
  readonly runId: string;
  readonly marker: string;
  readonly projectRef: typeof COMMITTED_F_PROJECT_REF;
  readonly migration023Sha256: typeof MIGRATION_023_SHA256;
  readonly migration024Absent: true;
  readonly auth: Readonly<Record<CommittedFPersona, CommittedFAuthBinding>>;
  readonly fixtureIds: Readonly<Record<CommittedFFixtureKey, string>>;
}

export type RequestMethod = "GET" | "PATCH" | "POST";
export type RequiredAal = "none" | "aal1" | "aal2";
export type FirmRelation = "none" | "firm-a" | "firm-b" | "cross-tenant";
export type ExpectedOutcome = "success" | "denial" | "empty-result";

export interface CommittedFRequest {
  readonly requestId: string;
  readonly method: RequestMethod;
  readonly endpoint: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly callerPersona: CommittedFPersona | null;
  readonly requiredAal: RequiredAal;
  readonly firmRelation: FirmRelation;
  readonly expectedOutcome: ExpectedOutcome;
  readonly expectedStatus: "2xx" | "4xx";
  readonly maxAttempts: 1;
}

export interface ExpectedMutation {
  readonly table: string;
  readonly rowId: string;
  readonly column: string;
  readonly pre: string;
  readonly post: string;
  readonly onDenial: "empty";
}

export interface ExpectedAuditEvent {
  readonly eventType: string;
  readonly count: 1;
  readonly actorUserId: string | undefined;
  readonly firmId: string;
  readonly caseId?: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly requiredPayloadPaths: readonly string[];
  readonly forbiddenValueTokens: readonly string[];
}

export interface ExpectedSecurityEvent {
  readonly count: 0;
  readonly eventType?: string;
  readonly actorUserId?: string;
}

export interface ObservedAuditEvent {
  readonly eventType: string;
  readonly actorUserId: string;
  readonly firmId: string;
  readonly caseId?: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly payload: unknown;
}

export interface RetainedReferent {
  readonly table: string;
  readonly id: string;
  readonly marker: string;
  readonly reason: string;
  readonly eventIds: readonly string[];
  readonly sourceScenario: CommittedFScenarioId;
  readonly projectDisposalBoundary: true;
}

export type CleanupClass = "A" | "B" | "C" | "D";

export interface CleanupInstruction {
  readonly class: CleanupClass;
  readonly table: string;
  readonly id: string;
  readonly ownerProof: string;
  readonly allowedOperation: "delete-exact" | "retain-until-disposal" | "never-mutate";
  readonly postcondition: string;
}

export interface FinalStateAssertion {
  readonly subject: string;
  readonly expected: string;
  readonly actualReader: string;
  readonly failureClass: string;
}

export interface CommittedFScenario {
  readonly id: CommittedFScenarioId;
  readonly purpose: string;
  readonly contractSource: "TASK43";
  readonly callerPersona: CommittedFPersona | "multiple";
  readonly requiredAal: RequiredAal;
  readonly firmRelation: FirmRelation;
  readonly requests: readonly CommittedFRequest[];
  readonly fixtureIds: readonly string[];
  readonly preconditions: readonly string[];
  readonly expectedMutations: readonly ExpectedMutation[];
  readonly expectedAuditEvents: readonly ExpectedAuditEvent[];
  readonly expectedSecurityEvents: readonly ExpectedSecurityEvent[];
  readonly cleanupInstructions: readonly CleanupInstruction[];
  readonly retainedReferents: readonly RetainedReferent[];
  readonly finalAssertions: readonly FinalStateAssertion[];
}

export interface CommittedFPlan {
  readonly lane: "committed-f";
  readonly projectRef: typeof COMMITTED_F_PROJECT_REF;
  readonly runId: string;
  readonly marker: string;
  readonly migration023Sha256: typeof MIGRATION_023_SHA256;
  readonly migration024Absent: true;
  readonly manifest: CommittedFManifest;
  readonly scenarios: readonly CommittedFScenario[];
  readonly finalAssertions: readonly FinalStateAssertion[];
}

export interface CallerAalProof {
  readonly requestId: string;
  readonly persona: CommittedFPersona | null;
  readonly userId: string | undefined;
  readonly firm: "firm-a" | "firm-b" | "none";
  readonly aal: RequiredAal;
  readonly sessionOrigin: "pre-mfa" | "post-mfa" | "none";
  readonly genuineUserSession: boolean;
}

export interface RequestReceipt {
  readonly requestId: string;
  readonly statusClass: "2xx" | "4xx" | "5xx" | "error";
  readonly normalizedClass?: "AUTHORIZATION_OR_VALIDATION";
  readonly returnedId?: string;
  readonly returnedObject: boolean;
  readonly attempts: number;
  readonly sanitizedBody: unknown;
}

export interface ScenarioReconciliation {
  readonly scenarioId: CommittedFScenarioId;
  readonly passed: boolean;
  readonly unexpectedBusinessDeltaCount: number;
  readonly missingMutationCount: number;
  readonly unexpectedAuditEventCount: number;
  readonly missingAuditEventCount: number;
  readonly unexpectedSecurityEventCount: number;
  readonly privacyLeakCount: number;
  readonly missingAuditPayloadPathCount: number;
  readonly diagnostic: string;
}

export interface CommittedFCleanupReceipt {
  readonly class: CleanupClass;
  readonly table: string;
  readonly id: string;
  readonly ownershipVerified: true;
  readonly action: "deleted-exact" | "retained-for-disposal" | "not-mutate";
  readonly postconditionSatisfied: true;
}

export interface AuthClosureReceipt {
  readonly persona: CommittedFPersona;
  readonly actualUserId: string;
  readonly ownershipVerified: true;
  readonly deleted: true;
}

export interface CommittedFResult {
  readonly lane: "committed-f";
  readonly runId: string;
  readonly projectRef: typeof COMMITTED_F_PROJECT_REF;
  readonly resolvedManifest: CommittedFManifest;
  readonly callerAalProof: readonly CallerAalProof[];
  readonly requestReceipts: readonly RequestReceipt[];
  readonly scenarioReconciliations: readonly ScenarioReconciliation[];
  readonly f7Subchecks: readonly {
    readonly requestId: string;
    readonly passed: boolean;
    readonly receipt: RequestReceipt;
  }[];
  readonly cleanupReceipts: readonly CommittedFCleanupReceipt[];
  readonly authClosureReceipts: readonly AuthClosureReceipt[];
  readonly retainedReferents: readonly RetainedReferent[];
  readonly unexpectedResidueCount: number;
  readonly sanitizedDiagnostic: string;
}

const firmA = (manifest: CommittedFManifest): string =>
  manifest.fixtureIds.FIRM_A;

const id = (manifest: CommittedFManifest, key: CommittedFFixtureKey): string =>
  manifest.fixtureIds[key];

function payload(
  values: Record<string, unknown>,
): Readonly<Record<string, unknown>> {
  return Object.freeze(values);
}

function request(
  requestId: string,
  method: RequestMethod,
  endpoint: string,
  requestPayload: Readonly<Record<string, unknown>>,
  callerPersona: CommittedFPersona | null,
  requiredAal: RequiredAal,
  firmRelation: FirmRelation,
  expectedOutcome: ExpectedOutcome,
): CommittedFRequest {
  return Object.freeze({
    requestId,
    method,
    endpoint,
    payload: requestPayload,
    callerPersona,
    requiredAal,
    firmRelation,
    expectedOutcome,
    expectedStatus: expectedOutcome === "denial" ? "4xx" : "2xx",
    maxAttempts: 1 as const,
  });
}

function mutation(
  table: string,
  rowId: string,
  column: string,
  pre: string,
  post: string,
): ExpectedMutation {
  return Object.freeze({ table, rowId, column, pre, post, onDenial: "empty" });
}

function audit(
  manifest: CommittedFManifest,
  eventType: string,
  actor: CommittedFPersona,
  entityType: string,
  entityId: string,
  caseId?: string,
): ExpectedAuditEvent {
  return Object.freeze({
    eventType,
    count: 1,
    actorUserId: manifest.auth[actor].actualUserId,
    firmId: firmA(manifest),
    ...(caseId ? { caseId } : {}),
    entityType,
    entityId,
    requiredPayloadPaths: Object.freeze(["actor_user_id", "firm_id", "entity_id"]),
    forbiddenValueTokens: Object.freeze([
      `${manifest.marker}_F5_CASE_NOTE`,
      `${manifest.marker}_F5_LINK_NOTE`,
    ]),
  });
}

function noSecurity(): readonly ExpectedSecurityEvent[] {
  return Object.freeze([{ count: 0 }]);
}

function cleanup(
  cleanupClass: CleanupClass,
  table: string,
  fixtureId: string,
): CleanupInstruction {
  return Object.freeze({
    class: cleanupClass,
    table,
    id: fixtureId,
    ownerProof: "exact manifest ID + run marker + current owner re-read",
    allowedOperation: cleanupClass === "A" ? "delete-exact" : "retain-until-disposal",
    postcondition: cleanupClass === "A"
      ? "exact row count is zero"
      : "row remains attributable until disposable-project disposal",
  });
}

function final(
  subject: string,
  expected: string,
): FinalStateAssertion {
  return Object.freeze({
    subject,
    expected,
    actualReader: "bounded exact-ID state reader",
    failureClass: "UNEXPECTED_RESIDUE",
  });
}

function retained(
  manifest: CommittedFManifest,
  scenarioId: CommittedFScenarioId,
  table: string,
  fixtureId: string,
  reason: string,
): RetainedReferent {
  return Object.freeze({
    table,
    id: fixtureId,
    marker: manifest.marker,
    reason,
    eventIds: Object.freeze([deterministicUuid(manifest.runId, `event:${scenarioId}:${fixtureId}`)]),
    sourceScenario: scenarioId,
    projectDisposalBoundary: true,
  });
}

export function createCommittedFManifest(runId: string): CommittedFManifest {
  assertRunId(runId);
  const marker = testMarker(runId);
  const auth = Object.fromEntries(
    COMMITTED_F_PERSONAS.map((persona) => [
      persona,
      Object.freeze({
        persona,
        email: `${marker.toLowerCase()}-${persona}@invalid.example`,
        marker,
        actualUserId: undefined,
      }),
    ]),
  ) as Record<CommittedFPersona, CommittedFAuthBinding>;
  const fixtureIds = Object.fromEntries(
    COMMITTED_F_FIXTURE_KEYS.map((key) => [key, deterministicUuid(runId, `fixture:${key}`)]),
  ) as Record<CommittedFFixtureKey, string>;
  return Object.freeze({
    runId,
    marker,
    projectRef: COMMITTED_F_PROJECT_REF,
    migration023Sha256: MIGRATION_023_SHA256,
    migration024Absent: COMMITTED_F_MIGRATION_024_ABSENT,
    auth: Object.freeze(auth),
    fixtureIds: Object.freeze(fixtureIds),
  });
}

export function bindCommittedFAuthUser(
  manifest: CommittedFManifest,
  persona: CommittedFPersona,
  actualUserId: string,
): CommittedFManifest {
  if (!actualUserId || actualUserId.trim().length === 0) {
    throw new Error("Runtime Auth user ID is required before committed-F binding.");
  }
  if (Object.values(manifest.fixtureIds).includes(actualUserId)) {
    throw new Error("Runtime Auth user ID collides with a committed-F fixture ID.");
  }
  const auth = {
    ...manifest.auth,
    [persona]: Object.freeze({ ...manifest.auth[persona], actualUserId }),
  } as Record<CommittedFPersona, CommittedFAuthBinding>;
  return Object.freeze({ ...manifest, auth: Object.freeze(auth) });
}

export function captureCommittedFGeneratedFixtureId(
  manifest: CommittedFManifest,
  key: "F3_CREATED_CASE" | "F5_LINK" | "F7_EFFECTIVE_LINK" | "F8_CREATED_ASSESSMENT" | "F9_LINK" | "F10_LINK" | "F11_LINK" | "F12_RELINK",
  actualId: string,
): CommittedFManifest {
  if (!actualId || actualId.trim().length === 0) {
    throw new Error("Canonical RPC result ID is required before manifest capture.");
  }
  const fixtureIds = { ...manifest.fixtureIds, [key]: actualId } as Record<CommittedFFixtureKey, string>;
  const ids = Object.values(fixtureIds);
  if (new Set(ids).size !== ids.length) throw new Error("Captured generated fixture ID collided with another fixture.");
  return Object.freeze({ ...manifest, fixtureIds: Object.freeze(fixtureIds) });
}

const COMMITTED_F_GENERATED_FIXTURE_KEYS: ReadonlySet<CommittedFFixtureKey> = new Set(
  Object.values(COMMITTED_F_GENERATED_BINDINGS),
);

/**
 * Proves that `candidate` is a legitimate, monotonic runtime evolution of
 * `baseline` -- the same run, where only the reviewed generated-fixture-ID
 * capture path (`captureCommittedFGeneratedFixtureId`) has advanced any
 * fixture ID. This is the semantic replacement for comparing manifest object
 * references: cleanup ownership and residue reads must trust this function,
 * never `===`/`!==` on a manifest reference, because a freshly re-bootstrapped
 * or otherwise foreign manifest can be reference-distinct from the baseline
 * while still being illegitimate, and the real evolved runtime manifest is
 * always reference-distinct from the baseline by construction (every capture
 * returns a new frozen object) while still being exactly the one cleanup must
 * trust.
 *
 * Throws (fails closed) rather than returning false: a manifest that fails
 * this check is not "nothing to clean up" -- it is either a foreign/corrupted
 * manifest or an unauthorized mutation, and silently treating either as "not
 * owned" is exactly the silent-no-op failure mode this function exists to
 * prevent. Callers that need a legitimate "nothing to do" signal (e.g. no
 * bootstrap ever happened) must detect that before calling this function.
 */
export function assertCommittedFManifestContinuity(
  baseline: CommittedFManifest,
  candidate: CommittedFManifest,
): void {
  if (
    candidate.runId !== baseline.runId
    || candidate.marker !== baseline.marker
    || candidate.projectRef !== baseline.projectRef
    || candidate.migration023Sha256 !== baseline.migration023Sha256
    || candidate.migration024Absent !== baseline.migration024Absent
  ) {
    throw new Error("Committed-F manifest continuity violated: candidate manifest does not belong to the baseline run.");
  }
  for (const persona of COMMITTED_F_PERSONAS) {
    const base = baseline.auth[persona];
    const next = candidate.auth[persona];
    if (
      !next || next.persona !== base.persona || next.email !== base.email
      || next.marker !== base.marker || next.actualUserId !== base.actualUserId
    ) {
      throw new Error(`Committed-F manifest continuity violated: Auth binding for persona "${persona}" changed after bootstrap.`);
    }
  }
  const baseKeys = Object.keys(baseline.fixtureIds) as CommittedFFixtureKey[];
  const candidateKeys = new Set(Object.keys(candidate.fixtureIds));
  if (baseKeys.length !== candidateKeys.size || !baseKeys.every((key) => candidateKeys.has(key))) {
    throw new Error("Committed-F manifest continuity violated: fixture key set changed after bootstrap.");
  }
  for (const key of baseKeys) {
    const baseId = baseline.fixtureIds[key];
    const candidateId = candidate.fixtureIds[key];
    if (COMMITTED_F_GENERATED_FIXTURE_KEYS.has(key)) {
      if (!candidateId || candidateId.trim().length === 0) {
        throw new Error(`Committed-F manifest continuity violated: generated fixture "${key}" has no resolved ID.`);
      }
      continue;
    }
    if (candidateId !== baseId) {
      throw new Error(`Committed-F manifest continuity violated: deterministic fixture "${key}" was replaced without contract authority.`);
    }
  }
  const allIds = Object.values(candidate.fixtureIds);
  if (new Set(allIds).size !== allIds.length) {
    throw new Error("Committed-F manifest continuity violated: candidate fixture IDs collide.");
  }
}

function scenario(
  manifest: CommittedFManifest,
  values: Omit<CommittedFScenario, "contractSource">,
): CommittedFScenario {
  return Object.freeze({ ...values, contractSource: "TASK43" as const });
}

export function createCommittedFScenarios(
  manifest: CommittedFManifest,
): readonly CommittedFScenario[] {
  const marker = manifest.marker;
  const f1 = scenario(manifest, {
    id: "F1",
    purpose: "Direct cases UPDATE denial leaves the exact case unchanged.",
    callerPersona: "viewer",
    requiredAal: "aal2",
    firmRelation: "firm-a",
    requests: [request(
      "F1-direct-case-update",
      "PATCH",
      `/rest/v1/cases?id=eq.${id(manifest, "F1_CASE")}`,
      payload({ client_name: `${marker}_F1_DENIED` }),
      "viewer",
      "aal2",
      "firm-a",
      "denial",
    )],
    fixtureIds: [id(manifest, "F1_CASE")],
    preconditions: ["F1_CASE exists with its pre-state client_name"],
    expectedMutations: [],
    expectedAuditEvents: [],
    expectedSecurityEvents: noSecurity(),
    cleanupInstructions: [cleanup("A", "cases", id(manifest, "F1_CASE"))],
    retainedReferents: [],
    finalAssertions: [final(`cases/${id(manifest, "F1_CASE")}.client_name`, "equals pre-state")],
  });
  const f2 = scenario(manifest, {
    id: "F2",
    purpose: "Case projection proves unauthenticated/AAL/tenant access boundaries.",
    callerPersona: "multiple",
    requiredAal: "none",
    firmRelation: "none",
    requests: [
      request("F2-unauthenticated-read", "GET", `/rest/v1/cases?id=eq.${id(manifest, "F2_CASE")}&select=id,firm_id,case_number,client_name,client_type,fund_id,subscription_amount,subscription_currency,status,assigned_to,created_by,created_at,updated_at`, payload({}), null, "none", "none", "denial"),
      request("F2-viewer-aal1-read", "GET", `/rest/v1/cases?id=eq.${id(manifest, "F2_CASE")}&select=id,firm_id,case_number,client_name,client_type,fund_id,subscription_amount,subscription_currency,status,assigned_to,created_by,created_at,updated_at`, payload({}), "viewer", "aal1", "firm-a", "empty-result"),
      request("F2-viewer-aal2-read", "GET", `/rest/v1/cases?id=eq.${id(manifest, "F2_CASE")}&select=id,firm_id,case_number,client_name,client_type,fund_id,subscription_amount,subscription_currency,status,assigned_to,created_by,created_at,updated_at`, payload({}), "viewer", "aal2", "firm-a", "success"),
      request("F2-second-firm-aal2-read", "GET", `/rest/v1/cases?id=eq.${id(manifest, "F2_CASE")}&select=id,firm_id,case_number,client_name,client_type,fund_id,subscription_amount,subscription_currency,status,assigned_to,created_by,created_at,updated_at`, payload({}), "secondFirm", "aal2", "cross-tenant", "empty-result"),
    ],
    fixtureIds: [id(manifest, "F2_CASE")],
    preconditions: ["F2_CASE is Firm A data", "projection excludes internal_note"],
    expectedMutations: [],
    expectedAuditEvents: [],
    expectedSecurityEvents: noSecurity(),
    cleanupInstructions: [cleanup("A", "cases", id(manifest, "F2_CASE"))],
    retainedReferents: [],
    finalAssertions: [final("F2 projection", "exact four-state access matrix")],
  });
  const f3 = scenario(manifest, {
    id: "F3",
    purpose: "Case creation allows Admin/AAL2 and denies wrong role/tenant.",
    callerPersona: "multiple",
    requiredAal: "aal2",
    firmRelation: "firm-a",
    requests: [
      request("F3-admin-create", "POST", "/rest/v1/rpc/fn_create_case", payload({ p_client_name: `${marker}_F3`, p_client_type: "Individual", p_fund_id: null, p_subscription_amount: null, p_subscription_currency: "USD", p_assigned_to: null, p_internal_note: null }), "admin", "aal2", "firm-a", "success"),
      request("F3-viewer-create-denial", "POST", "/rest/v1/rpc/fn_create_case", payload({ p_client_name: `${marker}_F3`, p_client_type: "Individual", p_fund_id: null, p_subscription_amount: null, p_subscription_currency: "USD", p_assigned_to: null, p_internal_note: null }), "viewer", "aal2", "firm-a", "denial"),
      request("F3-second-firm-create-denial", "POST", "/rest/v1/rpc/fn_create_case", payload({ p_client_name: `${marker}_F3`, p_client_type: "Individual", p_fund_id: null, p_subscription_amount: null, p_subscription_currency: "USD", p_assigned_to: null, p_internal_note: null }), "secondFirm", "aal2", "cross-tenant", "denial"),
    ],
    fixtureIds: [id(manifest, "F3_CREATED_CASE")],
    preconditions: ["Firm A is the Admin tenant", "generated case ID is captured from the 2xx response"],
    expectedMutations: [mutation("cases", id(manifest, "F3_CREATED_CASE"), "row", "absent", "Firm A/Draft/admin")],
    expectedAuditEvents: [audit(manifest, "CASE_CREATED", "admin", "case", id(manifest, "F3_CREATED_CASE"), id(manifest, "F3_CREATED_CASE"))],
    expectedSecurityEvents: noSecurity(),
    cleanupInstructions: [cleanup("B", "cases", id(manifest, "F3_CREATED_CASE"))],
    retainedReferents: [retained(manifest, "F3", "audit_events", id(manifest, "F3_CREATED_CASE"), "CASE_CREATED referent")],
    finalAssertions: [final(`cases/${id(manifest, "F3_CREATED_CASE")}`, "denials create no additional rows")],
  });
  const f4 = scenario(manifest, {
    id: "F4",
    purpose: "Details update is narrow and protected fields/cross-tenant calls deny.",
    callerPersona: "multiple",
    requiredAal: "aal2",
    firmRelation: "firm-a",
    requests: [
      request("F4-rm-update", "POST", "/rest/v1/rpc/fn_update_case_details", payload({ p_case_id: id(manifest, "F4_CASE"), p_patch: { client_name: `${marker}_F4` } }), "relationshipManager", "aal2", "firm-a", "success"),
      request("F4-protected-status-denial", "POST", "/rest/v1/rpc/fn_update_case_details", payload({ p_case_id: id(manifest, "F4_CASE"), p_patch: { status: "Approved" } }), "relationshipManager", "aal2", "firm-a", "denial"),
      request("F4-cross-firm-denial", "POST", "/rest/v1/rpc/fn_update_case_details", payload({ p_case_id: id(manifest, "F4_CASE"), p_patch: { client_name: `${marker}_F4` } }), "secondFirm", "aal2", "cross-tenant", "denial"),
    ],
    fixtureIds: [id(manifest, "F4_CASE")],
    preconditions: ["F4_CASE.client_name equals marker_F4_PRE"],
    expectedMutations: [mutation("cases", id(manifest, "F4_CASE"), "client_name", `${marker}_F4_PRE`, `${marker}_F4`)],
    expectedAuditEvents: [audit(manifest, "CASE_UPDATED", "relationshipManager", "case", id(manifest, "F4_CASE"), id(manifest, "F4_CASE"))],
    expectedSecurityEvents: noSecurity(),
    cleanupInstructions: [cleanup("B", "cases", id(manifest, "F4_CASE"))],
    retainedReferents: [retained(manifest, "F4", "audit_events", id(manifest, "F4_CASE"), "CASE_UPDATED referent")],
    finalAssertions: [final(`cases/${id(manifest, "F4_CASE")}.client_name`, `${marker}_F4`)],
  });
  const f5 = scenario(manifest, {
    id: "F5",
    purpose: "Two canonical writes prove internal_note and link_note never leak into audit evidence.",
    callerPersona: "complianceOfficer",
    requiredAal: "aal2",
    firmRelation: "firm-a",
    requests: [
      request("F5-case-note-update", "POST", "/rest/v1/rpc/fn_update_case_details", payload({ p_case_id: id(manifest, "F5_CASE"), p_patch: { client_name: `${marker}_F5`, internal_note: `${marker}_F5_CASE_NOTE` } }), "complianceOfficer", "aal2", "firm-a", "success"),
      request("F5-link-note-create", "POST", "/rest/v1/rpc/fn_link_cpi_evidence", payload({ p_cpi_assessment_id: id(manifest, "F5_ASSESSMENT"), p_config_item_id: id(manifest, "F5_ITEM"), p_source_type: "DOCUMENT", p_source_id: id(manifest, "F5_DOCUMENT"), p_link_note: `${marker}_F5_LINK_NOTE` }), "complianceOfficer", "aal2", "firm-a", "success"),
    ],
    fixtureIds: [id(manifest, "F5_CASE"), id(manifest, "F5_LINK")],
    preconditions: ["F5_CASE and F5_DOCUMENT are same-firm eligible sources"],
    expectedMutations: [
      mutation("cases", id(manifest, "F5_CASE"), "client_name", "pre-state", `${marker}_F5`),
      mutation("cpi_evidence_links", id(manifest, "F5_LINK"), "row", "absent", "active link"),
    ],
    expectedAuditEvents: [
      audit(manifest, "CASE_UPDATED", "complianceOfficer", "case", id(manifest, "F5_CASE"), id(manifest, "F5_CASE")),
      audit(manifest, "CPI_EVIDENCE_LINKED", "complianceOfficer", "cpi_evidence_link", id(manifest, "F5_LINK")),
    ],
    expectedSecurityEvents: noSecurity(),
    cleanupInstructions: [
      cleanup("B", "cases", id(manifest, "F5_CASE")),
      cleanup("C", "cpi_evidence_links", id(manifest, "F5_LINK")),
    ],
    retainedReferents: [
      retained(manifest, "F5", "audit_events", id(manifest, "F5_CASE"), "case privacy event"),
      retained(manifest, "F5", "audit_events", id(manifest, "F5_LINK"), "link privacy event"),
    ],
    finalAssertions: [final("F5 audit event JSON/text", "contains neither privacy sentinel")],
  });
  const f6 = scenario(manifest, {
    id: "F6",
    purpose: "Workflow transition enforces role, state, tenant, and AAL.",
    callerPersona: "multiple",
    requiredAal: "aal2",
    firmRelation: "firm-a",
    requests: [
      request("F6-co-transition", "POST", "/rest/v1/rpc/fn_transition_case_workflow_status", payload({ p_case_id: id(manifest, "F6_CASE"), p_new_status: "In Progress" }), "complianceOfficer", "aal2", "firm-a", "success"),
      request("F6-viewer-denial", "POST", "/rest/v1/rpc/fn_transition_case_workflow_status", payload({ p_case_id: id(manifest, "F6_CASE"), p_new_status: "In Progress" }), "viewer", "aal2", "firm-a", "denial"),
      request("F6-noop-denial", "POST", "/rest/v1/rpc/fn_transition_case_workflow_status", payload({ p_case_id: id(manifest, "F6_INVALID_CASE"), p_new_status: "Draft" }), "complianceOfficer", "aal2", "firm-a", "denial"),
    ],
    fixtureIds: [id(manifest, "F6_CASE"), id(manifest, "F6_INVALID_CASE")],
    preconditions: ["F6_CASE is Draft", "F6_INVALID_CASE is already Draft"],
    expectedMutations: [mutation("cases", id(manifest, "F6_CASE"), "status", "Draft", "In Progress")],
    expectedAuditEvents: [audit(manifest, "CASE_STATUS_CHANGED", "complianceOfficer", "case", id(manifest, "F6_CASE"), id(manifest, "F6_CASE"))],
    expectedSecurityEvents: noSecurity(),
    cleanupInstructions: [cleanup("B", "cases", id(manifest, "F6_CASE")), cleanup("A", "cases", id(manifest, "F6_INVALID_CASE"))],
    retainedReferents: [retained(manifest, "F6", "audit_events", id(manifest, "F6_CASE"), "CASE_STATUS_CHANGED referent")],
    finalAssertions: [final(`cases/${id(manifest, "F6_CASE")}.status`, "In Progress")],
  });
  const f7 = scenario(manifest, {
    id: "F7",
    purpose: "Five individual effective-role authorization checks use concrete canonical RPCs.",
    callerPersona: "multiple",
    requiredAal: "aal2",
    firmRelation: "firm-a",
    requests: [
      request("F7-effective-role-success", "POST", "/rest/v1/rpc/fn_link_cpi_evidence", payload({ p_cpi_assessment_id: id(manifest, "F7_ASSESSMENT"), p_config_item_id: id(manifest, "F7_ITEM"), p_source_type: "DOCUMENT", p_source_id: id(manifest, "F7_DOCUMENT_EFFECTIVE"), p_link_note: null }), "effectiveRole", "aal2", "firm-a", "success"),
      request("F7-viewer-denial", "POST", "/rest/v1/rpc/fn_record_cpi_readiness_response", payload({ p_cpi_assessment_id: id(manifest, "F7_ASSESSMENT"), p_config_item_id: id(manifest, "F7_ITEM"), p_response_status: "ANSWERED", p_response_value: `${marker}_F7` }), "viewer", "aal2", "firm-a", "denial"),
      request("F7-rm-denial", "POST", "/rest/v1/rpc/fn_manage_cpi_decision_maker", payload({ p_operation: "ADD_NEW", p_cpi_assessment_id: id(manifest, "F7_ASSESSMENT"), p_decision_maker_key: null, p_person_reference: `${marker}_F7_PERSON`, p_role_title: "Synthetic role", p_responsibility_description: null, p_investment_experience_summary: null, p_financial_sector_experience_summary: null, p_experience_duration_years: null, p_academic_qualifications_summary: null, p_professional_qualifications_summary: null, p_products_markets_in_scope: null }), "relationshipManager", "aal2", "firm-a", "denial"),
      request("F7-second-firm-denial", "POST", "/rest/v1/rpc/fn_link_cpi_evidence", payload({ p_cpi_assessment_id: id(manifest, "F7_ASSESSMENT"), p_config_item_id: id(manifest, "F7_ITEM"), p_source_type: "DOCUMENT", p_source_id: id(manifest, "F7_DOCUMENT_SECOND"), p_link_note: null }), "secondFirm", "aal2", "cross-tenant", "denial"),
      request("F7-admin-remove-success", "POST", "/rest/v1/rpc/fn_remove_cpi_evidence_link", payload({ p_cpi_evidence_link_id: id(manifest, "F7_REMOVABLE_LINK") }), "admin", "aal2", "firm-a", "success"),
    ],
    fixtureIds: [id(manifest, "F7_ASSESSMENT"), id(manifest, "F7_EFFECTIVE_LINK"), id(manifest, "F7_REMOVABLE_LINK")],
    preconditions: ["effectiveRole has active same-profile additional COMPLIANCE_OFFICER role", "F7_REMOVABLE_LINK is active"],
    expectedMutations: [
      mutation("cpi_evidence_links", id(manifest, "F7_EFFECTIVE_LINK"), "row", "absent", "active link"),
      mutation("cpi_evidence_links", id(manifest, "F7_REMOVABLE_LINK"), "removed_at/removed_by", "null/null", "timestamp/admin"),
    ],
    expectedAuditEvents: [
      audit(manifest, "CPI_EVIDENCE_LINKED", "effectiveRole", "cpi_evidence_link", id(manifest, "F7_EFFECTIVE_LINK")),
      audit(manifest, "CPI_EVIDENCE_UNLINKED", "admin", "cpi_evidence_link", id(manifest, "F7_REMOVABLE_LINK")),
    ],
    expectedSecurityEvents: noSecurity(),
    cleanupInstructions: [cleanup("C", "cpi_evidence_links", id(manifest, "F7_EFFECTIVE_LINK")), cleanup("C", "cpi_evidence_links", id(manifest, "F7_REMOVABLE_LINK"))],
    retainedReferents: [
      retained(manifest, "F7", "audit_events", id(manifest, "F7_EFFECTIVE_LINK"), "effective-role link event"),
      retained(manifest, "F7", "audit_events", id(manifest, "F7_REMOVABLE_LINK"), "unlink history event"),
    ],
    finalAssertions: [final("F7 subresults", "five independently reconciled outcomes")],
  });
  const f8 = scenario(manifest, {
    id: "F8",
    purpose: "CPI assessment creation enforces active same-firm configuration gates.",
    callerPersona: "multiple",
    requiredAal: "aal2",
    firmRelation: "firm-a",
    requests: [
      request("F8-active-create", "POST", "/rest/v1/rpc/fn_create_cpi_assessment", payload({ p_case_id: id(manifest, "F8_CASE"), p_pi_case_classification_id: id(manifest, "F8_PI_CLASSIFICATION"), p_cpi_scope_config_id: id(manifest, "F8_ACTIVE_CONFIG"), p_effective_date: "2030-01-15", p_review_date: null }), "complianceOfficer", "aal2", "firm-a", "success"),
      request("F8-inactive-config-denial", "POST", "/rest/v1/rpc/fn_create_cpi_assessment", payload({ p_case_id: id(manifest, "F8_CASE"), p_pi_case_classification_id: id(manifest, "F8_PI_CLASSIFICATION"), p_cpi_scope_config_id: id(manifest, "F8_INACTIVE_CONFIG"), p_effective_date: "2030-01-15", p_review_date: null }), "complianceOfficer", "aal2", "firm-a", "denial"),
      request("F8-cross-firm-config-denial", "POST", "/rest/v1/rpc/fn_create_cpi_assessment", payload({ p_case_id: id(manifest, "F8_CASE"), p_pi_case_classification_id: id(manifest, "F8_PI_CLASSIFICATION"), p_cpi_scope_config_id: id(manifest, "F8_OTHER_FIRM_CONFIG"), p_effective_date: "2030-01-15", p_review_date: null }), "secondFirm", "aal2", "cross-tenant", "denial"),
    ],
    fixtureIds: [id(manifest, "F8_CASE"), id(manifest, "F8_CREATED_ASSESSMENT")],
    preconditions: ["F8 active configuration and questionnaire are current", "assessment creation is not supersession"],
    expectedMutations: [mutation("cpi_assessments", id(manifest, "F8_CREATED_ASSESSMENT"), "row", "absent", "active assessment")],
    expectedAuditEvents: [audit(manifest, "CPI_ASSESSMENT_CREATED", "complianceOfficer", "cpi_assessment", id(manifest, "F8_CREATED_ASSESSMENT"))],
    expectedSecurityEvents: noSecurity(),
    cleanupInstructions: [cleanup("B", "cpi_assessments", id(manifest, "F8_CREATED_ASSESSMENT"))],
    retainedReferents: [retained(manifest, "F8", "audit_events", id(manifest, "F8_CREATED_ASSESSMENT"), "assessment creation event")],
    finalAssertions: [final(`cpi_assessments/${id(manifest, "F8_CREATED_ASSESSMENT")}`, "one created assessment and no denied rows")],
  });
  const linkScenario = (
    scenarioId: "F9" | "F10" | "F11",
    sourceType: string,
    currentKey: CommittedFFixtureKey,
    staleKey: CommittedFFixtureKey,
    otherCaseKey: CommittedFFixtureKey,
    assessmentKey: CommittedFFixtureKey,
    itemKey: CommittedFFixtureKey,
    linkKey: CommittedFFixtureKey,
  ): CommittedFScenario => scenario(manifest, {
    id: scenarioId,
    purpose: `${sourceType} evidence linking enforces same-case and current-source eligibility.`,
    callerPersona: "complianceOfficer",
    requiredAal: "aal2",
    firmRelation: "firm-a",
    requests: [
      request(`${scenarioId}-current-success`, "POST", "/rest/v1/rpc/fn_link_cpi_evidence", payload({ p_cpi_assessment_id: id(manifest, assessmentKey), p_config_item_id: id(manifest, itemKey), p_source_type: sourceType, p_source_id: id(manifest, currentKey), p_link_note: null }), "complianceOfficer", "aal2", "firm-a", "success"),
      request(`${scenarioId}-stale-denial`, "POST", "/rest/v1/rpc/fn_link_cpi_evidence", payload({ p_cpi_assessment_id: id(manifest, assessmentKey), p_config_item_id: id(manifest, itemKey), p_source_type: sourceType, p_source_id: id(manifest, staleKey), p_link_note: null }), "complianceOfficer", "aal2", "firm-a", "denial"),
      request(`${scenarioId}-other-case-denial`, "POST", "/rest/v1/rpc/fn_link_cpi_evidence", payload({ p_cpi_assessment_id: id(manifest, assessmentKey), p_config_item_id: id(manifest, itemKey), p_source_type: sourceType, p_source_id: id(manifest, otherCaseKey), p_link_note: null }), "complianceOfficer", "aal2", "firm-a", "denial"),
    ],
    fixtureIds: [id(manifest, currentKey), id(manifest, staleKey), id(manifest, otherCaseKey), id(manifest, linkKey)],
    preconditions: ["current extraction is max version", "stale and other-case sources exist only as denial fixtures"],
    expectedMutations: [mutation("cpi_evidence_links", id(manifest, linkKey), "row", "absent", "active link")],
    expectedAuditEvents: [audit(manifest, "CPI_EVIDENCE_LINKED", "complianceOfficer", "cpi_evidence_link", id(manifest, linkKey))],
    expectedSecurityEvents: noSecurity(),
    cleanupInstructions: [cleanup("C", "cpi_evidence_links", id(manifest, linkKey))],
    retainedReferents: [retained(manifest, scenarioId, "audit_events", id(manifest, linkKey), "evidence link event")],
    finalAssertions: [final(`cpi_evidence_links/${id(manifest, linkKey)}`, "one current-source link only")],
  });
  const f12 = scenario(manifest, {
    id: "F12",
    purpose: "Duplicate denial, soft removal, and eligible relink preserve link history.",
    callerPersona: "complianceOfficer",
    requiredAal: "aal2",
    firmRelation: "firm-a",
    requests: [
      request("F12-duplicate-denial", "POST", "/rest/v1/rpc/fn_link_cpi_evidence", payload({ p_cpi_assessment_id: id(manifest, "F12_ASSESSMENT"), p_config_item_id: id(manifest, "F12_ITEM"), p_source_type: "KYC_FACT", p_source_id: id(manifest, "F10_KYC_CURRENT"), p_link_note: null }), "complianceOfficer", "aal2", "firm-a", "denial"),
      request("F12-remove", "POST", "/rest/v1/rpc/fn_remove_cpi_evidence_link", payload({ p_cpi_evidence_link_id: id(manifest, "F12_REMOVABLE_LINK") }), "complianceOfficer", "aal2", "firm-a", "success"),
      request("F12-relink", "POST", "/rest/v1/rpc/fn_link_cpi_evidence", payload({ p_cpi_assessment_id: id(manifest, "F12_ASSESSMENT"), p_config_item_id: id(manifest, "F12_ITEM"), p_source_type: "KYC_FACT", p_source_id: id(manifest, "F10_KYC_CURRENT"), p_link_note: null }), "complianceOfficer", "aal2", "firm-a", "success"),
    ],
    fixtureIds: [id(manifest, "F12_ACTIVE_LINK"), id(manifest, "F12_REMOVABLE_LINK"), id(manifest, "F12_RELINK")],
    preconditions: ["F12_ACTIVE_LINK is active equivalent", "F12_REMOVABLE_LINK is active and eligible"],
    expectedMutations: [
      mutation("cpi_evidence_links", id(manifest, "F12_REMOVABLE_LINK"), "removed_at/removed_by", "null/null", "timestamp/complianceOfficer"),
      mutation("cpi_evidence_links", id(manifest, "F12_RELINK"), "row", "absent", "new active equivalent link"),
    ],
    expectedAuditEvents: [
      audit(manifest, "CPI_EVIDENCE_UNLINKED", "complianceOfficer", "cpi_evidence_link", id(manifest, "F12_REMOVABLE_LINK")),
      audit(manifest, "CPI_EVIDENCE_LINKED", "complianceOfficer", "cpi_evidence_link", id(manifest, "F12_RELINK")),
    ],
    expectedSecurityEvents: noSecurity(),
    cleanupInstructions: [cleanup("C", "cpi_evidence_links", id(manifest, "F12_ACTIVE_LINK")), cleanup("C", "cpi_evidence_links", id(manifest, "F12_REMOVABLE_LINK")), cleanup("C", "cpi_evidence_links", id(manifest, "F12_RELINK"))],
    retainedReferents: [
      retained(manifest, "F12", "audit_events", id(manifest, "F12_REMOVABLE_LINK"), "soft-remove history"),
      retained(manifest, "F12", "audit_events", id(manifest, "F12_RELINK"), "relink event"),
    ],
    finalAssertions: [final("F12 source equivalence", "one active relink plus physically retained removed history")],
  });
  return Object.freeze([
    f1,
    f2,
    f3,
    f4,
    f5,
    f6,
    f7,
    f8,
    linkScenario("F9", "DOCUMENT", "F9_DOCUMENT_ELIGIBLE", "F9_DOCUMENT_REJECTED", "F9_DOCUMENT_OTHER_CASE", "F9_ASSESSMENT", "F9_ITEM", "F9_LINK"),
    linkScenario("F10", "KYC_FACT", "F10_KYC_CURRENT", "F10_KYC_STALE", "F10_KYC_OTHER_CASE", "F10_ASSESSMENT", "F10_ITEM", "F10_LINK"),
    linkScenario("F11", "PI_EVIDENCE", "F11_PI_CURRENT", "F11_PI_STALE", "F11_PI_OTHER_CASE", "F11_ASSESSMENT", "F11_ITEM", "F11_LINK"),
    f12,
  ]);
}

export function createCommittedFPlanFromManifest(manifest: CommittedFManifest): CommittedFPlan {
  const scenarios = createCommittedFScenarios(manifest);
  const finalAssertions = Object.freeze(scenarios.flatMap((item) => item.finalAssertions));
  return Object.freeze({
    lane: "committed-f",
    projectRef: COMMITTED_F_PROJECT_REF,
    runId: manifest.runId,
    marker: manifest.marker,
    migration023Sha256: MIGRATION_023_SHA256,
    migration024Absent: true,
    manifest,
    scenarios,
    finalAssertions,
  });
}

export function createCommittedFPlan(runId: string): CommittedFPlan {
  return createCommittedFPlanFromManifest(createCommittedFManifest(runId));
}