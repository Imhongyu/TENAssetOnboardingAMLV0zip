---
name: Phase 3E-2 Task 80 — partial Auth bootstrap compensation
description: How the live-acceptance Auth-residue heuristic was replaced with ownership-capture-on-create, and why one old test's expected classification changed.
---

## The bug pattern
`executeAcceptanceFlow`'s outer catch inferred Auth-residue reconciliation from
`sessions.size`/`adapters.size` map comparisons taken *after* a thrown error
unwound the persona-bootstrap loop, instead of asking the ground truth: did
`runMfaLifecycle` itself already compensate (delete) the exact user it
created before throwing? Map-size arithmetic can't distinguish "compensated
successfully" from "residue may remain" — it doesn't know what was created.

**Why:** a real live Task #57 run created one Auth user, a later step
failed, and the outer flow had no immediate, unconditional record of
"this run owns Auth user X" independent of whether an internal compensation
path happened to run. The internal compensation (`runMfaLifecycle` /
`compensateCreatedUser` in provisioning-design.ts) was already correct and
untouched; the gap was purely in the *outer* flow's visibility into that
outcome.

**How to apply:** when a caller wraps a function that already does its own
checked compensation before throwing (a `LifecycleError`-style contract),
trust that reported `compensation.status`, don't re-derive success/failure
from unrelated collection sizes. Capture ownership of any created resource
the instant it's created, not after a later multi-step success.

## Two related gaps, same repair
1. `live-acceptance.ts`: persona-bootstrap loop now marks a persona
   "unreconciled" the instant its Auth adapter exists, before sign-in/MFA is
   even attempted; flips to "reconciled" only on full success or on a caught
   `LifecycleError` whose `compensation.status !== "compensation-failed"`.
2. `task67-lifecycle-orchestrator.ts`: the G1/G2 dispatch block
   (`bindGManifest`/`assertR2ProductionGIoBinding`/`executeG2`) had no
   try/catch, so a *thrown* exception (vs. a returned `{outcome:"error"}`)
   skipped the cleanup/closure/residue safety net entirely. Wrapping it in
   try/catch that sets `gOutcome = "error"` converges both failure shapes on
   the same downstream path.

## Old test expectation flip is a legitimate fix, not scope creep
A pre-existing accepted test asserted `CLEANUP_INCOMPLETE` for an
mfa-enroll-throws-then-compensates scenario. That was literally the old
heuristic's output, not an independent contract — once compensation is
correctly trusted, the right classification is `FAIL` with `cleanupStatus:
"cleaned"` (compensation succeeding must not manufacture a PASS, but must
also not be misreported as unreconciled). When a bug fix necessarily changes
what a test asserts, verify whether the old assertion encoded the bug's
output before assuming the fix is wrong.
