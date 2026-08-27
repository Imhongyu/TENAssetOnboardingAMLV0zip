---
name: Phase 3E-2 Task 76 — post-ban future sign-in enforcement proof
description: Closing "ban accepted" vs "ban enforced" gaps in Auth-closure flows; password-continuity-without-persistence pattern.
---

## The gap this closes
An access-revocation/ban step that only checks the admin API's own accept
response (2xx, `banned_until` present) is not proof the ban is enforced.
A prior review correctly flagged this as an open item even though every
other closure check (old-session denial, ban-state, profile deactivation)
already passed. Acceptance of a mutation request is never proof of its
downstream effect — this generalizes beyond Auth bans to any "did the
write take effect" claim (see also the Task #75 review-lesson memory).

**How to apply:** whenever a closure/enforcement flow bans, revokes, or
disables something, require an independent *behavioral* re-probe of the
denied capability itself (a real subsequent attempt that must fail), not
just a successful mutation response, before treating enforcement as
verified.

## Password continuity without persistence
When a post-action proof needs the *same* credential used earlier in a
run (to prove denial isn't just "used a different/wrong credential"),
prefer recomputing it from a pure, deterministic derivation function
already used to create it (same inputs → same output) over introducing
any new credential storage/registry. This satisfies "same credential,"
"never persisted," and "no new attack surface" simultaneously, and is
strictly stronger than a stored/looked-up copy.

**Why:** a spec requiring both "no persistence" and "exact same
credential" is only reconcilable without contradiction if the credential
is *derivable*, not *remembered*.

## One transport, two callers
When a new proof needs to reuse an existing low-level I/O call (e.g. a
password-grant HTTP request) that an existing function wraps with its own
throw-on-failure semantics, extract the raw call (return status+body,
don't throw) into its own exported function, and have both the original
caller and the new proof apply their own pass/fail interpretation on top.
Avoids duplicating the request shape/headers and avoids a spec violation
like "created an alternate authentication mechanism" for what is actually
just a second interpretation of the same request.
