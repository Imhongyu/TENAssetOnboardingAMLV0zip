---
name: Reserved fixture id vs materialized fixture row
description: A bootstrap step that owns an id for a fixture graph must not assume owning the id means a physical row must exist yet — a later step may be the sole, correct place that creates it.
---

## The pattern
A live-harness bootstrap step inserted a real row for every key in a fixture manifest, including one whose actual row-creation was contractually owned by a *later* step in the same run (a "supersession" write that performs the one and only INSERT for that id). Because bootstrap ran first and always inserted a row under that same id, the later step's own precondition (requiring that id's row to be absent) always failed, and had the precondition been bypassed, the later step's plain INSERT would have collided on the primary key.

**Why:** a fixture-graph bootstrap contract that requires "one row per key" is not the same claim as "one row per key, right now." When a key's row is supposed to come from a specific, later, single-writer step, bootstrap must reserve the id (so ancestry/ownership/cleanup bookkeeping still works) without materializing the row.

**Fix pattern that worked:** split bootstrap's per-key loop so the one exception key gets no physical INSERT, while still being pushed into the returned per-key row list (so downstream manifest-level consumers are unaffected). Do NOT convert the later step's INSERT into an upsert to tolerate a pre-existing row — that conceals the actual bug instead of removing its cause.

**How to apply:** whenever a bootstrap/setup step claims "N rows for N manifest keys" as an invariant, check whether any key's real row is supposed to be created by a *different*, later, single-owner code path before assuming bootstrap should materialize it too.

## Downstream defect this fix exposed
Fixing the above let a full lifecycle composition run far enough, for the first time, to reach a second, independent, pre-existing conflict: an already-accepted "exact business-timeline" primitive's own internal cleanup step deleted the same row that a *separate*, already-accepted "auxiliary retention cleanup" wrapper (run right after the primitive returns) also tries to delete — both assuming they own the one deletion. See `frozen-cleanup-ownership-conflict.md`.
