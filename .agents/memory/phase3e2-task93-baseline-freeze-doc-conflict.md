---
name: Phase 3E-2 Task 93 — baseline freeze doc conflict handling
description: How a documentation-only "record this status" instruction was reconciled against stale existing docs that stated the opposite, without live re-verification.
---

Task #93 instructed recording migration 023 as "APPLIED TO MAIN POC /
STRUCTURAL VALIDATION PASS / LIVE BEHAVIORAL ACCEPTANCE PENDING", but the
existing docs (PROJECT_HANDOVER.md, MIGRATION_REGISTER.md,
DEVELOPMENT_ROADMAP.md) said "DRAFT / UNACCEPTED / NOT APPLIED" — and the
task's own constraints forbade any live Supabase action (including
read-only) to check which was true.

**Resolution pattern used:** record the instructed status, but explicitly
flag the unverified transition in every artifact that states it (per this
project's own "flag conflicts for human review, don't silently resolve"
rule), rather than either blindly overwriting the docs or refusing to
record the new status. Documentation edits themselves were prepared as a
diff artifact and NOT applied directly to the live docs files, since a
status this consequential (and this disputed) should be reviewed by the
project owner before becoming canonical — this mirrors the git-checkpoint
section's own "prepare, do not push" pattern elsewhere in the same task.

**Why:** across many Task #57 rounds this session, canonical docs
(PROJECT_HANDOVER.md etc.) had drifted far behind actual session state
(still referencing Task #18/#20/#21 framing, migration 023 as
draft/unapplied) — a multi-task session's docs need an explicit
reconciliation pass like this one periodically, not just incremental
status-line edits, or they silently become unreliable as a "source of
truth" for a fresh session/agent.

**How to apply:** when a task instruction asserts a fact that contradicts
current repo state and you're barred from live-verifying it, don't just
silently adopt or silently reject the instruction — record it as
instructed AND write an explicit, findable disclosure of the conflict and
what remains unverified, in both the artifact and the proposed doc diff.
