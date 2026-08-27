/**
 * Task #67 — access-revocation closure contract.
 *
 * Frozen governance source: Task #66's four artifacts (identity retention
 * decision, Auth/MFA closure contract, retained-identity manifest contract,
 * Task #57 contract delta -- see phase3e2_task66_*.txt at the repo root).
 * This file turns that governance decision into the narrow types and
 * validator Task #67's lifecycle orchestrator uses; it makes no new policy
 * decisions of its own.
 *
 * Closure semantics (restated here only for the type layer):
 *   - A synthetic persona with NO retained audit_events/security_events
 *     reference keeps the original Task #57 behavior: hard delete via the
 *     existing, untouched `closeAuthUser`/`deleteOwnedSyntheticUser` path.
 *   - A synthetic persona WITH a retained audit_events/security_events
 *     reference is never hard-deleted. It is access-revoked instead, in the
 *     frozen order from phase3e2_task66_auth_mfa_closure_contract.txt, as
 *     extended by Task #76:
 *       1. remove its MFA (TOTP) factor(s)
 *       2. revoke its session(s) (global sign-out), then re-probe the SAME
 *          stale access token and require it to be denied
 *       3. ban future sign-in (Auth-level ban/disable)
 *       4. independently prove future sign-in is actually denied: attempt a
 *          NEW password sign-in with the exact same current-run synthetic
 *          identity/credential and require no session/access token/refresh
 *          token to be issued (Task #76 -- closes the Task #75 finding that
 *          a `banned_until` confirmation alone is not behavioral proof)
 *       5. deactivate its `profiles` row (`is_active = false`)
 *     The Auth user and its profile row continue to exist, so the
 *     NO ACTION FK from audit_events/security_events never breaks -- this is
 *     the actual fix for the Task #57 FK-cascade blocker, not merely a
 *     policy label.
 */
import type { CommittedFPersona } from "./committed-f-contract";

export interface RetainedIdentityRecord {
  readonly persona: CommittedFPersona;
  readonly actualUserId: string;
  readonly marker: string;
  readonly referencingEventIds: readonly string[];
  readonly classification: "C";
}

export type AccessRevocationAction = "hard-deleted" | "access-revoked";

export interface AccessRevocationClosureReceipt {
  readonly persona: CommittedFPersona;
  readonly actualUserId: string;
  readonly ownershipVerified: true;
  readonly action: AccessRevocationAction;
  readonly mfaFactorsRemoved?: readonly string[];
  readonly sessionsRevoked?: true;
  readonly banned?: true;
  readonly futureSignInDenied?: true;
  readonly profileDeactivated?: true;
  readonly hardDeleted?: true;
}

/**
 * Narrow, additive transport ports for the five frozen access-revocation
 * mechanisms (four from Task #66/#67, plus the Task #76 future-sign-in
 * denial proof). Deliberately separate from `R2AdminAuthTransport`
 * (r2-concrete-production-adapter.ts) rather than adding required methods to
 * it: `R2AdminAuthTransport` is implemented by nine existing production and
 * test files, none of which need to change for Task #67. Every method takes
 * only the same ownership triple (`actualUserId`/`marker`/`persona`) that
 * `deleteOwnedSyntheticUser` already uses, so a concrete implementation can
 * perform the same ownership re-check discipline before mutating anything.
 */
export interface AccessRevocationOwnershipTarget {
  readonly actualUserId: string;
  readonly marker: string;
  readonly persona: CommittedFPersona;
  readonly email?: string;
}

export interface R2AccessRevocationTransport {
  removeSyntheticMfaFactors(request: AccessRevocationOwnershipTarget): Promise<{ readonly factorsRemoved: readonly string[] }>;
  revokeSyntheticUserSessions(request: AccessRevocationOwnershipTarget): Promise<{ readonly revoked: true }>;
  banSyntheticUser(request: AccessRevocationOwnershipTarget): Promise<{ readonly banned: true }>;
  /**
   * Task #76: independently proves the ban actually denies a NEW sign-in,
   * rather than only trusting GoTrue's `banned_until` acceptance response.
   * Implementations must attempt a real password sign-in with the exact
   * same current-run synthetic identity/credential used to create the user
   * and require that no session/access token/refresh token is issued.
   * Requires `request.email` (the synthetic identity's own email); throws
   * if it is missing.
   */
  verifyFutureSignInDenied(request: AccessRevocationOwnershipTarget): Promise<{ readonly denied: true }>;
  deactivateSyntheticProfile(request: AccessRevocationOwnershipTarget): Promise<{ readonly deactivated: true }>;
}

/**
 * Reads whether a persona's synthetic Auth user is still referenced by any
 * retained (immutable) audit_events/security_events row. This is the only
 * signal that decides hard-delete vs. access-revocation for that persona,
 * and it is deliberately read AFTER G1/G2 have run, since G1/G2 can add new
 * references to the same personas.
 */
export interface R2RetainedEvidenceReader {
  readRetainedEvidence(request: AccessRevocationOwnershipTarget): Promise<{
    readonly hasRetainedEvidence: boolean;
    readonly referencingEventIds: readonly string[];
  }>;
}

function fail(message: string): never {
  throw new Error(message);
}

/**
 * Validates one closure receipt against Task #66's frozen semantics: a
 * Class-C (evidence-referenced) persona must be access-revoked with all
 * four mechanisms proven and must never carry `hardDeleted`; any other
 * persona must be hard-deleted and must never carry a revocation field.
 * `retained` must be the exact retained-identity record for this persona
 * (or `undefined` if none was produced), never inferred from the receipt
 * itself -- the receipt is what is being checked, not the source of truth.
 */
export function assertAccessRevocationClosureReceipt(
  target: { readonly persona: CommittedFPersona; readonly actualUserId: string },
  retained: RetainedIdentityRecord | undefined,
  receipt: AccessRevocationClosureReceipt | undefined,
): void {
  if (!receipt || receipt.persona !== target.persona || receipt.actualUserId !== target.actualUserId) {
    fail(`access-revocation closure receipt is missing or mistargeted for ${target.persona}.`);
  }
  if (receipt.ownershipVerified !== true) {
    fail(`access-revocation closure receipt for ${target.persona} lacks ownership verification.`);
  }
  if (retained) {
    if (retained.persona !== target.persona || retained.actualUserId !== target.actualUserId) {
      fail(`retained-identity record does not match the closure target for ${target.persona}.`);
    }
    if (
      receipt.action !== "access-revoked"
      || !Array.isArray(receipt.mfaFactorsRemoved)
      || receipt.sessionsRevoked !== true
      || receipt.banned !== true
      || receipt.futureSignInDenied !== true
      || receipt.profileDeactivated !== true
      || receipt.hardDeleted !== undefined
    ) {
      fail(`persona ${target.persona} has retained evidence and must be fully access-revoked, not hard-deleted.`);
    }
  } else {
    if (
      receipt.action !== "hard-deleted"
      || receipt.hardDeleted !== true
      || receipt.mfaFactorsRemoved !== undefined
      || receipt.sessionsRevoked !== undefined
      || receipt.banned !== undefined
      || receipt.futureSignInDenied !== undefined
      || receipt.profileDeactivated !== undefined
    ) {
      fail(`persona ${target.persona} has no retained evidence and must be hard-deleted, not access-revoked.`);
    }
  }
}
