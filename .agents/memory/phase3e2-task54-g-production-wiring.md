---
name: Phase 3E-2 Task #54 — production G1/G2 wiring
description: How the reviewed Lane 2 runtime's G path was wired to the frozen exact G1/G2 runners without touching shared seams; read before extending or auditing G1/G2 production dispatch.
---

## The gap this closed

Earlier tasks built and unit-tested `executeR2G1T0T8`/`executeR2G2T0T10`
(exact-contract runners in `r2-concrete-production-adapter.ts`) but no
production code ever called them — the real Lane 2 `"G2"` scenario dispatch
only ever ran against `InMemoryScenarioIo`. A focused independent re-review
caught this ("unit-tested in isolation, zero production call sites") before
any live activation happened.

## Key structural facts, still true after the fix

- There is no `"G1"` `LiveScenarioId`. `REQUIRED_LANE2_SCENARIO_IDS`/
  `ACCEPTANCE_PLAN`/`SCENARIO_CHECKS` only carry a `"G2"` id. Both the G1 and
  G2 exact runners are invoked from that single dispatch slot, in sequence,
  by a new `G2Io` implementation — don't add a second scenario id for this;
  it would ripple through dispatch typing well past what's needed.
- `runtime-factory.ts`'s `assertCompleteLiveRuntimeDependencies` intentionally
  accepts any truthy `g2Io`, including `InMemoryScenarioIo` — an existing,
  must-preserve baseline test (`r2-concrete-production-normal-path.test.ts`)
  relies on that permissiveness. **Never tighten that shared validator
  directly.** A stricter production gate must be a new, additive wrapper
  factory that runs its own fail-closed check (brand/instanceof) before
  delegating to the existing factory unchanged.
  **Why:** editing the shared validator broke the preserved baseline the
  first time it was tried in-session; the wrapper approach avoids that by
  construction.
- Fail-closed "real transport vs fallback" gating uses a `unique symbol`
  brand on the concrete adapter's returned object, not an environment
  variable — env vars must never be able to move a build from
  "no G transport" to "live G transport" for this kind of gate.
- G and F (committed-F, F1–F12) execution stacks share no transport, no
  adapter bundle, and no execution function — G code must never import from
  `production-adapters.ts` or `committed-f-executor.ts`.
- After any change here, re-run the full `scripts/phase3e2-harness/*.test.ts`
  suite plus `static-check-023.ts` — the project tracks exact frozen
  regression counts across ~11 suites and expects them unchanged.
