import { spawnSync } from "node:child_process";
import { createHmac } from "node:crypto";
import {
  assertCleanupOperationReady,
  assertManifestIsTestScoped,
  assertReviewOnlyMode,
  assertSafeCleanupPlan,
  createTypedCleanupTarget,
  generateCleanupOperation,
  redact,
} from "./safety";
import {
  assertBehavioralSessionContext,
  assertSyntheticPersonaBinding,
  createLiveAuthLifecycleAdapters,
  createLiveAuthMutationGuard,
  EndOfRunCleanupError,
  endOfRunPersonaCleanup,
  LIFECYCLE_FAILURE_PLANS,
  LifecycleError,
  runMfaLifecycle,
  type AuthLifecycleAdapters,
  type EphemeralSession,
  type SyntheticPersonaBinding,
} from "./provisioning-design";
import {
  assertBoundedCommittedConcurrencyPlan,
  assertLaneFinalState,
  assertRollbackLaneReady,
  gateLiveMutation,
  type BoundedCommittedConcurrencyPlan,
  type Lane2FinalState,
} from "./stages";
import {
  assertTransactionallyPossibleTimeline,
  CONCURRENCY_PLAN,
  type ConcurrencyScenario,
} from "./concurrency-design";
import {
  buildTypedCleanupPlan,
  CLEANUP_ORDER,
  CLEANUP_RULES,
  UNRESOLVED_REPOSITORY_DEPENDENCIES,
  verifyLaneFinalState,
} from "./cleanup-design";
import { createFixtureManifest, type FixtureManifest, type PersonaKey } from "./types";

let checkCount = 0;
const EMPTY_ENV_PROBE = "PHASE3E2_EMPTY_ENV_PROBE";

function expect(condition: boolean, message: string): void {
  checkCount += 1;
  if (!condition) throw new Error(message);
}

function expectThrows(fn: () => void, message: string): void {
  try {
    fn();
  } catch {
    checkCount += 1;
    return;
  }
  throw new Error(message);
}

async function expectRejects(fn: () => Promise<unknown>, message: string): Promise<unknown> {
  try {
    await fn();
  } catch (error) {
    checkCount += 1;
    return error;
  }
  throw new Error(message);
}

type MockCall =
  | { readonly op: "createUser"; readonly userId: string }
  | { readonly op: "deleteUser"; readonly userId: string }
  | { readonly op: "signIn" }
  | { readonly op: "mfaEnroll" }
  | { readonly op: "mfaChallenge" }
  | { readonly op: "mfaVerify"; readonly codeLength: number }
  | { readonly op: "currentAal" }
  | { readonly op: "signOut" };

type MockFailurePoint =
  | "createUser"
  | "signIn"
  | "mfaEnroll"
  | "mfaChallenge"
  | "mfaVerify"
  | "currentAal"
  | "signOut"
  | "deleteUser";

interface MockAdapterOptions {
  readonly failAt?: MockFailurePoint;
  readonly alsoFailAt?: MockFailurePoint;
  readonly wrongCreatedId?: boolean;
  /** With wrongCreatedId: the created ID's binding belongs to a foreign run. */
  readonly createdUserForeignBinding?: boolean;
  readonly wrongBindingPersona?: boolean;
  readonly wrongSessionIdentity?: "userId" | "marker" | "persona";
  readonly aalResult?: "aal1" | "aal2";
  readonly authorizationState?: {
    revoked: boolean;
    readonly revokeAfterCreateUser?: boolean;
  };
}

function createMockAdapters(
  manifest: FixtureManifest,
  persona: PersonaKey,
  options: MockAdapterOptions = {},
): { adapters: AuthLifecycleAdapters; calls: MockCall[]; createdUsers: Set<string> } {
  const calls: MockCall[] = [];
  const createdUsers = new Set<string>();
  const WRONG_CREATED_ID = "00000000-0000-5000-8000-000000000000";
  const fails = (failurePoint: MockFailurePoint): boolean =>
    options.failAt === failurePoint || options.alsoFailAt === failurePoint;
  const adapters: AuthLifecycleAdapters = {
    kind: "local-mock",
    assertMutationAuthorized() {
      if (options.authorizationState?.revoked) {
        throw new Error("local authorization model is revoked");
      }
    },
    async createUser(request) {
      if (fails("createUser")) throw new Error("mock create failure");
      const actualId = options.wrongCreatedId ? WRONG_CREATED_ID : request.id;
      calls.push({ op: "createUser", userId: actualId });
      createdUsers.add(actualId);
      if (options.authorizationState?.revokeAfterCreateUser) {
        options.authorizationState.revoked = true;
      }
      return { userId: actualId };
    },
    async deleteUser(userId) {
      calls.push({ op: "deleteUser", userId });
      if (fails("deleteUser")) throw new Error("mock delete failure");
      createdUsers.delete(userId);
    },
    async fetchUserBinding(userId) {
      if (userId === WRONG_CREATED_ID && options.createdUserForeignBinding) {
        return { userId, persona: "concurrencyA" as PersonaKey, marker: "PHASE3E2_TEST_FOREIGNRUN" };
      }
      const binding: SyntheticPersonaBinding = {
        userId,
        persona: options.wrongBindingPersona ? ("relationshipManager" as PersonaKey) : persona,
        marker: manifest.marker,
      };
      return binding;
    },
    async signIn() {
      if (fails("signIn")) throw new Error("mock sign-in failure");
      calls.push({ op: "signIn" });
    },
    async currentSessionIdentity() {
      const identity: SyntheticPersonaBinding = {
        userId: options.wrongSessionIdentity === "userId"
          ? "00000000-0000-5000-8000-00000000000f"
          : manifest.users[persona],
        persona: options.wrongSessionIdentity === "persona"
          ? ("relationshipManager" as PersonaKey)
          : persona,
        marker: options.wrongSessionIdentity === "marker"
          ? "PHASE3E2_TEST_OTHERRUN"
          : manifest.marker,
      };
      return identity;
    },
    async mfaEnroll() {
      if (fails("mfaEnroll")) throw new Error("mock enroll failure");
      calls.push({ op: "mfaEnroll" });
      return { factorId: "FAKE_LOCAL_FACTOR_SENTINEL", totpSecret: "JBSWY3DPEHPK3PXP" };
    },
    async mfaChallenge() {
      if (fails("mfaChallenge")) throw new Error("mock challenge failure");
      calls.push({ op: "mfaChallenge" });
      return { challengeId: "FAKE_LOCAL_CHALLENGE_SENTINEL" };
    },
    async mfaVerify(_factorId, _challengeId, code) {
      if (fails("mfaVerify")) throw new Error("mock verify failure");
      calls.push({ op: "mfaVerify", codeLength: code.length });
    },
    async currentAal() {
      if (fails("currentAal")) throw new Error("mock AAL read failure");
      calls.push({ op: "currentAal" });
      return options.aalResult ?? "aal2";
    },
    async signOut() {
      calls.push({ op: "signOut" });
      if (fails("signOut")) throw new Error("mock signout failure");
    },
  };
  return { adapters, calls, createdUsers };
}

async function runLifecycleControls(manifest: FixtureManifest): Promise<void> {
  const approval = `APPROVE_${manifest.runId}`;

  // Happy path: full MFA lifecycle to AAL2 through the actual lifecycle code.
  {
    const { adapters, calls, createdUsers } = createMockAdapters(manifest, "admin");
    const session = await runMfaLifecycle(manifest, "admin", approval, adapters);
    expect(session.aal === "aal2", "Lifecycle did not reach AAL2.");
    expect(session.userId === manifest.users.admin, "Lifecycle bound the wrong synthetic identity.");
    expect(calls.some((call) => call.op === "mfaVerify" && call.codeLength === 6),
      "Lifecycle did not verify with an in-memory 6-digit TOTP code.");
    // End-of-run path: checked cleanup succeeds and reports the exact user.
    const cleaned = await endOfRunPersonaCleanup(session, manifest, adapters);
    expect(cleaned.status === "cleaned" && cleaned.deletedUserId === manifest.users.admin,
      "End-of-run cleanup did not delete the exact synthetic user.");
    expect(createdUsers.size === 0, "End-of-run cleanup left a synthetic user behind.");
  }

  // Approval gate: no adapter mutation happens without run-scoped approval.
  {
    const { adapters, calls } = createMockAdapters(manifest, "admin");
    await expectRejects(
      () => runMfaLifecycle(manifest, "admin", undefined, adapters),
      "Lifecycle mutated without explicit run-scoped approval.",
    );
    expect(calls.length === 0, "Lifecycle called an adapter before approval was checked.");
  }

  // The real live-adapter factory fails before constructing any client unless
  // it receives the separate opaque live authorization; the ordinary
  // run-scoped approval is deliberately insufficient.
  expectThrows(
    () => createLiveAuthLifecycleAdapters(manifest, "admin", approval, undefined),
    "Live Auth adapter factory accepted a missing opaque live authorization.",
  );

  // The production factory guard is tested directly before client creation:
  // fake local authorization material proves that every exact identity field
  // is bound without constructing a Supabase client.
  {
    process.env.PHASE3E2_HARNESS_EXECUTE = "AUTHORIZED_LIVE_ONLY";
    process.env.PHASE3E2_HARNESS_LIVE_AUTHORIZATION_SECRET = "FAKE_LOCAL_LIVE_GATE_SECRET";
    try {
      const liveAuthorization = createHmac("sha256", "FAKE_LOCAL_LIVE_GATE_SECRET")
        .update(`${manifest.runId}\u0000${manifest.marker}\u0000admin`)
        .digest("base64url");
      const guard = createLiveAuthMutationGuard(manifest, "admin", liveAuthorization);
      expectThrows(
        () => guard.assertCreateRequest({
          id: manifest.users.admin,
          email: "admin-with-wrong-email@invalid.example",
          password: "FAKE_LOCAL_PASSWORD_SENTINEL",
          marker: manifest.marker,
          persona: "admin",
        }),
        "Factory-bound live mutation guard accepted creation with a non-synthetic email.",
      );
      expectThrows(
        () => guard.assertDeleteUserId(manifest.users.viewer),
        "Factory-bound live mutation guard accepted deletion for a foreign user.",
      );
    } finally {
      delete process.env.PHASE3E2_HARNESS_EXECUTE;
      delete process.env.PHASE3E2_HARNESS_LIVE_AUTHORIZATION_SECRET;
    }
  }

  // The actual lifecycle checks the adapter authorization immediately before
  // createUser, so even a live-shaped adapter cannot begin an Auth mutation
  // when its gate is absent.
  {
    const { adapters, calls } = createMockAdapters(manifest, "admin");
    const liveShapedBlockedAdapter: AuthLifecycleAdapters = {
      ...adapters,
      kind: "live",
      assertMutationAuthorized() {
        throw new Error("local live-mutation gate intentionally absent");
      },
    };
    const error = await expectRejects(
      () => runMfaLifecycle(manifest, "admin", approval, liveShapedBlockedAdapter),
      "Lifecycle accepted a live-shaped adapter without mutation authorization.",
    );
    expect(error instanceof LifecycleError && error.failurePoint === "user-create",
      "Blocked live-shaped mutation was not classified before user creation.");
    expect(calls.length === 0, "Lifecycle invoked a mutation-capable adapter despite a missing live gate.");
  }

  // Direct R3.2.1 authorization-revocation control: createUser succeeds while
  // authorized, the injected local authorization is then revoked, and the
  // real lifecycle blocks its next mutation-capable step before that adapter,
  // any MFA adapter, or a client/network seam can run.
  {
    const authorizationState = { revoked: false, revokeAfterCreateUser: true };
    const { adapters, calls, createdUsers } = createMockAdapters(manifest, "viewer", {
      authorizationState,
    });
    const error = await expectRejects(
      () => runMfaLifecycle(manifest, "viewer", approval, adapters),
      "Lifecycle continued after authorization was revoked between mutations.",
    );
    expect(authorizationState.revoked, "Local authorization model did not revoke after the earlier mutation.");
    expect(error instanceof LifecycleError && error.failurePoint === "sign-in"
      && error.compensation.status === "compensation-failed",
    "Revoked authorization was not rejected at the later lifecycle mutation step.");
    expect(calls.some((call) => call.op === "createUser"),
      "The earlier authorized lifecycle mutation did not succeed.");
    expect(!calls.some((call) => call.op === "signIn"),
      "The later sign-in mutation adapter ran after authorization was revoked.");
    expect(!calls.some((call) => call.op === "mfaEnroll"
      || call.op === "mfaChallenge"
      || call.op === "mfaVerify"),
    "An MFA mutation ran after authorization was revoked.");
    expect(adapters.kind === "local-mock",
      "Authorization-revocation control entered a non-local adapter seam.");
    createdUsers.clear();
  }

  // Every post-creation failure point compensates with checked deletion.
  const compensatedFailures = ["signIn", "mfaEnroll", "mfaChallenge", "mfaVerify", "currentAal"] as const;
  for (const failAt of compensatedFailures) {
    const { adapters, calls, createdUsers } = createMockAdapters(manifest, "viewer", { failAt });
    const error = await expectRejects(
      () => runMfaLifecycle(manifest, "viewer", approval, adapters),
      `Lifecycle failure at ${failAt} was not surfaced.`,
    );
    expect(error instanceof LifecycleError && error.compensation.status === "compensated",
      `Failure at ${failAt} did not run compensating cleanup.`);
    expect(calls.some((call) => call.op === "deleteUser" && call.userId === manifest.users.viewer),
      `Compensation for ${failAt} did not delete the exact created user.`);
    expect(createdUsers.size === 0, `Compensation for ${failAt} left a synthetic user behind.`);
  }

  // AAL failure (verified but stuck at aal1) also compensates.
  {
    const { adapters, createdUsers } = createMockAdapters(manifest, "viewer", { aalResult: "aal1" });
    const error = await expectRejects(
      () => runMfaLifecycle(manifest, "viewer", approval, adapters),
      "AAL1-stuck session was accepted as AAL2.",
    );
    expect(error instanceof LifecycleError && error.failurePoint === "aal-check"
      && error.compensation.status === "compensated", "AAL failure did not compensate.");
    expect(createdUsers.size === 0, "AAL failure compensation left a synthetic user behind.");
  }

  // A pre-creation failure requires no compensation and deletes nothing.
  {
    const { adapters, calls } = createMockAdapters(manifest, "viewer", { failAt: "createUser" });
    const error = await expectRejects(
      () => runMfaLifecycle(manifest, "viewer", approval, adapters),
      "user-create failure was not surfaced.",
    );
    expect(error instanceof LifecycleError && error.compensation.status === "not-required",
      "user-create failure incorrectly attempted compensation.");
    expect(!calls.some((call) => call.op === "deleteUser"), "user-create failure deleted a user.");
  }

  // Session identity proof: a real session authenticated as the wrong user,
  // wrong run marker, or wrong persona is rejected after sign-in and before
  // any MFA mutation, with checked compensation.
  for (const wrongSessionIdentity of ["userId", "marker", "persona"] as const) {
    const { adapters, calls, createdUsers } = createMockAdapters(manifest, "viewer", {
      wrongSessionIdentity,
    });
    const error = await expectRejects(
      () => runMfaLifecycle(manifest, "viewer", approval, adapters),
      `Wrong real-session ${wrongSessionIdentity} was accepted before MFA mutation.`,
    );
    expect(error instanceof LifecycleError && error.failurePoint === "persona-binding"
      && error.compensation.status === "compensated",
      `Wrong real-session ${wrongSessionIdentity} did not compensate as a binding failure.`);
    expect(!calls.some((call) => call.op === "mfaEnroll" || call.op === "mfaChallenge" || call.op === "mfaVerify"),
      `An MFA mutation ran despite a wrong real-session ${wrongSessionIdentity}.`);
    expect(createdUsers.size === 0,
      `Wrong real-session ${wrongSessionIdentity} compensation left a synthetic user behind.`);
  }

  // Identity mismatch after creation: compensation targets the ACTUAL
  // created ID (proven run-owned), never the manifest ID by assumption.
  {
    const { adapters, calls, createdUsers } = createMockAdapters(manifest, "viewer", { wrongCreatedId: true });
    const error = await expectRejects(
      () => runMfaLifecycle(manifest, "viewer", approval, adapters),
      "Wrong created identity was accepted.",
    );
    expect(error instanceof LifecycleError && error.failurePoint === "persona-binding",
      "Identity mismatch was not classified as a binding failure.");
    expect(error instanceof LifecycleError && error.compensation.status === "compensated"
      && error.compensation.deletedUserId === "00000000-0000-5000-8000-000000000000",
      "Mismatch compensation did not delete the actual created user.");
    expect(!calls.some((call) => call.op === "deleteUser" && call.userId === manifest.users.viewer),
      "Mismatch compensation deleted a user holding the manifest ID.");
    expect(createdUsers.size === 0, "Mismatch compensation left the actually created user orphaned.");
  }

  // Identity mismatch where the created ID belongs to a foreign run: fail
  // closed with unreconciled residue, delete nothing.
  {
    const { adapters, calls } = createMockAdapters(manifest, "viewer", {
      wrongCreatedId: true,
      createdUserForeignBinding: true,
    });
    const error = await expectRejects(
      () => runMfaLifecycle(manifest, "viewer", approval, adapters),
      "Foreign-owned created identity was accepted.",
    );
    expect(error instanceof LifecycleError && error.compensation.status === "compensation-failed",
      "Foreign-owned created user was not reported as unreconciled residue.");
    expect(!calls.some((call) => call.op === "deleteUser"),
      "A user was deleted despite a failed ownership proof of the created ID.");
  }

  // Ownership check blocks deletion when the stored binding is wrong persona.
  {
    const { adapters, calls } = createMockAdapters(manifest, "viewer", {
      failAt: "signIn",
      wrongBindingPersona: true,
    });
    const error = await expectRejects(
      () => runMfaLifecycle(manifest, "viewer", approval, adapters),
      "Sign-in failure with broken binding was not surfaced.",
    );
    expect(error instanceof LifecycleError && error.compensation.status === "compensation-failed",
      "Ownership-violating deletion was reported as compensated.");
    expect(!calls.some((call) => call.op === "deleteUser"),
      "deleteUser ran despite a failed ownership binding check.");
  }

  // A signout failure still attempts exact checked deletion and returns a
  // typed degraded-cleanup result rather than claiming a fully clean session.
  {
    const { adapters, calls, createdUsers } = createMockAdapters(manifest, "viewer", { failAt: "signOut" });
    const session = await runMfaLifecycle(manifest, "viewer", approval, adapters, "aal1");
    const result = await endOfRunPersonaCleanup(session, manifest, adapters);
    expect(result.status === "cleaned-with-signout-failure" && result.signOut.status === "signout-failed",
      "Signout failure was not surfaced through the typed cleanup result.");
    expect(calls.some((call) => call.op === "deleteUser" && call.userId === manifest.users.viewer),
      "Signout failure did not still attempt exact bound-user deletion.");
    expect(createdUsers.size === 0 && result.deletion.status === "deleted",
      "Signout failure with successful deletion left a synthetic user behind.");
  }

  // Even after signout fails, an unproven binding still blocks deletion.
  {
    const { adapters, calls, createdUsers } = createMockAdapters(manifest, "viewer", {
      failAt: "signOut",
      wrongBindingPersona: true,
    });
    const session = await runMfaLifecycle(manifest, "viewer", approval, adapters, "aal1");
    const error = await expectRejects(
      () => endOfRunPersonaCleanup(session, manifest, adapters),
      "Signout failure with a foreign binding was reported as cleaned.",
    );
    expect(error instanceof EndOfRunCleanupError
      && error.outcome.signOut.status === "signout-failed"
      && error.outcome.deletion.status === "deletion-failed",
    "Foreign binding plus signout failure did not preserve both typed outcomes.");
    expect(!calls.some((call) => call.op === "deleteUser"),
      "Signout failure caused deletion despite a foreign ownership binding.");
    expect(createdUsers.size === 1, "Foreign-owned synthetic user was silently treated as deleted.");
  }

  // A failed checked deletion is surfaced as persistent synthetic-resource
  // cleanup failure, never reported as cleaned.
  {
    const { adapters } = createMockAdapters(manifest, "viewer", { failAt: "deleteUser" });
    const session = await runMfaLifecycle(manifest, "viewer", approval, adapters, "aal1");
    const error = await expectRejects(
      () => endOfRunPersonaCleanup(session, manifest, adapters),
      "Failed end-of-run deletion was reported as cleaned.",
    );
    expect(error instanceof EndOfRunCleanupError
      && error.outcome.signOut.status === "signed-out"
      && error.outcome.deletion.status === "deletion-failed",
    "End-of-run deletion failure was not surfaced as typed persistent residue.");
  }

  // Both failures remain reviewable without exposing adapter error text.
  {
    const { adapters } = createMockAdapters(manifest, "viewer", {
      failAt: "signOut",
      alsoFailAt: "deleteUser",
    });
    const session = await runMfaLifecycle(manifest, "viewer", approval, adapters, "aal1");
    const error = await expectRejects(
      () => endOfRunPersonaCleanup(session, manifest, adapters),
      "Combined signout and deletion failure was reported as cleaned.",
    );
    expect(error instanceof EndOfRunCleanupError
      && error.outcome.signOut.status === "signout-failed"
      && error.outcome.deletion.status === "deletion-failed",
    "Combined cleanup failure did not preserve both typed outcomes.");
  }

  // End-of-run cleanup rejects a session not bound to this manifest.
  {
    const { adapters } = createMockAdapters(manifest, "viewer");
    const foreignSession: EphemeralSession = {
      userId: "00000000-0000-5000-8000-000000000001",
      persona: "viewer",
      marker: manifest.marker,
      clientKind: "user-session",
      aal: "aal1",
    };
    await expectRejects(
      () => endOfRunPersonaCleanup(foreignSession, manifest, adapters),
      "End-of-run cleanup accepted an unbound session.",
    );
  }
}

export async function runR3LocalSafetyTests(): Promise<number> {
  checkCount = 0;
  const manifest = createFixtureManifest("R3LOCAL_20260819");
  assertManifestIsTestScoped(manifest);

  // ---- Redaction through the actual production redactor ----
  const fakeSentinels = [
    "FAKE_LOCAL_PASSWORD_SENTINEL",
    "FAKE_LOCAL_ACCESS_SENTINEL",
    "FAKE_LOCAL_REFRESH_SENTINEL",
    "FAKE_LOCAL_BEARER_SENTINEL",
    "FAKE_LOCAL_TOTP_SENTINEL",
    "FAKE_LOCAL_FACTOR_SENTINEL",
    "FAKE_LOCAL_CHALLENGE_SENTINEL",
    "FAKE_LOCAL_DATABASE_SENTINEL",
    "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmYWtlIn0.signature",
  ];
  const redacted = redact({
    password: fakeSentinels[0],
    nested: {
      passwd: fakeSentinels[0],
      accessToken: fakeSentinels[1],
      refresh_token: fakeSentinels[2],
      authorization: `Bearer ${fakeSentinels[3]}`,
      jwt: fakeSentinels[8],
      dbUrl: `postgresql://fake:${fakeSentinels[7]}@invalid.example/fake`,
      totpSecret: fakeSentinels[4],
      totpCode: "123456",
      factorId: fakeSentinels[5],
      challenge_id: fakeSentinels[6],
    },
    entries: [{ password: fakeSentinels[0] }, { apiKey: "FAKE_LOCAL_API_KEY_SENTINEL" }],
  });
  for (const sentinel of fakeSentinels) {
    expect(!redacted.includes(sentinel), "Structural redaction leaked a fake sentinel.");
  }
  expect(!redacted.includes("FAKE_LOCAL_API_KEY_SENTINEL"), "API key was not redacted.");
  expect(!redacted.includes("123456"), "TOTP code was not redacted.");

  // MFA-shaped generic codes and SDK-shaped secrets.
  const mfaShaped = redact({
    code: "654321",
    verification_code: "111222",
    otp: "222333",
    recoveryCodes: ["FAKE_LOCAL_RECOVERY_SENTINEL"],
    enrollment: {
      totp: { qr_code: "FAKE_LOCAL_QR_SENTINEL", uri: "otpauth://totp/x?secret=FAKELOCALOTPAUTHSENTINEL" },
    },
    note: "visit otpauth://totp/app:user?secret=FAKELOCALURISENTINEL&issuer=app",
    sdkKeys: "sb_secret_FAKELOCALSBSECRETSENTINEL and sbp_FAKELOCALSBPSENTINEL1234",
  });
  for (const leaked of [
    "654321",
    "111222",
    "222333",
    "FAKE_LOCAL_RECOVERY_SENTINEL",
    "FAKELOCALOTPAUTHSENTINEL",
    "FAKELOCALURISENTINEL",
    "sb_secret_FAKELOCALSBSECRETSENTINEL",
    "sbp_FAKELOCALSBPSENTINEL1234",
  ]) {
    expect(!mfaShaped.includes(leaked), `MFA/SDK-shaped value leaked through redaction: ${leaked.slice(0, 12)}…`);
  }
  expect(mfaShaped.includes("visit"), "Non-secret surrounding text was destroyed by redaction.");

  // ---- Typed cleanup controls (ported from R2, still against real code) ----
  const target = createTypedCleanupTarget(manifest, "cases", "primaryCase");
  const operation = generateCleanupOperation(target);
  expect(operation.parameters[0] === manifest.fixtures.primaryCase, "Cleanup target lost fixture UUID.");
  expect(operation.parameters[1] === manifest.marker, "Cleanup target lost run marker.");
  expect(operation.executable === false, "Cleanup operation unexpectedly became executable.");
  expectThrows(() => assertCleanupOperationReady(operation, false), "Unverified cleanup predicate was accepted.");
  expectThrows(
    () => generateCleanupOperation({ ...target, primaryKey: "client_name" as never }),
    "Caller-controlled cleanup primary-key column was accepted.",
  );
  expectThrows(
    () => generateCleanupOperation({ ...target, fixtureId: "" }),
    "Cleanup target with a missing fixture UUID was accepted.",
  );
  expectThrows(
    () => createTypedCleanupTarget(manifest, "firms", "primaryCase"),
    "Wrong cleanup table was accepted.",
  );
  expectThrows(
    () => createTypedCleanupTarget(manifest, "unknown" as never, "primaryCase"),
    "Unknown cleanup table was accepted.",
  );
  expectThrows(
    () => createTypedCleanupTarget({ ...manifest, marker: "" } as FixtureManifest, "cases", "primaryCase"),
    "Empty cleanup marker was accepted.",
  );
  expectThrows(
    () => createTypedCleanupTarget(
      {
        ...manifest,
        fixtureDescriptors: {
          ...manifest.fixtureDescriptors,
          primaryCase: { ...manifest.fixtureDescriptors.primaryCase, id: "not-a-uuid" },
        },
      } as FixtureManifest,
      "cases",
      "primaryCase",
    ),
    "Malformed cleanup UUID was accepted.",
  );
  for (const unsafeSql of [
    "DELETE FROM public.cases WHERE id = 'x'",
    "UPDATE public.cases SET client_name = 'x'",
    "TRUNCATE public.cases",
    "DELETE FROM public.cases WHERE id = 'x' -- PHASE3E2_TEST_comment",
    "DELETE FROM public.cases; DELETE FROM public.firms",
    "DELETE FROM public.cases WHERE marker = 'PHASE3E2_TEST_only'",
  ]) {
    expectThrows(
      () => assertSafeCleanupPlan(unsafeSql, manifest.marker),
      "Raw cleanup SQL was accepted.",
    );
  }
  const cleanupPlan = buildTypedCleanupPlan(manifest);
  expect(cleanupPlan.every((entry) => !entry.executable), "Typed cleanup plan is executable.");
  expect(cleanupPlan.some((entry) => entry.table === "profile_additional_roles"),
    "F7 effective-role fixture is missing from the cleanup plan.");
  expect(cleanupPlan.every((entry) => !manifest.fixtureDescriptors[entry.target.fixtureKey].immutableEvidence),
    "Cleanup plan targeted immutable evidence.");
  expect(!CLEANUP_RULES.some((rule) => rule.includes("profile rows must already be absent")),
    "Cleanup rules still require profile absence before the Auth cascade deletion.");
  expect(CLEANUP_ORDER.some((step) => step.includes("profile additional roles"))
    && !CLEANUP_ORDER.some((step) => step.includes(", profiles,")),
  "Cleanup order still treats profiles as independent fixture targets.");
  expect(
    CLEANUP_ORDER.findIndex((step) => step.includes("synthetic Auth users"))
      < CLEANUP_ORDER.findIndex((step) => step.includes("synthetic firms")),
    "Cleanup order deletes firms before the checked Auth/profile cascade can remove their profile dependents.",
  );
  expect(UNRESOLVED_REPOSITORY_DEPENDENCIES.some((dependency) => dependency.includes("ON DELETE CASCADE")),
    "Cleanup architecture does not record the migration-proven Auth-to-profile cascade.");
  expect(CLEANUP_RULES.some((rule) => rule.includes("Lane 1 audit-producing acceptance must roll back"))
    && CLEANUP_RULES.some((rule) => rule.includes("Lane 2 may commit")),
  "Cleanup architecture does not represent lane-specific audit policy.");

  // ---- Timelines: valid plans pass; all impossible sequences are rejected ----
  for (const scenario of CONCURRENCY_PLAN) {
    assertTransactionallyPossibleTimeline(scenario);
    checkCount += 1;
  }
  const g2Base = CONCURRENCY_PLAN[1];
  const impossibleTimelines: readonly [string, ConcurrencyScenario][] = [
    ["B observes rolled-back A state", {
      ...g2Base,
      steps: [
        { session: "A", event: "BEGIN", detail: "start" },
        { session: "A", event: "WRITE", detail: "supersede" },
        { session: "A", event: "ROLLBACK", detail: "discard" },
        { session: "B", event: "BEGIN", detail: "start" },
        { session: "B", event: "OBSERVE", detail: "impossible" },
      ],
    }],
    ["B observes before A commit", {
      ...g2Base,
      steps: [
        { session: "A", event: "BEGIN", detail: "start" },
        { session: "A", event: "WRITE", detail: "supersede" },
        { session: "B", event: "BEGIN", detail: "start" },
        { session: "B", event: "OBSERVE", detail: "impossible" },
        { session: "A", event: "COMMIT", detail: "late" },
      ],
    }],
    ["work before BEGIN", {
      ...g2Base,
      steps: [
        { session: "A", event: "WRITE", detail: "impossible" },
        { session: "A", event: "BEGIN", detail: "late" },
      ],
    }],
    ["double BEGIN in one open transaction", {
      ...g2Base,
      steps: [
        { session: "A", event: "BEGIN", detail: "start" },
        { session: "A", event: "BEGIN", detail: "impossible" },
      ],
    }],
    ["work after terminal COMMIT", {
      ...g2Base,
      steps: [
        { session: "A", event: "BEGIN", detail: "start" },
        { session: "A", event: "COMMIT", detail: "end" },
        { session: "A", event: "WRITE", detail: "impossible" },
      ],
    }],
    ["TIMEOUT without BLOCK", {
      ...CONCURRENCY_PLAN[0],
      steps: [
        { session: "B", event: "BEGIN", detail: "start" },
        { session: "B", event: "TIMEOUT", detail: "impossible" },
        { session: "B", event: "ROLLBACK", detail: "end" },
      ],
    }],
    ["G1 with a COMMIT", {
      ...CONCURRENCY_PLAN[0],
      steps: [
        { session: "A", event: "BEGIN", detail: "start" },
        { session: "A", event: "COMMIT", detail: "impossible for lane 1" },
        { session: "B", event: "BEGIN", detail: "start" },
        { session: "B", event: "ROLLBACK", detail: "end" },
      ],
    }],
    ["G1 claiming retained evidence", { ...CONCURRENCY_PLAN[0], requiresRetainedEvidence: true }],
    ["G2 without retained evidence", { ...g2Base, requiresRetainedEvidence: false }],
    ["scenario in the wrong lane", { ...g2Base, lane: "rollback-isolated" }],
    ["G2 Session B commits its observation", {
      ...g2Base,
      steps: [
        { session: "A", event: "BEGIN", detail: "start" },
        { session: "A", event: "WRITE", detail: "supersede" },
        { session: "A", event: "COMMIT", detail: "commit" },
        { session: "B", event: "BEGIN", detail: "start" },
        { session: "B", event: "OBSERVE", detail: "observe" },
        { session: "B", event: "COMMIT", detail: "impossible" },
      ],
    }],
    ["G2 without committed A WRITE", {
      ...g2Base,
      steps: [
        { session: "A", event: "BEGIN", detail: "start" },
        { session: "A", event: "COMMIT", detail: "invalid empty commit" },
        { session: "B", event: "BEGIN", detail: "start" },
        { session: "B", event: "OBSERVE", detail: "invalid missing supersession" },
        { session: "B", event: "ROLLBACK", detail: "end" },
        { session: "A", event: "CLEANUP", detail: "cleanup" },
      ],
    }],
    ["G2 cleanup before B observe", {
      ...g2Base,
      steps: [
        { session: "A", event: "BEGIN", detail: "start" },
        { session: "A", event: "WRITE", detail: "supersede" },
        { session: "A", event: "COMMIT", detail: "commit" },
        { session: "B", event: "BEGIN", detail: "start" },
        { session: "A", event: "CLEANUP", detail: "invalid early cleanup" },
        { session: "B", event: "OBSERVE", detail: "would observe cleaned state" },
        { session: "B", event: "ROLLBACK", detail: "end" },
      ],
    }],
    ["G2 cleanup before B rollback", {
      ...g2Base,
      steps: [
        { session: "A", event: "BEGIN", detail: "start" },
        { session: "A", event: "WRITE", detail: "supersede" },
        { session: "A", event: "COMMIT", detail: "commit" },
        { session: "B", event: "BEGIN", detail: "start" },
        { session: "B", event: "OBSERVE", detail: "observe" },
        { session: "A", event: "CLEANUP", detail: "invalid early cleanup" },
        { session: "B", event: "ROLLBACK", detail: "end" },
      ],
    }],
    ["G2 without required cleanup", {
      ...g2Base,
      steps: g2Base.steps.slice(0, -1),
    }],
    ["G2 repeated terminal state", {
      ...g2Base,
      steps: [
        { session: "A", event: "BEGIN", detail: "start" },
        { session: "A", event: "WRITE", detail: "supersede" },
        { session: "A", event: "COMMIT", detail: "commit" },
        { session: "A", event: "ROLLBACK", detail: "invalid second terminal state" },
      ],
    }],
  ];
  for (const [label, scenario] of impossibleTimelines) {
    expectThrows(
      () => assertTransactionallyPossibleTimeline(scenario),
      `Impossible timeline was accepted: ${label}`,
    );
  }
  const directR321G2Controls: readonly [string, ConcurrencyScenario][] = [
    ["R3.2.1 G2 cleanup before Session A COMMIT", {
      ...g2Base,
      steps: [
        { session: "A", event: "BEGIN", detail: "start" },
        { session: "A", event: "WRITE", detail: "supersede" },
        { session: "A", event: "CLEANUP", detail: "invalid before A commit" },
        { session: "A", event: "COMMIT", detail: "late commit" },
        { session: "B", event: "BEGIN", detail: "start" },
        { session: "B", event: "OBSERVE", detail: "would observe cleaned state" },
        { session: "B", event: "ROLLBACK", detail: "end" },
      ],
    }],
    ["R3.2.1 G2 Session B OBSERVE after CLEANUP", {
      ...g2Base,
      steps: [
        { session: "A", event: "BEGIN", detail: "start" },
        { session: "A", event: "WRITE", detail: "supersede" },
        { session: "A", event: "COMMIT", detail: "commit" },
        { session: "B", event: "BEGIN", detail: "start" },
        { session: "A", event: "CLEANUP", detail: "cleanup before B observe" },
        { session: "B", event: "OBSERVE", detail: "invalid after cleanup" },
        { session: "B", event: "ROLLBACK", detail: "end" },
      ],
    }],
    ["R3.2.1 G2 Session A COMMIT after Session A ROLLBACK", {
      ...g2Base,
      steps: [
        { session: "A", event: "BEGIN", detail: "start" },
        { session: "A", event: "WRITE", detail: "supersede" },
        { session: "A", event: "ROLLBACK", detail: "discard" },
        { session: "A", event: "COMMIT", detail: "invalid after rollback" },
      ],
    }],
  ];
  for (const [label, scenario] of directR321G2Controls) {
    expectThrows(
      () => assertTransactionallyPossibleTimeline(scenario),
      `R3.2.1 direct G2 control was accepted: ${label}`,
    );
  }
  expectThrows(
    () => assertRollbackLaneReady({ support: "UNKNOWN", preferenceApplied: undefined }),
    "Unknown rollback support was accepted.",
  );

  // ---- Lane 2 plan validation with exact fixtures and typed counts ----
  const validLane2Plan: BoundedCommittedConcurrencyPlan = {
    lane: "bounded-committed-concurrency",
    marker: manifest.marker,
    fixtureKeys: ["activeAssessment"],
    fixtureIds: { activeAssessment: manifest.fixtures.activeAssessment },
    removableBusinessEffects: [{
      fixtureKey: "activeAssessment",
      fixtureId: manifest.fixtures.activeAssessment,
      effect: "synthetic assessment supersession row state",
    }],
    retainedImmutableEvidence: [{
      category: "audit",
      eventType: "SYNTHETIC_CONCURRENCY_ACCEPTANCE",
      fixtureKey: "activeAssessment",
      fixtureId: manifest.fixtures.activeAssessment,
      actorProfileId: null,
      caseId: null,
      firmId: null,
      expectedCount: 1,
      retentionReason: "G2 committed observation requires bounded evidence.",
    }],
    expectedFinalCounts: { retainedAuditEvents: 1, retainedSecurityEvents: 0, residualBusinessRows: 0 },
  };
  assertBoundedCommittedConcurrencyPlan(manifest, validLane2Plan);
  checkCount += 1;
  expectThrows(
    () => assertBoundedCommittedConcurrencyPlan(manifest, {
      ...validLane2Plan,
      removableBusinessEffects: [],
      retainedImmutableEvidence: [],
      expectedFinalCounts: { retainedAuditEvents: 0, retainedSecurityEvents: 0, residualBusinessRows: 0 },
    }),
    "Unbounded Lane 2 evidence was accepted.",
  );
  expectThrows(
    () => assertBoundedCommittedConcurrencyPlan(manifest, { ...validLane2Plan, marker: "PHASE3E2_TEST_OTHER" }),
    "Lane 2 plan with a foreign marker was accepted.",
  );
  expectThrows(
    () => assertBoundedCommittedConcurrencyPlan(manifest, {
      ...validLane2Plan,
      fixtureIds: { activeAssessment: "11111111-1111-5111-8111-111111111111" },
    }),
    "Lane 2 plan with a mismatched fixture UUID was accepted.",
  );
  expectThrows(
    () => assertBoundedCommittedConcurrencyPlan(manifest, {
      ...validLane2Plan,
      retainedImmutableEvidence: [{
        ...validLane2Plan.retainedImmutableEvidence[0],
        fixtureKey: "primaryCase",
        fixtureId: manifest.fixtures.primaryCase,
      }],
    }),
    "Retained evidence outside the declared fixture keys was accepted.",
  );
  expectThrows(
    () => assertBoundedCommittedConcurrencyPlan(manifest, {
      ...validLane2Plan,
      retainedImmutableEvidence: [{ ...validLane2Plan.retainedImmutableEvidence[0], expectedCount: 0 }],
    }),
    "Zero-count retained evidence was accepted as bounded.",
  );
  expectThrows(
    () => assertBoundedCommittedConcurrencyPlan(manifest, {
      ...validLane2Plan,
      expectedFinalCounts: { retainedAuditEvents: 5, retainedSecurityEvents: 0, residualBusinessRows: 0 },
    }),
    "Unreconciled Lane 2 final counts were accepted.",
  );
  expectThrows(
    () => assertBoundedCommittedConcurrencyPlan(manifest, {
      ...validLane2Plan,
      removableBusinessEffects: [{
        fixtureKey: "primaryCase",
        fixtureId: manifest.fixtures.primaryCase,
        effect: "outside the declared fixture keys",
      }],
    }),
    "A removable effect outside the declared fixture keys was accepted.",
  );
  expectThrows(
    () => assertBoundedCommittedConcurrencyPlan(manifest, {
      ...validLane2Plan,
      removableBusinessEffects: [{
        fixtureKey: "activeAssessment",
        fixtureId: "22222222-2222-5222-8222-222222222222",
        effect: "mismatched UUID",
      }],
    }),
    "A removable effect with a mismatched fixture UUID was accepted.",
  );
  expectThrows(
    () => assertBoundedCommittedConcurrencyPlan(manifest, {
      ...validLane2Plan,
      expectedFinalCounts: { retainedAuditEvents: 0, retainedSecurityEvents: 1, residualBusinessRows: 0 },
    }),
    "Audit evidence declared under the security count was accepted.",
  );
  expectThrows(
    () => assertBoundedCommittedConcurrencyPlan(manifest, {
      ...validLane2Plan,
      retainedImmutableEvidence: [{
        ...validLane2Plan.retainedImmutableEvidence[0],
        category: "unknown" as never,
      }],
    }),
    "An unclassified immutable evidence category was accepted.",
  );
  expectThrows(
    () => assertBoundedCommittedConcurrencyPlan(manifest, {
      ...validLane2Plan,
      retainedImmutableEvidence: [{
        ...validLane2Plan.retainedImmutableEvidence[0],
        actorProfileId: manifest.users.admin,
      }],
    }),
    "A retained immutable event referencing a synthetic profile was accepted.",
  );
  expectThrows(
    () => assertBoundedCommittedConcurrencyPlan(manifest, {
      ...validLane2Plan,
      retainedImmutableEvidence: [{
        ...validLane2Plan.retainedImmutableEvidence[0],
        caseId: manifest.fixtures.primaryCase,
      }],
    }),
    "A retained immutable event referencing a synthetic case was accepted.",
  );
  expectThrows(
    () => assertBoundedCommittedConcurrencyPlan(manifest, {
      ...validLane2Plan,
      retainedImmutableEvidence: [{
        ...validLane2Plan.retainedImmutableEvidence[0],
        firmId: manifest.fixtures.primaryFirm,
      }],
    }),
    "A retained immutable event referencing a synthetic firm was accepted.",
  );

  // ---- Lane-aware final-state model ----
  assertLaneFinalState(manifest, {
    lane: "rollback-isolated",
    residualFixtureRows: 0,
    retainedImmutableEvidence: [],
  });
  checkCount += 1;
  const lane2Final: Lane2FinalState = {
    lane: "bounded-committed-concurrency",
    residualFixtureRows: 0,
    removableBusinessEffects: validLane2Plan.removableBusinessEffects.map((effect) => ({
      ...effect,
      observedResidualState: "absent" as const,
    })),
    retainedImmutableEvidence: validLane2Plan.retainedImmutableEvidence,
  };
  assertLaneFinalState(manifest, lane2Final, validLane2Plan);
  checkCount += 1;
  expectThrows(
    () => assertLaneFinalState(manifest, lane2Final),
    "Lane 2 final state was accepted without the approved plan.",
  );
  expectThrows(
    () => assertLaneFinalState(manifest, {
      ...lane2Final,
      removableBusinessEffects: [],
    }, validLane2Plan),
    "Lane 2 final state accepted a missing approved removable effect.",
  );
  expectThrows(
    () => assertLaneFinalState(manifest, {
      ...lane2Final,
      removableBusinessEffects: [
        ...lane2Final.removableBusinessEffects,
        {
          fixtureKey: "activeAssessment",
          fixtureId: manifest.fixtures.activeAssessment,
          effect: "undeclared synthetic effect",
          observedResidualState: "absent",
        },
      ],
    }, validLane2Plan),
    "Lane 2 final state accepted an undeclared removable effect.",
  );
  expectThrows(
    () => assertLaneFinalState(manifest, {
      ...lane2Final,
      removableBusinessEffects: [
        lane2Final.removableBusinessEffects[0],
        lane2Final.removableBusinessEffects[0],
      ],
    }, validLane2Plan),
    "Lane 2 final state accepted a duplicate removable effect.",
  );
  expectThrows(
    () => assertLaneFinalState(manifest, {
      ...lane2Final,
      removableBusinessEffects: [{
        ...lane2Final.removableBusinessEffects[0],
        fixtureId: manifest.fixtures.primaryCase,
      }],
    }, validLane2Plan),
    "Lane 2 final state accepted a removable effect bound to the wrong fixture UUID.",
  );
  expectThrows(
    () => assertLaneFinalState(manifest, {
      ...lane2Final,
      removableBusinessEffects: [{
        ...lane2Final.removableBusinessEffects[0],
        observedResidualState: "present",
      }],
    }, validLane2Plan),
    "Lane 2 final state accepted a removable effect still present after cleanup.",
  );
  expectThrows(
    () => assertLaneFinalState(manifest, {
      ...lane2Final,
      retainedImmutableEvidence: [
        ...validLane2Plan.retainedImmutableEvidence,
        {
          category: "audit",
          eventType: "UNEXPECTED_EXTRA_EVENT",
          fixtureKey: "activeAssessment",
          fixtureId: manifest.fixtures.activeAssessment,
          actorProfileId: null,
          caseId: null,
          firmId: null,
          expectedCount: 1,
          retentionReason: "not approved",
        },
      ],
    }, validLane2Plan),
    "Retained evidence beyond the approved plan was accepted.",
  );
  expectThrows(
    () => assertLaneFinalState(manifest, {
      ...lane2Final,
      retainedImmutableEvidence: [{
        ...validLane2Plan.retainedImmutableEvidence[0],
        eventType: "DIFFERENT_EVENT_TYPE",
      }],
    }, validLane2Plan),
    "Retained evidence with an unapproved identity was accepted.",
  );
  expectThrows(
    () => assertLaneFinalState(manifest, {
      ...lane2Final,
      retainedImmutableEvidence: [{
        ...validLane2Plan.retainedImmutableEvidence[0],
        expectedCount: 2,
      }],
    }, validLane2Plan),
    "Retained evidence with an unapproved count was accepted.",
  );
  expectThrows(
    () => assertLaneFinalState(manifest, {
      ...lane2Final,
      retainedImmutableEvidence: [{
        ...validLane2Plan.retainedImmutableEvidence[0],
        category: "security",
      }],
    }, validLane2Plan),
    "Retained evidence in the wrong category was accepted.",
  );
  expectThrows(
    () => assertLaneFinalState(manifest, {
      ...lane2Final,
      retainedImmutableEvidence: [{
        ...validLane2Plan.retainedImmutableEvidence[0],
        actorProfileId: manifest.users.admin,
      }],
    }, validLane2Plan),
    "Lane 2 final state accepted retained immutable evidence referencing a synthetic profile.",
  );
  expectThrows(
    () => assertLaneFinalState(manifest, {
      ...lane2Final,
      retainedImmutableEvidence: [{
        ...validLane2Plan.retainedImmutableEvidence[0],
        caseId: manifest.fixtures.primaryCase,
      }],
    }, validLane2Plan),
    "Lane 2 final state accepted retained immutable evidence referencing a synthetic case.",
  );
  expectThrows(
    () => assertLaneFinalState(manifest, {
      ...lane2Final,
      retainedImmutableEvidence: [{
        ...validLane2Plan.retainedImmutableEvidence[0],
        firmId: manifest.fixtures.primaryFirm,
      }],
    }, validLane2Plan),
    "Lane 2 final state accepted retained immutable evidence referencing a synthetic firm.",
  );
  expectThrows(
    () => assertLaneFinalState(manifest, {
      lane: "rollback-isolated",
      residualFixtureRows: 0,
      retainedImmutableEvidence: [validLane2Plan.retainedImmutableEvidence[0]] as never,
    }),
    "Lane 1 final state with retained evidence was accepted.",
  );
  expectThrows(
    () => assertLaneFinalState(manifest, {
      lane: "bounded-committed-concurrency",
      residualFixtureRows: 0,
      removableBusinessEffects: [],
      retainedImmutableEvidence: [],
    }, validLane2Plan),
    "Lane 2 final state without bounded evidence was accepted.",
  );
  expectThrows(
    () => assertLaneFinalState(manifest, { ...lane2Final, residualFixtureRows: 1 as never }, validLane2Plan),
    "Residual business rows were accepted in a final state.",
  );
  const lane1Checks = verifyLaneFinalState(manifest, {
    lane: "rollback-isolated",
    residualFixtureRows: 0,
    retainedImmutableEvidence: [],
  });
  expect(lane1Checks.some((line) => line.includes("no committed audit_events")),
    "Lane 1 verification lost its zero-evidence check.");
  expect(lane1Checks.some((line) => line.includes("cascade-owned profile")),
    "Final-state verification does not prove the cascade-owned profile is absent.");
  const lane2Checks = verifyLaneFinalState(manifest, lane2Final, validLane2Plan);
  expect(lane2Checks.some((line) => line.includes("no deletion was attempted against audit_events")),
    "Lane 2 verification does not forbid deleting immutable evidence.");
  expect(lane2Checks.some((line) => line.includes("no synthetic profile, case, or firm foreign-key reference")),
    "Lane 2 verification does not prove retained evidence can survive synthetic cleanup.");

  // ---- Actual Auth/MFA lifecycle through mock adapters ----
  expect(LIFECYCLE_FAILURE_PLANS.filter((plan) => plan.requiresCheckedUserCleanup).length >= 9,
    "Auth/MFA lifecycle does not model checked cleanup failures.");
  await runLifecycleControls(manifest);

  // ---- Behavioral context and binding controls (ported from R2) ----
  const fakeSession = {
    userId: manifest.users.admin,
    persona: "admin",
    marker: manifest.marker,
    clientKind: "user-session",
    aal: "aal1",
  } as Pick<EphemeralSession, "userId" | "persona" | "marker" | "clientKind" | "aal">;
  assertBehavioralSessionContext(fakeSession, manifest);
  checkCount += 1;
  expectThrows(
    () => assertBehavioralSessionContext({ ...fakeSession, clientKind: "admin" } as never, manifest),
    "Admin context was accepted for behavioral testing.",
  );
  expectThrows(
    () => assertBehavioralSessionContext({ ...fakeSession, marker: "PHASE3E2_TEST_OTHER" }, manifest),
    "Wrong run marker was accepted for behavioral testing.",
  );
  expectThrows(
    () => assertSyntheticPersonaBinding(
      { userId: "UNBOUND_LOCAL_USER", persona: "admin", marker: manifest.marker },
      manifest,
      "admin",
    ),
    "Unbound synthetic user entered the allowed cleanup state.",
  );
  expectThrows(
    () => assertSyntheticPersonaBinding(
      { userId: manifest.users.admin, persona: "viewer", marker: manifest.marker },
      manifest,
      "admin",
    ),
    "Synthetic user crossed persona ownership boundaries.",
  );

  // ---- Sanitized child-process dry-run (live isolation proof) ----
  if (!process.env[EMPTY_ENV_PROBE]) {
    const blockedEnvironmentKeys = new Set([
      "SUPABASE_URL",
      "SUPABASE_ANON_KEY",
      "SUPABASE_SERVICE_ROLE_KEY",
      "PHASE3E2_DATABASE_URL",
      "SESSION_SECRET",
      "PHASE3E2_HARNESS_EXECUTE",
    ]);
    const childEnvironment = {
      ...Object.fromEntries(
        Object.entries(process.env).filter(([key]) => !blockedEnvironmentKeys.has(key)),
      ),
      NODE_ENV: process.env.NODE_ENV ?? "development",
      [EMPTY_ENV_PROBE]: "1",
    } as NodeJS.ProcessEnv;
    const child = spawnSync(
      process.execPath,
      [...process.execArgv, "scripts/phase3e2-harness/dry-run.ts"],
      {
        cwd: process.cwd(),
        env: childEnvironment,
        encoding: "utf8",
      },
    );
    expect(child.status === 0, "Empty-environment dry-run child process failed.");
    expect(
      child.stdout.includes("Phase 3E-2 harness local dry-run: PASS"),
      "Empty-environment dry-run did not complete its local validation path.",
    );
  }

  for (const control of [
    "mfa-lifecycle-happy-path",
    "mfa-lifecycle-compensation-per-failure-point",
    "mfa-lifecycle-ownership-blocked-deletion",
    "mfa-session-identity-proof-before-mutation",
    "lane2-typed-removable-effect-binding",
    "lane2-exact-removable-effect-final-state",
    "lane2-final-state-approved-plan-equality",
    "mfa-lifecycle-approval-gate",
    "live-auth-adapter-opaque-mutation-gate",
    "live-auth-adapter-factory-bound-direct-mutations",
    "lane2-exact-fixture-binding",
    "lane2-typed-final-count-reconciliation",
    "lane-aware-final-state-separation",
    "timeline-impossible-sequence-rejection",
    "g2-semantic-timeline-completeness",
    "g2-cleanup-before-session-a-commit",
    "g2-session-b-observe-after-cleanup",
    "g2-session-a-commit-after-rollback",
    "authorization-revocation-before-later-mutation",
    "signout-independent-checked-auth-cleanup",
    "profile-auth-cascade-cleanup-architecture",
    "mfa-shaped-generic-code-redaction",
    "sdk-shaped-secret-redaction",
    "empty-environment-dry-run",
  ]) {
    console.log(`R3 direct control PASS: ${control}`);
  }

  assertReviewOnlyMode();
  expectThrows(() => gateLiveMutation(manifest, undefined), "Live stage entered without approval.");
  return checkCount;
}
