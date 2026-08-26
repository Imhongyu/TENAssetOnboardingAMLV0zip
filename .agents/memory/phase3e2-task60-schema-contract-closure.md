---
name: Phase 3E-2 Task 60 — canonical schema/G1-G2 contract closure
description: Where the authoritative 57-key/27-key fixture mapping already lives, and the resolved G1/G2 real-column translation (no contract amendment needed).
---

- The authoritative table/FK/consumer/cleanup mapping for all 57 committed-F
  fixture keys and all 27 auxiliary fixture keys already exists in the
  workspace root as `phase3e2_task49_executable_fixture_manifest.txt`,
  `phase3e2_task49_fixture_fk_consumer_cleanup_matrix.txt`,
  `phase3e2_task51_fixture_classification_matrix.txt`, and the two Task 52
  `g_parent_chain_manifest.txt`/`g_parent_fk_matrix.txt` files. Read these
  before re-deriving fixture-to-table mappings from scratch — the mapping
  work was already done and frozen across three prior governance tasks.

- `committed-f-contract.ts` itself has no per-key table-mapping function
  (no `tableFor`/`classFor` analog to the auxiliary manifest) — grepping
  for one returns nothing. The per-key table shape must be read off the
  literal scenario bodies (`createCommittedFScenarios`) or from the Task
  49/51/52 files above, not from a helper in the contract file.

- G1's frozen exact contract (Task 49) never pins a concrete column for its
  "conflicting update" lock probe — it stays deliberately abstract. Task 58
  filled that gap with a nonexistent `status` column. The correct concrete
  choice is `cpi_assessments.review_date` (DATE, nullable, no CHECK
  constraint, unread by any RPC) — a genuinely real, inert, mutable column
  safe for a self-assignment lock-contention probe.
  **Why:** any lock-probe column must be real, mutable, and untouched by
  business logic so the probe can never collide with or be masked by an
  actual mutation; review_date is the only cpi_assessments column meeting
  all three.

- G2's frozen Task 49 contract was ALREADY schema-correct before Task 58
  existed — it specifies supersession purely via superseded_at/
  superseded_by/assessment_key, never a status column. Task 58's `status`
  usage in G2 is a self-inflicted implementation defect, not something
  inherited from an ambiguous upstream contract.
  **Why:** this matters for classification — it means the G1/G2 gap is a
  repair of a correct contract, not a contract renegotiation, so it
  resolves to classification A (repair-ready), not B (amendment required).

- Neither G1 nor G2 needs a "NORMATIVE CONTRACT AMENDMENT REQUIRED" outcome
  for this schema: every assertion in both timelines re-expresses cleanly
  onto real columns (review_date for G1; superseded_at/superseded_by/
  assessment_key plus audit_events.old_value/new_value/entity_type/
  entity_id and security_events.metadata for both). See
  `phase3e2_task60_g1_g2_schema_mapping.txt` for the full per-timeline-step
  mapping if this needs to be redone or extended.
