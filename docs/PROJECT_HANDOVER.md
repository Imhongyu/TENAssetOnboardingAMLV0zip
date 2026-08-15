# TEN Asset Account Opening / AML Assessment Workbench
## Project Handover Document

---

| Field | Value |
|---|---|
| **Official checkpoint** | POST-PHASE-3B |
| **Current phase** | Phase 3B — COMPLETE |
| **Next phase** | Phase 3C — Professional Investor Assessment Engine |
| **Latest applied migration** | `011_kyc_completeness_consistency.sql` |
| **Next migration number** | 012 |
| **Environment** | DEMO / DEVELOPMENT |
| **Real client PII** | **PROHIBITED** — synthetic / dummy data only |
| **Document last updated** | August 2026 |

---

## Source-of-Truth Hierarchy

When a conflict is found, do NOT silently resolve it. **Flag it for human review.**

1. **Live Supabase database state** — authoritative for deployed schema, data, and security policy state
2. **Replit repository** — authoritative for application implementation and migration file history
3. **`docs/PROJECT_HANDOVER.md`** — authoritative human-readable checkpoint
4. **`docs/MIGRATION_REGISTER.md`** — authoritative migration ledger
5. **`docs/DEVELOPMENT_ROADMAP.md`** — authoritative product direction
6. **ChatGPT / Replit Agent conversations** — working guidance only; NOT sole source of truth

---

## Project Identity

**Product:** TEN Asset Management Limited (TAML)
Account Opening / AML Assessment Workbench

**Purpose:** A multi-tenant, compliance-grade internal platform for managing client account opening, KYC evidence collection, AML risk assessment, and regulatory documentation for a licensed asset management firm operating in Hong Kong.

**Multi-client design principle:** The platform is intentionally built as a configurable core engine, not a TAML-only codebase. A future client firm may have different onboarding forms, PI tests, AML questionnaires, document taxonomies, KYC rules, and approval workflows — all without rebuilding the core. Tenant data isolation is an absolute invariant regardless of configuration.

---

## Current Official Checkpoint

### Phase 3B — COMPLETE
**KYC Completeness & Document Consistency Engine** accepted via live smoke-test: 58 passed, 0 failed, 0 pre-migration expected.

### Next
**Phase 3C — Professional Investor Assessment Engine** (not yet started).

---

## Completed Phases

### Phase 1 — Authentication / Security / Tenancy Foundation

**Status: COMPLETE**

Core security infrastructure established. Key components:

- **Supabase authentication** — email + password via GoTrue
- **Mandatory TOTP MFA** — enforced on every login; no exceptions
- **AAL2 enforcement** — Supabase auth assurance level 2 required before accessing any case workspace data; enforced in DB via RESTRICTIVE RLS policies (not just application code)
- **Multi-tenant firm architecture** — every row in every tenant table carries `firm_id`; no cross-firm data leakage is architecturally possible within the permission model
- **Active profile checks** — inactive profiles cannot authenticate or access data
- **Firm-scoped RLS** — Row Level Security on all business tables; `auth.uid()` verified server-side
- **Role model** — four roles: `ADMIN`, `COMPLIANCE_OFFICER`, `RELATIONSHIP_MANAGER`, `VIEWER`
- **Business audit events** — `audit_events` table; append-only; written by SECURITY DEFINER DB trigger (`fn_audit_case_changes`) for case mutations; written by application via SECURITY DEFINER RPC for document / verification events
- **Security events** — `security_events` table; append-only; written exclusively via `fn_log_security_event()` SECURITY DEFINER RPC called by trusted server code using the service-role client; no browser insert path
- **Server-side service-role architecture** — `SUPABASE_SERVICE_ROLE_KEY` is a server-only secret; never exposed to the browser; no `NEXT_PUBLIC_` prefix on any sensitive key
- **Demo / synthetic-data restrictions** — real client PII prohibited during development

**Case workflow statuses:** Draft → In Progress → Compliance Review → Ready for Approval → Approved / Rejected / On Hold

---

### Phase 2 — Secure Document Storage Foundation

**Status: COMPLETE**

Private document storage with end-to-end server-controlled trust boundary. Key components:

- **Private Supabase Storage bucket** (`taml-client-documents`) — no public access; no general authenticated storage policies
- **Signed upload flow** — `POST /api/documents/prepare-upload` generates a server-side upload intent row and a signed upload URL; browser PUT goes directly to Storage using that URL
- **Signed read/view/download flow** — `GET /api/documents/[id]/signed-url` generates short-lived signed read URLs; no permanent public URLs
- **`document_upload_intents`** — server-side intent record holds firm_id, case_id, uploaded_by, storage_path, MIME type; browser cannot modify these after intent creation
- **Intent consumption** — finalize marks intent `consumed_at`; re-submission is rejected
- **15-minute application expiry** — independent of Supabase Storage token lifetime
- **SHA-256 integrity** — hash computed server-side during finalization; stored in documents table
- **Controlled MIME types** — PDF, JPEG, PNG; validated at intent creation
- **10 MB maximum** — enforced server-side; 0-byte and oversized files rejected
- **Magic-byte checking** — file header validated against declared MIME on finalization
- **Document audit** — `DOCUMENT_CREATED` written by SECURITY DEFINER trigger `fn_audit_document_created`
- **Document security events** — `DOCUMENT_UPLOADED`, `DOCUMENT_VIEWED`, `DOCUMENT_DOWNLOADED`, `DOCUMENT_UPLOAD_REJECTED` logged via `fn_log_security_event()`

**⚠ Limitation:** Magic-byte validation is NOT malware scanning. Only synthetic files during development.

---

### Phase 2B — Document Extraction & Human Verification

**Status: COMPLETE**

PDF text extraction pipeline with structured candidate fields and human-in-the-loop verification. Key components:

- **PDF parsing** — `pdf-parse` library; server-side only via `POST /api/documents/[id]/process`; extracted text never sent to browser
- **Extraction versioning** — each reprocess creates a new `document_extractions` row (version increments atomically); prior versions never overwritten
- **`document_extractions`** — versioned extraction records with status, extractor identity, page/character count; `extracted_text` column has no column-level SELECT grant for `authenticated` role (service_role only)
- **`document_extracted_fields`** — per-field candidate values with confidence, source snippet; field verification state
- **Candidate field extraction** — labeled-value pattern per document type; Address Proof fields: `full_name`, `address`, `document_date`, `issuer_name`
- **Human review decisions** — `CONFIRMED`, `CORRECTED`, `REJECTED`, `NOT_APPLICABLE`
- **Immutable completed decisions** — enforced by migration 008: a field in any terminal status cannot be re-verified; requires reprocessing the document to create a new extraction version
- **Advisory locking** — `pg_advisory_xact_lock(44587, hashtext(document_id))` prevents concurrent reprocess racing concurrent verification
- **Row-level locking** — `SELECT ... FOR UPDATE` on field row serialises concurrent verification of the same field by two reviewers
- **`document_field_verification_history`** — append-only evidentiary record of every verification decision with value snapshots; readable only by ADMIN/COMPLIANCE_OFFICER (AAL2 + same firm)
- **Audit integration** — `DOCUMENT_FIELD_CONFIRMED / CORRECTED / REJECTED / NOT_APPLICABLE` events in `audit_events`; value snapshots never written to audit log

**Roles permitted to process:** ADMIN, COMPLIANCE_OFFICER, RELATIONSHIP_MANAGER
**Roles permitted to verify:** ADMIN, COMPLIANCE_OFFICER only

---

### Phase 2C / 2D — Document Security Hardening

**Status: COMPLETE**

Additional upload security enforced at application and DB level. Key components:

- **Replay protection** — consumed upload intent is detected; distinct `REPLAY_ATTEMPT` security-event reason code (migration 009)
- **Single finalization** — intent `consumed_at` is set atomically; concurrent re-finalization blocked
- **INVALID_SIGNATURE rejection** — magic byte / MIME mismatch → storage object deleted (orphan cleanup) + `DOCUMENT_UPLOAD_REJECTED` logged
- **Unsupported format rejection** — MIME not in whitelist → rejected at intent creation
- **Zero-byte rejection** — enforced at finalization
- **Oversized file rejection** — enforced at finalization
- **Special filename handling** — `sanitizeFilename()` removes dangerous characters while preserving extension
- **Security-event reason codes** — `INVALID_MIME`, `INVALID_EXTENSION`, `INVALID_SIGNATURE`, `FILE_TOO_LARGE`, `ZERO_BYTE_FILE`, `INTENT_EXPIRED`, `HASH_FAILED`, `FINALIZATION_FAILED`, `REPLAY_ATTEMPT`
- **Whitelisted fn_log_security_event reason codes** — reason codes validated at DB level; unrecognised codes stored as `UNKNOWN`

---

### Phase 3A — Canonical KYC Evidence Model

**Status: FORMALLY COMPLETE — accepted August 2026**

Structured, typed, provenance-bearing KYC evidence facts derived from human-verified document extraction. Key components:

- **`kyc_field_mappings`** — firm-configurable table mapping `(document_type, extracted_field_name)` → `(canonical_key, value_type)` per firm; allows different firms to map their document taxonomy without core platform changes
- **`kyc_evidence_facts`** — append-only typed evidence table with full provenance: source document, extraction version, field, verification status, verifier, timestamp
- **SECURITY DEFINER trigger** — `fn_create_kyc_evidence_from_field_verification` fires AFTER UPDATE on `document_extracted_fields`; creates evidence on CONFIRMED/CORRECTED only; silently skips REJECTED/NOT_APPLICABLE/PENDING; fails entire verification transaction on type conversion error (Trigger Option A)
- **Strict DATE validation** — only ISO 8601 `YYYY-MM-DD` accepted; non-ISO dates roll back the verification transaction atomically
- **Idempotent backfill** — migration 010 backfills pre-existing CONFIRMED/CORRECTED fields using `ON CONFLICT DO NOTHING`
- **CURRENT / SUPERSEDED derivation** — derived at query time by comparing `source_extraction_id` against the latest extraction for the document; no mutable flag stored in the table
- **KYC API route** — `GET /api/cases/[id]/kyc-evidence` returns typed evidence with CURRENT/SUPERSEDED state; all four roles may read
- **KYC tab** — `components/case-workspace/tabs/KYC.tsx` displays canonical evidence facts; language constraints enforced (no "KYC Passed", "KYC Approved", or similar)

**Current TAML Address Proof mappings (seeded in migration 010):**

| Extracted field | Canonical key | Value type |
|---|---|---|
| `full_name` | `address_proof.name` | TEXT |
| `address` | `address_proof.address` | TEXT |
| `document_date` | `address_proof.document_date` | DATE |
| `issuer_name` | `address_proof.issuer_name` | TEXT |

**Evidence semantics (critical):**
> A `kyc_evidence_fact` records: *"the reviewer confirmed that the source document contains this value."*
> It does NOT record: *"KYC requirement satisfied"*, *"client approved"*, or *"regulatory threshold passed."*
> Evidence ≠ KYC approval.

**CORRECTED** evidence stores `verified_value` (human-entered correction).
**CONFIRMED** evidence stores `candidate_value` (machine-extracted value, human-confirmed accurate).

**Phase 3A live acceptance result:**
- 63 passed, 0 failed
- CONFIRMED → evidence ✓
- CORRECTED → evidence (uses verified_value) ✓
- REJECTED → no evidence ✓
- NOT_APPLICABLE → no evidence ✓
- PENDING → no evidence ✓
- Invalid DATE → complete transaction rollback ✓
- CURRENT derivation ✓
- SUPERSEDED derivation ✓

**Live baseline evidence (post-cleanup):**

| Evidence ID | Canonical key | Version | Status | Derived state |
|---|---|---|---|---|
| `a3ea3b15-...` | address_proof.name | v7 | CONFIRMED | SUPERSEDED |
| `52d36db4-...` | address_proof.address | v7 | CORRECTED | SUPERSEDED |
| `56dbca46-...` | address_proof.name | v10 | CONFIRMED | **CURRENT** |

---

### Phase 3B — KYC Completeness & Document Consistency Engine

**Status: FORMALLY COMPLETE — accepted August 2026**

Rules-based documentary completeness and consistency evaluation. Evaluates whether the collected KYC evidence is sufficient and internally consistent for a given case. Key components:

- **`kyc_requirement_rules`** — firm-configurable documentary completeness and freshness requirements. Three evaluation kinds: `DOCUMENT_PRESENT`, `EVIDENCE_PRESENT`, `EVIDENCE_FRESHNESS`. Configuration is pure data rows — no executable SQL fragments, no JSON programs.
- **`kyc_consistency_rules`** — firm-configurable rules for comparing multiple CURRENT evidence facts across distinct source documents. Five comparison modes: `EXACT_TEXT`, `NORMALIZED_TEXT`, `DATE`, `NUMBER`, `BOOLEAN`. Deterministic; no AI, no fuzzy matching.
- **RLS on both tables** — AAL2 RESTRICTIVE + firm-membership PERMISSIVE, same pattern as migrations 009–010. `REVOKE ALL` then `GRANT SELECT` only for `authenticated` and `service_role`. No browser DML path.
- **Pure evaluator library** — `lib/kyc/completeness.ts` and `lib/kyc/consistency.ts` are side-effect-free functions. No DB calls. Server-supplied UTC as-of date only (never browser-local time).
- **DOCUMENT_PRESENT status allowlist** — fail-closed: only `Uploaded`, `Processing`, `Verified` qualify. `Rejected` and any unknown future status produce `MISSING`.
- **CURRENT/SUPERSEDED** — determined at API route query time, identical pattern to Phase 3A; no stored flag.
- **Deterministic evidence ordering** — `ORDER BY id ASC` on `kyc_evidence_facts` fetch removes implicit PostgreSQL ordering dependence.
- **No persisted assessment snapshot** — evaluation is derived live from current rule configuration and evidence on every API call.
- **`GET /api/cases/[id]/kyc-completeness`** — user-JWT client only (no admin client). Auth → profile → AAL2 → case ownership → evaluate → respond. Returns `KycCompletenessResponse`. 503 graceful error if migration 011 not applied.
- **KYC tab updated** — Phase 3B sections added: disclaimer banner, summary cards (requirements, coverage, consistency, as-of date), requirement checks table, consistency checks section. Phase 3A evidence section preserved.
- **Language constraints enforced** — API and UI explicitly state this is documentary evidence coverage only. No KYC approval, PI determination, AML assessment, suitability, or compliance sign-off language.

**Requirement result statuses:** `SATISFIED` | `MISSING` | `SUPERSEDED_ONLY` | `STALE` | `FUTURE_DATED`

**Coverage status:** `COMPLETE` | `INCOMPLETE`

**Consistency result statuses:** `CONSISTENT` | `CONFLICT` | `INSUFFICIENT_EVIDENCE`

**Overall consistency:** `REVIEW_REQUIRED` | `NO_CONFLICTS_DETECTED` | `NOT_EVALUABLE`

**TAML rules seeded (migration 011):**

| Code | Kind | document_type / canonical_key | max_age_days |
|---|---|---|---|
| `ADDRESS_PROOF_DOCUMENT_PRESENT` | DOCUMENT_PRESENT | `Address Proof` | — |
| `ADDRESS_PROOF_NAME_CURRENT` | EVIDENCE_PRESENT | `address_proof.name` | — |
| `ADDRESS_PROOF_ADDRESS_CURRENT` | EVIDENCE_PRESENT | `address_proof.address` | — |
| `ADDRESS_PROOF_FRESHNESS_90D` | EVIDENCE_FRESHNESS | `address_proof.document_date` | 90 |

| Code | comparison_mode | minimum_evidence_count |
|---|---|---|
| `ADDRESS_PROOF_NAME_CONSISTENCY` | NORMALIZED_TEXT | 2 |
| `ADDRESS_PROOF_ADDRESS_CONSISTENCY` | NORMALIZED_TEXT | 2 |

**Phase 3B live acceptance result (post-migration 011):**
- 58 passed, 0 failed, 0 pre-migration expected
- Live TAML result: 4 required / 2 satisfied / INCOMPLETE
- ADDRESS_PROOF_DOCUMENT_PRESENT → SATISFIED ✓
- ADDRESS_PROOF_NAME_CURRENT → SATISFIED ✓
- ADDRESS_PROOF_ADDRESS_CURRENT → SUPERSEDED_ONLY ✓
- ADDRESS_PROOF_FRESHNESS_90D → MISSING ✓
- Overall consistency → NOT_EVALUABLE (both rules INSUFFICIENT_EVIDENCE) ✓
- No synthetic DB artifacts created by acceptance test ✓
- Supabase live verification: 0 authenticated DML grants, 4 RLS policies, 2 unique indexes ✓

**Migration 011 hardening patches applied pre-installation:**
- `chk_req_kind_evidence_present` — requires `document_type IS NULL`
- `chk_req_kind_evidence_freshness` — requires `document_type IS NULL`
- DOCUMENT_PRESENT filter changed from negative exclusion (`!== 'Rejected'`) to explicit positive allowlist (`['Uploaded','Processing','Verified'].includes(status)`)

---

## Current Architecture

```
User (browser)
      │
      ▼
  Auth / MFA / AAL2
  (Supabase GoTrue + @supabase/ssr)
      │
      ▼
  Next.js Server Components / API Routes
  (lib/supabase/server.ts — user JWT client, RLS enforced)
      │
      ├──► Supabase RLS
      │    (firm_id isolation + AAL2 RESTRICTIVE policies)
      │
      ├──► service_role admin client
      │    (lib/supabase/admin.ts — bypasses RLS)
      │    Used for:
      │    - fn_log_security_event() RPC
      │    - fn_record_extraction() RPC
      │    - fn_verify_extracted_field() RPC
      │    - Document upload intent INSERT
      │    - Document INSERT (finalize)
      │    - auth.admin.* (MFA factor management)
      │
      ├──► Supabase Storage (private bucket)
      │    - Signed upload URLs (browser PUT)
      │    - Signed read URLs (server-generated, short-lived)
      │    - No public access; no browser service-role exposure
      │
      ├──► DB trigger: fn_audit_case_changes
      │    (CASE_CREATED / CASE_UPDATED / CASE_STATUS_CHANGED → audit_events)
      │
      ├──► DB trigger: fn_audit_document_created
      │    (DOCUMENT_CREATED → audit_events)
      │
      └──► DB trigger: fn_create_kyc_evidence_from_field_verification
           (CONFIRMED/CORRECTED field update → kyc_evidence_facts)
```

### Layer responsibilities

| Layer | Responsibility |
|---|---|
| **Browser** | UI rendering, form submission, signed upload PUT to Storage |
| **Next.js Server Components** | Auth validation, RLS-enforced data reads, page rendering |
| **Next.js API Routes** | Business logic, validation, service-role operations |
| **User JWT client (`server.ts`)** | Reads with RLS; AAL2 + firm isolation enforced at DB |
| **Admin client (`admin.ts`)** | Service-role writes; bypasses RLS; never browser-accessible |
| **Supabase RLS** | Defence-in-depth; AAL2 RESTRICTIVE + firm PERMISSIVE policies |
| **Supabase Storage** | Private document storage; signed URLs only |
| **Business audit (`audit_events`)** | Append-only business trail; SECURITY DEFINER triggers + RPC |
| **Security audit (`security_events`)** | Append-only security/access log; SECURITY DEFINER RPC only |

---

## Current Database Model

All tables are in the `public` schema. All multi-tenant tables carry `firm_id`.

### `firms`
Master tenant registry. One row per licensed firm.
Key columns: `id`, `name`, `short_name` (used in case numbers), `sfc_ce_number`, `jurisdiction`, `data_region`, `is_active`.

### `profiles`
Links to `auth.users`. One row per user per firm.
Key columns: `id` (= auth UID), `firm_id`, `email`, `full_name`, `role` (enum: ADMIN/COMPLIANCE_OFFICER/RELATIONSHIP_MANAGER/VIEWER), `job_title`, `is_active`, `last_login_at`.

### `funds`
Fund records within a firm.
Key columns: `id`, `firm_id`, `name`, `short_name`, `fund_type`, `base_currency`, `is_active`.

### `case_number_counters`
Concurrency-safe sequential counter for case number generation. PK: `(firm_id, year)`.
Used by `generate_case_number()` BEFORE INSERT trigger on `cases`.

### `cases`
Core account opening / assessment case record.
Key columns: `id`, `firm_id`, `case_number` (e.g. `TAML-2026-0002`), `client_name`, `client_type` (Individual / Corporate & Institutional), `fund_id`, `subscription_amount`, `subscription_currency`, `status` (Draft → ... → Approved), `assigned_to`, `created_by`.
RLS: AAL2 + same firm.

### `audit_events`
Immutable append-only business audit trail. No UPDATE or DELETE for any role.
Key columns: `id`, `firm_id`, `case_id`, `user_id`, `event_type`, `entity_type`, `entity_id`, `description`, `old_value` (JSONB), `new_value` (JSONB).
Written by: SECURITY DEFINER triggers (case, document mutations) and SECURITY DEFINER RPC (field verification events). Never directly by browser code.
Note: service_role does NOT have direct INSERT privilege (migration 003). All writes go through `fn_log_security_event` or DB triggers.

### `security_events`
Immutable append-only security / access log. No direct INSERT/UPDATE/DELETE for any role including service_role.
Key columns: `id`, `firm_id`, `user_id`, `case_id`, `event_type`, `resource_type`, `resource_id`, `success`, `metadata` (JSONB).
Written exclusively via `fn_log_security_event()` SECURITY DEFINER RPC (service_role EXECUTE only).

### `documents`
Finalized uploaded document metadata. No UPDATE or DELETE in Phase 2.
Key columns: `id`, `firm_id`, `case_id`, `uploaded_by`, `document_type`, `original_filename`, `storage_bucket`, `storage_path`, `mime_type`, `file_size_bytes`, `sha256`, `status`.
INSERT path: server-only via finalize route using admin client. Browser has no direct INSERT.

### `document_upload_intents`
Server-side upload intent record. Created by prepare-upload; consumed by finalize.
Key columns: `id`, `document_id` (UNIQUE — prevents double finalization), `firm_id`, `case_id`, `uploaded_by`, `document_type`, `original_filename`, `sanitized_filename`, `storage_path`, `declared_mime_type`, `file_size_limit_bytes`, `expires_at`, `consumed_at`.
No browser access. service_role only.

### `document_extractions`
Versioned extraction records per document. Version is monotonically increasing; prior versions never overwritten.
Key columns: `id`, `firm_id`, `case_id`, `document_id`, `version`, `extraction_status`, `extractor_name`, `extractor_version`, `page_count`, `character_count`, `extracted_text` (⚠ sensitive — no `authenticated` column-level SELECT).
INSERT: via `fn_record_extraction()` SECURITY DEFINER RPC only.

### `document_extracted_fields`
Per-field candidate values from extraction. Verification state updated via `fn_verify_extracted_field()`.
Key columns: `id`, `firm_id`, `case_id`, `document_id`, `extraction_id`, `field_name`, `candidate_value`, `normalized_value`, `confidence`, `source_page`, `source_snippet`, `verification_status`, `verified_value`, `verified_by`, `verified_at`.
UPDATE: via `fn_verify_extracted_field()` SECURITY DEFINER RPC only (service_role EXECUTE). Terminal status fields are immutable.

### `document_field_verification_history`
Append-only evidentiary record of every verification decision.
Key columns: `id`, `firm_id`, `case_id`, `document_id`, `extraction_id`, `field_id`, `verification_action`, `candidate_value_snapshot`, `verified_value_snapshot` (⚠ sensitive — ADMIN/CO only), `verified_by`, `verified_at`.
INSERT: only via `fn_verify_extracted_field()`. No UPDATE or DELETE.

### `kyc_field_mappings`
Firm-configurable mapping of extracted field names to canonical evidence keys.
Key columns: `id`, `firm_id`, `document_type`, `extracted_field_name`, `canonical_key`, `value_type` (TEXT/DATE/NUMBER/BOOLEAN), `is_active`.
Allows different firms to define their own document taxonomy without platform changes.

### `kyc_evidence_facts`
Append-only typed canonical evidence facts with full provenance.
Key columns: `id`, `firm_id`, `case_id`, `canonical_key`, `value_type`, `value_text`, `value_date`, `value_number`, `value_boolean`, `source_document_id`, `source_extraction_id`, `source_extracted_field_id`, `source_document_type`, `source_extraction_version`, `source_verification_status`, `verified_by`, `verified_at`.
INSERT: only via SECURITY DEFINER trigger `fn_create_kyc_evidence_from_field_verification`. No UPDATE or DELETE for any role.

### `kyc_requirement_rules`
Firm-configurable documentary completeness and freshness requirements. Three kinds: `DOCUMENT_PRESENT`, `EVIDENCE_PRESENT`, `EVIDENCE_FRESHNESS`. Configuration is pure data; no executable SQL. CHECK constraints enforce valid field combinations per kind (including `document_type IS NULL` for EVIDENCE_* kinds).
Key columns: `id`, `firm_id`, `requirement_code`, `label`, `requirement_kind`, `document_type`, `canonical_key`, `max_age_days`, `requires_current_evidence`, `applicable_case_types`, `is_required`, `sort_order`, `is_active`.
RLS: AAL2 RESTRICTIVE + firm-membership PERMISSIVE. `authenticated` and `service_role` SELECT only — no DML for any application role. Write path: postgres owner via SQL Editor only.

### `kyc_consistency_rules`
Firm-configurable rules for comparing CURRENT evidence facts across distinct source documents. Five comparison modes: `EXACT_TEXT`, `NORMALIZED_TEXT`, `DATE`, `NUMBER`, `BOOLEAN`.
Key columns: `id`, `firm_id`, `rule_code`, `label`, `canonical_keys` (TEXT[]), `comparison_mode`, `minimum_evidence_count` (≥2), `distinct_source_documents`, `applicable_case_types`, `sort_order`, `is_active`.
RLS: same pattern as `kyc_requirement_rules`. SELECT only for all application roles.

---

## Authentication & Authorization

### MFA / AAL2
- Supabase GoTrue handles email + password authentication (AAL1)
- TOTP MFA is mandatory; users who have not enrolled are redirected to `/mfa-enroll`
- Full login flow: password → MFA challenge → AAL2 session
- AAL2 is enforced at the database level via RESTRICTIVE RLS policies on all sensitive tables (not just application code)
- `@supabase/ssr` is used server-side; no `NEXT_PUBLIC_` keys for any credential

### Roles

| Role | Case access | Upload | Process (extract) | Verify fields | Admin security events |
|---|---|---|---|---|---|
| ADMIN | Full | ✓ | ✓ | ✓ | ✓ |
| COMPLIANCE_OFFICER | Full | ✓ | ✓ | ✓ | ✓ |
| RELATIONSHIP_MANAGER | Full | ✓ | ✓ | Read-only | — |
| VIEWER | Read-only | — | — | — | — |

### Firm isolation
Every query through the user JWT client has RLS applied. `firm_id` is always resolved from the server-verified profile, never from the browser request body.

### Service-role boundary
The admin client (`lib/supabase/admin.ts`) uses `SUPABASE_SERVICE_ROLE_KEY` (server-only env var). It is used only for:
1. Calling `fn_log_security_event()` (security event logging)
2. Calling `fn_record_extraction()` (document processing)
3. Calling `fn_verify_extracted_field()` (field verification — service_role EXECUTE only)
4. `auth.admin.*` operations (MFA factor management)
5. Document upload intent INSERT / document INSERT / signed URL generation

---

## Document Security

### Upload flow
```
Browser → POST /api/documents/prepare-upload
  Server validates: session, profile, AAL2, role, case ownership, MIME, size, extension
  Server generates: documentId (UUID), sanitized storage path
  Server inserts: document_upload_intents (admin client)
  Server creates: signed upload URL (admin client)
  Returns: { documentId, signedUrl }

Browser → PUT {signedUrl}  (direct to Supabase Storage)

Browser → POST /api/documents/finalize  (body: { documentId })
  Server loads: intent from DB (server-controlled fields only)
  Server validates: auth, profile, AAL2, role, case, intent ownership, expiry, consumed_at
  Server downloads: object from Storage (admin client)
  Server checks: file size, magic bytes, SHA-256
  Server inserts: public.documents (admin client)
  Server marks: intent consumed
  Server logs: DOCUMENT_UPLOADED security event
```

### View / download
`GET /api/documents/[id]/signed-url` — server validates auth + AAL2 + firm + case ownership, then generates a short-lived Supabase Storage signed URL. No permanent public URLs exist.

### Security controls
- Magic bytes validated (not malware scanning — synthetic files only)
- File extension and MIME must be consistent
- Replay attempts produce a distinct `REPLAY_ATTEMPT` security event
- Orphan cleanup removes Storage objects whose finalization fails

---

## Extraction & Verification

### Extraction versioning
Each call to `POST /api/documents/[id]/process` calls `fn_record_extraction()` which atomically assigns the next version number. Prior versions are never overwritten. Concurrent reprocess is prevented by an advisory lock shared with verification.

### Extraction scope (Phase 2B)
- Text-based PDFs → `EXTRACTED` + candidate fields
- Image-only / scanned PDFs (< 100 chars) → `OCR_REQUIRED` (no fake text)
- JPEG / PNG → `OCR_REQUIRED` immediately
- Encrypted / corrupt PDFs → `FAILED` with safe error code
- No OCR, no LLM, no AI in this phase

### Human verification
Fields start in `PENDING`. A reviewer (ADMIN or COMPLIANCE_OFFICER) may submit exactly one decision per field:
- **CONFIRMED** — extracted value is accurate; stored as-is
- **CORRECTED** — extracted value is wrong; reviewer supplies correct value
- **REJECTED** — field is not acceptable / not verifiable from this document
- **NOT_APPLICABLE** — field does not apply to this document

Once a terminal decision is recorded, the field is immutable. A new extraction version is required for amendment.

---

## Canonical KYC Evidence

Evidence flows from human verification:

```
CONFIRMED / CORRECTED field
         │
         ▼ (SECURITY DEFINER trigger fires AFTER UPDATE)
fn_create_kyc_evidence_from_field_verification
         │
         ├─ looks up kyc_field_mappings (firm + document_type + field_name)
         ├─ if no mapping → silent skip
         ├─ if DATE + non-ISO value → RAISE EXCEPTION (rolls back entire verification)
         ├─ inserts kyc_evidence_facts with full provenance
         └─ ON CONFLICT DO NOTHING (idempotent)
```

### CURRENT / SUPERSEDED derivation
Derived at query time only. No stored flag. An evidence fact is CURRENT if its `source_extraction_id` is the latest extraction (highest version) for `source_document_id`. It is SUPERSEDED if a newer extraction exists for the same document. Superseded evidence is never deleted.

### Evidence privacy
Evidence `value_text`, `value_date`, `value_number` are never written to `audit_events` or `security_events`. The SECURITY DEFINER trigger does not log evidence values.

---

## Current UI

The case workspace (`/cases/[id]`) is a tabbed shell (`CasePageShell` → `CaseWorkspace`). Current tabs:

| Tab | Status | Description |
|---|---|---|
| **Overview** | Live | Case summary, status, assigned user, subscription details |
| **Documents** | Live | Document upload, viewing, processing, field extraction and verification |
| **KYC** | Live (Phase 3B) | Documentary completeness & consistency checks + canonical KYC evidence facts with CURRENT/SUPERSEDED state |
| **Case Audit Trail** | Live | Business audit events for the case |
| **AML Assessment** | Placeholder | Future Phase 3D |
| **PI Assessment** | Placeholder | Future Phase 3C |
| **Risk Profile** | Placeholder | Future Phase 3D |
| **Exceptions** | Placeholder | Future Phase 3E |
| **Forms** | Placeholder | Future Phase 3F |
| **Live Documents** | Placeholder | Future |
| **Not Yet Assessed** | Placeholder | Future |

Other live routes:
- `/dashboard` — case list
- `/login` — email + password authentication
- `/mfa-enroll` — TOTP factor enrollment
- `/mfa-verify` — TOTP challenge on login

---

## Current Tests / Acceptance Status

### Phase 3A live smoke test — `scripts/smoke-test-kyc-evidence.ts`
**Final result: 63 passed, 0 failed**

Covers:
- Schema presence (T1–T5)
- Baseline evidence backfill assertions (T6–T9)
- Live trigger: CONFIRMED → evidence (T10b)
- Live trigger: CORRECTED → evidence uses verified_value (T10c)
- Live trigger: PENDING → 0 evidence (T10a)
- Live trigger: NOT_APPLICABLE → 0 evidence (T12)
- Live trigger: DATE non-ISO → transaction rollback, field stays PENDING, 0 history/audit/evidence rows (T13)
- REJECTED → 0 evidence (T11)
- CURRENT derivation (T14)
- SUPERSEDED derivation (T15)
- Access control stubs (T16–T19)
- API route integrity (T20)
- NUMBER regex parity trigger ≡ backfill (T21)

---

### Phase 3B live smoke test — `scripts/smoke-test-kyc-completeness.ts`
**Final result: 58 passed, 0 failed, 0 pre-migration expected**

Covers:
- Section A — Schema & RLS (T1–T13): table existence, RLS enabled, 4 requirement rules seeded, 2 consistency rules seeded, authenticated DML denied, cross-firm isolation, AAL2 block, VIEWER read allowed
- Section B — Pure evaluator (T20–T36 + B-dp-1–5 + B-mig-1–2 + B-norm-1–3):
  - Freshness: boundary SATISFIED, boundary+1 STALE, future FUTURE_DATED, missing MISSING
  - Consistency: insufficient sources, NORMALIZED_TEXT case/whitespace CONSISTENT, genuine difference CONFLICT, EXACT_TEXT no normalization, DATE/NUMBER/BOOLEAN typed comparison, superseded no conflict, overall COMPLETE/INCOMPLETE, REVIEW_REQUIRED/NOT_EVALUABLE/NO_CONFLICTS_DETECTED
  - DOCUMENT_PRESENT allowlist: Uploaded/Processing/Verified → SATISFIED; Rejected → MISSING; unknown status → MISSING (fail-closed)
  - Migration source structural: both hardened constraints confirmed present
- Section C — Live integration (T14–T19): per-rule live results against TAML demo case
- Section D — Live API (T37–T48): aggregate live result, sensitive-field absence, audit/security write check, Phase 3A regression

---

## Known Limitations / Production Gaps

The following are explicitly NOT production-ready and must not be used with real client data:

| Item | Status | Notes |
|---|---|---|
| **Malware scanning / quarantine** | ❌ Not implemented | Magic-byte check only; synthetic files only |
| **Orphan upload cleanup** | ⚠ Code exists (`lib/documents/orphan-cleanup.ts`) | Not confirmed as scheduled/running in production |
| **Persistent signed-URL idempotency** | Not applicable in current architecture | Each request generates a new signed URL; no shared cache |
| **Production deployment hardening** | ❌ Not complete | Dev/demo environment only |
| **UAT** | ❌ Not started | No UAT has been conducted with real users |
| **Real-client-data readiness** | ❌ PROHIBITED | Synthetic data only until security hardening and UAT gate |
| **External sanctions / PEP screening** | ❌ Not implemented | Phase 6 |
| **PI assessment engine** | ❌ Not implemented | Phase 3C |
| **AML risk assessment engine** | ❌ Not implemented | Phase 3D |
| **Forms engine** | ❌ Not implemented | Phase 3F |
| **Exception / missing information workflow** | ❌ Not implemented | Phase 3E |
| **Approval workflow (maker-checker)** | ❌ Not implemented | Phase 4 |
| **AI reasoning / assistance layer** | ❌ Not implemented | Phase 5 |
| **OCR for scanned documents** | ❌ Not implemented | Image PDFs, JPEG, PNG produce OCR_REQUIRED status only |
| **KYC completeness rules** | ✅ Implemented | Phase 3B — COMPLETE |
| **Document consistency engine** | ✅ Implemented | Phase 3B — COMPLETE |
| **Monitoring / alerting** | ❌ Not implemented | Phase 9 |
| **Backup / recovery** | ❌ Not confirmed** | Phase 9 |
| **Retention / deletion policy** | ❌ Not implemented | Phase 9 |
| **Penetration / security testing** | ❌ Not conducted | Phase 10 |

---

## Current Synthetic Test Baseline

These IDs reflect the live demo/development database state post-Phase-3A cleanup:

| Entity | ID |
|---|---|
| TAML firm | `f1000000-0000-0000-0000-000000000001` |
| Live test case (TAML-2026-0002) | `1d1835ac-bc77-4ec7-9262-c1e02a774b46` |
| Synthetic Address Proof document | `6eb05d6f-4547-41c5-9ef1-8292881f29e0` |
| Demo Administrator auth UID | `dc9e4c55-21a2-4048-833a-3adfdafb8fc1` |

**Address Proof document extraction state:**
- Extraction versions v1–v10 present (v1–v6, v8–v9 are empty or unverified Phase 2B development runs)
- Latest extraction: v10
- Baseline KYC evidence facts: 3 (v7 SUPERSEDED × 2, v10 CURRENT × 1)

---

## Manual Actions / Operational Notes

- **Migrations are applied manually** in the Supabase SQL Editor. There is no auto-migration on deploy.
- **Never run a migration file twice** on a live database. All migrations are one-way.
- **Seed data** (firm, profiles, funds) must be inserted manually after applying migration 001.
- **MFA enrollment** is triggered by the application on first login for any user who has not enrolled a TOTP factor.
- **GoTrue MFA re-enrollment quirk** — `mfa.enroll()` rejects duplicate `friendly_name`; unverified stale factors must be deleted via `auth.admin` API before re-enrollment (see `.agents/memory/supabase-mfa-enroll-quirks.md`).
- **fn_verify_extracted_field has exactly 5 parameters** — `(p_field_id, p_user_id, p_firm_id, p_verification_status, p_verified_value)`. No `p_case_id`. Service-role EXECUTE only.
- **Smoke tests** in `scripts/` should be run from the workspace root with `npx tsx scripts/<filename>.ts`.

---

## Things That Must Never Be Reverted

The following architectural decisions are compliance-critical and must not be weakened in any future development:

1. **Do not weaken MFA / AAL2 enforcement** — mandatory TOTP MFA is a security baseline; AAL2 RESTRICTIVE RLS policies must remain in place
2. **Do not expose the service-role key to the browser** — `SUPABASE_SERVICE_ROLE_KEY` must never be prefixed `NEXT_PUBLIC_`; never embedded in client-side code
3. **Do not allow broad browser DML** — no direct INSERT/UPDATE/DELETE from the browser on sensitive tables; all writes go through server-side API routes or SECURITY DEFINER RPCs
4. **Do not remove firm isolation** — `firm_id` RLS on every tenant table is an absolute invariant; no cross-firm data leakage is acceptable
5. **Do not make private documents public** — the Storage bucket must remain private; documents are accessed only via server-generated signed URLs
6. **Evidence ≠ KYC approval** — a `kyc_evidence_fact` records what a document contains; it does NOT record that a KYC requirement is satisfied; no future code should interpret or display evidence as KYC approval
7. **Do not overwrite historical extraction versions** — each reprocess creates a new version; prior versions are permanent historical records
8. **Do not overwrite completed field-verification decisions** — terminal status fields (CONFIRMED/CORRECTED/REJECTED/NOT_APPLICABLE) are immutable; amendment requires a new extraction version
9. **Do not modify already-applied migrations** — migrations 001–011 are historical once applied; new schema changes use migration 012+
10. **Preserve audit / security separation** — `audit_events` (business trail) and `security_events` (access / security log) must remain distinct append-only tables with different write paths
11. **No real client personal data** until production security hardening, UAT, compliance signoff, and real-data readiness gate are formally complete

---

## Next Development Step

**Phase 3C — Professional Investor Assessment Engine**

Phase 3C will introduce structured assessment of whether a client meets the Professional Investor threshold under applicable regulations (Hong Kong SFO / SFC requirements). This phase has NOT been designed or implemented yet. No code changes related to Phase 3C have been made.

---

## Continuation Instructions

Copy the following prompt when starting a new ChatGPT or Replit Agent session to continue this project:

---

> Continue the TEN Asset Account Opening / AML Assessment Workbench project from the previous conversation. Treat `docs/PROJECT_HANDOVER.md`, `docs/MIGRATION_REGISTER.md` and `docs/DEVELOPMENT_ROADMAP.md` as the authoritative project state. Do not revert completed architecture or modify already-applied migrations. First reconstruct architecture, live migration state, current tests, current phase and next unfinished task. Flag any conflict before changing anything.

---

*End of PROJECT_HANDOVER.md*
