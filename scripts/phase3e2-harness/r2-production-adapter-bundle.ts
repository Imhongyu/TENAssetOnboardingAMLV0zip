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
import type { CommittedFExecutionAdapter } from "./committed-f-executor";
import type {
  AuthClosureReceipt,
  CommittedFManifest,
  CommittedFPersona,
  CommittedFRequest,
  CommittedFScenario,
  ExpectedMutation,
  ObservedAuditEvent,
  RequestReceipt,
} from "./committed-f-contract";
import type { ScenarioStateObservation } from "./committed-f-validator";
import {
  assertBehavioralSession,
  assertR2OnlyProject,
  createCommittedFProductionAdapterBundle,
  requestFromScenario,
} from "./production-adapters";
import { COMMITTED_F_PERSONAS, bindCommittedFAuthUser } from "./committed-f-contract";
import { R2PartialAuthCreationFailure } from "./r2-concrete-production-adapter";

/**
 * Task #92 — narrow, strictly-matched extraction of a partial-creation
 * ownership fact from a `createSyntheticUser` rejection. Returns a UUID
 * ONLY when `error` is exactly an `R2PartialAuthCreationFailure` whose own
 * ownership record matches this persona/binding exactly (persona, email,
 * marker) -- never a broader inference, never a cross-persona match, and
 * never anything derived from a password/token/MFA secret (the error type
 * carries none).
 */
function extractPartialAuthCreationOwnership(
  error: unknown,
  persona: CommittedFPersona,
  binding: { readonly email: string; readonly marker: string },
): { readonly actualUserId: string } | undefined {
  if (!(error instanceof R2PartialAuthCreationFailure)) return undefined;
  const { ownership } = error;
  if (ownership.persona !== persona || ownership.email !== binding.email || ownership.marker !== binding.marker) {
    return undefined;
  }
  return { actualUserId: ownership.actualUserId };
}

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

export interface R2ProductionExecutionSupport {
  bootstrapFixtureGraph(request: {
    readonly manifest: CommittedFManifest;
  }): Promise<{ readonly manifest: CommittedFManifest; readonly fixtureGraphProvisioned: true }>;
  preflightCommittedF(): Promise<{
    readonly projectRef: string;
    readonly projectUrl: string;
    readonly migration023Sha256: string;
    readonly migration024Absent: boolean;
  }>;
  readScenarioObservation(scenario: CommittedFScenario): Promise<ScenarioStateObservation>;
  readF7SubcheckObservation(request: CommittedFRequest, subScenario: CommittedFScenario): Promise<ScenarioStateObservation>;
  isOwnedFixtureCreated(request: {
    readonly instruction: CommittedFScenario["cleanupInstructions"][number];
    readonly manifest: CommittedFManifest;
  }): Promise<boolean>;
  readUnexpectedResidue(request: {
    readonly manifest: CommittedFManifest;
  }): Promise<readonly { readonly table: string; readonly id: string }[]>;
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

function stringField(payload: Readonly<Record<string, unknown>>, key: string): string {
  const value = payload[key];
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`Committed-F typed request is missing ${key}.`);
  }
  return value;
}

function nullableStringField(payload: Readonly<Record<string, unknown>>, key: string): string | null {
  const value = payload[key];
  if (value === null || value === undefined) return null;
  return stringField(payload, key);
}

function recordPayload(payload: Readonly<Record<string, unknown>>, key: string): Readonly<Record<string, unknown>> {
  const value = payload[key];
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`Committed-F typed request is missing object field ${key}.`);
  }
  return value as Readonly<Record<string, unknown>>;
}

function endpointCaseId(endpoint: string): string {
  const caseId = endpoint.match(/id=eq\.([^&]+)/)?.[1];
  if (!caseId) throw new Error("Committed-F REST request has no exact case ID.");
  return caseId;
}

function operationReceipt(result: CommittedFOperationResult): RequestReceipt {
  return result.receipt;
}

/**
 * Task #82 — compensation must work for a persona whose profile was never
 * created (the exact case that orphaned a real Auth user previously): it no
 * longer pre-fetches the full, profile-requiring binding proof before
 * deleting. `auth.deleteOwnedSyntheticUser` already re-verifies live
 * ownership (id/marker/persona/email) via the lightweight, always-available
 * creation record, so this stays fail-closed without depending on a
 * `profiles` row existing.
 */
async function verifyAndDeleteOwnedAuthUser(
  auth: CommittedFAdapterBundle["auth"],
  request: {
    readonly persona: CommittedFPersona;
    readonly actualUserId: string;
    readonly marker: string;
  },
): Promise<void> {
  const deleted = await auth.deleteOwnedSyntheticUser({
    actualUserId: request.actualUserId,
    marker: request.marker,
    persona: request.persona,
  });
  if (deleted.deleted !== true) throw new Error("R2 Auth deletion receipt was not exact.");
}

/**
 * Composes the narrow R2 bundle into the executor contract. All non-bundle
 * capabilities are explicit support ports; nothing is inferred from the
 * environment and no generic request/SQL/RPC escape hatch is exposed.
 */
export function composeR2CommittedFExecutionAdapter(
  bundle: CommittedFAdapterBundle,
  support: R2ProductionExecutionSupport,
): CommittedFExecutionAdapter {
  let manifest: CommittedFManifest | undefined;
  const sessions = new Map<CommittedFPersona, CommittedFSession>();

  const adapter: CommittedFExecutionAdapter = {
    async bootstrapCommittedF(request) {
      let boundManifest = request.manifest;
      const created = new Map<CommittedFPersona, string>();
      try {
        for (const persona of COMMITTED_F_PERSONAS) {
          const binding = request.manifest.auth[persona];
          let result: { readonly actualUserId: string };
          try {
            result = await bundle.auth.createSyntheticUser({
              persona,
              email: binding.email,
              marker: binding.marker,
            });
          } catch (error) {
            // Task #92 — if the raw Auth user genuinely exists (creation
            // succeeded) but its own lightweight verification failed, the
            // error carries that exact, already-known ownership. Register
            // it in `created` -- matched strictly against this persona's own
            // binding, never inferred -- so the catch block below still
            // finds and compensates this real resource, before rethrowing
            // the original failure unchanged.
            const ownership = extractPartialAuthCreationOwnership(error, persona, binding);
            if (ownership) created.set(persona, ownership.actualUserId);
            throw error;
          }
          created.set(persona, result.actualUserId);
          boundManifest = bindCommittedFAuthUser(boundManifest, persona, result.actualUserId);
        }
        const bootstrapped = await support.bootstrapFixtureGraph({ manifest: boundManifest });
        for (const persona of COMMITTED_F_PERSONAS) {
          const original = request.manifest.auth[persona];
          const actualUserId = created.get(persona);
          const returned = bootstrapped.manifest.auth[persona];
          if (
            !actualUserId
            || returned.actualUserId !== actualUserId
            || returned.marker !== original.marker
            || returned.email !== original.email
          ) {
            throw new Error("R2 fixture bootstrap altered an exact synthetic Auth binding.");
          }
        }
        // Task #82 — the dedicated "confirm full binding ready" step, run
        // once per persona only after `bootstrapFixtureGraph` (profile
        // creation) has succeeded for all of them. A failure here still has
        // every persona's ownership already captured in `created`, so the
        // catch block below compensates exactly as it would for any other
        // bootstrap failure.
        for (const persona of COMMITTED_F_PERSONAS) {
          const original = request.manifest.auth[persona];
          const actualUserId = created.get(persona) as string;
          const proof = await bundle.auth.readSyntheticUserBinding({
            actualUserId,
            marker: original.marker,
            persona,
          });
          if (
            proof.actualUserId !== actualUserId
            || proof.persona !== persona
            || proof.marker !== original.marker
            || proof.email !== original.email
            || !proof.profileId
          ) {
            throw new Error("R2 fixture bootstrap did not produce a genuine full Auth+profile binding.");
          }
        }
        manifest = bootstrapped.manifest;
        return {
          ...bootstrapped,
          createdAuthUsers: COMMITTED_F_PERSONAS.map((persona) => ({
            persona,
            actualUserId: created.get(persona) as string,
            marker: request.manifest.auth[persona].marker,
            email: request.manifest.auth[persona].email,
          })),
        };
      } catch (error) {
        const cleanupFailures: unknown[] = [];
        for (const persona of [...COMMITTED_F_PERSONAS].reverse()) {
          const actualUserId = created.get(persona);
          if (!actualUserId) continue;
          try {
            const binding = request.manifest.auth[persona];
            await verifyAndDeleteOwnedAuthUser(bundle.auth, {
              persona,
              actualUserId,
              marker: binding.marker,
            });
          } catch (cleanupError) {
            cleanupFailures.push(cleanupError);
          }
        }
        if (cleanupFailures.length > 0) {
          throw new Error("R2 bootstrap failed and synthetic Auth compensation was incomplete.");
        }
        throw error;
      }
    },
    preflightCommittedF: () => support.preflightCommittedF(),
    async createUserSession(request) {
      if (!manifest) throw new Error("Committed-F session requested before bootstrap.");
      const existing = sessions.get(request.persona);
      if (request.aal === "aal1") {
        const aal1 = await bundle.auth.createAal1Session({ persona: request.persona });
        assertBehavioralSession(aal1, manifest);
        sessions.set(request.persona, aal1);
        return aal1;
      }
      const aal1 = existing ?? await bundle.auth.createAal1Session({ persona: request.persona });
      assertBehavioralSession(aal1, manifest);
      const aal2 = await bundle.auth.upgradeToAal2({ persona: request.persona, session: aal1 });
      assertBehavioralSession(aal2, manifest);
      if (aal2.aal !== "aal2" || aal2.origin !== "post-mfa") {
        throw new Error("Committed-F AAL2 proof is not post-MFA.");
      }
      sessions.set(request.persona, aal2);
      return aal2;
    },
    async executeRequest(request) {
      if (!manifest) throw new Error("Committed-F request received before bootstrap.");
      assertR2MutationAttempt(request.request);
      const isUnauthenticatedRead = request.request.requestId === "F2-unauthenticated-read";
      const typed = isUnauthenticatedRead
        ? request.request
        : requestFromScenario(request.request, request.session, manifest);
      const payload = typed.payload;
      let result: CommittedFOperationResult;
      switch (request.request.requestId) {
        case "F1-direct-case-update":
          if (!request.session) throw new Error("F1 requires a genuine user session.");
          result = await bundle.behavioral.patchCaseDirectDmlDenied({
            session: request.session,
            caseId: endpointCaseId(request.request.endpoint),
            attemptedClientName: stringField(payload, "client_name"),
          });
          break;
        case "F2-unauthenticated-read":
        case "F2-viewer-aal1-read":
        case "F2-viewer-aal2-read":
        case "F2-second-firm-aal2-read":
          result = await bundle.behavioral.readCaseProjection({
            session: request.session,
            caseId: endpointCaseId(request.request.endpoint),
          });
          break;
        case "F3-admin-create":
        case "F3-viewer-create-denial":
        case "F3-second-firm-create-denial":
          if (!request.session) throw new Error("F3 requires a genuine user session.");
          result = await bundle.behavioral.createCase({ session: request.session, payload });
          break;
        case "F4-rm-update":
        case "F4-protected-status-denial":
        case "F4-cross-firm-denial":
        case "F5-case-note-update": {
          if (!request.session) throw new Error("Case update requires a genuine user session.");
          result = await bundle.behavioral.updateCaseDetails({
            session: request.session,
            caseId: stringField(payload, "p_case_id"),
            patch: recordPayload(payload, "p_patch"),
          });
          break;
        }
        case "F5-link-note-create":
        case "F7-effective-role-success":
        case "F7-second-firm-denial":
        case "F9-current-success":
        case "F9-stale-denial":
        case "F9-other-case-denial":
        case "F10-current-success":
        case "F10-stale-denial":
        case "F10-other-case-denial":
        case "F11-current-success":
        case "F11-stale-denial":
        case "F11-other-case-denial":
        case "F12-duplicate-denial":
        case "F12-relink":
          if (!request.session) throw new Error("Evidence linking requires a genuine user session.");
          result = await bundle.behavioral.linkCpiEvidence({
            session: request.session,
            assessmentId: stringField(payload, "p_cpi_assessment_id"),
            configItemId: stringField(payload, "p_config_item_id"),
            sourceType: stringField(payload, "p_source_type") as "DOCUMENT" | "KYC_FACT" | "PI_EVIDENCE",
            sourceId: stringField(payload, "p_source_id"),
            linkNote: nullableStringField(payload, "p_link_note"),
          });
          break;
        case "F6-co-transition":
        case "F6-viewer-denial":
        case "F6-noop-denial":
          if (!request.session) throw new Error("Status transition requires a genuine user session.");
          result = await bundle.behavioral.transitionCaseStatus({
            session: request.session,
            caseId: stringField(payload, "p_case_id"),
            newStatus: stringField(payload, "p_new_status"),
          });
          break;
        case "F7-viewer-denial":
          if (!request.session) throw new Error("Readiness response requires a genuine user session.");
          result = await bundle.behavioral.recordReadinessResponse({
            session: request.session,
            assessmentId: stringField(payload, "p_cpi_assessment_id"),
            itemId: stringField(payload, "p_config_item_id"),
            responseStatus: stringField(payload, "p_response_status"),
            responseValue: nullableStringField(payload, "p_response_value"),
          });
          break;
        case "F7-rm-denial":
          if (!request.session) throw new Error("Decision-maker operation requires a genuine user session.");
          result = await bundle.behavioral.manageDecisionMaker({
            session: request.session,
            operation: stringField(payload, "p_operation"),
            assessmentId: stringField(payload, "p_cpi_assessment_id"),
            payload,
          });
          break;
        case "F7-admin-remove-success":
        case "F12-remove":
          if (!request.session) throw new Error("Evidence removal requires a genuine user session.");
          result = await bundle.behavioral.removeCpiEvidenceLink({
            session: request.session,
            linkId: stringField(payload, "p_cpi_evidence_link_id"),
          });
          break;
        case "F8-active-create":
        case "F8-inactive-config-denial":
        case "F8-cross-firm-config-denial":
          if (!request.session) throw new Error("Assessment creation requires a genuine user session.");
          result = await bundle.behavioral.createCpiAssessment({
            session: request.session,
            caseId: stringField(payload, "p_case_id"),
            classificationId: stringField(payload, "p_pi_case_classification_id"),
            scopeConfigId: stringField(payload, "p_cpi_scope_config_id"),
            effectiveDate: stringField(payload, "p_effective_date"),
            reviewDate: nullableStringField(payload, "p_review_date"),
          });
          break;
        default:
          throw new Error(`Unknown committed-F request ID: ${request.request.requestId}`);
      }
      return operationReceipt(result);
    },
    readScenarioObservation: (scenario) => support.readScenarioObservation(scenario),
    readF7SubcheckObservation: (request, subScenario) => support.readF7SubcheckObservation(request, subScenario),
    isOwnedFixtureCreated: (request) => support.isOwnedFixtureCreated(request),
    async cleanupInstruction(request) {
      if (request.instruction.class === "A") {
        const result = await bundle.cleanup.cleanupClassA({
          manifest: request.manifest,
          targets: [request.instruction],
        });
        const receipt = result.receipts[0];
        if (!receipt || !receipt.postconditionSatisfied) {
          throw new Error("R2 Class A cleanup did not prove its postcondition.");
        }
        return {
          class: request.instruction.class,
          table: request.instruction.table,
          id: request.instruction.id,
          ownershipVerified: true,
          action: "deleted-exact",
          postconditionSatisfied: true,
        };
      }
      return {
        class: request.instruction.class,
        table: request.instruction.table,
        id: request.instruction.id,
        ownershipVerified: true,
        action: request.instruction.allowedOperation === "never-mutate"
          ? "not-mutate" : "retained-for-disposal",
        postconditionSatisfied: true,
      };
    },
    async closeAuthUser(request): Promise<AuthClosureReceipt> {
      if (!manifest) throw new Error("Auth closure requested before bootstrap.");
      const expected = manifest.auth[request.persona];
      if (request.marker !== expected.marker) {
        throw new Error("Auth closure marker does not match the bootstrapped manifest.");
      }
      await verifyAndDeleteOwnedAuthUser(bundle.auth, {
        persona: request.persona,
        actualUserId: request.actualUserId,
        marker: request.marker,
      });
      return {
        persona: request.persona,
        actualUserId: request.actualUserId,
        ownershipVerified: true,
        deleted: true,
      };
    },
    readUnexpectedResidue: (request) => support.readUnexpectedResidue(request),
  };
  return Object.freeze(adapter);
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
    || !proof.proof.profileId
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
