---
name: Phase 3E-2 Task 86 — safe-closure reporting blind spot
description: Why live-acceptance.ts reported cleanupStatus "not-required" despite real Auth-user residue after a Task 57 live failure; general lesson about outer/inner cleanup-status wiring.
---

`executeAcceptanceFlow` (live-acceptance.ts) computes `cleanupStatus` from
tracking maps (`sessions`/`adapters`/`authResidueStatus`) that are populated
only by a bootstrap loop placed structurally *after* the
`runtime.executeTask57Lifecycle(context)` call in the same try block. When
that call throws, the loop never runs, so the maps stay empty and
`cleanupOwnedResources` deterministically returns `"not-required"` — no
matter what the inner call actually created or failed to compensate.

**Why:** the outer reporting layer was built for an older branch
(`runtime.executeCommittedF`) whose cleanup bookkeeping lives in those same
maps. When Task 67 introduced the single composed
`runtime.executeTask57Lifecycle` call as an alternate path, nothing wired its
real outcome (success/failure/compensation receipt) into the outer
`cleanupStatus` computation — a seam no fake-backed test (Task 80/82/84) ever
exercised, since those test the inner compensation mechanisms directly, not
the full outer wrapper with a genuine throw.

**How to apply:** whenever a new "single opaque composed call" replaces a
multi-step tracked flow inside an existing outer status-reporting wrapper,
verify the wrapper's status fields are actually derived from *that* call's
outcome — not from older bookkeeping state that structurally never gets
populated on that call's failure path. A misleadingly optimistic status
("not-required"/"clean") is a strong sign of this class of bug. Live
residue found this way was traced to a single Auth user
(`complianceOfficer` persona) surviving inside `bootstrapCommittedF`'s own
internal reverse-order compensation loop for a reason that could not be
proven further without the swallowed stack trace (real error is caught and
replaced by a generic message before it reaches the outer layer).
