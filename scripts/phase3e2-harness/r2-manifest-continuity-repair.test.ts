// Task #61 -- RUNTIME MANIFEST CONTINUITY + CLEANUP OWNERSHIP REPAIR.
//
// Dedicated regression coverage for the defect found (but not fixed) in
// Task #58R1: `createR2ManifestBoundExecutionSupport`'s cleanup-ownership
// and residue-read logic used to compare manifest object references
// (`request.manifest !== manifest`), which is ALWAYS true once any of the 8
// generated-fixture IDs is captured -- i.e. on every real run, before the
// finally-block cleanup loop ever executes. That made `isOwnedFixtureCreated`
// unconditionally return `false`, silently skipping every Class-A cleanup
// DELETE while reporting no error at all (a silent no-op, not a failure).
//
// These tests exercise `createR2ManifestBoundExecutionSupport` and
// `assertCommittedFManifestContinuity` directly against fake
// `R2ManifestSupportPorts`, and separately exercise the composed adapter
// (`composeR2CommittedFExecutionAdapter`) to prove the class-based cleanup
// branch and the manifest-continuity gate compose correctly with zero real
// mutation calls for anything that must not be touched.
//
// No live Supabase/DB/HTTP/Auth/MFA calls. No migrations. No R2 contact.

import {
  COMMITTED_F_FIXTURE_KEYS,
  COMMITTED_F_GENERATED_BINDINGS,
  COMMITTED_F_PERSONAS,
  COMMITTED_F_BOOTSTRAP_FIRM_ID,
  assertCommittedFManifestContinuity,
  bindCommittedFAuthUser,
  captureCommittedFGeneratedFixtureId,
  createCommittedFManifest,
  type CleanupInstruction,
  type CommittedFFixtureKey,
  type CommittedFManifest,
  type CommittedFPersona,
} from "./committed-f-contract";
import {
  createR2ManifestBoundExecutionSupport,
  type R2ManifestFixtureRule,
  type R2ManifestSupportPorts,
  type R2MaterializedFixtureRow,
} from "./r2-concrete-production-adapter";
import { composeR2CommittedFExecutionAdapter } from "./r2-production-adapter-bundle";
import type { CommittedFAdapterBundle, CleanupReceipt } from "./production-adapters";
import { COMMITTED_F_PROJECT_REF } from "./committed-f-contract";

let checks = 0;
function expect(condition: boolean, message: string): void {
  checks += 1;
  if (!condition) throw new Error(`FAILED: ${message}`);
}
async function rejects(fn: () => Promise<unknown>, message: string): Promise<void> {
  try {
    await fn();
  } catch {
    checks += 1;
    return;
  }
  throw new Error(`FAILED (expected throw): ${message}`);
}

const GENERATED_KEYS = Object.values(COMMITTED_F_GENERATED_BINDINGS);
const RUN_ID = "TASK61CONTINUITYRUN";

const RULES: readonly R2ManifestFixtureRule[] = COMMITTED_F_FIXTURE_KEYS.map((key) => ({
  key,
  table: key === "FIRM_A" || key === "FIRM_B" ? "firms" : "committed_f_fixture",
  firm: "firm-a",
  retained: false,
}));

function rowsFor(manifest: CommittedFManifest): readonly R2MaterializedFixtureRow[] {
  return COMMITTED_F_FIXTURE_KEYS.map((key) => ({
    key,
    table: key === "FIRM_A" || key === "FIRM_B" ? "firms" : "committed_f_fixture",
    id: manifest.fixtureIds[key],
    marker: manifest.marker,
    firmId: manifest.fixtureIds.FIRM_A,
    foreignKeys: {},
    retained: false,
    consumers: [],
  }));
}

function boundBaseline(runId: string): CommittedFManifest {
  let manifest = createCommittedFManifest(runId);
  for (const persona of COMMITTED_F_PERSONAS) {
    manifest = bindCommittedFAuthUser(manifest, persona, `auth-${runId}-${persona}`);
  }
  return manifest;
}

/** Replays the real 8-capture sequence documented in COMMITTED_F_GENERATED_BINDINGS. */
function replayGeneratedCaptures(manifest: CommittedFManifest): CommittedFManifest {
  let next = manifest;
  for (const key of GENERATED_KEYS) {
    next = captureCommittedFGeneratedFixtureId(next, key, `runtime-${key}`);
  }
  return next;
}

function makePorts(overrides: Partial<R2ManifestSupportPorts> = {}): R2ManifestSupportPorts & {
  readonly revalidateCalls: { readonly instruction: CleanupInstruction; readonly manifest: CommittedFManifest }[];
} {
  const revalidateCalls: { readonly instruction: CleanupInstruction; readonly manifest: CommittedFManifest }[] = [];
  return {
    async bootstrapFixtureGraph(request) {
      return { manifest: request.manifest, fixtureGraphProvisioned: true as const, rows: rowsFor(request.manifest) };
    },
    preflightCommittedF: async () => ({
      projectRef: COMMITTED_F_PROJECT_REF, projectUrl: "https://fake.example", migration023Sha256: "fake", migration024Absent: true,
    }),
    readScenarioObservation: async () => ({ actualMutations: [], actualAuditEvents: [], actualSecurityEventCount: 0 }),
    readF7SubcheckObservation: async () => ({ actualMutations: [], actualAuditEvents: [], actualSecurityEventCount: 0 }),
    async revalidateFixtureOwnership(request) {
      revalidateCalls.push(request);
      // Models a real per-table existence check: only committed_f_fixture rows
      // whose ID is a genuine current fixture ID are "found".
      return request.instruction.table === "committed_f_fixture"
        && Object.values(request.manifest.fixtureIds).includes(request.instruction.id);
    },
    readUnexpectedResidue: async () => [],
    readRetainedReferents: async () => [],
    revalidateCalls,
    ...overrides,
  };
}

function instructionFor(
  manifest: CommittedFManifest,
  key: CommittedFFixtureKey,
  overrides: Partial<CleanupInstruction> = {},
): CleanupInstruction {
  return {
    class: "A",
    table: key === "FIRM_A" || key === "FIRM_B" ? "firms" : "committed_f_fixture",
    id: manifest.fixtureIds[key],
    ownerProof: `owned:${key}`,
    allowedOperation: "delete-exact",
    postcondition: "row-absent",
    ...overrides,
  };
}

async function bootstrapped(ports: R2ManifestSupportPorts, manifest: CommittedFManifest) {
  const support = createR2ManifestBoundExecutionSupport(ports, RULES);
  await support.bootstrapFixtureGraph({ manifest });
  return support;
}

async function main(): Promise<void> {
  // === 1. Defect reproduction: replay the real 8-capture sequence, prove
  // cleanup authorizes against the latest (Mn) manifest, not the stale M0
  // bootstrap snapshot. Before the fix, `isOwnedFixtureCreated` compared
  // `request.manifest !== manifest` by reference, which is true here for
  // every one of these calls (Mn is a fresh frozen object at every step) --
  // so the pre-fix code would have returned `false` unconditionally. ===
  {
    const ports = makePorts();
    const m0 = boundBaseline(RUN_ID);
    const support = await bootstrapped(ports, m0);
    let mn = m0;
    for (const key of GENERATED_KEYS) {
      mn = captureCommittedFGeneratedFixtureId(mn, key, `runtime-${key}`);
      expect(mn !== m0, `Mn must be reference-distinct from M0 after capturing "${key}" (this is what the old reference check broke on)`);
      const owned = await support.isOwnedFixtureCreated({ instruction: instructionFor(mn, key), manifest: mn });
      expect(owned === true, `cleanup ownership for freshly-captured generated key "${key}" must be authorized against the latest manifest`);
    }
    // A non-generated (deterministic) fixture must also still be recognized as owned against Mn.
    const owned = await support.isOwnedFixtureCreated({ instruction: instructionFor(mn, "F1_CASE"), manifest: mn });
    expect(owned === true, "cleanup ownership for a deterministic (non-generated) fixture must remain authorized against the fully-evolved manifest");
  }

  // === 2. Stale-M0 negative test: a manifest that is a genuinely foreign
  // run (not an evolution of the baseline) must FAIL CLOSED (throw), never
  // silently report "not owned". ===
  {
    const ports = makePorts();
    const m0 = boundBaseline(RUN_ID);
    const support = await bootstrapped(ports, m0);
    const foreign = boundBaseline("TASK61FOREIGNRUN");
    await rejects(
      () => support.isOwnedFixtureCreated({ instruction: instructionFor(foreign, "F1_CASE"), manifest: foreign }),
      "a foreign (different runId) manifest must be rejected with a thrown error, not treated as merely unowned",
    );
    await rejects(
      () => support.readUnexpectedResidue({ manifest: foreign }),
      "a foreign manifest must also be rejected by the residue read, not silently accepted",
    );
  }

  // === 3. Generated-ID-replacement test: cleanup must target the manifest's
  // CURRENT captured ID, never the bootstrap-time placeholder. ===
  {
    const ports = makePorts();
    const m0 = boundBaseline(RUN_ID);
    const support = await bootstrapped(ports, m0);
    const placeholderId = m0.fixtureIds.F3_CREATED_CASE;
    const mn = captureCommittedFGeneratedFixtureId(m0, "F3_CREATED_CASE", "runtime-F3_CREATED_CASE");
    expect(mn.fixtureIds.F3_CREATED_CASE !== placeholderId, "capture must actually replace the placeholder ID");

    const staleInstruction = instructionFor(m0, "F3_CREATED_CASE", { id: placeholderId });
    const staleOwned = await support.isOwnedFixtureCreated({ instruction: staleInstruction, manifest: mn });
    expect(staleOwned === false, "an instruction still targeting the stale placeholder ID must not be considered owned once the manifest has advanced");

    const liveInstruction = instructionFor(mn, "F3_CREATED_CASE");
    const liveOwned = await support.isOwnedFixtureCreated({ instruction: liveInstruction, manifest: mn });
    expect(liveOwned === true, "an instruction targeting the live captured ID must be considered owned");
  }

  // === 4. Manifest-level ownership-mismatch tests: each must be rejected via
  // the continuity check (thrown), never silently downgraded to "not owned". ===
  {
    const ports = makePorts();
    const m0 = boundBaseline(RUN_ID);
    const support = await bootstrapped(ports, m0);
    const mn = replayGeneratedCaptures(m0);

    // wrong run marker / run identity
    const wrongRunId = { ...mn, runId: "TASK61WRONGRUN" };
    await rejects(
      () => support.isOwnedFixtureCreated({ instruction: instructionFor(mn, "F1_CASE"), manifest: wrongRunId }),
      "a manifest with a mismatched runId must be rejected",
    );

    const wrongMarker = { ...mn, marker: "WRONGMARKER" };
    await rejects(
      () => support.isOwnedFixtureCreated({ instruction: instructionFor(mn, "F1_CASE"), manifest: wrongMarker }),
      "a manifest with a mismatched run marker must be rejected",
    );

    // wrong profile owner (Auth binding tampered for one persona)
    const wrongProfile: CommittedFManifest = {
      ...mn,
      auth: { ...mn.auth, admin: { ...mn.auth.admin, actualUserId: "some-other-user-id" } },
    };
    await rejects(
      () => support.isOwnedFixtureCreated({ instruction: instructionFor(mn, "F1_CASE"), manifest: wrongProfile }),
      "a manifest whose persona Auth binding (profile owner) was altered must be rejected",
    );

    // wrong firm / bootstrap anchor tamper attempt: FIRM_A is never a generated
    // key, so replacing its ID must be rejected exactly like any other
    // unauthorized deterministic-fixture replacement. (COMMITTED_F_BOOTSTRAP_FIRM_ID
    // itself is a reserved sentinel that manifests must never claim at all --
    // asserted separately below -- distinct from FIRM_A's own deterministic ID.)
    expect(mn.fixtureIds.FIRM_A !== COMMITTED_F_BOOTSTRAP_FIRM_ID, "sanity: a manifest's own FIRM_A fixture ID must never equal the reserved bootstrap-anchor sentinel");
    const wrongFirm: CommittedFManifest = {
      ...mn,
      fixtureIds: { ...mn.fixtureIds, FIRM_A: "f9999999-0000-0000-0000-000000000099" },
    };
    await rejects(
      () => support.isOwnedFixtureCreated({ instruction: instructionFor(mn, "F1_CASE"), manifest: wrongFirm }),
      "a manifest with a replaced bootstrap-anchor firm ID must be rejected",
    );

    // wrong namespace / fixture key set (extra key injected)
    const extraKeyFixtureIds = { ...mn.fixtureIds, INJECTED_FOREIGN_KEY: "f0000000-0000-0000-0000-000000000abc" };
    const wrongNamespace = { ...mn, fixtureIds: extraKeyFixtureIds } as unknown as CommittedFManifest;
    await rejects(
      () => support.isOwnedFixtureCreated({ instruction: instructionFor(mn, "F1_CASE"), manifest: wrongNamespace }),
      "a manifest with an injected foreign fixture key (namespace mismatch) must be rejected",
    );

    // unauthorized deterministic-id replacement (not one of the 8 generated keys)
    const unauthorizedReplacement: CommittedFManifest = {
      ...mn,
      fixtureIds: { ...mn.fixtureIds, F1_CASE: "f0000000-0000-0000-0000-0000000000f1" },
    };
    await rejects(
      () => support.isOwnedFixtureCreated({ instruction: instructionFor(mn, "F1_CASE"), manifest: unauthorizedReplacement }),
      "replacing a non-generated fixture's ID without contract authority must be rejected",
    );

    // sanity: assertCommittedFManifestContinuity itself agrees with all of the above directly
    await rejects(async () => assertCommittedFManifestContinuity(mn, wrongRunId), "assertCommittedFManifestContinuity must itself reject a wrong runId");
    await rejects(async () => assertCommittedFManifestContinuity(mn, wrongFirm), "assertCommittedFManifestContinuity must itself reject a tampered bootstrap anchor");
  }

  // === 5. Instruction-level mismatches: wrong row ID and wrong table must be
  // rejected (return false), and must never even reach a real ownership
  // revalidation call for a row that provably cannot be the right one. ===
  {
    const ports = makePorts();
    const m0 = boundBaseline(RUN_ID);
    const support = await bootstrapped(ports, m0);
    const mn = replayGeneratedCaptures(m0);

    const wrongId = instructionFor(mn, "F1_CASE", { id: "f0000000-0000-0000-0000-00000000dead" });
    const callsBefore = ports.revalidateCalls.length;
    const ownedWrongId = await support.isOwnedFixtureCreated({ instruction: wrongId, manifest: mn });
    expect(ownedWrongId === false, "an instruction targeting an ID absent from the manifest must not be considered owned");
    expect(ports.revalidateCalls.length === callsBefore, "an unowned-by-ID instruction must short-circuit before any real ownership revalidation call");

    const wrongTable = instructionFor(mn, "F1_CASE", { table: "some_other_table" });
    const ownedWrongTable = await support.isOwnedFixtureCreated({ instruction: wrongTable, manifest: mn });
    expect(ownedWrongTable === false, "an instruction whose table does not match the fixture's real table must not be considered owned");
  }

  // === 6. Non-Class-A / protected-retained targets must never be mutated,
  // regardless of ownership outcome, when composed through the full adapter
  // (composeR2CommittedFExecutionAdapter + a spied cleanup adapter). Zero
  // real mutation (cleanupClassA) calls for Class B/C/D instructions. ===
  {
    const cleanupCalls: CleanupInstruction[] = [];
    const bundle: CommittedFAdapterBundle = {
      projectRef: COMMITTED_F_PROJECT_REF,
      auth: {
        createSyntheticUser: async () => { throw new Error("not used in this test"); },
        readSyntheticUserBinding: async () => { throw new Error("not used in this test"); },
        createAal1Session: async () => { throw new Error("not used in this test"); },
      } as unknown as CommittedFAdapterBundle["auth"],
      behavioral: {} as unknown as CommittedFAdapterBundle["behavioral"],
      evidence: {} as unknown as CommittedFAdapterBundle["evidence"],
      cleanup: {
        async cleanupClassA(request) {
          cleanupCalls.push(...request.targets);
          const receipts: CleanupReceipt[] = request.targets.map((instruction) => ({
            instruction, ownershipVerified: true as const, affectedCount: 1 as const, postconditionSatisfied: true,
          }));
          return { receipts, unexpectedResidueCount: 0 };
        },
      },
    };
    const ports = makePorts();
    const m0 = boundBaseline(RUN_ID);
    const support = createR2ManifestBoundExecutionSupport(ports, RULES);
    // `isOwnedFixtureCreated`/`cleanupInstruction` on the composed adapter
    // delegate straight to `support`/`bundle.cleanup` without touching the
    // adapter's own bootstrap-tracked manifest, so priming `support` directly
    // (rather than driving the full `bootstrapCommittedF`, which would also
    // require a real `bundle.auth`) is sufficient and keeps this test focused
    // on the cleanup-ownership/composition question it targets.
    const adapter = composeR2CommittedFExecutionAdapter(bundle, support);
    await support.bootstrapFixtureGraph({ manifest: m0 });

    for (const [label, instruction] of [
      ["retain-until-disposal (Class B)", instructionFor(m0, "F1_CASE", { class: "B", allowedOperation: "retain-until-disposal" })],
      ["never-mutate (Class C)", instructionFor(m0, "F2_CASE", { class: "C", allowedOperation: "never-mutate" })],
      ["never-mutate (Class D, protected-retained)", instructionFor(m0, "F4_CASE", { class: "D", allowedOperation: "never-mutate" })],
    ] as const) {
      const receipt = await adapter.cleanupInstruction({ instruction, manifest: m0 });
      expect(receipt.action !== "deleted-exact", `a ${label} instruction must never receive a "deleted-exact" receipt`);
      expect(cleanupCalls.length === 0, `a ${label} instruction must never trigger a real cleanupClassA mutation call`);
    }
  }

  // === 7. Silent-no-op regression: a legitimate Class-A instruction against
  // the fully-evolved runtime manifest must produce a genuine, verified
  // mutation call -- never "0 mutation calls + reported success". This is
  // the exact defect: before the fix, this scenario silently skipped
  // cleanup entirely while reporting no error. ===
  {
    const cleanupCalls: CleanupInstruction[] = [];
    const bundle: CommittedFAdapterBundle = {
      projectRef: COMMITTED_F_PROJECT_REF,
      auth: {} as unknown as CommittedFAdapterBundle["auth"],
      behavioral: {} as unknown as CommittedFAdapterBundle["behavioral"],
      evidence: {} as unknown as CommittedFAdapterBundle["evidence"],
      cleanup: {
        async cleanupClassA(request) {
          cleanupCalls.push(...request.targets);
          const receipts: CleanupReceipt[] = request.targets.map((instruction) => ({
            instruction, ownershipVerified: true as const, affectedCount: 1 as const, postconditionSatisfied: true,
          }));
          return { receipts, unexpectedResidueCount: 0 };
        },
      },
    };
    const ports = makePorts();
    const m0 = boundBaseline(RUN_ID);
    const support = createR2ManifestBoundExecutionSupport(ports, RULES);
    const adapter = composeR2CommittedFExecutionAdapter(bundle, support);
    await support.bootstrapFixtureGraph({ manifest: m0 });
    const mn = replayGeneratedCaptures(m0);
    expect(mn !== m0, "sanity: the runtime manifest at cleanup time must be reference-distinct from the bootstrap manifest, exactly as in the real executor");

    const owned = await adapter.isOwnedFixtureCreated({ instruction: instructionFor(mn, "F3_CREATED_CASE"), manifest: mn });
    expect(owned === true, "ownership must be authorized for a legitimate Class-A generated fixture against the evolved manifest");
    const receipt = await adapter.cleanupInstruction({ instruction: instructionFor(mn, "F3_CREATED_CASE"), manifest: mn });
    expect(receipt.action === "deleted-exact", 'a legitimate Class-A cleanup must produce a "deleted-exact" receipt, never a silent no-op');
    expect(receipt.postconditionSatisfied === true, "a legitimate Class-A cleanup receipt must prove its postcondition");
    expect(cleanupCalls.length === 1, `a legitimate Class-A cleanup must trigger exactly one real mutation call (saw ${cleanupCalls.length})`);
  }

  console.log(`r2-manifest-continuity-repair.test.ts: ${checks} checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
