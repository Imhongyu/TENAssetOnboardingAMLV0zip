---
name: Task #57 — Auth-closure vs retained-evidence FK conflict
description: Why deleting synthetic Auth users after a live F/G acceptance run is structurally incompatible with retaining Class-B/C audit/security evidence, given the current schema's FK actions.
---

## The conflict

`profiles.id` is `REFERENCES auth.users(id) ON DELETE CASCADE` (migration
001_v1_phase1.sql). Deleting a GoTrue Auth user (hard delete — the reviewed
`deleteOwnedSyntheticUser` in r2-live-auth-transport.ts sends a plain DELETE
with no soft-delete flag) therefore cascade-deletes that user's `profiles`
row.

But `cases.assigned_to`, `cases.created_by`, `audit_events.user_id`, and
`security_events.user_id` all `REFERENCES profiles(id)` with **no** `ON
DELETE` clause — Postgres default is `NO ACTION` (RESTRICT-like). Any
acceptance run that both (a) retains Class-B/C audit/security evidence
permanently (a stated PASS requirement — audit/security reconciliation +
Class-B/C retention) and (b) fully deletes the run's synthetic Auth users
will have surviving `audit_events`/`security_events` rows whose `user_id`
still points at the profile being cascade-deleted — Postgres will reject
that DELETE with a foreign-key violation.

**Why this matters:** this is not an execution-order bug. No reordering of
cleanup/G1/G2/Auth-closure steps avoids it, because retained evidence is
*permanent* by design (never deleted) while Auth-user deletion is
unconditional. The two requirements are mutually exclusive under the
current schema. It only surfaces against a real Postgres database — every
existing fake-pg-backed test (including the Task #63-repaired
`r2-live-full-composition.test.ts`, which asserts `deletedUserIds.size ===
6`) doesn't enforce FKs, so this gap was invisible until schema-level
review.

**How to apply:** before attempting a live run that both creates synthetic
Auth users and expects to fully close them while retaining audit/security
evidence, check whether the schema still lacks `ON DELETE SET NULL` (or
equivalent) on `cases.assigned_to`/`created_by`,
`audit_events.user_id`, `security_events.user_id`. If it does, either the
schema needs a migration (SET NULL on those FKs, preserving the row but
nulling the actor reference) or the acceptance criteria's "fully close all
Auth users" requirement needs to be relaxed to "close all Auth users not
referenced by retained evidence." This is a source/schema change and is
out of scope for an execution-only acceptance task — surface it rather
than attempting a live run expected to fail at the Auth-closure step.
