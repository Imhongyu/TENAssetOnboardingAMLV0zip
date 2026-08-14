---
name: Phase 3A — KYC Evidence Model
description: Design decisions, DB constants, and gotchas for the canonical KYC evidence layer.
---

## Key design decisions

**Trigger option A (fail transaction):** If fn_create_kyc_evidence_from_field_verification encounters a type conversion error (e.g., non-ISO date), it raises an exception and rolls back the entire verification transaction. This enforces the invariant that every CONFIRMED/CORRECTED field with an active mapping has a corresponding evidence fact.

**Silent skip for no-mapping case:** When no active kyc_field_mapping exists for a (firm, document_type, field_name) tuple, the trigger returns NEW silently — NOT an error. Unmapped fields still verify successfully; they just produce no evidence.

**DATE strict parsing:** Only YYYY-MM-DD accepted. The extraction system stores normalised dates in normalized_value but candidate_value may be "10 August 2026" etc. Reviewers must CORRECT non-ISO dates or mark REJECTED/NOT_APPLICABLE. The backfill silently skips non-ISO dates (unlike the trigger which fails).

**CURRENT/SUPERSEDED is a derived property:** Computed at query time by comparing source_extraction_id against MAX(version) extraction for the same source_document_id. Never mutated in the DB.

**No audit event for evidence creation:** The human verification audit event already records the human action. kyc_evidence_facts itself is the provenance record. A redundant event adds noise without compliance value.

## DB constants (live)

- TAML firm: f1000000-0000-0000-0000-000000000001
- Demo case: 1d1835ac-bc77-4ec7-9262-c1e02a774b46
- Address proof demo doc: 6eb05d6f-4547-41c5-9ef1-8292881f29e0
- Latest extraction (at Phase 3A implementation): v10 (04ece7b8-b2eb-4957-8989-2f304dfacc13)

## Backfill expected output (migration 010)

3 evidence facts created:
1. address_proof.name (CONFIRMED, v7, "Alex Demo") → SUPERSEDED
2. address_proof.address (CORRECTED, v7, "Unit 1209, 88 Sample Road, Kowloon, Hong Kong") → SUPERSEDED
3. address_proof.name (CONFIRMED, v10, "Alex Demo") → CURRENT

No evidence for: document_date (REJECTED), issuer_name (NOT_APPLICABLE — two rows).

## Smoke test infrastructure findings (scripts/smoke-test-kyc-evidence.ts)

**p_fields must NOT be JSON.stringify'd:** fn_record_extraction accepts `p_fields` as a jsonb parameter. Passing `JSON.stringify([...])` double-serialises it — PostgREST sends a quoted string, PostgreSQL receives a JSON string scalar, and the function produces an extraction with zero fields (no error returned). Always pass a raw JS array.

**fn_verify_extracted_field has exactly 5 parameters — no p_case_id:**
`fn_verify_extracted_field(p_field_id, p_user_id, p_firm_id, p_verification_status, p_verified_value)`.
Migration 008 grants EXECUTE to `service_role` only (revokes from anon + authenticated). Passing a 6th `p_case_id` causes PostgREST to return "not found in schema cache" — function not callable. The smoke test must call with exactly these 5 params; service_role works correctly.

**Stale-extraction ordering:** fn_verify_extracted_field rejects fields whose extraction is not the latest for the document. All verifications on Extraction A must happen before Extraction B is created, or A's remaining PENDING fields will fail the stale check.

**System catalog access:** pg_proc, pg_trigger, information_schema.role_table_grants, and pg_policies are all inaccessible via PostgREST with service_role. T3/T4/T16–T19 use `ok()` stubs directing to manual SQL Editor verification.

## Untyped Supabase tables

kyc_field_mappings and kyc_evidence_facts are not in the generated Supabase types. Use `(supabase as any).from(...)` in API routes. Service_role admin client works without casts in scripts.

**Why:** These are Phase 3A tables seeded after the initial type generation; no regeneration has been done.

## Seeded mappings (Address Proof, TAML firm only)

full_name → address_proof.name (TEXT)
address → address_proof.address (TEXT)
document_date → address_proof.document_date (DATE)
issuer_name → address_proof.issuer_name (TEXT)
