---
name: Frozen cleanup ownership conflict
description: Two independently-accepted subsystems each assumed sole ownership of deleting the same row; composing them for the first time makes the second one always fail with "0 rows deleted."
---

## The pattern
An "exact business timeline" primitive (accepted and tested in isolation) has its own internal step that creates a transient row and then deletes it again before the primitive returns, as part of proving a specific postcondition ("effects of X are absent"). A separate, later-added "auxiliary retention cleanup" wrapper — written by a different task, also accepted and tested in isolation — treats that same row as a disposable fixture it is responsible for cleaning up, and runs its own delete against the same id right after the primitive returns.

Both are correct in isolation (each only ever ran with the other never having touched the row yet, in their respective tests). The conflict is invisible until something else first makes the primitive's own internal delete actually reachable in a real, composed run — at which point the wrapper's delete always finds zero matching rows and throws.

**Why:** two "frozen"/accepted pieces of code from different tasks each implicitly claimed ownership of tearing down the same resource. Neither task had visibility into the other's internal cleanup step, because they were never previously exercised together end-to-end.

**How to apply:** when a fix finally lets a full composition reach further than any prior test, and a *new* failure appears immediately downstream of the fixed step, check first whether the new failure is actually the fixed defect recurring, or a second, independent ownership conflict between two other already-accepted pieces. A "some other step already consumed/deleted this row" signal (rowCount 0 where exactly 1 was expected) right after a multi-step primitive completes is a strong hint of double-ownership, not a regression in the just-applied fix. Resolving it requires deciding which subsystem is the single owner (or making the second step idempotent/tolerant of absence) — a decision that touches both subsystems' contracts and should not be made unilaterally inside a narrowly-scoped repair task.
