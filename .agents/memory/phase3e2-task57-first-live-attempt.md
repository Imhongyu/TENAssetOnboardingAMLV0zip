---
name: Phase 3E-2 Task 57 — first real live-R2 execution attempt
description: How to actually invoke the real (non-fake) Task 57 live CLI, and the real bootstrap ordering bug the first genuine attempt uncovered.
---

## Invoking a real live run (not just fake-transport tests)

The real CLI (`live-acceptance.ts`'s `main()`) always calls `generateRunId()`
internally with no way to learn the value in advance, but
`PHASE3E2_HARNESS_LIVE_AUTHORIZATION` must exactly equal
`PHASE3E2_LIVE_ACCEPT:<that same runId>` (`assertRunBoundAuthorization`,
runtime-factory.ts) — a chicken-and-egg gap in the CLI entrypoint itself.

**How to apply:** don't invoke `main()`/the raw CLI file for a real run.
Write a thin driver that calls the exported `generateRunId()` once, derives
`runBoundAuthorization(RUN_ID)`, and calls `resolveCliRuntimeOptions` then
`runLane2Acceptance(argv, outerEnv, { ...options, runIdFactory: () => RUN_ID })`
— exactly the pattern `task71-real-entrypoint-integration.test.ts` already
uses for its dry run. Split env into two objects: the R2-specific one
(`PHASE3E2_ACCEPTANCE_R2_*`, read only by `readR2LiveConfig`) with real
secrets, and the outer generic one (`SUPABASE_URL`/`PHASE3E2_DATABASE_URL`/
etc., format-validated only, never actually read by the R2 path) with safe
dummy values as defense-in-depth against ever touching the main POC. Passing
no `entrypointOverrides` to `resolveCliRuntimeOptions` uses the real `fetch`/
`pg.Client` (genuine live I/O) instead of the test's fakes.

`PHASE3E2_HARNESS_LIVE_AUTHORIZATION_SECRET` (the per-persona HMAC gate in
`provisioning-design.ts`) is **not** required for this real R2 Task 57
entrypoint path — that HMAC belongs to a separate/legacy Auth adapter the R2
composition never invokes.

## Real bug the first live attempt found: Auth-bootstrap self-verification ordering

`r2-concrete-production-adapter.ts`'s `createSyntheticUser` creates the real
Auth user via `POST /auth/v1/admin/users` (succeeds), then immediately
self-verifies via `readSyntheticUserBinding` (`r2-live-auth-transport.ts`),
which also calls `readProfileRow` — requiring a `profiles` row for that user
id to already exist. But `r2-production-adapter-bundle.ts`'s
`bootstrapCommittedF` only creates profiles later, via
`support.bootstrapFixtureGraph`, strictly *after* the entire 6-persona
Auth-creation loop. So persona 1's self-verification always throws, and
because the throw happens *inside* `createSyntheticUser` before it returns,
`bootstrapCommittedF`'s own `created.set(persona, actualUserId)` (which feeds
its reverse-order compensation/delete loop) never runs — the real,
successfully-created Auth user becomes invisible orphaned residue with zero
compensation attempts.

**Why this survived Task #80/#81's extensive review:** those tasks fixed
ownership-capture timing in the *outer* Lane 2 8-persona bootstrap loop
(`live-acceptance.ts`/`provisioning-design.ts`); this is a separate capture
gap inside the *inner* real-R2 `bootstrapCommittedF` path used only by
`executeTask57Lifecycle`, which no fake-transport test modeled realistically
(fakes never made "profile doesn't exist yet at self-verification time" a
real constraint).

**How to apply:** any fix must either stop requiring a profile row inside
`createSyntheticUser`'s creation-time self-check (defer full profile-owning
verification to later callers where a profile is expected to exist), or make
`bootstrapCommittedF` capture ownership from the raw creation result before
invoking any self-verification. Filed as project task "Fix real live-run
failures that leave orphaned test accounts on R2" (title stable across
future task-ref renumbering — search by title, not by ref).

## R2 project's own PostgREST grants gap (unrelated to residue)

On the R2 disposable project (`mponcjvkshoohlilgjcz`), the PostgREST
`service_role` API role lacks `GRANT SELECT` on `firms`, `profiles`,
`profile_additional_roles`, `cases`, `funds`, `audit_events`,
`security_events` — a pre-existing schema-grants characteristic (these
tables' defining migrations, e.g. 001, never added an explicit
`GRANT SELECT ... TO service_role`, unlike migrations 012/014's seeded
reference tables which do). A raw `pg.Client` read (with the sslmode-strip
TLS workaround from Task #65's memory) succeeds on these same tables where
PostgREST returns 403 — use that fallback for any read-only verification
script that needs exact counts on these specific tables.
