import { redact } from "./safety";
import type { PersonaKey } from "./types";
import {
  COMMITTED_F_FIXTURE_KEYS,
  COMMITTED_F_BOOTSTRAP_FIRM_ID,
  COMMITTED_F_GENERATED_BINDINGS,
  COMMITTED_F_PERSONAS,
  COMMITTED_F_PROJECT_REF,
  COMMITTED_F_SCENARIO_IDS,
  FORBIDDEN_PROJECT_REFS,
  type CallerAalProof,
  type CleanupInstruction,
  type CommittedFManifest,
  type CommittedFPlan,
  type CommittedFRequest,
  type CommittedFResult,
  type CommittedFScenario,
  type ExpectedAuditEvent,
  type ExpectedMutation,
  type ObservedAuditEvent,
  type RequestReceipt,
  type ScenarioReconciliation,
  createCommittedFPlanFromManifest,
} from "./committed-f-contract";
import { MIGRATION_023_SHA256 } from "./types";

const AUTHORIZATION_ERROR = "AUTHORIZATION_OR_VALIDATION";

function fail(message: string): never {
  throw new Error(`Committed-F validation failed: ${message}`);
}

function assertUnique(values: readonly string[], label: string): void {
  if (new Set(values).size !== values.length) fail(`${label} contains duplicate values.`);
}

export function assertCommittedFEnvironment(projectRef: string, url: string): void {
  if (!projectRef || FORBIDDEN_PROJECT_REFS.includes(projectRef as typeof FORBIDDEN_PROJECT_REFS[number])) {
    fail("project identity is forbidden or missing.");
  }
  if (projectRef !== COMMITTED_F_PROJECT_REF) fail("only the approved disposable R2 project is allowed.");
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    fail("project URL is malformed.");
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    fail("project URL must be an HTTPS URL without credentials.");
  }
  if (parsed.hostname !== `${projectRef}.supabase.co`) {
    fail("project URL does not positively identify the approved R2 project.");
  }
  if (parsed.hostname.includes("localhost") || parsed.hostname.includes("127.0.0.1")) {
    fail("generic local fallback URL is not an accepted project identity.");
  }
}

function assertManifest(manifest: CommittedFManifest, requireBoundAuth: boolean): void {
  if (
    manifest.projectRef !== COMMITTED_F_PROJECT_REF
    || manifest.migration024Absent !== true
    || manifest.marker !== `PHASE3E2_TEST_${manifest.runId}`
  ) {
    fail("manifest identity or migration gate is not frozen.");
  }
  assertUnique(Object.values(manifest.fixtureIds), "fixture IDs");
  if (Object.values(manifest.fixtureIds).includes(COMMITTED_F_BOOTSTRAP_FIRM_ID)) {
    fail("bootstrap firm is protected and cannot be a current-run fixture.");
  }
  for (const key of COMMITTED_F_FIXTURE_KEYS) {
    if (!manifest.fixtureIds[key]) fail(`fixture ${key} is unresolved.`);
  }
  for (const persona of COMMITTED_F_PERSONAS) {
    const binding = manifest.auth[persona];
    if (!binding || binding.persona !== persona || binding.marker !== manifest.marker) {
      fail(`Auth binding for ${persona} is malformed.`);
    }
    if (!binding.actualUserId && requireBoundAuth) fail(`runtime Auth ID for ${persona} is unresolved.`);
    if (!binding.actualUserId) continue;
    if (Object.values(manifest.fixtureIds).includes(binding.actualUserId)) {
      fail(`Auth ID for ${persona} collides with a fixture.`);
    }
  }
  if (requireBoundAuth) {
    assertUnique(
      COMMITTED_F_PERSONAS.map((persona) => manifest.auth[persona].actualUserId as string),
      "runtime Auth IDs",
    );
  }
}

function assertRequest(request: CommittedFRequest): void {
  if (
    !request.requestId
    || !request.endpoint.startsWith("/rest/v1/")
    || !["GET", "PATCH", "POST"].includes(request.method)
    || request.maxAttempts !== 1
    || !request.expectedStatus
    || (request.expectedOutcome === "denial" && request.expectedStatus !== "4xx")
    || (request.expectedOutcome !== "denial" && request.expectedStatus !== "2xx")
  ) {
    fail(`request ${request.requestId || "<missing>"} is not a bounded normative request.`);
  }
  if (request.requiredAal !== "none" && !request.callerPersona) {
    fail(`request ${request.requestId} requires a caller for ${request.requiredAal}.`);
  }
  if (request.callerPersona === "secondFirm" && request.firmRelation !== "cross-tenant") {
    fail(`request ${request.requestId} has an invalid second-firm relation.`);
  }
}

function assertMutation(mutation: ExpectedMutation): void {
  if (!mutation.table || !mutation.rowId || !mutation.column || mutation.onDenial !== "empty") {
    fail("expected mutation is incomplete or permits a denial delta.");
  }
}

function assertAudit(event: ExpectedAuditEvent, requireBoundAuth: boolean): void {
  if (
    !event.eventType
    || event.count !== 1
    || (requireBoundAuth && !event.actorUserId)
    || !event.firmId
    || !event.entityType
    || !event.entityId
    || event.requiredPayloadPaths.length === 0
    || event.forbiddenValueTokens.length === 0
  ) {
    fail("expected audit event is incomplete.");
  }
}

function assertCleanup(instruction: CleanupInstruction): void {
  if (
    !["A", "B", "C", "D"].includes(instruction.class)
    || !instruction.table
    || !instruction.id
    || !instruction.ownerProof.includes("exact")
    || (instruction.class === "D" && instruction.allowedOperation !== "never-mutate")
    || (instruction.class !== "D" && instruction.allowedOperation === "never-mutate")
  ) {
    fail("cleanup instruction is unknown, unowned, or unsafe.");
  }
}

export function assertCommittedFPlan(
  plan: CommittedFPlan,
  options: { readonly requireBoundAuth?: boolean } = {},
): void {
  assertManifest(plan.manifest, options.requireBoundAuth ?? true);
  if (
    plan.lane !== "committed-f"
    || plan.projectRef !== COMMITTED_F_PROJECT_REF
    || plan.runId !== plan.manifest.runId
    || plan.marker !== plan.manifest.marker
    || plan.migration023Sha256 !== MIGRATION_023_SHA256
    || plan.manifest.migration023Sha256 !== MIGRATION_023_SHA256
    || plan.migration024Absent !== true
  ) {
    fail("plan identity is not bound to the frozen manifest.");
  }
  if (plan.scenarios.length !== COMMITTED_F_SCENARIO_IDS.length) {
    fail("all twelve normative scenarios are required.");
  }
  assertUnique(plan.scenarios.map((scenario) => scenario.id), "scenario IDs");
  for (const scenarioId of COMMITTED_F_SCENARIO_IDS) {
    const scenario = plan.scenarios.find((item) => item.id === scenarioId);
    if (!scenario) fail(`scenario ${scenarioId} is missing.`);
    assertScenario(plan.manifest, scenario, options.requireBoundAuth ?? true);
  }
  if (plan.finalAssertions.length === 0) fail("plan has no final-state assertions.");
}

function assertScenario(
  manifest: CommittedFManifest,
  scenario: CommittedFScenario,
  requireBoundAuth: boolean,
): void {
  if (
    scenario.contractSource !== "TASK43"
    || !scenario.purpose
    || scenario.requests.length === 0
    || scenario.fixtureIds.length === 0
    || scenario.preconditions.length === 0
    || scenario.finalAssertions.length === 0
    || scenario.expectedSecurityEvents.some((event) => event.count !== 0)
  ) {
    fail(`${scenario.id} is incomplete or expects an F-action security event.`);
  }
  assertUnique(scenario.requests.map((request) => request.requestId), `${scenario.id} request IDs`);
  for (const request of scenario.requests) assertRequest(request);
  for (const fixtureId of scenario.fixtureIds) {
    if (!Object.values(manifest.fixtureIds).includes(fixtureId)) fail(`${scenario.id} references an unknown fixture.`);
  }
  for (const mutation of scenario.expectedMutations) assertMutation(mutation);
  for (const event of scenario.expectedAuditEvents) assertAudit(event, requireBoundAuth);
  for (const instruction of scenario.cleanupInstructions) assertCleanup(instruction);
  for (const referent of scenario.retainedReferents) {
    if (
      !referent.table
      || !referent.id
      || referent.marker !== manifest.marker
      || referent.eventIds.length === 0
      || referent.sourceScenario !== scenario.id
      || referent.projectDisposalBoundary !== true
    ) {
      fail(`${scenario.id} contains an unapproved retained referent.`);
    }
  }
  if (scenario.id === "F7" && scenario.requests.length !== 5) {
    fail("F7 must retain five independently identified subchecks.");
  }
  if (scenario.id === "F5" && scenario.requests.length !== 2) {
    fail("F5 must retain both privacy actions.");
  }
}

export function assertCallerAalProof(
  proof: CallerAalProof,
  manifest: CommittedFManifest,
): void {
  if (!proof.genuineUserSession || proof.aal === "none" || proof.sessionOrigin === "none") {
    fail(`request ${proof.requestId} lacks genuine caller/AAL proof.`);
  }
  if (!proof.persona || !COMMITTED_F_PERSONAS.includes(proof.persona)) {
    fail(`request ${proof.requestId} has an unknown persona.`);
  }
  if (proof.userId !== manifest.auth[proof.persona].actualUserId) {
    fail(`request ${proof.requestId} user identity does not match captured Auth ID.`);
  }
  if (
    (proof.aal === "aal1" && proof.sessionOrigin !== "pre-mfa")
    || (proof.aal === "aal2" && proof.sessionOrigin !== "post-mfa")
  ) {
    fail(`request ${proof.requestId} has an invalid AAL/session origin.`);
  }
}

export function assertRequestReceipt(
  request: CommittedFRequest,
  receipt: RequestReceipt,
): void {
  if (receipt.requestId !== request.requestId || receipt.attempts !== 1) {
    fail(`request ${request.requestId} was retried or mismatched.`);
  }
  if (request.expectedOutcome === "success") {
    if (receipt.statusClass !== "2xx" || !receipt.returnedObject || !receipt.returnedId) {
      fail(`request ${request.requestId} did not return the exact successful result.`);
    }
    return;
  }
  if (request.expectedOutcome === "empty-result") {
    if (receipt.statusClass !== "2xx" || receipt.returnedObject || receipt.returnedId) {
      fail(`request ${request.requestId} did not return the required empty successful result.`);
    }
    return;
  }
  if (
    receipt.statusClass !== "4xx"
    || receipt.normalizedClass !== AUTHORIZATION_ERROR
    || receipt.returnedObject
    || receipt.returnedId
  ) {
    fail(`request ${request.requestId} denial was not a normalized empty 4xx.`);
  }
}

export interface ScenarioStateObservation {
  readonly actualMutations: readonly ExpectedMutation[];
  readonly actualAuditEvents: readonly ObservedAuditEvent[];
  readonly actualSecurityEventCount: number;
}

function sameMutation(left: ExpectedMutation, right: ExpectedMutation): boolean {
  return left.table === right.table
    && left.rowId === right.rowId
    && left.column === right.column
    && left.pre === right.pre
    && left.post === right.post;
}

function sameAudit(left: ExpectedAuditEvent, right: ObservedAuditEvent): boolean {
  return left.eventType === right.eventType
    && left.actorUserId === right.actorUserId
    && left.firmId === right.firmId
    && left.entityType === right.entityType
    && left.entityId === right.entityId
    && left.caseId === right.caseId;
}

function countUnmatched<T>(
  expected: readonly T[],
  actual: readonly T[],
  matches: (left: T, right: T) => boolean,
): { readonly unexpected: number; readonly missing: number } {
  const matchedActual = new Set<number>();
  let missing = 0;
  for (const expectedItem of expected) {
    const actualIndex = actual.findIndex(
      (actualItem, index) => !matchedActual.has(index) && matches(expectedItem, actualItem),
    );
    if (actualIndex < 0) {
      missing += 1;
    } else {
      matchedActual.add(actualIndex);
    }
  }
  return { unexpected: actual.length - matchedActual.size, missing };
}

function containsForbiddenValue(value: unknown, tokens: readonly string[]): boolean {
  if (typeof value === "string") return tokens.some((token) => value.includes(token));
  if (value === null || typeof value !== "object") return false;
  if (Array.isArray(value)) return value.some((entry) => containsForbiddenValue(entry, tokens));
  return Object.entries(value).some(
    ([key, entry]) => tokens.some((token) => key.includes(token)) || containsForbiddenValue(entry, tokens),
  );
}

function payloadValueAtPath(value: unknown, path: string): unknown {
  const parts = path.split(".").filter(Boolean);
  let current: unknown = value;
  for (const part of parts) {
    if (!current || typeof current !== "object" || Array.isArray(current) || !(part in current)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

export function reconcileCommittedFScenario(
  scenario: CommittedFScenario,
  receipts: readonly RequestReceipt[],
  observation: ScenarioStateObservation,
): ScenarioReconciliation {
  for (const request of scenario.requests) {
    const receipt = receipts.find((item) => item.requestId === request.requestId);
    if (!receipt) fail(`${scenario.id} is missing a request receipt.`);
    assertRequestReceipt(request, receipt);
  }
  const mutationCounts = countUnmatched(
    scenario.expectedMutations,
    observation.actualMutations,
    sameMutation,
  );
  const auditCounts = countUnmatched<ExpectedAuditEvent | ObservedAuditEvent>(
    scenario.expectedAuditEvents,
    observation.actualAuditEvents,
    (expected, actual) => sameAudit(expected as ExpectedAuditEvent, actual as ObservedAuditEvent),
  );
  let missingAuditPayloadPathCount = 0;
  let privacyLeakCount = 0;
  for (const expectedEvent of scenario.expectedAuditEvents) {
    const recordsForEvent = observation.actualAuditEvents.filter(
      (event) => sameAudit(expectedEvent, event),
    );
    if (recordsForEvent.length !== 1) {
      missingAuditPayloadPathCount += expectedEvent.requiredPayloadPaths.length;
      continue;
    }
    const record = recordsForEvent[0];
    for (const path of expectedEvent.requiredPayloadPaths) {
      const expectedValue = path === "actor_user_id"
        ? expectedEvent.actorUserId
        : path === "firm_id"
          ? expectedEvent.firmId
          : path === "entity_id"
            ? expectedEvent.entityId
            : undefined;
      if (payloadValueAtPath(record.payload, path) !== expectedValue) {
        missingAuditPayloadPathCount += 1;
      }
    }
    if (
      scenario.id === "F5"
      && containsForbiddenValue(record.payload, expectedEvent.forbiddenValueTokens)
    ) {
      privacyLeakCount += 1;
    }
  }
  const unexpectedBusinessDeltaCount = mutationCounts.unexpected;
  const missingMutationCount = mutationCounts.missing;
  const unexpectedAuditEventCount = auditCounts.unexpected;
  const missingAuditEventCount = auditCounts.missing;
  const unexpectedSecurityEventCount = observation.actualSecurityEventCount
    - scenario.expectedSecurityEvents.reduce((sum, event) => sum + event.count, 0);
  const passed = unexpectedBusinessDeltaCount === 0
    && missingMutationCount === 0
    && unexpectedAuditEventCount === 0
    && missingAuditEventCount === 0
    && unexpectedSecurityEventCount === 0
    && privacyLeakCount === 0
    && missingAuditPayloadPathCount === 0;
  return Object.freeze({
    scenarioId: scenario.id,
    passed,
    unexpectedBusinessDeltaCount,
    missingMutationCount,
    unexpectedAuditEventCount,
    missingAuditEventCount,
    unexpectedSecurityEventCount,
    privacyLeakCount,
    missingAuditPayloadPathCount,
    diagnostic: passed ? "exact reconciliation passed" : "exact reconciliation failed",
  });
}

export function assertCommittedFResult(
  plan: CommittedFPlan,
  result: CommittedFResult,
): void {
  assertCommittedFPlan(plan);
  const resolvedPlan = createCommittedFPlanFromManifest(result.resolvedManifest);
  assertCommittedFPlan(resolvedPlan);
  if (
    result.lane !== "committed-f"
    || result.projectRef !== plan.projectRef
    || result.runId !== plan.runId
    || result.unexpectedResidueCount !== 0
    || result.scenarioReconciliations.length !== resolvedPlan.scenarios.length
    || result.sanitizedDiagnostic.includes(plan.manifest.marker)
  ) {
    fail("result is not an exact zero-residue committed-F result.");
  }
  for (const [requestId, fixtureKey] of Object.entries(COMMITTED_F_GENERATED_BINDINGS)) {
    const receipt = result.requestReceipts.find((item) => item.requestId === requestId);
    if (
      !receipt
      || !receipt.returnedId
      || result.resolvedManifest.fixtureIds[fixtureKey] !== receipt.returnedId
    ) {
      fail(`generated identity for ${requestId} was not captured from its canonical receipt.`);
    }
  }
  const callerRequests = resolvedPlan.scenarios.flatMap((scenario) =>
    scenario.requests.filter((request) => request.callerPersona !== null),
  );
  assertUnique(result.callerAalProof.map((proof) => proof.requestId), "caller/AAL proof request IDs");
  if (result.callerAalProof.length !== callerRequests.length) {
    fail("result does not include one caller/AAL proof per authenticated request.");
  }
  for (const request of callerRequests) {
    const proof = result.callerAalProof.find((item) => item.requestId === request.requestId);
    if (!proof || proof.persona !== request.callerPersona || proof.aal !== request.requiredAal) {
      fail(`result lacks the exact caller/AAL proof for ${request.requestId}.`);
    }
    assertCallerAalProof(proof, resolvedPlan.manifest);
  }
  const requests = resolvedPlan.scenarios.flatMap((scenario) => scenario.requests);
  assertUnique(result.requestReceipts.map((receipt) => receipt.requestId), "request receipt IDs");
  if (result.requestReceipts.length !== requests.length) fail("result does not include one receipt per request.");
  for (const request of requests) {
    const receipt = result.requestReceipts.find((item) => item.requestId === request.requestId);
    if (!receipt) fail(`result lacks receipt ${request.requestId}.`);
    assertRequestReceipt(request, receipt);
  }
  assertUnique(result.scenarioReconciliations.map((item) => item.scenarioId), "reconciliation scenario IDs");
  for (const reconciliation of result.scenarioReconciliations) {
    if (!reconciliation.passed) fail(`${reconciliation.scenarioId} did not reconcile.`);
  }
  const f7 = resolvedPlan.scenarios.find((scenario) => scenario.id === "F7");
  if (!f7 || result.f7Subchecks.length !== 5) {
    fail("result does not expose all five independent F7 subchecks.");
  }
  assertUnique(result.f7Subchecks.map((item) => item.requestId), "F7 subcheck request IDs");
  for (const request of f7.requests) {
    const subcheck = result.f7Subchecks.find((item) => item.requestId === request.requestId);
    if (!subcheck || !subcheck.passed) fail(`F7 subcheck ${request.requestId} did not pass.`);
    assertRequestReceipt(request, subcheck.receipt);
  }
  const expectedCleanup = resolvedPlan.scenarios.flatMap((scenario) => scenario.cleanupInstructions);
  assertUnique(
    result.cleanupReceipts.map((receipt) => `${receipt.class}:${receipt.table}:${receipt.id}`),
    "cleanup receipt targets",
  );
  if (result.cleanupReceipts.length !== expectedCleanup.length) {
    fail("result does not include one typed cleanup receipt per instruction.");
  }
  for (const instruction of expectedCleanup) {
    const receipt = result.cleanupReceipts.find((item) =>
      item.class === instruction.class && item.table === instruction.table && item.id === instruction.id,
    );
    const expectedAction = instruction.allowedOperation === "delete-exact"
      ? "deleted-exact"
      : instruction.allowedOperation === "retain-until-disposal"
        ? "retained-for-disposal"
        : "not-mutate";
    if (
      !receipt
      || receipt.ownershipVerified !== true
      || receipt.postconditionSatisfied !== true
      || receipt.action !== expectedAction
    ) {
      fail(`cleanup receipt is incomplete for ${instruction.table}/${instruction.id}.`);
    }
  }
  assertUnique(result.authClosureReceipts.map((receipt) => receipt.persona), "Auth closure personas");
  if (result.authClosureReceipts.length !== COMMITTED_F_PERSONAS.length) {
    fail("result does not prove closure of every synthetic Auth user.");
  }
  for (const persona of COMMITTED_F_PERSONAS) {
    const closure = result.authClosureReceipts.find((item) => item.persona === persona);
    if (
      !closure
      || closure.actualUserId !== resolvedPlan.manifest.auth[persona].actualUserId
      || closure.ownershipVerified !== true
      || closure.deleted !== true
    ) {
      fail(`Auth closure is incomplete for ${persona}.`);
    }
  }
  const expectedReferents = resolvedPlan.scenarios.flatMap((scenario) => scenario.retainedReferents);
  if (JSON.stringify(result.retainedReferents) !== JSON.stringify(expectedReferents)) {
    fail("result retained referents do not exactly match the plan.");
  }
}

export function sanitizeCommittedFDiagnostic(value: unknown): string {
  return redact(value);
}

export function assertNoUnexpectedResidue(
  observedResidue: readonly { readonly table: string; readonly id: string }[],
): void {
  if (observedResidue.length !== 0) {
    fail(`unexpected residue count is ${observedResidue.length}.`);
  }
}

export function assertBehavioralPersona(
  persona: PersonaKey,
  clientKind: "user-session" | "service-role",
): void {
  if (clientKind !== "user-session" || !COMMITTED_F_PERSONAS.includes(persona as typeof COMMITTED_F_PERSONAS[number])) {
    fail("behavioral F action attempted with a non-user-session client.");
  }
}