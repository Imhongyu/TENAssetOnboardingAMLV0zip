import type {
  CommittedFManifest,
  CommittedFPersona,
  CommittedFRequest,
  ExpectedAuditEvent,
  ExpectedMutation,
  ObservedAuditEvent,
  RequestReceipt,
} from "./committed-f-contract";
import { COMMITTED_F_PROJECT_REF } from "./committed-f-contract";
import type { CleanupInstruction } from "./committed-f-contract";

export interface BindingProof {
  readonly actualUserId: string;
  readonly email: string;
  readonly persona: CommittedFPersona;
  readonly marker: string;
  readonly firm: "firm-a" | "firm-b";
  /** Authenticated profile binding; required alongside firm/role claims. */
  readonly profileId: string;
  readonly primaryRole: string;
  readonly additionalRoles: readonly string[];
}

export interface CommittedFSession {
  readonly kind: "committed-f-user-session";
  readonly userId: string;
  readonly persona: CommittedFPersona;
  readonly marker: string;
  readonly firm: "firm-a" | "firm-b";
  readonly aal: "aal1" | "aal2";
  readonly origin: "pre-mfa" | "post-mfa";
  readonly clientKind: "user-session";
}

export interface AuthUserCreation {
  readonly persona: CommittedFPersona;
  readonly email: string;
  readonly marker: string;
}

export interface CommittedFAuthAdapter {
  createSyntheticUser(
    request: AuthUserCreation,
  ): Promise<{ readonly actualUserId: string }>;
  readSyntheticUserBinding(
    request: { readonly actualUserId: string; readonly marker: string; readonly persona: CommittedFPersona },
  ): Promise<BindingProof>;
  createAal1Session(request: {
    readonly persona: CommittedFPersona;
  }): Promise<CommittedFSession>;
  upgradeToAal2(request: {
    readonly persona: CommittedFPersona;
    readonly session: CommittedFSession;
  }): Promise<CommittedFSession>;
  deleteOwnedSyntheticUser(request: {
    readonly actualUserId: string;
    readonly marker: string;
    readonly persona: CommittedFPersona;
  }): Promise<{ readonly deleted: true }>;
}

export interface CommittedFOperationResult {
  readonly receipt: RequestReceipt;
  readonly mutations: readonly ExpectedMutation[];
  readonly auditEvents: readonly ObservedAuditEvent[];
  readonly securityEventCount: 0;
}

export interface CommittedFBehavioralAdapter {
  patchCaseDirectDmlDenied(request: {
    readonly session: CommittedFSession;
    readonly caseId: string;
    readonly attemptedClientName: string;
  }): Promise<CommittedFOperationResult>;
  readCaseProjection(request: {
    readonly session: CommittedFSession | null;
    readonly caseId: string;
  }): Promise<CommittedFOperationResult>;
  createCase(request: {
    readonly session: CommittedFSession;
    readonly payload: Readonly<Record<string, unknown>>;
  }): Promise<CommittedFOperationResult>;
  updateCaseDetails(request: {
    readonly session: CommittedFSession;
    readonly caseId: string;
    readonly patch: Readonly<Record<string, unknown>>;
  }): Promise<CommittedFOperationResult>;
  transitionCaseStatus(request: {
    readonly session: CommittedFSession;
    readonly caseId: string;
    readonly newStatus: string;
  }): Promise<CommittedFOperationResult>;
  setPiClassification(request: {
    readonly session: CommittedFSession;
    readonly caseId: string;
    readonly classificationId: string;
    readonly note: string | null;
  }): Promise<CommittedFOperationResult>;
  recordReadinessResponse(request: {
    readonly session: CommittedFSession;
    readonly assessmentId: string;
    readonly itemId: string;
    readonly responseStatus: string;
    readonly responseValue: string | null;
  }): Promise<CommittedFOperationResult>;
  manageDecisionMaker(request: {
    readonly session: CommittedFSession;
    readonly operation: string;
    readonly assessmentId: string;
    readonly payload: Readonly<Record<string, unknown>>;
  }): Promise<CommittedFOperationResult>;
  createCpiAssessment(request: {
    readonly session: CommittedFSession;
    readonly caseId: string;
    readonly classificationId: string;
    readonly scopeConfigId: string;
    readonly effectiveDate: string;
    readonly reviewDate: string | null;
  }): Promise<CommittedFOperationResult>;
  linkCpiEvidence(request: {
    readonly session: CommittedFSession;
    readonly assessmentId: string;
    readonly configItemId: string;
    readonly sourceType: "DOCUMENT" | "KYC_FACT" | "PI_EVIDENCE";
    readonly sourceId: string;
    readonly linkNote: string | null;
  }): Promise<CommittedFOperationResult>;
  removeCpiEvidenceLink(request: {
    readonly session: CommittedFSession;
    readonly linkId: string;
  }): Promise<CommittedFOperationResult>;
}

export interface StateSnapshot {
  readonly scenarioId: string;
  readonly capturedAt: "pre-state" | "post-state";
  readonly rows: readonly ExpectedMutation[];
}

export interface EventLedger {
  readonly scenarioId: string;
  readonly auditEvents: readonly ObservedAuditEvent[];
  readonly securityEventCount: number;
}

export interface CommittedFEvidenceAdapter {
  snapshotManifestState(request: {
    readonly manifest: CommittedFManifest;
    readonly scenarioId: string;
    readonly phase: "pre-state" | "post-state";
  }): Promise<StateSnapshot>;
  readEventLedger(request: {
    readonly manifest: CommittedFManifest;
    readonly scenarioId: string;
  }): Promise<EventLedger>;
}

export interface CleanupReceipt {
  readonly instruction: CleanupInstruction;
  readonly ownershipVerified: true;
  readonly affectedCount: 0 | 1;
  readonly postconditionSatisfied: boolean;
}

export interface CommittedFCleanupAdapter {
  cleanupClassA(request: {
    readonly manifest: CommittedFManifest;
    readonly targets: readonly CleanupInstruction[];
  }): Promise<{
    readonly receipts: readonly CleanupReceipt[];
    readonly unexpectedResidueCount: number;
  }>;
}

export interface CommittedFAdapterBundle {
  readonly projectRef: typeof COMMITTED_F_PROJECT_REF;
  readonly auth: CommittedFAuthAdapter;
  readonly behavioral: CommittedFBehavioralAdapter;
  readonly evidence: CommittedFEvidenceAdapter;
  readonly cleanup: CommittedFCleanupAdapter;
}

function assertFunction(value: unknown, name: string): void {
  if (typeof value !== "function") {
    throw new Error(`Committed-F production adapter is missing ${name}.`);
  }
}

function assertMethods(value: object, names: readonly string[], label: string): void {
  for (const name of names) assertFunction(value[name as keyof object], `${label}.${name}`);
}

export function assertBehavioralSession(
  session: CommittedFSession,
  manifest: CommittedFManifest,
): void {
  if (
    session.kind !== "committed-f-user-session"
    || session.clientKind !== "user-session"
    || session.marker !== manifest.marker
    || session.userId !== manifest.auth[session.persona].actualUserId
    || (session.aal === "aal1" && session.origin !== "pre-mfa")
    || (session.aal === "aal2" && session.origin !== "post-mfa")
  ) {
    throw new Error("Committed-F behavioral action lacks a genuine manifest-bound session.");
  }
}

export function assertRequestSession(
  request: CommittedFRequest,
  session: CommittedFSession | null,
  manifest: CommittedFManifest,
): void {
  if (!session) {
    if (request.callerPersona !== null || request.requiredAal !== "none") {
      throw new Error("Committed-F request requires a genuine caller session.");
    }
    return;
  }
  assertBehavioralSession(session, manifest);
  if (
    request.callerPersona !== session.persona
    || request.requiredAal !== session.aal
    || (request.firmRelation === "firm-a" && session.firm !== "firm-a")
    || (request.firmRelation === "cross-tenant" && session.firm !== "firm-b")
  ) {
    throw new Error("Committed-F session persona, AAL, or tenant relation does not match the request.");
  }
}

export function assertR2OnlyProject(projectRef: string, projectUrl: string): void {
  if (projectRef !== COMMITTED_F_PROJECT_REF) {
    throw new Error("Committed-F adapter bundle is not bound to the approved R2 project.");
  }
  let parsed: URL;
  try {
    parsed = new URL(projectUrl);
  } catch {
    throw new Error("Committed-F adapter project URL is malformed.");
  }
  if (
    parsed.protocol !== "https:"
    || parsed.username
    || parsed.password
    || parsed.hostname !== `${COMMITTED_F_PROJECT_REF}.supabase.co`
  ) {
    throw new Error("Committed-F adapter project URL is not the approved R2 identity.");
  }
}

/**
 * Production composition validates the entire narrow adapter surface without
 * constructing a client or making a request. Behavioral methods accept only
 * CommittedFSession, so service-role clients cannot satisfy this boundary.
 */
export function createCommittedFProductionAdapterBundle(
  projectRef: string,
  projectUrl: string,
  bundle: Omit<CommittedFAdapterBundle, "projectRef">,
): CommittedFAdapterBundle {
  assertR2OnlyProject(projectRef, projectUrl);
  assertMethods(bundle.auth, [
    "createSyntheticUser",
    "readSyntheticUserBinding",
    "createAal1Session",
    "upgradeToAal2",
    "deleteOwnedSyntheticUser",
  ], "auth");
  assertMethods(bundle.behavioral, [
    "patchCaseDirectDmlDenied",
    "readCaseProjection",
    "createCase",
    "updateCaseDetails",
    "transitionCaseStatus",
    "setPiClassification",
    "recordReadinessResponse",
    "manageDecisionMaker",
    "createCpiAssessment",
    "linkCpiEvidence",
    "removeCpiEvidenceLink",
  ], "behavioral");
  assertMethods(bundle.evidence, ["snapshotManifestState", "readEventLedger"], "evidence");
  assertMethods(bundle.cleanup, ["cleanupClassA"], "cleanup");
  return Object.freeze({ projectRef: COMMITTED_F_PROJECT_REF, ...bundle });
}

/**
 * No default implementation is exported here. A future live adapter must be
 * injected explicitly after independent review; this module contains no HTTP,
 * database, Auth, or MFA call path.
 */
export function requireExplicitCommittedFAdapterBundle(
  bundle: CommittedFAdapterBundle | undefined,
): CommittedFAdapterBundle {
  if (!bundle) throw new Error("Committed-F live adapter bundle is not registered.");
  if (bundle.projectRef !== COMMITTED_F_PROJECT_REF) {
    throw new Error("Committed-F live adapter bundle has an unapproved project identity.");
  }
  return bundle;
}

export function requestFromScenario(
  request: CommittedFRequest,
  session: CommittedFSession | null,
  manifest: CommittedFManifest,
): {
  readonly endpoint: string;
  readonly method: CommittedFRequest["method"];
  readonly payload: Readonly<Record<string, unknown>>;
  readonly session: CommittedFSession | null;
} {
  assertRequestSession(request, session, manifest);
  return Object.freeze({
    endpoint: request.endpoint,
    method: request.method,
    payload: request.payload,
    session,
  });
}