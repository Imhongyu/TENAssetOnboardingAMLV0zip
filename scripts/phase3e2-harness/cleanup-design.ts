import type { FixtureKind, FixtureManifest } from "./types";
import {
  assertManifestIsTestScoped,
  createTypedCleanupTarget,
  generateCleanupOperation,
  type CleanupTable,
  type ParameterizedCleanupOperation,
} from "./safety";
import type { BoundedCommittedConcurrencyPlan, LaneFinalState } from "./stages";
import { assertLaneFinalState } from "./stages";

export const CLEANUP_RULES = [
  "Delete only committed fixture rows whose primary keys equal manifest UUIDs and whose textual marker equals the manifest marker.",
  "Never use a wildcard marker search, a broad date range, a non-test firm, or a blank run ID.",
  "Do not delete or mutate audit_events or security_events. Lane 1 audit-producing acceptance must roll back; Lane 2 may commit only its reviewed bounded mutation and retain only approved immutable evidence.",
  "Delete in reverse foreign-key order and run lane-aware final-state checks after each group.",
  "Before any synthetic cleanup, prove retained immutable evidence has no foreign-key reference to a synthetic profile, case, or firm. Then remove profile_additional_roles and dependent ordinary fixture rows; delete each exact ownership-proven synthetic Auth user, allow the confirmed cascade to remove its profile, and delete the now-unreferenced synthetic firm afterward.",
  "Lane 1 (rollback-isolated) must end with zero residue: no committed rows and no retained immutable evidence.",
  "Lane 2 (bounded committed concurrency) must end with zero residual business rows and exactly its declared, bounded, manifest-attributed immutable evidence. That evidence is retained, never deleted.",
] as const;

export const CLEANUP_ORDER = [
  "rollback all open behavioral and concurrency transactions",
  "synthetic CPI evidence links, responses, decision makers, and assessments",
  "synthetic PI/KYC evidence and extraction-derived rows only where explicitly permitted",
  "synthetic documents and extraction fields only where dependency checks prove safe",
  "synthetic cases, funds, and profile additional roles",
  "synthetic Auth users (checked ownership proof; profiles cascade)",
  "synthetic firms after their Auth/profile dependents are absent",
  "read-only lane-aware final-state verification using exact manifest UUIDs",
] as const;

/**
 * Repository-only dependencies that are deliberately recorded rather than
 * guessed. None of them may be resolved by inventing schema assumptions.
 */
export const UNRESOLVED_REPOSITORY_DEPENDENCIES = [
  "Migration 001 confirms profiles.id references auth.users.id ON DELETE CASCADE. Synthetic profiles are not independent fixture cleanup targets: after ordinary fixture rows and profile_additional_roles are removed, checked ownership-proven Auth deletion removes the matching profile.",
  "cpi_readiness_responses and cpi_decision_makers have no static fixtures: the acceptance matrix creates such rows only inside rollback-isolated transactions, so no committed cleanup target exists for them.",
  "No universal run-marker column exists across fixture tables; every cleanup operation stays non-executable until a future read-only catalog check supplies a table-specific ownership predicate.",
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
  "profile-role": "profile_additional_roles",
};

/**
 * Produces only non-executable, parameterized cleanup representations. A
 * future runner must stop until it has catalog-verified marker predicates for
 * every table; this prevents schema assumptions from becoming live DELETEs.
 * Immutable-evidence descriptors are structurally excluded and re-checked.
 */
export function buildTypedCleanupPlan(
  manifest: FixtureManifest,
): readonly ParameterizedCleanupOperation[] {
  assertManifestIsTestScoped(manifest);
  const plan = Object.values(manifest.fixtureDescriptors)
    .filter((descriptor) => descriptor.removable && !descriptor.immutableEvidence)
    .sort((left, right) => left.cleanupPhase - right.cleanupPhase)
    .map((descriptor) =>
      generateCleanupOperation(
        createTypedCleanupTarget(manifest, TABLE_BY_FIXTURE_KIND[descriptor.kind], descriptor.key),
      ),
    );
  for (const operation of plan) {
    const descriptor = manifest.fixtureDescriptors[operation.target.fixtureKey];
    if (descriptor.immutableEvidence) {
      throw new Error("A cleanup plan may never target immutable evidence.");
    }
  }
  return plan;
}

/**
 * Lane-aware final-state verification. It replaces the old unconditional
 * zero-residue rule: Lane 1 requires zero residue outright, while Lane 2
 * requires zero residual business rows plus exactly the declared bounded
 * immutable evidence, which is validated and retained — never deleted.
 */
export function verifyLaneFinalState(
  manifest: FixtureManifest,
  state: LaneFinalState,
  approvedPlan?: BoundedCommittedConcurrencyPlan,
): readonly string[] {
  assertLaneFinalState(manifest, state, approvedPlan);
  const shared = [
    `no rows remain for each exact fixture UUID in ${manifest.marker}`,
    `no synthetic Auth user or cascade-owned profile remains with phase3e2_marker=${manifest.marker}`,
    "baseline aggregate counts are unchanged for every mutable fixture table",
  ];
  if (state.lane === "rollback-isolated") {
    return [...shared, "no committed audit_events or security_events were created by the run"];
  }
  return [
    ...shared,
    "committed audit_events/security_events equal exactly the approved retained-evidence counts",
    "every retained event row is attributable to a declared manifest fixture UUID",
    "every retained event row has no synthetic profile, case, or firm foreign-key reference before synthetic cleanup",
    "no deletion was attempted against audit_events or security_events",
  ];
}
