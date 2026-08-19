import type { FixtureManifest } from "./types";
import { assertManifestIsTestScoped } from "./safety";

export const CLEANUP_RULES = [
  "Delete only committed fixture rows whose primary keys equal manifest UUIDs and whose textual marker equals the manifest marker.",
  "Never use a wildcard marker search, a broad date range, a non-test firm, or a blank run ID.",
  "Do not delete or mutate audit_events or security_events. Audit-producing behavior must instead be rolled back.",
  "Delete in reverse foreign-key order and run zero-residue checks after each group.",
  "Delete synthetic Auth users last; their profile rows must already be absent.",
  "If an immutable audit/security row has been committed, stop: zero-residue cleanup is not satisfiable under the current policy.",
] as const;

export const CLEANUP_ORDER = [
  "rollback all open behavioral and concurrency transactions",
  "synthetic CPI evidence links, responses, decision makers, and assessments",
  "synthetic PI/KYC evidence and extraction-derived rows only where explicitly permitted",
  "synthetic documents and extraction fields only where dependency checks prove safe",
  "synthetic cases, funds, profile additional roles, profiles, and firms",
  "synthetic Auth users",
  "read-only zero-residue verification using exact manifest UUIDs",
] as const;

export function buildZeroResidueChecks(manifest: FixtureManifest): readonly string[] {
  assertManifestIsTestScoped(manifest);
  return [
    `no rows remain for each exact fixture UUID in ${manifest.marker}`,
    `no synthetic Auth user remains with phase3e2_marker=${manifest.marker}`,
    "no committed audit_events or security_events were created by the run",
    "baseline aggregate counts are unchanged for every mutable fixture table",
  ];
}