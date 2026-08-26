/**
 * Task #58R1 — 9-family exhaustiveness and cross-key invariant tests for the
 * committed-F insert-plan registry (r2-live-fixture-transport.ts).
 *
 * The registry groups its 57 keys into exactly 9 table-level families (see
 * the "Family builder factories (9-family model...)" comment in that file):
 * FIRM, CASE, PI_CLASSIFICATION_CONFIG, PI_CASE_CLASSIFICATION,
 * CPI_ASSESSMENT, READINESS_ITEM, DOCUMENT, EVIDENCE_FACT (kyc + pi,
 * structurally identical), EVIDENCE_LINK. This file (a) proves the partition
 * is exhaustive and disjoint (every key in exactly one family, 9 families
 * summing to 57), and (b) drives a real bootstrapFixtureGraph against a
 * row-recording fake connection to check family-specific data invariants
 * that plain table/firm metadata cannot show on its own -- e.g. F8's two
 * assessments sharing one pi_case_classifications row, every other
 * assessment getting a dedicated one, and exactly one shared
 * cpi_questionnaire_versions row for all of firm-a's catalog consumers.
 */
import { createR2LiveFixtureTransport, R2_FIXTURE_INSERT_PLANS } from "./r2-live-fixture-transport";
import {
  createCommittedFManifest, bindCommittedFAuthUser, COMMITTED_F_PERSONAS, COMMITTED_F_FIXTURE_KEYS,
  type CommittedFFixtureKey,
} from "./committed-f-contract";
import { deterministicUuid } from "./types";
import type { R2PgConnection, R2PgQueryResult } from "./r2-live-pg";

let checks = 0;
const expect = (ok: boolean, message: string): void => {
  checks += 1;
  if (!ok) throw new Error(message);
};

const FAMILIES: Readonly<Record<string, readonly CommittedFFixtureKey[]>> = Object.freeze({
  FIRM: ["FIRM_A", "FIRM_B"],
  CASE: [
    "F1_CASE", "F2_CASE", "F3_CREATED_CASE", "F4_CASE", "F5_CASE", "F6_CASE", "F6_INVALID_CASE",
    "F7_CASE", "F8_CASE", "F9_CASE", "F10_CASE", "F11_CASE", "F12_CASE",
    "F9_OTHER_CASE", "F10_OTHER_CASE", "F11_OTHER_CASE",
  ],
  PI_CLASSIFICATION_CONFIG: ["F8_ACTIVE_CONFIG", "F8_INACTIVE_CONFIG", "F8_OTHER_FIRM_CONFIG"],
  PI_CASE_CLASSIFICATION: ["F8_PI_CLASSIFICATION"],
  CPI_ASSESSMENT: ["F5_ASSESSMENT", "F7_ASSESSMENT", "F8_ASSESSMENT", "F8_CREATED_ASSESSMENT", "F9_ASSESSMENT", "F10_ASSESSMENT", "F11_ASSESSMENT", "F12_ASSESSMENT"],
  READINESS_ITEM: ["F5_ITEM", "F7_ITEM", "F9_ITEM", "F10_ITEM", "F11_ITEM", "F12_ITEM"],
  DOCUMENT: ["F5_DOCUMENT", "F7_DOCUMENT_EFFECTIVE", "F7_DOCUMENT_SECOND", "F9_DOCUMENT_ELIGIBLE", "F9_DOCUMENT_REJECTED", "F9_DOCUMENT_OTHER_CASE"],
  EVIDENCE_FACT: ["F10_KYC_CURRENT", "F10_KYC_STALE", "F10_KYC_OTHER_CASE", "F11_PI_CURRENT", "F11_PI_STALE", "F11_PI_OTHER_CASE"],
  EVIDENCE_LINK: ["F5_LINK", "F7_EFFECTIVE_LINK", "F7_REMOVABLE_LINK", "F9_LINK", "F10_LINK", "F11_LINK", "F12_ACTIVE_LINK", "F12_REMOVABLE_LINK", "F12_RELINK"],
});

const FAMILY_TABLE: Readonly<Record<string, string>> = Object.freeze({
  FIRM: "firms", CASE: "cases", PI_CLASSIFICATION_CONFIG: "pi_classification_config",
  PI_CASE_CLASSIFICATION: "pi_case_classifications", CPI_ASSESSMENT: "cpi_assessments",
  READINESS_ITEM: "cpi_readiness_item_config", DOCUMENT: "documents",
  EVIDENCE_FACT: "__mixed__", // kyc_evidence_facts or pi_financial_evidence, checked per-key below
  EVIDENCE_LINK: "cpi_evidence_links",
});

interface RecordedInsert { readonly table: string; readonly columns: readonly string[]; readonly values: readonly unknown[]; }

function buildManifest(runId: string) {
  let manifest = createCommittedFManifest(runId);
  for (const persona of COMMITTED_F_PERSONAS) {
    manifest = bindCommittedFAuthUser(manifest, persona, deterministicUuid(runId, `family-test:${persona}`));
  }
  return manifest;
}

function makeRecordingConnection(inserts: RecordedInsert[]): R2PgConnection {
  return {
    connectionId: "family-test-conn",
    async begin() {}, async commit() {}, async rollback() {}, async close() {},
    async query<T>(text: string, params?: readonly unknown[]) {
      const insertMatch = text.match(/^INSERT INTO (\S+) \(([^)]+)\)/);
      if (insertMatch) {
        inserts.push({ table: insertMatch[1], columns: insertMatch[2].split(",").map((c) => c.trim()), values: params ?? [] });
      }
      return { rows: [], rowCount: 1 } as R2PgQueryResult<T>;
    },
  };
}

function colValue(insert: RecordedInsert, column: string): unknown {
  const index = insert.columns.indexOf(column);
  if (index === -1) throw new Error(`recorded INSERT into ${insert.table} has no column "${column}" (columns: ${insert.columns.join(", ")})`);
  return insert.values[index];
}

async function main(): Promise<void> {
  // === Partition exhaustiveness: every one of the 57 keys is in exactly one family ===
  const allFamilyKeys = Object.values(FAMILIES).flat();
  expect(allFamilyKeys.length === 57, `the 9 families must together list exactly 57 keys (found ${allFamilyKeys.length})`);
  expect(new Set(allFamilyKeys).size === 57, "no key may appear in more than one family");
  expect(Object.keys(FAMILIES).length === 9, `there must be exactly 9 families (found ${Object.keys(FAMILIES).length})`);
  for (const key of COMMITTED_F_FIXTURE_KEYS) {
    expect(allFamilyKeys.includes(key), `committed-F key "${key}" must belong to one of the 9 families`);
  }
  for (const key of allFamilyKeys) {
    expect((COMMITTED_F_FIXTURE_KEYS as readonly string[]).includes(key), `family key "${key}" must be a real committed-F fixture key`);
  }

  // === Per-family table/firm metadata checks (no bootstrap needed) ===
  for (const [family, keys] of Object.entries(FAMILIES)) {
    for (const key of keys) {
      const plan = R2_FIXTURE_INSERT_PLANS[key];
      expect(!!plan, `family "${family}" key "${key}" must have a registered insert plan`);
      if (family !== "EVIDENCE_FACT") {
        expect(plan.table === FAMILY_TABLE[family], `family "${family}" key "${key}" must target table "${FAMILY_TABLE[family]}" (found "${plan.table}")`);
      }
    }
  }
  expect(
    FAMILIES.EVIDENCE_FACT.filter((k) => R2_FIXTURE_INSERT_PLANS[k].table === "kyc_evidence_facts").length === 3,
    "EVIDENCE_FACT family must have exactly 3 kyc_evidence_facts keys (F10_KYC_*)",
  );
  expect(
    FAMILIES.EVIDENCE_FACT.filter((k) => R2_FIXTURE_INSERT_PLANS[k].table === "pi_financial_evidence").length === 3,
    "EVIDENCE_FACT family must have exactly 3 pi_financial_evidence keys (F11_PI_*)",
  );

  expect(R2_FIXTURE_INSERT_PLANS.FIRM_A.firm === "firm-a" && R2_FIXTURE_INSERT_PLANS.FIRM_B.firm === "firm-b", "FIRM_A/FIRM_B must be tagged with the matching firm");
  expect(
    FAMILIES.CASE.every((key) => R2_FIXTURE_INSERT_PLANS[key].firm === "firm-a"),
    "every committed-F CASE key resolves to firm-a (no committed-F case fixture is cross-tenant)",
  );
  expect(
    R2_FIXTURE_INSERT_PLANS.F8_OTHER_FIRM_CONFIG.firm === "firm-b"
      && R2_FIXTURE_INSERT_PLANS.F8_ACTIVE_CONFIG.firm === "firm-a"
      && R2_FIXTURE_INSERT_PLANS.F8_INACTIVE_CONFIG.firm === "firm-a",
    "F8_OTHER_FIRM_CONFIG must be the one PI_CLASSIFICATION_CONFIG key tagged firm-b; the other two are firm-a",
  );

  // === Data-level invariants: bootstrap the full manifest, then inspect recorded INSERTs ===
  const manifest = buildManifest("R2FIXTUREFAMILYTEST0001");
  const inserts: RecordedInsert[] = [];
  const transport = createR2LiveFixtureTransport({ openConnection: () => makeRecordingConnection(inserts) });
  await transport.bootstrapFixtureGraph({ manifest });

  const assessmentInserts = inserts.filter((i) => i.table === "cpi_assessments");
  expect(assessmentInserts.length === 8, "bootstrapping must insert exactly 8 cpi_assessments rows, one per CPI_ASSESSMENT key");

  const f8AssessmentId = manifest.fixtureIds.F8_ASSESSMENT;
  const f8CreatedAssessmentId = manifest.fixtureIds.F8_CREATED_ASSESSMENT;
  const f8AssessmentInsert = assessmentInserts.find((i) => colValue(i, "id") === f8AssessmentId)!;
  const f8CreatedAssessmentInsert = assessmentInserts.find((i) => colValue(i, "id") === f8CreatedAssessmentId)!;
  expect(!!f8AssessmentInsert && !!f8CreatedAssessmentInsert, "both F8_ASSESSMENT and F8_CREATED_ASSESSMENT must have recorded cpi_assessments inserts");
  expect(
    colValue(f8AssessmentInsert, "pi_case_classification_id") === colValue(f8CreatedAssessmentInsert, "pi_case_classification_id"),
    "F8_ASSESSMENT and F8_CREATED_ASSESSMENT must share the exact same pi_case_classification_id (a case can have only one active classification)",
  );
  expect(
    colValue(f8AssessmentInsert, "pi_case_classification_id") === manifest.fixtureIds.F8_PI_CLASSIFICATION,
    "F8's shared classification id must be the F8_PI_CLASSIFICATION key's own id, not a freshly minted one",
  );

  const dedicatedAssessmentKeys: CommittedFFixtureKey[] = ["F5_ASSESSMENT", "F7_ASSESSMENT", "F9_ASSESSMENT", "F10_ASSESSMENT", "F11_ASSESSMENT", "F12_ASSESSMENT"];
  const dedicatedClassificationIds = dedicatedAssessmentKeys.map((key) => {
    const insert = assessmentInserts.find((i) => colValue(i, "id") === manifest.fixtureIds[key])!;
    return colValue(insert, "pi_case_classification_id");
  });
  expect(new Set(dedicatedClassificationIds).size === 6, "each of F5/F7/F9/F10/F11/F12's assessments must get its own dedicated pi_case_classifications row, never shared with each other or with F8's");
  expect(!dedicatedClassificationIds.includes(manifest.fixtureIds.F8_PI_CLASSIFICATION), "none of the dedicated-classification assessments may reuse F8_PI_CLASSIFICATION's id");

  const scopeConfigInserts = inserts.filter((i) => i.table === "cpi_scope_config");
  // F8's two assessments each insert their OWN dedicated cpi_scope_config row
  // (assessmentReusingClassificationPlan only shares the classification, not
  // the scope config) -- so scope-config rows equal assessment count exactly.
  expect(scopeConfigInserts.length === 8, "there must be exactly 8 cpi_scope_config rows, one per CPI_ASSESSMENT key (F8's pair shares a classification but not a scope config)");
  expect(new Set(scopeConfigInserts.map((i) => colValue(i, "scope_code"))).size === 8, "every cpi_scope_config row must have a distinct scope_code");

  const questionnaireVersionInserts = inserts.filter((i) => i.table === "cpi_questionnaire_versions");
  // getOrCreateShared memoizes by `cpi_questionnaire_versions:${firmId}` --
  // every committed-F assessment/readiness-item fixture is firm-a, so there
  // must be exactly one shared row for the whole bootstrap, not one per
  // consumer.
  expect(questionnaireVersionInserts.length === 1, "getOrCreateShared must produce exactly one cpi_questionnaire_versions row shared across all firm-a assessment/readiness-item fixtures");

  const documentInserts = inserts.filter((i) => i.table === "documents");
  // 6 top-level DOCUMENT keys + F10 KYC support docs (3) + F11 PI support docs (3) + F12's 3 evidence-link-owned docs = 15.
  expect(documentInserts.length === 15, `expected 15 total documents rows (6 top-level DOCUMENT + 3 KYC support + 3 PI support + 3 F12 link-owned), found ${documentInserts.length}`);

  const evidenceLinkInserts = inserts.filter((i) => i.table === "cpi_evidence_links");
  expect(evidenceLinkInserts.length === 9, "bootstrapping must insert exactly 9 cpi_evidence_links rows, one per EVIDENCE_LINK key");
  const f12LinkIds = ["F12_ACTIVE_LINK", "F12_REMOVABLE_LINK", "F12_RELINK"].map((key) => manifest.fixtureIds[key as CommittedFFixtureKey]);
  const f12LinkDocumentIds = f12LinkIds.map((id) => colValue(evidenceLinkInserts.find((i) => colValue(i, "id") === id)!, "source_document_id"));
  expect(new Set(f12LinkDocumentIds).size === 3, "F12's three evidence links must each own a distinct internally-materialized document, never sharing one");

  const caseInserts = inserts.filter((i) => i.table === "cases");
  expect(caseInserts.length === 16, "bootstrapping must insert exactly 16 cases rows, one per CASE key");
  expect(caseInserts.every((i) => colValue(i, "firm_id") === manifest.fixtureIds.FIRM_A), "every committed-F cases row must be scoped to FIRM_A");
  // cases.fund_id is deliberately left NULL for all 57-key fixtures (no
  // fund_id column is ever written by casePlan) -- structural check that the
  // column simply never appears in the recorded INSERT, matching the
  // documented decision not to wire fund_id into the committed-F fixtures.
  expect(caseInserts.every((i) => !i.columns.includes("fund_id")), "casePlan must never write cases.fund_id -- it is left NULL by omission, not by an explicit null value");

  console.log(`r2-fixture-family.test.ts: ${checks} checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
