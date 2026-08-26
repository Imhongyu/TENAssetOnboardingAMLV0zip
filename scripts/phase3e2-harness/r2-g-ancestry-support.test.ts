import {
  bindCommittedFAuthUser, COMMITTED_F_FIXTURE_KEYS, COMMITTED_F_PERSONAS, createCommittedFManifest,
  type CommittedFFixtureKey, type CommittedFManifest,
} from "./committed-f-contract";
import {
  createR2AuxiliaryFixtureManifest, type R2AuxiliaryFixtureManifest, type R2AuxiliaryFixtureKey,
} from "./r2-auxiliary-fixture-manifest";
import {
  createR2ManifestBoundExecutionSupport,
  type R2ManifestFixtureRule, type R2ManifestSupportPorts, type R2MaterializedFixtureRow, type R2MaterializedAuxiliaryRow,
} from "./r2-concrete-production-adapter";

let checks = 0;
const expect = (value: boolean, message: string): void => { checks += 1; if (!value) throw new Error(message); };
const rejects = async (fn: () => Promise<unknown>, message: string): Promise<void> => {
  try { await fn(); } catch { checks += 1; return; } throw new Error(message);
};

function bound(): CommittedFManifest {
  let manifest = createCommittedFManifest("TASK50GANCESTRY");
  for (const persona of COMMITTED_F_PERSONAS) manifest = bindCommittedFAuthUser(manifest, persona, `auth-${persona}`);
  return manifest;
}

// Every CommittedF fixture is declared, by test fiat, to live in the same fake table/firm -- the
// rule table and the fake rows below are invented together purely to get past the (frozen,
// untouched) CommittedF bootstrap gate so the auxiliary-graph path under test can run.
const RULES: readonly R2ManifestFixtureRule[] = COMMITTED_F_FIXTURE_KEYS.map((key) => ({
  key, table: "committed_f_fixture", firm: "firm-a" as const, retained: false,
}));

function committedFRows(manifest: CommittedFManifest): readonly R2MaterializedFixtureRow[] {
  return (Object.keys(manifest.fixtureIds) as CommittedFFixtureKey[]).map((key) => ({
    key, table: "committed_f_fixture", id: manifest.fixtureIds[key], marker: manifest.marker,
    firmId: manifest.fixtureIds.FIRM_A, foreignKeys: {}, retained: false, consumers: [],
  }));
}

function auxRows(aux: R2AuxiliaryFixtureManifest): R2MaterializedAuxiliaryRow[] {
  return Object.values(aux.records).map((record) => ({
    key: record.key, table: record.table, id: record.id, marker: record.marker, firmId: record.firmId,
    profileId: record.profileId, cleanupClass: record.cleanupClass, parents: record.parents,
    consumers: record.consumers, finalState: record.finalState,
  }));
}

function makePorts(rows: () => Promise<readonly R2MaterializedAuxiliaryRow[]>): R2ManifestSupportPorts {
  return {
    async bootstrapFixtureGraph(request) {
      return { manifest: request.manifest, fixtureGraphProvisioned: true as const, rows: committedFRows(request.manifest) };
    },
    preflightCommittedF: async () => ({
      projectRef: "fake", projectUrl: "fake", migration023Sha256: "fake", migration024Absent: true,
    }),
    readScenarioObservation: async () => ({ actualMutations: [], actualAuditEvents: [], actualSecurityEventCount: 0 }),
    readF7SubcheckObservation: async () => ({ actualMutations: [], actualAuditEvents: [], actualSecurityEventCount: 0 }),
    revalidateFixtureOwnership: async () => true,
    readUnexpectedResidue: async () => [],
    readRetainedReferents: async () => [],
    materializeAuxiliaryGraph: rows,
  };
}

async function run(): Promise<void> {
  const committedF = bound();
  const aux = createR2AuxiliaryFixtureManifest(committedF);

  // --- Positive: exact frozen rows bootstrap cleanly ---
  {
    const support = createR2ManifestBoundExecutionSupport(makePorts(async () => auxRows(aux)), RULES, {
      createAuxiliary: () => aux, requiredConsumers: [],
    });
    const result = await support.bootstrapFixtureGraph({ manifest: committedF });
    expect(result.fixtureGraphProvisioned === true, "Exact auxiliary rows should bootstrap cleanly.");
  }

  // --- Negative: right parent COUNT, wrong parent COMPOSITION (dup one key, drop another) ---
  await rejects(async () => {
    const rows = auxRows(aux).map((row) => {
      if (row.key !== "G1_LOCKED_ASSESSMENT") return row;
      const withoutVersion = row.parents.filter((p) => !(p.namespace === "R2_AUXILIARY" && p.key === "G1_QUESTIONNAIRE_VERSION"));
      const duplicatedCase = row.parents.find((p) => p.namespace === "R2_AUXILIARY" && p.key === "G1_CASE")!;
      return { ...row, parents: [...withoutVersion, duplicatedCase] };
    });
    const support = createR2ManifestBoundExecutionSupport(makePorts(async () => rows), RULES, {
      createAuxiliary: () => aux, requiredConsumers: [],
    });
    await support.bootstrapFixtureGraph({ manifest: committedF });
  }, "Right-count, wrong-composition parent set for G1_LOCKED_ASSESSMENT passed materialization.");

  // --- Negative: right count, right key set, but one parent's id is wrong ---
  await rejects(async () => {
    const rows = auxRows(aux).map((row) => {
      if (row.key !== "G2_PRIOR_ASSESSMENT") return row;
      return {
        ...row,
        parents: row.parents.map((p) => (p.namespace === "R2_AUXILIARY" && p.key === "G2_CASE" ? { ...p, id: "00000000-0000-0000-0000-000000000000" } : p)),
      };
    });
    const support = createR2ManifestBoundExecutionSupport(makePorts(async () => rows), RULES, {
      createAuxiliary: () => aux, requiredConsumers: [],
    });
    await support.bootstrapFixtureGraph({ manifest: committedF });
  }, "Wrong parent id (right key, wrong deterministic id) for G2_PRIOR_ASSESSMENT passed materialization.");

  // --- Negative: wrong table on a materialized auxiliary row ---
  await rejects(async () => {
    const rows = auxRows(aux).map((row) => (row.key === "G2_CASE" ? { ...row, table: "wrong_table" } : row));
    const support = createR2ManifestBoundExecutionSupport(makePorts(async () => rows), RULES, {
      createAuxiliary: () => aux, requiredConsumers: [],
    });
    await support.bootstrapFixtureGraph({ manifest: committedF });
  }, "Wrong table for a materialized G2_CASE row passed materialization.");

  // --- Negative: wrong firm on a materialized auxiliary row ---
  await rejects(async () => {
    const rows = auxRows(aux).map((row) => (row.key === "G1_CASE" ? { ...row, firmId: committedF.fixtureIds.FIRM_B } : row));
    const support = createR2ManifestBoundExecutionSupport(makePorts(async () => rows), RULES, {
      createAuxiliary: () => aux, requiredConsumers: [],
    });
    await support.bootstrapFixtureGraph({ manifest: committedF });
  }, "Wrong owner firm for a materialized G1_CASE row passed materialization.");

  // --- Negative: missing auxiliary row entirely ---
  await rejects(async () => {
    const rows = auxRows(aux).filter((row) => row.key !== "G2_SUCCESSOR_ASSESSMENT" as R2AuxiliaryFixtureKey);
    const support = createR2ManifestBoundExecutionSupport(makePorts(async () => rows), RULES, {
      createAuxiliary: () => aux, requiredConsumers: [],
    });
    await support.bootstrapFixtureGraph({ manifest: committedF });
  }, "Missing G2_SUCCESSOR_ASSESSMENT row passed materialization.");

  console.log(`Task 50 G-ancestry manifest-bound support tests: ${checks} / ${checks} PASS`);
}
run();
