---
name: Phase 3E-2 Task 74 — G2 duplicate delete repair
description: How the G2-successor double-physical-delete defect (Task 73's finding) was actually repaired in code, and what it took to prove the fix end-to-end.
---

## The repair shape
Given a review task's finding that subsystem A (a frozen, multi-step primitive) is the sole authorized deleter of a row, and subsystem B (an outer wrapper) was wrongly attempting a second physical delete of the same row: keep B's call site, but change what it calls. Add a read-only "confirmed absent" transport method alongside the existing "confirmed deleted" one, with a distinct receipt shape (`{ absent: true }` vs `{ deleted: true }`), and swap B's delete call for the absence check. Keep the same guard/error-class wrapping so a genuine failure (row unexpectedly still present) still fails closed exactly as before — the fix removes a second *deleter*, not the *check*.

**Why:** this preserves every existing ownership/ordering validation, keeps the outer phase honestly "verification only," and makes the regression trivially provable: a fake row store with an explicit attempt/success counter can assert "exactly 1 physical delete attempt total" instead of just "the run passed."

## Reaching further exposes dormant test bugs, not just the next real defect
Once this fix let the Task 71 real-entrypoint full-composition test run past the point it had ever reached before, it hit two *unrelated* pre-existing bugs in that test file's own instrumentation, not in production code:
1. An "expected values" set meant to be computed once F-dispatch finished was actually assigned only *after* the whole run had already completed — so it was `undefined` for the entire run and silently disabled a count assertion. Fix: compute it lazily, from live mutable state, at the point of use, not as a value snapshotted at the wrong time in the control flow.
2. A stage classifier labeled every `SELECT ... FROM cpi_assessments WHERE id = $1` as a "G" (G1/G2) call, but an earlier F-scenario's own authorization logic issues the identical SQL shape. Fix: disambiguate using an authoritative progress signal the harness already tracks (all N frozen F-requests dispatched yet?), not by guessing from SQL/payload shape.

**How to apply:** when a blocker fix makes a previously-never-completing composition test suddenly get further, expect to find and fix latent bugs in the test's *own* instrumentation as a normal, in-scope part of finishing that regression — they were simply unreachable code paths before, not new regressions from the fix. Keep such fixes scoped to the test file's SQL-log/classification logic only; don't let them creep into production code or contracts.

See also: frozen-cleanup-ownership-conflict.md (the ownership-conflict pattern this repair resolves) and phase3e2-task73 (not saved as its own file — the review task that produced Decision A).
