import { MIGRATION_023_SHA256 } from "./types";
import type { RollbackPreflightResult } from "./stages";

export const PREAPPLY_GATES = [
  "Migration 023 SHA-256, exact byte count, line count, one BEGIN, one COMMIT, and final executable COMMIT match the review baseline.",
  "Migration 024 is absent.",
  "Live catalog confirms cases_aal2 and fn_create_case are absent.",
  "Live Section 6E definitions do not contain fn_profile_has_effective_role.",
  "Every manifest UUID is absent before provisioning and every test marker is unique.",
  "All required synthetic personas have both fresh AAL1 and fresh verified AAL2 sessions in memory.",
  "No selected fixture is a pre-existing, non-marker row.",
] as const;

export interface PreapplyResult {
  readonly migrationSha256: string;
  readonly passed: readonly string[];
  readonly failed: readonly string[];
}

export function newPreapplyResult(): PreapplyResult {
  return {
    migrationSha256: MIGRATION_023_SHA256,
    passed: [],
    failed: [],
  };
}

/**
 * This evaluates a future, separately authorized PostgREST preflight response.
 * It performs no request itself and does not infer support from a status code.
 */
export function evaluateRollbackPreflight(preferenceApplied: string | undefined): RollbackPreflightResult {
  if (preferenceApplied === "tx=rollback") {
    return { support: "SUPPORTED", preferenceApplied };
  }
  return {
    support: preferenceApplied ? "UNSUPPORTED" : "UNKNOWN",
    preferenceApplied,
  };
}