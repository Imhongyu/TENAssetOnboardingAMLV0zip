---
name: Phase 3E-2 object-reconciliation counting traps
description: Two non-obvious counting pitfalls when reconciling R2 fixture manifests or live DB object counts against local migration source.
---

**Fixture-key "G ancestry" bucket is not "everything G-prefixed".** In the R2
auxiliary fixture manifest, three G-prefixed keys (`G1_LOCKED_ASSESSMENT`,
`G2_PRIOR_ASSESSMENT`, `G2_SUCCESSOR_ASSESSMENT`) are the assessment *leaf*
fixtures and belong to the Task #51 "base" bucket (17 keys), not the Task #52
"G-ancestry" bucket (10 keys — the five-step dedicated parent chain per G1/G2:
CASE, PI_CLASSIFICATION_CONFIG, CPI_SCOPE_CONFIG, QUESTIONNAIRE_VERSION,
PI_CASE_CLASSIFICATION). Splitting by `startsWith("G1_"/"G2_")` alone
misclassifies these three. **Why:** the ancestry bucket is defined by role
(parent-chain object) not by name prefix. **How to apply:** when asked to
verify a base/ancestry split count, classify by each key's structural role in
the chain, not by string prefix.

**Live `public` schema function count baseline needs two corrections beyond a
naive `CREATE FUNCTION public.` grep.** For this project (migrations
001–023), the naive count is 72, but the true baseline is 76:
(a) four functions in migration 005 use `DROP FUNCTION IF EXISTS ...;
CREATE FUNCTION ...` immediately after — a defensive idempotency pattern, not
a removal, so they must be counted as present, not subtracted; (b) four
functions (`update_updated_at`, `auth_firm_id`, `auth_user_role`,
`generate_case_number`, all in migration 001) are declared without an
explicit `public.` schema qualifier and resolve into `public` via
search_path, so a grep requiring the `public.` prefix misses them. **Why:**
both are legitimate SQL patterns already in the accepted, frozen migration
files — not drift to fix. **How to apply:** when computing an expected
object-count baseline for R2 (or any Supabase-hosted instance of this schema)
directly from migration source, grep without requiring an explicit schema
prefix, and treat `DROP ... ; CREATE ...` pairs of the same name as "net
present" unless the DROP is the last statement for that name.
