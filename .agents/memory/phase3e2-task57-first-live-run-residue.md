---
name: Phase 3E-2 Task 57 — first live run left real residue
description: The first genuine live Task 57 run against R2 failed at scheduled=0 and left a real Auth user + firm + firm-scoped auxiliary rows behind; the pre-existing read-only clean-start script was what proved it.
---

## What happened
The first real (non-dry-run) execution of `task57-live-runner.ts` against the
live R2 disposable Supabase project returned `{"classification":"FAIL",
"scenarioCounts":{"scheduled":0,...},"cleanupStatus":"not-required"}` —
failing before any F1-F12/G1/G2 scenario was scheduled, inside the single
composed `executeTask57Lifecycle` call.

Running the pre-existing, reviewed, read-only diagnostic
`scripts/phase3e2-harness/task57-live-clean-start-check.ts` immediately
afterward proved the outer "cleanupStatus: not-required" was misleading:
real residue existed —one synthetic Auth user (persona `complianceOfficer`,
no matching `profiles` row) plus one `firms` row and its firm-scoped
auxiliary catalog rows (`pi_classification_config`, `cpi_questionnaire_versions`,
`cpi_readiness_item_config`). All F/G-scoped tables (cases, documents, kyc,
cpi_assessments, audit/security events, etc.) were confirmed empty.

## Why this matters
**Why:** `executeTask57Lifecycle`'s internal safe-closure only guarantees
compensation for states its own reviewed/tested code paths reach — a
failure very early (Auth-created-but-profile-not-yet-materialized, during
firm/auxiliary-graph bootstrap) was never exercised against a *real* GoTrue
+ Postgres round trip by any fake-transport test, so nothing caught that
this specific partial state isn't compensated. "cleanupStatus: not-required"
at the *outer* `live-acceptance.ts` layer only reflects that layer's own
bookkeeping (empty `sessions`/`adapters` maps because the whole thing
happens inside one opaque `executeTask57Lifecycle` call) — it says nothing
about what that inner call may have created and failed to roll back.

**How to apply:** Never trust an outer "cleanup not required" verdict as
proof of zero live residue when the real mutating call is a single opaque
composed function. Always independently re-run
`task57-live-clean-start-check.ts` (read-only, GET/SELECT only, safe to run
any time) after any live attempt, pass or fail, before believing residue is
zero. Do not improvise deletion of found residue — treat it as a signal
that the internal safe-closure has a real gap and needs a dedicated,
reviewed investigate → repair → review cycle (the same pattern already used
for the Task #84 password/residue-guard defects) before any further live
attempt.
