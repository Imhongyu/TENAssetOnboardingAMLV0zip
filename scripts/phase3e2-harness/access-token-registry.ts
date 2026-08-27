/**
 * Task #69 — narrow, runtime-owned access-token continuity registry.
 *
 * Repairs the second Task #68 defect: `resolveAccessToken` (required by
 * r2-live-access-revocation-transport.ts's `revokeSyntheticUserSessions`)
 * had zero real callers, because nothing in the production composition ever
 * captured a persona's real GoTrue access token at sign-in.
 *
 * This registry is the ONLY place a captured token is held. It is:
 *   - in-memory only, for the lifetime of one composition object -- never
 *     persisted, never logged, never included in any receipt/result;
 *   - additive: `createR2ConcreteProductionAdapterBundle`'s existing
 *     `sessionTokens` map (private to that closure) is unchanged in shape;
 *     an optional `onAccessTokenCaptured` hook fires at the same two sites
 *     that already populate it (see r2-concrete-production-adapter.ts);
 *   - fail-closed on resolution: `resolve()` never returns a best-guess
 *     token. Every rejection reason below is a distinct thrown message so
 *     callers/tests can assert on the exact failure mode.
 *
 * Capture is append-only (not upsert) so the AAL1 sign-in capture and the
 * AAL2 upgrade capture for the same session can coexist. The concrete R2
 * bundle deliberately carries the *same* token value forward from AAL1 to
 * AAL2 (GoTrue does not rotate the token on `verifyTotp` in this adapter),
 * so two captures for one identity are never spuriously "ambiguous" -- only
 * genuinely different token values trigger the ambiguity failure below.
 */
import type { CommittedFPersona } from "./committed-f-contract";

export interface CapturedAccessTokenEntry {
  readonly actualUserId: string;
  readonly persona: CommittedFPersona;
  readonly marker: string;
  readonly email: string;
  readonly accessToken: string;
}

/**
 * Matches (a superset of) task67-access-revocation-contract.ts's
 * `AccessRevocationOwnershipTarget` structurally, without importing it, so
 * this module has no dependency on the access-revocation contract shape.
 */
export interface AccessTokenResolutionRequest {
  readonly actualUserId: string;
  readonly persona: CommittedFPersona;
  readonly marker: string;
  readonly email?: string;
}

export interface AccessTokenRegistry {
  capture(entry: CapturedAccessTokenEntry): void;
  resolve(request: AccessTokenResolutionRequest): string;
  clear(actualUserId: string): void;
}

function fail(message: string): never {
  throw new Error(`R2 access-token registry: ${message}`);
}

export function createAccessTokenRegistry(): AccessTokenRegistry {
  let entries: CapturedAccessTokenEntry[] = [];

  return Object.freeze({
    capture(entry: CapturedAccessTokenEntry): void {
      if (!entry.actualUserId || !entry.persona || !entry.marker || !entry.email || !entry.accessToken) {
        fail("capture requires a complete actualUserId/persona/marker/email/accessToken binding.");
      }
      entries.push(Object.freeze({ ...entry }));
    },

    resolve(request: AccessTokenResolutionRequest): string {
      if (!request.actualUserId || !request.persona || !request.marker) {
        fail("resolution requires actualUserId, persona, and marker.");
      }
      let candidates = entries.filter((entry) => entry.actualUserId === request.actualUserId);
      if (candidates.length === 0) {
        fail("no access token has been captured for this actualUserId.");
      }
      candidates = candidates.filter((entry) => entry.persona === request.persona);
      if (candidates.length === 0) {
        fail("captured access token belongs to a different persona than requested.");
      }
      candidates = candidates.filter((entry) => entry.marker === request.marker);
      if (candidates.length === 0) {
        fail("captured access token does not belong to the requested run marker.");
      }
      if (request.email !== undefined) {
        candidates = candidates.filter((entry) => entry.email === request.email);
        if (candidates.length === 0) {
          fail("captured access token does not match the requested synthetic email.");
        }
      }
      const distinctTokens = new Set(candidates.map((entry) => entry.accessToken));
      if (distinctTokens.size > 1) {
        fail("multiple ambiguous candidate access tokens were captured for this identity.");
      }
      return candidates[candidates.length - 1]!.accessToken;
    },

    clear(actualUserId: string): void {
      if (!actualUserId) fail("clear requires a non-empty actualUserId.");
      entries = entries.filter((entry) => entry.actualUserId !== actualUserId);
    },
  });
}
