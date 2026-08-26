import { bindCommittedFAuthUser, COMMITTED_F_PERSONAS, createCommittedFManifest } from "./committed-f-contract";
import {
  createR2AuxiliaryFixtureManifest, createR2CombinedFixtureView, validateCombinedFixtureRef,
  assertGAncestryIntegrity, assertAuxiliaryCleanupTargetsSafe,
  R2_AUXILIARY_TASK51_KEYS, R2_AUXILIARY_TASK52_KEYS, R2_G2_PROTECTED_KEYS,
  R2_G1_MATERIALIZATION_ORDER, R2_G1_CLEANUP_ORDER, R2_G2_CLEANUP_ORDER,
  combinedFixtureRefSignature,
} from "./r2-auxiliary-fixture-manifest";

let checks = 0;
const expect = (value: boolean, message: string): void => { checks += 1; if (!value) throw new Error(message); };
const rejects = (fn: () => void, message: string): void => {
  try { fn(); } catch { checks += 1; return; } throw new Error(message);
};
function bound() {
  let manifest = createCommittedFManifest("TASK51AUXTEST");
  for (const persona of COMMITTED_F_PERSONAS) manifest = bindCommittedFAuthUser(manifest, persona, `auth-${persona}`);
  return manifest;
}
function run(): void {
  const committed = bound();
  const aux = createR2AuxiliaryFixtureManifest(committed);
  const view = createR2CombinedFixtureView(committed, aux);

  // --- Task 51 base shape (unchanged) ---
  expect(Object.keys(aux.records).length === 27, "Auxiliary namespace did not contain exactly 27 keys (17 Task51 + 10 Task52).");
  expect(aux.records.FUND_A.table === "funds" && aux.records.FUND_A.parents[0].namespace === "COMMITTED_F"
    && aux.records.FUND_A.parents[0].key === "FIRM_A", "Fund FK graph is not typed.");
  expect(aux.records.PROFILE_ADMIN.profileId === "auth-admin" && aux.records.PROFILE_ADMIN.cleanupClass === "B", "Profile ownership/class is wrong.");
  validateCombinedFixtureRef(view, { namespace: "R2_AUXILIARY", key: "G1_LOCKED_ASSESSMENT", id: aux.records.G1_LOCKED_ASSESSMENT.id });
  rejects(() => validateCombinedFixtureRef(view, { namespace: "R2_AUXILIARY", key: "FUND_A", id: "wrong" }), "Wrong auxiliary ID passed.");
  rejects(() => validateCombinedFixtureRef(view, { namespace: "COMMITTED_F", key: "F1_CASE", id: aux.records.FUND_A.id }), "Namespace collision passed.");
  rejects(() => createR2CombinedFixtureView(committed, { ...aux, records: { ...aux.records, FUND_A: { ...aux.records.FUND_A, id: committed.fixtureIds.F1_CASE } } }), "Cross-manifest ID collision passed.");

  // --- Task 52 provenance/shape ---
  expect(R2_AUXILIARY_TASK51_KEYS.length === 17 && R2_AUXILIARY_TASK52_KEYS.length === 10, "Provenance key partitions are not 17/10.");
  expect(R2_AUXILIARY_TASK51_KEYS.every((key) => aux.records[key].provenance === "TASK51"), "A Task51 key is mislabeled.");
  expect(R2_AUXILIARY_TASK52_KEYS.every((key) => aux.records[key].provenance === "TASK52"), "A Task52 key is mislabeled.");

  // --- Task 52 ancestry: tables/classes/parent composition ---
  expect(aux.records.G1_CASE.table === "cases" && aux.records.G2_CASE.table === "cases", "G case table wrong.");
  expect(aux.records.G1_PI_CLASSIFICATION_CONFIG.table === "pi_classification_config", "G1 config table wrong.");
  expect(aux.records.G1_PI_CASE_CLASSIFICATION.table === "pi_case_classifications", "G1 classification table wrong.");
  expect(aux.records.G1_CPI_SCOPE_CONFIG.table === "cpi_scope_config", "G1 scope table wrong.");
  expect(aux.records.G1_QUESTIONNAIRE_VERSION.table === "cpi_questionnaire_versions", "G1 version table wrong.");
  expect(aux.records.G1_CASE.cleanupClass === "A" && aux.records.G1_PI_CLASSIFICATION_CONFIG.cleanupClass === "A"
    && aux.records.G1_PI_CASE_CLASSIFICATION.cleanupClass === "A" && aux.records.G1_CPI_SCOPE_CONFIG.cleanupClass === "A"
    && aux.records.G1_QUESTIONNAIRE_VERSION.cleanupClass === "A", "G1 chain must be entirely Class A (disposable).");
  expect(aux.records.G2_CASE.cleanupClass === "B" && aux.records.G2_PI_CASE_CLASSIFICATION.cleanupClass === "B"
    && aux.records.G2_CPI_SCOPE_CONFIG.cleanupClass === "B" && aux.records.G2_QUESTIONNAIRE_VERSION.cleanupClass === "B",
    "G2's direct retained ancestors must be Class B.");
  expect(aux.records.G2_PI_CLASSIFICATION_CONFIG.cleanupClass === "C", "G2's grandparent config must be Class C.");
  expect(aux.records.G1_CASE.parents.length === 3, "G1_CASE must have exactly 3 parents (firm, fund, admin).");
  expect(aux.records.G1_PI_CASE_CLASSIFICATION.parents.length === 4, "G1_PI_CASE_CLASSIFICATION must have exactly 4 parents.");
  expect(aux.records.G1_LOCKED_ASSESSMENT.parents.length === 6, "G1_LOCKED_ASSESSMENT must have exactly 6 parents.");
  expect(aux.records.G2_PRIOR_ASSESSMENT.parents.length === 6 && aux.records.G2_SUCCESSOR_ASSESSMENT.parents.length === 6,
    "G2 prior/successor assessments must each have exactly 6 parents.");

  // --- No F1-F12 reuse, no G1<->G2 sharing ---
  const allGKeys = [...R2_AUXILIARY_TASK52_KEYS, "G1_LOCKED_ASSESSMENT" as const, "G2_PRIOR_ASSESSMENT" as const, "G2_SUCCESSOR_ASSESSMENT" as const];
  for (const key of allGKeys) {
    for (const parent of aux.records[key].parents) {
      expect(!(parent.namespace === "COMMITTED_F" && parent.key !== "FIRM_A"), `${key} illegally reused an F-suite committed fixture.`);
    }
  }
  const g1KeyList: (typeof R2_AUXILIARY_TASK52_KEYS[number] | "G1_LOCKED_ASSESSMENT")[] = [
    "G1_CASE", "G1_PI_CLASSIFICATION_CONFIG", "G1_PI_CASE_CLASSIFICATION", "G1_CPI_SCOPE_CONFIG", "G1_QUESTIONNAIRE_VERSION", "G1_LOCKED_ASSESSMENT",
  ];
  const g2KeyList: (typeof R2_AUXILIARY_TASK52_KEYS[number] | "G2_PRIOR_ASSESSMENT" | "G2_SUCCESSOR_ASSESSMENT")[] = [
    "G2_CASE", "G2_PI_CLASSIFICATION_CONFIG", "G2_PI_CASE_CLASSIFICATION", "G2_CPI_SCOPE_CONFIG", "G2_QUESTIONNAIRE_VERSION", "G2_PRIOR_ASSESSMENT", "G2_SUCCESSOR_ASSESSMENT",
  ];
  const g1Ids = new Set(g1KeyList.map((k) => aux.records[k].id));
  const g2Ids = new Set(g2KeyList.map((k) => aux.records[k].id));
  expect([...g1Ids].every((id) => !g2Ids.has(id)), "G1 and G2 dedicated chains share an ID.");

  // --- G2 successor shares the dedicated ancestry chain, never QUESTIONNAIRE_A_ACTIVE ---
  const priorSig = aux.records.G2_PRIOR_ASSESSMENT.parents.map(combinedFixtureRefSignature).sort();
  const successorSig = aux.records.G2_SUCCESSOR_ASSESSMENT.parents.map(combinedFixtureRefSignature).sort();
  expect(JSON.stringify(priorSig) === JSON.stringify(successorSig), "G2 successor ancestry diverges from the prior assessment's dedicated chain.");
  expect(!aux.records.G2_SUCCESSOR_ASSESSMENT.parents.some((p) => p.namespace === "R2_AUXILIARY" && p.id === aux.records.QUESTIONNAIRE_A_ACTIVE.id),
    "G2 successor illegally bound to the shared QUESTIONNAIRE_A_ACTIVE fixture.");

  // --- Positive integrity call succeeds on the real manifest ---
  assertGAncestryIntegrity(committed, aux);

  // --- Negative: missing Task 52 parent ---
  rejects(() => assertGAncestryIntegrity(committed, {
    ...aux, records: { ...aux.records, G1_LOCKED_ASSESSMENT: { ...aux.records.G1_LOCKED_ASSESSMENT, parents: aux.records.G1_LOCKED_ASSESSMENT.parents.slice(0, 3) } },
  }), "Missing G1 ancestry parent passed integrity.");

  // --- Negative: wrong G parent ID ---
  rejects(() => assertGAncestryIntegrity(committed, {
    ...aux,
    records: {
      ...aux.records,
      G1_CASE: {
        ...aux.records.G1_CASE,
        parents: aux.records.G1_CASE.parents.map((p) => (p.namespace === "R2_AUXILIARY" && p.key === "PROFILE_ADMIN" ? { ...p, id: "wrong-id" } : p)),
      },
    },
  }), "Wrong G1 parent ID passed integrity.");

  // --- Negative: F-fixture substituted into G1 ---
  rejects(() => assertGAncestryIntegrity(committed, {
    ...aux,
    records: {
      ...aux.records,
      G1_CASE: {
        ...aux.records.G1_CASE,
        parents: [...aux.records.G1_CASE.parents, { namespace: "COMMITTED_F" as const, key: "F1_CASE" as const, id: committed.fixtureIds.F1_CASE }],
      },
    },
  }), "F-suite fixture substitution into G1 passed integrity.");

  // --- Negative: wrong owner firm ---
  rejects(() => assertGAncestryIntegrity(committed, {
    ...aux, records: { ...aux.records, G2_CASE: { ...aux.records.G2_CASE, firmId: committed.fixtureIds.FIRM_B } },
  }), "Wrong owner firm on G2_CASE passed integrity.");

  // --- Negative: G2 successor bound to QUESTIONNAIRE_A_ACTIVE instead of its dedicated version ---
  rejects(() => assertGAncestryIntegrity(committed, {
    ...aux,
    records: {
      ...aux.records,
      G2_SUCCESSOR_ASSESSMENT: {
        ...aux.records.G2_SUCCESSOR_ASSESSMENT,
        parents: aux.records.G2_SUCCESSOR_ASSESSMENT.parents.map((p) => (
          p.namespace === "R2_AUXILIARY" && p.key === "G2_QUESTIONNAIRE_VERSION"
            ? { namespace: "R2_AUXILIARY" as const, key: "QUESTIONNAIRE_A_ACTIVE" as const, id: aux.records.QUESTIONNAIRE_A_ACTIVE.id }
            : p
        )),
      },
    },
  }), "G2 successor rebinding to QUESTIONNAIRE_A_ACTIVE passed integrity.");

  // --- Negative: G1<->G2 cross-lane sharing ---
  rejects(() => assertGAncestryIntegrity(committed, {
    ...aux,
    records: {
      ...aux.records,
      G1_PI_CASE_CLASSIFICATION: {
        ...aux.records.G1_PI_CASE_CLASSIFICATION,
        parents: aux.records.G1_PI_CASE_CLASSIFICATION.parents.map((p) => (
          p.namespace === "R2_AUXILIARY" && p.key === "G1_CASE" ? { namespace: "R2_AUXILIARY" as const, key: "G2_CASE" as const, id: aux.records.G2_CASE.id } : p
        )),
      },
    },
  }), "G1<->G2 cross-lane ancestry sharing passed integrity.");

  // --- Materialization/cleanup order + protected-ancestry guard ---
  expect(R2_G1_MATERIALIZATION_ORDER.indexOf("G1_LOCKED_ASSESSMENT") === R2_G1_MATERIALIZATION_ORDER.length - 1, "G1 assessment must materialize last.");
  expect(JSON.stringify(R2_G1_CLEANUP_ORDER) === JSON.stringify([...R2_G1_MATERIALIZATION_ORDER].reverse()), "G1 cleanup order is not the exact reverse of materialization.");
  expect(R2_G2_CLEANUP_ORDER.length === 1 && R2_G2_CLEANUP_ORDER[0] === "G2_SUCCESSOR_ASSESSMENT", "G2 cleanup must touch only the successor.");
  assertAuxiliaryCleanupTargetsSafe(aux, R2_G2_CLEANUP_ORDER);
  rejects(() => assertAuxiliaryCleanupTargetsSafe(aux, ["G2_PRIOR_ASSESSMENT"]), "Cleanup of protected retained G2_PRIOR_ASSESSMENT passed.");
  rejects(() => assertAuxiliaryCleanupTargetsSafe(aux, ["G2_PI_CLASSIFICATION_CONFIG"]), "Cleanup of protected retained G2_PI_CLASSIFICATION_CONFIG passed.");
  for (const key of R2_G2_PROTECTED_KEYS) {
    rejects(() => assertAuxiliaryCleanupTargetsSafe(aux, [key]), `Cleanup of protected key ${key} passed.`);
  }
  expect(R2_G1_CLEANUP_ORDER.every((key) => { assertAuxiliaryCleanupTargetsSafe(aux, [key]); return true; }), "G1's own disposable chain must pass the cleanup-safety guard.");

  console.log(`Task 50/52 auxiliary fixture manifest tests: ${checks} / ${checks} PASS`);
}
run();
