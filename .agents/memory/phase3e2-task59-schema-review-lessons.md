---
name: Phase 3E-2 Task #59 — schema review lessons
description: Durable lessons from independently re-verifying Task #58's R2 live transport against migrations 001-023 without live DB access.
---

## Rule
"Unverified against live DDL" is not the same claim as "unverifiable without live DDL." Before
shipping SQL/PostgREST code that targets named tables/columns, grep the local `supabase/migrations/`
tree and the frozen contract files that already reference the same tables — most schema mistakes
are catchable offline, without ever connecting to the target database.

**Why:** Task #58 built G1/G2 and fixture-transport SQL against a `case_audit_log` table (real
name: `audit_events`), a `security_events.payload` column (real name: `metadata`), a
`cpi_assessments.status` column (does not exist — supersession is `superseded_at`/`superseded_by`),
and 11 fixture insert plans with wrong column names / missing NOT NULL columns (e.g.
`pi_case_classifications.classification` vs real `classification_code`,
`kyc_evidence_facts.fact_type` vs real `canonical_key`, `cpi_evidence_links`'s generic
`evidence_table`/`evidence_id` vs the real typed-FK-with-CHECK-constraint pattern). All of these
were derivable from migrations already present in the repo, and several were already used
correctly elsewhere in the same codebase (`committed-f-contract.ts` uses `audit_events`
correctly). None required live R2 access to catch — they were caught by grepping migrations
001-023 in a later, purely local review pass.

## How to apply
- When writing new raw-SQL or PostgREST-select code against named tables, cross-check every
  table/column name against the actual `CREATE TABLE`/`ALTER TABLE` text in `supabase/migrations/`
  before calling it "concrete" — do not rely on memory-derived or comment-disclosed "best effort"
  table names, even when flagged as unverified; verify them locally first.
- Fixture/insert-plan authors must list every `NOT NULL` column without a default from the real
  DDL, not just the columns semantically relevant to the test scenario — partial column lists
  silently look plausible but fail on the first live INSERT.
- When a business table's row lifecycle is "append new + mark old superseded" (superseded_at/
  superseded_by columns), do not assume a parallel mutable `status` enum column also exists —
  check the DDL for both patterns before designing lock/observe logic around one of them.
- A column that exists correctly in the DDL but is never read/written by the code under review is
  not automatically a defect — check what the code's actual reconciliation contract needs first.
  (Task #64: `security_events.metadata` is real and correctly named, but the harness only ever
  needs a security-event *count* to prove "zero unexpected events," so no code path touches
  `metadata` content. Flag "expected mapping unused" as an advisory observation, not an OPEN
  finding, unless the consuming contract actually requires reading that column.)
