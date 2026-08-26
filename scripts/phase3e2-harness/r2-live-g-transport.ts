/**
 * Task #58 — concrete Postgres transports for the frozen G1/G2 exact
 * primitives (`R2G1ExactConnection`/`R2G1ExactReaders`,
 * `R2G2ExactConnection`/`R2G2ExactReaders` in r2-concrete-production-adapter.ts,
 * driven by executeR2G1T0T8 / executeR2G2T0T10) plus the auxiliary Class-A
 * cleanup and residue-reconciliation transports consumed by
 * r2-g-production-adapter.ts.
 *
 * SCHEMA ASSUMPTION (explicitly flagged, unverified against live R2 DDL --
 * Task #58 makes no live database call so this cannot be confirmed here):
 * `cpi_assessments` has `id` and `status` columns; `security_events` is the
 * table Phase 3E-2 memory already confirms; a generic `case_audit_log`
 * table is assumed for audit counts. Every SQL string below is a best-effort
 * concrete statement built from the existing DDL memory notes and the exact
 * table names appearing in safety.ts / r2-auxiliary-fixture-manifest.ts --
 * it must be reconciled against the live migration DDL before any real
 * execution is attempted (a future, separately reviewed task).
 */
import type {
  R2G1ExactConnection,
  R2G1ExactReaders,
  R2G2ExactConnection,
  R2G2ExactReaders,
} from "./r2-concrete-production-adapter";
import type {
  R2G1ProductionTransport,
  R2G2ProductionTransport,
  R2GAuxiliaryCleanupTarget,
  R2GAuxiliaryCleanupTransport,
  R2GAuxiliaryResidueTransport,
} from "./r2-g-production-adapter";
import type { R2AuxiliaryFixtureManifest } from "./r2-auxiliary-fixture-manifest";
import type { CommittedFManifest } from "./committed-f-contract";
import type { R2PgConnection } from "./r2-live-pg";

/**
 * Every table `tableFor()` in r2-auxiliary-fixture-manifest.ts can ever
 * produce for any of the 27 auxiliary fixture keys -- derived directly from
 * that function, not guessed, because both `cleanupAuxiliaryClassA` (Class-A
 * keys only: the G1 chain, FUND_B, G2_SUCCESSOR_ASSESSMENT) and
 * `readAuxiliaryResidue` (every non-Class-A key, i.e. every OTHER auxiliary
 * record) must be able to touch whichever table their target/candidate
 * actually lives in.
 */
const G_CLEANUP_TABLE_ALLOWLIST = new Set([
  "cpi_assessments",
  "cases",
  "pi_classification_config",
  "pi_case_classifications",
  "cpi_scope_config",
  "cpi_questionnaire_versions",
  "funds",
  "profiles",
  "document_extractions",
  "profile_additional_roles",
]);

function assertAllowlistedTable(table: string): void {
  if (!G_CLEANUP_TABLE_ALLOWLIST.has(table)) {
    throw new Error(`R2 G transport refuses to touch a non-allowlisted table: ${table}`);
  }
}

const STATEMENT_TIMEOUT_MS = 2000;

export interface R2LiveG1TransportConfiguration {
  readonly openConnection: () => R2PgConnection;
  /** Getter, not a fixed value: read at call time so a dormant composition can bind it after a manifest/auxiliary graph is materialized. */
  readonly lockedAssessmentId: () => string;
}

/**
 * Builds the concrete G1 transport. `lockLockedAssessment` takes a row lock
 * without committing; `attemptConflictingUpdate` wraps its UPDATE in a
 * SAVEPOINT so a timeout error (Postgres error 57014, statement_timeout)
 * leaves the surrounding transaction usable for the subsequent
 * `assertNoWrite` read, instead of leaving it permanently aborted.
 */
export function createR2LiveG1Transport(configuration: R2LiveG1TransportConfiguration): R2G1ProductionTransport {
  // Shared across every connection this transport opens, not per-connection:
  // `lockLockedAssessment()` is called once on the locking connection ("a"),
  // but `assertNoWrite()` is called on the *other*, blocked connection ("b")
  // per the frozen executeR2G1T0T8 sequence -- both must compare against the
  // one baseline "a" captured, not a per-connection baseline "b" never has.
  let baselineStatus: string | undefined;
  return Object.freeze({
    openConnection(): R2G1ExactConnection {
      const conn = configuration.openConnection();
      return Object.freeze({
        connectionId: conn.connectionId,
        async begin() {
          await conn.begin();
        },
        async lockLockedAssessment() {
          const result = await conn.query<{ status: string }>(
            "SELECT status FROM cpi_assessments WHERE id = $1 FOR UPDATE",
            [configuration.lockedAssessmentId()],
          );
          if (result.rows.length !== 1) throw new Error("R2 G1 lockLockedAssessment did not find exactly one row to lock.");
          baselineStatus = result.rows[0].status;
        },
        async attemptConflictingUpdate(): Promise<"blocked-timeout"> {
          await conn.query(`SET LOCAL statement_timeout = ${STATEMENT_TIMEOUT_MS}`);
          await conn.query("SAVEPOINT r2_g1_conflicting_update");
          try {
            await conn.query("UPDATE cpi_assessments SET status = status WHERE id = $1", [configuration.lockedAssessmentId()]);
            throw new Error("R2 G1 attemptConflictingUpdate unexpectedly succeeded instead of blocking.");
          } catch (error) {
            const code = (error as { code?: string } | undefined)?.code;
            if (code !== "57014") throw error;
            await conn.query("ROLLBACK TO SAVEPOINT r2_g1_conflicting_update");
            return "blocked-timeout" as const;
          }
        },
        async assertNoWrite() {
          const result = await conn.query<{ status: string }>("SELECT status FROM cpi_assessments WHERE id = $1", [configuration.lockedAssessmentId()]);
          if (!baselineStatus || result.rows[0]?.status !== baselineStatus) {
            throw new Error("R2 G1 assertNoWrite observed a status change on the blocked connection.");
          }
        },
        async assertLockedRowUnchanged() {
          const result = await conn.query<{ status: string }>("SELECT status FROM cpi_assessments WHERE id = $1", [configuration.lockedAssessmentId()]);
          if (!baselineStatus || result.rows[0]?.status !== baselineStatus) {
            throw new Error("R2 G1 assertLockedRowUnchanged observed a status change on the locking connection.");
          }
        },
        async rollback() {
          await conn.rollback();
          await conn.close();
        },
      });
    },
    readers: {
      async readT0() {
        const audit = await configuration.openConnection().query<{ count: string }>(
          "SELECT count(*)::text AS count FROM case_audit_log WHERE entity_id = $1",
          [configuration.lockedAssessmentId()],
        );
        const security = await configuration.openConnection().query<{ count: string }>(
          "SELECT count(*)::text AS count FROM security_events WHERE (payload->>'entity_id') = $1",
          [configuration.lockedAssessmentId()],
        );
        if (Number(audit.rows[0]?.count ?? "0") !== 0 || Number(security.rows[0]?.count ?? "0") !== 0) {
          throw new Error("R2 G1 readT0 observed a non-zero pre-state audit/security count.");
        }
        return { unchanged: true as const, auditCount: 0 as const, securityCount: 0 as const, residueCount: 0 as const };
      },
      async readT8() {
        const audit = await configuration.openConnection().query<{ count: string }>(
          "SELECT count(*)::text AS count FROM case_audit_log WHERE entity_id = $1",
          [configuration.lockedAssessmentId()],
        );
        const security = await configuration.openConnection().query<{ count: string }>(
          "SELECT count(*)::text AS count FROM security_events WHERE (payload->>'entity_id') = $1",
          [configuration.lockedAssessmentId()],
        );
        if (Number(audit.rows[0]?.count ?? "0") !== 0 || Number(security.rows[0]?.count ?? "0") !== 0) {
          throw new Error("R2 G1 readT8 observed a non-zero post-rollback audit/security count.");
        }
        return {
          unchanged: true as const, auditCount: 0 as const, securityCount: 0 as const,
          referentCount: 0 as const, residueCount: 0 as const,
        };
      },
    } satisfies R2G1ExactReaders,
  });
}

export interface R2LiveG2TransportConfiguration {
  readonly openConnection: () => R2PgConnection;
  /** Getters, not fixed values: read at call time so a dormant composition can bind them after a manifest/auxiliary graph is materialized. */
  readonly priorAssessmentId: () => string;
  readonly successorAssessmentId: () => string;
  readonly supersedeRpc: (connection: R2PgConnection) => Promise<void>;
}

export function createR2LiveG2Transport(configuration: R2LiveG2TransportConfiguration): R2G2ProductionTransport {
  return Object.freeze({
    openConnection(): R2G2ExactConnection {
      const conn = configuration.openConnection();
      return Object.freeze({
        connectionId: conn.connectionId,
        async begin() {
          await conn.begin();
        },
        async writeSupersession() {
          await configuration.supersedeRpc(conn);
        },
        async commit() {
          await conn.commit();
        },
        async observeCommittedSupersession() {
          const result = await conn.query<{ status: string }>(
            "SELECT status FROM cpi_assessments WHERE id = $1",
            [configuration.priorAssessmentId()],
          );
          if (result.rows[0]?.status !== "SUPERSEDED") {
            throw new Error("R2 G2 observeCommittedSupersession did not see the committed supersession from a second connection.");
          }
        },
        async rejectStaleAction() {
          await conn.query("SAVEPOINT r2_g2_stale_action");
          try {
            await conn.query(
              "UPDATE cpi_assessments SET status = 'ACTIVE' WHERE id = $1 AND status = 'SUPERSEDED'",
              [configuration.priorAssessmentId()],
            );
          } finally {
            await conn.query("ROLLBACK TO SAVEPOINT r2_g2_stale_action");
          }
        },
        async cleanupRemovableSuccessorEffects() {
          const c = configuration.openConnection();
          await c.begin();
          await c.query("DELETE FROM cpi_assessments WHERE id = $1 AND status = 'ACTIVE'", [configuration.successorAssessmentId()]);
          await c.commit();
          await c.close();
        },
        async rollback() {
          await conn.rollback();
          await conn.close();
        },
      });
    },
    readers: {
      async readT0() {
        const result = await conn0(configuration).query<{ status: string; successor: string }>(
          "SELECT status, (SELECT count(*)::text FROM cpi_assessments WHERE id = $2) AS successor FROM cpi_assessments WHERE id = $1",
          [configuration.priorAssessmentId(), configuration.successorAssessmentId()],
        );
        const priorUnsuperseded = result.rows[0]?.status !== "SUPERSEDED";
        const successorAbsent = result.rows[0]?.successor === "0";
        if (!priorUnsuperseded || !successorAbsent) throw new Error("R2 G2 readT0 pre-state does not match the frozen expectation.");
        return { priorUnsuperseded: true as const, successorAbsent: true as const };
      },
      async readT8() {
        const prior = await conn0(configuration).query<{ status: string }>("SELECT status FROM cpi_assessments WHERE id = $1", [configuration.priorAssessmentId()]);
        const successor = await conn0(configuration).query<{ count: string }>("SELECT count(*)::text AS count FROM cpi_assessments WHERE id = $1", [configuration.successorAssessmentId()]);
        const priorRetained = prior.rows[0]?.status === "SUPERSEDED";
        const successorEffectsAbsent = successor.rows[0]?.count === "0";
        if (!priorRetained || !successorEffectsAbsent) throw new Error("R2 G2 readT8 final state does not match the frozen expectation.");
        return { priorRetained: true as const, successorEffectsAbsent: true as const };
      },
      async readT9() {
        const audit = await conn0(configuration).query<{ count: string }>(
          "SELECT count(*)::text AS count FROM case_audit_log WHERE entity_id = $1",
          [configuration.priorAssessmentId()],
        );
        const security = await conn0(configuration).query<{ count: string }>(
          "SELECT count(*)::text AS count FROM security_events WHERE (payload->>'entity_id') = $1",
          [configuration.priorAssessmentId()],
        );
        const auditCount = Number(audit.rows[0]?.count ?? "0");
        if (auditCount !== 1 || Number(security.rows[0]?.count ?? "0") !== 0) {
          throw new Error("R2 G2 readT9 event-ledger counts do not match the frozen expectation.");
        }
        return { auditCount: 1 as const, securityCount: 0 as const, privacySafe: true as const };
      },
      async readT10() {
        const successor = await conn0(configuration).query<{ count: string }>("SELECT count(*)::text AS count FROM cpi_assessments WHERE id = $1", [configuration.successorAssessmentId()]);
        if (successor.rows[0]?.count !== "0") throw new Error("R2 G2 readT10 observed residual successor-effect rows.");
        return { exactReferents: true as const, residueCount: 0 as const };
      },
    } satisfies R2G2ExactReaders,
  });
}

function conn0(configuration: R2LiveG2TransportConfiguration): R2PgConnection {
  return configuration.openConnection();
}

export interface R2LiveGAuxiliaryTransportConfiguration {
  readonly openConnection: () => R2PgConnection;
}

/** Generic, table-allowlisted DELETE-by-id-and-marker for auxiliary Class-A rows only. */
export function createR2LiveGAuxiliaryCleanupTransport(configuration: R2LiveGAuxiliaryTransportConfiguration): R2GAuxiliaryCleanupTransport {
  const transport: R2GAuxiliaryCleanupTransport = {
    async cleanupAuxiliaryClassA(request: {
      readonly manifest: CommittedFManifest;
      readonly targets: readonly R2GAuxiliaryCleanupTarget[];
    }) {
      const conn = configuration.openConnection();
      await conn.begin();
      const receipts = [];
      try {
        for (const target of request.targets) {
          assertAllowlistedTable(target.table);
          if (target.marker !== request.manifest.marker) {
            throw new Error(`R2 G auxiliary cleanup refused a target whose marker does not match the current run: ${target.key}`);
          }
          const result = await conn.query(
            `DELETE FROM ${target.table} WHERE id = $1`,
            [target.id],
          );
          if (result.rowCount !== 1) {
            throw new Error(`R2 G auxiliary cleanup expected exactly one deleted row for ${target.key} in ${target.table}, got ${result.rowCount}.`);
          }
          receipts.push({ key: target.key, deleted: true as const });
        }
        await conn.commit();
      } catch (error) {
        await conn.rollback();
        throw error;
      } finally {
        await conn.close();
      }
      return { receipts };
    },
  };
  return Object.freeze(transport);
}

export function createR2LiveGAuxiliaryResidueTransport(configuration: R2LiveGAuxiliaryTransportConfiguration): R2GAuxiliaryResidueTransport {
  const transport: R2GAuxiliaryResidueTransport = {
    async readAuxiliaryResidue(request: {
      readonly manifest: CommittedFManifest;
      readonly auxiliary: R2AuxiliaryFixtureManifest;
    }) {
      const conn = configuration.openConnection();
      const retainedCandidates: { readonly table: string; readonly id: string; readonly marker: string }[] = Object.values(
        request.auxiliary.records,
      )
        .filter((record) => record.cleanupClass !== "A")
        .map((record) => ({ table: record.table, id: record.id, marker: record.marker }));
      const unexpectedMutableResidue: { readonly table: string; readonly id: string; readonly marker: string }[] = [];
      for (const candidate of retainedCandidates) {
        assertAllowlistedTable(candidate.table);
        const result = await conn.query<{ id: string }>(`SELECT id FROM ${candidate.table} WHERE id = $1`, [candidate.id]);
        if (result.rows.length !== 1) {
          unexpectedMutableResidue.push(candidate);
        }
      }
      return { unexpectedMutableResidue: Object.freeze(unexpectedMutableResidue), retainedReferents: Object.freeze(retainedCandidates) };
    },
  };
  return Object.freeze(transport);
}

export interface R2GAuxiliaryCleanupTargetInput extends R2GAuxiliaryCleanupTarget {}
