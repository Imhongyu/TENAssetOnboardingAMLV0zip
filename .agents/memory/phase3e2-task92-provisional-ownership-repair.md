---
name: Phase 3E-2 Task 92 — provisional ownership repair
description: Repaired Task 91's orphan defect by capturing ownership immediately after a create call succeeds, before its own follow-up verification runs; upgraded to verified only on success.
---

## The pattern

When a creation call is followed by its own separate verification step (a
second read to confirm the created resource), and cleanup/compensation
depends on a resource being "known/owned", register ownership immediately
after the raw creation response returns the real identifier — BEFORE the
verification step runs — not after verification succeeds. Mark it
provisional (e.g. a boolean flag) until verification confirms it, and
gate every consumer that requires full readiness (sign-in, binding, later
stage progression) on that flag, not just on the ownership record's mere
presence.

**Why:** a verification step can fail independently of whether the
underlying resource was actually created. If ownership is only recorded
after verification succeeds, a real created resource whose verification
read alone fails becomes a permanent, untrackable orphan — compensation
has nothing to find. This is a generalizable trap for any
"create → verify → register" sequence, not specific to Supabase Auth.

**How to apply:** split "ownership capture" (fires on raw creation success)
from "readiness capture" (fires on verification success) as two distinct,
independently-observable states on the same stored record. Compensation
paths must work off the ownership state alone, and must not require the
same fallible verification read to succeed again on retry — use the
already-known creation-response facts as sufficient proof for deletion.

## Scope-boundary lesson

A caller-level fix that makes an inner function's own compensation succeed
does NOT automatically change a separate, higher-level structured-failure
report that a different, already-reviewed subsystem computes from its own
bookkeeping (populated only on that inner call's full success). Before
claiming a spec's "safe closure attempted and succeeded" requirement is
satisfied end-to-end, check which layer actually computes that field —
don't assume a lower-layer repair rescopes an upper layer's unrelated
field. State the boundary explicitly in the result artifact rather than
silently reinterpreting the requirement.
