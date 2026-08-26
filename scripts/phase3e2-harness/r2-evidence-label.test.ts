/**
 * Task #58R1 — evidence-label wiring tests for the 9 EVIDENCE_LINK keys and
 * the scope-code/label snapshots stored on cpi_assessments. Confirms each
 * link's `source_type` label (DOCUMENT / KYC_FACT / PI_EVIDENCE) matches the
 * kind of row it actually points at, that the FK column used
 * (source_document_id / source_kyc_evidence_fact_id /
 * source_pi_financial_evidence_id) carries the correct source fixture's own
 * id (not some other row's), and that each assessment's
 * scope_code_snapshot/scope_label_snapshot exactly matches the values
 * written into its own dedicated cpi_scope_config row rather than a stale or
 * mismatched copy.
 */
import { createR2LiveFixtureTransport } from "./r2-live-fixture-transport";
import { createCommittedFManifest, bindCommittedFAuthUser, COMMITTED_F_PERSONAS, type CommittedFFixtureKey } from "./committed-f-contract";
import { deterministicUuid } from "./types";
import type { R2PgConnection, R2PgQueryResult } from "./r2-live-pg";

let checks = 0;
const expect = (ok: boolean, message: string): void => {
  checks += 1;
  if (!ok) throw new Error(message);
};

interface RecordedInsert { readonly table: string; readonly columns: readonly string[]; readonly values: readonly unknown[]; }

function colValue(insert: RecordedInsert, column: string): unknown {
  const index = insert.columns.indexOf(column);
  if (index === -1) throw new Error(`recorded INSERT into ${insert.table} has no column "${column}" (columns: ${insert.columns.join(", ")})`);
  return insert.values[index];
}

function makeRecordingConnection(inserts: RecordedInsert[]): R2PgConnection {
  return {
    connectionId: "evidence-label-test-conn",
    async begin() {}, async commit() {}, async rollback() {}, async close() {},
    async query<T>(text: string, params?: readonly unknown[]) {
      const insertMatch = text.match(/^INSERT INTO (\S+) \(([^)]+)\)/);
      if (insertMatch) inserts.push({ table: insertMatch[1], columns: insertMatch[2].split(",").map((c) => c.trim()), values: params ?? [] });
      return { rows: [], rowCount: 1 } as R2PgQueryResult<T>;
    },
  };
}

async function main(): Promise<void> {
  let manifest = createCommittedFManifest("R2EVIDENCELABELTEST0001");
  for (const persona of COMMITTED_F_PERSONAS) {
    manifest = bindCommittedFAuthUser(manifest, persona, deterministicUuid(manifest.runId, `evidence-label-test:${persona}`));
  }
  const inserts: RecordedInsert[] = [];
  const transport = createR2LiveFixtureTransport({ openConnection: () => makeRecordingConnection(inserts) });
  const result = await transport.bootstrapFixtureGraph({ manifest });

  const linkInserts = inserts.filter((i) => i.table === "cpi_evidence_links");
  const findLink = (key: CommittedFFixtureKey) => linkInserts.find((i) => colValue(i, "id") === manifest.fixtureIds[key])!;

  const documentBackedLinks: readonly [CommittedFFixtureKey, CommittedFFixtureKey][] = [
    ["F5_LINK", "F5_DOCUMENT"], ["F7_EFFECTIVE_LINK", "F7_DOCUMENT_EFFECTIVE"], ["F7_REMOVABLE_LINK", "F7_DOCUMENT_SECOND"], ["F9_LINK", "F9_DOCUMENT_ELIGIBLE"],
  ];
  for (const [linkKey, documentKey] of documentBackedLinks) {
    const link = findLink(linkKey);
    expect(colValue(link, "source_type") === "DOCUMENT", `${linkKey} must be labeled source_type "DOCUMENT"`);
    expect(colValue(link, "source_document_id") === manifest.fixtureIds[documentKey], `${linkKey}'s source_document_id must point at ${documentKey}'s own fixture id, not another document`);
    expect(!link.columns.includes("source_kyc_evidence_fact_id") && !link.columns.includes("source_pi_financial_evidence_id"), `${linkKey} must not write a KYC or PI evidence FK column alongside its DOCUMENT source_type`);
  }

  const kycLink = findLink("F10_LINK");
  expect(colValue(kycLink, "source_type") === "KYC_FACT", "F10_LINK must be labeled source_type \"KYC_FACT\"");
  expect(colValue(kycLink, "source_kyc_evidence_fact_id") === manifest.fixtureIds.F10_KYC_CURRENT, "F10_LINK's source_kyc_evidence_fact_id must point at F10_KYC_CURRENT specifically, not F10_KYC_STALE or F10_KYC_OTHER_CASE");

  const piLink = findLink("F11_LINK");
  expect(colValue(piLink, "source_type") === "PI_EVIDENCE", "F11_LINK must be labeled source_type \"PI_EVIDENCE\"");
  expect(colValue(piLink, "source_pi_financial_evidence_id") === manifest.fixtureIds.F11_PI_CURRENT, "F11_LINK's source_pi_financial_evidence_id must point at F11_PI_CURRENT specifically, not F11_PI_STALE or F11_PI_OTHER_CASE");

  const f12Keys: CommittedFFixtureKey[] = ["F12_ACTIVE_LINK", "F12_REMOVABLE_LINK", "F12_RELINK"];
  const f12DocumentIds = new Set<unknown>();
  for (const key of f12Keys) {
    const link = findLink(key);
    expect(colValue(link, "source_type") === "DOCUMENT", `${key} must be labeled source_type "DOCUMENT" (its internally-materialized document)`);
    const documentId = colValue(link, "source_document_id");
    expect(!Object.values(manifest.fixtureIds).includes(documentId as string), `${key}'s source document must be internally materialized, never one of the 57 committed-F fixture ids`);
    f12DocumentIds.add(documentId);
  }
  expect(f12DocumentIds.size === 3, "F12's three links must each own a distinct internally-materialized document (already checked structurally in r2-fixture-family.test.ts; re-verified here at the label level)");

  // Every evidence link must reference its own assessment/item correctly (config_item_id / cpi_assessment_id), not a swapped pair.
  const linkAssessmentItemPairs: readonly [CommittedFFixtureKey, CommittedFFixtureKey, CommittedFFixtureKey][] = [
    ["F5_LINK", "F5_ASSESSMENT", "F5_ITEM"], ["F7_EFFECTIVE_LINK", "F7_ASSESSMENT", "F7_ITEM"], ["F7_REMOVABLE_LINK", "F7_ASSESSMENT", "F7_ITEM"],
    ["F9_LINK", "F9_ASSESSMENT", "F9_ITEM"], ["F10_LINK", "F10_ASSESSMENT", "F10_ITEM"], ["F11_LINK", "F11_ASSESSMENT", "F11_ITEM"],
    ["F12_ACTIVE_LINK", "F12_ASSESSMENT", "F12_ITEM"], ["F12_REMOVABLE_LINK", "F12_ASSESSMENT", "F12_ITEM"], ["F12_RELINK", "F12_ASSESSMENT", "F12_ITEM"],
  ];
  for (const [linkKey, assessmentKey, itemKey] of linkAssessmentItemPairs) {
    const link = findLink(linkKey);
    expect(colValue(link, "cpi_assessment_id") === manifest.fixtureIds[assessmentKey], `${linkKey}'s cpi_assessment_id must point at ${assessmentKey}`);
    expect(colValue(link, "config_item_id") === manifest.fixtureIds[itemKey], `${linkKey}'s config_item_id must point at ${itemKey}`);
  }
  expect(linkInserts.length === linkAssessmentItemPairs.length, `expected exactly ${linkAssessmentItemPairs.length} cpi_evidence_links rows`);

  // === scope_code_snapshot / scope_label_snapshot consistency ===
  const assessmentInserts = inserts.filter((i) => i.table === "cpi_assessments");
  const scopeConfigInserts = inserts.filter((i) => i.table === "cpi_scope_config");
  for (const assessment of assessmentInserts) {
    const scopeConfigId = colValue(assessment, "cpi_scope_config_id");
    const matchingScopeConfig = scopeConfigInserts.find((sc) => colValue(sc, "id") === scopeConfigId);
    expect(!!matchingScopeConfig, `every cpi_assessments row's cpi_scope_config_id must resolve to an actually-inserted cpi_scope_config row`);
    if (!matchingScopeConfig) continue;
    expect(
      colValue(assessment, "scope_code_snapshot") === colValue(matchingScopeConfig, "scope_code"),
      `an assessment's scope_code_snapshot must exactly match its own cpi_scope_config row's scope_code at insert time (id ${scopeConfigId})`,
    );
    expect(
      colValue(assessment, "scope_label_snapshot") === colValue(matchingScopeConfig, "label"),
      `an assessment's scope_label_snapshot must exactly match its own cpi_scope_config row's label at insert time (id ${scopeConfigId})`,
    );
  }
  expect(assessmentInserts.length === 8, "expected exactly 8 cpi_assessments rows for the snapshot-consistency check");

  console.log(`r2-evidence-label.test.ts: ${checks} checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
