import { MIGRATION_023_SHA256 } from "./types";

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