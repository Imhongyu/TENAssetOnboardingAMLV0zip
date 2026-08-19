import type { FixtureKind, FixtureManifest } from "./types";
import {
  assertManifestIsTestScoped,
  createTypedCleanupTarget,
  generateCleanupOperation,
  type CleanupTable,
  type ParameterizedCleanupOperation,
} from "./safety";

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

const TABLE_BY_FIXTURE_KIND: Readonly<Record<FixtureKind, CleanupTable>> = {
  firm: "firms",
  fund: "funds",
  case: "cases",
  "questionnaire-version": "cpi_questionnaire_versions",
  "cpi-config": "cpi_readiness_item_config",
  "cpi-assessment": "cpi_assessments",
  document: "documents",
  "document-extraction": "document_extractions",
  "document-field": "document_extracted_fields",
  "kyc-fact": "kyc_evidence_facts",
  "pi-evidence": "pi_financial_evidence",
  "evidence-link": "cpi_evidence_links",
};

/**
 * Produces only non-executable, parameterized cleanup representations. A
 * future runner must stop until it has catalog-verified marker predicates for
 * every table; this prevents schema assumptions from becoming live DELETEs.
 */
export function buildTypedCleanupPlan(
  manifest: FixtureManifest,
): readonly ParameterizedCleanupOperation[] {
  assertManifestIsTestScoped(manifest);
  return Object.values(manifest.fixtureDescriptors)
    .filter((descriptor) => descriptor.removable && !descriptor.immutableEvidence)
    .sort((left, right) => left.cleanupPhase - right.cleanupPhase)
    .map((descriptor) =>
      generateCleanupOperation(
        createTypedCleanupTarget(manifest, TABLE_BY_FIXTURE_KIND[descriptor.kind], descriptor.key),
      ),
    );
}

export function buildZeroResidueChecks(manifest: FixtureManifest): readonly string[] {
  assertManifestIsTestScoped(manifest);
  return [
    `no rows remain for each exact fixture UUID in ${manifest.marker}`,
    `no synthetic Auth user remains with phase3e2_marker=${manifest.marker}`,
    "no committed audit_events or security_events were created by the run",
    "baseline aggregate counts are unchanged for every mutable fixture table",
  ];
}