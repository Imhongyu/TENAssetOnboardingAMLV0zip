/**
 * Concrete, but deliberately transport-injected, R2 adapter layer.
 *
 * This file has no client imports, environment reads, or module-load I/O.  A
 * reviewed caller supplies the narrow transports below; in particular there is
 * no general SQL, HTTP, service-role behavioral, retry, or fallback port.
 */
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
  EventLedger,
  StateSnapshot,
} from "./production-adapters";
import {
  assertR2OnlyProject,
  createCommittedFProductionAdapterBundle,
} from "./production-adapters";
import {
  COMMITTED_F_PERSONAS, assertCommittedFManifestContinuity,
  type CleanupInstruction, type CommittedFManifest, type CommittedFPersona,
} from "./committed-f-contract";
import type { R2ProductionExecutionSupport } from "./r2-production-adapter-bundle";
import type { CommittedFScenario, CommittedFRequest, CommittedFFixtureKey } from "./committed-f-contract";
import type { ScenarioStateObservation } from "./committed-f-validator";
import {
  createR2CombinedFixtureView, validateCombinedFixtureRef, combinedFixtureRefSignature,
  type CombinedFixtureRef, type R2AuxiliaryFixtureManifest, type R2AuxiliaryFixtureKey,
} from "./r2-auxiliary-fixture-manifest";

/**
 * Task #82 — the immutable identity facts a synthetic Auth user carries the
 * instant it is created: id/email/persona/marker, proven directly off the
 * GoTrue user record itself. Deliberately excludes profile/firm/role, which
 * are provisioned in a later bootstrap phase (see `bootstrapCommittedF` in
 * r2-production-adapter-bundle.ts) and must never gate ownership capture or
 * compensation for a freshly-created Auth user.
 */
export interface R2SyntheticUserCreationRecord {
  readonly actualUserId: string;
  readonly email: string;
  readonly persona: CommittedFPersona;
  readonly marker: string;
}

export interface R2AdminAuthTransport {
  createSyntheticUser(request: AuthUserCreation & { readonly password: string }): Promise<{ readonly actualUserId: string }>;
  /**
   * Task #82 — lightweight ownership proof, safe to call the instant
   * `createSyntheticUser` resolves or immediately before a compensating
   * delete, regardless of whether a `profiles` row exists yet.
   */
  readSyntheticUserCreationRecord(request: {
    readonly actualUserId: string; readonly marker: string; readonly persona: CommittedFPersona;
  }): Promise<R2SyntheticUserCreationRecord>;
  readSyntheticUserBinding(request: {
    readonly actualUserId: string; readonly marker: string; readonly persona: CommittedFPersona;
  }): Promise<BindingProof>;
  deleteOwnedSyntheticUser(request: {
    readonly actualUserId: string; readonly marker: string; readonly persona: CommittedFPersona;
  }): Promise<{ readonly deleted: true }>;
}

export interface R2SessionIdentityProof extends BindingProof {
  readonly profileUserId: string;
}
export interface R2UserAuthTransport {
  signInWithPassword(request: { readonly email: string; readonly password: string }): Promise<{ readonly accessToken: string }>;
  currentIdentity(): Promise<R2SessionIdentityProof>;
  enrollTotp(): Promise<{ readonly factorId: string; readonly secret: string }>;
  challengeTotp(request: { readonly factorId: string }): Promise<{ readonly challengeId: string }>;
  verifyTotp(request: { readonly factorId: string; readonly challengeId: string; readonly code: string }): Promise<void>;
  currentAal(): Promise<"aal1" | "aal2">;
}

export interface R2AuthTransportPorts {
  readonly admin: R2AdminAuthTransport;
  /** Called only when a user session is explicitly requested, never at construction. */
  readonly openUserSession: () => R2UserAuthTransport;
  readonly passwordFor: (request: AuthUserCreation) => string;
  /** Keeps a TOTP secret and generated code out of receipts and diagnostics. */
  readonly totpCode: (secret: string) => string;
}

/** Internal HTTP boundary. Concrete adapters below construct every allowed path. */
export interface R2AuthenticatedHttpTransport {
  dispatchAuthenticated(request: {
    readonly url: string;
    readonly method: "GET" | "PATCH" | "POST";
    readonly headers: Readonly<{ readonly Authorization: string; readonly Accept: "application/json"; readonly "Content-Type"?: "application/json" }>;
    readonly body?: Readonly<Record<string, unknown>>;
  }): Promise<CommittedFOperationResult>;
}
/** Only the frozen F2 anonymous projection can use this separate no-token port. */
export interface R2UnauthenticatedHttpTransport {
  dispatchUnauthenticated(request: {
    readonly url: string; readonly method: "GET"; readonly headers: Readonly<{ readonly Accept: "application/json" }>;
  }): Promise<CommittedFOperationResult>;
}

export interface R2BoundedEvidenceTransport {
  snapshotManifestState(request: { readonly manifest: CommittedFManifest; readonly scenarioId: string; readonly phase: "pre-state" | "post-state" }): Promise<StateSnapshot>;
  readEventLedger(request: { readonly manifest: CommittedFManifest; readonly scenarioId: string }): Promise<EventLedger>;
}

/** The fixture boundary accepts only the frozen manifest, never arbitrary rows or SQL. */
export interface R2BoundedFixtureTransport {
  bootstrapFixtureGraph(request: { readonly manifest: CommittedFManifest }): Promise<{
    readonly manifest: CommittedFManifest;
    readonly fixtureGraphProvisioned: true;
  }>;
}

export interface R2BoundedFixtureAdapter {
  bootstrapFixtureGraph(request: { readonly manifest: CommittedFManifest }): Promise<{
    readonly manifest: CommittedFManifest;
    readonly fixtureGraphProvisioned: true;
  }>;
}

export function createR2BoundedFixtureAdapter(transport: R2BoundedFixtureTransport): R2BoundedFixtureAdapter {
  return Object.freeze({
    async bootstrapFixtureGraph(request: { readonly manifest: CommittedFManifest }) {
      const result = await transport.bootstrapFixtureGraph(request);
      if (result.fixtureGraphProvisioned !== true || result.manifest.marker !== request.manifest.marker
        || result.manifest.projectRef !== request.manifest.projectRef) {
        throw new Error("R2 fixture transport returned an unbound fixture manifest.");
      }
      return result;
    },
  });
}

export interface R2BoundedCleanupTransport {
  cleanupClassA(request: { readonly manifest: CommittedFManifest; readonly targets: readonly CleanupInstruction[] }): Promise<{
    readonly receipts: readonly CleanupReceipt[]; readonly unexpectedResidueCount: number;
  }>;
}

/** Read-only, manifest-bounded catalog evidence; no arbitrary database query is exposed. */
export interface R2BoundedCatalogEvidenceTransport {
  verifyFixtureOwnership(request: { readonly manifest: CommittedFManifest; readonly instruction: CleanupInstruction }): Promise<boolean>;
  readUnexpectedResidue(request: { readonly manifest: CommittedFManifest }): Promise<readonly { readonly table: string; readonly id: string }[]>;
  readRetainedReferents(request: { readonly manifest: CommittedFManifest }): Promise<readonly { readonly table: string; readonly id: string; readonly marker: string }[]>;
  readFinalState(request: { readonly manifest: CommittedFManifest; readonly subject: string }): Promise<unknown>;
}
export interface R2BoundedCatalogEvidenceAdapter extends R2BoundedCatalogEvidenceTransport {}
export function createR2BoundedCatalogEvidenceAdapter(transport: R2BoundedCatalogEvidenceTransport): R2BoundedCatalogEvidenceAdapter {
  return Object.freeze({
    verifyFixtureOwnership: (request: { readonly manifest: CommittedFManifest; readonly instruction: CleanupInstruction }) => transport.verifyFixtureOwnership(request),
    readUnexpectedResidue: (request: { readonly manifest: CommittedFManifest }) => transport.readUnexpectedResidue(request),
    readRetainedReferents: (request: { readonly manifest: CommittedFManifest }) => transport.readRetainedReferents(request),
    readFinalState: (request: { readonly manifest: CommittedFManifest; readonly subject: string }) => transport.readFinalState(request),
  });
}

export interface R2G1TransactionTransport {
  begin(): Promise<void>;
  rollback(): Promise<void>;
}
export interface R2G1TransactionAdapter {
  begin(): Promise<void>;
  rollback(): Promise<void>;
}
export function createR2G1TransactionAdapter(transport: R2G1TransactionTransport): R2G1TransactionAdapter {
  let begun = false;
  return Object.freeze({
    async begin() { if (begun) throw new Error("R2 G1 transaction is already begun."); await transport.begin(); begun = true; },
    async rollback() { if (!begun) throw new Error("R2 G1 rollback requires a begun transaction."); await transport.rollback(); begun = false; },
  });
}
export interface R2G2IndependentConnectionTransport {
  readonly connectionId: string;
  begin(): Promise<void>;
  rollback(): Promise<void>;
}
export interface R2G2ConnectionFactory {
  openIndependentConnection(): R2G2IndependentConnectionTransport;
}
export function createR2G2IndependentConnectionPair(factory: R2G2ConnectionFactory): readonly [
  R2G2IndependentConnectionTransport, R2G2IndependentConnectionTransport,
] {
  const first = factory.openIndependentConnection();
  const second = factory.openIndependentConnection();
  if (!first.connectionId || !second.connectionId || first.connectionId === second.connectionId) {
    throw new Error("R2 G2 requires exactly two distinct independent connections.");
  }
  return Object.freeze([first, second]);
}
export interface R2G1OrderedTransactionTransport extends R2G1TransactionTransport {
  runNamedOperation(name: string): Promise<void>;
  assertNamedState(name: string): Promise<void>;
}
export async function runR2G1RollbackScenario(
  transport: R2G1OrderedTransactionTransport,
  operations: readonly string[],
  assertions: readonly string[],
): Promise<void> {
  await transport.begin();
  try {
    for (const operation of operations) await transport.runNamedOperation(operation);
    for (const assertion of assertions) await transport.assertNamedState(assertion);
  } finally {
    await transport.rollback();
  }
}
export interface R2G2TimelineTransport extends R2G2IndependentConnectionTransport {
  runStep(step: string): Promise<void>;
  commit(): Promise<void>;
  readFinal(): Promise<{ readonly mutation: string; readonly audit: string; readonly referent: string; readonly residueCount: number }>;
}
export async function runR2G2CommittedTimeline(
  factory: { openIndependentConnection(): R2G2TimelineTransport },
  timeline: readonly { readonly connection: 1 | 2; readonly step: string }[],
  expected: { readonly mutation: string; readonly audit: string; readonly referent: string },
): Promise<void> {
  const [first, second] = createR2G2IndependentConnectionPair(factory) as readonly [R2G2TimelineTransport, R2G2TimelineTransport];
  for (const item of timeline) await (item.connection === 1 ? first : second).runStep(item.step);
  await first.commit();
  const final = await first.readFinal();
  if (final.mutation !== expected.mutation || final.audit !== expected.audit || final.referent !== expected.referent || final.residueCount !== 0) {
    throw new Error("R2 G2 committed final state does not reconcile.");
  }
}
/** Exact Task49 G1 primitives; each name is intentionally observable in fake transports. */
export interface R2G1ExactConnection {
  readonly connectionId: string;
  begin(): Promise<void>; lockLockedAssessment(): Promise<void>; attemptConflictingUpdate(): Promise<"blocked-timeout">;
  assertNoWrite(): Promise<void>; assertLockedRowUnchanged(): Promise<void>; rollback(): Promise<void>;
}
export interface R2G1ExactReaders {
  readT0(): Promise<{ readonly unchanged: true; readonly auditCount: 0; readonly securityCount: 0; readonly residueCount: 0 }>;
  readT8(): Promise<{ readonly unchanged: true; readonly auditCount: 0; readonly securityCount: 0; readonly referentCount: 0; readonly residueCount: 0 }>;
}
export async function executeR2G1T0T8(
  open: () => R2G1ExactConnection, readers: R2G1ExactReaders,
): Promise<void> {
  const pre = await readers.readT0();
  if (!pre.unchanged || pre.auditCount !== 0 || pre.securityCount !== 0 || pre.residueCount !== 0) throw new Error("R2 G1 T0 is malformed.");
  const a = open(); const b = open();
  if (!a.connectionId || a.connectionId === b.connectionId) throw new Error("R2 G1 requires distinct connections.");
  let aBegun = false; let bBegun = false;
  try {
    await a.begin(); aBegun = true; await a.lockLockedAssessment();
    await b.begin(); bBegun = true;
    if (await b.attemptConflictingUpdate() !== "blocked-timeout") throw new Error("R2 G1 B did not block and timeout.");
    await b.assertNoWrite(); await a.assertLockedRowUnchanged();
  } finally {
    if (aBegun) await a.rollback();
    if (bBegun) await b.rollback();
  }
  const post = await readers.readT8();
  if (!post.unchanged || post.auditCount !== 0 || post.securityCount !== 0 || post.referentCount !== 0 || post.residueCount !== 0) {
    throw new Error("R2 G1 post-rollback equality failed.");
  }
}
export interface R2G2ExactConnection {
  readonly connectionId: string;
  begin(): Promise<void>; writeSupersession(): Promise<void>; commit(): Promise<void>;
  observeCommittedSupersession(): Promise<void>; rejectStaleAction(): Promise<void>; rollback(): Promise<void>; cleanupRemovableSuccessorEffects(): Promise<void>;
}
export interface R2G2ExactReaders {
  readT0(): Promise<{ readonly priorUnsuperseded: true; readonly successorAbsent: true }>;
  readT8(): Promise<{ readonly priorRetained: true; readonly successorEffectsAbsent: true }>;
  readT9(): Promise<{ readonly auditCount: 1; readonly securityCount: 0; readonly privacySafe: true }>;
  readT10(): Promise<{ readonly exactReferents: true; readonly residueCount: 0 }>;
}
export async function executeR2G2T0T10(open: () => R2G2ExactConnection, readers: R2G2ExactReaders): Promise<void> {
  const pre = await readers.readT0();
  if (!pre.priorUnsuperseded || !pre.successorAbsent) throw new Error("R2 G2 T0 is malformed.");
  const a = open(); const b = open();
  if (!a.connectionId || a.connectionId === b.connectionId) throw new Error("R2 G2 requires distinct connections.");
  await a.begin(); await a.writeSupersession(); await a.commit();
  await b.begin();
  try { await b.observeCommittedSupersession(); await b.rejectStaleAction(); } finally { await b.rollback(); }
  await a.cleanupRemovableSuccessorEffects();
  const state = await readers.readT8(); const audit = await readers.readT9(); const retained = await readers.readT10();
  if (!state.priorRetained || !state.successorEffectsAbsent || audit.auditCount !== 1 || audit.securityCount !== 0
    || !audit.privacySafe || !retained.exactReferents || retained.residueCount !== 0) throw new Error("R2 G2 final equality failed.");
}

/** A row materialized by a deliberately narrow fixture reader, never SQL. */
export interface R2MaterializedFixtureRow {
  readonly key: CommittedFFixtureKey;
  readonly table: string;
  readonly id: string;
  readonly marker: string;
  readonly firmId: string;
  readonly ownerProfileId?: string;
  readonly foreignKeys: Readonly<Record<string, string>>;
  readonly retained: boolean;
  readonly consumers: readonly string[];
}
export interface R2ManifestSupportPorts {
  bootstrapFixtureGraph(request: { readonly manifest: CommittedFManifest }): Promise<{
    readonly manifest: CommittedFManifest; readonly fixtureGraphProvisioned: true; readonly rows: readonly R2MaterializedFixtureRow[];
  }>;
  preflightCommittedF(): ReturnType<R2ProductionExecutionSupport["preflightCommittedF"]>;
  readScenarioObservation(scenario: CommittedFScenario): Promise<ScenarioStateObservation>;
  readF7SubcheckObservation(request: CommittedFRequest, subScenario: CommittedFScenario): Promise<ScenarioStateObservation>;
  revalidateFixtureOwnership(request: { readonly manifest: CommittedFManifest; readonly instruction: CleanupInstruction }): Promise<boolean>;
  readUnexpectedResidue(request: { readonly manifest: CommittedFManifest }): Promise<readonly { readonly table: string; readonly id: string }[]>;
  readRetainedReferents(request: { readonly manifest: CommittedFManifest }): Promise<readonly { readonly table: string; readonly id: string; readonly marker: string }[]>;
  materializeAuxiliaryGraph?(request: { readonly manifest: CommittedFManifest; readonly auxiliary: R2AuxiliaryFixtureManifest }): Promise<readonly R2MaterializedAuxiliaryRow[]>;
  readAuxiliaryOwnership?(request: { readonly manifest: CommittedFManifest; readonly ref: CombinedFixtureRef }): Promise<R2MaterializedAuxiliaryRow>;
}
export interface R2MaterializedAuxiliaryRow {
  readonly key: R2AuxiliaryFixtureKey; readonly table: string; readonly id: string; readonly marker: string;
  readonly firmId: string; readonly profileId?: string; readonly cleanupClass: "A" | "B" | "C" | "D";
  readonly parents: readonly CombinedFixtureRef[]; readonly consumers: readonly string[]; readonly finalState: string;
}
export interface R2AuxiliarySupportConfiguration {
  readonly createAuxiliary: (manifest: CommittedFManifest) => R2AuxiliaryFixtureManifest;
  readonly requiredConsumers: readonly string[];
}
export interface R2ManifestFixtureRule {
  readonly key: CommittedFFixtureKey;
  readonly table: string;
  readonly firm: "firm-a" | "firm-b";
  readonly retained: boolean;
}
function assertObservation(scenario: CommittedFScenario, value: ScenarioStateObservation): void {
  if (value.actualSecurityEventCount !== 0) throw new Error("R2 evidence observed an unexpected security event.");
  const expectedAudit = scenario.expectedAuditEvents;
  if (value.actualAuditEvents.length !== expectedAudit.length) throw new Error("R2 evidence audit count diverges from the frozen scenario.");
  for (const expected of expectedAudit) {
    if (!value.actualAuditEvents.some((actual) => actual.eventType === expected.eventType
      && actual.actorUserId === expected.actorUserId && actual.firmId === expected.firmId
      && actual.entityType === expected.entityType && actual.entityId === expected.entityId)) {
      throw new Error("R2 evidence is missing an exact expected audit event.");
    }
  }
  const sensitive = expectedAudit.flatMap((event) => event.forbiddenValueTokens);
  if (sensitive.some((token) => JSON.stringify(value.actualAuditEvents).includes(token))) {
    throw new Error("R2 evidence contains a privacy sentinel.");
  }
}
/** Converts low-level bounded readers into the existing executor support surface. */
export function createR2ManifestBoundExecutionSupport(
  ports: R2ManifestSupportPorts,
  rules: readonly R2ManifestFixtureRule[],
  auxiliaryConfiguration?: R2AuxiliarySupportConfiguration,
): R2ProductionExecutionSupport {
  const ruleByKey = new Map(rules.map((rule) => [rule.key, rule]));
  let manifest: CommittedFManifest | undefined;
  // Task #84 — distinct from `manifest` above: `manifest` is only set once
  // `bootstrapFixtureGraph` fully validates and returns successfully, but
  // `readUnexpectedResidue` (below) must be able to tell the difference
  // between "the low-level SQL bootstrap call was never even attempted"
  // (categorically zero possible fixture residue, since nothing was ever
  // materialized) and "it was attempted but never confirmed" (unknown DB
  // state -- must stay fail-closed and still run the real check). Set as the
  // very first statement of `bootstrapFixtureGraph`, before any I/O or
  // validation, so it is true whenever `ports.bootstrapFixtureGraph` was
  // called at all, regardless of how that call or later validation turned out.
  let bootstrapAttempted = false;
  return Object.freeze({
    async bootstrapFixtureGraph(request: { readonly manifest: CommittedFManifest }) {
      bootstrapAttempted = true;
      const result = await ports.bootstrapFixtureGraph(request);
      if (result.fixtureGraphProvisioned !== true || result.manifest.projectRef !== request.manifest.projectRef
        || result.manifest.marker !== request.manifest.marker || result.manifest.runId !== request.manifest.runId) {
        throw new Error("R2 fixture bootstrap returned a foreign manifest.");
      }
      if (result.rows.length !== Object.keys(request.manifest.fixtureIds).length) throw new Error("R2 fixture graph is incomplete or ambiguous.");
      for (const row of result.rows) {
        const rule = ruleByKey.get(row.key);
        if (!rule || row.id !== request.manifest.fixtureIds[row.key] || row.table !== rule.table
          || row.marker !== request.manifest.marker || row.retained !== rule.retained
          || row.firmId !== request.manifest.fixtureIds[rule.firm === "firm-a" ? "FIRM_A" : "FIRM_B"]
          || !Array.isArray(row.consumers)) {
          throw new Error("R2 materialized fixture row is malformed or out of manifest bounds.");
        }
      }
      if (COMMITTED_F_PERSONAS.some((persona) => !result.manifest.auth[persona].actualUserId)) {
        throw new Error("R2 fixture graph has unresolved Auth identities.");
      }
      manifest = result.manifest;
      if (auxiliaryConfiguration) {
        const auxiliary = auxiliaryConfiguration.createAuxiliary(result.manifest);
        const view = createR2CombinedFixtureView(result.manifest, auxiliary);
        const rows = await ports.materializeAuxiliaryGraph?.({ manifest: result.manifest, auxiliary });
        if (!rows || rows.length !== Object.keys(auxiliary.records).length) throw new Error("R2 auxiliary fixture graph is missing or ambiguous.");
        for (const row of rows) {
          const expected = auxiliary.records[row.key];
          if (!expected || row.table !== expected.table || row.id !== expected.id || row.marker !== expected.marker
            || row.firmId !== expected.firmId || row.profileId !== expected.profileId
            || row.cleanupClass !== expected.cleanupClass || row.finalState !== expected.finalState
            || row.consumers.length !== expected.consumers.length
            || !row.consumers.every((consumer) => expected.consumers.includes(consumer as never))
            || row.parents.length !== expected.parents.length) {
            throw new Error("R2 auxiliary materialization violates its frozen graph rule.");
          }
          for (const parent of row.parents) validateCombinedFixtureRef(view, parent);
          // Individually-valid parent refs are not enough: a transport could submit the right COUNT of
          // otherwise-valid refs while swapping or omitting one (e.g. right length, wrong composition).
          // Compare the exact parent-key SET against the frozen manifest so that is rejected too.
          const expectedParentSignatures = new Set(expected.parents.map(combinedFixtureRefSignature));
          const actualParentSignatures = new Set(row.parents.map(combinedFixtureRefSignature));
          if (
            actualParentSignatures.size !== expectedParentSignatures.size
            || ![...expectedParentSignatures].every((signature) => actualParentSignatures.has(signature))
          ) {
            throw new Error("R2 auxiliary materialization submitted a parent set that does not match its frozen ancestry.");
          }
        }
      }
      return { manifest: result.manifest, fixtureGraphProvisioned: true as const };
    },
    preflightCommittedF: () => ports.preflightCommittedF(),
    async readScenarioObservation(scenario: CommittedFScenario) {
      const value = await ports.readScenarioObservation(scenario); assertObservation(scenario, value); return value;
    },
    async readF7SubcheckObservation(request: CommittedFRequest, subScenario: CommittedFScenario) {
      const value = await ports.readF7SubcheckObservation(request, subScenario);
      assertObservation(subScenario, value);
      return value;
    },
    async isOwnedFixtureCreated(request: { readonly instruction: CleanupInstruction; readonly manifest: CommittedFManifest }) {
      // Ownership is proven by semantic continuity against the frozen bootstrap
      // baseline, never by comparing manifest object references: the executor
      // always calls this with the latest, fully-evolved runtime manifest
      // (post generated-fixture-ID capture), which is legitimately a different
      // object from the one captured at bootstrap time. A manifest that is NOT
      // a legitimate evolution of the baseline is not "nothing to clean up" --
      // assertCommittedFManifestContinuity throws instead of letting that case
      // silently masquerade as "not owned".
      if (!manifest || !ruleByKey.size) return false;
      assertCommittedFManifestContinuity(manifest, request.manifest);
      const owned = Object.values(request.manifest.fixtureIds).includes(request.instruction.id);
      return owned && await ports.revalidateFixtureOwnership(request);
    },
    async readUnexpectedResidue(request: { readonly manifest: CommittedFManifest }) {
      // Task #84 — narrowly scoped to the demonstrated defect only: when the
      // low-level SQL fixture bootstrap was NEVER attempted (persona Auth
      // creation itself failed first), there is categorically nothing this
      // check could find, because `ports.bootstrapFixtureGraph` never ran
      // and no fixture row was ever materialized. Returning empty residue
      // here is not a weakening of the safety net -- it reports a state that
      // is structurally guaranteed, not inferred. Any other unconfirmed
      // state (bootstrap WAS attempted but never validated successfully)
      // keeps the original fail-closed throw below, since real rows may
      // have been written before validation failed.
      if (!bootstrapAttempted) return [];
      if (!manifest) throw new Error("R2 residue read occurred before fixture bootstrap.");
      assertCommittedFManifestContinuity(manifest, request.manifest);
      const residue = await ports.readUnexpectedResidue({ manifest: request.manifest });
      const retained = await ports.readRetainedReferents({ manifest: request.manifest });
      if (retained.some((item) => item.marker !== request.manifest.marker)) throw new Error("R2 retained referent is foreign.");
      return residue;
    },
  });
}

export interface R2ConcreteProductionAdapterConfiguration {
  readonly projectRef: string;
  readonly projectUrl: string;
  readonly auth: R2AuthTransportPorts;
  readonly http: R2AuthenticatedHttpTransport;
  readonly unauthenticatedHttp: R2UnauthenticatedHttpTransport;
  readonly evidence: R2BoundedEvidenceTransport;
  readonly cleanup: R2BoundedCleanupTransport;
  /**
   * Task #69 — optional capture hook, fired at the exact two sites below
   * that already establish `sessionTokens` entries (AAL1 sign-in and the
   * AAL2 upgrade). Additive and side-effect-free by default (undefined);
   * every existing caller/test that omits it keeps today's exact behavior.
   * The callback receives the plain access token -- callers must never log
   * or serialize it; see access-token-registry.ts for the only reviewed
   * consumer.
   */
  readonly onAccessTokenCaptured?: (entry: {
    readonly actualUserId: string;
    readonly persona: CommittedFPersona;
    readonly marker: string;
    readonly email: string;
    readonly accessToken: string;
  }) => void;
}

type StoredIdentity = AuthUserCreation & {
  readonly actualUserId: string;
  /**
   * Task #82 — `null` from the moment the Auth user is created until
   * `readSyntheticUserBinding` (the dedicated "confirm full binding ready"
   * step, called once per persona after profiles are provisioned) upgrades
   * it to a real `BindingProof`. Ownership (id/email/persona/marker) is
   * captured unconditionally at creation, independent of this field.
   */
  readonly proof: BindingProof | null;
  readonly password: string;
  /**
   * Task #92 — `false` from the instant a real Auth UUID is captured
   * (before the lightweight `readSyntheticUserCreationRecord` verification
   * read even runs) until that read confirms this exact identity. A
   * provisional (`false`) entry exists ONLY so a genuinely-created, real
   * Auth user can still be found and deleted by compensation when that
   * verification read itself fails (see Task #91) -- it must never
   * authorize anything else: `readSyntheticUserBinding` and
   * `createAal1Session` both still require independent, later-confirmed
   * state (`creationVerified`/`proof`) before proceeding.
   */
  readonly creationVerified: boolean;
};

/**
 * Task #92 — thrown by `createSyntheticUser` when the raw Auth creation call
 * genuinely succeeded (a real, live Auth user now exists, with this exact
 * id) but the immediately-following lightweight creation-record
 * verification itself failed. Carries only the already-known, non-secret
 * facts captured directly off the real creation response and the original
 * request -- never a lookup, never a password/token/MFA secret -- so a
 * caller (see `r2-production-adapter-bundle.ts`'s `bootstrapCommittedF`) can
 * register this exact identity for compensation without any broader lookup
 * or delete-by-email/persona/marker-alone behavior.
 */
export interface R2PartialAuthCreationOwnership {
  readonly actualUserId: string;
  readonly persona: CommittedFPersona;
  readonly email: string;
  readonly marker: string;
}
export class R2PartialAuthCreationFailure extends Error {
  readonly ownership: R2PartialAuthCreationOwnership;
  constructor(ownership: R2PartialAuthCreationOwnership) {
    super("R2 Auth synthetic-user creation verification failed after the Auth user was already created.");
    this.name = "R2PartialAuthCreationFailure";
    this.ownership = Object.freeze({ ...ownership });
  }
}

const SECRET_KEY = /pass(word)?|secret|token|authorization|challenge|factor|code/i;

/** Safe for receipts and errors: recursively removes values associated with secret-like keys. */
export function redactR2TransportValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactR2TransportValue);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [
    key, SECRET_KEY.test(key) ? "[REDACTED]" : redactR2TransportValue(item),
  ]));
}

function redactOperation(result: CommittedFOperationResult): CommittedFOperationResult {
  return Object.freeze({
    ...result,
    receipt: Object.freeze({ ...result.receipt, attempts: 1, sanitizedBody: redactR2TransportValue(result.receipt.sanitizedBody) }),
    auditEvents: Object.freeze(result.auditEvents.map((event) => Object.freeze({
      ...event, payload: redactR2TransportValue(event.payload),
    }))),
  });
}

/**
 * Task #82 — when `expected.proof` is still `null` this is the FIRST full
 * binding confirmation for this identity: `actual` is checked for internal
 * consistency (id/email/persona/marker match the creation request, firm
 * matches the persona formula, a profile is actually attached) with nothing
 * yet to compare it against. Once `expected.proof` is set, every one of
 * those same fields must also match the previously-confirmed proof exactly
 * (no drift) -- this is the original, unweakened check.
 */
function assertIdentity(expected: StoredIdentity, actual: BindingProof): void {
  const expectedFirm = expected.persona === "secondFirm" ? "firm-b" : "firm-a";
  if (
    actual.actualUserId !== expected.actualUserId || actual.email !== expected.email
    || actual.persona !== expected.persona || actual.marker !== expected.marker
    || actual.firm !== expectedFirm || !actual.profileId
    || (expected.proof !== null && (actual.profileId !== expected.proof.profileId || actual.firm !== expected.proof.firm))
  ) throw new Error("R2 Auth identity proof is not bound to the synthetic user.");
}
function assertSessionIdentity(expected: StoredIdentity, actual: R2SessionIdentityProof): void {
  assertIdentity(expected, actual);
  if (actual.profileUserId !== actual.actualUserId) {
    throw new Error("R2 session profile is not owned by the authenticated user.");
  }
}
/** Task #82 — lightweight creation-time identity check; no profile/firm/role field exists yet. */
function assertCreationRecord(expected: AuthUserCreation, actualUserId: string, actual: R2SyntheticUserCreationRecord): void {
  if (
    actual.actualUserId !== actualUserId || actual.email !== expected.email
    || actual.persona !== expected.persona || actual.marker !== expected.marker
  ) throw new Error("R2 Auth synthetic-user creation record is not bound to the requested identity.");
}

function sessionFor(identity: StoredIdentity, aal: "aal1" | "aal2", firm: "firm-a" | "firm-b"): CommittedFSession {
  return Object.freeze({
    kind: "committed-f-user-session", userId: identity.actualUserId, persona: identity.persona,
    marker: identity.marker, firm, aal,
    origin: aal === "aal1" ? "pre-mfa" : "post-mfa", clientKind: "user-session",
  });
}

/**
 * Builds concrete delegates without invoking any transport.  Every behavioral
 * delegate is one typed endpoint/RPC call, with no retries or alternate path.
 */
export function createR2ConcreteProductionAdapterBundle(
  configuration: R2ConcreteProductionAdapterConfiguration,
): CommittedFAdapterBundle {
  assertR2OnlyProject(configuration.projectRef, configuration.projectUrl);
  const identities = new Map<CommittedFPersona, StoredIdentity>();
  const liveSessions = new Set<CommittedFSession>();
  const sessionTransports = new Map<CommittedFSession, R2UserAuthTransport>();
  const sessionTokens = new Map<CommittedFSession, string>();
  const authCall = async <Value>(label: string, action: () => Promise<Value>): Promise<Value> => {
    try {
      return await action();
    } catch (error) {
      // Task #92 — a partial-creation failure must reach the caller
      // (`bootstrapCommittedF`) with its exact ownership facts intact, so it
      // can be registered for compensation. Every other error keeps the
      // existing generic, detail-free message.
      if (error instanceof R2PartialAuthCreationFailure) throw error;
      throw new Error(`R2 Auth ${label} failed.`);
    }
  };

  const auth: CommittedFAuthAdapter = {
    async createSyntheticUser(request) {
      return authCall("synthetic-user creation", async () => {
        const password = configuration.auth.passwordFor(request);
        if (!password) throw new Error("missing password");
        const created = await configuration.auth.admin.createSyntheticUser({ ...request, password });
        if (!created.actualUserId) throw new Error("missing user ID");
        // Task #92 — register PROVISIONAL ownership the instant a real Auth
        // UUID comes back, before the verification read below even runs.
        // This is deliberately the only fact captured: it authorizes
        // nothing (no sign-in, no binding, no MFA -- see `StoredIdentity`
        // and the guards in `readSyntheticUserBinding`/`createAal1Session`)
        // and exists solely so a real, genuinely-created Auth user can still
        // be found and deleted by compensation if the verification read
        // itself fails (Task #91), instead of being silently orphaned.
        const provisional: StoredIdentity = Object.freeze({
          ...request, actualUserId: created.actualUserId, proof: null, password, creationVerified: false,
        });
        identities.set(request.persona, provisional);
        try {
          // Task #82 — verify only the immutable identity facts here, never
          // the full profile/firm/role binding: profiles are provisioned in
          // a later bootstrap phase, after every persona's Auth user has
          // been created, so requiring one here would make the first
          // persona's creation unconditionally fail (the original live
          // defect).
          const record = await configuration.auth.admin.readSyntheticUserCreationRecord({
            actualUserId: created.actualUserId, marker: request.marker, persona: request.persona,
          });
          assertCreationRecord(request, created.actualUserId, record);
        } catch {
          // Task #92 — the raw Auth user genuinely exists (we have its real
          // id above); only its lightweight verification failed. Surface
          // that distinction, with the already-known, non-secret ownership
          // facts, instead of collapsing it into the generic "creation
          // failed" case that `bootstrapCommittedF` would otherwise treat
          // as "nothing to compensate".
          throw new R2PartialAuthCreationFailure({
            actualUserId: created.actualUserId, persona: request.persona, email: request.email, marker: request.marker,
          });
        }
        const stored: StoredIdentity = Object.freeze({ ...provisional, creationVerified: true });
        identities.set(request.persona, stored);
        return Object.freeze({ actualUserId: created.actualUserId });
      });
    },
    async readSyntheticUserBinding(request) {
      return authCall("binding proof", async () => {
        const known = identities.get(request.persona);
        if (!known || known.actualUserId !== request.actualUserId || known.marker !== request.marker) {
          throw new Error("unowned binding");
        }
        // Task #92 — defense-in-depth: a still-provisional (unverified)
        // identity must never reach full binding readiness. This is already
        // structurally true (a provisional identity's `createSyntheticUser`
        // call never returns -- it throws before this could be reached),
        // but this makes the invariant explicit rather than emergent.
        if (!known.creationVerified) throw new Error("synthetic user creation not yet verified");
        // Task #82 — this is the dedicated "confirm full binding ready" step:
        // called once per persona, after profiles have been provisioned, it
        // upgrades the stored identity's proof from `null` to the real,
        // profile-bearing `BindingProof`. A later call re-validates against
        // the already-confirmed proof (no drift), exactly as before.
        const proof = await configuration.auth.admin.readSyntheticUserBinding(request);
        assertIdentity(known, proof);
        const frozenProof = Object.freeze({ ...proof, additionalRoles: Object.freeze([...proof.additionalRoles]) });
        identities.set(request.persona, Object.freeze({ ...known, proof: frozenProof }));
        return frozenProof;
      });
    },
    async createAal1Session({ persona }) {
      return authCall("password sign-in", async () => {
        const known = identities.get(persona);
        if (!known) throw new Error("missing synthetic user");
        if (!known.proof) throw new Error("full Auth+profile binding not yet confirmed");
        const knownFirm = known.proof.firm;
        const user = configuration.auth.openUserSession();
        const signedIn = await user.signInWithPassword({ email: known.email, password: known.password });
        if (!signedIn.accessToken) throw new Error("missing access token");
        const proof = await user.currentIdentity();
        assertIdentity(known, proof);
        const session = sessionFor(known, "aal1", knownFirm);
        liveSessions.add(session);
        sessionTransports.set(session, user);
        sessionTokens.set(session, signedIn.accessToken);
        configuration.onAccessTokenCaptured?.({
          actualUserId: known.actualUserId, persona: known.persona, marker: known.marker,
          email: known.email, accessToken: signedIn.accessToken,
        });
        return session;
      });
    },
    async upgradeToAal2({ persona, session }) {
      return authCall("MFA proof", async () => {
        const known = identities.get(persona);
        if (!known || !liveSessions.has(session) || session.persona !== persona || session.aal !== "aal1") {
          throw new Error("invalid AAL1 session");
        }
        // An AAL1 session only ever exists for a persona whose full binding
        // was already confirmed by `readSyntheticUserBinding` (createAal1Session
        // requires `known.proof`), so this can never legitimately be null here.
        if (!known.proof) throw new Error("full Auth+profile binding not yet confirmed");
        const knownFirm = known.proof.firm;
        const user = sessionTransports.get(session);
        if (!user) throw new Error("missing user transport");
        assertSessionIdentity(known, await user.currentIdentity());
        const factor = await user.enrollTotp();
        if (!factor.factorId || !factor.secret) throw new Error("missing factor");
        const challenge = await user.challengeTotp({ factorId: factor.factorId });
        if (!challenge.challengeId) throw new Error("missing challenge");
        await user.verifyTotp({ factorId: factor.factorId, challengeId: challenge.challengeId, code: configuration.auth.totpCode(factor.secret) });
        assertSessionIdentity(known, await user.currentIdentity());
        if (await user.currentAal() !== "aal2") throw new Error("missing AAL2");
        const aal2 = sessionFor(known, "aal2", knownFirm);
        liveSessions.add(aal2);
        sessionTransports.set(aal2, user);
        const aal2Token = sessionTokens.get(session) as string;
        sessionTokens.set(aal2, aal2Token);
        configuration.onAccessTokenCaptured?.({
          actualUserId: known.actualUserId, persona: known.persona, marker: known.marker,
          email: known.email, accessToken: aal2Token,
        });
        return aal2;
      });
    },
    async deleteOwnedSyntheticUser(request) {
      return authCall("owned-user deletion", async () => {
        const known = identities.get(request.persona);
        if (!known || known.actualUserId !== request.actualUserId || known.marker !== request.marker) {
          throw new Error("unowned user");
        }
        // Task #82 — deletion (including compensation for a persona whose
        // full binding was never confirmed) must never require a profile
        // row to exist. Re-verify only the lightweight, always-available
        // creation record immediately before deleting.
        //
        // Task #92 — but for a still-provisional identity, that same
        // lightweight re-verification is exactly the read that already
        // failed once (Task #91) and may keep failing on retry for reasons
        // unrelated to ownership (a real, flaky, or persistently erroring
        // read). Requiring it to succeed again here would make a perfectly
        // legitimate, already-known-owned identity uncompensatable.
        // Instead, for a provisional identity, trust the exact facts already
        // captured directly off the real creation response (see
        // `createSyntheticUser`) as sufficient proof, and delete directly --
        // never a broader lookup or delete-by-email/persona/marker alone.
        if (known.creationVerified) {
          const record = await configuration.auth.admin.readSyntheticUserCreationRecord(request);
          assertCreationRecord(known, known.actualUserId, record);
        }
        const deleted = await configuration.auth.admin.deleteOwnedSyntheticUser(request);
        identities.delete(request.persona);
        return deleted;
      });
    },
  };
  const requireSession = async (session: CommittedFSession, requireAal2 = false): Promise<void> => {
    if (!liveSessions.has(session) || session.clientKind !== "user-session"
      || (requireAal2 && (session.aal !== "aal2" || session.origin !== "post-mfa"))) {
      throw new Error("R2 behavioral call requires an adapter-issued session at the required AAL.");
    }
    const known = identities.get(session.persona);
    const user = sessionTransports.get(session);
    if (!known || !user || !known.proof || session.userId !== known.actualUserId || session.marker !== known.marker || session.firm !== known.proof.firm) {
      throw new Error("R2 behavioral session ownership proof is incomplete.");
    }
    try {
      assertSessionIdentity(known, await user.currentIdentity());
      if (await user.currentAal() !== session.aal) throw new Error("AAL changed.");
    } catch { throw new Error("R2 behavioral session identity proof failed."); }
  };
  const dispatch = (session: CommittedFSession, method: "GET" | "PATCH" | "POST", path: string, body?: Readonly<Record<string, unknown>>, requireAal2 = true) =>
    one(session, () => {
      const token = sessionTokens.get(session);
      if (!token) throw new Error("R2 behavioral call lacks an internal access token.");
      return configuration.http.dispatchAuthenticated({
        url: `${configuration.projectUrl}${path}`, method,
        headers: Object.freeze({ Authorization: `Bearer ${token}`, Accept: "application/json", ...(body ? { "Content-Type": "application/json" as const } : {}) }),
        ...(body ? { body } : {}),
      });
    }, requireAal2);
  const one = async (session: CommittedFSession, call: () => Promise<CommittedFOperationResult>, requireAal2 = true) => {
    await requireSession(session, requireAal2);
    try {
      return redactOperation(await call());
    } catch {
      throw new Error("R2 typed behavioral transport failed.");
    }
  };
  const behavioral: CommittedFBehavioralAdapter = {
    patchCaseDirectDmlDenied: ({ session, caseId, attemptedClientName }) => dispatch(session, "PATCH", `/rest/v1/cases?id=eq.${encodeURIComponent(caseId)}`, { client_name: attemptedClientName }),
    readCaseProjection: async ({ session, caseId }) => {
      if (!session) {
        try {
          return redactOperation(await configuration.unauthenticatedHttp.dispatchUnauthenticated({
            url: `${configuration.projectUrl}/rest/v1/cases?id=eq.${encodeURIComponent(caseId)}`,
            method: "GET", headers: Object.freeze({ Accept: "application/json" }),
          }));
        } catch { throw new Error("R2 typed behavioral transport failed."); }
      }
      return dispatch(session, "GET", `/rest/v1/cases?id=eq.${encodeURIComponent(caseId)}`, undefined, false);
    },
    createCase: ({ session, payload }) => dispatch(session, "POST", "/rest/v1/rpc/fn_create_case", payload),
    updateCaseDetails: ({ session, caseId, patch }) => dispatch(session, "POST", "/rest/v1/rpc/fn_update_case_details", { p_case_id: caseId, p_patch: patch }),
    transitionCaseStatus: ({ session, caseId, newStatus }) => dispatch(session, "POST", "/rest/v1/rpc/fn_transition_case_workflow_status", { p_case_id: caseId, p_new_status: newStatus }),
    setPiClassification: ({ session, caseId, classificationId, note }) => dispatch(session, "POST", "/rest/v1/rpc/fn_set_pi_case_classification", { p_case_id: caseId, p_pi_case_classification_id: classificationId, p_note: note }),
    recordReadinessResponse: ({ session, assessmentId, itemId, responseStatus, responseValue }) => dispatch(session, "POST", "/rest/v1/rpc/fn_record_cpi_readiness_response", { p_cpi_assessment_id: assessmentId, p_config_item_id: itemId, p_response_status: responseStatus, p_response_value: responseValue }),
    manageDecisionMaker: ({ session, operation, assessmentId, payload }) => dispatch(session, "POST", "/rest/v1/rpc/fn_manage_cpi_decision_maker", { ...payload, p_operation: operation, p_cpi_assessment_id: assessmentId }),
    createCpiAssessment: ({ session, caseId, classificationId, scopeConfigId, effectiveDate, reviewDate }) => dispatch(session, "POST", "/rest/v1/rpc/fn_create_cpi_assessment", { p_case_id: caseId, p_pi_case_classification_id: classificationId, p_cpi_scope_config_id: scopeConfigId, p_effective_date: effectiveDate, p_review_date: reviewDate }),
    linkCpiEvidence: ({ session, assessmentId, configItemId, sourceType, sourceId, linkNote }) => dispatch(session, "POST", "/rest/v1/rpc/fn_link_cpi_evidence", { p_cpi_assessment_id: assessmentId, p_config_item_id: configItemId, p_source_type: sourceType, p_source_id: sourceId, p_link_note: linkNote }),
    removeCpiEvidenceLink: ({ session, linkId }) => dispatch(session, "POST", "/rest/v1/rpc/fn_remove_cpi_evidence_link", { p_cpi_evidence_link_id: linkId }),
  };
  const evidence: CommittedFEvidenceAdapter = {
    snapshotManifestState: (request) => configuration.evidence.snapshotManifestState(request),
    readEventLedger: (request) => configuration.evidence.readEventLedger(request),
  };
  const cleanup: CommittedFCleanupAdapter = {
    async cleanupClassA(request) {
      const knownIds = new Set(Object.values(request.manifest.fixtureIds));
      if (request.targets.some((target) => target.class !== "A" || target.allowedOperation !== "delete-exact"
        || !target.table || !target.id || !target.ownerProof || !knownIds.has(target.id))) {
        throw new Error("R2 Class A cleanup refused an unsafe or non-Class-A target.");
      }
      const result = await configuration.cleanup.cleanupClassA(request);
      if (result.receipts.length !== request.targets.length || result.receipts.some((receipt, index) =>
        receipt.instruction !== request.targets[index] || receipt.ownershipVerified !== true
        || receipt.postconditionSatisfied !== true || receipt.affectedCount !== 0 && receipt.affectedCount !== 1)) {
        throw new Error("R2 Class A cleanup receipt is not exact.");
      }
      return result;
    },
  };
  return createCommittedFProductionAdapterBundle(configuration.projectRef, configuration.projectUrl, { auth, behavioral, evidence, cleanup });
}

/** G1/G2 deliberately have no injected transport and can never become a fallback. */
export interface R2InertGTransportBoundary {
  readonly lane: "G1" | "G2";
  execute(): Promise<never>;
}
export function createInertR2GTransportBoundary(lane: "G1" | "G2"): R2InertGTransportBoundary {
  return Object.freeze({ lane, async execute(): Promise<never> { throw new Error(`R2 ${lane} transport boundary is inert.`); } });
}