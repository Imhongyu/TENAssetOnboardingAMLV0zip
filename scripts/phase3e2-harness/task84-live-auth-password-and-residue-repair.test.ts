/**
 * Task #84 — local-only regression for the two live Task #57 findings.
 *
 * 1. Password boundary repair: `deriveR2SyntheticPassword` must always stay
 *    under bcrypt's 72 UTF-8 byte limit, regardless of marker/persona length,
 *    while remaining deterministic, complexity-compliant, and the sole
 *    source for both initial sign-in and the Task #76 post-ban proof.
 * 2. Residue-check repair: reproduces the exact live failure sequence
 *    (Auth bootstrap fails on persona 2, persona 1 is compensated and its
 *    absence independently verified, yet the lifecycle's final thrown error
 *    used to carry a spurious "...cleanup/closure/residue also failed"
 *    suffix) using REAL high-level production code
 *    (`createCommittedFProductionAdapterBundle`,
 *    `composeR2CommittedFExecutionAdapter`, `createR2ManifestBoundExecutionSupport`,
 *    `executeTask57Lifecycle`) with FAKE low-level I/O only.
 *
 * No network, database, or Auth/MFA calls occur anywhere in this file.
 */
import {
  createCommittedFProductionAdapterBundle,
  type CommittedFAdapterBundle,
} from "./production-adapters";
import { composeR2CommittedFExecutionAdapter } from "./r2-production-adapter-bundle";
import {
  createR2ManifestBoundExecutionSupport,
  type R2ManifestSupportPorts,
} from "./r2-concrete-production-adapter";
import { executeTask57Lifecycle, type Task57LifecycleAdapters } from "./task67-lifecycle-orchestrator";
import {
  COMMITTED_F_PERSONAS,
  createCommittedFManifest,
  createCommittedFPlanFromManifest,
} from "./committed-f-contract";
import { R2_PRODUCTION_G_IO_BRAND } from "./r2-g-production-adapter";
import type { G2Io, G2Request } from "./scenario-executor";
import { deriveR2SyntheticPassword } from "./r2-live-auth-transport";
import { PHASE3E2_MARKER_PREFIX, testMarker } from "./types";

let checkCount = 0;
function expect(condition: boolean, message: string): void {
  checkCount += 1;
  if (!condition) throw new Error(`FAILED: ${message}`);
}

function utf8ByteLength(value: string): number {
  return Buffer.byteLength(value, "utf8");
}

/** The pre-Task-#84 formula, reproduced ONLY to prove it would have failed. */
function oldUnboundedDerivation(request: { readonly marker: string; readonly persona: string }): string {
  return `Task58-${request.marker}-${request.persona}-Aa1!`;
}

// ---------------------------------------------------------------------------
// 1. Password boundary matrix
// ---------------------------------------------------------------------------
async function testPasswordBoundaryMatrix(): Promise<void> {
  const longestRunId = "A" + "B".repeat(48); // 49 chars: max allowed by assertRunId
  const longestMarker = testMarker(longestRunId);
  expect(longestMarker.length === PHASE3E2_MARKER_PREFIX.length + longestRunId.length, "sanity: longest marker length");

  const longestPersona = [...COMMITTED_F_PERSONAS].sort((a, b) => b.length - a.length)[0];
  expect(longestPersona === "relationshipManager", "expected relationshipManager to be the longest known persona");

  // The exact scenario that broke live: old formula on the longest realistic marker+persona pair.
  const oldPwd = oldUnboundedDerivation({ marker: longestMarker, persona: longestPersona });
  expect(utf8ByteLength(oldPwd) > 72, "the OLD derivation must be shown to exceed 72 bytes for a realistic long marker+persona (regression guard)");

  // A deliberately much-longer, adversarial input than anything the manifest could realistically produce.
  const adversarialMarker = "M".repeat(500);
  const adversarialPersona = "P".repeat(500);

  for (const [label, marker, persona] of [
    ["shortest persona", longestMarker, "admin"],
    ["longest known persona", longestMarker, longestPersona],
    ["every real persona", longestMarker, "secondFirm"],
    ["adversarial length input", adversarialMarker, adversarialPersona],
  ] as const) {
    const pwd = deriveR2SyntheticPassword({ marker, persona: persona as never, email: "x@invalid.example" });
    expect(utf8ByteLength(pwd) < 72, `[${label}] new derivation must stay under 72 UTF-8 bytes, got ${utf8ByteLength(pwd)}`);
    expect(/[A-Z]/.test(pwd) && /[a-z]/.test(pwd) && /[0-9]/.test(pwd) && /[!]/.test(pwd), `[${label}] password must contain upper/lower/digit/symbol`);
  }

  // Determinism: identical inputs -> identical output, every time, no persistence needed.
  const req = { marker: longestMarker, persona: longestPersona as never, email: "x@invalid.example" };
  const p1 = deriveR2SyntheticPassword(req);
  const p2 = deriveR2SyntheticPassword(req);
  const p3 = deriveR2SyntheticPassword(req);
  expect(p1 === p2 && p2 === p3, "deriveR2SyntheticPassword must be perfectly deterministic across repeated recomputation");

  // Different persona/marker -> different password (sufficient entropy, not a constant).
  const pOther = deriveR2SyntheticPassword({ marker: longestMarker, persona: "admin" as never, email: "x@invalid.example" });
  expect(pOther !== p1, "different persona must yield a different password");

  // Fixed length regardless of input length (bounded by construction, not truncation).
  const pShort = deriveR2SyntheticPassword({ marker: "PHASE3E2_TEST_A", persona: "admin" as never, email: "x@invalid.example" });
  const pLong = deriveR2SyntheticPassword({ marker: adversarialMarker, persona: adversarialPersona as never, email: "x@invalid.example" });
  expect(pShort.length === pLong.length, "password length must be constant regardless of marker/persona length (hash-derived, not truncated)");

  console.log("task84: password boundary matrix -", checkCount, "checks passed so far");
}

// ---------------------------------------------------------------------------
// 2. Exact live-failure-sequence reproduction (real high-level code, fake I/O)
// ---------------------------------------------------------------------------
async function testResidueCheckRepairReproducesLiveSequence(): Promise<void> {
  const runId = "TASK84RESIDUEREPRO01";
  const manifest = createCommittedFManifest(runId);
  const plan = createCommittedFPlanFromManifest(manifest);

  const createdIds: string[] = [];
  const deletedIds: string[] = [];

  const bundle: CommittedFAdapterBundle = createCommittedFProductionAdapterBundle(
    plan.projectRef,
    "https://mponcjvkshoohlilgjcz.supabase.co",
    {
      auth: {
        async createSyntheticUser(request) {
          if (createdIds.length >= 1) {
            // Mirrors the real live failure shape: persona 1 succeeds, persona 2 fails.
            throw new Error("R2 Auth admin createSyntheticUser failed (status 500).");
          }
          const id = `fake-auth-user-${request.persona}`;
          createdIds.push(id);
          return { actualUserId: id };
        },
        async readSyntheticUserBinding() { throw new Error("should not be called"); },
        async createAal1Session() { throw new Error("should not be called"); },
        async upgradeToAal2() { throw new Error("should not be called"); },
        async deleteOwnedSyntheticUser(request) {
          deletedIds.push(request.actualUserId);
          return { deleted: true as const };
        },
      },
      behavioral: {
        patchCaseDirectDmlDenied: async () => { throw new Error("unused"); },
        readCaseProjection: async () => { throw new Error("unused"); },
        createCase: async () => { throw new Error("unused"); },
        updateCaseDetails: async () => { throw new Error("unused"); },
        transitionCaseStatus: async () => { throw new Error("unused"); },
        setPiClassification: async () => { throw new Error("unused"); },
        recordReadinessResponse: async () => { throw new Error("unused"); },
        manageDecisionMaker: async () => { throw new Error("unused"); },
        createCpiAssessment: async () => { throw new Error("unused"); },
        linkCpiEvidence: async () => { throw new Error("unused"); },
        removeCpiEvidenceLink: async () => { throw new Error("unused"); },
      },
      evidence: {
        snapshotManifestState: async () => { throw new Error("unused"); },
        readEventLedger: async () => { throw new Error("unused"); },
      },
      cleanup: { cleanupClassA: async () => { throw new Error("unused"); } },
    },
  );

  let bootstrapFixtureGraphCalled = false;
  let lowLevelResidueReadCalled = false;
  const ports: R2ManifestSupportPorts = {
    async bootstrapFixtureGraph(request) {
      bootstrapFixtureGraphCalled = true;
      return { manifest: request.manifest, fixtureGraphProvisioned: true as const, rows: [] };
    },
    async preflightCommittedF() {
      return {
        projectRef: plan.projectRef,
        projectUrl: "https://mponcjvkshoohlilgjcz.supabase.co",
        migration023Sha256: plan.migration023Sha256,
        migration024Absent: true,
      };
    },
    async readScenarioObservation() { throw new Error("unused"); },
    async readF7SubcheckObservation() { throw new Error("unused"); },
    async revalidateFixtureOwnership() { throw new Error("unused"); },
    async readUnexpectedResidue() { lowLevelResidueReadCalled = true; return []; },
    async readRetainedReferents() { return []; },
  };

  const support = createR2ManifestBoundExecutionSupport(ports, []);
  const execution = composeR2CommittedFExecutionAdapter(bundle, support);
  const gIoAdapter = {
    [R2_PRODUCTION_G_IO_BRAND]: true as const,
    async executeG2() { throw new Error("should not be called -- F stage must fail before G runs"); },
  } as unknown as G2Io;

  const adapters: Task57LifecycleAdapters = {
    execution,
    gIoAdapter,
    bindGManifest: () => {},
    accessRevocation: {
      removeSyntheticMfaFactors: async () => { throw new Error("should not be called"); },
      revokeSyntheticUserSessions: async () => { throw new Error("should not be called"); },
      banSyntheticUser: async () => { throw new Error("should not be called"); },
      verifyFutureSignInDenied: async () => { throw new Error("should not be called"); },
      deactivateSyntheticProfile: async () => { throw new Error("should not be called"); },
    },
    retainedEvidence: { readRetainedEvidence: async () => { throw new Error("should not be called"); } },
  };

  let thrown: Error | undefined;
  try {
    await executeTask57Lifecycle(plan, adapters, { marker: plan.marker } as unknown as G2Request);
  } catch (error) {
    thrown = error instanceof Error ? error : new Error(String(error));
  }

  expect(thrown !== undefined, "lifecycle must still throw when bootstrap genuinely fails");
  expect(
    thrown!.message === "R2 Auth admin createSyntheticUser failed (status 500).",
    `repaired lifecycle must surface ONLY the original bootstrap error, got: ${thrown?.message}`,
  );
  expect(
    !thrown!.message.includes("also failed"),
    "repaired lifecycle must NOT append a spurious 'also failed' suffix for a genuinely clean early-compensated failure",
  );
  expect(createdIds.length === 1, "exactly one Auth user must have been created (persona 1) before the failure");
  expect(deletedIds.length === 1, "exact physical Auth delete count for the early-compensated identity must be exactly 1");
  expect(deletedIds[0] === createdIds[0], "the deleted identity must be exactly the one that was created (no other, no duplicate)");
  expect(!bootstrapFixtureGraphCalled, "the low-level SQL fixture bootstrap must never have been attempted in this scenario");
  expect(!lowLevelResidueReadCalled, "the low-level SQL residue read must never have been attempted -- nothing was ever materialized to check");

  console.log("task84: live-failure-sequence reproduction -", checkCount, "checks passed so far");
}

// ---------------------------------------------------------------------------
// 3. Fail-closed preservation: an ATTEMPTED-but-unconfirmed bootstrap must
//    still throw the original defensive error (this repair must not weaken
//    that distinct, non-demonstrated case).
// ---------------------------------------------------------------------------
async function testFailClosedPreservedForAttemptedButUnconfirmedBootstrap(): Promise<void> {
  const manifest = createCommittedFManifest("TASK84FAILCLOSEDCHECK1");
  const plan = createCommittedFPlanFromManifest(manifest);
  const ports: R2ManifestSupportPorts = {
    async bootstrapFixtureGraph(request) {
      // Real SQL call is attempted, but the support layer's own row-count
      // validation will reject this (rows.length !== expected), so its
      // internal `manifest` never gets set even though the call happened.
      return { manifest: request.manifest, fixtureGraphProvisioned: true as const, rows: [] };
    },
    async preflightCommittedF() { throw new Error("unused"); },
    async readScenarioObservation() { throw new Error("unused"); },
    async readF7SubcheckObservation() { throw new Error("unused"); },
    async revalidateFixtureOwnership() { throw new Error("unused"); },
    async readUnexpectedResidue() { throw new Error("must not be reached: real SQL residue read should not run in this synthetic probe"); },
    async readRetainedReferents() { return []; },
  };
  const support = createR2ManifestBoundExecutionSupport(ports, []);

  let bootstrapThrew = false;
  try {
    await support.bootstrapFixtureGraph({ manifest: plan.manifest });
  } catch {
    bootstrapThrew = true;
  }
  expect(bootstrapThrew, "sanity: bootstrapFixtureGraph must still reject the malformed row count");

  let residueThrew = false;
  let residueMessage = "";
  try {
    await support.readUnexpectedResidue({ manifest: plan.manifest });
  } catch (error) {
    residueThrew = true;
    residueMessage = error instanceof Error ? error.message : String(error);
  }
  expect(residueThrew, "readUnexpectedResidue must STILL throw (fail-closed) when bootstrap was attempted but never confirmed -- this repair is scoped only to the never-attempted case");
  expect(residueMessage === "R2 residue read occurred before fixture bootstrap.", "the original fail-closed message must be unchanged for this distinct case");

  console.log("task84: fail-closed preservation for attempted-but-unconfirmed bootstrap -", checkCount, "checks passed so far");
}

async function main(): Promise<void> {
  await testPasswordBoundaryMatrix();
  await testResidueCheckRepairReproducesLiveSequence();
  await testFailClosedPreservedForAttemptedButUnconfirmedBootstrap();
  console.log(`task84-live-auth-password-and-residue-repair.test.ts: ${checkCount} checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
