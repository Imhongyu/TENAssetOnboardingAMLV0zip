# TEN Asset AML Workbench — Migration Register

> **APPLIED migrations are historical and must not be edited for future changes.**
> New schema changes require a new numbered migration file.

---

| Field | Value |
|---|---|
| **Latest applied migration** | `022_phase3e_exceptions_holds_multi_role_foundation.sql` |
| **Next available number** | **023** |
| **Environment** | DEMO / DEVELOPMENT |
| **Last updated** | August 2026 |

---

## Migration Rules

1. **Local file ≠ applied database state.** A migration file existing in the repository does not mean it has been applied to Supabase. Always verify the live database after applying.
2. **Never assume a migration was applied merely because the file exists.** Check Supabase SQL history or run the verification queries documented in the migration header.
3. **Applied migrations are immutable.** Once a migration is applied to any environment, the file must not be edited. Bugs are fixed with a new migration.
4. **Rollback / fix uses a new migration.** There is no automated rollback. If an applied migration has a problem, write migration N+1 to correct it prospectively. Do not backport changes to the original file.
5. **Apply migrations manually** in the Supabase SQL Editor. No auto-migration on deploy.
6. **Migrations are one-way.** Do not re-run a migration on a live database.
7. **Verify after every apply.** Each migration includes verification queries in its header. Run them and confirm expected results before proceeding.
8. **Dependency order matters.** Each migration lists its prerequisites in its header. Apply in sequence.

---

## Applied Migrations (001–022)

### 001 — `001_v1_phase1.sql`

| Field | Value |
|---|---|
| **Phase** | Phase 1 |
| **Status** | ✅ APPLIED |
| **Applied to Supabase** | Yes |
| **Immutable** | Yes |

**Purpose:** Foundation schema for the entire platform. Creates all core tenant and business tables, enums, triggers, and RLS policies needed for authentication, case management, and the audit/security event infrastructure.

**Creates:**
- Enums: `user_role`, `client_type`, `case_status`
- Tables: `firms`, `profiles`, `funds`, `case_number_counters`, `cases`, `audit_events`, `security_events`
- Trigger: `generate_case_number()` — BEFORE INSERT on `cases`; auto-generates `FIRM-YEAR-NNNN` case numbers atomically
- RLS policies on all tables with AAL2 RESTRICTIVE policies and firm-membership PERMISSIVE policies
- Seed data: TAML firm (`f1000000-0000-0000-0000-000000000001`), demo profiles, demo fund

**Important notes:**
- `case_status` enum initially did not include `'Ready for Approval'` — added in migration 004
- `audit_events` and `security_events` have no INSERT/UPDATE/DELETE RLS policies for any user role; writes are SECURITY DEFINER only
- Seed data (firm, profiles, funds) applied within this migration for the TAML demo environment

---

### 002 — `002_audit_triggers.sql`

| Field | Value |
|---|---|
| **Phase** | Phase 1 |
| **Status** | ✅ APPLIED |
| **Applied to Supabase** | Yes |
| **Immutable** | Yes |

**Purpose:** SECURITY DEFINER trigger that writes business audit events to `audit_events` on every case INSERT or UPDATE. Ensures the audit trail is written in the same transaction as the mutation.

**Creates:**
- Function: `fn_audit_case_changes()` — SECURITY DEFINER, SET search_path = public
- Trigger: `audit_case_changes` — AFTER INSERT OR UPDATE on `cases`

**Audit event types written:**
- `CASE_CREATED` — on INSERT
- `CASE_STATUS_CHANGED` — on UPDATE when `status` changes
- `CASE_UPDATED` — on UPDATE when other material fields change (client_name, client_type, fund_id, subscription_amount, subscription_currency, assigned_to, internal_note)

**Important notes:**
- `auth.uid()` is used inside the SECURITY DEFINER function; returns NULL for service-role callers (no user JWT present)
- `COALESCE(auth.uid(), NEW.created_by)` used for CASE_CREATED to handle both paths

---

### 003 — `003_security_event_logging.sql`

| Field | Value |
|---|---|
| **Phase** | Phase 1 |
| **Status** | ✅ APPLIED |
| **Applied to Supabase** | Yes |
| **Immutable** | Yes |

**Purpose:** SECURITY DEFINER RPC for writing security events. Establishes the trust boundary: only trusted server code (via service_role) can write to `security_events`. No browser path exists.

**Creates:**
- Table privilege hardening: no direct INSERT/UPDATE/DELETE/TRUNCATE on `security_events` for any role (including service_role)
- Function: `fn_log_security_event(UUID, UUID, TEXT, UUID, JSONB)` — SECURITY DEFINER, SET search_path = ''
- REVOKE EXECUTE from PUBLIC/anon/authenticated; GRANT EXECUTE to service_role only

**Supported event types (Phase 1):**
`PRIMARY_AUTH_SUCCESS`, `LOGIN_SUCCESS`, `MFA_ENROLLED`, `MFA_VERIFIED`, `MFA_FAILURE`, `LOGOUT`, `CASE_VIEWED`, `PERMISSION_DENIED`, `SESSION_EXPIRED`

**Important notes:**
- Profile validation inside function: rejects inactive profiles or firm_id mismatches
- Whitelisted event types only; unknown types raise EXCEPTION
- Extended in migrations 006 and 009 to add new event types / reason codes (using CREATE OR REPLACE)

---

### 004 — `004_add_ready_for_approval_status.sql`

| Field | Value |
|---|---|
| **Phase** | Phase 1 |
| **Status** | ✅ APPLIED |
| **Applied to Supabase** | Yes |
| **Immutable** | Yes |

**Purpose:** Adds `'Ready for Approval'` value to the `case_status` enum, positioned between `'Compliance Review'` and `'Approved'`.

**Changes:**
- `ALTER TYPE public.case_status ADD VALUE IF NOT EXISTS 'Ready for Approval' BEFORE 'Approved'`

**Important notes:**
- `ALTER TYPE ... ADD VALUE` cannot be rolled back inside a transaction (PostgreSQL restriction); applied outside explicit transaction block in Supabase SQL Editor, which is correct
- Existing audit trigger (`fn_audit_case_changes`) automatically handles the new status with no changes required
- Final case_status order: Draft → In Progress → Compliance Review → Ready for Approval → Approved / Rejected / On Hold

---

### 005 — `005_secure_documents.sql`

| Field | Value |
|---|---|
| **Phase** | Phase 2 |
| **Status** | ✅ APPLIED |
| **Applied to Supabase** | Yes |
| **Immutable** | Yes |
| **Prerequisite** | 001–004 applied; `taml-client-documents` Storage bucket created manually |

**Purpose:** Full private document storage foundation. Establishes the secure upload/finalize intent flow, document table, Storage policies, and document audit trail.

**Creates:**
- Table: `document_upload_intents` — server-side upload intent; no browser access
- Table: `documents` — finalized document metadata (no UPDATE/DELETE in Phase 2)
- SECURITY DEFINER trigger: `fn_audit_document_created` — DOCUMENT_CREATED → audit_events
- SECURITY DEFINER function: `fn_finalize_document_upload` — atomically validates intent, inserts document, marks intent consumed
- SECURITY DEFINER function: `fn_validate_document_insert` — path segment validation
- RLS on both tables: AAL2 RESTRICTIVE + firm-membership PERMISSIVE
- Extends `fn_log_security_event` with Phase 2 event types: `DOCUMENT_UPLOADED`, `DOCUMENT_VIEWED`, `DOCUMENT_DOWNLOADED`, `DOCUMENT_UPLOAD_REJECTED`, `DOCUMENT_PROCESSING_COMPLETED`, `DOCUMENT_PROCESSING_FAILED`

**Important notes:**
- Private Storage bucket (`taml-client-documents`) must be created manually before applying this migration
- No Storage policies for authenticated — server-signed URLs only
- Magic-byte checking is not malware scanning; synthetic files only
- `documents` table has no UPDATE or DELETE grants; documents are regulatory records

---

### 006 — `006_document_extraction.sql`

| Field | Value |
|---|---|
| **Phase** | Phase 2B |
| **Status** | ✅ APPLIED |
| **Applied to Supabase** | Yes |
| **Immutable** | Yes |
| **Prerequisite** | 001–005 applied |

**Purpose:** Document text extraction pipeline and human field verification system with full locking semantics, immutable verification history, and privacy controls.

**Creates:**
- Table: `document_extractions` — versioned extraction records; `extracted_text` column has no `authenticated` column-level SELECT
- Table: `document_extracted_fields` — per-field candidates with confidence and source snippet
- Table: `document_field_verification_history` — append-only evidentiary history (ADMIN/CO only)
- Function: `fn_record_extraction()` — atomic extraction record + field INSERT + audit; enforces role, document status, advisory lock
- Function: `fn_verify_extracted_field(UUID, UUID, UUID, TEXT, TEXT)` — atomic field UPDATE + history INSERT + audit; enforces role, advisory lock, latest-extraction check, FOR UPDATE row lock
- Advisory lock key: `pg_advisory_xact_lock(44587, hashtext(document_id))` — shared between record and verify functions
- RLS on all three tables: AAL2 + firm; verification history additionally restricted to ADMIN/CO role

**Important notes:**
- `fn_verify_extracted_field` had a bug in the `NOT_APPLICABLE` audit event type — fixed in migration 007
- `fn_verify_extracted_field` lacked immutability guard for terminal-status fields — fixed in migration 008
- EXECUTE on `fn_verify_extracted_field`: REVOKED from PUBLIC/anon/authenticated; GRANTED to service_role only (applied in 007 and 008 via CREATE OR REPLACE)

---

### 007 — `007_fix_not_applicable_audit_event.sql`

| Field | Value |
|---|---|
| **Phase** | Phase 2B (hotfix) |
| **Status** | ✅ APPLIED |
| **Applied to Supabase** | Yes |
| **Immutable** | Yes |
| **Prerequisite** | 006 applied |

**Purpose:** Fixes a copy-paste error in `fn_verify_extracted_field` where `NOT_APPLICABLE` was mapped to `'DOCUMENT_FIELD_REJECTED'` audit event type instead of `'DOCUMENT_FIELD_NOT_APPLICABLE'`.

**Changes:**
- CREATE OR REPLACE of full `fn_verify_extracted_field` function; one token changed:
  `WHEN 'NOT_APPLICABLE' THEN 'DOCUMENT_FIELD_REJECTED'` → `WHEN 'NOT_APPLICABLE' THEN 'DOCUMENT_FIELD_NOT_APPLICABLE'`
- All security properties, lock semantics, parameter types, and grants preserved exactly

**Important notes:**
- Prospective fix only — existing `audit_events` rows with `DOCUMENT_FIELD_REJECTED` for NOT_APPLICABLE actions are permanent historical records; they were not retroactively updated
- `description` column was already correct in migration 006; only `event_type` was wrong

---

### 008 — `008_enforce_single_field_verification.sql`

| Field | Value |
|---|---|
| **Phase** | Phase 2B (hardening) |
| **Status** | ✅ APPLIED |
| **Applied to Supabase** | Yes |
| **Immutable** | Yes |
| **Prerequisite** | 007 applied |

**Purpose:** Enforces single-decision immutability for extracted fields. A field in any terminal status (CONFIRMED/CORRECTED/REJECTED/NOT_APPLICABLE) cannot be re-verified via `fn_verify_extracted_field`. Amendment requires a new extraction version.

**Changes:**
- CREATE OR REPLACE of full `fn_verify_extracted_field` function; two additions:
  1. `f.verification_status` added to the `SELECT ... FOR UPDATE` column list
  2. Immutability guard: `IF v_field.verification_status <> 'PENDING' THEN RAISE EXCEPTION ...`

**Concurrency guarantee:**
- T1 and T2 both see PENDING; T1 commits first (field → terminal); T2's FOR UPDATE reads committed terminal state → RAISE EXCEPTION → rollback. Exactly one decision recorded.

**Important notes:**
- No DML on any user-data table; prospective only
- EXECUTE grants re-asserted (service_role only)

---

### 009 — `009_add_replay_attempt_reason.sql`

| Field | Value |
|---|---|
| **Phase** | Phase 2D |
| **Status** | ✅ APPLIED |
| **Applied to Supabase** | Yes |
| **Immutable** | Yes |
| **Prerequisite** | 008 applied |

**Purpose:** Adds `'REPLAY_ATTEMPT'` to the `fn_log_security_event` reason code whitelist so that the finalize route can log a distinct security event when an already-consumed upload intent is re-submitted.

**Changes:**
- CREATE OR REPLACE of full `fn_log_security_event` function; one addition:
  `'REPLAY_ATTEMPT'` added to `v_allowed_reason_codes` array

**Important notes:**
- All other event types and constraints are verbatim from migration 006
- Signature unchanged: `(UUID, UUID, TEXT, UUID, JSONB)`
- EXECUTE grants re-asserted (service_role only)
- Distinct from `FINALIZATION_FAILED` (infrastructure failure) — allows security analysts to distinguish replay attacks from transient errors

---

### 010 — `010_kyc_evidence_model.sql`

| Field | Value |
|---|---|
| **Phase** | Phase 3A |
| **Status** | ✅ APPLIED |
| **Applied to Supabase** | Yes |
| **Immutable** | Yes |
| **Prerequisite** | 001–009 applied |

**Purpose:** Canonical KYC Evidence Model. Creates the firm-configurable field mapping table, the typed append-only evidence table, the SECURITY DEFINER trigger that creates evidence from verified fields, and seeds Address Proof mappings for TAML.

**Creates:**
- Table: `kyc_field_mappings` — firm-configurable `(document_type, extracted_field_name)` → `(canonical_key, value_type)` mapping; RLS: AAL2 + firm; no authenticated INSERT/UPDATE/DELETE
- Table: `kyc_evidence_facts` — append-only typed evidence with full provenance; RLS: AAL2 + firm; no INSERT/UPDATE/DELETE for any role
- Function: `fn_create_kyc_evidence_from_field_verification()` — SECURITY DEFINER AFTER UPDATE trigger; fires on PENDING → CONFIRMED/CORRECTED; Trigger Option A (fails transaction on type error); DATE strict ISO 8601 only
- Trigger: `trg_kyc_evidence_from_verification` — AFTER UPDATE on `document_extracted_fields`
- Backfill: idempotent `INSERT ... ON CONFLICT DO NOTHING` for all pre-existing CONFIRMED/CORRECTED fields with active mappings

**TAML seed mappings (Address Proof, firm `f1000000-...`):**

| extracted_field_name | canonical_key | value_type |
|---|---|---|
| full_name | address_proof.name | TEXT |
| address | address_proof.address | TEXT |
| document_date | address_proof.document_date | DATE |
| issuer_name | address_proof.issuer_name | TEXT |

**Important notes:**
- Evidence ≠ KYC approval — this distinction must be preserved in all future code and UI
- CURRENT/SUPERSEDED is a derived property at query time, not a stored flag
- Backfill skips DATE fields with non-ISO values (silent); trigger fails on same condition (transaction rollback) — intentionally asymmetric

---

---

### 011 — `011_kyc_completeness_consistency.sql`

| Field | Value |
|---|---|
| **Phase** | Phase 3B |
| **Status** | ✅ APPLIED |
| **Applied to Supabase** | Yes |
| **Immutable** | Yes |
| **Prerequisite** | 001–010 applied |

**Purpose:** KYC Completeness & Document Consistency Engine. Creates firm-configurable rule tables for documentary completeness and consistency evaluation. Configuration is pure data — no executable SQL fragments, no JSON programs.

**Creates:**
- Table: `kyc_requirement_rules` — three evaluation kinds (`DOCUMENT_PRESENT`, `EVIDENCE_PRESENT`, `EVIDENCE_FRESHNESS`); CHECK constraints enforce valid field combinations per kind, including `document_type IS NULL` for EVIDENCE_* kinds
- Table: `kyc_consistency_rules` — five comparison modes (`EXACT_TEXT`, `NORMALIZED_TEXT`, `DATE`, `NUMBER`, `BOOLEAN`); `minimum_evidence_count ≥ 2` enforced by CHECK constraint
- RLS on both tables: AAL2 RESTRICTIVE (`AS RESTRICTIVE FOR SELECT`) + firm-membership PERMISSIVE; all four roles may read
- `REVOKE ALL FROM PUBLIC, anon, authenticated, service_role` then `GRANT SELECT` only — no DML for any application role
- Partial unique indexes: `(firm_id, requirement_code) WHERE is_active = true` and `(firm_id, rule_code) WHERE is_active = true`
- Seed data: 4 TAML requirement rules + 2 TAML consistency rules for firm `f1000000-0000-0000-0000-000000000001`

**TAML requirement rules seeded:**

| requirement_code | requirement_kind | document_type | canonical_key | max_age_days |
|---|---|---|---|---|
| `ADDRESS_PROOF_DOCUMENT_PRESENT` | DOCUMENT_PRESENT | `Address Proof` | NULL | NULL |
| `ADDRESS_PROOF_NAME_CURRENT` | EVIDENCE_PRESENT | NULL | `address_proof.name` | NULL |
| `ADDRESS_PROOF_ADDRESS_CURRENT` | EVIDENCE_PRESENT | NULL | `address_proof.address` | NULL |
| `ADDRESS_PROOF_FRESHNESS_90D` | EVIDENCE_FRESHNESS | NULL | `address_proof.document_date` | 90 |

**TAML consistency rules seeded:**

| rule_code | canonical_keys | comparison_mode | minimum_evidence_count |
|---|---|---|---|
| `ADDRESS_PROOF_NAME_CONSISTENCY` | `{address_proof.name}` | NORMALIZED_TEXT | 2 |
| `ADDRESS_PROOF_ADDRESS_CONSISTENCY` | `{address_proof.address}` | NORMALIZED_TEXT | 2 |

**Important notes:**
- `applicable_case_types = NULL` for all seeded rules — applies to all case types (cases table uses `client_type`, not a separate `case_type` column)
- Both EVIDENCE_* kind constraints hardened (pre-application patch): require `document_type IS NULL` to prevent misconfigured rules with orphaned `document_type` values
- No existing table modified; no UPDATE/DELETE on any historical table
- No SECURITY DEFINER functions — rule tables are read-only configuration; evaluation is pure application code
- Live Supabase verification confirmed: 0 authenticated DML grants, 0 service_role DML grants, 4 RLS policies, 2 active unique indexes, both hardened constraints active

---

---

### 012 — `012_pi_financial_evidence_monetary.sql`

| Field | Value |
|---|---|
| **Phase** | Phase 3C-1 |
| **Status** | ✅ APPLIED |
| **Applied to Supabase** | Yes |
| **Immutable** | Yes |
| **Prerequisite** | 001–011 applied |

**Purpose:** Phase 3C-1 — PI Financial Evidence & Monetary Threshold Assessment Engine. Creates 9 PI tables, SECURITY DEFINER write RPCs, regulatory floor trigger, atomic financial evidence trigger, seeds regulatory baselines and TAML firm configuration. Extends `documents` and `fn_validate_intent_insert` to accept the `Financial Statement` document type.

**Creates:**
- Tables: `pi_regulatory_baselines`, `pi_threshold_config`, `pi_evidence_policy_config`, `pi_classification_config`, `pi_financial_field_mappings`, `pi_case_classifications`, `pi_financial_evidence`, `pi_eligibility_assessments`, `pi_fx_conversions`
- All 9 tables: AAL2 RESTRICTIVE + firm-membership PERMISSIVE RLS; `REVOKE INSERT/UPDATE/DELETE` from `authenticated` and `service_role`; all writes through SECURITY DEFINER RPCs or triggers
- SECURITY DEFINER RPC: `fn_set_pi_case_classification(UUID, TEXT, TEXT)` — ADMIN/COMPLIANCE_OFFICER only; appends/supersedes classification history; writes audit event; advisory lock
- SECURITY DEFINER RPC: `fn_record_pi_eligibility_assessment(UUID, BOOLEAN, TEXT, TEXT)` — ADMIN/COMPLIANCE_OFFICER only; advisory lock; is_qualifying excluded from audit
- SECURITY DEFINER RPC: `fn_record_pi_fx_conversion(UUID, NUMERIC, NUMERIC, TEXT, DATE)` — ADMIN/COMPLIANCE_OFFICER only; advisory lock; financial amounts excluded from audit
- SECURITY DEFINER trigger: `fn_create_pi_financial_evidence` — AFTER UPDATE on `document_extracted_fields`; atomic triplet (amount, currency, date must all be CONFIRMED/CORRECTED from the same extraction); ON CONFLICT DO NOTHING (idempotent)
- SECURITY DEFINER trigger: `fn_check_pi_threshold_floor` — BEFORE INSERT OR UPDATE on `pi_threshold_config`; rejects firm threshold below regulatory floor; rejects active config referencing superseded baseline
- Extends `fn_validate_intent_insert` and `documents.document_type CHECK` to permit `Financial Statement`
- `service_role` EXECUTE revoked from all three write RPCs

**Seeds (TAML firm `f1000000-0000-0000-0000-000000000001`):**
- 3 regulatory baselines (SFO Cap. 571D, effective 2003-04-01): INDIVIDUAL/PORTFOLIO HKD 8M; CORPORATE/PORTFOLIO HKD 8M; CORPORATE/TOTAL_ASSETS HKD 40M
- 3 firm threshold configs at regulatory floor
- 2 evidence policy rows: MAX_EVIDENCE_AGE 6 months; MULTI_STATEMENT_CALENDAR_MONTH true
- 9 selectable PI classifications (UNDETERMINED not selectable)
- 3 financial field mappings: Bank Statement→CASH_BALANCE; Portfolio Statement→PORTFOLIO_VALUE; Financial Statement→TOTAL_ASSETS

**Important notes:**
- `pi_financial_evidence` written only by trigger; `pi_case_classifications` only by `fn_set_pi_case_classification`; `pi_eligibility_assessments` only by `fn_record_pi_eligibility_assessment`; `pi_fx_conversions` only by `fn_record_pi_fx_conversion`
- Advisory lock bug present in this migration (see migration 013): `pg_advisory_xact_lock(bigint, bigint)` is invalid. Migration 012 is immutable — bug fixed prospectively in 013
- No financial amounts in `audit_events.new_value` or `security_events.metadata`
- Regulatory baselines reflect initial SFO Cap. 571D thresholds as at 2003-04-01; must be verified against current law before production use
- `UNDETERMINED` classification seeded internally for trigger use but excluded from all selectable queries; firm-level `is_active = false` for this code

---

### 013 — `013_fix_pi_advisory_lock_signature.sql`

| Field | Value |
|---|---|
| **Phase** | Phase 3C-1 (bugfix) |
| **Status** | ✅ APPLIED |
| **Applied to Supabase** | Yes |
| **Immutable** | Yes |
| **Prerequisite** | 012 applied |

**Purpose:** Targeted bugfix for invalid PostgreSQL advisory lock overload introduced in Migration 012. `pg_advisory_xact_lock(bigint, bigint)` does not exist in PostgreSQL; only `(bigint)` or `(integer, integer)` are valid. Observed live error: "function pg_advisory_xact_lock(bigint, bigint) does not exist" when calling `fn_set_pi_case_classification`. Migration 012 is immutable; this migration fixes all three affected RPCs prospectively.

**Changes (CREATE OR REPLACE only — no tables, indexes, policies, or seeds touched):**
- `fn_set_pi_case_classification`: replaces two-BIGINT lock with `pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('PI_CASE_CLASSIFICATION:' || firm_id || ':' || case_id, 0))`
- `fn_record_pi_eligibility_assessment`: replaces two-BIGINT lock with `pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('PI_ELIGIBILITY_ASSESSMENT:' || firm_id || ':' || evidence_id, 0))`
- `fn_record_pi_fx_conversion`: replaces two-BIGINT lock with `pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('PI_FX_CONVERSION:' || firm_id || ':' || evidence_id, 0))`
- All SECURITY DEFINER properties, auth gates, audit events, privilege grants, and business logic preserved verbatim
- REVOKE EXECUTE from PUBLIC/anon/service_role; GRANT EXECUTE to authenticated — re-asserted for all three functions

**Important notes:**
- `pg_catalog.hashtextextended(text, bigint)` returns `INT8` (= BIGINT) — matches the `pg_advisory_xact_lock(bigint)` overload exactly
- Namespace prefix + firm_id + scope UUID ensures the lock key is globally unique within the PostgreSQL instance
- Migration 012 unchanged and immutable; this is a prospective-only fix

---

### 014 — `014_cpi_assessment_readiness.sql`

| Field | Value |
|---|---|
| **Phase** | Phase 3C-2 |
| **Status** | ✅ APPLIED |
| **Applied to Supabase** | Yes |
| **Immutable** | Yes |
| **Prerequisite** | 001–013 applied |

**Purpose:** Phase 3C-2 — Corporate Professional Investor Assessment Readiness. Creates 7 CPI tables, adds `cpi_status` to `pi_classification_config`, seeds questionnaire version and 9 item configs for TAML Annex 3 Areas A–D, seeds CPI scope config and CPI classification mappings, creates 6 SECURITY DEFINER write RPCs.

**Creates:**
- Tables: `cpi_scope_config`, `cpi_questionnaire_versions`, `cpi_assessments`, `cpi_readiness_item_config`, `cpi_readiness_responses`, `cpi_decision_makers`, `cpi_evidence_links`
- Column: `pi_classification_config.cpi_status` (`CPI_APPLICABLE`, `CPI_NOT_APPLICABLE`, `CPI_MANUAL_MAPPING_REQUIRED`)
- RPCs: `fn_create_cpi_assessment`, `fn_supersede_cpi_assessment`, `fn_record_cpi_readiness_response`, `fn_manage_cpi_decision_maker`, `fn_link_cpi_evidence`, `fn_remove_cpi_evidence_link`
- All 7 tables: AAL2 RESTRICTIVE + firm-membership PERMISSIVE RLS; REVOKE INSERT/UPDATE/DELETE from authenticated and service_role; all writes via SECURITY DEFINER RPCs only
- Seed: `TAML_ANNEX3_V1` questionnaire version; 9 readiness item configs (7 Area A, 1 Area C, 1 Area D); `SYNTHETIC_CPI_TEST_SCOPE_001` test scope; CPI status mappings for all 9 PI classifications

**Important notes:**
- Audit INSERT bug present in this migration (see migration 015): `audit_events.actor_id` does not exist; correct column is `user_id`; `description` (NOT NULL) also omitted. Migration 014 is immutable — fixed prospectively in 015
- Evidence link currentness is derived at query time, not stored; `removed_at IS NULL` indicates active link
- Area E / final human CPI determination is NOT implemented in this migration
- Production regulatory/legal validation of CPI classification mappings required before real-client use

---

### 015 — `015_fix_cpi_audit_event_actor_column.sql`

| Field | Value |
|---|---|
| **Phase** | Phase 3C-2 (bugfix) |
| **Status** | ✅ APPLIED |
| **Applied to Supabase** | Yes |
| **Immutable** | Yes |
| **Prerequisite** | 014 applied |

**Purpose:** Targeted bugfix for all 6 Phase 3C-2 write RPCs. Migration 014 incorrectly used `audit_events.actor_id` (column does not exist) and omitted `description` (NOT NULL) in every audit INSERT. Observed live error: "column "actor_id" of relation "audit_events" does not exist" when calling any CPI write RPC. Migration 014 is immutable; this migration fixes all six affected RPCs prospectively.

**Changes (CREATE OR REPLACE only — no tables, indexes, policies, or seeds touched):**
- All 6 CPI RPCs: `actor_id` → `user_id`; `description` added with non-sensitive content string
- No other logic changed; all security controls, advisory locks, privacy restrictions, and grants preserved verbatim

**Important notes:**
- link_note is NOT included in audit events per audit privacy policy (preserved)
- financial/sensitive values are never written to audit logs (preserved)

---

### 016 — `016_fix_cpi_decision_maker_add_new_record.sql`

| Field | Value |
|---|---|
| **Phase** | Phase 3C-2 (bugfix) |
| **Status** | ✅ APPLIED |
| **Applied to Supabase** | Yes |
| **Immutable** | Yes |
| **Prerequisite** | 015 applied |

**Purpose:** Targeted bugfix for `fn_manage_cpi_decision_maker` ADD_NEW path. The common audit INSERT used `COALESCE(v_new_id::TEXT, v_existing.id::TEXT)`. For ADD_NEW, `v_existing` is never assigned (only populated in the REVISE/REMOVE branch), and PL/pgSQL dereferences the RECORD field before SQL-level short-circuit applies — causing: "record "v_existing" is not assigned yet". Migration 015 is immutable; this migration fixes the function prospectively.

**Changes (CREATE OR REPLACE only):**
- Introduces `v_entity_id TEXT` variable; set per branch: ADD_NEW → `v_new_id::TEXT`; REVISE → `v_new_id::TEXT`; REMOVE → `v_existing.id::TEXT`
- Audit INSERT uses `v_entity_id` directly (no COALESCE on unassigned RECORD)
- All security controls, advisory lock, audit behavior, grants preserved verbatim

---

### 017 — `017_prevent_duplicate_active_cpi_evidence_links.sql`

| Field | Value |
|---|---|
| **Phase** | Phase 3C-2 (hardening) |
| **Status** | ✅ APPLIED |
| **Applied to Supabase** | Yes |
| **Immutable** | Yes |
| **Prerequisite** | 016 applied |

**Purpose:** Prevents more than one ACTIVE evidence link for the same (firm, CPI assessment, config item, source record). Adds three partial unique indexes on `cpi_evidence_links` (one per source type, `WHERE removed_at IS NULL`) and a step-8b duplicate-active-link check in `fn_link_cpi_evidence` after the advisory lock and before INSERT.

**Changes:**
- Three partial unique indexes:
  - `uq_cpi_evidence_links_active_document` — `(firm_id, cpi_assessment_id, config_item_id, source_document_id) WHERE removed_at IS NULL AND source_type = 'DOCUMENT'`
  - `uq_cpi_evidence_links_active_kyc_fact` — `(firm_id, cpi_assessment_id, config_item_id, source_kyc_evidence_fact_id) WHERE removed_at IS NULL AND source_type = 'KYC_FACT'`
  - `uq_cpi_evidence_links_active_pi_evidence` — `(firm_id, cpi_assessment_id, config_item_id, source_pi_financial_evidence_id) WHERE removed_at IS NULL AND source_type = 'PI_EVIDENCE'`
- `fn_link_cpi_evidence` CREATE OR REPLACE: step-8b duplicate-active-link check inserted after advisory lock (step 6) and source validation (step 8), before INSERT (step 9); controlled exception message; no sensitive values exposed

**Important notes:**
- Removed historical rows (`removed_at IS NOT NULL`) are excluded from all three partial indexes — they do not block index creation or re-linking
- Applied with 1 active link + 1 removed historical duplicate already present — compatible; index creation succeeded
- All security controls, advisory lock, audit behavior, grants, return value preserved verbatim

---

---

### 018 — `018_aml_questionnaire_foundation.sql`

| Field | Value |
|---|---|
| **Phase** | Phase 3D-1 |
| **Status** | ✅ APPLIED |
| **Applied to Supabase** | Yes |
| **Immutable** | Yes |
| **Prerequisite** | 001–017 applied |

**Purpose:** Phase 3D-1 — AML Questionnaire Foundation. Creates 8 AML tables, seeds the TAML Annex D (March 2023) questionnaire configuration, and creates 2 SECURITY DEFINER write RPCs. Establishes the append-only assessment and response model with firm-rule enforcement, client-type applicability gating, and full JSONB shape validation.

**Creates:**
- Tables: `aml_questionnaire_versions`, `aml_question_config`, `aml_question_sub_options`, `aml_risk_category_config`, `aml_presumptive_high_rules`, `aml_firm_rules`, `aml_assessments`, `aml_responses`
- RPCs: `fn_create_aml_assessment(UUID, TEXT, DATE, DATE) → UUID`, `fn_save_aml_response(UUID, UUID, JSONB) → UUID`
- All 8 tables: AAL2 RESTRICTIVE + firm-membership PERMISSIVE RLS; REVOKE INSERT/UPDATE/DELETE/TRUNCATE from authenticated and service_role; all writes via SECURITY DEFINER RPCs only
- Seed: questionnaire version `TAML_AML_ANNEX_D_2023_03`; 19 questions (Sections A–F); 13 sub-options (Q6: 9, Q10: 2, Q11: 2); 3 risk categories; 9 presumptive-HIGH rules (Q2, Q3, Q4, Q5, Q7, Q8, Q15, Q17, Q18 → YES); 1 firm rule `TAML-AML-F16-001` (Q16 forced `{"yes_no": false}`)

**Important notes:**
- Contained a latent FK sequencing defect in both `fn_create_aml_assessment` and `fn_save_aml_response`: `old.superseded_by = <new UUID>` was set before the new row existed, causing `ERROR: 23503`. Fixed prospectively in Migration 019. Migration 018 is immutable — do NOT edit it retrospectively.
- Q13 has zero executable HIGH rule rows (source anomaly — TAML Compliance must confirm the HIGH-trigger direction before any rule can be seeded)
- TRUST clients satisfy neither CORPORATE_ONLY nor INDIVIDUAL_ONLY applicability gates pending TAML Compliance confirmation
- Questionnaire currency confirmation required: `SOURCE_REVISION_TO_BE_CONFIRMED_BEFORE_PRODUCTION` recorded in the `source_document` seed row

---

### 019 — `019_fix_aml_supersession_fk_order.sql`

| Field | Value |
|---|---|
| **Phase** | Phase 3D-1 (hotfix) |
| **Status** | ✅ APPLIED |
| **Applied to Supabase** | Yes |
| **Immutable** | Yes |
| **Prerequisite** | 018 applied |

**Purpose:** Targeted hotfix for the immediate self-referencing FK violation in both AML write RPCs. Migration 018's supersession logic set `superseded_by = <new UUID>` before the new row existed. PostgreSQL enforces the FK on the UPDATE immediately, before the INSERT completes, causing `ERROR: 23503 — insert or update on table "aml_responses" violates foreign key constraint "aml_responses_superseded_by_fkey"`. This migration corrects both RPCs prospectively.

**Changes (CREATE OR REPLACE only — no tables, indexes, policies, or seeds touched):**
- `fn_create_aml_assessment`: assessment supersession changed from 2-step to 3-step: (C) UPDATE old `superseded_at = now(), superseded_by = NULL`; (D) INSERT new assessment; (E) UPDATE old `superseded_by = v_new_id`. All within the existing transaction.
- `fn_save_aml_response`: response supersession changed from 2-step to 3-step: (C) UPDATE old `superseded_at = now(), superseded_by = NULL`; (D) INSERT new response; (E) UPDATE old `superseded_by = v_new_id`. Added `v_old_id UUID` variable to capture the active response ID before the UPDATE.
- Self-referencing FK preserved. Not weakened or removed. All security gates, validation, applicability, audit events, advisory locks, grants, and business logic from Migration 018 preserved verbatim.

**Important notes:**
- Do not collapse the 018/019 hotfix history. These are now immutable applied migrations.
- FK sequencing was the only defect. All other 018 business logic was correct and is fully preserved in 019.
- Accepted live acceptance results: response supersession PASS; assessment supersession PASS; F16 behavior PASS.

---

### 020 — `020_aml_sow_sof_evidence_cdd_foundation.sql`

| Field | Value |
|---|---|
| **Phase** | Phase 3D-2 |
| **Status** | ✅ APPLIED |
| **Applied to Supabase** | Yes |
| **Acceptance date** | 2026-08-17 |
| **Static audit** | 109 / 109 PASS |
| **Live acceptance** | 23 / 23 PASS |
| **Immutable** | Yes |
| **Prerequisite** | 001–019 applied |

**Purpose:** Phase 3D-2 — AML Source of Wealth / Source of Funds evidence collection and CDD follow-up configuration foundation. Creates five new tables, seeds 19 CDD requirements and 9 nested options from TAML AML/CFT Policy Annex D (March 2023), and creates 4 human-write SECURITY DEFINER RPCs plus 5 trigger-only relational consistency validation functions. Entire migration is atomic: one top-level `BEGIN;` / `COMMIT;`; any error — including seed assertions — rolls back all schema changes.

**Creates:**
- Tables: `aml_sow_entries`, `aml_sof_entries`, `aml_evidence_links`, `aml_cdd_requirement_config`, `aml_cdd_requirement_options`
- Human-write RPCs (4): `fn_save_aml_sow_entry`, `fn_save_aml_sof_entry`, `fn_link_aml_evidence`, `fn_remove_aml_evidence_link`
- Trigger-only validation functions (5, no EXECUTE grant to any role): `fn_trg_validate_aml_sow_entry`, `fn_trg_validate_aml_sof_entry`, `fn_trg_validate_aml_evidence_link`, `fn_trg_validate_aml_cdd_req_config`, `fn_trg_validate_aml_cdd_req_option`; all `SECURITY DEFINER SET search_path = ''`; all `BEFORE INSERT OR UPDATE`
- Seed: 19 CDD requirements (HIGH×10 / MEDIUM×5 / LOW×4); LOW all `OPTIONAL`; 2 CONDITIONAL requirements (H8: `CUSTOMER_IS_FINANCIAL_INSTITUTION`; H9: `OVERSEAS_ASSET_MANAGER_APPOINTED`); 9 nested options (H1×3, H9×3, M1×3)
- All 5 tables: AAL2 RESTRICTIVE + firm-membership PERMISSIVE RLS; `REVOKE INSERT/UPDATE/DELETE/TRUNCATE` from authenticated and service_role; all writes exclusively via SECURITY DEFINER RPCs

**Security model:**
- All 4 write RPCs: `SECURITY DEFINER SET search_path = ''`; AAL2 required; ADMIN/COMPLIANCE_OFFICER role gate; same-firm validation; single-BIGINT `pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(..., 0))`; `FOR UPDATE` row locks on assessment (SOW, SOF, link) and active anchor row (link); `REVOKE EXECUTE FROM PUBLIC, anon, service_role`; `GRANT EXECUTE TO authenticated`
- All 5 trigger functions: `REVOKE EXECUTE FROM PUBLIC, anon, authenticated, service_role` (trigger-only, no app grant)
- Evidence audit payloads: `evidence_link_id`, `assessment_id`, `anchor_type`, `source_type` only; `link_purpose_code`, notes, narrative, amounts, currency excluded
- `user_id` used throughout (not `actor_id`)

**SOW/SOF model:**
- Append-only with Migration-019-safe three-step supersession (mark inactive → insert new → back-fill `superseded_by`)
- Stable `entry_key` UUID across versions; partial unique index on active rows; DB-level self-supersession rejected; `superseded_by` lineage validated same firm/case/assessment/entry_key
- Non-null caller-supplied `p_entry_key` must resolve an existing active lineage (RAISE EXCEPTION if not found)

**Evidence link model:**
- 9 partial unique indexes (`WHERE removed_at IS NULL`) prevent duplicate active links per anchor+source combination; anchor+source mutual exclusion enforced by DB CHECK; soft-delete preserves history
- Document status positive allowlist: `Uploaded`, `Processing`, `Verified` only — any other status fails closed
- KYC and PI evidence currentness: Phase 3A / Phase 3C-1 MAX(version) model + `de.document_id = source_document_id` defence-in-depth; stale fact rejected
- Removal rejects superseded assessments

**CDD configuration:**
- Fail-closed seed prerequisites: all 5 prerequisite lookups use `RAISE EXCEPTION` (never `NOTICE + RETURN`); all 5 post-seed count assertions use `RAISE EXCEPTION` (total=19, HIGH=10, MEDIUM=5, LOW=4, options=9); partial state cannot be committed
- `ON CONFLICT DO NOTHING` idempotent inserts; `CONSTRAINT aml_cdd_req_config_condition_code_consistency` CHECK enforces `CONDITIONAL` requires non-null/non-blank `condition_code`; `REQUIRED`/`OPTIONAL` require `condition_code IS NULL`

**Repairs included (D1–D11):**
- D1: Fail-closed seed prerequisites + post-seed count assertions
- D2: `link_purpose_code` removed from both evidence audit payloads
- D3: Non-null `p_entry_key` must resolve active lineage (RAISE EXCEPTION if not found)
- D4: `FOR UPDATE` on assessment (SOW, SOF, link) and anchor rows (link)
- D5: Five SECURITY DEFINER trigger functions enforce DB-level tenant/parent consistency
- D6: Document status positive allowlist (NOT IN pattern → fails closed on unknown values)
- D7: KYC/PI currentness adds `de.document_id = source_document_id`
- D8: Evidence unlink rejects superseded AML assessments
- D9: `aml_cdd_req_config_condition_code_consistency` CHECK
- D10: Top-level `BEGIN;` / `COMMIT;` — entire migration is atomic
- D11: All 5 triggers extended to `BEFORE INSERT OR UPDATE`; SOW/SOF triggers validate `superseded_by` lineage and reject self-reference; evidence-link UPDATE fully re-validates all tenant/parent/source fields

**Important notes:**
- TAML Compliance must validate all 19 CDD requirement labels and 9 option labels before production use
- Q13 HIGH-trigger direction remains open (Phase 3D-1 hold — unchanged)
- TRUST applicability for Sections C/D remains open (Phase 3D-1 hold — unchanged)
- March 2023 Annex D currency confirmation remains open
- No case-level CDD completion state — deferred to Migration 021

---

### 021 — `021_aml_screening_risk_cdd_ro_approval_foundation.sql`

| Field | Value |
|---|---|
| **Phase** | Phase 3D-3 |
| **Status** | ✅ APPLIED |
| **Applied to Supabase** | Yes |
| **Acceptance date** | August 2026 |
| **Static review** | PASS — source-locked SHA-256 `7e821268c66066ee812b1daaa08c02e9453eb59077e5a4daeda2e92aedbcfda3` |
| **Live structural/security acceptance** | 17 / 17 PASS |
| **Live functional acceptance** | 16 / 16 PASS |
| **Combined live acceptance** | 33 / 33 PASS |
| **Immutable** | Yes |
| **Prerequisite** | 001–020 applied |

**Purpose:** Phase 3D-3 — AML Screening, Human Risk Determination, CDD Follow-up, and Responsible Officer Approval Foundation. Extends the platform with Refinitiv-only name-search screening, human AML risk determination with DB-computed presumptive HIGH, per-assessment CDD instantiation from Phase 3D-2 configuration, CDD follow-up actions and option state machine, screening and CDD evidence links, and a Responsible Officer final-decision gate with 13 sequential approval checks. Adds `RESPONSIBLE_OFFICER` to the `user_role` ENUM (non-transactional, outside `BEGIN/COMMIT`).

**Creates:**
- `user_role` ENUM value: `RESPONSIBLE_OFFICER` (additive; `ALTER TYPE ADD VALUE IF NOT EXISTS`; non-transactional)
- Tables (9): `aml_screening_records`, `aml_screening_potential_matches`, `aml_screening_match_events`, `aml_screening_evidence_links`, `aml_risk_determinations`, `aml_cdd_requirement_instances`, `aml_cdd_requirement_events`, `aml_cdd_evidence_links`, `aml_ro_final_decisions`
- Human-write RPCs (12): `fn_save_aml_screening_record`, `fn_finalize_aml_screening_record`, `fn_record_aml_screening_match`, `fn_resolve_aml_screening_match`, `fn_link_aml_screening_evidence`, `fn_remove_aml_screening_evidence_link`, `fn_finalize_aml_risk_determination`, `fn_record_aml_cdd_requirement_action`, `fn_record_aml_cdd_option_selection`, `fn_link_aml_cdd_evidence`, `fn_remove_aml_cdd_evidence_link`, `fn_record_aml_ro_final_decision`
- Read-only RPC (1): `fn_get_aml_phase3d3_readiness(UUID) → JSONB`
- Trigger-only validation functions (9): `fn_trg_validate_aml_screening_record`, `fn_trg_validate_aml_screening_match`, `fn_trg_validate_aml_screening_match_event`, `fn_trg_validate_aml_screening_evidence_link`, `fn_trg_validate_aml_risk_determination`, `fn_trg_validate_aml_cdd_req_instance`, `fn_trg_validate_aml_cdd_req_event`, `fn_trg_validate_aml_cdd_evidence_link`, `fn_trg_validate_aml_ro_final_decision`
- All 9 tables: AAL2 RESTRICTIVE + firm-membership PERMISSIVE RLS; `REVOKE INSERT/UPDATE/DELETE/TRUNCATE` from authenticated and service_role; all writes exclusively via SECURITY DEFINER RPCs or triggers
- All 12 write RPCs + readiness RPC: `SECURITY DEFINER SET search_path = ''`; `REVOKE EXECUTE FROM PUBLIC, anon, service_role`; `GRANT EXECUTE TO authenticated`
- All 9 trigger functions: `REVOKE EXECUTE FROM PUBLIC, anon, authenticated, service_role` (trigger-only)

**Security model:**
- All RPCs: AAL2 required; role gate inside function body; same-firm validation; assessment-first `SELECT … FOR SHARE` lock on parent assessment before any advisory or row lock (all 9 child mutation RPCs); `fn_record_aml_ro_final_decision` acquires assessment `FOR UPDATE`
- RESPONSIBLE_OFFICER exclusive to `fn_record_aml_ro_final_decision`; ADMIN/COMPLIANCE_OFFICER explicitly rejected
- Audit payloads: identifiers and generic metadata only; 9 sensitive content categories excluded (screened names, Refinitiv output, match details, resolution rationale, human risk category, triggered answer values, presumptive_high, deviation rationale, CDD labels/notes/options, RO remarks, attestation values)
- `fn_log_security_event` NOT used by this migration; audit events INSERT directly into `public.audit_events`

**Key architecture decisions:**
- Refinitiv-only screening enforced by DB CHECK constraint (`provider = 'REFINITIV'`)
- Human-only AML risk determination; DB-computed `presumptive_high` is advisory only
- Append/supersede model for screening records and risk determinations; no deletion
- RETURNED_FOR_REMEDIATION requires only: active assessment + current finalized screening + current determination + RO actor; no match-clearance, no CDD, no attestation required; no automatic downstream action
- CONFIRMED_MATCH blocks RO APPROVED; no automatic risk assignment or regulatory filing
- OPTIONAL CDD requirements do not block approval
- Questionnaire response snapshot (`JSONB NOT NULL`) stored at determination time; exact match required at RO gate
- CDD option state machine: `seq_no BIGSERIAL NOT NULL` + `clock_timestamp()` under advisory lock guarantees monotonic event ordering independent of transaction-start time
- Assessment-first lock ordering prevents all TOCTOU approval/mutation concurrency races

**Repairs included in final accepted SQL (R1–R27):**
- R1–R11: First static review repair (determination requirement, screening lifecycle, match recording, evidence link governance, questionnaire snapshot, CDD count verification, advisory lock race, audit privacy, readiness gate, supersession reason, RESPONSIBLE_OFFICER-only gate)
- R12–R20: Second static review repair (TRUST fail-closed, real CDD count equality, screening match lifecycle, CDD option state machine, evidence and match approval freeze, questionnaire snapshot currency gate, duplicate approval prevention, audit event accuracy, assessment active verification)
- R21–R25: Third static review repair (assessment-first FOR SHARE lock on all 9 child RPCs, active-assessment coverage for finalize/match-record, snapshot NOT NULL, RETURNED_FOR_REMEDIATION comment accuracy, header/footer accuracy)
- R26–R27: Fourth static review repair (monotonic option event ordering with clock_timestamp + seq_no BIGSERIAL, footer accuracy)

**Important notes:**
- Functional acceptance testing used synthetic data and rolled back completely — zero persistent synthetic test data
- TRUST clients: fail-closed compliance hold `TRUST_QUESTIONNAIRE_APPLICABILITY_UNCONFIRMED` in both `fn_finalize_aml_risk_determination` and `fn_record_aml_ro_final_decision`; no invented applicability rule
- Q13: zero executable HIGH rules (source anomaly inherited from Phase 3D-1); no Q13 logic in this migration; awaiting TAML Compliance direction
- All 19 CDD requirement labels and 9 option labels must be validated by TAML Compliance before production use
- Production security gate (external penetration test) required before go-live

---

### 022 — `022_phase3e_exceptions_holds_multi_role_foundation.sql`

| Field | Value |
|---|---|
| **Phase** | Phase 3E-1 |
| **Status** | ✅ APPLIED |
| **Applied to Supabase** | Yes |
| **Applied date** | 2026-08-18 |
| **Static acceptance** | 115 / 115 PASS |
| **Live structural/security acceptance** | 28 / 28 PASS |
| **Live functional acceptance** | 27 / 27 PASS (rollback-only; no residual synthetic data) |
| **SHA-256** | `b04c7c9dc116c13b9400a2ed984f30de7a7f7d28e9b3933c58b829e91ec3e119` |
| **Immutable** | Yes |
| **Prerequisite** | 001–021 applied |

**Purpose:** Phase 3E-1 — Exceptions, Holds, and Multi-Role Foundation. Introduces four new tables for tracking additional effective roles, case exceptions with an append-only event log, and case holds. Establishes an effective multi-role model (primary role + active additional roles) and a case hold gating mechanism on the AML Responsible Officer approval gate. Replaces `fn_record_aml_ro_final_decision` to honour effective roles. Revokes direct UPDATE privilege on `public.profiles` from all non-owner principals. Entire transactional block wrapped in `BEGIN; … COMMIT;`.

**Creates:**

Tables (4):
- `profile_additional_roles` — append-only history of role grants; partial unique index on active grants (`WHERE revoked_at IS NULL`); immutable core fields enforced by trigger
- `case_exceptions` — one active exception per non-MANUAL source per case; partial unique index on OPEN non-MANUAL exceptions; OPEN/RESOLVED lifecycle; append-only event log
- `case_exception_events` — append-only event log (BIGSERIAL `seq_no`); UPDATE and DELETE rejected by trigger
- `case_holds` — one active hold per case per firm; partial unique index on active holds (`WHERE released_at IS NULL`); released rows are immutable by trigger

Internal helper function (1):
- `fn_profile_has_effective_role(p_firm_id UUID, p_user_id UUID, p_role user_role) → BOOLEAN` — SECURITY DEFINER; returns TRUE if the user's primary role OR any active additional role matches `p_role`; `REVOKE EXECUTE FROM PUBLIC, anon, authenticated, service_role` (trigger/RPC-internal only)

Authenticated human-write SECURITY DEFINER RPCs (8):
- `fn_grant_profile_additional_role` — ADMIN only; advisory lock; profile re-read (no FOR UPDATE) after lock; appends grant row
- `fn_revoke_profile_additional_role` — ADMIN only; advisory lock; FOR UPDATE on grant row; sets `revoked_at`
- `fn_raise_case_exception` — ADMIN/COMPLIANCE_OFFICER; raises a new OPEN exception with RAISED event
- `fn_add_case_exception_note` — ADMIN/COMPLIANCE_OFFICER; appends a NOTE event to an OPEN exception
- `fn_resolve_case_exception` — ADMIN/COMPLIANCE_OFFICER; sets RESOLVED status; appends RESOLVED event
- `fn_reopen_case_exception` — ADMIN/COMPLIANCE_OFFICER; case-level advisory lock; duplicate-source guard; re-opens RESOLVED exception to OPEN; appends REOPENED event
- `fn_place_case_on_hold` — ADMIN/COMPLIANCE_OFFICER; places a new active hold on the case
- `fn_release_case_hold` — ADMIN/COMPLIANCE_OFFICER; releases the active hold

CREATE OR REPLACE replacement (1):
- `fn_record_aml_ro_final_decision` — role authorization amended to call `fn_profile_has_effective_role` so RESPONSIBLE_OFFICER via additional-role path is honoured; strict RETURNED_FOR_REMEDIATION behaviour preserved

Trigger-only SECURITY DEFINER validation functions (7, no EXECUTE grant to any application role):
- `fn_trg_validate_profile_additional_role` — INSERT/UPDATE/DELETE; advisory lock before target-profile read on INSERT; immutable core fields on UPDATE; unconditionally rejects UPDATE/DELETE when `revoked_at IS NOT NULL`
- `fn_trg_prevent_role_duplication_on_primary_change` — BEFORE UPDATE on `profiles`; advisory lock; rejects primary-role change if it would duplicate an active additional role
- `fn_trg_validate_case_exception` — INSERT/UPDATE/DELETE; enforces `case_id` / `firm_id` parent consistency; `details` field immutable after insert; rejects DELETE
- `fn_trg_validate_case_exception_event` — INSERT validation + UPDATE/DELETE rejection (append-only)
- `fn_trg_validate_case_hold` — INSERT/UPDATE/DELETE; parent consistency; unconditionally rejects UPDATE/DELETE when `released_at IS NOT NULL`
- `fn_trg_enforce_hold_on_case_status` — BEFORE UPDATE on `cases`; rejects case status changes while an active hold exists
- `fn_trg_block_aml_approval_while_held` — BEFORE INSERT on `aml_ro_final_decisions`; RETURNED_FOR_REMEDIATION early return; acquires `CASE_HOLD` advisory lock; rejects APPROVED when active hold exists

**RLS:**
- 8 policies total (4 tables × 2): AAL2 RESTRICTIVE `FOR SELECT` + same-firm PERMISSIVE `FOR SELECT`
- All four tables: `REVOKE INSERT/UPDATE/DELETE/TRUNCATE` from `authenticated` and `service_role`; all writes through SECURITY DEFINER RPCs only
- All 8 write RPCs: `REVOKE EXECUTE FROM service_role`; `GRANT EXECUTE TO authenticated`

**Privilege hardening:**
- `REVOKE UPDATE ON TABLE public.profiles FROM PUBLIC, anon, authenticated, service_role` — closes direct profile UPDATE for all non-owner principals; legacy Migration 001 own-profile UPDATE RLS policy remains but is inert; `service_role` bypassing RLS does not override the revoked table privilege

**Advisory-lock keys:**
- `CASE_HOLD:<firm_id>:<case_id>` — in `fn_place_case_on_hold`, `fn_release_case_hold`, and `fn_trg_block_aml_approval_while_held`
- `PROFILE_EFFECTIVE_ROLE:<firm_id>:<profile_id>` — in `fn_grant_profile_additional_role`, `fn_revoke_profile_additional_role`, and trigger INSERT/UPDATE/primary-change paths
- `CASE_EXCEPTION:<firm_id>:<case_id>` — case-level lock in `fn_reopen_case_exception`

**Audit privacy:**
- Exception notes, hold reasons, screening narratives, risk narratives, and RO remarks excluded from all audit payloads; identifiers and generic metadata only

**No seed data.** Migration contains no INSERT for business records.

**Repairs included (R1–R7):**
- R1: `CASE_HOLD` advisory lock in `fn_trg_block_aml_approval_while_held` before EXISTS check; after RETURNED_FOR_REMEDIATION early return
- R2: `fn_trg_validate_profile_additional_role` UPDATE unconditionally rejects when `OLD.revoked_at IS NOT NULL`; trigger extended to fire on DELETE
- R3: `fn_trg_validate_case_hold` UPDATE unconditionally rejects when `OLD.released_at IS NOT NULL`; trigger extended to fire on DELETE
- R4: `PROFILE_EFFECTIVE_ROLE` advisory lock in 5 locations; INSERT lock acquired before target-profile read (no FOR UPDATE)
- R5A: `details` immutable in `fn_trg_validate_case_exception`; trigger extended to DELETE
- R5B: `fn_reopen_case_exception` acquires case-level advisory lock; rejects reopen when duplicate OPEN non-MANUAL source exists
- R6A: `REVOKE UPDATE ON TABLE public.profiles` from all non-owner principals; explanatory comment accurate
- R6B: `fn_trg_validate_profile_additional_role` INSERT lock-before-read order
- R6C: static checker accuracy (Q7b, Section R)
- R7: Section 17 comment accuracy — inaccurate "service-role continues to operate normally" removed; replacement accurately states `service_role` no longer holds direct UPDATE privilege

**Important notes:**
- Functional acceptance testing used synthetic data and rolled back completely — zero persistent synthetic test data
- Q13 HIGH-trigger direction: open compliance hold (inherited from Phase 3D-1); unchanged
- TRUST Section C/D applicability: open compliance hold (inherited from Phase 3D-1); unchanged
- March 2023 Annex D currency: open compliance hold; unchanged
- All 19 CDD requirement labels and 9 option labels: regulatory review pending; unchanged
- Production security gate (external penetration test): required before go-live; unchanged

---

## Phase 3E-2 — Task #18 Harness Safety Repair

Task #18 R3.2 is an application/harness safety repair, not an applied database migration. It is implemented and applied to local `main`; external actual-file review and final local validation passed. Live acceptance is not yet authorized.

| Field | Value |
|---|---|
| **Technical task** | Phase 3E-2 — Task #18 Harness Safety Repair |
| **Technical main commit** | `5be3fd2` |
| **Approved technical scope** | 19 paths |
| **TypeScript** | PASS |
| **Harness dry run / safety suite** | 192 / 192 PASS |
| **Production build** | PASS |
| **Migration 023 static checks** | 455 / 455 PASS |
| **`git diff --check`** | PASS |
| **Branch** | `main` |
| **Live acceptance** | NOT YET AUTHORIZED |

**Migration state:**
- Migrations 001–022: accepted/applied/immutable as previously recorded
- Migration 023: **DRAFT / UNACCEPTED / NOT APPLIED**
- Canonical file: `supabase/migrations/023_phase3e2_case_mutation_hardening.sql`
- Canonical SHA-256: `810901d484b10431664f60146a61c0b9f5eb053f703d74245618edb07baebf46`
- Superseded draft: `023_phase3e2_case_mutation_hardening.sql.txt`
- The superseded draft is **NON-CANONICAL / MUST NOT BE APPLIED** and remains physically present.
- Migration 024: **ABSENT**

**Remaining live-verification limitations:**
- `tx=rollback` support remains unverified live
- Cleanup ownership/catalog predicates remain unverified live
- Actual Lane 2 audit/security observations remain unverified live
- Actual Supabase Auth/MFA service behavior remains unexecuted

**Task #20:** NOT APPROVED / NOT EXECUTED
**Task #21:** NOT APPROVED / NOT EXECUTED

The separate Replit post-merge operational checkpoint (`87e3d16`) is not a migration and is not part of Task #18's externally reviewed 19-path technical scope. It modifies `.replit`, adds `scripts/post-merge.sh`, runs `npm ci --ignore-scripts --no-audit --no-fund`, and runs `npm run build`.

---

## Future Migration Slots

| Number | Status | Notes |
|---|---|---|
| 023 | DRAFT / UNACCEPTED / NOT APPLIED | Canonical: `supabase/migrations/023_phase3e2_case_mutation_hardening.sql`; SHA-256 `810901d484b10431664f60146a61c0b9f5eb053f703d74245618edb07baebf46`; superseded root draft `023_phase3e2_case_mutation_hardening.sql.txt` is non-canonical and must not be applied; no live application authorized |
| 024 | ABSENT | No migration file or applied migration |

---

*End of MIGRATION_REGISTER.md*
