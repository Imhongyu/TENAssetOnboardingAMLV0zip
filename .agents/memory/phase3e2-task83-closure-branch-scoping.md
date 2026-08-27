---
name: Phase 3E-2 closure-path branch scoping
description: How to scope a review of changes to closeAuthUser/deleteOwnedSyntheticUser against the retained-identity (Task 66/76) evidentiary closure path.
---

`task67-lifecycle-orchestrator.ts`'s per-persona closure has two disjoint
branches: a "retained identity" branch (Task #66/#76 evidentiary proof —
MFA removal, session revoke, ban, future-sign-in-denial, profile
deactivation) that calls only `adapters.accessRevocation.*` methods, and a
"hard-deleted" branch (normal closure) that calls
`adapters.execution.closeAuthUser`, which in the real R2 wiring resolves
to `r2-production-adapter-bundle.ts`'s `closeAuthUser` ->
`verifyAndDeleteOwnedAuthUser` -> `auth.deleteOwnedSyntheticUser`.

**Why:** when reviewing a change to `closeAuthUser`/`deleteOwnedSyntheticUser`
(e.g. Task #82's lightweight-recheck repair), it is tempting to assume it
could regress the Task #66/#76 evidentiary proof chain. It cannot — that
chain never calls `closeAuthUser` at all; it lives entirely in the
`accessRevocation` adapter, a separate object. Also note
`lane2-local-runtime-bundle.ts` has its own trivial `closeAuthUser` stub
used only for the Task #80 local/lane2 fake-composition path — a change to
the real R2 `closeAuthUser` implementation does not touch that stub either.

**How to apply:** when auditing a diff touching `closeAuthUser` or
`deleteOwnedSyntheticUser`, confirm which branch/adapter object it lives
in before assuming any effect on retained-identity (Task 66/76) closure or
on the Task 80 lane2 fake path — grep call sites (`adapters.execution.` vs
`adapters.accessRevocation.`) rather than assuming shared implementation.
