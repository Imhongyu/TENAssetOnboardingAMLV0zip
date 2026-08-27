---
name: Phase 3E-2 Task 91 — ownership-capture-coupled-to-verification defect
description: Root cause found for the recurring live complianceOfficer Auth orphan after Task 82's fix; a distinct, narrower ownership-capture gap.
---

Root cause (best-evidenced via code trace + local reproduction with real high-level code + faked I/O; the literal live exception text was never captured because the harness's own redaction discards it before logging):

`createSyntheticUser` registers ownership (`identities.set` / the caller's `created.set`) only AFTER its own lightweight post-creation verification read (`readSyntheticUserCreationRecord`) succeeds — not immediately after the raw creation call returns a UUID. If that verification read itself fails for a persona whose raw Auth user was genuinely just created, the whole call rejects before ownership is ever registered, and that real, live resource becomes permanently untrackable by every downstream compensation mechanism (`if (!actualUserId) continue;` has nothing to find).

**Why this matters:** this is a *different, narrower* defect than the one Task 82 already fixed (Task 82 fixed self-verification via the FULL, profile-requiring binding check happening too early). This new gap is specifically about the LIGHTWEIGHT creation-record check's own failure mode, which no existing fake transport in this repo has ever modeled — every fake makes that call unconditionally succeed once the user exists in its map.

**How to apply:** any "create real resource, then verify it, then register ownership" sequence must register ownership from the create call's own response BEFORE attempting any subsequent verification read — verification failure must never erase traceability of an already-real resource. When adding regression coverage for Auth-bootstrap ordering, always include a case where the lightweight post-creation check itself throws (not just the full/later binding check), since that's the gap that slipped through twice against real R2 with the identical persona (complianceOfficer, 2nd of 6 in COMMITTED_F_PERSONAS) and the identical "persona before it cleanly compensated" pattern both times. Minimum repair (not yet implemented, pending a dedicated task): capture ownership immediately after the raw creation response, before the verification read.
