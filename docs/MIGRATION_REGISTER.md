# TEN Asset AML Workbench — Migration Register

> **APPLIED migrations are historical and must not be edited for future changes.**
> New schema changes require a new numbered migration file.

---

| Field | Value |
|---|---|
| **Latest applied migration** | `011_kyc_completeness_consistency.sql` |
| **Next available number** | **012** |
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

## Applied Migrations (001–011)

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

## Future Migration Slots

| Number | Status | Notes |
|---|---|---|
| 012 | Available | Next migration for Phase 3C or any schema change |
| 013+ | Available | |

---

*End of MIGRATION_REGISTER.md*
