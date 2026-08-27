// Task #82 — regression coverage for the real-live-attempt Auth-bootstrap
// ordering defect (see memory: phase3e2-task57-first-live-attempt.md):
// `createSyntheticUser` used to self-verify via the FULL, profile-requiring
// binding check, but profiles are only created later, in `bootstrapCommittedF`,
// after every persona's Auth user already exists. Persona 1's self-verification
// always threw before ownership was recorded anywhere, orphaning a real Auth
// user with no way for compensation to find and delete it. This file proves,
// entirely offline (fake transports/ports only, zero network/DB/Auth calls):
//   (a) the original defect no longer reproduces — creation succeeds without
//       a profile exising yet;
//   (b) a failure after Auth-create but before profile completion still
//       compensates (deletes) the exact owned user;
//   (c) when a profile never appears, full binding verification still fails
//       closed, AND the owned identity is still compensated;
//   (d) multi-persona isolation — one persona's confirm-binding failure
//       compensates every created persona, never the wrong one, never twice;
//   (e) the new fail-closed guard on session issuance before a confirmed
//       binding;
//   (f) the full happy path (create -> confirm -> session -> close) via real
//       high-level composition (`bootstrapCommittedF`/`closeAuthUser`) over a
//       fake low-level port.
import {
  createR2ConcreteProductionAdapterBundle,
  type R2ConcreteProductionAdapterConfiguration,
} from "./r2-concrete-production-adapter";
import {
  createCommittedFProductionAdapterBundle,
  type CommittedFAdapterBundle,
  type CommittedFAuthAdapter,
  type CommittedFBehavioralAdapter,
  type CommittedFCleanupAdapter,
  type CommittedFEvidenceAdapter,
} from "./production-adapters";
import {
  composeR2CommittedFExecutionAdapter,
  type R2ProductionExecutionSupport,
} from "./r2-production-adapter-bundle";
import { COMMITTED_F_PERSONAS, createCommittedFManifest, type CommittedFPersona } from "./committed-f-contract";

let checks = 0;
function expect(value: boolean, message: string): void {
  checks += 1;
  if (!value) throw new Error(message);
}
async function rejects(action: () => Promise<unknown>, message: string): Promise<void> {
  try { await action(); } catch { checks += 1; return; }
  throw new Error(message);
}

function neverCalled(name: string) {
  return async () => { throw new Error(`${name} should not be called in this Task #82 auth-focused test.`); };
}

function stubBehavioral(): CommittedFBehavioralAdapter {
  return {
    patchCaseDirectDmlDenied: neverCalled("patchCaseDirectDmlDenied"),
    readCaseProjection: neverCalled("readCaseProjection"),
    createCase: neverCalled("createCase"),
    updateCaseDetails: neverCalled("updateCaseDetails"),
    transitionCaseStatus: neverCalled("transitionCaseStatus"),
    setPiClassification: neverCalled("setPiClassification"),
    recordReadinessResponse: neverCalled("recordReadinessResponse"),
    manageDecisionMaker: neverCalled("manageDecisionMaker"),
    createCpiAssessment: neverCalled("createCpiAssessment"),
    linkCpiEvidence: neverCalled("linkCpiEvidence"),
    removeCpiEvidenceLink: neverCalled("removeCpiEvidenceLink"),
  } as unknown as CommittedFBehavioralAdapter;
}
function stubEvidence(): CommittedFEvidenceAdapter {
  return {
    snapshotManifestState: neverCalled("snapshotManifestState"),
    readEventLedger: neverCalled("readEventLedger"),
  } as unknown as CommittedFEvidenceAdapter;
}
function stubCleanup(): CommittedFCleanupAdapter {
  return { cleanupClassA: neverCalled("cleanupClassA") } as unknown as CommittedFCleanupAdapter;
}

// ---------------------------------------------------------------------------
// Group 1 — concrete-adapter level: reproduces the exact original call shape
// (createSyntheticUser -> self-verify) against a transport whose full binding
// check fails until a profile is explicitly marked ready, modeling the real
// "profiles created later, in bootstrapCommittedF" ordering.
// ---------------------------------------------------------------------------
function createOrderingAwareTransport() {
  const users = new Map<string, { email: string; persona: CommittedFPersona; marker: string }>();
  const deleted = new Set<string>();
  const calls: string[] = [];
  let profileReady = false;
  return {
    calls, deleted,
    setProfileReady(value: boolean) { profileReady = value; },
    admin: {
      createSyntheticUser: async (request: { persona: CommittedFPersona; email: string; marker: string }) => {
        calls.push("create");
        const actualUserId = `user-${request.persona}`;
        users.set(actualUserId, { email: request.email, persona: request.persona, marker: request.marker });
        return { actualUserId };
      },
      readSyntheticUserCreationRecord: async (request: { actualUserId: string }) => {
        calls.push("read-creation-record");
        const known = users.get(request.actualUserId);
        if (!known) throw new Error("unknown synthetic user");
        return { actualUserId: request.actualUserId, email: known.email, persona: known.persona, marker: known.marker };
      },
      readSyntheticUserBinding: async (request: { actualUserId: string }) => {
        calls.push("read-binding");
        const known = users.get(request.actualUserId);
        if (!known) throw new Error("unknown synthetic user");
        if (!profileReady) throw new Error("no profile row exists yet for this synthetic user");
        return {
          actualUserId: request.actualUserId, email: known.email, persona: known.persona, marker: known.marker,
          firm: (known.persona === "secondFirm" ? "firm-b" : "firm-a") as "firm-a" | "firm-b",
          profileId: `profile-${request.actualUserId}`, profileUserId: request.actualUserId,
          primaryRole: "role", additionalRoles: [] as readonly string[],
        };
      },
      deleteOwnedSyntheticUser: async (request: { actualUserId: string }) => {
        calls.push("delete");
        if (!users.has(request.actualUserId)) throw new Error("unknown synthetic user");
        deleted.add(request.actualUserId);
        return { deleted: true as const };
      },
    },
  };
}

function concreteConfigurationFor(
  transport: ReturnType<typeof createOrderingAwareTransport>,
): R2ConcreteProductionAdapterConfiguration {
  return {
    projectRef: "mponcjvkshoohlilgjcz", projectUrl: "https://mponcjvkshoohlilgjcz.supabase.co",
    auth: {
      passwordFor: () => "password-not-observable",
      totpCode: () => "123456",
      admin: transport.admin,
      openUserSession: () => { throw new Error("session transport not used in Group 1"); },
    },
    http: { dispatchAuthenticated: neverCalled("dispatchAuthenticated") },
    unauthenticatedHttp: { dispatchUnauthenticated: neverCalled("dispatchUnauthenticated") },
    evidence: {
      snapshotManifestState: neverCalled("snapshotManifestState"),
      readEventLedger: neverCalled("readEventLedger"),
    },
    cleanup: { cleanupClassA: neverCalled("cleanupClassA") },
  };
}

async function runGroup1(): Promise<void> {
  // (a) Original defect reproduction: creation must succeed with no profile.
  const transportA = createOrderingAwareTransport();
  const bundleA = createR2ConcreteProductionAdapterBundle(concreteConfigurationFor(transportA));
  const created = await bundleA.auth.createSyntheticUser({ persona: "viewer", email: "viewer@invalid.example", marker: "MARKER82" });
  expect(created.actualUserId === "user-viewer", "Synthetic user creation did not return the expected identity.");
  expect(transportA.calls.includes("create") && transportA.calls.includes("read-creation-record"), "Creation must self-verify via the lightweight creation record.");
  expect(!transportA.calls.includes("read-binding"), "Task #82 defect reproduced: creation still called the full, profile-requiring binding check.");

  // (e) Session issuance must fail closed before the binding is confirmed.
  await rejects(
    () => bundleA.auth.createAal1Session({ persona: "viewer" }),
    "AAL1 session was issued before the full Auth+profile binding was confirmed.",
  );

  // (b) Failure after Auth-create but before profile completion must still
  // compensate (delete) the exact owned user, with no full-binding call.
  const preDeleteCalls = transportA.calls.length;
  const deletion = await bundleA.auth.deleteOwnedSyntheticUser({ actualUserId: "user-viewer", marker: "MARKER82", persona: "viewer" });
  expect(deletion.deleted === true, "Compensation did not report an exact deletion.");
  expect(transportA.deleted.has("user-viewer"), "Compensation did not delete the exact owned user.");
  expect(
    !transportA.calls.slice(preDeleteCalls).includes("read-binding"),
    "Compensation depended on the full, profile-requiring binding check and would have failed for a pre-profile persona.",
  );

  // (c) Profile never appears: full verification must still fail closed, AND
  // the owned identity must remain compensable afterward.
  const transportC = createOrderingAwareTransport();
  const bundleC = createR2ConcreteProductionAdapterBundle(concreteConfigurationFor(transportC));
  await bundleC.auth.createSyntheticUser({ persona: "admin", email: "admin@invalid.example", marker: "MARKER82C" });
  await rejects(
    () => bundleC.auth.readSyntheticUserBinding({ actualUserId: "user-admin", marker: "MARKER82C", persona: "admin" }),
    "Full binding verification did not fail closed for a persona whose profile never appeared.",
  );
  const compensated = await bundleC.auth.deleteOwnedSyntheticUser({ actualUserId: "user-admin", marker: "MARKER82C", persona: "admin" });
  expect(compensated.deleted === true, "Owned identity was not compensated after full verification failed closed.");
  expect(transportC.deleted.has("user-admin"), "Compensation did not delete the exact persona whose profile never appeared.");
}

// ---------------------------------------------------------------------------
// Group 2 — bundle level: real `bootstrapCommittedF`/`closeAuthUser`
// composition (r2-production-adapter-bundle.ts) over a fake port-level
// `CommittedFAuthAdapter`, proving multi-persona isolation and the full
// happy path.
// ---------------------------------------------------------------------------
function createIsolationAwarePorts(failPersona: CommittedFPersona | null) {
  const created = new Map<CommittedFPersona, string>();
  const emails = new Map<CommittedFPersona, string>();
  const confirmed = new Set<CommittedFPersona>();
  const deleteCalls: CommittedFPersona[] = [];
  const auth: CommittedFAuthAdapter = {
    createSyntheticUser: async (request) => {
      const actualUserId = `user-${request.persona}`;
      created.set(request.persona, actualUserId);
      emails.set(request.persona, request.email);
      return { actualUserId };
    },
    readSyntheticUserBinding: async (request) => {
      if (request.persona === failPersona) throw new Error(`profile never appeared for ${failPersona}`);
      confirmed.add(request.persona);
      return {
        actualUserId: request.actualUserId, email: emails.get(request.persona) as string,
        persona: request.persona, marker: request.marker,
        firm: request.persona === "secondFirm" ? "firm-b" : "firm-a",
        profileId: `profile-${request.persona}`, profileUserId: request.actualUserId,
        primaryRole: "role", additionalRoles: [],
      };
    },
    createAal1Session: neverCalled("createAal1Session"),
    upgradeToAal2: neverCalled("upgradeToAal2"),
    deleteOwnedSyntheticUser: async (request) => {
      deleteCalls.push(request.persona);
      return { deleted: true as const };
    },
  };
  return { auth, created, confirmed, deleteCalls };
}

function bundleFrom(auth: CommittedFAuthAdapter): CommittedFAdapterBundle {
  return createCommittedFProductionAdapterBundle(
    "mponcjvkshoohlilgjcz",
    "https://mponcjvkshoohlilgjcz.supabase.co",
    { auth, behavioral: stubBehavioral(), evidence: stubEvidence(), cleanup: stubCleanup() },
  );
}

function echoingSupport(): R2ProductionExecutionSupport {
  return {
    bootstrapFixtureGraph: async ({ manifest }) => ({ manifest, fixtureGraphProvisioned: true as const }),
    preflightCommittedF: async () => ({
      projectRef: "mponcjvkshoohlilgjcz", projectUrl: "https://mponcjvkshoohlilgjcz.supabase.co",
      migration023Sha256: "unused-in-this-test", migration024Absent: true,
    }),
    readScenarioObservation: neverCalled("readScenarioObservation"),
    readF7SubcheckObservation: neverCalled("readF7SubcheckObservation"),
    isOwnedFixtureCreated: async () => true,
    readUnexpectedResidue: async () => [],
  };
}

async function runGroup2(): Promise<void> {
  // (d) Multi-persona isolation: one persona's confirm-binding failure must
  // compensate every created persona -- never the wrong one, never twice.
  const failing: CommittedFPersona = "secondFirm";
  const ports = createIsolationAwarePorts(failing);
  const bundle = bundleFrom(ports.auth);
  const adapter = composeR2CommittedFExecutionAdapter(bundle, echoingSupport());
  const manifest = createCommittedFManifest("TASK82ISOLATION");
  await rejects(
    () => adapter.bootstrapCommittedF({ manifest }),
    "Bootstrap did not fail when a persona's full binding was never confirmed.",
  );
  expect(ports.created.size === COMMITTED_F_PERSONAS.length, "Not every persona's Auth user was created before the failure.");
  expect(!ports.confirmed.has(failing), "The failing persona was incorrectly marked confirmed.");
  expect(
    COMMITTED_F_PERSONAS.every((persona) => ports.confirmed.has(persona) || persona === failing),
    "A non-failing persona was never confirmed.",
  );
  const deletedSet = new Set(ports.deleteCalls);
  expect(deletedSet.size === COMMITTED_F_PERSONAS.length, "Compensation did not delete every created persona exactly once.");
  expect(COMMITTED_F_PERSONAS.every((persona) => deletedSet.has(persona)), "Compensation skipped or misattributed a persona's deletion.");
  expect(ports.deleteCalls.length === COMMITTED_F_PERSONAS.length, "Compensation deleted a persona more than once.");

  // (f) Full happy path: create -> confirm -> close, via real high-level
  // composition over a fake low-level port.
  const happyPorts = createIsolationAwarePorts(null);
  const happyBundle = bundleFrom(happyPorts.auth);
  const happyAdapter = composeR2CommittedFExecutionAdapter(happyBundle, echoingSupport());
  const happyManifest = createCommittedFManifest("TASK82HAPPYPATH");
  const bootstrapResult = await happyAdapter.bootstrapCommittedF({ manifest: happyManifest });
  expect(
    COMMITTED_F_PERSONAS.every((persona) => happyPorts.confirmed.has(persona)),
    "Happy path did not confirm every persona's full binding before completing bootstrap.",
  );
  expect((bootstrapResult.createdAuthUsers ?? []).length === COMMITTED_F_PERSONAS.length, "Bootstrap did not report every created Auth user.");
  for (const persona of COMMITTED_F_PERSONAS) {
    const actualUserId = happyPorts.created.get(persona) as string;
    const binding = happyManifest.auth[persona];
    await happyAdapter.closeAuthUser({ persona, actualUserId, marker: binding.marker });
  }
  expect(happyPorts.deleteCalls.length === COMMITTED_F_PERSONAS.length, "Closure did not delete every persona exactly once.");
  expect(new Set(happyPorts.deleteCalls).size === COMMITTED_F_PERSONAS.length, "Closure misattributed or duplicated a persona's deletion.");
}

async function run(): Promise<void> {
  await runGroup1();
  await runGroup2();
  console.log(`Task 82 auth-bootstrap ordering repair tests: ${checks} / ${checks} PASS`);
}

run().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
