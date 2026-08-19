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

export function assertTransactionallyPossibleTimeline(scenario: ConcurrencyScenario): void {
  const aCommit = scenario.steps.findIndex((step) => step.session === "A" && step.event === "COMMIT");
  const bObserve = scenario.steps.findIndex((step) => step.session === "B" && step.event === "OBSERVE");
  const aRollback = scenario.steps.findIndex((step) => step.session === "A" && step.event === "ROLLBACK");
  if (scenario.id === "G1" && (aRollback < 0 || bObserve >= 0 || scenario.requiresRetainedEvidence)) {
    throw new Error("G1 must release through rollback without committed visibility.");
  }
  if (scenario.id === "G2" && (aCommit < 0 || bObserve < 0 || aCommit > bObserve || !scenario.requiresRetainedEvidence)) {
    throw new Error("G2 requires Session A commit before Session B can observe state.");
  }
  if (scenario.id === "G2" && aRollback >= 0 && aRollback < bObserve) {
    throw new Error("Session B cannot observe a state rolled back by Session A.");
  }
}

export const CONCURRENCY_SAFETY_RULES = [
  "Use two separately spawned psql connections; never reuse one client or one connection pool slot.",
  "Use statement and lock timeouts so a failed test cannot leave a session blocking.",
  "Use only the manifest's dedicated assessment UUID and transaction-local changes.",
  "Always ROLLBACK in finally-style cleanup, including on assertion failure.",
  "Record only timing bands, test IDs, and outcome categories; never record SQL parameters, JWTs, or client data.",
] as const;