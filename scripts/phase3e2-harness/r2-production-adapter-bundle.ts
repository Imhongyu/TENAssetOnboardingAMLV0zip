import type {
  AuthUserCreation,
  BindingProof,
  CleanupReceipt,
  CommittedFAdapterBundle,
  CommittedFAuthAdapter,
  CommittedFBehavioralAdapter,
  CommittedFCleanupAdapter,
  CommittedFEvidenceAdapter,
  CommittedFOperationResult,
  CommittedFSession,
  StateSnapshot,
  EventLedger,
} from "./production-adapters";
import type {
  CommittedFManifest,
  CommittedFPersona,
  CommittedFRequest,
  ExpectedMutation,
  ObservedAuditEvent,
} from "./committed-f-contract";
import { assertR2OnlyProject, createCommittedFProductionAdapterBundle } from "./production-adapters";

export interface R2CredentialPresence {
  readonly adminKeyPresent: boolean;
  readonly databaseUrlPresent: boolean;
  readonly acceptancePasswordPresent: boolean;
}

export interface R2AuthPorts extends CommittedFAuthAdapter {}
export interface R2BehavioralPorts extends CommittedFBehavioralAdapter {}
export interface R2EvidencePorts extends CommittedFEvidenceAdapter {}
export interface R2CleanupPorts extends CommittedFCleanupAdapter {}

export interface R2ProductionAdapterConfiguration {
  readonly projectRef: string;
  readonly projectUrl: string;
  readonly credentials: R2CredentialPresence;
  readonly auth: R2AuthPorts;
  readonly behavioral: R2BehavioralPorts;
  readonly evidence: R2EvidencePorts;
  readonly cleanup: R2CleanupPorts;
}

function assertCredentialPresence(credentials: R2CredentialPresence): void {
  if (
    credentials.adminKeyPresent !== true
    || credentials.databaseUrlPresent !== true
    || credentials.acceptancePasswordPresent !== true
  ) {
    throw new Error("R2 production adapter credentials are incomplete.");
  }
}

function assertPortObject(value: object, label: string): void {
  if (!value || Object.keys(value).length === 0) {
    throw new Error(`R2 production adapter ${label} is not registered.`);
  }
}

/**
 * Constructs the dormant, typed R2 production bundle. Ports are injected by a
 * separately reviewed binding; this function only validates configuration and
 * creates immutable delegates. It never reads process.env or performs I/O.
 */
export function createDormantR2ProductionAdapterBundle(
  configuration: R2ProductionAdapterConfiguration,
): CommittedFAdapterBundle {
  assertR2OnlyProject(configuration.projectRef, configuration.projectUrl);
  assertCredentialPresence(configuration.credentials);
  assertPortObject(configuration.auth, "auth");
  assertPortObject(configuration.behavioral, "behavioral");
  assertPortObject(configuration.evidence, "evidence");
  assertPortObject(configuration.cleanup, "cleanup");
  return createCommittedFProductionAdapterBundle(
    configuration.projectRef,
    configuration.projectUrl,
    {
      auth: configuration.auth,
      behavioral: configuration.behavioral,
      evidence: configuration.evidence,
      cleanup: configuration.cleanup,
    },
  );
}

export interface R2ProductionBundleRegistration {
  readonly registered: false;
  readonly reason: "DORMANT_UNTIL_EXPLICIT_REVIEWED_ACTIVATION";
  readonly bundle: CommittedFAdapterBundle;
}

/**
 * Explicitly keeps construction separate from live registration. A caller
 * must perform a separate reviewed activation step; there is no auto-register
 * or environment-variable fallback.
 */
export function constructDormantR2ProductionBundle(
  configuration: R2ProductionAdapterConfiguration,
): R2ProductionBundleRegistration {
  return Object.freeze({
    registered: false,
    reason: "DORMANT_UNTIL_EXPLICIT_REVIEWED_ACTIVATION",
    bundle: createDormantR2ProductionAdapterBundle(configuration),
  });
}

export interface R2SessionProof {
  readonly session: CommittedFSession;
  readonly manifest: CommittedFManifest;
  readonly proof: BindingProof;
}

export function assertR2SessionProof(proof: R2SessionProof): void {
  if (
    proof.proof.actualUserId !== proof.session.userId
    || proof.proof.persona !== proof.session.persona
    || proof.proof.marker !== proof.manifest.marker
    || proof.proof.firm !== proof.session.firm
  ) {
    throw new Error("R2 production session proof is not bound to the acceptance manifest.");
  }
}

export function assertR2MutationAttempt(request: CommittedFRequest): void {
  if (request.maxAttempts !== 1) {
    throw new Error(`R2 mutation ${request.requestId} violates the one-attempt rule.`);
  }
}

export function assertR2CleanupReceipt(receipt: CleanupReceipt): void {
  if (receipt.ownershipVerified !== true || receipt.postconditionSatisfied !== true) {
    throw new Error("R2 cleanup receipt did not prove exact ownership and postcondition.");
  }
}

export type R2EvidenceReader = (
  manifest: CommittedFManifest,
  scenarioId: string,
  phase: "pre-state" | "post-state",
) => Promise<StateSnapshot | EventLedger>;

export type R2ObservedEvidence = {
  readonly mutations: readonly ExpectedMutation[];
  readonly auditEvents: readonly ObservedAuditEvent[];
  readonly securityEventCount: number;
};

export type R2Operation = (
  session: CommittedFSession | null,
) => Promise<CommittedFOperationResult>;
