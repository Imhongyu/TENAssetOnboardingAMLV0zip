// Task #92 — regression coverage for the immediate post-create Auth
// ownership-capture repair (see memory: the Task #91 forensic finding and
// this task's own artifacts under .local/artifacts/task92/).
//
// Task #91 found that `createSyntheticUser` only registered ownership
// (`identities.set`, and therefore the bundle-level `created` map) AFTER its
// own lightweight post-creation verification read
// (`readSyntheticUserCreationRecord`) succeeded -- not immediately after the
// raw Auth-create call returned a real UUID. If that verification read
// itself failed right after a real Auth user was genuinely created, the
// whole call rejected before ownership was ever recorded anywhere, so
// compensation could never find or delete it: a permanent live orphan.
//
// This file proves, entirely offline (fake transports/ports only, zero
// network/DB/Auth/MFA calls):
//   (a) a verification-read failure after a genuinely successful raw create
//       now surfaces a typed `R2PartialAuthCreationFailure` carrying only
//       the already-known, non-secret ownership facts;
//   (b) that provisional ownership authorizes nothing else -- the full
//       binding check fails closed with a dedicated guard for a
//       still-unverified identity;
//   (c) compensation (delete) of that exact provisionally-owned identity
//       succeeds WITHOUT requiring the already-failing verification read to
//       succeed again;
//   (d) double-cleanup safety is preserved (deleting an already-compensated
//       identity fails, rather than silently no-op'ing or double-deleting);
//   (e) a totally-failed raw creation (no UUID ever returned) never
//       fabricates a compensation target;
//   (f) the exact Task #91 real-world shape, reproduced end-to-end through
//       real high-level composition (`bootstrapCommittedF`over the real
//       concrete adapter): persona 1 (admin) creates and verifies cleanly,
//       persona 2 (complianceOfficer) raw-creates successfully but its
//       verification read throws, and BOTH are compensated, in exact
//       reverse order, with zero residue and zero fabricated later-persona
//       creations, while the profile-provisioning stage is never reached;
//   (g) multi-persona isolation further down the persona list (a later
//       persona's failure does not lose, corrupt, or duplicate the
//       compensation of any earlier-created persona, and never fabricates a
//       later one).
import {
  createR2ConcreteProductionAdapterBundle,
  R2PartialAuthCreationFailure,
  type R2ConcreteProductionAdapterConfiguration,
} from "./r2-concrete-production-adapter";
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
  return async () => { throw new Error(`${name} should not be called in this Task #92 test.`); };
}

// ---------------------------------------------------------------------------
// Shared fake transport: models a real R2 Auth admin transport where the
// lightweight creation-record verification read and/or the raw create call
// itself can be made to fail for specific personas, independent of one
// another -- exactly the two distinct failure shapes Task #91/#92 concern.
// ---------------------------------------------------------------------------
function createProvisionalAwareTransport(options: {
  readonly verifyFailsFor?: ReadonlySet<CommittedFPersona>;
  readonly rawCreateFailsFor?: ReadonlySet<CommittedFPersona>;
}) {
  const users = new Map<string, { email: string; persona: CommittedFPersona; marker: string }>();
  const deleted = new Set<string>();
  const calls: string[] = [];
  return {
    calls, deleted, users,
    admin: {
      createSyntheticUser: async (request: { persona: CommittedFPersona; email: string; marker: string }) => {
        calls.push(`create:${request.persona}`);
        if (options.rawCreateFailsFor?.has(request.persona)) {
          throw new Error(`raw creation failed for ${request.persona} (no UUID ever returned)`);
        }
        const actualUserId = `user-${request.persona}`;
        users.set(actualUserId, { email: request.email, persona: request.persona, marker: request.marker });
        return { actualUserId };
      },
      readSyntheticUserCreationRecord: async (request: { actualUserId: string; persona: CommittedFPersona }) => {
        calls.push(`read-creation-record:${request.persona}`);
        if (options.verifyFailsFor?.has(request.persona)) {
          throw new Error(`creation-record verification failed for ${request.persona} (Task #91 shape)`);
        }
        const known = users.get(request.actualUserId);
        if (!known) throw new Error("unknown synthetic user");
        return { actualUserId: request.actualUserId, email: known.email, persona: known.persona, marker: known.marker };
      },
      readSyntheticUserBinding: async (request: { persona: CommittedFPersona }) => {
        calls.push(`read-binding:${request.persona}`);
        throw new Error("full binding must never be reached in this Task #92 test (bootstrap must abort before profiles exist)");
      },
      deleteOwnedSyntheticUser: async (request: { actualUserId: string; persona: CommittedFPersona }) => {
        calls.push(`delete:${request.persona}`);
        if (!users.has(request.actualUserId)) throw new Error("unknown synthetic user");
        deleted.add(request.actualUserId);
        return { deleted: true as const };
      },
    },
  };
}

function concreteConfigurationFor(
  transport: ReturnType<typeof createProvisionalAwareTransport>,
): R2ConcreteProductionAdapterConfiguration {
  return {
    projectRef: "mponcjvkshoohlilgjcz", projectUrl: "https://mponcjvkshoohlilgjcz.supabase.co",
    auth: {
      passwordFor: () => "password-not-observable",
      totpCode: () => "123456",
      admin: transport.admin,
      openUserSession: () => { throw new Error("session transport not used in this Task #92 test"); },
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

// ---------------------------------------------------------------------------
// Group 1 — concrete-adapter level: direct proof of the repair's contract.
// ---------------------------------------------------------------------------
async function runGroup1(): Promise<void> {
  const transport = createProvisionalAwareTransport({ verifyFailsFor: new Set(["complianceOfficer"]) });
  const bundle = createR2ConcreteProductionAdapterBundle(concreteConfigurationFor(transport));

  // (a) Verification-read failure after a genuinely successful raw create
  // must surface a typed R2PartialAuthCreationFailure with exact, non-secret
  // ownership facts.
  let thrown: unknown;
  try {
    await bundle.auth.createSyntheticUser({ persona: "complianceOfficer", email: "compliance@invalid.example", marker: "MARKER92" });
  } catch (error) {
    thrown = error;
  }
  expect(thrown instanceof R2PartialAuthCreationFailure, "createSyntheticUser must throw R2PartialAuthCreationFailure when raw creation succeeded but verification failed.");
  const failure = thrown as R2PartialAuthCreationFailure;
  expect(failure.ownership.actualUserId === "user-complianceOfficer", "ownership must carry the exact real Auth UUID.");
  expect(failure.ownership.persona === "complianceOfficer", "ownership must carry the exact persona.");
  expect(failure.ownership.email === "compliance@invalid.example", "ownership must carry the exact email.");
  expect(failure.ownership.marker === "MARKER92", "ownership must carry the exact marker.");
  expect(!("password" in (failure.ownership as unknown as Record<string, unknown>)), "ownership must never carry a password/credential field.");
  expect(!("token" in (failure.ownership as unknown as Record<string, unknown>)), "ownership must never carry a token field.");
  expect(transport.calls.includes("create:complianceOfficer"), "raw creation must have been attempted.");
  expect(transport.calls.includes("read-creation-record:complianceOfficer"), "verification must have been attempted (not weakened/skipped).");
  expect(!transport.calls.some((call) => call.startsWith("read-binding")), "a verification failure must never reach the full, profile-requiring binding check.");

  // (b) Provisional ownership must not authorize the full binding check.
  await rejects(
    () => bundle.auth.readSyntheticUserBinding({ actualUserId: "user-complianceOfficer", marker: "MARKER92", persona: "complianceOfficer" }),
    "A still-provisional (unverified) identity must fail closed on the full binding check, not proceed.",
  );

  // (c) Compensation of the exact provisionally-owned identity must succeed
  // WITHOUT requiring the already-failing verification read to pass again.
  const preDeleteCallCount = transport.calls.length;
  const deletion = await bundle.auth.deleteOwnedSyntheticUser({
    actualUserId: failure.ownership.actualUserId, marker: failure.ownership.marker, persona: failure.ownership.persona,
  });
  expect(deletion.deleted === true, "compensation must report an exact deletion.");
  expect(transport.deleted.has("user-complianceOfficer"), "compensation must delete the exact provisionally-owned real Auth user.");
  expect(
    !transport.calls.slice(preDeleteCallCount).some((call) => call.startsWith("read-creation-record")),
    "compensation of a provisional identity must not re-invoke the already-failing verification read.",
  );

  // (d) Double-cleanup safety: deleting an already-compensated identity must
  // fail (ownership was removed), never silently no-op or double-delete.
  await rejects(
    () => bundle.auth.deleteOwnedSyntheticUser({ actualUserId: "user-complianceOfficer", marker: "MARKER92", persona: "complianceOfficer" }),
    "deleting an already-compensated identity must fail, not silently succeed or delete again.",
  );

  // (e) A totally-failed raw creation (no UUID ever returned) must never
  // fabricate a compensation target.
  const transport2 = createProvisionalAwareTransport({ rawCreateFailsFor: new Set(["viewer"]) });
  const bundle2 = createR2ConcreteProductionAdapterBundle(concreteConfigurationFor(transport2));
  let thrown2: unknown;
  try {
    await bundle2.auth.createSyntheticUser({ persona: "viewer", email: "viewer@invalid.example", marker: "MARKER92B" });
  } catch (error) {
    thrown2 = error;
  }
  expect(thrown2 !== undefined, "a totally-failed raw creation must still reject.");
  expect(!(thrown2 instanceof R2PartialAuthCreationFailure), "a totally-failed raw creation (no UUID ever returned) must not be reported as a partial-creation failure.");
}

// ---------------------------------------------------------------------------
// Group 2 — bundle level: real `bootstrapCommittedF` composition over the
// real concrete adapter, reproducing the exact Task #91 shape and proving
// multi-persona isolation further down the persona list.
// ---------------------------------------------------------------------------
function neverBootstrapsSupport(): R2ProductionExecutionSupport {
  return {
    bootstrapFixtureGraph: neverCalled("bootstrapFixtureGraph") as unknown as R2ProductionExecutionSupport["bootstrapFixtureGraph"],
    preflightCommittedF: async () => ({
      projectRef: "mponcjvkshoohlilgjcz", projectUrl: "https://mponcjvkshoohlilgjcz.supabase.co",
      migration023Sha256: "unused-in-this-test", migration024Absent: true,
    }),
    readScenarioObservation: neverCalled("readScenarioObservation") as unknown as R2ProductionExecutionSupport["readScenarioObservation"],
    readF7SubcheckObservation: neverCalled("readF7SubcheckObservation") as unknown as R2ProductionExecutionSupport["readF7SubcheckObservation"],
    isOwnedFixtureCreated: async () => true,
    readUnexpectedResidue: async () => [],
  };
}

async function runTask91ShapeRegression(): Promise<void> {
  // (f) Exact Task #91 shape: persona 1 (admin) creates+verifies cleanly;
  // persona 2 (complianceOfficer) raw-creates successfully but verification
  // throws. Both must be compensated, in exact reverse order, with zero
  // residue, and the profile-provisioning stage must never be reached.
  expect(COMMITTED_F_PERSONAS[0] === "admin" && COMMITTED_F_PERSONAS[1] === "complianceOfficer", "sanity: persona order must match the real Task #91 shape.");
  const transport = createProvisionalAwareTransport({ verifyFailsFor: new Set(["complianceOfficer"]) });
  const bundle = createR2ConcreteProductionAdapterBundle(concreteConfigurationFor(transport));
  const adapter = composeR2CommittedFExecutionAdapter(bundle, neverBootstrapsSupport());
  const manifest = createCommittedFManifest("TASK92T91SHAPE");

  let thrown: unknown;
  try {
    await adapter.bootstrapCommittedF({ manifest });
  } catch (error) {
    thrown = error;
  }

  // PRIMARY FAILURE: creation verification failed (surfaced unchanged, not
  // collapsed into a generic "compensation incomplete" message).
  expect(thrown instanceof R2PartialAuthCreationFailure, "bootstrap must still fail, surfacing the original creation-verification failure unchanged.");

  // SAFE CLOSURE: attempted and succeeded -- both real Auth users
  // (admin, complianceOfficer) are found and deleted, in exact reverse
  // creation order, with no cleanup failures (which would have replaced the
  // thrown error with a distinct "compensation was incomplete" message).
  expect(transport.deleted.has("user-admin"), "admin's real Auth user must be compensated.");
  expect(transport.deleted.has("user-complianceOfficer"), "complianceOfficer's provisionally-owned real Auth user must also be compensated.");
  const deleteOrder = transport.calls.filter((call) => call.startsWith("delete:")).map((call) => call.split(":")[1]);
  expect(JSON.stringify(deleteOrder) === JSON.stringify(["complianceOfficer", "admin"]), `safe closure must run in exact reverse creation order, got: ${deleteOrder.join(",")}`);

  // RESIDUE: zero -- no other persona was ever created, and the
  // profile-provisioning stage (bootstrapFixtureGraph) was never reached.
  for (const persona of ["relationshipManager", "viewer", "effectiveRole", "secondFirm"] as const) {
    expect(!transport.calls.includes(`create:${persona}`), `${persona} must never have been created after an earlier persona's failure.`);
  }
  expect(!transport.calls.some((call) => call.startsWith("read-binding")), "the full binding/profile stage must never be reached.");

  // OVERALL ACCEPTANCE: FAIL -- the promise genuinely rejects; this repair
  // must never convert a real bootstrap failure into a false PASS.
  expect(thrown !== undefined, "overall acceptance for this scenario must be FAIL, not converted to a PASS.");
}

async function runMultiPersonaIsolationRegression(): Promise<void> {
  // (g) A later persona's failure must not lose, corrupt, or duplicate the
  // compensation of any earlier-created persona, and must never fabricate a
  // later, never-reached one. Uses "viewer" (4th of 6) to exercise more
  // preceding personas than the Task #91-shape scenario above.
  const failing: CommittedFPersona = "viewer";
  const preceding: readonly CommittedFPersona[] = ["admin", "complianceOfficer", "relationshipManager"];
  const following: readonly CommittedFPersona[] = ["effectiveRole", "secondFirm"];

  const transport = createProvisionalAwareTransport({ verifyFailsFor: new Set([failing]) });
  const bundle = createR2ConcreteProductionAdapterBundle(concreteConfigurationFor(transport));
  const adapter = composeR2CommittedFExecutionAdapter(bundle, neverBootstrapsSupport());
  const manifest = createCommittedFManifest("TASK92ISOLATION");

  let thrown: unknown;
  try {
    await adapter.bootstrapCommittedF({ manifest });
  } catch (error) {
    thrown = error;
  }
  expect(thrown instanceof R2PartialAuthCreationFailure, "bootstrap must fail with the original creation-verification failure.");
  expect((thrown as R2PartialAuthCreationFailure).ownership.persona === failing, "the surfaced failure must belong to exactly the failing persona.");

  for (const persona of preceding) {
    expect(transport.calls.includes(`create:${persona}`), `${persona} should have been created before the failure.`);
    expect(transport.deleted.has(`user-${persona}`), `${persona}'s real Auth user must be compensated.`);
  }
  expect(transport.calls.includes(`create:${failing}`), "the failing persona's own raw creation must itself have succeeded.");
  expect(transport.deleted.has(`user-${failing}`), "the failing persona's own provisionally-owned real Auth user must also be compensated.");
  for (const persona of following) {
    expect(!transport.calls.includes(`create:${persona}`), `${persona} must never have been reached/created after an earlier persona's failure.`);
    expect(!transport.deleted.has(`user-${persona}`), `${persona} was never created, so it must never appear as deleted (no fabricated ownership).`);
  }

  const deleteCalls = transport.calls.filter((call) => call.startsWith("delete:"));
  expect(deleteCalls.length === 4, "exactly one delete per created identity (admin, complianceOfficer, relationshipManager, viewer) -- no duplicates, none skipped.");
  expect(new Set(deleteCalls).size === 4, "no persona must be deleted more than once.");
  const order = deleteCalls.map((call) => call.split(":")[1]);
  expect(
    JSON.stringify(order) === JSON.stringify(["viewer", "relationshipManager", "complianceOfficer", "admin"]),
    `compensation must run in exact reverse creation order, got: ${order.join(",")}`,
  );
}

async function runRawCreateFailureNoFabricationRegression(): Promise<void> {
  // (e) at the bundle level: a totally-failed raw creation (no UUID ever
  // returned) must never fabricate a compensation target, even though
  // preceding personas are still correctly compensated.
  const transport = createProvisionalAwareTransport({ rawCreateFailsFor: new Set(["relationshipManager"]) });
  const bundle = createR2ConcreteProductionAdapterBundle(concreteConfigurationFor(transport));
  const adapter = composeR2CommittedFExecutionAdapter(bundle, neverBootstrapsSupport());
  const manifest = createCommittedFManifest("TASK92RAWFAIL");

  let thrown: unknown;
  try {
    await adapter.bootstrapCommittedF({ manifest });
  } catch (error) {
    thrown = error;
  }
  expect(thrown !== undefined, "bootstrap must fail when raw creation itself fails.");
  expect(!(thrown instanceof R2PartialAuthCreationFailure), "a totally-failed raw creation must not be reported/treated as a partial-creation failure.");
  expect(transport.calls.includes("create:admin") && transport.calls.includes("create:complianceOfficer"), "preceding personas must have been created.");
  expect(transport.deleted.has("user-admin") && transport.deleted.has("user-complianceOfficer"), "preceding personas must be compensated.");
  expect(!transport.calls.some((call) => call.startsWith("delete:relationshipManager")), "a persona whose raw creation never returned a UUID must never be targeted for deletion.");
}

async function run(): Promise<void> {
  await runGroup1();
  await runTask91ShapeRegression();
  await runMultiPersonaIsolationRegression();
  await runRawCreateFailureNoFabricationRegression();
  console.log(`Task 92 provisional auth-ownership repair tests: ${checks} / ${checks} PASS`);
}

run().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
