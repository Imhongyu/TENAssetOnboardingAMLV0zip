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
  LIFECYCLE_FAILURE_PLANS,
  type EphemeralSession,
} from "./provisioning-design";
import {
  assertBoundedCommittedConcurrencyPlan,
  assertRollbackLaneReady,
  gateLiveMutation,
} from "./stages";
import {
  assertTransactionallyPossibleTimeline,
  CONCURRENCY_PLAN,
  type ConcurrencyScenario,
} from "./concurrency-design";
import { buildTypedCleanupPlan } from "./cleanup-design";
import { createFixtureManifest, type FixtureManifest } from "./types";

let checkCount = 0;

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

export function runR2LocalSafetyTests(): number {
  checkCount = 0;
  const manifest = createFixtureManifest("R2LOCAL_20260819");
  assertManifestIsTestScoped(manifest);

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

  const target = createTypedCleanupTarget(manifest, "cases", "primaryCase");
  const operation = generateCleanupOperation(target);
  expect(operation.parameters[0] === manifest.fixtures.primaryCase, "Cleanup target lost fixture UUID.");
  expect(operation.parameters[1] === manifest.marker, "Cleanup target lost run marker.");
  expect(operation.executable === false, "Cleanup operation unexpectedly became executable.");
  expectThrows(() => assertCleanupOperationReady(operation, false), "Unverified cleanup predicate was accepted.");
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
  expect(buildTypedCleanupPlan(manifest).every((entry) => !entry.executable), "Typed cleanup plan is executable.");

  for (const scenario of CONCURRENCY_PLAN) {
    assertTransactionallyPossibleTimeline(scenario);
  }
  const impossibleG2: ConcurrencyScenario = {
    id: "G2",
    lane: "bounded-committed-concurrency",
    requiresRetainedEvidence: true,
    steps: [
      { session: "A", event: "BEGIN", detail: "start" },
      { session: "A", event: "WRITE", detail: "supersede" },
      { session: "A", event: "ROLLBACK", detail: "discard" },
      { session: "B", event: "OBSERVE", detail: "impossible" },
    ],
  };
  expectThrows(
    () => assertTransactionallyPossibleTimeline(impossibleG2),
    "G2 allowed observation of rolled-back state.",
  );
  expectThrows(
    () => assertRollbackLaneReady({ support: "UNKNOWN", preferenceApplied: undefined }),
    "Unknown rollback support was accepted.",
  );
  assertBoundedCommittedConcurrencyPlan(manifest, {
    lane: "bounded-committed-concurrency",
    marker: manifest.marker,
    fixtureKeys: ["activeAssessment"],
    removableBusinessEffects: ["synthetic assessment row"],
    retainedImmutableEvidence: [{
      eventType: "SYNTHETIC_CONCURRENCY_ACCEPTANCE",
      fixtureKey: "activeAssessment",
      expectedCount: 1,
      retentionReason: "G2 committed observation requires bounded evidence.",
    }],
    expectedFinalCounts: { retainedAuditEvidence: 1 },
  });
  expectThrows(
    () => assertBoundedCommittedConcurrencyPlan(manifest, {
      lane: "bounded-committed-concurrency",
      marker: manifest.marker,
      fixtureKeys: ["activeAssessment"],
      removableBusinessEffects: [],
      retainedImmutableEvidence: [],
      expectedFinalCounts: {},
    }),
    "Unbounded Lane 2 evidence was accepted.",
  );

  expect(LIFECYCLE_FAILURE_PLANS.filter((plan) => plan.requiresCheckedUserCleanup).length >= 8,
    "Auth/MFA lifecycle does not model checked cleanup failures.");
  const fakeSession = {
    userId: manifest.users.admin,
    persona: "admin",
    marker: manifest.marker,
    clientKind: "user-session",
    aal: "aal1",
  } as Pick<EphemeralSession, "userId" | "persona" | "marker" | "clientKind" | "aal">;
  assertBehavioralSessionContext(fakeSession, manifest);
  expectThrows(
    () => assertBehavioralSessionContext({ ...fakeSession, clientKind: "admin" } as never, manifest),
    "Admin context was accepted for behavioral testing.",
  );
  expectThrows(
    () => assertBehavioralSessionContext({ ...fakeSession, marker: "PHASE3E2_TEST_OTHER" }, manifest),
    "Wrong run marker was accepted for behavioral testing.",
  );

  assertReviewOnlyMode();
  expectThrows(() => gateLiveMutation(manifest, undefined), "Live stage entered without approval.");
  return checkCount;
}