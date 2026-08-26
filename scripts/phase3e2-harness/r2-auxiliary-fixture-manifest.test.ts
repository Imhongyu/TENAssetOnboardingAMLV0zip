import { bindCommittedFAuthUser, COMMITTED_F_PERSONAS, createCommittedFManifest } from "./committed-f-contract";
import {
  createR2AuxiliaryFixtureManifest, createR2CombinedFixtureView, validateCombinedFixtureRef,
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
  expect(Object.keys(aux.records).length === 17, "Auxiliary namespace did not contain exactly 17 keys.");
  expect(aux.records.FUND_A.table === "funds" && aux.records.FUND_A.parents[0].namespace === "COMMITTED_F"
    && aux.records.FUND_A.parents[0].key === "FIRM_A", "Fund FK graph is not typed.");
  expect(aux.records.PROFILE_ADMIN.profileId === "auth-admin" && aux.records.PROFILE_ADMIN.cleanupClass === "B", "Profile ownership/class is wrong.");
  validateCombinedFixtureRef(view, { namespace: "R2_AUXILIARY", key: "G1_LOCKED_ASSESSMENT", id: aux.records.G1_LOCKED_ASSESSMENT.id });
  rejects(() => validateCombinedFixtureRef(view, { namespace: "R2_AUXILIARY", key: "FUND_A", id: "wrong" }), "Wrong auxiliary ID passed.");
  rejects(() => validateCombinedFixtureRef(view, { namespace: "COMMITTED_F", key: "F1_CASE", id: aux.records.FUND_A.id }), "Namespace collision passed.");
  rejects(() => createR2CombinedFixtureView(committed, { ...aux, records: { ...aux.records, FUND_A: { ...aux.records.FUND_A, id: committed.fixtureIds.F1_CASE } } }), "Cross-manifest ID collision passed.");
  console.log(`Task 51 auxiliary fixture manifest tests: ${checks} / ${checks} PASS`);
}
run();