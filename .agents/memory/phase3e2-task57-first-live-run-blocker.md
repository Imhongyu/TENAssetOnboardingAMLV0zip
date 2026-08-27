---
name: Phase 3E-2 Task 57 — first live run blocker
description: Real GoTrue/bcrypt password-length limit and a double-closure reporting gap found on the very first genuine live R2 acceptance run.
---

## Password length vs GoTrue/bcrypt

Any synthetic-user password derivation that concatenates a run marker + persona name (e.g. `Task58-<marker>-<persona>-Aa1!`) can exceed 72 bytes once the marker is long (run-scoped ids often run ~40+ chars) and the persona name is long (e.g. "complianceOfficer" vs "admin"). Supabase Auth (GoTrue, bcrypt-backed) returns a real HTTP 500 `unexpected_failure` — not a 400 — when the password exceeds 72 bytes. Confirmed by direct reproduction: 68 bytes succeeds, 80 bytes reliably fails, same error shape every time (deterministic, not transient/rate-limited).

**Why this matters:** every prior acceptance run in this project used an in-memory fake Auth transport with no such limit, so this defect was invisible until the first genuine live contact — a textbook case of a fake not matching a real backend's hidden constraint. Any password/secret derived by concatenating variable-length identifiers must be length-bounded (hash or truncate to a fixed size) rather than raw-concatenated, regardless of how reasonable each individual input looks.

**How to apply:** before trusting a "creation succeeded" fake-backed test as proof a live create will work, check whether any derived string (password, token, slug) has an unbounded length that depends on run-scoped or user-scoped identifier length.

## Double-closure reporting gap (self-inflicted false failure)

When Auth bootstrap fails partway through persona creation, one accepted subsystem (phaseOne's own Task 80/82 compensation) already deletes the exact created identity — confirmed independently via direct Auth admin query (0 residual users). A second, later subsystem in the same lifecycle orchestrator then *also* iterates auth-closure targets and tries to close/read-retained-evidence on that same now-deleted identity, which fails (404/not found) and gets recorded as a generic lifecycle failure — producing a misleading "cleanup/closure/residue also failed" message even though the true database state is already clean.

**Why this matters:** this is the same shape as the general "two accepted subsystems each assume sole ownership of the same cleanup" trap (see manifest-continuity-vs-reference-equality.md and frozen-cleanup-ownership-conflict.md), but specific instance not previously caught because it only manifests when a real failure actually occurs mid-bootstrap against a real backend — fake-backed tests rarely inject a real failure at that exact point with real backend behavior.

**How to apply:** when a lifecycle failure report says cleanup/closure "also failed," always independently re-verify actual residue (don't trust the self-report) before concluding cleanup is unsafe — the report can be a false negative caused by a second subsystem tripping over a resource the first one already correctly removed.
