import type { CommittedFOperationResult } from "./production-adapters";
import { createCommittedFManifest } from "./committed-f-contract";
import {
  createInertR2GTransportBoundary,
  createR2G1TransactionAdapter,
  createR2G2IndependentConnectionPair,
  createR2ConcreteProductionAdapterBundle,
  redactR2TransportValue,
  type R2ConcreteProductionAdapterConfiguration,
} from "./r2-concrete-production-adapter";

let checks = 0;
function expect(value: boolean, message: string): void {
  checks += 1;
  if (!value) throw new Error(message);
}
async function rejects(action: () => Promise<unknown>, message: string): Promise<void> {
  try { await action(); } catch { checks += 1; return; }
  throw new Error(message);
}
async function rejectsWithoutSecret(
  action: () => Promise<unknown>,
  forbidden: string,
  message: string,
): Promise<void> {
  try {
    await action();
  } catch (error) {
    checks += 1;
    expect(!(error instanceof Error && error.message.includes(forbidden)), message);
    return;
  }
  throw new Error(message);
}

const result = (): CommittedFOperationResult => ({
  receipt: {
    requestId: "fake", statusClass: "2xx", returnedObject: true, attempts: 1,
    sanitizedBody: { token: "never-return-this", value: "safe" },
  },
  mutations: [], auditEvents: [], securityEventCount: 0,
});

function fakeConfiguration(calls: string[], identity = "user-1"): R2ConcreteProductionAdapterConfiguration {
  const proof = {
    actualUserId: identity, email: "marker-viewer@invalid.example", persona: "viewer" as const,
    marker: "MARKER", firm: "firm-a" as const, profileId: "profile-viewer", profileUserId: identity,
    primaryRole: "VIEWER", additionalRoles: [] as readonly string[],
  };
  const rpc = (name: string) => async () => { calls.push(name); return result(); };
  return {
    projectRef: "mponcjvkshoohlilgjcz", projectUrl: "https://mponcjvkshoohlilgjcz.supabase.co",
    auth: {
      passwordFor: () => "password-not-observable",
      totpCode: () => "123456",
      admin: {
        createSyntheticUser: async () => { calls.push("admin.create"); return { actualUserId: "user-1" }; },
        readSyntheticUserCreationRecord: async () => {
          calls.push("admin.create-record");
          return { actualUserId: identity, email: proof.email, persona: proof.persona, marker: proof.marker };
        },
        readSyntheticUserBinding: async () => { calls.push("admin.read"); return proof; },
        deleteOwnedSyntheticUser: async () => { calls.push("admin.delete"); return { deleted: true as const }; },
      },
      openUserSession: () => ({
        signInWithPassword: async () => { calls.push("sign-in"); return { accessToken: "access-token-secret" }; },
        currentIdentity: async () => { calls.push("identity"); return proof; },
        enrollTotp: async () => { calls.push("enroll"); return { factorId: "factor", secret: "totp-secret" }; },
        challengeTotp: async () => { calls.push("challenge"); return { challengeId: "challenge" }; },
        verifyTotp: async () => { calls.push("verify"); },
        currentAal: async () => { calls.push("aal"); return "aal2" as const; },
      }),
    },
    http: {
      dispatchAuthenticated: async (request) => {
        calls.push(`${request.method}:${request.url}:${request.headers.Authorization}:${JSON.stringify(request.body)}`);
        return result();
      },
    },
    unauthenticatedHttp: { dispatchUnauthenticated: async () => { calls.push("anonymous-read"); return result(); } },
    evidence: {
      snapshotManifestState: async () => ({ scenarioId: "F1", capturedAt: "pre-state", rows: [] }),
      readEventLedger: async () => ({ scenarioId: "F1", auditEvents: [], securityEventCount: 0 }),
    },
    cleanup: { cleanupClassA: async () => ({ receipts: [], unexpectedResidueCount: 0 }) },
  };
}

async function run(): Promise<void> {
  const calls: string[] = [];
  const bundle = createR2ConcreteProductionAdapterBundle(fakeConfiguration(calls));
  expect(calls.length === 0, "Construction invoked an injected transport.");
  await rejects(
    () => bundle.auth.createAal1Session({ persona: "viewer" }),
    "AAL1 must fail closed before an owned synthetic user exists.",
  );
  const injectedSecret = "PASSWORD=do-not-leak";
  const leakyConfiguration = fakeConfiguration([]);
  const leakyBundle = createR2ConcreteProductionAdapterBundle({
    ...leakyConfiguration,
    auth: {
      ...leakyConfiguration.auth,
      passwordFor: () => { throw new Error(injectedSecret); },
    },
  });
  await rejectsWithoutSecret(
    () => leakyBundle.auth.createSyntheticUser({
      persona: "viewer",
      email: "marker-viewer@invalid.example",
      marker: "MARKER",
    }),
    injectedSecret,
    "Auth failure diagnostics exposed an injected password value.",
  );
  await bundle.auth.createSyntheticUser({ persona: "viewer", email: "marker-viewer@invalid.example", marker: "MARKER" });
  expect(!calls.includes("admin.read"), "Creation self-verified via the full, profile-requiring binding check instead of the lightweight creation record.");
  await rejects(
    () => bundle.auth.createAal1Session({ persona: "viewer" }),
    "AAL1 session was issued before the full Auth+profile binding was confirmed (Task #82 ordering).",
  );
  // Task #82 — the dedicated "confirm full binding ready" step: called once
  // per persona after profile provisioning, in real code this lives in
  // bootstrapCommittedF (r2-production-adapter-bundle.ts).
  const confirmedProof = await bundle.auth.readSyntheticUserBinding({ actualUserId: "user-1", marker: "MARKER", persona: "viewer" });
  expect(confirmedProof.actualUserId === "user-1" && !!confirmedProof.profileId, "Full binding confirmation did not return a profile-bearing proof.");
  const aal1 = await bundle.auth.createAal1Session({ persona: "viewer" });
  const aal2 = await bundle.auth.upgradeToAal2({ persona: "viewer", session: aal1 });
  expect(aal2.aal === "aal2" && aal2.origin === "post-mfa", "MFA did not produce a post-MFA AAL2 proof.");
  expect(["sign-in", "enroll", "challenge", "verify", "aal"].every((call) => calls.includes(call)),
    "Full password and MFA flow was not dispatched.");
  await rejects(() => bundle.behavioral.createCase({ session: aal1, payload: {} }),
    "AAL1 was accepted for an AAL2 mutation.");
  await bundle.behavioral.patchCaseDirectDmlDenied({ session: aal2, caseId: "case-1", attemptedClientName: "denied" });
  const redacted = await bundle.behavioral.createCase({ session: aal2, payload: { p_client_name: "case" } });
  expect(calls.filter((call) => call.includes("PATCH:https://mponcjvkshoohlilgjcz.supabase.co/rest/v1/cases?id=eq.case-1:Bearer access-token-secret")).length === 1
    && calls.filter((call) => call.includes("POST:https://mponcjvkshoohlilgjcz.supabase.co/rest/v1/rpc/fn_create_case:Bearer access-token-secret")).length === 1,
    "Typed PostgREST/RPC calls were retried or dispatched through a fallback.");
  expect((redacted.receipt.sanitizedBody as { token: string }).token === "[REDACTED]", "Transport secret was not redacted.");
  await rejects(
    () => bundle.behavioral.createCase({ session: { ...aal2, userId: "other" }, payload: {} }),
    "Behavioral call accepted a forged identity.",
  );
  const manifest = createCommittedFManifest("TASK47R1CLEANUP");
  await rejects(() => bundle.cleanup.cleanupClassA({
    manifest,
    targets: [{ class: "B", table: "cases", id: manifest.fixtureIds.F1_CASE, ownerProof: "unsafe", allowedOperation: "retain-until-disposal", postcondition: "no" }],
  }), "Class A cleanup accepted a non-Class-A target.");
  await rejects(() => createInertR2GTransportBoundary("G1").execute(), "G1 boundary was not inert.");
  const txCalls: string[] = [];
  const g1 = createR2G1TransactionAdapter({ begin: async () => { txCalls.push("begin"); }, rollback: async () => { txCalls.push("rollback"); } });
  await g1.begin(); await g1.rollback();
  expect(txCalls.join(",") === "begin,rollback", "G1 did not use its injected begin/rollback transport.");
  let opened = 0;
  const pair = createR2G2IndependentConnectionPair({ openIndependentConnection: () => ({ connectionId: `connection-${++opened}`, begin: async () => {}, rollback: async () => {} }) });
  expect(pair.length === 2 && pair[0].connectionId !== pair[1].connectionId && opened === 2, "G2 did not open exactly two independent connections.");
  expect((redactR2TransportValue({ password: "x", nested: { token: "y" } }) as { password: string; nested: { token: string } }).nested.token === "[REDACTED]",
    "Nested secret redaction failed.");
  console.log(`Task 47R1 concrete R2 adapter tests: ${checks} / ${checks} PASS`);
}

run().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });