---
name: Bounded single-object live deletion pattern
description: Safe pattern for deleting exactly one authorized object in a live environment after a forensic investigation, and how to interpret a generic clean-start check afterward.
---

When a user authorizes deleting exactly one specific object (e.g. one
synthetic Auth user) identified by an earlier read-only investigation, use a
standalone one-off script (not the reviewed production code path) that:
1. Re-fetches the exact object live and aborts on ANY mismatch against the
   expected identity fields recorded by the investigation (id, marker/tag,
   persona, ownership signal) — do not trust the earlier investigation's
   snapshot as still current.
2. Re-runs every dependency check live, immediately before the delete call
   (not reusing earlier results) — and aborts with zero writes on any
   nonzero finding.
3. Issues exactly one bounded delete call for that one id.
4. Independently re-fetches the same id afterward and requires an absence
   response (404) as the actual proof, rather than trusting the delete
   call's own reported success.

**Why:** state can change between investigation and authorization; trusting
a stale snapshot risks deleting the wrong object or missing a
newly-appeared dependency.

**How to apply:** afterward, if a pre-existing generic "clean-start" check
script has no concept of an accepted baseline, its binary CLEAN/RESIDUE
verdict will falsely flag legitimate baseline rows (e.g. seed/config tables)
as residue. Don't trust the binary verdict — read its per-table output and
compare by hand against the recorded accepted-baseline values; only tables
outside that baseline need to be exactly zero.
