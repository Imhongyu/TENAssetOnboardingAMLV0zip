---
name: Phase 3E-2 harness test files require repo-root cwd
description: live-acceptance-runner.test.ts's import-time side-effect probe uses a repo-root-relative import path; running scripts/phase3e2-harness/*.test.ts from inside that directory produces a spurious "Import-time side-effect probe failed" failure.
---

`live-acceptance-runner.test.ts` spawns a subprocess that imports `./scripts/phase3e2-harness/live-acceptance.ts` relative to `process.cwd()`, assuming the test itself is invoked with the repo root as cwd. Running the harness test suite with `cd scripts/phase3e2-harness && npx tsx *.test.ts` breaks only this one file's probe (wrong relative path → import fails → generic one-line error, no stack trace), while every other harness test is cwd-agnostic and passes either way.

**Why this matters:** the failure looks like a real regression (and specifically looks like a violation of the "live composition inertness" property this same file is proving) but is purely an invocation artifact. It cost real investigation time to distinguish from a genuine regression.

**How to apply:** always run `scripts/phase3e2-harness/*.test.ts` from the repository root (e.g. `npx tsx scripts/phase3e2-harness/<file>.test.ts` from `/home/runner/workspace`), never from inside the harness directory, when reproducing or citing this suite's pass/fail counts.
