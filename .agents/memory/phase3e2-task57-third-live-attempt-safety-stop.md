---
name: Phase 3E-2 Task 57 — third live attempt, safety stop
description: Task 92's ownership-capture fix proven working live (zero residue), but the underlying readSyntheticUserCreationRecord verification failure itself recurred a third consecutive time; classified as a safety stop, no further blind retry.
---

## What happened

A third real live Task 57 run against R2, made after Task 92's targeted
ownership-capture repair was accepted, failed with the exact same
underlying symptom as the first two live attempts: a persona's raw Auth
create succeeds, then its own `readSyntheticUserCreationRecord`
verification read fails. The failure now surfaces as Task 92's own typed
`R2PartialAuthCreationFailure` at stage F
(`committed-f-phase-one:bootstrap-or-scenario-execution`), before any
F1–F12 scenario is scheduled.

## What's proven vs. what's still unknown

**Proven (by independent read-only re-verification, not by trusting the
outer report):** Task 92's compensation mechanism worked correctly live —
an immediate post-run clean-start check matched the accepted baseline
exactly (0 Auth users, 0 marked residue, business tables unchanged), so
the provisionally-owned Auth user this run created was actually removed.
The outer `task67-lifecycle-orchestrator.ts` structured report still read
`safeClosureStatus: "unknown"` — this is the same known, already-documented
scope gap (that field only populates on the inner call's full success) and
is NOT itself evidence of failed compensation.

**Still unknown:** why the live `readSyntheticUserCreationRecord` read
itself keeps failing against the real GoTrue/Postgres round trip. Three
consecutive real attempts have hit this same symptom despite two separate,
independently reviewed repairs (Task 82's bootstrap-ordering fix, Task
92's ownership-capture fix) targeting adjacent parts of the same failure
surface. No fake-transport test has ever reproduced the verification
read's own live failure mode — every existing test assumes the read
succeeds or is told to fail by a scripted fake, never modeling why a real
live read might genuinely fail.

**Why this matters:** don't conflate "the safety net around a failure
works" with "the failure's root cause is understood." A recurring failure
symptom surviving two rounds of adjacent repairs is a strong signal the
real root cause lives one layer away from where the fixes have been
aimed (in this case: inside the verification read's own live behavior,
not in ownership/compensation bookkeeping around it).

**How to apply:** before any further live attempt, run a dedicated,
narrowly-scoped, read-only-first investigation specifically into why
`readSyntheticUserCreationRecord` fails against real GoTrue/Postgres
(timing/replication lag, response-shape mismatch, rate limiting, etc.) —
do not simply retry live again hoping for a different result, and do not
assume the next failure will be the same shape as this one.
