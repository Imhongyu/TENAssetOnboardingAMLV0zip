---
name: Task #63 — mutation observation repair pattern
description: How readObservationForEntities was repaired to independently verify F-scenario business-delta mutations against live/real pg rows without fabricating matches.
---

## Pattern: echo-frozen-object-after-independent-verification

When a reader must confirm a real database mutation happened and report it
back into a strict-equality validator (`sameMutation` in
committed-f-validator.ts), never reconstruct a new object from the read —
push the caller's own frozen `ExpectedMutation` object back only after an
independent bounded-SQL predicate confirms it's true. This makes the
strict-equality gate downstream literally unable to accept a lookalike
value; the only way into `actualMutations` is to be the exact object the
scenario expected.

**Why:** A rebuilt object risks silently drifting from the frozen
contract (typo'd field, wrong type) and passing `sameMutation` by
coincidence rather than by real verification. Reference-identity is a
free additional safety check on top of field equality.

**How to apply:** Dispatch predicates by `{table, column}`. Fail closed
(return false, never throw, never guess) for any unrecognized shape.
Resolve actor/firm context from the scenario's own sibling
`expectedAuditEvents` (matched by `entityId === mutation.rowId`) rather
than threading a separate manifest parameter — in this codebase mutations
and their audit event are always authored together for the same entity.

## Low-blast-radius port extension precedent

`readF7SubcheckObservation` needed a second parameter
(`scenario: CommittedFScenario`) to do real verification, but ~8 files
implement that interface method as a test double. TypeScript lets a
function with fewer declared parameters satisfy an interface expecting
more (JS ignores extra args), so adding the parameter and updating only
the real callers/interfaces required **zero** changes to any test double
that doesn't need the new argument — confirmed via a clean project-wide
`tsc --noEmit`. Reach for this precedent before touching every
implementer of a shared port interface.

## payload shape gotcha

`ObservedAuditEvent.payload` must include the snake_case identity
projection (`actor_user_id`, `firm_id`, `entity_id`) alongside any
old/new value fields — `assertCommittedFResult`'s required-payload-path
check and any privacy-sentinel scan read `payload` directly. A payload
built as just `{ oldValue, newValue }` compiles fine (payload is
`unknown`) but silently fails those checks. This bug was previously
masked in this codebase because the mutation-observation gap always
failed earlier — fixing one exposed the other. When repairing an
"always returns empty" observation function, check payload shape too,
not just the mutation list.
