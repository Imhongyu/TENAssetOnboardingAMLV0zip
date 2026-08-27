---
name: Phase 3E-2 Task 75 — final pre-live review found a real closure gap
description: Independent pre-live review classified FAIL (not PASS) due to a distinct, previously-unnoticed Auth closure gap; documents the reasoning pattern for spotting it.
---

Task #75 (final independent pre-live review before authorizing the real Task #57 live run) re-verified all 25 required closure-table items from scratch against current source, not prior task summaries. 24/25 were genuinely CLOSED; one was OPEN, which is enough to block Task #57 under the review's own "any OPEN blocks" rule.

**The gap:** `banSyntheticUser` (r2-live-access-revocation-transport.ts) confirms GoTrue's admin API *accepted* a ban request (`banned_until` is set) but never independently attempts a real post-ban password sign-in to prove the ban is *enforced*. This is architecturally distinct from the already-real "stale-token denial" probe (which re-uses the old session token against `/auth/v1/user`, not a fresh sign-in) — the closure contract's own header comments name "ban future sign-in" as a separate required step, but no code proves it live.

**Why this pattern matters:** the harness deliberately never trusts "the request succeeded" as proof of a downstream effect (e.g. Task #63's mutation observation rejects HTTP-success-as-proof). This same standard was not applied to the ban step, and it survived several earlier reviews (Task #71/73/74) because those reviews focused on the parts of Auth closure that changed, not a fresh top-to-bottom re-derivation of the closure-table item list itself.

**How to apply:** when reviewing a fail-closed proof chain, check every claimed proof against "does this independently observe the effect, or just the acceptance of the request that should cause it?" — the two are easy to conflate, especially for admin API calls that return a plausible-looking success field. A proposed follow-up task (`Prove a banned test identity can no longer log in...`) captures the minimum repair (one more real sign-in attempt asserting rejection, mirroring the existing stale-token pattern) but repair was explicitly out of scope for the review task itself.
