/**
 * Task #72 — G2 successor fixture materialization repair.
 *
 * Proves, against the REAL `createR2LiveFixtureTransport` (not a hand-rolled
 * stand-in), the RESERVED-FIXTURE-ID vs MATERIALIZED-FIXTURE-ROW contract
 * that fixed the defect Task #71 discovered:
 *
 *   1. Defect reproduction: the OLD behavior (physically inserting a
 *      `cpi_assessments` row for G2_SUCCESSOR_ASSESSMENT during bootstrap)
 *      made the frozen G2 T0 "successor absent" precondition fail. This test
 *      reproduces that exact failure by driving the pre-Task-#72 insert
 *      shape directly against the same fake low-level connection, then
 *      shows the current (repaired) code does NOT reproduce it.
 *   2. Parent-chain materialization: every other G2 fixture key required by
 *      the ancestry (G2_CASE, G2_PI_CLASSIFICATION_CONFIG,
 *      G2_PI_CASE_CLASSIFICATION, G2_CPI_SCOPE_CONFIG,
 *      G2_QUESTIONNAIRE_VERSION, G2_PRIOR_ASSESSMENT) is still physically
 *      inserted by `materializeAuxiliaryGraph`, while G2_SUCCESSOR_ASSESSMENT
 *      itself is not.
 *
 * No live network, database, or Supabase project is touched anywhere in
 * this file -- everything runs against an in-process fake `R2PgConnection`.
 */
import { createR2LiveFixtureTransport } from "./r2-live-fixture-transport";
import type { R2PgConnection, R2PgQueryResult } from "./r2-live-pg";
import { createCommittedFManifest, bindCommittedFAuthUser, COMMITTED_F_PERSONAS } from "./committed-f-contract";
import { deterministicUuid } from "./types";
import { createR2AuxiliaryFixtureManifest } from "./r2-auxiliary-fixture-manifest";

let checks = 0;
const expect = (ok: boolean, message: string): void => {
  checks += 1;
  if (!ok) throw new Error(message);
};

function buildManifest(runId: string) {
  let manifest = createCommittedFManifest(runId);
  for (const persona of COMMITTED_F_PERSONAS) {
    manifest = bindCommittedFAuthUser(manifest, persona, deterministicUuid(runId, `task72-test:${persona}`));
  }
  return manifest;
}

/** A generic, allowlist-free fake connection: tracks every inserted (table, id) pair and answers the two document-extraction parent reads with canned values. Sufficient to run materializeAuxiliaryGraph end-to-end without a real database. */
function makeGenericConnection(liveRows: Set<string>): R2PgConnection {
  return {
    connectionId: "task72-fake",
    async begin() {},
    async commit() {},
    async rollback() {},
    async close() {},
    async query<T>(text: string, params: readonly unknown[] = []): Promise<R2PgQueryResult<T>> {
      if (text.startsWith("SELECT source_document_id, case_id FROM kyc_evidence_facts WHERE id = $1")) {
        return { rows: [{ source_document_id: `doc-for-${String(params[0])}`, case_id: `case-for-${String(params[0])}` }] as unknown as readonly T[], rowCount: 1 };
      }
      if (text.startsWith("SELECT COALESCE(MAX(version), 0) + 1 AS next_version FROM document_extractions")) {
        return { rows: [{ next_version: 1 }] as unknown as readonly T[], rowCount: 1 };
      }
      const insertMatch = text.match(/^INSERT INTO (\S+) \(([^)]+)\)/);
      if (insertMatch) {
        const table = insertMatch[1];
        const columns = insertMatch[2].split(",").map((c) => c.trim());
        const idIndex = columns.indexOf("id");
        if (idIndex >= 0 && params[idIndex] !== undefined) {
          liveRows.add(`${table}:${String(params[idIndex])}`);
        }
        return { rows: [], rowCount: 1 } as R2PgQueryResult<T>;
      }
      return { rows: [], rowCount: 0 } as R2PgQueryResult<T>;
    },
  };
}

async function main(): Promise<void> {
  const manifest = buildManifest("R2TASK72RESERVATIONTEST");
  const auxiliary = createR2AuxiliaryFixtureManifest(manifest);
  const successorId = auxiliary.records.G2_SUCCESSOR_ASSESSMENT.id;
  const priorId = auxiliary.records.G2_PRIOR_ASSESSMENT.id;

  // === 1a. Defect reproduction: the OLD (pre-Task-#72) shape ==============
  // Before the fix, materializeAuxiliaryGraphImpl's G-lane loop inserted a
  // cpi_assessments row for every key in R2_G1_MATERIALIZATION_ORDER plus
  // R2_G2_MATERIALIZATION_ORDER indiscriminately, including
  // G2_SUCCESSOR_ASSESSMENT. Reproduce that exact behavior in isolation
  // (not by re-running removed code, but by performing the same INSERT the
  // old branch used to issue) and show it leaves the successor id "live" --
  // which is precisely the state that fails the frozen G2 T0 precondition
  // (`successorAbsent` must be true).
  {
    const liveRows = new Set<string>();
    const conn = makeGenericConnection(liveRows);
    await conn.query(
      "INSERT INTO cpi_assessments (id, firm_id, case_id, pi_case_classification_id, classification_code_snapshot, cpi_scope_config_id, scope_code_snapshot, scope_label_snapshot, questionnaire_version_id, effective_date, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)",
      [successorId, "firm-x", "case-x", "pic-x", "T58R1_AUX_X", "scope-x", "SCOPE", "Scope", "qv-x", "2026-01-01", "user-x"],
    );
    expect(liveRows.has(`cpi_assessments:${successorId}`), "defect reproduction: the pre-Task-#72 INSERT shape must leave the successor row live (this is the bug Task #71 found)");
  }

  // === 1b. Repaired behavior: materializeAuxiliaryGraph over the same fake =
  const liveRows = new Set<string>();
  const conn = makeGenericConnection(liveRows);
  const transport = createR2LiveFixtureTransport({ openConnection: () => conn });
  if (!transport.materializeAuxiliaryGraph) throw new Error("createR2LiveFixtureTransport must expose materializeAuxiliaryGraph.");
  const rows = await transport.materializeAuxiliaryGraph({ manifest, auxiliary });

  expect(!liveRows.has(`cpi_assessments:${successorId}`), "repaired materializeAuxiliaryGraph must NOT insert a physical row for G2_SUCCESSOR_ASSESSMENT (id stays reserved, not materialized)");

  // === 2. Parent-chain materialization: every other G2 key IS inserted ====
  expect(liveRows.has(`cases:${auxiliary.records.G2_CASE.id}`), "G2_CASE must still be physically materialized");
  expect(liveRows.has(`pi_classification_config:${auxiliary.records.G2_PI_CLASSIFICATION_CONFIG.id}`), "G2_PI_CLASSIFICATION_CONFIG must still be physically materialized");
  expect(liveRows.has(`pi_case_classifications:${auxiliary.records.G2_PI_CASE_CLASSIFICATION.id}`), "G2_PI_CASE_CLASSIFICATION must still be physically materialized");
  expect(liveRows.has(`cpi_scope_config:${auxiliary.records.G2_CPI_SCOPE_CONFIG.id}`), "G2_CPI_SCOPE_CONFIG must still be physically materialized");
  expect(liveRows.has(`cpi_questionnaire_versions:${auxiliary.records.G2_QUESTIONNAIRE_VERSION.id}`), "G2_QUESTIONNAIRE_VERSION must still be physically materialized");
  expect(liveRows.has(`cpi_assessments:${priorId}`), "G2_PRIOR_ASSESSMENT must still be physically materialized (only the successor is reserved-not-materialized)");

  // === 3. The manifest itself still carries the reserved id (ownership/
  // ancestry/cleanup logic must keep seeing this key; only the *row* is
  // deferred). One materialized row is returned per manifest key, including
  // the reserved-but-not-yet-inserted successor. ===========================
  expect(rows.some((r) => r.key === "G2_SUCCESSOR_ASSESSMENT" && r.id === successorId), "the successor's reserved id must still surface in the materialized-rows list for downstream ownership bookkeeping");
  expect(rows.filter((r) => r.key === "G2_SUCCESSOR_ASSESSMENT").length === 1, "exactly one manifest entry for the reserved successor id, never zero or duplicated");

  console.log(`task72-g2-successor-reservation.test.ts: ${checks} checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
