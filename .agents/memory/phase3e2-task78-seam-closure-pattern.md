---
name: Phase 3E-2 Task 78 — seam closure pattern and reporting quirk
description: How the Task 77 negative-seam gap was closed, and a live-acceptance.ts reporting quirk it depends on.
---

**Parameterize the accepted composition test instead of duplicating it.** To prove a negative
scenario needs the same real high-level call graph as an already-accepted end-to-end test, add a
`scenario` argument that only branches the existing fake low-level HTTP/PG handler(s), and run the
function twice (happy path + negative) from one entrypoint. This satisfies "same integration
boundary" requirements and avoids re-building large fake-transport machinery.

**Why:** Task 77 found no test combined the real Task 57 orchestrator + real Auth closure + real
verifyFutureSignInDenied + real requestPasswordGrant over fake I/O to prove "ban accepted but not
enforced" fails the whole lifecycle closed. Duplicating task71's ~700-line fake fetch/pg harness
into a new file would have been large and error-prone; reusing it via a scenario flag was much
cheaper and kept the test on the exact accepted seam.

**How to apply:** When asked to prove a failure mode through a "real, unmocked" call chain that an
existing test already exercises for the success path, look for the single low-level fake response
site that would need to change, parameterize the test's `main()`/setup around a mode flag, and run
both modes from the same file.

**live-acceptance.ts reporting quirk:** when `executeTask57Lifecycle` throws inside
`executeAcceptanceFlow`, the failure is caught by `executeAcceptanceFlow`'s OWN try/catch (not
`runLane2Acceptance`'s outer catch around `createRuntime`/`executeAcceptanceFlow`). The resulting
report has `cleanupStatus: "not-required"` (from a real `cleanupOwnedResources` call that has
nothing to do at its layer for the Task57-lifecycle path) and `message: "A reviewed acceptance
stage failed; later scenarios were not scheduled."` — not the outer catch's generic "Live runtime
construction or orchestration failed closed." / `cleanupStatus: "not-started"`. Don't assume which
catch fired without checking; the two produce different but equally valid-looking FAIL reports.
