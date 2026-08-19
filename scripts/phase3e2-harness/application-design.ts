import { MIGRATION_023_SHA256 } from "./types";
import type { RollbackPreflightResult } from "./stages";

export const APPLICATION_RULES = [
  "Use a new psql process with ON_ERROR_STOP=1.",
  "Pass PHASE3E2_DATABASE_URL only through process environment; never echo it.",
  "Preserve Migration 023's BEGIN/COMMIT wrapper; do not wrap it in another transaction.",
  "Capture stdout/stderr only through a credential and token redactor.",
  "After a successful COMMIT, make the migration file read-only in process policy and never generate Migration 024.",
  "A psql non-zero exit is a terminal applied-or-not-applied investigation point; do not retry blindly.",
] as const;

export interface ApplicationPlan {
  readonly migrationPath: "supabase/migrations/023_phase3e2_case_mutation_hardening.sql";
  readonly expectedSha256: string;
  readonly redactedTranscriptArtifact: "phase3e2_023_apply_transcript_redacted.txt";
}

export const APPLICATION_PLAN: ApplicationPlan = {
  migrationPath: "supabase/migrations/023_phase3e2_case_mutation_hardening.sql",
  expectedSha256: MIGRATION_023_SHA256,
  redactedTranscriptArtifact: "phase3e2_023_apply_transcript_redacted.txt",
};

export interface RollbackIsolatedLaneContract {
  readonly lane: "rollback-isolated";
  readonly preflight: RollbackPreflightResult;
  readonly liveActionPermitted: boolean;
  readonly hardStopReason: string | undefined;
}

/**
 * This is an in-memory policy decision only. It neither calls PostgREST nor
 * performs SQL. Future runners must obtain the preflight result separately.
 */
export function buildRollbackIsolatedLaneContract(
  preflight: RollbackPreflightResult,
): RollbackIsolatedLaneContract {
  const liveActionPermitted =
    preflight.support === "SUPPORTED" && preflight.preferenceApplied === "tx=rollback";
  return {
    lane: "rollback-isolated",
    preflight,
    liveActionPermitted,
    hardStopReason: liveActionPermitted
      ? undefined
      : "Rollback support is unverified; Preference-Applied: tx=rollback is required.",
  };
}