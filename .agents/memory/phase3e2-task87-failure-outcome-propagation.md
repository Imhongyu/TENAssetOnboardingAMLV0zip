---
name: Phase 3E-2 Task 87 — failure outcome propagation repair
description: How the Task 86 cleanupStatus blind spot was closed; the general pattern for reporting an opaque composed call's real outcome instead of unrelated bookkeeping.
---

Repaired the Task 86 defect (see phase3e2-task86-safe-closure-blindspot.md)
by making the failure itself carry proof, rather than trying to make the
outer bookkeeping more thorough.

**Pattern:** when an opaque single composed call (`executeTask57Lifecycle`)
can fail at several internal stages with very different owned-resource
implications, define the thrown error as a typed class carrying a
structured detail object — stage, operation, returned-vs-thrown, the exact
known owned-resource list, and independent status fields for each
downstream concern (safe-closure vs residue reconciliation). The outer
wrapper catches by `instanceof`, captures the detail, then rethrows
unchanged so existing generic error handling still runs. The detail is
folded into the outer status via a small pure function where `failed` >
`unknown` > `success`-promotes-base > `base`, so a real "unknown" always
overrides a misleadingly optimistic base status computed from unrelated
bookkeeping (this is the exact override that closes the Task 86 gap).

**Why:** `"not-required"` must only ever mean "provably zero owned
resources could exist" (i.e. the failure happened before any adapter call,
such as a synchronous precondition throw) — never "we have no bookkeeping
for this path so we assume nothing happened." Any failure reached *after*
the first adapter call is inherently knowable (success/failed) or, if the
call itself was opaque, must be reported `"unknown"`, never silently
downgraded to `"not-required"`.

**How to apply:** before adding a new composed/opaque call inside an
existing status-reporting wrapper, check whether the wrapper's status
fields are derived from *that specific call's own reported outcome* or
from older bookkeeping state (maps/flags) that structurally never gets
populated on that call's failure path. If it's the latter, that reporting
wrapper needs the same structured-detail + fold-with-override treatment,
not a more careful re-derivation from the same stale bookkeeping.
