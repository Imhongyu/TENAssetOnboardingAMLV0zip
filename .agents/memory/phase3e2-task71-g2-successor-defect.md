---
name: Phase 3E-2 G2 successor-placeholder collision
description: A real defect in the live G1/G2 acceptance harness transport — bootstrap materializes a real row at the G2 successor's final id, then G2's own write later collides with it. Found via a full bootstrap+SQL-faithful integration test; not yet fixed.
---

## The defect
`r2-live-fixture-transport.ts`'s auxiliary-graph bootstrap (`materializeAuxiliaryGraphImpl`) inserts a real `cpi_assessments` row for `G2_SUCCESSOR_ASSESSMENT` under its *final* id (same id `r2-live-composition.ts`'s `successorAssessmentId()` getter later resolves to). `r2-live-g-transport.ts`'s `writeSupersession()` then does a bare `INSERT` at that same id — a primary-key collision against real Postgres — and G2's own `readT0()` precondition (`successorAbsent`) already fails before that INSERT is even reached, since the placeholder always already exists once bootstrap has run.

**Why:** the bootstrap step is contractually required (by a frozen assertion in `r2-concrete-production-adapter.ts`'s `bootstrapFixtureGraph`) to materialize a real row for every one of the 27 auxiliary keys, including the one G2 later needs to insert fresh — nobody had previously combined "run the real bootstrap" with "run the real SQL-text-driven G1/G2 transport" in one test, so this went undetected through Tasks #52/#54/#58R1/#60/#65.

**How to apply:** do not fix this inside an unrelated task (e.g. CLI-wiring work) — it requires a coupled two-part change: (a) make `writeSupersession`'s INSERT an `ON CONFLICT (id) DO UPDATE` upsert, and (b) change G2's T0 precondition from "successor row absent" to "successor row still in its untouched bootstrap-placeholder state." Full location detail and the exact minimum repair: `phase3e2_task71_g2_successor_defect.txt` at the repo root. Confined to acceptance-harness code — does not call the real production `fn_supersede_cpi_assessment` RPC, so it is not a live-app-facing bug.
