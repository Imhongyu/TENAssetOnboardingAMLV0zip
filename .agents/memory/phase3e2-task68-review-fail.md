---
name: Phase 3E-2 Task 68 — independent review found Task 67 unwired
description: A prior task's own self-reported PASS (new orchestrator + tests) was overturned by an independent call-graph trace; the corrected logic was never wired into the real entrypoint.
---

Task 67 built a correct, well-tested, isolated `executeTask57Lifecycle`
orchestrator (right ordering) and four live access-revocation mechanisms,
and self-reported PASS. Task 68's independent review traced the *actual*
call graph (`live-acceptance.ts` -> `runtime-factory.ts` ->
`executeCommittedFPlan`) and found the real live entrypoint never calls
the new orchestrator — it still runs the old, uncorrected order. Grepping
for non-test callers of every new symbol showed zero. The one production
"assemble every live transport" composition function
(`r2-live-composition.ts`) also never referenced the new pieces.

**Why:** passing unit tests against fakes only prove a function is
correct in isolation; they say nothing about whether any real path calls
it. A task that claims to "wire X into the production executor" must be
checked by grep-ing for non-test callers of the new symbols, not by
reading its own tests or summary.

**How to apply:** whenever reviewing a "wiring" or "integration" task —
here or in any codebase — before accepting the claim, run
`grep -rl <new_symbol> **/*.ts | grep -v .test.ts` and manually walk the
real CLI/HTTP entrypoint's call graph to the claimed integration point.
If the only callers are the new code's own tests, classify as BLOCKING
regardless of how well-tested the isolated code is.
