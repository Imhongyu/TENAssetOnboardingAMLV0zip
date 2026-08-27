---
name: Phase 3E-2 Task 67 — closure wiring & executor-decoupling lessons
description: Durable patterns from wiring Auth/MFA access-revocation closure after G1/G2 — phase-one/phase-two executor split, GoTrue session-revocation mechanics, and a fake-test-double pattern for production-only adapter brands.
---

## Phase-one/phase-two executor decoupling pattern

When a bundled executor function must let a *new* caller intervene between
two of its internal phases (here: G1/G2 needed to run between "F-suite" and
"cleanup/closure") without duplicating logic or creating a second engine:

- Extract the first phase into its own exported function that **never
  throws** — it returns a discriminated `{outcome:"success"|"error", ...}`
  instead, so a new orchestrator can inspect the result and still run
  cleanup/safety-net steps even on failure.
- Keep the original bundled function as a thin wrapper: it calls the new
  phase-one function internally, then runs its own unchanged
  cleanup/second-phase logic exactly as before. Every existing caller's
  behavior stays byte-for-byte identical — verified by re-running all
  pre-existing tests that exercise it after the split.
- The new orchestrator that wants the corrected ordering calls the
  extracted phase-one function directly, never the original bundled
  function (calling the bundled one would just reintroduce the ordering
  bug you're trying to fix).

**Why:** this was the only way to fix "closure runs before G1/G2" without
touching the 9+ existing callers of the bundled executor or building a
parallel acceptance engine.

## Supabase/GoTrue Auth admin: session revocation has no by-user-id endpoint

GoTrue's admin API cannot revoke sessions by user id directly. `POST
/auth/v1/logout?scope=global` revokes all sessions for whichever user the
**bearer JWT's own `sub` claim** identifies — you must supply one of that
user's own previously-issued access tokens as the bearer, not the service
role/secret key. A user's pre-MFA sign-in token works fine for this even
if their session was later upgraded to AAL2; the revocation is scoped by
`sub`, not by which specific token/session it came from.

**How to apply:** any admin-driven "kill this user's sessions" flow needs
a captured access token for that exact user, threaded in from wherever
the session was originally opened (a `resolveAccessToken(target)`-style
seam if the closing code doesn't itself do the sign-in). To actually prove
revocation worked (not just that the API call returned 2xx), immediately
re-probe a GoTrue-only endpoint like `GET /auth/v1/user` with the same
stale token and require it now be rejected — this is a real, cheap,
fake-transport-testable postcondition that catches a silent no-op logout.

## Fake test doubles for adapters gated by a production-only brand symbol

Some adapters are protected by a runtime binding check requiring a
specific exported brand symbol (e.g. `assertR2ProductionGIoBinding`
requiring `R2_PRODUCTION_G_IO_BRAND`) so a test double can't silently pass
as the real production adapter. To unit-test an orchestrator that calls
through such a guarded seam, tag the fake test double object with the same
exported brand symbol the real adapter uses — don't loosen or bypass the
guard itself. This is an established pattern already used by this
codebase's own Task #54 tests.
