---
name: Phase 3E-2 Task 69 — entrypoint wiring & token-continuity lessons
description: Durable lessons from wiring a corrected lifecycle orchestrator into a real production composition boundary and adding real token continuity, in this Supabase/R2 acceptance harness.
---

## Bootstrap-echo trap when testing a lifecycle wired through a factory seam

When a lifecycle function is invoked with a plan/manifest that a *runtime
factory* builds fresh per call (not the same object instance a test builds
locally), any fake `bootstrapCommittedF`-style adapter step that just
*echoes back* the caller-supplied manifest will silently diverge from a
test's own separately-constructed fixture plan, because the two used
different identity-binding tags. The downstream session/request validator
then rejects sessions as not "genuinely manifest-bound" — a confusing
error that looks like a session-plumbing bug but is actually a manifest-
identity mismatch between two independently-constructed plans.

**Why:** the executor re-derives its `workingPlan` from whatever the
bootstrap step returns, not from the plan the caller/factory passed in — so
a bootstrap fake must return an internally self-consistent manifest (its
*own*, matching whatever session-construction logic the rest of the fake
adapter uses), not a pass-through of the argument.

**How to apply:** when building a fake execution/bootstrap adapter for a
lifecycle you're driving through a real factory/composition seam (not
calling the lifecycle function directly), make the bootstrap step return
its own fixed, self-consistent manifest/plan, and derive every later
session from that same fixed plan — never echo back an externally-supplied
manifest into a fake meant to be self-contained.

## G-dispatch adapter ignores session objects; production gate lives inside the lifecycle itself

`R2ProductionGIoAdapter.executeG2` dispatches purely from `request.marker`
+ the bound `CommittedFManifest` via direct SQL — it never reads
`G2Request.sessionA`/`sessionB`. When wiring a new caller that must satisfy
`G2Request`'s type but has no real behavioral sessions to offer, a
structurally-valid, self-describing placeholder session is a safe,
documented caveat, not a functional fake of G1/G2 behavior.

Separately, `executeTask57Lifecycle` (the corrected 14-step orchestrator)
already calls `assertR2ProductionGIoBinding` on its `gIoAdapter` internally
on every invocation — so wiring it into a new production composition never
needs a separate "production-only" gate wrapper around that seam.

## Real live entrypoint convention in this harness = DI composition boundary, not the bare CLI

The established convention for "the real live entrypoint" in this harness
is `createReviewedProductionLane2RuntimeFactory` (a dependency-injection
seam), exercised via `runLane2Acceptance`, not the zero-arg CLI `main()`.
As of the entrypoint-wiring repair (originally Task #69), the outer
8-persona Lane 2 machinery (auth adapters, fixtureStore, scenarioIo,
cleanupCatalog, authClosure) has never been built as a real R2 transport in
this harness — only the inner Committed-F F/G/closure seam has real R2
adapters (Task #58/#65). New "real entrypoint" integration tests should
enter through the DI factory boundary with in-memory fakes for the outer
machinery, not attempt to build real transports for it.
