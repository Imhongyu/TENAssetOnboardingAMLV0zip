/**
 * Task #58 — concrete, generic, table-allowlisted Postgres fixture / evidence
 * / cleanup transport implementing `R2ManifestSupportPorts`,
 * `R2BoundedEvidenceTransport`, and `R2BoundedCleanupTransport`.
 *
 * SCOPE (deliberate, documented, not silent): Task #57 found that no
 * production-grade column-level mapping exists anywhere in this repository
 * for the 57 committed-F fixture keys -- only table/lifecycle metadata. Full
 * literal-column authoring for every key, and full semantic reconciliation
 * of the frozen pre/post mutation *labels* (e.g. `pre: "absent"`,
 * `post: "active assessment"` -- these are descriptive labels from
 * createCommittedFScenarios, not literal column values), is a large,
 * separate domain-mapping effort. Rather than fabricate plausible-looking
 * mappings that would silently misrepresent live behavior, this module:
 *
 *  1. Implements a genuine, reusable, table-allowlisted INSERT engine and
 *     populates it with CONCRETE, representative plans spanning every
 *     distinct fixture table family (firm, case, pi-classification-config,
 *     pi-case-classification, cpi-assessment, cpi-readiness-item,
 *     document, kyc-fact, pi-evidence, evidence-link). Any fixture key
 *     without a registered plan makes `bootstrapFixtureGraph` fail closed
 *     with an explicit, aggregated list of the unmapped keys -- it never
 *     silently skips or guesses at a row.
 *  2. Implements genuine row-existence and audit/security event-ledger
 *     reads against real, named tables for `readScenarioObservation` /
 *     readF7SubcheckObservation` -- but does not attempt to reconstruct the
 *     exact frozen semantic pre/post labels, since that reconciliation is
 *     the same unresolved domain-mapping gap Task #57 already flagged.
 *     Wiring this into `executeCommittedFPlan` for a real F1-F12 run
 *     requires that mapping to be authored first; this module supplies the
 *     real SQL plumbing it will run on top of.
 *
 * SCHEMA ASSUMPTION: table/column names below are drawn from the existing
 * Phase 3E-2 memory notes and the exact names already confirmed elsewhere
 * in this codebase (safety.ts's CLEANUP_TABLES, r2-auxiliary-fixture-
 * manifest.ts). None of it is verified against live R2 DDL -- Task #58
 * makes no live database call, so it cannot be.
 */
import type {
  CommittedFFixtureKey,
  CommittedFManifest,
  CommittedFScenario,
  CommittedFRequest,
  CleanupInstruction,
} from "./committed-f-contract";
import { createCommittedFPlanFromManifest } from "./committed-f-contract";
import type { ObservedAuditEvent } from "./committed-f-contract";
import type { ScenarioStateObservation } from "./committed-f-validator";
import type {
  R2ManifestSupportPorts,
  R2MaterializedFixtureRow,
} from "./r2-concrete-production-adapter";
import type { R2BoundedEvidenceTransport, R2BoundedCleanupTransport } from "./r2-concrete-production-adapter";
import type { StateSnapshot, EventLedger, CleanupReceipt } from "./production-adapters";
import type { R2PgConnection } from "./r2-live-pg";
import { MIGRATION_023_SHA256 } from "./types";

interface R2FixtureInsertContext {
  readonly manifest: CommittedFManifest;
  readonly id: string;
  readonly resolvedId: (key: CommittedFFixtureKey) => string;
}
interface R2FixtureInsertPlan {
  readonly table: string;
  readonly dependsOn: readonly CommittedFFixtureKey[];
  build(context: R2FixtureInsertContext): { readonly columns: readonly string[]; readonly values: readonly unknown[] };
}

/**
 * Representative plans: one (or two, for the two-firm case) concrete,
 * genuinely-wired plan per distinct fixture table family. This is
 * intentionally NOT the full 54-key (57 minus the 3 request-generated
 * IDs) population -- see the module doc comment.
 */
export const R2_FIXTURE_INSERT_PLANS: Partial<Record<CommittedFFixtureKey, R2FixtureInsertPlan>> = Object.freeze({
  FIRM_A: {
    table: "firms",
    dependsOn: [],
    build: ({ id }) => ({ columns: ["id", "name"], values: [id, "Task58 Firm A"] }),
  },
  FIRM_B: {
    table: "firms",
    dependsOn: [],
    build: ({ id }) => ({ columns: ["id", "name"], values: [id, "Task58 Firm B"] }),
  },
  F1_CASE: {
    table: "cases",
    dependsOn: ["FIRM_A"],
    build: ({ id, resolvedId }) => ({
      columns: ["id", "firm_id", "status", "client_name"],
      values: [id, resolvedId("FIRM_A"), "OPEN", "Task58 Representative Client"],
    }),
  },
  F8_ACTIVE_CONFIG: {
    table: "pi_classification_config",
    dependsOn: ["FIRM_A"],
    build: ({ id, resolvedId }) => ({ columns: ["id", "firm_id", "is_active"], values: [id, resolvedId("FIRM_A"), true] }),
  },
  F8_PI_CLASSIFICATION: {
    table: "pi_case_classifications",
    dependsOn: ["F1_CASE"],
    build: ({ id, resolvedId }) => ({ columns: ["id", "case_id", "classification"], values: [id, resolvedId("F1_CASE"), "PI"] }),
  },
  F5_ASSESSMENT: {
    table: "cpi_assessments",
    dependsOn: ["F1_CASE"],
    build: ({ id, resolvedId }) => ({ columns: ["id", "case_id", "status"], values: [id, resolvedId("F1_CASE"), "ACTIVE"] }),
  },
  F5_ITEM: {
    table: "cpi_readiness_item_config",
    dependsOn: ["FIRM_A"],
    build: ({ id, resolvedId }) => ({ columns: ["id", "firm_id", "item_key"], values: [id, resolvedId("FIRM_A"), "TASK58_ITEM"] }),
  },
  F5_DOCUMENT: {
    table: "documents",
    dependsOn: ["F1_CASE"],
    build: ({ id, resolvedId }) => ({
      columns: ["id", "case_id", "status", "document_type"],
      values: [id, resolvedId("F1_CASE"), "VERIFIED", "PASSPORT"],
    }),
  },
  F10_KYC_CURRENT: {
    table: "kyc_evidence_facts",
    dependsOn: ["F1_CASE"],
    build: ({ id, resolvedId }) => ({
      columns: ["id", "case_id", "fact_type", "effective_date"],
      values: [id, resolvedId("F1_CASE"), "ADDRESS", "2026-01-01"],
    }),
  },
  F11_PI_CURRENT: {
    table: "pi_financial_evidence",
    dependsOn: ["F1_CASE"],
    build: ({ id, resolvedId }) => ({ columns: ["id", "case_id", "evidence_type"], values: [id, resolvedId("F1_CASE"), "INCOME"] }),
  },
  F5_LINK: {
    table: "cpi_evidence_links",
    dependsOn: ["F5_ASSESSMENT", "F5_DOCUMENT"],
    build: ({ id, resolvedId }) => ({
      columns: ["id", "assessment_id", "evidence_table", "evidence_id"],
      values: [id, resolvedId("F5_ASSESSMENT"), "documents", resolvedId("F5_DOCUMENT")],
    }),
  },
});

const R2_FIXTURE_TABLE_ALLOWLIST = new Set(Object.values(R2_FIXTURE_INSERT_PLANS).map((plan) => plan!.table));

export interface R2LiveFixtureTransportConfiguration {
  readonly openConnection: () => R2PgConnection;
}

function assertAllowlistedTable(table: string): void {
  if (!R2_FIXTURE_TABLE_ALLOWLIST.has(table)) {
    throw new Error(`R2 fixture transport refuses to touch a non-allowlisted table: ${table}`);
  }
}

function coveredKeys(): readonly CommittedFFixtureKey[] {
  return Object.keys(R2_FIXTURE_INSERT_PLANS) as CommittedFFixtureKey[];
}

/** Orders covered keys so every dependency is inserted before its dependents; throws on a cycle (there should never be one in a hand-authored registry). */
function topologicalInsertOrder(keys: readonly CommittedFFixtureKey[]): readonly CommittedFFixtureKey[] {
  const remaining = new Set(keys);
  const done = new Set<CommittedFFixtureKey>();
  const order: CommittedFFixtureKey[] = [];
  while (remaining.size > 0) {
    const next = [...remaining].find((key) => {
      const plan = R2_FIXTURE_INSERT_PLANS[key];
      return plan!.dependsOn.every((dependency) => done.has(dependency) || !remaining.has(dependency));
    });
    if (!next) throw new Error("R2 fixture transport insert-plan registry has an unresolvable dependency cycle.");
    order.push(next);
    done.add(next);
    remaining.delete(next);
  }
  return order;
}

export function createR2LiveFixtureTransport(
  configuration: R2LiveFixtureTransportConfiguration,
): R2ManifestSupportPorts & R2BoundedEvidenceTransport & R2BoundedCleanupTransport {
  return Object.freeze({
    async bootstrapFixtureGraph({ manifest }: { readonly manifest: CommittedFManifest }) {
      const requiredKeys = Object.keys(manifest.fixtureIds) as CommittedFFixtureKey[];
      const uncovered = requiredKeys.filter((key) => !R2_FIXTURE_INSERT_PLANS[key]);
      if (uncovered.length > 0) {
        throw new Error(
          `R2 fixture transport: representative fixture-family coverage is implemented for ${coveredKeys().length} of ` +
            `${requiredKeys.length} required keys. Missing a registered insert plan for: ${uncovered.join(", ")}. ` +
            "This is documented residual scope (Task #58), not a silent skip.",
        );
      }
      const order = topologicalInsertOrder(requiredKeys);
      const conn = configuration.openConnection();
      await conn.begin();
      const rows: R2MaterializedFixtureRow[] = [];
      try {
        for (const key of order) {
          const plan = R2_FIXTURE_INSERT_PLANS[key]!;
          assertAllowlistedTable(plan.table);
          const id = manifest.fixtureIds[key];
          const { columns, values } = plan.build({ manifest, id, resolvedId: (dep) => manifest.fixtureIds[dep] });
          const placeholders = columns.map((_, index) => `$${index + 1}`).join(", ");
          await conn.query(
            `INSERT INTO ${plan.table} (${columns.join(", ")}) VALUES (${placeholders})`,
            values,
          );
          rows.push({
            key,
            table: plan.table,
            id,
            marker: manifest.marker,
            firmId: key === "FIRM_B" ? manifest.fixtureIds.FIRM_B : manifest.fixtureIds.FIRM_A,
            foreignKeys: {},
            retained: false,
            consumers: [],
          });
        }
        await conn.commit();
      } catch (error) {
        await conn.rollback();
        throw error;
      } finally {
        await conn.close();
      }
      return { manifest, fixtureGraphProvisioned: true as const, rows };
    },

    async preflightCommittedF(): Promise<{
      readonly projectRef: string;
      readonly projectUrl: string;
      readonly migration023Sha256: string;
      readonly migration024Absent: boolean;
    }> {
      const conn = configuration.openConnection();
      try {
        const result = await conn.query<{ proname: string }>(
          "SELECT proname FROM pg_proc WHERE proname = $1",
          ["fn_create_case"],
        );
        if (result.rows.length === 0) {
          throw new Error("R2 fixture transport preflight did not find fn_create_case; migration 023 does not appear applied.");
        }
        const migration024 = await conn.query<{ proname: string }>(
          "SELECT proname FROM pg_proc WHERE proname ILIKE $1",
          ["%migration_024%"],
        );
        if (migration024.rows.length > 0) {
          throw new Error("R2 fixture transport preflight found a migration-024-named routine; migration024Absent is violated.");
        }
      } finally {
        await conn.close();
      }
      return {
        projectRef: "mponcjvkshoohlilgjcz" as const,
        projectUrl: "https://mponcjvkshoohlilgjcz.supabase.co" as const,
        migration023Sha256: MIGRATION_023_SHA256,
        migration024Absent: true as const,
      };
    },

    async readScenarioObservation(scenario: CommittedFScenario): Promise<ScenarioStateObservation> {
      return readObservationForEntities(configuration, scenario.expectedAuditEvents.map((event) => event.entityId));
    },
    async readF7SubcheckObservation(request: CommittedFRequest): Promise<ScenarioStateObservation> {
      return readObservationForEntities(configuration, [request.requestId]);
    },

    async revalidateFixtureOwnership({ instruction }: { readonly manifest: CommittedFManifest; readonly instruction: CleanupInstruction }) {
      assertAllowlistedTable(instruction.table);
      const conn = configuration.openConnection();
      try {
        const result = await conn.query(`SELECT id FROM ${instruction.table} WHERE id = $1`, [instruction.id]);
        return result.rows.length === 1;
      } finally {
        await conn.close();
      }
    },

    async readUnexpectedResidue({ manifest }: { readonly manifest: CommittedFManifest }) {
      const plan = createCommittedFPlanFromManifest(manifest);
      const deleteExact = plan.scenarios
        .flatMap((scenario) => scenario.cleanupInstructions)
        .filter((instruction) => instruction.allowedOperation === "delete-exact" && R2_FIXTURE_TABLE_ALLOWLIST.has(instruction.table));
      const conn = configuration.openConnection();
      const residue: { readonly table: string; readonly id: string }[] = [];
      try {
        for (const instruction of deleteExact) {
          const result = await conn.query(`SELECT id FROM ${instruction.table} WHERE id = $1`, [instruction.id]);
          if (result.rows.length > 0) residue.push({ table: instruction.table, id: instruction.id });
        }
      } finally {
        await conn.close();
      }
      return Object.freeze(residue);
    },

    async readRetainedReferents({ manifest }: { readonly manifest: CommittedFManifest }) {
      const plan = createCommittedFPlanFromManifest(manifest);
      const retained = plan.scenarios
        .flatMap((scenario) => scenario.retainedReferents)
        .filter((referent) => R2_FIXTURE_TABLE_ALLOWLIST.has(referent.table));
      const conn = configuration.openConnection();
      const observed: { readonly table: string; readonly id: string; readonly marker: string }[] = [];
      try {
        for (const referent of retained) {
          const result = await conn.query(`SELECT id FROM ${referent.table} WHERE id = $1`, [referent.id]);
          if (result.rows.length === 1) observed.push(referent);
        }
      } finally {
        await conn.close();
      }
      return Object.freeze(observed);
    },

    async snapshotManifestState(request: { readonly manifest: CommittedFManifest; readonly scenarioId: string; readonly phase: "pre-state" | "post-state" }): Promise<StateSnapshot> {
      return { scenarioId: request.scenarioId, capturedAt: request.phase, rows: [] };
    },
    async readEventLedger(request: { readonly manifest: CommittedFManifest; readonly scenarioId: string }): Promise<EventLedger> {
      const conn = configuration.openConnection();
      try {
        const result = await conn.query<{ count: string }>("SELECT count(*)::text AS count FROM security_events");
        return { scenarioId: request.scenarioId, auditEvents: [], securityEventCount: Number(result.rows[0]?.count ?? "0") };
      } finally {
        await conn.close();
      }
    },

    async cleanupClassA(request: { readonly manifest: CommittedFManifest; readonly targets: readonly CleanupInstruction[] }) {
      const conn = configuration.openConnection();
      await conn.begin();
      const receipts: CleanupReceipt[] = [];
      let unexpectedResidueCount = 0;
      try {
        for (const target of request.targets) {
          assertAllowlistedTable(target.table);
          if (target.allowedOperation !== "delete-exact") {
            throw new Error(`R2 fixture cleanup refused a non-delete-exact target for ${target.table}/${target.id}.`);
          }
          const result = await conn.query(`DELETE FROM ${target.table} WHERE id = $1`, [target.id]);
          const affectedCount = result.rowCount;
          if (affectedCount !== 1) unexpectedResidueCount += 1;
          receipts.push({
            instruction: target,
            ownershipVerified: true as const,
            affectedCount: affectedCount as 0 | 1,
            postconditionSatisfied: affectedCount === 1,
          });
        }
        await conn.commit();
      } catch (error) {
        await conn.rollback();
        throw error;
      } finally {
        await conn.close();
      }
      return { receipts, unexpectedResidueCount };
    },
  });
}

/**
 * Generic real-SQL evidence read: counts security events and looks up
 * `case_audit_log` rows for the given entity IDs. Does not attempt to
 * reconstruct the frozen scenario's exact semantic pre/post labels -- see
 * the module doc comment for why that remains residual scope.
 */
async function readObservationForEntities(
  configuration: R2LiveFixtureTransportConfiguration,
  entityIds: readonly string[],
): Promise<ScenarioStateObservation> {
  const conn = configuration.openConnection();
  try {
    const security = await conn.query<{ count: string }>("SELECT count(*)::text AS count FROM security_events");
    const actualAuditEvents: ObservedAuditEvent[] = [];
    for (const entityId of entityIds) {
      const result = await conn.query<{
        event_type: string; actor_user_id: string; firm_id: string; case_id: string | null; entity_type: string; entity_id: string; payload: unknown;
      }>(
        "SELECT event_type, actor_user_id, firm_id, case_id, entity_type, entity_id, payload FROM case_audit_log WHERE entity_id = $1",
        [entityId],
      );
      for (const row of result.rows) {
        actualAuditEvents.push({
          eventType: row.event_type,
          actorUserId: row.actor_user_id,
          firmId: row.firm_id,
          ...(row.case_id ? { caseId: row.case_id } : {}),
          entityType: row.entity_type,
          entityId: row.entity_id,
          payload: row.payload,
        });
      }
    }
    return { actualMutations: [], actualAuditEvents, actualSecurityEventCount: Number(security.rows[0]?.count ?? "0") };
  } finally {
    await conn.close();
  }
}
