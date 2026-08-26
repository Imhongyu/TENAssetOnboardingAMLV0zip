---
name: Phase 3E-2 Task 62 — real mutation-observation gap, not fake-only
description: readObservationForEntities in the real R2 live transport hardcodes empty actualMutations for every scenario; this blocks 10/12 committed-F scenarios against real R2 too, not just F3, and not just the local fake.
---

`readObservationForEntities` (r2-live-fixture-transport.ts) is the production evidence-read function — the same function real R2 connections and fake-backed tests both call via an injected `openConnection`. It unconditionally returns `actualMutations: []`, so any scenario with a non-empty `expectedMutations` (F3–F12, i.e. 10 of the 12 committed-F scenarios, plus 2 of F7's 5 subchecks) can never satisfy `reconcileCommittedFScenario`'s `missingMutationCount === 0` gate — against a real connection exactly as much as the fake, since the return value does not depend on the connection at all.

**Why this matters:** a prior review round attributed this gap to "the fake pg transport's limitation," which is a mis-attribution with real consequences — it makes the gap sound narrow (test-only, F3-only) when it is actually a real, unrepaired production-transport defect that Task 43's normative contract makes mandatory ("BUSINESS DELTA" must not be UNKNOWN/TBD for any F scenario). Only F1/F2 (denial-only, zero expected mutations) and F7's 3 denial subchecks are unaffected.

**How to apply:** before trusting any "local fake limitation, safe to defer" classification for a reconciliation/observation gap, check whether the function producing the suspect value is the shared production transport (same function real and fake paths both call) versus a genuinely test-only double (e.g. `lane2-local-runtime-bundle.ts`, which *does* trivially echo `expectedMutations` back as a deliberate local-only shortcut — that one really is fake-only). Attribution to the wrong layer changes the severity classification.
