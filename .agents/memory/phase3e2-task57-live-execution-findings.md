---
name: Phase 3E-2 Task 57 — first live execution findings
description: What happened on the first real (non-simulated) live run of the R2 acceptance harness — a genuine orchestrator cleanup defect, and a sandbox environment constraint for running it.
---

## Sandbox cannot background a process across separate tool calls
`nohup cmd &`, `disown`, and even `setsid cmd < /dev/null &` all get killed (along with their whole process tree) as soon as the ShellExec tool call that launched them returns — verified with a plain `sleep`-loop test that died after ~1 tick despite all three detachment techniques together. Any script expected to run longer than one ShellExec call's timeout must be run via a Replit-managed workflow (`configureWorkflow`/`WorkflowsRestart` with `outputType: "console"`, no `waitForPort` needed for a non-listening script) instead — workflows are the only thing in this environment that actually persists and can be polled (`getWorkflowStatus`) across tool-call boundaries. Remove the workflow once the one-off run finishes.

## Real orchestrator cleanup gap (found only by a real run, not fakes)
The first live run against R2 created one real synthetic Auth user (persona bootstrap for Lane 2's 8-persona `REQUIRED_LIVE_PERSONAS` list in `live-acceptance.ts`) then failed a later step (sign-in/MFA) for that persona — and nothing cleaned up the orphaned user; it had to be deleted manually via the Admin API.

Two suspected root causes (static-review only, not yet fixed or confirmed with a repro test — see project task "Fix orphaned test-account cleanup gap..."):
1. `cleanupOwnedResources` in `live-acceptance.ts` only attempts persona cleanup for personas present in BOTH its `sessions` and `adapters` maps; a persona with adapters but no completed session (bootstrap started, never finished) is silently skipped rather than compensated.
2. `executeTask57Lifecycle` in `task67-lifecycle-orchestrator.ts` calls `executeCommittedFPhaseOne` with no try/catch around that first call. Its own doc comment promises cleanup/closure/residue always run on failure, but that promise only holds if the callee *returns* an error-shaped result — if it *throws* instead (plausible for a real, not faked, Auth-service error), the whole safety net is skipped.

**Why this matters:** all existing fake-fetch/fake-pg tests for this harness pass because fakes are crafted to return `{outcome: "error"}`-shaped failures, never to throw at an arbitrary point — so this exact failure mode is invisible to the accepted test suite and only surfaces against the real service.

## Dry-run trick: let preflight pass without a full fake-fixture harness
For a glue-only dry run of the real R2 Task 57 entrypoint (proving your own thin invocation script is wired correctly, not re-proving business logic), a minimal fake pg client only needs to special-case the two exact queries `preflightCommittedF` issues — `SELECT proname FROM pg_proc WHERE proname = $1` with `["fn_create_case"]` (return one row) and `SELECT proname FROM pg_proc WHERE proname ILIKE $1` (return zero rows) — to make preflight succeed and let execution proceed into real auth/HTTP dispatch through your fake fetch, without needing the ~850-line fixture-accurate fake from the full composition tests.
