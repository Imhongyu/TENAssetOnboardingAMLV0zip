/**
 * Task #69 — the "reviewed R2 production composition" for the Task #57
 * lifecycle: assembles `Task57LifecycleAdapters` (execution + G1/G2 dispatch
 * + access-revocation + retained-evidence) and the `G2Request` builder that
 * `ReviewedLane2Runtime.executeTask57Lifecycle` (runtime-factory.ts) needs,
 * from one `R2LiveActivationConfiguration`.
 *
 * Reuses `createR2LiveCommittedFAdapters` unchanged for `executionAdapter`
 * and `gIoAdapter` -- both are the exact same real, branded R2 adapters
 * Task #58/#65 already reviewed. The only new wiring here is:
 *
 *   1. An `AccessTokenRegistry` fed by `onAccessTokenCaptured`, resolved by
 *      the access-revocation transport's `resolveAccessToken`, and cleared
 *      after a successful `revokeSyntheticUserSessions` call (composed at
 *      this layer -- neither r2-live-access-revocation-transport.ts nor
 *      task67-access-revocation-contract.ts is modified).
 *   2. `buildG2Request`'s two `BehavioralSession` placeholders.
 *
 * On (2): `R2ProductionGIoAdapter.executeG2` (r2-g-production-adapter.ts)
 * provably never reads `G2Request.sessionA`/`sessionB` -- it dispatches G1
 * and G2 purely from `request.marker` and the bound `CommittedFManifest` via
 * direct SQL, exactly like every other G1/G2 call in this harness. The two
 * placeholder sessions below exist only to satisfy `G2Request`'s type; they
 * carry `sessionId` values that literally say so, and this is a caveat about
 * an unused struct field, not a fake of G1/G2 behavior -- that behavior is
 * 100% real SQL either way. Committed-F's six personas
 * (admin/complianceOfficer/relationshipManager/viewer/effectiveRole/
 * secondFirm) and Lane 2's outer concurrencyA/concurrencyB personas are
 * separate, non-overlapping identity tracks by pre-existing design (each
 * `ReviewedLane2Runtime.createCommittedFPlan` call builds its own
 * self-contained `CommittedFManifest`), so `manifest.users.concurrencyA/B`
 * is simply the least-arbitrary real identifier available to populate an
 * otherwise-unused struct field.
 */
import type { BoundedCommittedConcurrencyPlan } from "./stages";
import type { FixtureManifest } from "./types";
import type { BehavioralSession, G2Request } from "./scenario-executor";
import type { Task57LifecycleAdapters } from "./task67-lifecycle-orchestrator";
import type { Task57LifecycleWiring } from "./runtime-factory";
import {
  createR2LiveCommittedFAdapters,
  type R2LiveActivationConfiguration,
} from "./r2-live-composition";
import {
  createR2LiveAccessRevocationTransport,
  createR2LiveRetainedEvidenceReader,
} from "./r2-live-access-revocation-transport";
import { createAccessTokenRegistry, type AccessTokenRegistry } from "./access-token-registry";
import type { AccessRevocationOwnershipTarget } from "./task67-access-revocation-contract";

export interface R2LiveTask57Composition {
  readonly lifecycleAdapters: Task57LifecycleAdapters;
  readonly tokenRegistry: AccessTokenRegistry;
}

function unusedPlaceholderSession(
  manifest: FixtureManifest,
  slot: "concurrencyA" | "concurrencyB",
): BehavioralSession {
  return Object.freeze({
    userId: manifest.users[slot],
    persona: slot,
    marker: manifest.marker,
    clientKind: "user-session" as const,
    aal: "aal2" as const,
    sessionId: `unused-g2-request-field:${manifest.runId}:${slot}`,
    origin: "post-mfa" as const,
    capability: Object.freeze({
      kind: "user-session-capability" as const,
      capabilityId: `unused-g2-request-field:${manifest.runId}:${slot}`,
      subjectUserId: manifest.users[slot],
      assuranceAtAuthentication: "aal2" as const,
      source: "post-mfa-verification" as const,
    }),
  });
}

/**
 * Builds the one `Task57LifecycleWiring` value this composition exposes.
 * `configuration.onAccessTokenCaptured`, if the caller already set one, is
 * intentionally overridden here -- this function owns the registry and is
 * the single reviewed consumer of captured tokens for this lifecycle.
 */
export function createR2LiveTask57Adapters(
  configuration: R2LiveActivationConfiguration,
): R2LiveTask57Composition {
  const tokenRegistry = createAccessTokenRegistry();
  const committedF = createR2LiveCommittedFAdapters({
    ...configuration,
    onAccessTokenCaptured: (entry) => tokenRegistry.capture(entry),
  });

  const revocationConfiguration = {
    fetchImpl: configuration.fetchImpl,
    projectUrl: configuration.projectUrl,
    secretKey: configuration.secretKey,
    resolveAccessToken: (request: AccessRevocationOwnershipTarget) => tokenRegistry.resolve(request),
  };
  const rawAccessRevocation = createR2LiveAccessRevocationTransport(revocationConfiguration);
  const retainedEvidence = createR2LiveRetainedEvidenceReader(revocationConfiguration);

  // Composition-level wrap only: clears the registry entry for this
  // actualUserId once GoTrue confirms the session is genuinely revoked
  // (revokeSyntheticUserSessions already re-probes with the stale token
  // before resolving), so a later resolve() for the same identity fails
  // closed instead of returning a token from a session that no longer
  // exists. r2-live-access-revocation-transport.ts itself is unmodified.
  const accessRevocation = Object.freeze({
    ...rawAccessRevocation,
    async revokeSyntheticUserSessions(request: AccessRevocationOwnershipTarget) {
      const outcome = await rawAccessRevocation.revokeSyntheticUserSessions(request);
      tokenRegistry.clear(request.actualUserId);
      return outcome;
    },
  });

  const lifecycleAdapters: Task57LifecycleAdapters = Object.freeze({
    execution: committedF.executionAdapter,
    gIoAdapter: committedF.gIoAdapter,
    bindGManifest: committedF.bindGManifest,
    accessRevocation,
    retainedEvidence,
  });

  return { lifecycleAdapters, tokenRegistry };
}

export function buildR2LiveTask57G2Request(
  lane2Plan: BoundedCommittedConcurrencyPlan,
  manifest: FixtureManifest,
): G2Request {
  return Object.freeze({
    plan: lane2Plan,
    sessionA: unusedPlaceholderSession(manifest, "concurrencyA"),
    sessionB: unusedPlaceholderSession(manifest, "concurrencyB"),
    marker: manifest.marker,
  });
}

export function createR2LiveTask57LifecycleWiring(
  configuration: R2LiveActivationConfiguration,
): Task57LifecycleWiring {
  const { lifecycleAdapters } = createR2LiveTask57Adapters(configuration);
  return Object.freeze({
    adapters: lifecycleAdapters,
    buildG2Request: buildR2LiveTask57G2Request,
  });
}
