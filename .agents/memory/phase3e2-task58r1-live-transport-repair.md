---
name: Phase 3E-2 Task 58R1 — live-transport repair lessons
description: materializeAuxiliaryGraph wiring gap, fake-pg audit_events coverage pattern, and a frozen-adapter cleanup ownership-check defect found once full dispatch was reached.
---

## Optional `?.`-guarded composition ports can be silently unwired
`materializeAuxiliaryGraph` was called via `ports.materializeAuxiliaryGraph?.(...)`
from a composition root that had already been reviewed and marked correct —
the call site was fine, but the transport it called into never actually
implemented the method, so the optional chain silently resolved to
`undefined` and the whole auxiliary fixture graph (27 of 57 manifest keys)
was never written. **Why:** a `?.`-guarded call always "looks wired" from
the call site alone; only checking the object literal that's actually
returned proves whether the optional capability exists. **How to apply:**
when reviewing a composition path that calls an optional port, verify the
concrete factory function actually assigns that key on its returned
object — don't stop at the call site looking correct.

## Auth/fixture-id resolution timing in fake test harnesses
Any `ExpectedAuditEvent`/similar structure built by calling the real
contract helpers (e.g. `audit()`, `createCommittedFPlanFromManifest`)
against a manifest snapshot taken *before* bootstrap will have `undefined`
actor-user-ids and pre-capture (placeholder) entity ids — those fields are
only populated once Auth users are actually created and generated fixture
ids are actually captured during dispatch. **Why:** a plan/manifest object
in this harness is immutable; each bootstrap/capture step produces a new
frozen object rather than mutating the original. **How to apply:** when a
fake test double needs to answer queries in terms of "the current expected
state" (e.g. audit_events rows), keep a `let liveManifest` updated via the
same binding helpers (`bindCommittedFAuthUser`, `captureCommittedFGeneratedFixtureId`)
the real system uses, and re-derive the expected structure fresh from it
at query time — don't snapshot once before bootstrap.

## `profiles.id` must equal the real Auth user id in fakes
A fake `GET /rest/v1/profiles` handler returning a synthetic id (e.g.
`profile-${userId}`) instead of `id: userId` silently breaks any session-
identity check that compares a profile row's id against the authenticated
user id (e.g. MFA-upgrade `assertSessionIdentity`). **Why:** `profiles.id`
is a real FK to `auth.users(id)`; only surfaces once an MFA/session-
identity check is actually exercised, which requires execution to get far
enough to reach it. **How to apply:** any fake Postgrest/Auth double for
this schema must always resolve profile ids to the exact auth user id, not
a derived/prefixed string.

## Frozen adapter cleanup defect: stale manifest reference (found, not fixed)
`r2-concrete-production-adapter.ts`'s `isOwnedFixtureCreated` compares its
input manifest against a `manifest` variable assigned once at bootstrap
and never refreshed. The executor legitimately replaces its own
`workingPlan.manifest` with a new frozen object on every generated-
fixture-id capture (8 times in a normal run) and passes that evolved
manifest into cleanup. Once even one capture has happened — every real
run — the reference comparison fails for every cleanup instruction, so no
Class-A DELETE is ever issued and the residue check then (correctly)
fails. **Why this matters:** this reproduces identically against the real
R2 database, not just the fake pg client — confirmed by reading the
capture/comparison code, not by symptom alone. It was invisible in every
prior session because no earlier run's dispatch loop ever completed
without an earlier-stage failure. **How to apply:** before Task #57 (live
R2 run) executes, this ownership check must be fixed to recognize a
manifest that has since had generated ids captured onto it (e.g. compare
by `marker` or by whether the instruction's id is present in both, not by
object identity). A follow-up task for this fix was proposed (see project
tasks) rather than fixed inline, since the file is frozen for this task.
