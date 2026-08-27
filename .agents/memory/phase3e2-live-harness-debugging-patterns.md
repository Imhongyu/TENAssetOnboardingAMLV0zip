---
name: Phase 3E-2 live harness debugging patterns
description: Two non-obvious requirements when writing fake-fetch/fake-pg integration tests against the live R2 acceptance harness composition.
---

## Outer catch blocks swallow real errors
`runLane2Acceptance`/`executeAcceptanceFlow` and `r2-g-production-adapter.ts`'s G-adapter both wrap real errors into a generic message (e.g. "R2 typed behavioral transport failed.", `G2_EXECUTION_FAILURE`). When a new integration test fails with only a generic message, add temporary `console.error` calls gated behind a scratch env var (e.g. `DEBUG_TASK71`) directly at each throw/catch site in `task67-lifecycle-orchestrator.ts` and `r2-g-production-adapter.ts` to see the real underlying error, then revert them before finishing. Don't try to guess the cause from the generic message alone.

## Unauthenticated dispatch needs a real-shaped publishable key
`readCaseProjection`'s unauthenticated-dispatch path (used by F-scenarios like "unauthenticated read") requires a genuine `sb_publishable_...`-shaped key in the env even in a fake/local test — a fake env missing `PHASE3E2_ACCEPTANCE_R2_PUBLISHABLE_KEY` (see `R2_PUBLISHABLE_KEY_ENV_KEY`) fails closed with a swallowed generic error after only the first F-scenario dispatches.

## Full-composition fake pg needs the exact audit_events SQL text
A fake pg client backing a full-composition test must have a handler for the *exact* SQL text `readObservationForEntities` in `r2-live-fixture-transport.ts` issues: `SELECT event_type, user_id, firm_id, case_id, entity_type, entity_id, old_value, new_value FROM audit_events WHERE entity_id = $1`. Answer it from the same frozen `expectedAuditEvents`-by-entity-id contract already used elsewhere in the test, not re-derived — this is the established, accepted pattern (see `r2-live-full-composition.test.ts`), not a shortcut.
