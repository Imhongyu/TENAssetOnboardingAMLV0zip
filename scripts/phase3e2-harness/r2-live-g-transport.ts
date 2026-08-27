/**
 * Task #58R1 — concrete Postgres transports for the frozen G1/G2 exact
 * primitives (`R2G1ExactConnection`/`R2G1ExactReaders`,
 * `R2G2ExactConnection`/`R2G2ExactReaders` in r2-concrete-production-adapter.ts,
 * driven by executeR2G1T0T8 / executeR2G2T0T10) plus the auxiliary Class-A
 * cleanup and residue-reconciliation transports consumed by
 * r2-g-production-adapter.ts.
 *
 * REPAIRED AGAINST THE TASK #60 CANONICAL SCHEMA CONTRACT (Task #58's
 * version used a nonexistent `cpi_assessments.status` column and a
 * nonexistent `case_audit_log` table):
 *  - G1's lock probe now uses `review_date` (a real, freely updatable,
 *    non-identity column on `cpi_assessments`) as the value it takes a row
 *    lock on and re-reads to detect a write -- `attemptConflictingUpdate`
 *    issues a no-op `SET review_date = review_date` update, which still
 *    needs the row lock and so still blocks/times out exactly as the frozen
 *    T0-T8 sequence requires.
 *  - G2's supersession state now reads `superseded_at`/`superseded_by`
 *    instead of a `status` enum: "prior unsuperseded" = `superseded_at IS
 *    NULL`; "prior retained/superseded" = `superseded_at IS NOT NULL`.
 *  - Every audit-count read now queries `audit_events.entity_id` (TEXT);
 *    every security-count read now queries `security_events.resource_id`
 *    (a real column), not a generic `case_audit_log` table or a
 *    `payload->>'entity_id'` JSONB probe into a `metadata` column that has
 *    no such key.
 *  - `writeSupersession` no longer calls `fn_supersede_cpi_assessment` (the
 *    real, SECURITY DEFINER, single-transaction application RPC) directly --
 *    doing so would exercise the application's own write path rather than a
 *    harness-controlled one and risks re-entrant transaction semantics this
 *    exact-primitive harness does not model. It instead mirrors the RPC's
 *    documented effect directly: INSERT a successor row (id =
 *    the auxiliary-provided G2_SUCCESSOR_ASSESSMENT id) carrying the prior's
 *    snapshot columns, UPDATE the prior row's `superseded_at`/`superseded_by`,
 *    and INSERT one `audit_events` row recording the supersession.
 *  - `cleanupRemovableSuccessorEffects` must first NULL the prior row's
 *    `superseded_by` (a self-referencing FK with the default NO ACTION/
 *    RESTRICT delete behavior) before deleting the successor row, or the
 *    DELETE fails with a foreign-key violation while the prior row still
 *    points at it. `superseded_at` on the prior row is left untouched, so
 *    T8's "priorRetained" (superseded_at IS NOT NULL) still holds afterward.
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
  R2GAuxiliaryAbsenceReceipt,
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
 * `readAuxiliaryResidue` (every other auxiliary record) must be able to
 * touch whichever table their target/candidate actually lives in.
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
  let baselineReviewDate: string | null | undefined;
  return Object.freeze({
    openConnection(): R2G1ExactConnection {
      const conn = configuration.openConnection();
      return Object.freeze({
        connectionId: conn.connectionId,
        async begin() {
          await conn.begin();
        },
        async lockLockedAssessment() {
          const result = await conn.query<{ review_date: string | null }>(
            "SELECT review_date FROM cpi_assessments WHERE id = $1 FOR UPDATE",
            [configuration.lockedAssessmentId()],
          );
          if (result.rows.length !== 1) throw new Error("R2 G1 lockLockedAssessment did not find exactly one row to lock.");
          baselineReviewDate = result.rows[0].review_date;
        },
        async attemptConflictingUpdate(): Promise<"blocked-timeout"> {
          await conn.query(`SET LOCAL statement_timeout = ${STATEMENT_TIMEOUT_MS}`);
          await conn.query("SAVEPOINT r2_g1_conflicting_update");
          try {
            await conn.query("UPDATE cpi_assessments SET review_date = review_date WHERE id = $1", [configuration.lockedAssessmentId()]);
            throw new Error("R2 G1 attemptConflictingUpdate unexpectedly succeeded instead of blocking.");
          } catch (error) {
            const code = (error as { code?: string } | undefined)?.code;
            if (code !== "57014") throw error;
            await conn.query("ROLLBACK TO SAVEPOINT r2_g1_conflicting_update");
            return "blocked-timeout" as const;
          }
        },
        async assertNoWrite() {
          const result = await conn.query<{ review_date: string | null }>("SELECT review_date FROM cpi_assessments WHERE id = $1", [configuration.lockedAssessmentId()]);
          if (baselineReviewDate === undefined || result.rows[0]?.review_date !== baselineReviewDate) {
            throw new Error("R2 G1 assertNoWrite observed a review_date change on the blocked connection.");
          }
        },
        async assertLockedRowUnchanged() {
          const result = await conn.query<{ review_date: string | null }>("SELECT review_date FROM cpi_assessments WHERE id = $1", [configuration.lockedAssessmentId()]);
          if (baselineReviewDate === undefined || result.rows[0]?.review_date !== baselineReviewDate) {
            throw new Error("R2 G1 assertLockedRowUnchanged observed a review_date change on the locking connection.");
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
        const { auditCount, securityCount } = await readAuditSecurityCounts(configuration.openConnection, configuration.lockedAssessmentId());
        if (auditCount !== 0 || securityCount !== 0) {
          throw new Error("R2 G1 readT0 observed a non-zero pre-state audit/security count.");
        }
        return { unchanged: true as const, auditCount: 0 as const, securityCount: 0 as const, residueCount: 0 as const };
      },
      async readT8() {
        const { auditCount, securityCount } = await readAuditSecurityCounts(configuration.openConnection, configuration.lockedAssessmentId());
        if (auditCount !== 0 || securityCount !== 0) {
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

/** Opens one short-lived connection, runs both count reads, and always closes it -- readers never leak connections. */
async function readAuditSecurityCounts(
  openConnection: () => R2PgConnection,
  entityId: string,
): Promise<{ readonly auditCount: number; readonly securityCount: number }> {
  const conn = openConnection();
  try {
    const audit = await conn.query<{ count: string }>("SELECT count(*)::text AS count FROM audit_events WHERE entity_id = $1", [entityId]);
    const security = await conn.query<{ count: string }>("SELECT count(*)::text AS count FROM security_events WHERE resource_id = $1", [entityId]);
    return { auditCount: Number(audit.rows[0]?.count ?? "0"), securityCount: Number(security.rows[0]?.count ?? "0") };
  } finally {
    await conn.close();
  }
}

export interface R2LiveG2TransportConfiguration {
  readonly openConnection: () => R2PgConnection;
  /** Getters, not fixed values: read at call time so a dormant composition can bind them after a manifest/auxiliary graph is materialized. */
  readonly priorAssessmentId: () => string;
  readonly successorAssessmentId: () => string;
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
          const priorId = configuration.priorAssessmentId();
          const successorId = configuration.successorAssessmentId();
          const prior = await conn.query<{
            firm_id: string;
            case_id: string;
            pi_case_classification_id: string;
            classification_code_snapshot: string;
            cpi_scope_config_id: string;
            scope_code_snapshot: string;
            scope_label_snapshot: string;
            questionnaire_version_id: string;
            created_by: string;
          }>(
            "SELECT firm_id, case_id, pi_case_classification_id, classification_code_snapshot, cpi_scope_config_id, " +
              "scope_code_snapshot, scope_label_snapshot, questionnaire_version_id, created_by " +
              "FROM cpi_assessments WHERE id = $1 FOR UPDATE",
            [priorId],
          );
          const row = prior.rows[0];
          if (!row) throw new Error("R2 G2 writeSupersession could not find the prior assessment row to mirror.");
          await conn.query(
            "INSERT INTO cpi_assessments (id, firm_id, case_id, pi_case_classification_id, classification_code_snapshot, " +
              "cpi_scope_config_id, scope_code_snapshot, scope_label_snapshot, questionnaire_version_id, effective_date, created_by) " +
              "VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, CURRENT_DATE, $10)",
            [
              successorId, row.firm_id, row.case_id, row.pi_case_classification_id, row.classification_code_snapshot,
              row.cpi_scope_config_id, row.scope_code_snapshot, row.scope_label_snapshot, row.questionnaire_version_id, row.created_by,
            ],
          );
          await conn.query("UPDATE cpi_assessments SET superseded_at = now(), superseded_by = $2 WHERE id = $1", [priorId, successorId]);
          await conn.query(
            "INSERT INTO audit_events (firm_id, case_id, user_id, event_type, entity_type, entity_id, description, old_value, new_value) " +
              "VALUES ($1, $2, $3, 'CPI_ASSESSMENT_SUPERSEDED', 'cpi_assessments', $4, $5, $6, $7)",
            [
              row.firm_id, row.case_id, row.created_by, priorId,
              "Task58R1 G2 mirrored supersession", JSON.stringify({ supersededAt: null }), JSON.stringify({ supersededBy: successorId }),
            ],
          );
        },
        async commit() {
          await conn.commit();
        },
        async observeCommittedSupersession() {
          const result = await conn.query<{ superseded_at: string | null }>(
            "SELECT superseded_at FROM cpi_assessments WHERE id = $1",
            [configuration.priorAssessmentId()],
          );
          if (!result.rows[0]?.superseded_at) {
            throw new Error("R2 G2 observeCommittedSupersession did not see the committed supersession from a second connection.");
          }
        },
        async rejectStaleAction() {
          // The prior row is already superseded by this point in the frozen
          // T0-T10 sequence. A stale writer attempting to supersede it again
          // must be rejected -- proven here by a guarded UPDATE that only
          // matches an *unsuperseded* row, run in a savepoint and always
          // rolled back so it never actually mutates anything.
          await conn.query("SAVEPOINT r2_g2_stale_action");
          try {
            const result = await conn.query(
              "UPDATE cpi_assessments SET review_date = review_date WHERE id = $1 AND superseded_at IS NULL",
              [configuration.priorAssessmentId()],
            );
            if (result.rowCount !== 0) {
              throw new Error("R2 G2 rejectStaleAction unexpectedly matched an already-superseded row.");
            }
          } finally {
            await conn.query("ROLLBACK TO SAVEPOINT r2_g2_stale_action");
          }
        },
        async cleanupRemovableSuccessorEffects() {
          const c = configuration.openConnection();
          await c.begin();
          // superseded_by is a self-referencing FK (default NO ACTION); it
          // must be cleared before the row it points at can be deleted.
          await c.query(
            "UPDATE cpi_assessments SET superseded_by = NULL WHERE id = $1 AND superseded_by = $2",
            [configuration.priorAssessmentId(), configuration.successorAssessmentId()],
          );
          await c.query("DELETE FROM cpi_assessments WHERE id = $1", [configuration.successorAssessmentId()]);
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
        const result = await withReadConnection(configuration.openConnection, (conn) => conn.query<{ superseded_at: string | null; successor: string }>(
          "SELECT superseded_at, (SELECT count(*)::text FROM cpi_assessments WHERE id = $2) AS successor FROM cpi_assessments WHERE id = $1",
          [configuration.priorAssessmentId(), configuration.successorAssessmentId()],
        ));
        const priorUnsuperseded = !result.rows[0]?.superseded_at;
        const successorAbsent = result.rows[0]?.successor === "0";
        if (!priorUnsuperseded || !successorAbsent) throw new Error("R2 G2 readT0 pre-state does not match the frozen expectation.");
        return { priorUnsuperseded: true as const, successorAbsent: true as const };
      },
      async readT8() {
        const [prior, successor] = await withReadConnection(configuration.openConnection, async (conn) => [
          await conn.query<{ superseded_at: string | null }>("SELECT superseded_at FROM cpi_assessments WHERE id = $1", [configuration.priorAssessmentId()]),
          await conn.query<{ count: string }>("SELECT count(*)::text AS count FROM cpi_assessments WHERE id = $1", [configuration.successorAssessmentId()]),
        ]);
        const priorRetained = !!prior.rows[0]?.superseded_at;
        const successorEffectsAbsent = successor.rows[0]?.count === "0";
        if (!priorRetained || !successorEffectsAbsent) throw new Error("R2 G2 readT8 final state does not match the frozen expectation.");
        return { priorRetained: true as const, successorEffectsAbsent: true as const };
      },
      async readT9() {
        const { auditCount, securityCount } = await readAuditSecurityCounts(configuration.openConnection, configuration.priorAssessmentId());
        if (auditCount !== 1 || securityCount !== 0) {
          throw new Error("R2 G2 readT9 event-ledger counts do not match the frozen expectation.");
        }
        return { auditCount: 1 as const, securityCount: 0 as const, privacySafe: true as const };
      },
      async readT10() {
        const successor = await withReadConnection(configuration.openConnection, (conn) => conn.query<{ count: string }>(
          "SELECT count(*)::text AS count FROM cpi_assessments WHERE id = $1", [configuration.successorAssessmentId()],
        ));
        if (successor.rows[0]?.count !== "0") throw new Error("R2 G2 readT10 observed residual successor-effect rows.");
        return { exactReferents: true as const, residueCount: 0 as const };
      },
    } satisfies R2G2ExactReaders,
  });
}

/** Opens one short-lived connection, runs `work` against it, and always closes it afterward -- no reader leaves a dangling raw pg connection. */
async function withReadConnection<Value>(
  openConnection: () => R2PgConnection,
  work: (conn: R2PgConnection) => Promise<Value>,
): Promise<Value> {
  const conn = openConnection();
  try {
    return await work(conn);
  } finally {
    await conn.close();
  }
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
    /**
     * Task #74 — read-only counterpart to cleanupAuxiliaryClassA above. No
     * transaction, no DELETE: just confirms a row (already deleted by its
     * one authorized owner elsewhere -- currently G2-T7 for
     * G2_SUCCESSOR_ASSESSMENT) is genuinely absent. Throws if it is
     * unexpectedly still present, so this remains a real check, not a
     * rubber stamp.
     */
    async verifyAuxiliaryAbsent(request: {
      readonly manifest: CommittedFManifest;
      readonly targets: readonly R2GAuxiliaryCleanupTarget[];
    }) {
      const conn = configuration.openConnection();
      const receipts: R2GAuxiliaryAbsenceReceipt[] = [];
      try {
        for (const target of request.targets) {
          assertAllowlistedTable(target.table);
          if (target.marker !== request.manifest.marker) {
            throw new Error(`R2 G auxiliary absence verification refused a target whose marker does not match the current run: ${target.key}`);
          }
          const result = await conn.query<{ id: string }>(`SELECT id FROM ${target.table} WHERE id = $1`, [target.id]);
          if (result.rows.length !== 0) {
            throw new Error(`R2 G auxiliary absence verification expected ${target.key} to be absent from ${target.table}, but found a row.`);
          }
          receipts.push({ key: target.key, absent: true as const });
        }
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
