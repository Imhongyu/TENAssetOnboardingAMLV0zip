---
name: Phase 3E-2 Task 81 — independent review lessons
description: How to independently re-verify a prior task's throw/safe-closure fix without re-trusting its own report; a real gap found via code trace.
---

## Trace beats trust for fail-closed claims, but a static trace is legitimate evidence
When reviewing a claimed fix to a throw/exception safe-closure path, re-read
the actual current file (not the summary of writing it) and check whether the
safety-net code (cleanup/closure/residue loops) is gated on *how* an error
outcome was produced (returned vs thrown) or runs unconditionally. If it's
unconditional, that is sufficient proof by construction — an executable test
is not strictly required to close a "verify this converges" review item, but
its absence is still worth flagging as a coverage-hardening gap.

## A component's own catch-all can make a defensive try/catch's throw surface narrower than assumed
Before treating a newly-added try/catch around a dispatch call as protecting
against "any real service error," check whether the callee itself already
has an internal catch-all that guarantees it never throws (grep for a test
asserting "must resolve, never throw, per its own catch-all contract").
**Why:** the real motivation for a defensive try/catch can turn out to guard
only local wiring/identity checks (e.g. a manifest-binding assertion), not
the network call people assume it defends against. This doesn't invalidate
the fix, but changes what should be tested and how the gap should be scoped.
**How to apply:** when auditing a "handle thrown errors from X" fix, find
X's own contract/tests first, not just the call site.

## Don't conflate two different personas/lifecycles as needing one shared safe-closure mechanism
A codebase can legitimately have two independently-scoped persona lifecycles
(e.g. one for scenario-execution personas, one for behavioral-acceptance
personas) each with its own fully self-contained safe-closure block, invoked
sequentially with no shared mutable state. "All failure modes must converge
on the same reviewed machinery" should be interpreted per-lane, not as a
literal single code path across the whole system — check invocation order
and shared state before flagging this as a violation.
