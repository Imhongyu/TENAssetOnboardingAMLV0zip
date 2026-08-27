---
name: Lightweight identity ownership vs full binding proof split
description: Pattern for decoupling "resource created/owned" from "resource fully ready" when the readiness check depends on state a later step creates.
---

## Problem shape

A creation call (e.g. Auth user signup) is immediately followed by a
self-verification that checks MORE than creation alone guarantees (e.g.
it also expects a dependent row like a profile, created only in a later
bootstrap stage). The self-verification throws before creation's own
success can be recorded anywhere, so the caller has no id to compensate
with — a real resource is now orphaned with no cleanup path.

**Why this is easy to miss:** the strict/fail-closed check *looks* like
the right thing to run right after creation. The bug isn't that the check
is wrong — it's that it's proving a fact that isn't contractually true
yet at that point in the lifecycle.

## Fix pattern

1. Define two operations instead of one: a **lightweight** check that
   only re-reads state creation itself guarantees (id, echoed identity
   fields, ownership marker) with no dependency on later-created state,
   and a **full** check that also validates the later-created state.
2. Creation's own self-verification, and any cleanup/compensation
   pre-check, must use ONLY the lightweight check. Ownership must be
   capturable and compensable the instant creation succeeds, independent
   of whether any later stage ever runs.
3. The full check gets *moved*, not deleted — it becomes a dedicated
   "confirm now-ready" step invoked once the dependent state is expected
   to exist (e.g. after all profiles are bootstrapped), and it still
   fails closed on missing/wrong dependent state.
4. Any state field that used to be "always present after creation"
   (e.g. a full proof/binding object) should become nullable until the
   full check first passes, and any downstream method that requires full
   readiness should explicitly guard on that null and fail closed with a
   clear message — don't rely on it being "structurally impossible" to
   call too early.

## The trap: the same bug hides twice

Once you fix the creation-time self-verification, check every OTHER call
site that also does a full-readiness check before something safety
sensitive — especially the compensation/delete path. Compensation is
exactly the path that must work when something upstream already failed
(e.g. before the dependent state was ever created), so if its pre-check
also demands the dependent state, cleanup will throw for the exact
personas/records that most need cleaning up. Grep for every caller of the
full check, not just the one in the bug report.

**How to apply:** whenever you split a "created" fact from a "ready"
fact, treat it as three separate call sites to fix — creation's
self-check, the ready-confirmation step, and the compensation/delete
pre-check — and verify all three with a regression that specifically
simulates "dependent state never appears."
