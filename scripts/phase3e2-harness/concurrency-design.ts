export type TimelineEvent =
  | "BEGIN"
  | "READ"
  | "LOCK"
  | "WRITE"
  | "BLOCK"
  | "TIMEOUT"
  | "COMMIT"
  | "ROLLBACK"
  | "OBSERVE"
  | "CLEANUP";

export interface TimelineStep {
  readonly session: "A" | "B";
  readonly event: TimelineEvent;
  readonly detail: string;
}

export interface ConcurrencyScenario {
  readonly id: "G1" | "G2";
  readonly lane: "rollback-isolated" | "bounded-committed-concurrency";
  readonly steps: readonly TimelineStep[];
  readonly requiresRetainedEvidence: boolean;
}

export const CONCURRENCY_PLAN: readonly ConcurrencyScenario[] = [
  {
    id: "G1",
    lane: "rollback-isolated",
    requiresRetainedEvidence: false,
    steps: [
      { session: "A", event: "BEGIN", detail: "start isolated transaction" },
      { session: "A", event: "LOCK", detail: "lock dedicated synthetic assessment" },
      { session: "B", event: "BEGIN", detail: "start independent transaction" },
      { session: "B", event: "BLOCK", detail: "attempt conflicting assessment update" },
      { session: "B", event: "TIMEOUT", detail: "bounded lock timeout proves blocking" },
      { session: "A", event: "ROLLBACK", detail: "release lock without committed state" },
      { session: "B", event: "ROLLBACK", detail: "discard test transaction" },
    ],
  },
  {
    id: "G2",
    lane: "bounded-committed-concurrency",
    requiresRetainedEvidence: true,
    steps: [
      { session: "A", event: "BEGIN", detail: "start dedicated synthetic transaction" },
      { session: "A", event: "WRITE", detail: "supersede dedicated synthetic assessment" },
      { session: "A", event: "COMMIT", detail: "make supersession observable and retain declared evidence" },
      { session: "B", event: "BEGIN", detail: "start independent observation transaction" },
      { session: "B", event: "OBSERVE", detail: "observe committed supersession and reject link" },
      { session: "B", event: "ROLLBACK", detail: "discard observation transaction" },
      { session: "A", event: "CLEANUP", detail: "remove only declared removable synthetic business state" },
    ],
  },
];

const LANE_BY_SCENARIO: Record<ConcurrencyScenario["id"], ConcurrencyScenario["lane"]> = {
  G1: "rollback-isolated",
  G2: "bounded-committed-concurrency",
};

/**
 * Structural per-session validity plus lane-specific invariants. Every
 * impossible transaction sequence in the review list is rejected here:
 * work before BEGIN, double BEGIN, work after a terminal COMMIT/ROLLBACK,
 * TIMEOUT without a preceding BLOCK, observation of pre-commit or cleaned
 * state, any COMMIT in Lane 1, and incomplete or unbounded committed
 * visibility in Lane 2.
 */
export function assertTransactionallyPossibleTimeline(scenario: ConcurrencyScenario): void {
  if (scenario.lane !== LANE_BY_SCENARIO[scenario.id]) {
    throw new Error(`${scenario.id} is bound to lane ${LANE_BY_SCENARIO[scenario.id]}.`);
  }

  const began = { A: false, B: false };
  const terminal = { A: false, B: false };
  const blocked = { A: false, B: false };
  let aCommitted = false;
  let aRolledBack = false;
  let aWroteCommittedState = false;
  let bObservedCommittedState = false;
  let bRolledBack = false;
  let committedStateCleaned = false;

  for (const step of scenario.steps) {
    const s = step.session;
    switch (step.event) {
      case "BEGIN":
        if (began[s] && !terminal[s]) throw new Error(`${scenario.id}: session ${s} issued BEGIN twice.`);
        if (scenario.id === "G2" && began[s]) {
          throw new Error("G2 permits one transaction per session; a terminated transaction cannot be reopened.");
        }
        if (scenario.id === "G2" && s === "B" && !aCommitted) {
          throw new Error("G2 Session B must begin only after Session A commits the supersession.");
        }
        began[s] = true;
        terminal[s] = false;
        blocked[s] = false;
        break;
      case "COMMIT":
      case "ROLLBACK":
        if (!began[s] || terminal[s]) {
          throw new Error(`${scenario.id}: session ${s} terminated a transaction it never opened.`);
        }
        terminal[s] = true;
        if (s === "A" && step.event === "COMMIT") aCommitted = true;
        if (s === "A" && step.event === "ROLLBACK") aRolledBack = true;
        if (s === "B" && step.event === "ROLLBACK") bRolledBack = true;
        break;
      case "WRITE":
        if (!began[s] || terminal[s]) {
          throw new Error(`${scenario.id}: session ${s} worked outside an open transaction.`);
        }
        if (scenario.id === "G2" && s !== "A") {
          throw new Error("G2 Session B is observation-only and cannot write.");
        }
        if (scenario.id === "G2" && s === "A") aWroteCommittedState = true;
        break;
      case "TIMEOUT":
        if (!blocked[s]) throw new Error(`${scenario.id}: TIMEOUT without a preceding BLOCK.`);
        break;
      case "BLOCK":
        if (!began[s] || terminal[s]) throw new Error(`${scenario.id}: BLOCK outside an open transaction.`);
        blocked[s] = true;
        break;
      case "OBSERVE":
        if (!began[s] || terminal[s]) throw new Error(`${scenario.id}: OBSERVE outside an open transaction.`);
        if (s === "B") {
          if (!aCommitted) throw new Error("Session B cannot observe state Session A has not committed.");
          if (aRolledBack) throw new Error("Session B cannot observe a state rolled back by Session A.");
          if (committedStateCleaned) {
            throw new Error("Session B cannot observe committed state after its removable effects were cleaned.");
          }
          bObservedCommittedState = true;
        }
        break;
      case "CLEANUP":
        if (committedStateCleaned) {
          throw new Error(`${scenario.id}: committed removable state was cleaned more than once.`);
        }
        if (s === "A" && !aCommitted) {
          throw new Error(`${scenario.id}: CLEANUP of committed state before any commit.`);
        }
        if (scenario.id === "G2") {
          if (s !== "A") throw new Error("G2 cleanup must be performed by Session A.");
          if (!bObservedCommittedState) {
            throw new Error("G2 cleanup must occur only after Session B observes the committed supersession.");
          }
          if (!bRolledBack) {
            throw new Error("G2 cleanup must occur only after Session B rolls back its observation transaction.");
          }
        }
        committedStateCleaned = true;
        break;
      default:
        if (!began[s] || terminal[s]) {
          throw new Error(`${scenario.id}: session ${s} worked outside an open transaction.`);
        }
        break;
    }
  }

  if (scenario.id === "G1") {
    if (scenario.requiresRetainedEvidence) {
      throw new Error("G1 is rollback-isolated and cannot retain evidence.");
    }
    if (aCommitted || scenario.steps.some((step) => step.event === "COMMIT")) {
      throw new Error("G1 must not commit any state.");
    }
    if (scenario.steps.some((step) => step.event === "OBSERVE")) {
      throw new Error("G1 must release through rollback without committed visibility.");
    }
    if (!aRolledBack || !scenario.steps.some((step) => step.session === "B" && step.event === "ROLLBACK")) {
      throw new Error("G1 requires both sessions to roll back.");
    }
  } else {
    if (!scenario.requiresRetainedEvidence) {
      throw new Error("G2 committed visibility requires bounded retained evidence.");
    }
    if (!aWroteCommittedState) {
      throw new Error("G2 requires Session A to write the committed supersession before commit.");
    }
    if (!aCommitted) throw new Error("G2 requires Session A commit before Session B can observe state.");
    if (!bObservedCommittedState) {
      throw new Error("G2 requires Session B to observe the committed supersession.");
    }
    if (scenario.steps.some((step) => step.session === "B" && step.event === "COMMIT")) {
      throw new Error("G2 Session B must remain observation-only and roll back.");
    }
    if (!bRolledBack) {
      throw new Error("G2 Session B must roll back its observation transaction.");
    }
    if (!committedStateCleaned) {
      throw new Error("G2 must clean every removable committed business effect after observation rollback.");
    }
  }
}

/** Lane-specific safety rules. Lane 1 (G1) never commits; Lane 2 (G2) bounds its committed residue. */
export const LANE1_CONCURRENCY_SAFETY_RULES = [
  "Use two separately spawned psql connections; never reuse one client or one connection pool slot.",
  "Use statement and lock timeouts so a failed test cannot leave a session blocking.",
  "Use only the manifest's dedicated assessment UUID and transaction-local changes.",
  "Never COMMIT: every Lane 1 transaction ends in ROLLBACK, including on assertion failure.",
  "Verify zero residue afterward: no committed rows, no retained immutable evidence.",
  "Record only timing bands, test IDs, and outcome categories; never record SQL parameters, JWTs, or client data.",
] as const;

export const LANE2_CONCURRENCY_SAFETY_RULES = [
  "Use two separately spawned psql connections; never reuse one client or one connection pool slot.",
  "Use statement and lock timeouts so a failed test cannot leave a session blocking.",
  "Commit only the declared removable business effects on the manifest's dedicated fixture UUIDs.",
  "Session B is observation-only and always rolls back; it never commits.",
  "Clean up every removable committed effect; retain exactly the declared bounded immutable evidence.",
  "Reconcile final counts against the declared retained-evidence totals before reporting success.",
  "Record only timing bands, test IDs, and outcome categories; never record SQL parameters, JWTs, or client data.",
] as const;

/** @deprecated Use the lane-specific rule sets; kept for cross-reference with the R2 review text. */
export const CONCURRENCY_SAFETY_RULES = LANE1_CONCURRENCY_SAFETY_RULES;
