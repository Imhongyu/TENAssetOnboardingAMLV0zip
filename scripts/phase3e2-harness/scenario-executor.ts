import {
  assertBehavioralSessionContext,
  type EphemeralSession,
} from "./provisioning-design";
import {
  CONCURRENCY_PLAN,
  assertTransactionallyPossibleTimeline,
} from "./concurrency-design";
import type {
  BoundedCommittedConcurrencyPlan,
} from "./stages";
import type { FixtureKey, FixtureManifest, PersonaKey } from "./types";
import { assertManifestIsTestScoped } from "./safety";
import type { LiveScenarioId, ScenarioObservation } from "./live-acceptance";

export type ScenarioExpectedOutcome = "success" | "denial";
export type ScenarioActualOutcome = "success" | "denial" | "error";

export interface UserSessionCapability {
  readonly kind: "user-session-capability";
  readonly capabilityId: string;
  readonly subjectUserId: string;
  readonly assuranceAtAuthentication: "aal1" | "aal2";
  readonly source: "pre-mfa-authentication" | "post-mfa-verification";
}

export interface BehavioralSession extends EphemeralSession {
  readonly sessionId: string;
  readonly origin: "pre-mfa" | "post-mfa";
  readonly capability: UserSessionCapability;
}

export interface ScenarioTarget {
  readonly fixtureKey: FixtureKey;
  readonly fixtureId: string;
  readonly marker: string;
}

export interface ScenarioRequest {
  readonly scenarioId: Exclude<LiveScenarioId, "G2">;
  readonly checkId: string;
  readonly operation: string;
  readonly actor: PersonaKey | "catalog-reader";
  readonly session: BehavioralSession | null;
  readonly target?: ScenarioTarget;
  readonly expected: ScenarioExpectedOutcome;
}

export interface ScenarioResponse {
  readonly outcome: ScenarioActualOutcome;
  readonly errorClass?: string;
}

export interface ScenarioIo {
  execute(request: ScenarioRequest): Promise<ScenarioResponse>;
}

export interface G2Request {
  readonly plan: BoundedCommittedConcurrencyPlan;
  readonly sessionA: BehavioralSession;
  readonly sessionB: BehavioralSession;
  readonly marker: string;
}

export interface G2Io {
  executeG2(request: G2Request): Promise<{ readonly outcome: "success" | "error"; readonly errorClass?: string }>;
}

export interface ScenarioExecutionResult extends ScenarioObservation {
  readonly scenarioId: LiveScenarioId;
  readonly checksRun: number;
  readonly expectedDenials: number;
  readonly failureClass?: string;
}

interface ScenarioCheck {
  readonly checkId: string;
  readonly operation: string;
  readonly actor: PersonaKey | "catalog-reader";
  readonly aal: "aal1" | "aal2" | "catalog";
  readonly fixtureKey?: FixtureKey;
  readonly expected: ScenarioExpectedOutcome;
}

const check = (
  checkId: string,
  operation: string,
  actor: PersonaKey | "catalog-reader",
  expected: ScenarioExpectedOutcome,
  options: Pick<ScenarioCheck, "aal" | "fixtureKey">,
): ScenarioCheck => ({ checkId, operation, actor, expected, ...options });

/**
 * This is the reviewed scenario matrix expressed as explicit actor/session
 * choices. It deliberately has no generic "try as admin" fallback.
 */
const SCENARIO_CHECKS: Readonly<Record<Exclude<LiveScenarioId, "G2">, readonly ScenarioCheck[]>> = {
  E1: [check("E1-policy-privileges", "catalog-policy-privilege-check", "catalog-reader", "success", { aal: "catalog" })],
  E2: [check("E2-aal2-policy", "catalog-aal2-policy-check", "catalog-reader", "success", { aal: "catalog" })],
  E3: [check("E3-case-rpc-signatures", "catalog-case-rpc-signature-check", "catalog-reader", "success", { aal: "catalog" })],
  E4: [check("E4-audit-trigger", "catalog-audit-trigger-check", "catalog-reader", "success", { aal: "catalog" })],
  E5: [check("E5-pi-cpi-rpcs", "catalog-pi-cpi-rpc-check", "catalog-reader", "success", { aal: "catalog" })],
  E6: [check("E6-link-controls", "catalog-link-control-check", "catalog-reader", "success", { aal: "catalog" })],
  F1: [check("F1-direct-dml", "direct-case-dml", "viewer", "denial", { aal: "aal2", fixtureKey: "primaryCase" })],
  F2: [
    check("F2-aal1-read", "case-read", "viewer", "denial", { aal: "aal1", fixtureKey: "primaryCase" }),
    check("F2-aal2-same-firm-read", "case-read", "viewer", "success", { aal: "aal2", fixtureKey: "primaryCase" }),
    check("F2-aal2-cross-firm-read", "case-read", "secondFirm", "denial", { aal: "aal2", fixtureKey: "primaryCase" }),
  ],
  F3: [
    check("F3-authorized-create", "create-case", "admin", "success", { aal: "aal2", fixtureKey: "primaryCase" }),
    check("F3-viewer-create-denial", "create-case", "viewer", "denial", { aal: "aal2", fixtureKey: "primaryCase" }),
    check("F3-cross-firm-create-denial", "create-case", "secondFirm", "denial", { aal: "aal2", fixtureKey: "secondCase" }),
  ],
  F4: [
    check("F4-authorized-update", "update-case-details", "relationshipManager", "success", { aal: "aal2", fixtureKey: "primaryCase" }),
    check("F4-protected-field-denial", "update-protected-case-field", "relationshipManager", "denial", { aal: "aal2", fixtureKey: "primaryCase" }),
    check("F4-cross-firm-update-denial", "update-case-details", "secondFirm", "denial", { aal: "aal2", fixtureKey: "primaryCase" }),
  ],
  F5: [check("F5-audit-attribution", "audit-payload-attribution", "complianceOfficer", "success", { aal: "aal2", fixtureKey: "primaryCase" })],
  F6: [
    check("F6-authorized-transition", "workflow-transition", "complianceOfficer", "success", { aal: "aal2", fixtureKey: "primaryCase" }),
    check("F6-role-denial", "workflow-transition", "viewer", "denial", { aal: "aal2", fixtureKey: "primaryCase" }),
    check("F6-invalid-state-denial", "workflow-transition-invalid-state", "complianceOfficer", "denial", { aal: "aal2", fixtureKey: "primaryCase" }),
  ],
  F7: [
    check("F7-effective-role-authorized", "additional-role-authorization", "effectiveRole", "success", { aal: "aal2", fixtureKey: "effectiveRoleGrant" }),
    check("F7-viewer-role-denial", "additional-role-authorization", "viewer", "denial", { aal: "aal2", fixtureKey: "effectiveRoleGrant" }),
    check("F7-relationship-role-denial", "additional-role-authorization", "relationshipManager", "denial", { aal: "aal2", fixtureKey: "effectiveRoleGrant" }),
    check("F7-second-firm-role-denial", "additional-role-authorization", "secondFirm", "denial", { aal: "aal2", fixtureKey: "effectiveRoleGrant" }),
    check("F7-admin-role-matrix", "additional-role-authorization", "admin", "success", { aal: "aal2", fixtureKey: "effectiveRoleGrant" }),
  ],
  F8: [
    check("F8-active-assessment", "cpi-assessment-active-config", "complianceOfficer", "success", { aal: "aal2", fixtureKey: "activeAssessment" }),
    check("F8-inactive-config-denial", "cpi-assessment-inactive-config", "complianceOfficer", "denial", { aal: "aal2", fixtureKey: "inactiveConfig" }),
    check("F8-cross-firm-config-denial", "cpi-assessment-cross-firm-config", "secondFirm", "denial", { aal: "aal2", fixtureKey: "otherFirmConfig" }),
  ],
  F9: [
    check("F9-same-case-document", "document-same-case", "complianceOfficer", "success", { aal: "aal2", fixtureKey: "documentEligible" }),
    check("F9-rejected-document-denial", "document-rejected-status", "complianceOfficer", "denial", { aal: "aal2", fixtureKey: "documentRejected" }),
    check("F9-other-case-document-denial", "document-other-case", "complianceOfficer", "denial", { aal: "aal2", fixtureKey: "documentOtherCase" }),
  ],
  F10: [
    check("F10-current-kyc-fact", "kyc-fact-current", "complianceOfficer", "success", { aal: "aal2", fixtureKey: "kycCurrent" }),
    check("F10-stale-kyc-fact-denial", "kyc-fact-stale-extraction", "complianceOfficer", "denial", { aal: "aal2", fixtureKey: "kycStale" }),
    check("F10-cross-case-kyc-denial", "kyc-fact-cross-case", "complianceOfficer", "denial", { aal: "aal2", fixtureKey: "kycCurrent" }),
  ],
  F11: [
    check("F11-current-pi-evidence", "pi-evidence-current", "complianceOfficer", "success", { aal: "aal2", fixtureKey: "piCurrent" }),
    check("F11-stale-pi-evidence-denial", "pi-evidence-stale-extraction", "complianceOfficer", "denial", { aal: "aal2", fixtureKey: "piStale" }),
    check("F11-cross-case-pi-denial", "pi-evidence-cross-case", "complianceOfficer", "denial", { aal: "aal2", fixtureKey: "piCurrent" }),
  ],
  F12: [
    check("F12-duplicate-link-denial", "duplicate-evidence-link", "complianceOfficer", "denial", { aal: "aal2", fixtureKey: "activeEvidenceLink" }),
    check("F12-soft-remove", "soft-remove-evidence-link", "complianceOfficer", "success", { aal: "aal2", fixtureKey: "removedEvidenceLink" }),
    check("F12-eligible-relink", "eligible-evidence-relink", "complianceOfficer", "success", { aal: "aal2", fixtureKey: "removedEvidenceLink" }),
  ],
};

function assertSession(
  session: BehavioralSession | undefined,
  manifest: FixtureManifest,
  persona: PersonaKey,
  aal: "aal1" | "aal2",
): BehavioralSession {
  if (
    !session
    || session.persona !== persona
    || session.aal !== aal
    || session.origin !== (aal === "aal1" ? "pre-mfa" : "post-mfa")
    || session.capability.kind !== "user-session-capability"
    || session.capability.subjectUserId !== session.userId
    || session.capability.assuranceAtAuthentication !== aal
    || session.capability.source !== (aal === "aal1" ? "pre-mfa-authentication" : "post-mfa-verification")
    || !session.capability.capabilityId
  ) {
    throw new Error(`Scenario session for ${persona} is not a genuine ${aal.toUpperCase()} state.`);
  }
  assertBehavioralSessionContext(session, manifest);
  return session;
}

function assertTarget(
  manifest: FixtureManifest,
  fixtureKey: FixtureKey | undefined,
): ScenarioTarget | undefined {
  if (!fixtureKey) return undefined;
  const fixtureId = manifest.fixtures[fixtureKey];
  if (!fixtureId) throw new Error("Scenario target is not in the frozen fixture manifest.");
  return Object.freeze({ fixtureKey, fixtureId, marker: manifest.marker });
}

function evaluate(
  request: ScenarioRequest,
  response: ScenarioResponse,
): { readonly passed: boolean; readonly classification: string } {
  if (request.expected === "denial" && response.outcome === "denial") {
    return { passed: true, classification: "EXPECTED_DENIAL" };
  }
  if (request.expected === "denial" && response.outcome === "success") {
    const critical = request.operation === "direct-case-dml"
      ? "CRITICAL_UNEXPECTED_SUCCESS_DIRECT_DML"
      : "UNEXPECTED_SUCCESS";
    return { passed: false, classification: critical };
  }
  if (response.outcome === "error") {
    return { passed: false, classification: "UNEXPECTED_EXECUTION_ERROR" };
  }
  if (request.expected === "success" && response.outcome !== "success") {
    return { passed: false, classification: "UNEXPECTED_DENIAL" };
  }
  return { passed: true, classification: "EXPECTED_SUCCESS" };
}

/**
 * Concrete executor. The IO boundary receives the selected user session, not
 * an admin client, and negative results are evaluated rather than swallowed.
 */
export class Lane2ScenarioExecutor {
  constructor(
    private readonly scenarioIo: ScenarioIo,
    private readonly g2Io: G2Io,
  ) {}

  async run(
    scenarioId: LiveScenarioId,
    manifest: FixtureManifest,
    aal2Sessions: ReadonlyMap<PersonaKey, BehavioralSession>,
    aal1Sessions: ReadonlyMap<PersonaKey, BehavioralSession>,
    lane2Plan: BoundedCommittedConcurrencyPlan,
  ): Promise<ScenarioExecutionResult> {
    assertManifestIsTestScoped(manifest);
    if (scenarioId === "G2") {
      assertTransactionallyPossibleTimeline(CONCURRENCY_PLAN.find((scenario) => scenario.id === "G2")!);
      const sessionA = assertSession(
        aal2Sessions.get("concurrencyA"),
        manifest,
        "concurrencyA",
        "aal2",
      );
      const sessionB = assertSession(
        aal2Sessions.get("concurrencyB"),
        manifest,
        "concurrencyB",
        "aal2",
      );
      const response = await this.g2Io.executeG2({ plan: lane2Plan, sessionA, sessionB, marker: manifest.marker });
      return {
        scenarioId,
        checksRun: 1,
        expectedDenials: 0,
        passed: response.outcome === "success",
        ...(response.outcome === "success" ? {} : { failureClass: response.errorClass ?? "UNEXPECTED_EXECUTION_ERROR" }),
      };
    }

    let checksRun = 0;
    let expectedDenials = 0;
    for (const definition of SCENARIO_CHECKS[scenarioId]) {
      const session = definition.aal === "catalog"
        ? null
        : definition.aal === "aal1"
          ? assertSession(aal1Sessions.get(definition.actor as PersonaKey), manifest, definition.actor as PersonaKey, "aal1")
          : assertSession(
            aal2Sessions.get(definition.actor as PersonaKey),
            manifest,
            definition.actor as PersonaKey,
            "aal2",
          );
      if (definition.expected === "denial") expectedDenials += 1;
      const request: ScenarioRequest = Object.freeze({
        scenarioId,
        checkId: definition.checkId,
        operation: definition.operation,
        actor: definition.actor,
        session,
        target: assertTarget(manifest, definition.fixtureKey),
        expected: definition.expected,
      });
      if (session) assertBehavioralSessionContext(session, manifest);
      const response = await this.scenarioIo.execute(request);
      const evaluation = evaluate(request, response);
      checksRun += 1;
      if (!evaluation.passed) {
        return {
          scenarioId,
          checksRun,
          expectedDenials,
          passed: false,
          failureClass: evaluation.classification,
        };
      }
    }
    return { scenarioId, checksRun, expectedDenials, passed: true };
  }
}

/**
 * Default fake service for local tests. It has no network path; overrides
 * allow failure and unexpected-success tests without bypassing evaluation.
 */
export class InMemoryScenarioIo implements ScenarioIo, G2Io {
  private readonly overrides = new Map<string, ScenarioResponse>();

  setOutcome(checkId: string, response: ScenarioResponse): void {
    this.overrides.set(checkId, Object.freeze(response));
  }

  async execute(request: ScenarioRequest): Promise<ScenarioResponse> {
    return this.overrides.get(request.checkId) ?? {
      outcome: request.expected === "denial" ? "denial" : "success",
    };
  }

  async executeG2(_request: G2Request): Promise<{ readonly outcome: "success" | "error"; readonly errorClass?: string }> {
    return { outcome: "success" };
  }
}