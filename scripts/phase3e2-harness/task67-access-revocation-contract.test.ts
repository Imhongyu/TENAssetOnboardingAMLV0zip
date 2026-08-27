/**
 * Task #67 tests -- `assertAccessRevocationClosureReceipt` validator matrix.
 * Pure function, no I/O: covers every combination the orchestrator relies on
 * (correct hard-delete, correct access-revocation, and every way a receipt
 * can be wrong) so the orchestrator test doesn't have to enumerate them all.
 */
import {
  assertAccessRevocationClosureReceipt,
  type AccessRevocationClosureReceipt,
  type RetainedIdentityRecord,
} from "./task67-access-revocation-contract";
import type { CommittedFPersona } from "./committed-f-contract";

let checks = 0;
function expect(ok: boolean, message: string): void {
  checks += 1;
  if (!ok) throw new Error(message);
}
function throwsSync(action: () => void, message: string): void {
  try {
    action();
  } catch {
    checks += 1;
    return;
  }
  throw new Error(message);
}
function passesSync(action: () => void, message: string): void {
  try {
    action();
    checks += 1;
  } catch (error) {
    throw new Error(`${message}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

const TARGET = { persona: "admin" as CommittedFPersona, actualUserId: "user-1" };
const RETAINED: RetainedIdentityRecord = {
  persona: "admin",
  actualUserId: "user-1",
  marker: "MARK",
  referencingEventIds: ["evt-1"],
  classification: "C",
};
const VALID_REVOKED: AccessRevocationClosureReceipt = {
  persona: "admin",
  actualUserId: "user-1",
  ownershipVerified: true,
  action: "access-revoked",
  mfaFactorsRemoved: ["factor-1"],
  sessionsRevoked: true,
  banned: true,
  futureSignInDenied: true,
  profileDeactivated: true,
};
const VALID_DELETED: AccessRevocationClosureReceipt = {
  persona: "admin",
  actualUserId: "user-1",
  ownershipVerified: true,
  action: "hard-deleted",
  hardDeleted: true,
};

function main(): void {
  passesSync(
    () => assertAccessRevocationClosureReceipt(TARGET, RETAINED, VALID_REVOKED),
    "a complete access-revocation receipt for a retained persona must pass",
  );
  passesSync(
    () => assertAccessRevocationClosureReceipt(TARGET, undefined, VALID_DELETED),
    "a hard-delete receipt for a non-retained persona must pass",
  );

  throwsSync(
    () => assertAccessRevocationClosureReceipt(TARGET, RETAINED, VALID_DELETED),
    "a hard-delete receipt must be rejected for a retained persona",
  );
  throwsSync(
    () => assertAccessRevocationClosureReceipt(TARGET, undefined, VALID_REVOKED),
    "an access-revocation receipt must be rejected for a non-retained persona",
  );
  throwsSync(
    () => assertAccessRevocationClosureReceipt(TARGET, RETAINED, { ...VALID_REVOKED, banned: undefined }),
    "an access-revocation receipt missing the ban mechanism must be rejected",
  );
  throwsSync(
    () => assertAccessRevocationClosureReceipt(TARGET, RETAINED, { ...VALID_REVOKED, sessionsRevoked: undefined }),
    "an access-revocation receipt missing the global-sign-out mechanism must be rejected",
  );
  throwsSync(
    () => assertAccessRevocationClosureReceipt(TARGET, RETAINED, { ...VALID_REVOKED, profileDeactivated: undefined }),
    "an access-revocation receipt missing profile deactivation must be rejected",
  );
  throwsSync(
    () => assertAccessRevocationClosureReceipt(TARGET, RETAINED, { ...VALID_REVOKED, mfaFactorsRemoved: undefined }),
    "an access-revocation receipt missing MFA factor removal must be rejected",
  );
  throwsSync(
    () => assertAccessRevocationClosureReceipt(TARGET, RETAINED, { ...VALID_REVOKED, futureSignInDenied: undefined }),
    "an access-revocation receipt missing the Task #76 future-sign-in denial proof must be rejected",
  );
  throwsSync(
    () => assertAccessRevocationClosureReceipt(TARGET, undefined, { ...VALID_DELETED, futureSignInDenied: true }),
    "a hard-delete receipt must not carry a future-sign-in denial proof",
  );
  throwsSync(
    () => assertAccessRevocationClosureReceipt(TARGET, RETAINED, { ...VALID_REVOKED, hardDeleted: true }),
    "an access-revocation receipt must not also claim hardDeleted",
  );
  throwsSync(
    () => assertAccessRevocationClosureReceipt(TARGET, undefined, { ...VALID_DELETED, mfaFactorsRemoved: ["factor-1"] }),
    "a hard-delete receipt must not carry any revocation-mechanism fields",
  );
  throwsSync(
    () => assertAccessRevocationClosureReceipt(TARGET, undefined, { ...VALID_DELETED, hardDeleted: undefined } as unknown as AccessRevocationClosureReceipt),
    "a hard-delete receipt missing hardDeleted: true must be rejected",
  );
  throwsSync(
    () => assertAccessRevocationClosureReceipt(TARGET, RETAINED, { ...VALID_REVOKED, actualUserId: "user-2" }),
    "a receipt targeting a different actualUserId must be rejected (wrong target)",
  );
  throwsSync(
    () => assertAccessRevocationClosureReceipt(TARGET, RETAINED, { ...VALID_REVOKED, persona: "viewer" }),
    "a receipt targeting a different persona must be rejected (wrong target)",
  );
  throwsSync(
    () => assertAccessRevocationClosureReceipt(TARGET, RETAINED, undefined),
    "a missing receipt must be rejected",
  );
  throwsSync(
    () =>
      assertAccessRevocationClosureReceipt(
        TARGET,
        { ...RETAINED, actualUserId: "user-2" },
        VALID_REVOKED,
      ),
    "a retained-identity record that does not match the closure target must be rejected",
  );
  throwsSync(
    () => assertAccessRevocationClosureReceipt(TARGET, RETAINED, { ...VALID_REVOKED, ownershipVerified: false as unknown as true }),
    "a receipt without ownership verification must be rejected even if otherwise complete",
  );

  console.log(`task67-access-revocation-contract.test.ts: ${checks} checks passed`);
}

main();
