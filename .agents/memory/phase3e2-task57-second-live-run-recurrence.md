---
name: Phase 3E-2 Task 57 — second live run recurrence
description: A second real live Task 57 run, after Task 82's ordering fix and Task 87's cleanup-status fix, still left one orphaned Auth user with the same opaque F-stage shape as the very first attempt.
---

The first live Task 57 run failed with one orphaned synthetic Auth user
(complianceOfficer persona, no profile row, no other dependency),
attributed to an early-bootstrap ordering gap (later addressed by Task 82)
and a cleanup-status reporting gap (later fixed by Task 87, which made
`cleanupStatus` derive from real lifecycle outcome instead of defaulting
to a false "not-required").

After both fixes were accepted and reviewed, and after a clean-start
reverification confirmed 0 Auth users / baseline-only state, a fresh live
run was re-authorized and executed. It failed again with the **exact same
observable shape**: one orphaned Auth user (complianceOfficer persona,
this run's own marker, no profile), `ownedResourcesKnown: []`,
`safeClosureAttempted: false`, `safeClosureStatus: "unknown"`.

**Why this matters:** Task 87's fix is proven working correctly here — it
truthfully reported "unknown" instead of a false "not-required" (the thing
it was built to fix). But the underlying condition that produces an
opaque, ownership-uncaptured F-stage failure in the *real* R2 environment
still exists; Task 82's ordering repair either does not cover this real
failure path, or a different early-bootstrap step is failing with the same
shape. The real error is intentionally redacted to a generic `Error`
class by the existing safety design, so root cause is not visible without
a dedicated instrumented investigation (mirroring the Task #84/#85
investigate-then-review pattern) — do not guess at the cause from the
opaque report alone.

**How to apply:** before re-authorizing another live Task 57 run, (1)
clean up the newly orphaned Auth user via its own dedicated, narrowly
bounded, re-verified deletion task (same pattern as the Task #86-followup
/ Task #89 cycle — never improvised inside a Task 57 execution itself),
and (2) run a dedicated read-only-first investigation into why real F-stage
bootstrap still reaches an ownership-uncaptured failure state, before
assuming a third live attempt will succeed. Two independent real-R2
attempts have now produced the identical residue shape — treat this as a
real, reproducible defect, not a fluke.

**Update:** the second attempt's orphaned user was cleaned up via the same
bounded-deletion pattern (re-verify identity+dependencies live, one
Auth-admin DELETE, absence proof via both Auth-admin API and direct SQL)
and R2 was reconfirmed clean/baseline-only afterward. Root cause of the
recurring opaque F-stage failure is still not diagnosed — that
investigation remains the blocker before any third live attempt.
