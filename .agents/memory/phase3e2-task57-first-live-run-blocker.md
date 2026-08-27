---
name: Phase 3E-2 Task 57 — first live run blocker
description: Real GoTrue/bcrypt password-length limit, and a residue-reconciliation precondition-guard defect (not a double-closure) found on the first genuine live R2 acceptance run.
---

## Password length vs GoTrue/bcrypt

Any synthetic-user password derivation that concatenates a run marker + persona name (e.g. `Task58-<marker>-<persona>-Aa1!`) can exceed 72 bytes once the marker is long (run-scoped ids often run ~40+ chars) and the persona name is long (e.g. "complianceOfficer" vs "admin"). Supabase Auth (GoTrue, bcrypt-backed) returns a real HTTP 500 `unexpected_failure` — not a 400 — when the password exceeds 72 bytes. Confirmed by direct reproduction: 68 bytes succeeds, 80 bytes reliably fails, same error shape every time (deterministic, not transient/rate-limited).

**Why this matters:** every prior acceptance run in this project used an in-memory fake Auth transport with no such limit, so this defect was invisible until the first genuine live contact — a textbook case of a fake not matching a real backend's hidden constraint. Any password/secret derived by concatenating variable-length identifiers must be length-bounded (hash or truncate to a fixed size) rather than raw-concatenated, regardless of how reasonable each individual input looks.

**How to apply:** before trusting a "creation succeeded" fake-backed test as proof a live create will work, check whether any derived string (password, token, slug) has an unbounded length that depends on run-scoped or user-scoped identifier length.

## "Also failed" reporting gap — corrected root cause (was mis-attributed to double-closure)

An earlier pass at this project recorded the "cleanup/closure/residue also failed" symptom as a double-closure defect (a second subsystem re-attempting to close an identity the first one already deleted). A later, full code trace plus a local reproduction using real high-level production code and fake low-level I/O **disproved that specific mechanism**: the closure sweep is never even invoked in this scenario, because the all-or-nothing bootstrap-then-compensate design means an already-compensated identity is structurally never exposed to it (its target list resolves empty whenever compensation happens at all). No double-delete of an Auth identity was reproducible through any traced path.

The real, reproduced cause was different and narrower: an unconditional post-failure reconciliation step (residue check) called into a low-level adapter whose own internal "have I bootstrapped yet" precondition flag was never set (because the real failure happened *before* that adapter's bootstrap call was ever attempted) — so it threw a generic precondition error that got folded into the lifecycle's accumulated failure list, even though there was categorically nothing to reconcile.

**Why this matters:** a plausible-sounding "two subsystems fight over the same cleanup" story (matching a known general trap — see manifest-continuity-vs-reference-equality.md and frozen-cleanup-ownership-conflict.md) is not automatically the right diagnosis just because the symptom fits the shape. Treat an inferred root cause as a hypothesis until it survives an actual code trace + reproduction with real high-level logic, not as settled fact — even once written down.

**How to apply:** when a lifecycle failure report says cleanup/closure/residue "also failed," don't assume which of {closure sweep, residue reconciliation, a post-op read-back, some other exception path} is responsible. Reproduce locally with real high-level code and fake low-level I/O, log which sub-step actually threw, and check whether the failed sub-step's own precondition/gating logic assumed an earlier step had run that in fact never started.
