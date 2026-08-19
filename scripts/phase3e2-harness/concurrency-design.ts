export const CONCURRENCY_PLAN = [
  {
    id: "G1",
    requirement:
      "Session A locks the synthetic assessment. Session B attempts an assessment supersession/update and must block under a short timeout. Roll back A; prove B can then proceed only in a controlled rolled-back transaction.",
  },
  {
    id: "G2",
    requirement:
      "Reverse ordering: A supersedes/locks first. B attempts fn_link_cpi_evidence, waits or observes superseded_at after release, and rejects. Both sessions roll back.",
  },
] as const;

export const CONCURRENCY_SAFETY_RULES = [
  "Use two separately spawned psql connections; never reuse one client or one connection pool slot.",
  "Use statement and lock timeouts so a failed test cannot leave a session blocking.",
  "Use only the manifest's dedicated assessment UUID and transaction-local changes.",
  "Always ROLLBACK in finally-style cleanup, including on assertion failure.",
  "Record only timing bands, test IDs, and outcome categories; never record SQL parameters, JWTs, or client data.",
] as const;