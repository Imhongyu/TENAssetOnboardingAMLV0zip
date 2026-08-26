---
name: Phase 3E-2 Task #58 — live transport implementation lessons
description: Durable lessons from building concrete R2 transport clients against frozen G1/G2/fixture interfaces; read before writing or reviewing a new transport against these same contracts.
---

## Connection-lifetime assumptions must match the frozen caller, not be guessed

A transport that keeps *per-connection* state (e.g. a baseline-status cache)
is wrong whenever the frozen executor it serves opens more than one
connection and expects state to be shared across them. Concretely,
`executeR2G1T0T8` calls `lockLockedAssessment()` on connection "a" and
`assertNoWrite()` on a *different*, blocked connection "b" — a per-connection
map left "b" with no baseline. The fix was a single value shared across every
connection opened by one transport-factory instance (matching the "one lock
holder per run" design), not two independent per-connection caches.

**Why:** this class of bug is invisible from reading either side in
isolation — it only surfaces when a test drives the *real* frozen caller
(not a hand-rolled substitute) against the new transport.

**How to apply:** before trusting a new transport's internal state
management, re-read the frozen executor's exact call sequence across
connections it opens, and ask "does this transport's state need to survive
across the specific two connections this caller uses this way." Prefer
writing the test against the real frozen caller function rather than a
simplified stand-in — that is what caught this bug.

## Derive table allowlists from the manifest's own function, never mirror a sibling allowlist

A cleanup/residue-transport's table allowlist must be derived from the same
source of truth the caller uses to decide which table a given key lives in
(here, `tableFor()` in the auxiliary fixture manifest) — not copied from a
different, older allowlist (`safety.ts`'s `CLEANUP_TABLES`) that was built
for a different purpose and silently drifted out of sync (missing `funds`,
`profiles`, `document_extractions`, `profile_additional_roles`; included
tables the manifest never actually produces).

**Why:** two independently-maintained lists of "the same" table set will
drift; the manifest's cleanup/residue reads intentionally span its *entire*
non-Class-A universe, so an allowlist narrower than that silently breaks
real residue checks without any obvious symptom until a live run touches
the missing table.

**How to apply:** when a new transport needs a table allowlist that should
track "every table this manifest/plan can produce," grep the actual
key-to-table derivation function and hard-derive the allowlist from its
output (e.g. iterate every key and collect `tableFor(key)`), don't
hand-write or copy-paste the list.

## A pattern for the `Object.freeze({...})` contextual-typing tsconfig quirk

`Object.freeze({...})` returned directly from a function does not get
contextual typing on its method parameters under this project's tsconfig
(method params silently become `any`/untyped or produce a spurious excess-
property error depending on shape). Declare a separately-typed
`const x: InterfaceName = {...}` first, then `return Object.freeze(x)`.

**Why:** this is a real, reproducible TypeScript inference gap with object
literals passed straight into `Object.freeze`, not a one-off typo; it
recurred across at least three different transport factories in this task
before the pattern was standardized.

**How to apply:** any time a factory function's return type is an
interface and the body is `return Object.freeze({ ... })`, prefer
`const result: TheInterface = { ... }; return Object.freeze(result);`
instead, so every property and method signature gets full contextual
typing during authoring.
