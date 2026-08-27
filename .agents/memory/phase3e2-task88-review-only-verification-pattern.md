---
name: Phase 3E-2 Task 88 — review-only defect confirmation pattern
description: How to independently confirm a specific code branch during a review-only task without violating "no source changes" scope, and what a clean review does/doesn't close.
---

When a review-only task (no source changes allowed) needs to confirm a
specific branch's real runtime behavior rather than trusting a code
reading, a throwaway, never-committed verification script created,
executed, and `rm`-deleted within the same session is compliant — as long
as `git status --porcelain` is re-checked afterward to confirm zero trace
remains before the review's "no source changes" claim is made.

**Why:** static code reading can miss how independently-computed fields
(e.g. a fold function's inputs) actually combine on a specific real
control-flow path; running the real function once against a local fake is
stronger evidence than re-reading the same code twice.

**How to apply:** write the scratch file inside the relevant package (not
just `/tmp`) so relative imports resolve normally, capture its stdout into
the review artifact, delete it immediately, then re-run `git status
--porcelain` as the closing proof.

Also: a clean review of a prior fix (e.g. "Task N's repair is correct")
does not itself close the original blocked live-execution task it
supports — the correct next state is "ready to resume," not "not
required." Don't conflate "the fix is verified" with "the blocked task is
done."
