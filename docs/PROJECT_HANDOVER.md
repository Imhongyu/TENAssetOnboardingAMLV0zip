# TEN Asset Account Opening / AML Assessment Workbench
## Project Handover Document

---

| Field | Value |
|---|---|
| **Official checkpoint** | POST-TASK-18-R3.2-DOCUMENTATION-CHECKPOINT |
| **Current phase** | Phase 3E-2 — Task #18 IMPLEMENTED / LIVE ACCEPTANCE NOT YET AUTHORIZED |
| **Next phase** | Phase 3E-2 — Application/API/UI Integration source review and architecture design |
| **Latest applied migration** | `022_phase3e_exceptions_holds_multi_role_foundation.sql` |
| **Next migration number** | **023** |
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

### Phase 3E-1 — COMPLETE / ACCEPTED
**Exceptions, Holds, and Multi-Role Foundation.** Migration 022 applied and immutable. Static acceptance 115/115 PASS. Live structural/security acceptance 28/28 PASS. Live rollback-only functional acceptance 27/27 PASS (checks 1–27; check 999 absent; all fixture data rolled back; no residual synthetic test data).

- 4 new tables: `profile_additional_roles`, `case_exceptions`, `case_exception_events`, `case_holds` ✓
- 8 authenticated human-write SECURITY DEFINER RPCs; 1 internal effective-role helper; 7 trigger-only validation functions ✓
- `fn_record_aml_ro_final_decision` replaced (CREATE OR REPLACE) to honour effective roles ✓
- TAML supports multiple effective roles per person (primary role + active additional roles) ✓
- Small-firm user may act as both COMPLIANCE_OFFICER and RESPONSIBLE_OFFICER; each action attributed to the capacity in which performed ✓
- Responsible Officer retains exclusive final-decision authority ✓
- Active case hold blocks `APPROVED`; `RETURNED_FOR_REMEDIATION` available while held; no automatic downstream action ✓
- Direct authenticated/service-role UPDATE on `public.profiles` revoked ✓
- Sensitive exception notes, hold reasons, and RO narratives excluded from audit payloads ✓
- Full advisory-lock and concurrency protections: `CASE_HOLD`, `PROFILE_EFFECTIVE_ROLE`, `CASE_EXCEPTION` lock keys ✓
- Source-locked SHA-256: `b04c7c9dc116c13b9400a2ed984f30de7a7f7d28e9b3933c58b829e91ec3e119` ✓

### Previous
**Phase 3D-3 — COMPLETE.** AML Screening, Human Risk Determination, CDD Follow-up, and Responsible Officer Approval Foundation. Live combined acceptance 33/33 PASS. Migration 021 applied.

**Phase 3D-2 — COMPLETE.** AML SOW/SOF evidence and CDD follow-up configuration foundation. Static audit 109/109 PASS; live 23/23 PASS. Migration 020 applied.

**Phase 3D-1 — COMPLETE.** AML Questionnaire Foundation. Live structural acceptance 11/11 PASS. Migrations 018 + 019 applied.

**Phase 3C-2 — COMPLETE.** Corporate Professional Investor Assessment Readiness. Pure evaluator smoke-test 54/54 PASS. Migrations 014–017 applied.

**Phase 3C-1 — COMPLETE.** PI Financial Evidence & Monetary Threshold Assessment Engine. Live acceptance 116/116 PASS. Migrations 012–013 applied.

### Next
**Phase 3E-2 — Application/API/UI Integration** (Task #18 harness safety repair implemented; live verification remains pending authorization). Migration 023 remains draft/unaccepted/not applied.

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

### Phase 3C-2 — Corporate Professional Investor Assessment Readiness

**Status: FORMALLY COMPLETE / ACCEPTED — August 2026**

Corporate Professional Investor (CPI) assessment readiness workflow. Collects and evaluates whether the information required for a CPI assessment has been gathered for a defined product / market scope. Does NOT perform final CPI determination, PI approval, suitability determination, compliance approval, or regulatory sign-off. Human CPI determination remains separate.

Key components:
- **7 new CPI tables** — `cpi_scope_config`, `cpi_questionnaire_versions`, `cpi_assessments`, `cpi_readiness_item_config`, `cpi_readiness_responses`, `cpi_decision_makers`, `cpi_evidence_links`; all firm-scoped; AAL2 RESTRICTIVE RLS; no browser DML
- **`pi_classification_config.cpi_status`** — added to 9 existing PI classifications; allowed states: `CPI_APPLICABLE`, `CPI_NOT_APPLICABLE`, `CPI_MANUAL_MAPPING_REQUIRED`; no UNDETERMINED config row
- **CPI classification mapping** — `INDIVIDUAL_SOLE` / `INDIVIDUAL_JOINT_NON_ASSOCIATE` / `INSTITUTIONAL_PI` → NOT_APPLICABLE; `CORPORATE_STANDARD` / `CORPORATE_WHOLLY_OWNING` / `PARTNERSHIP` / `TRUST_CORPORATION` / `INVESTMENT_HOLDING_CORP` → CPI_APPLICABLE; `INDIVIDUAL_WHOLLY_OWNED_CORP` → MANUAL_MAPPING_REQUIRED; production legal/regulatory validation of mappings remains required before real-client use
- **Scope model** — CPI assessment is product / market scope-specific; a case may have multiple different active CPI scopes; only one active assessment per (firm, case, scope); scope snapshots preserved against future config changes
- **Questionnaire versioning** — seeded version `TAML_ANNEX3_V1`; Areas A–D implemented; Area E / final human CPI determination NOT implemented
- **Readiness model** — derived live (NOT stored): `PENDING`, `INFORMATION_INCOMPLETE`, `INFORMATION_COMPLETE`, `NOT_EVALUABLE`; INFORMATION_COMPLETE means only that required information has been collected — it does NOT mean CPI passed or client approved
- **Conditional questionnaire items** — parent-item configuration; live-proven: External investment advisory team = NO → dependent items correctly excluded / not counted as missing
- **Decision makers** — multiple per assessment; stable `decision_maker_key` preserves logical identity across versions; ADD_NEW / REVISE / REMOVE operations; completeness checks data presence only (not experience sufficiency)
- **Supporting evidence (Area D)** — source types: DOCUMENT, KYC_FACT, PI_EVIDENCE (EXTRACTION not supported directly); anchored to assessment × config item; ACTIVE_CURRENT vs ACTIVE_SOURCE_SUPERSEDED vs REMOVED derived server-side at query time; Area D deliberately requires BOTH explicit compliance human action (ANSWERED response) AND at least one ACTIVE_CURRENT evidence link
- **Duplicate evidence prevention** — Migration 017: three partial unique indexes (`WHERE removed_at IS NULL`) per source type; `fn_link_cpi_evidence` step-8b controlled duplicate check after advisory lock and before INSERT; historical removed links do not block re-linking
- **6 SECURITY DEFINER write RPCs** — `fn_create_cpi_assessment`, `fn_supersede_cpi_assessment`, `fn_record_cpi_readiness_response`, `fn_manage_cpi_decision_maker`, `fn_link_cpi_evidence`, `fn_remove_cpi_evidence_link`; all enforce auth.uid(), AAL2, active profile, same-firm, ADMIN/COMPLIANCE_OFFICER role, single-BIGINT advisory lock, audit privacy
- **Bugfixes applied in Phase 3C-2** — Migration 015: `actor_id` → `user_id` + missing `description` in all 6 RPC audit inserts; Migration 016: `v_existing` unassigned RECORD in `fn_manage_cpi_decision_maker` ADD_NEW path
- **Pure CPI evaluator** — `lib/pi/cpi-evaluator.ts` + `lib/pi/cpi-types.ts`; no DB calls; side-effect-free; tested with 54 pure evaluator smoke tests
- **CPI Assessment API** — `GET /api/cases/[id]/cpi-assessment`; user-JWT; AAL2; same-firm; all four roles read; server-derives evidence link currentness; supplies assessment, config items, responses, decision makers, enriched evidence links, readiness result, available scopes, CPI classification status
- **6 write API routes** — assessment creation/supersede, response recording, decision-maker management, evidence link / unlink; ADMIN/COMPLIANCE_OFFICER only; user-JWT (no service-role)
- **CPI Assessment tab** — `components/case-workspace/tabs/CPIAssessment.tsx`; gated by CPI classification status; section-by-section readiness display; Step 1C two-condition model for Area D (ANSWERED + ACTIVE_CURRENT evidence); read-only for RELATIONSHIP_MANAGER / VIEWER
- **Known non-blocking UI issue** — browser adds `fdprocessedid` attributes to form inputs (React hydration warning badge); separate from CPI workflow; did not prevent acceptance

**Readiness statuses:**
- `NOT_EVALUABLE` — classification is CPI_NOT_APPLICABLE / CPI_MANUAL_MAPPING_REQUIRED, or no config items
- `PENDING` — evaluable, no responses or decision makers yet
- `INFORMATION_INCOMPLETE` — required items missing or Area B incomplete
- `INFORMATION_COMPLETE` — all required items responded + Area B complete (≥1 complete decision maker) + all Area D EVIDENCE_REFERENCE items have ANSWERED response + ACTIVE_CURRENT evidence

**Live acceptance result (TAML-2026-0002):**
- PI classification: CORPORATE_STANDARD → CPI_APPLICABLE
- Synthetic scope: SYNTHETIC_CPI_TEST_SCOPE_001
- Area A: COMPLETE (Treasury = YES, Investment committee = NO, External advisory = NO, Related-corp reliance = NOT_APPLICABLE; conditional items correctly excluded)
- Area B: COMPLETE (SYNTHETIC_DM_001; 1 active, 1 information complete)
- Area C: COMPLETE (Risk awareness = YES)
- Area D: COMPLETE (human ANSWERED action + 1 ACTIVE_CURRENT DOCUMENT link: `synthetic-address-proof-phase2b.pdf`, `6eb05d6f-4547-41c5-9ef1-8292881f29e0`; 1 removed historical duplicate preserved; duplicate re-link attempt correctly rejected by Migration 017)
- Overall readiness: **INFORMATION_COMPLETE**
- Pure smoke test: **54/54 PASS**

**Regulatory boundary:** `INFORMATION_COMPLETE` is never displayed as CPI PASS, PI APPROVED, CPI QUALIFIED, or equivalent.

**Synthetic acceptance state (PRESERVE):** TAML-2026-0002 holds a full CPI assessment (scope `SYNTHETIC_CPI_TEST_SCOPE_001`, readiness `INFORMATION_COMPLETE`, 1 active evidence link, 1 removed duplicate, 1 active decision maker `SYNTHETIC_DM_001`). Do not delete this state.

**Migrations:** 014, 015, 016, 017

---

### Phase 3D-3 — AML Screening, Human Risk Determination, CDD Follow-up, and Responsible Officer Approval

**Status: FORMALLY COMPLETE / ACCEPTED — August 2026**

Complete AML assessment workflow: Refinitiv name-search screening, human risk determination, per-assessment CDD instantiation and follow-up, and Responsible Officer final-decision authority. Does NOT implement automated risk scoring, external API integration, case-level UI, management approval UI, or compliance review UI — those remain future work.

Key components:
- **9 new AML tables** — `aml_screening_records`, `aml_screening_potential_matches`, `aml_screening_match_events`, `aml_screening_evidence_links`, `aml_risk_determinations`, `aml_cdd_requirement_instances`, `aml_cdd_requirement_events`, `aml_cdd_evidence_links`, `aml_ro_final_decisions`; all firm-scoped; AAL2 RESTRICTIVE + firm-membership PERMISSIVE RLS; no browser DML; all writes through SECURITY DEFINER RPCs only
- **RESPONSIBLE_OFFICER role** — `user_role` ENUM extended with `RESPONSIBLE_OFFICER` (additive `ALTER TYPE ADD VALUE IF NOT EXISTS`, non-transactional — placed outside `BEGIN/COMMIT`); exclusive final-decision authority; ADMIN/COMPLIANCE_OFFICER explicitly rejected in RO decision RPC
- **12 SECURITY DEFINER write RPCs** — all enforce auth.uid(), AAL2, active profile, same-firm, role gate, assessment-first FOR SHARE lock, advisory lock, audit privacy: `fn_save_aml_screening_record`, `fn_finalize_aml_screening_record`, `fn_record_aml_screening_match`, `fn_resolve_aml_screening_match`, `fn_link_aml_screening_evidence`, `fn_remove_aml_screening_evidence_link`, `fn_finalize_aml_risk_determination`, `fn_record_aml_cdd_requirement_action`, `fn_record_aml_cdd_option_selection`, `fn_link_aml_cdd_evidence`, `fn_remove_aml_cdd_evidence_link`, `fn_record_aml_ro_final_decision`
- **1 read-only SECURITY DEFINER STABLE RPC** — `fn_get_aml_phase3d3_readiness(UUID) → JSONB`; returns full readiness summary for RO approval gate; available to all active AAL2 firm members
- **9 SECURITY DEFINER trigger-only validation functions** — no EXECUTE grant to any application role; enforce DB-level immutability, chain integrity, screening provider lock, and RO decision uniqueness
- **Refinitiv-only screening** — DB CHECK constraint `provider = 'REFINITIV'`; no other provider accepted
- **Human-only AML risk determination** — `fn_finalize_aml_risk_determination` records human risk category; DB-computed `presumptive_high` (from Phase 3D-1 rules); presumptive_high is advisory only — human category is the authoritative determination
- **Append/supersede model** — screening records and risk determinations are never deleted; superseded by new records; full history preserved
- **Potential-match lifecycle** — matches recorded on DRAFT screening records; `fn_finalize_aml_screening_record` validates counts; `fn_resolve_aml_screening_match` clears or confirms matches post-finalization; CONFIRMED_MATCH blocks RO APPROVED decision (no automatic downstream action)
- **CDD instantiation** — `fn_finalize_aml_risk_determination` atomically instantiates CDD requirement instances from Phase 3D-2 configuration; count verified at instantiation and at RO gate
- **CDD option state machine** — per-option OPTION_SELECTED / OPTION_DESELECTED state machine; `seq_no BIGSERIAL` + `clock_timestamp()` under advisory lock guarantees monotonic event ordering regardless of transaction-start time (R26)
- **Questionnaire response snapshot** — `aml_risk_determinations.questionnaire_response_snapshot JSONB NOT NULL`; sorted `{r, q}` UUID pairs stored at determination time; RO approval gate requires exact snapshot match (fail-closed currency check)
- **RO final decision gate (13 sequential gates)** — current finalized screening, zero potential matches, no confirmed match, current determination, snapshot currency, CDD count, per-type CDD completion, CONDITIONAL CDD applicability, OPTIONAL non-blocking, management/compliance/senior-management attestations, no duplicate APPROVED
- **Strict RETURNED_FOR_REMEDIATION** — requires only: active assessment + current finalized screening + current determination + RO actor; no match-clearance, no CDD completion, no attestation required; no automatic downstream action
- **Assessment-first lock ordering** — all 9 child mutation RPCs acquire `SELECT … FOR SHARE` on parent assessment row before any advisory or row lock; serializes with `fn_record_aml_ro_final_decision` which acquires `FOR UPDATE`; prevents all TOCTOU approval/mutation races (R21/R22)
- **Audit privacy** — all 9 sensitive content categories excluded from all audit payloads: screened names, Refinitiv output, match details, resolution rationale, human risk category, triggered answer values, presumptive_high, deviation rationale, CDD labels, CDD notes/option labels, RO remarks, attestation values

**Open compliance holds (unchanged from Phase 3D-1):**
1. Q13 HIGH-trigger direction — awaiting TAML Compliance direction
2. TRUST Section C/D questionnaire applicability — awaiting TAML Compliance direction
3. March 2023 Annex D version currency — pending TAML confirmation
4. All 19 CDD requirement labels and 9 option labels — regulatory review pending
5. Production security gate — external penetration test required before go-live

**Live acceptance result:**
- Combined: **33 / 33 PASS** (17 structural/security + 16 functional)
- Functional testing used synthetic data and rolled back completely — zero persistent synthetic test data
- AAL2 enforcement, F16 firm rule, Refinitiv-only screening, RO-only decision authority, strict RETURNED_FOR_REMEDIATION, snapshot currency, append/supersede risk history, match lifecycle, CDD option state machine, monotonic option event ordering, REQUIRED and CONDITIONAL CDD completion, attestations, duplicate approval prevention, post-approval mutation prevention, audit-payload privacy: all **PASS**

**Migration:** 021

---

### Phase 3D-2 — AML SOW/SOF, Evidence and CDD Follow-up Foundation

**Status: FORMALLY COMPLETE / ACCEPTED — August 2026**

Source of Wealth and Source of Funds evidence collection and CDD follow-up configuration foundation. Builds on the Phase 3D-1 questionnaire and assessment model. Does NOT implement case-level CDD completion state, human AML risk determination, screening, management approval, or compliance review — those are Phase 3D-3.

Key components:
- **5 new AML tables** — `aml_sow_entries`, `aml_sof_entries`, `aml_evidence_links`, `aml_cdd_requirement_config`, `aml_cdd_requirement_options`; all firm-scoped; AAL2 RESTRICTIVE + firm-membership PERMISSIVE RLS; no browser DML; all writes through SECURITY DEFINER RPCs only
- **4 human-write SECURITY DEFINER RPCs** — `fn_save_aml_sow_entry`, `fn_save_aml_sof_entry`, `fn_link_aml_evidence`, `fn_remove_aml_evidence_link`; all enforce auth.uid(), AAL2, active profile, same-firm, ADMIN/COMPLIANCE_OFFICER role, advisory lock, audit privacy
- **5 trigger-only SECURITY DEFINER validation functions** — `fn_trg_validate_aml_sow_entry`, `fn_trg_validate_aml_sof_entry`, `fn_trg_validate_aml_evidence_link`, `fn_trg_validate_aml_cdd_req_config`, `fn_trg_validate_aml_cdd_req_option`; BEFORE INSERT OR UPDATE; no EXECUTE grant to any application role; enforce DB-level tenant/parent consistency, supersession lineage, and self-supersession rejection
- **SOW/SOF append-only supersession** — Migration-019-safe three-step supersession; stable `entry_key` across versions; partial unique index on active rows
- **AML evidence links** — 9 partial unique indexes prevent duplicate active links; exactly-one-anchor + exactly-one-source DB CHECK; document status positive allowlist; KYC/PI evidence currentness fail-closed
- **CDD configuration** — 19 requirements seeded (H1–H10 REQUIRED/CONDITIONAL, M1–M5 REQUIRED, L1–L4 OPTIONAL); 9 nested options (H1×3, H9×3, M1×3); fail-closed seed prerequisites + 5 post-seed count assertions; entire migration atomic (BEGIN/COMMIT)
- **Audit payloads** — metadata only; `link_purpose_code`, notes, narrative, amounts excluded

**Live acceptance result:** Static pre-apply audit 109/109 PASS; live consolidated acceptance 23/23 PASS

**Synthetic acceptance state (PRESERVE):** SOW/SOF entries, document and KYC evidence links for TAML-2026-0002 — see Current Synthetic Test Baseline section.

**Pre-production confirmations still required:** same as Phase 3D-1 (Q13, TRUST, questionnaire currency, CDD labels, production gate)

**Migration:** 020

---

### Phase 3D-1 — AML Questionnaire Foundation

**Status: FORMALLY COMPLETE / ACCEPTED — August 2026**

AML questionnaire data model, configuration, and SECURITY DEFINER write RPCs based on the TAML Annex D (March 2023) questionnaire. Establishes the append-only assessment and response model with firm-rule enforcement, client-type applicability gating, and full JSONB shape validation. Does NOT implement SOW/SOF evidence, risk determination, screening, management approval, compliance review, or UI.

Key components:
- **8 new AML tables** — `aml_questionnaire_versions`, `aml_question_config`, `aml_question_sub_options`, `aml_risk_category_config`, `aml_presumptive_high_rules`, `aml_firm_rules`, `aml_assessments`, `aml_responses`; all firm-scoped; AAL2 RESTRICTIVE + firm-membership PERMISSIVE RLS; no browser DML; all writes through SECURITY DEFINER RPCs only
- **19-question TAML Annex D questionnaire** — seeded as `TAML_AML_ANNEX_D_2023_03`; Sections A–F; 13 sub-options (Q6: 9, Q10: 2, Q11: 2); 3 risk categories; 9 presumptive-HIGH rules (Q2, Q3, Q4, Q5, Q7, Q8, Q15, Q17, Q18 → YES on YES answer); Q13 has zero executable HIGH rules pending TAML Compliance confirmation
- **Response type vocabulary** — `YES_NO`, `YES_NO_WITH_DETAILS`, `YES_NO_WITH_MULTI_SELECT`, `YES_NO_WITH_MULTI_SELECT_AND_OTHER`; full JSONB shape validation enforced in `fn_save_aml_response`
- **F16 TAML firm rule** — `TAML-AML-F16-001` forces Q16 response to `{"yes_no": false}` at assessment creation; `response_origin = FIRM_RULE`; `override_allowed = false`; `ai_override_allowed = false`; `recorded_by = NULL`; human write attempts raise `FIRM_RULE_VIOLATION`
- **Client-type applicability** — `CORPORATE_ONLY` restricted to `CORPORATE_PARTNERSHIP`; `INDIVIDUAL_ONLY` restricted to `INDIVIDUAL`; TRUST satisfies neither gate pending TAML Compliance confirmation; no physical NOT_APPLICABLE rows stored
- **Append-only supersession** — assessments and responses are never deleted or overwritten; `superseded_at` / `superseded_by` links maintain full history; `assessment_key` is inherited across assessment supersessions; partial unique indexes enforce exactly one active record per scope
- **2 SECURITY DEFINER write RPCs** — `fn_create_aml_assessment(UUID, TEXT, DATE, DATE)`, `fn_save_aml_response(UUID, UUID, JSONB)`; both enforce auth.uid(), AAL2, active profile, same-firm, ADMIN/COMPLIANCE_OFFICER role, single-BIGINT advisory lock, metadata-only audit events
- **Migration 019 hotfix** — three-step supersession sequence (C: mark inactive with `superseded_by = NULL`; D: insert new row; E: back-fill `superseded_by = v_new_id`) eliminates the immediate self-referencing FK violation (`ERROR: 23503`) present in both RPCs in Migration 018. FK is NOT weakened.

**Important hotfix history:** Migration 018 contained a latent FK sequencing defect in both RPCs. Migration 019 corrected both prospectively. Do NOT collapse this history or edit Migration 018 retrospectively. Both are now immutable applied migrations.

**Live acceptance results:**
- Structural deployment: 11/11 PASS
- Initial assessment creation: PASS
- F16 auto-response: PASS
- F16 non-overridability (YES → FIRM_RULE_VIOLATION; NO → FIRM_RULE_VIOLATION): PASS
- Human response save (Q2 YES → HUMAN, HIGH linkage): PASS
- Response supersession (Q2 YES → NO; 2 rows, 1 active, `superseded_by` back-filled): PASS
- Assessment supersession (old `5c5931c4…` → new `f8530287…`; shared `assessment_key`; new assessment auto-creates F16 response): PASS

**Pre-production confirmations still required (not Phase 3D-1 technical blockers):**
1. Q13 anomaly — TAML Compliance must confirm the HIGH-trigger direction
2. TRUST applicability — TAML Compliance must confirm Sections C and D applicability
3. Questionnaire currency — TAML must confirm March 2023 Annex D remains the operative version
4. Real client data prohibited until the broader production security/privacy/UAT gate passes

**Synthetic acceptance state (PRESERVE):** TAML-2026-0002 holds an active AML assessment `f8530287-2378-4964-8023-26e2217558aa` (prior superseded: `5c5931c4-001c-451a-a984-1864531ad80f`; shared `assessment_key`: `d607846e-2f19-4ddd-af9e-eacfba19a848`). Do not recreate Phase 3D-1 architecture from older conversation state.

**Migrations:** 018, 019

---

### Phase 3C-1 — PI Financial Evidence & Monetary Threshold Assessment

**Status: FORMALLY COMPLETE / ACCEPTED — August 2026**

Professional Investor financial evidence model and deterministic monetary threshold assessment engine. Human PI determination remains separate; this phase does NOT constitute final PI classification, CPI assessment, suitability determination, compliance approval, or regulatory sign-off.

Key components:
- **9 PI tables** — see MIGRATION_REGISTER.md migration 012 for full list; all firm-scoped, AAL2 RESTRICTIVE RLS; no browser DML
- **Atomic financial evidence trigger** — `fn_create_pi_financial_evidence` fires AFTER UPDATE on `document_extracted_fields`; all three field components (amount, currency, date) must come from the same extraction before a fact is written; idempotent
- **SECURITY DEFINER write RPCs** — `fn_set_pi_case_classification`, `fn_record_pi_eligibility_assessment`, `fn_record_pi_fx_conversion`; service_role EXECUTE revoked; authenticated EXECUTE; all enforce auth.uid(), AAL2, active profile, firm ownership, ADMIN/COMPLIANCE_OFFICER role internally
- **Regulatory floor trigger** — `trg_pi_threshold_floor` / `fn_check_pi_threshold_floor`; firm threshold may never fall below the regulatory baseline; active config cannot reference a superseded baseline
- **Pure deterministic evaluator** — `lib/pi/monetary.ts`; no DB calls; server-supplied assessment date; CLASSIFICATION_REQUIRED → INDIVIDUAL_PORTFOLIO route → CORPORATE (Route A + Route B) → INSTITUTIONAL_REVIEW_REQUIRED / MANUAL_ROUTE_REQUIRED
- **PI Assessment API** — `GET /api/cases/[id]/pi-assessment`; user-JWT; AAL2; all four roles may read; supplies classification options and caller role so UI gates write controls correctly
- **Human classification API** — `POST /api/cases/[id]/pi-classification`; ADMIN/COMPLIANCE_OFFICER only; calls RPC; no direct DML; two-step confirmation UI; auto-refresh on success
- **Advisory lock bugfix (Migration 013)** — `pg_advisory_xact_lock(bigint, bigint)` is an invalid PostgreSQL overload; replaced with single-BIGINT `pg_catalog.hashtextextended(namespace || firm || scope, 0)` in all three write RPCs; Migration 012 unchanged
- **Classification is always human-selected** — never inferred from `cases.client_type`, subscription amount, fund, or document values
- **CURRENT / SUPERSEDED** — derived at query time using the fail-closed Phase 3A model; a fact is CURRENT only if its `source_extraction_id` equals the latest extraction for `source_document_id`

**TAML seeded PI classifications (9 selectable, UNDETERMINED not selectable):**
INDIVIDUAL_SOLE, INDIVIDUAL_JOINT_NON_ASSOCIATE, INDIVIDUAL_WHOLLY_OWNED_CORP, CORPORATE_STANDARD, CORPORATE_WHOLLY_OWNING, PARTNERSHIP, TRUST_CORPORATION, INVESTMENT_HOLDING_CORP, INSTITUTIONAL_PI

**Regulatory baselines (SFO Cap. 571D, initial effective 2003-04-01 — must be verified against current law before production):**
- INDIVIDUAL / PORTFOLIO: HKD 8,000,000
- CORPORATE / PORTFOLIO: HKD 8,000,000
- CORPORATE / TOTAL_ASSETS: HKD 40,000,000

**TAML firm evidence policy** (TAML firm policy, NOT statutory law):
- MAX_EVIDENCE_AGE: 6 months ROLLING_CALENDAR_MONTHS
- MULTI_STATEMENT_CALENDAR_MONTH: true (multiple statements must share same YYYY-MM)

**Prohibited terminology:** PI APPROVED, PI PASS, QUALIFIED, COMPLIANT — never appear in result fields or labels.

**Post-Migration-012 acceptance:** 116 / 116 PASS, 0 failures. TypeScript EXIT 0. Smoke test: 25 PASS, 0 FAIL. Phase 3A + 3B regression: PASS. Synthetic end-to-end acceptance (TAML-2026-0002 classified CORPORATE_STANDARD after Migration 013 bugfix): PASS — overall INSUFFICIENT_EVIDENCE (no financial evidence loaded).

**Synthetic acceptance state (PRESERVE):** TAML-2026-0002 holds an active `pi_case_classifications` record: CORPORATE_STANDARD, note "Synthetic Phase 3C-1 acceptance test — no real client data". This is useful synthetic project state; do not delete it.

**Migrations:** 012, 013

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

### Phase 3E-2 — Task #18 Harness Safety Repair

**Status: IMPLEMENTED / APPLIED TO LOCAL MAIN / EXTERNAL ACTUAL-FILE REVIEW PASS / LOCAL VALIDATION PASS / LIVE ACCEPTANCE NOT YET AUTHORIZED**

Task #18 R3.2 is applied to local `main`. The approved technical scope contains **19 paths**. This checkpoint records the post-main documentation state only; it does not authorize live acceptance or any migration application.

**Technical Task #18 main commit:** `5be3fd2`

**Final local validation:**
- TypeScript: PASS
- Harness dry run / safety suite: **192 / 192 PASS**
- Production build: PASS
- Migration 023 static checks: **455 / 455 PASS**
- `git diff --check`: PASS
- Working tree: clean at the technical checkpoint
- Branch: `main`

**Migration state:**
- Migrations 001–022: accepted/applied/immutable as previously recorded
- Migration 023: **DRAFT / UNACCEPTED / NOT APPLIED**
- Migration 024: **ABSENT**

**Migration 023 canonical identity:**
- Canonical file: `supabase/migrations/023_phase3e2_case_mutation_hardening.sql`
- Canonical SHA-256: `810901d484b10431664f60146a61c0b9f5eb053f703d74245618edb07baebf46`
- Established by the Phase 3E-2 repository provenance review.
- Task #18's application contract and `scripts/static-check-023.ts` bind to this exact file.
- `023_phase3e2_case_mutation_hardening.sql.txt` remains a superseded historical draft only; it must not be applied.
- Neither Migration 023 candidate has been applied live.
- Migration 023 remains unaccepted; live preflight is separately gated.

**Remaining live-verification limitations:**
- `tx=rollback` support remains unverified live
- Cleanup ownership/catalog predicates remain unverified live
- Actual Lane 2 audit/security observations remain unverified live
- Actual Supabase Auth/MFA service behavior remains unexecuted

**Task #20:** NOT APPROVED / NOT EXECUTED
**Task #21:** NOT APPROVED / NOT EXECUTED

**Separate Replit operational/post-merge checkpoint:** `87e3d16`

The Replit post-merge operational hook is separate from Task #18's externally reviewed 19-path technical scope. It modifies `.replit`, adds `scripts/post-merge.sh`, runs `npm ci --ignore-scripts --no-audit --no-fund`, and runs `npm run build`.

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
      ├──► DB trigger: fn_create_kyc_evidence_from_field_verification
      │    (CONFIRMED/CORRECTED field update → kyc_evidence_facts)
      │
      └──► DB trigger: fn_create_pi_financial_evidence
           (CONFIRMED/CORRECTED field with PI field mapping → pi_financial_evidence)
           (atomic triplet: amount + currency + date from same extraction)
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

### Phase 3C-1 PI tables (Migrations 012 + 013)

All 9 PI tables share the same privilege pattern: AAL2 RESTRICTIVE + firm-membership PERMISSIVE RLS; `INSERT/UPDATE/DELETE` revoked from `authenticated` and `service_role`; all writes go through SECURITY DEFINER RPCs or triggers only.

### `pi_regulatory_baselines`
Regulatory threshold baselines (jurisdiction, tier, route, threshold_hkd, effective_date, is_superseded). Seeded from SFO Cap. 571D. Read-only reference data; no application DML.

### `pi_threshold_config`
Firm-configured monetary thresholds per client_tier/test_route. `firm_threshold_hkd` must be ≥ linked regulatory baseline floor (enforced by `trg_pi_threshold_floor`). Active config cannot reference a superseded baseline.

### `pi_evidence_policy_config`
Firm-configured evidence policy rows. TAML seeds: MAX_EVIDENCE_AGE 6 months ROLLING_CALENDAR_MONTHS; MULTI_STATEMENT_CALENDAR_MONTH true.

### `pi_classification_config`
Firm-configurable selectable PI classifications (classification_code, label, pi_tier, is_active). 9 selectable for TAML; UNDETERMINED not selectable. SELECT only for all application roles.

### `pi_financial_field_mappings`
Firm-configurable mapping: document_type → PI metric_type + amount/currency/date field names. TAML seeds: Bank Statement→CASH_BALANCE; Portfolio Statement→PORTFOLIO_VALUE; Financial Statement→TOTAL_ASSETS. Source of Wealth and Source of Funds are explicitly NOT mapped to TOTAL_ASSETS.

### `pi_case_classifications`
Append-only PI classification history for a case. Active row: `superseded_at IS NULL`. Written exclusively by `fn_set_pi_case_classification`. Partial unique index `(firm_id, case_id) WHERE superseded_at IS NULL`. `cases.client_type` is NOT statutory classification; a human must always make the selection.

### `pi_financial_evidence`
Immutable atomic monetary facts. Each fact: metric_type, original_amount, original_currency, as_of_date, source_document_id + source_extraction_id + three source field IDs. Written exclusively by `fn_create_pi_financial_evidence` SECURITY DEFINER trigger (atomic triplet: all three components must be CONFIRMED/CORRECTED from the same extraction). ON CONFLICT DO NOTHING (idempotent). Uniqueness: `(firm_id, source_extraction_id, metric_type)`. CURRENT/SUPERSEDED derived at query time (same fail-closed model as Phase 3A).

### `pi_eligibility_assessments`
Append-only Route A eligibility assessments. Active row: `superseded_at IS NULL`. Written exclusively by `fn_record_pi_eligibility_assessment`. `is_qualifying` excluded from audit event details.

### `pi_fx_conversions`
Append-only FX conversion records for non-HKD evidence. Active row: `superseded_at IS NULL`. Written exclusively by `fn_record_pi_fx_conversion`. Financial amounts excluded from audit event details.

---

## Authentication & Authorization

### MFA / AAL2
- Supabase GoTrue handles email + password authentication (AAL1)
- TOTP MFA is mandatory; users who have not enrolled are redirected to `/mfa-enroll`
- Full login flow: password → MFA challenge → AAL2 session
- AAL2 is enforced at the database level via RESTRICTIVE RLS policies on all sensitive tables (not just application code)
- `@supabase/ssr` is used server-side; no `NEXT_PUBLIC_` keys for any credential

### Roles

| Role | Case access | Upload | Process (extract) | Verify fields | Set PI classification | Read PI assessment | Admin security events |
|---|---|---|---|---|---|---|---|
| ADMIN | Full | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| COMPLIANCE_OFFICER | Full | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| RELATIONSHIP_MANAGER | Full | ✓ | ✓ | Read-only | — | ✓ | — |
| VIEWER | Read-only | — | — | — | — | ✓ | — |

### Firm isolation
Every query through the user JWT client has RLS applied. `firm_id` is always resolved from the server-verified profile, never from the browser request body.

### Service-role boundary
The admin client (`lib/supabase/admin.ts`) uses `SUPABASE_SERVICE_ROLE_KEY` (server-only env var). It is used only for:
1. Calling `fn_log_security_event()` (security event logging)
2. Calling `fn_record_extraction()` (document processing)
3. Calling `fn_verify_extracted_field()` (field verification — service_role EXECUTE only)
4. `auth.admin.*` operations (MFA factor management)
5. Document upload intent INSERT / document INSERT / signed URL generation

**Note (Phase 3C-1):** The three PI write RPCs (`fn_set_pi_case_classification`, `fn_record_pi_eligibility_assessment`, `fn_record_pi_fx_conversion`) grant EXECUTE to `authenticated`, not `service_role`. They are called via user-JWT API routes — the admin client is NOT used for PI human writes.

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
| **PI Assessment** | Live (Phase 3C-1) | PI financial evidence, monetary threshold assessment, human classification control (ADMIN/CO only) |
| **Case Audit Trail** | Live | Business audit events for the case |
| **AML Assessment** | Placeholder (foundation DB layer live) | Phase 3D-1 DB/RPCs complete; UI not yet implemented |
| **Risk Profile** | Placeholder | Future Phase 3D-3 |
| **Exceptions** | Placeholder | Future Phase 3E |
| **Forms** | Placeholder | Future Phase 3F |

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

### Phase 3C-1 live acceptance test — `scripts/live-accept-012.ts`
**Final result: 116 passed, 0 failed**

Covers 18 sections (all structural/live — no synthetic DB rows created):
- Table existence (9 PI tables live-probed)
- Seed verification (regulatory baselines, threshold configs, evidence policy, classifications, field mappings)
- Document type verification (Financial Statement in documents CHECK + fn_validate_intent_insert + ALLOWED_DOCUMENT_TYPES)
- Regulatory floor trigger (structural + live threshold values ≥ floor)
- RLS / privilege verification (AAL2 RESTRICTIVE, no authenticated/service_role DML on PI tables)
- RPC authorization (role gates, firm ownership, AAL2, service_role EXECUTE revoked)
- Atomic financial evidence trigger (triplet completeness, idempotency, cross-extraction guard, validation rollback)
- CURRENT/SUPERSEDED semantics (evaluator filters CURRENT only; no SUPERSEDED fallback)
- Classification routing (all 5 routes)
- Monetary evaluator (thresholds, stale policy, multi-statement policy, FX handling)
- TAML policy
- API security/privacy (user-JWT only, AAL2, same-firm, no financial values in logs)
- Phase 3A and 3B regression
- Existing architecture regression
- TypeScript (EXIT 0)
- Phase boundary checks (no Migration 013 at that point, no CPI code)
- Cleanup (read-only test — no rows created)

### Phase 3C-1 pure monetary smoke test — `scripts/smoke-test-pi-monetary.ts`
**Final result: 25 passed, 0 failed**

Covers classification routing, age policy, multi-statement policy, monetary thresholds, FX handling, stale evidence, superseded evidence exclusion, prohibited terminology.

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
| **PI monetary assessment engine** | ✅ Implemented | Phase 3C-1 — COMPLETE (monetary evidence + threshold only; not final PI determination) |
| **PI CPI assessment readiness** | ✅ Implemented | Phase 3C-2 — COMPLETE (readiness information collection only; final CPI determination is future human workflow) |
| **PI exemption / regulatory consequences engine** | ❌ Not implemented | Future phase (post-3C-2) |
| **AML questionnaire foundation (Phase 3D-1)** | ✅ Implemented | Phase 3D-1 — COMPLETE (8 tables, 19-question TAML Annex D config, 2 SECURITY DEFINER RPCs, F16 firm rule, response/assessment supersession; UI not yet implemented) |
| **AML SOW/SOF evidence and CDD foundation (Phase 3D-2)** | ✅ Implemented | Phase 3D-2 — COMPLETE (5 tables, 4 human-write RPCs, 5 trigger-only validation functions, 19 CDD requirements seeded, 9 options seeded; static 109/109 PASS; live 23/23 PASS) |
| **AML screening, risk determination, CDD follow-up, RO approval (Phase 3D-3)** | ✅ Implemented | Phase 3D-3 — COMPLETE (9 tables, 12 write RPCs, 1 readiness RPC, 9 trigger functions, Migration 021; live 33/33 PASS; functional testing self-rolled back) |
| **Forms engine** | ❌ Not implemented | Phase 3F |
| **Exception / missing information DB foundation (Phase 3E-1)** | ✅ DB foundation implemented | Migration 022 — COMPLETE / ACCEPTED; application/API/UI integration is Phase 3E-2 |
| **Phase 3E-2 Task #18 harness safety repair** | ✅ Implemented locally | R3.2 applied to local `main`; local validation passed; live acceptance not yet authorized |
| **Phase 3E-2 live verification** | ⏳ Pending authorization | Rollback support, cleanup ownership/catalog predicates, Lane 2 observations, and actual Auth/MFA behavior remain unverified |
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

These IDs reflect the live demo/development database state post-Phase-3D1:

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

**PI classification state (TAML-2026-0002) — PRESERVE:**
- Active `pi_case_classifications` record: classification_code = `CORPORATE_STANDARD`
- Note: "Synthetic Phase 3C-1 acceptance test — no real client data"
- This is the Phase 3C-1 synthetic end-to-end acceptance record. Do not delete it.
- No PI financial evidence loaded; monetary result = INSUFFICIENT_EVIDENCE (Route A + Route B)

**CPI assessment state (TAML-2026-0002) — PRESERVE:**
- CPI classification status: `CPI_APPLICABLE` (CORPORATE_STANDARD maps to CPI_APPLICABLE)
- Active CPI assessment: scope `SYNTHETIC_CPI_TEST_SCOPE_001` ("Synthetic CPI Test Scope"), questionnaire version `TAML_ANNEX3_V1`, effective date 2026-08-15
- Readiness: `INFORMATION_COMPLETE`
- Area A: complete (Treasury YES; Investment committee NO; External advisory NO; Related-corp reliance NOT_APPLICABLE; conditional items correctly excluded)
- Area B: complete (decision maker `SYNTHETIC_DM_001`, 1 active, 1 information complete)
- Area C: complete (Risk awareness YES)
- Area D: complete (ANSWERED human action + 1 active DOCUMENT evidence link for document `6eb05d6f-4547-41c5-9ef1-8292881f29e0`; 1 removed historical duplicate link retained)
- This is the Phase 3C-2 synthetic acceptance record. Do not delete it.

**AML assessment state (TAML-2026-0002) — PRESERVE:**
- Questionnaire version: `TAML_AML_ANNEX_D_2023_03`
- Active AML assessment ID: `f8530287-2378-4964-8023-26e2217558aa`
- Prior (superseded) AML assessment ID: `5c5931c4-001c-451a-a984-1864531ad80f`
- Shared `assessment_key`: `d607846e-2f19-4ddd-af9e-eacfba19a848`
- F16 response auto-created: `ANSWERED`, `FIRM_RULE`, `{"yes_no": false}`, `TAML-AML-F16-001`, `recorded_by NULL`
- Q2 response: 2 total rows (1 active NO, 1 historical superseded YES); `superseded_by` back-filled correctly
- Do not recreate Phase 3D-1 architecture from older conversation state. Live Supabase is the source of truth.

**AML SOW/SOF and evidence state (TAML-2026-0002) — PRESERVE (Phase 3D-2 acceptance):**
- SOW entry_key: `b2d4b1c7-e519-4768-b9ef-b9db2b205e9d`; historical row `35175d74-0c77-490f-bbb9-ff4003ab4be9`; active (superseding) row `39415f13-73d8-451d-bcce-b61a2fe80b9d`; 2 versions total
- SOF entry_key: `d013e83b-1d13-41cf-94da-8efbe6ada10d`; historical row `cb72b1b2-bef4-4cd0-be0e-d1b811c03bde`; active (superseding) row `55f7a365-04f5-4593-9128-e9a648bbb126`; 2 versions total
- Document evidence link: initial link `f26513d9-b04d-48ef-b801-deb804a62fdc` (soft-removed, preserved); active re-link `e5a22b97-26ee-40d9-8759-930c510d4f1f` (SOW anchor → Address Proof document `6eb05d6f-4547-41c5-9ef1-8292881f29e0`)
- KYC evidence link: stale fact `52d36db4-4758-464c-853a-90855f2ad0bb` (extraction v7) rejected — zero residue; current KYC fact `56dbca46-1cf4-47a6-9c5a-0a7355950701` (extraction v10) linked as `819f0074-f52f-4b92-a676-bd4ba82411df`
- These are Phase 3D-2 synthetic acceptance records. Do not delete them.

---

## Manual Actions / Operational Notes

- **Migrations are applied manually** in the Supabase SQL Editor. There is no auto-migration on deploy.
- **Never run a migration file twice** on a live database. All migrations are one-way.
- **Seed data** (firm, profiles, funds) must be inserted manually after applying migration 001.
- **MFA enrollment** is triggered by the application on first login for any user who has not enrolled a TOTP factor.
- **GoTrue MFA re-enrollment quirk** — `mfa.enroll()` rejects duplicate `friendly_name`; unverified stale factors must be deleted via `auth.admin` API before re-enrollment (see `.agents/memory/supabase-mfa-enroll-quirks.md`).
- **fn_verify_extracted_field has exactly 5 parameters** — `(p_field_id, p_user_id, p_firm_id, p_verification_status, p_verified_value)`. No `p_case_id`. Service-role EXECUTE only.
- **Smoke tests** in `scripts/` should be run from the workspace root with `npx tsx scripts/<filename>.ts`.
- **PI classifications are always human-selected** — never infer PI classification from `cases.client_type`, subscription amount, fund, or document values. A human ADMIN or COMPLIANCE_OFFICER must use the PI Assessment tab or call `fn_set_pi_case_classification` directly.
- **Migration 013 advisory-lock fix** — the `pg_advisory_xact_lock(bigint, bigint)` error will not occur after Migration 013 is applied. If this error reappears, it means Migration 013 was not applied to the target database.
- **PI financial evidence is written by DB trigger only** — do not attempt to INSERT into `pi_financial_evidence` directly; it will be rejected. The trigger fires automatically when all three field components (amount, currency, date) from the same extraction are CONFIRMED or CORRECTED.
- **CPI classification mapping** — `pi_classification_config.cpi_status` is seeded in Migration 014. Production regulatory/legal validation of the `INDIVIDUAL_WHOLLY_OWNED_CORP → CPI_MANUAL_MAPPING_REQUIRED` mapping and all others remains required before real-client use.
- **CPI write RPCs require AAL2 and ADMIN/COMPLIANCE_OFFICER role** — all six CPI write RPCs (`fn_create_cpi_assessment`, `fn_supersede_cpi_assessment`, `fn_record_cpi_readiness_response`, `fn_manage_cpi_decision_maker`, `fn_link_cpi_evidence`, `fn_remove_cpi_evidence_link`) enforce auth.uid(), AAL2, active profile, same-firm, and role internally. They are called via user-JWT API routes; admin client is NOT used for CPI writes.
- **INFORMATION_COMPLETE is not CPI PASS** — readiness status means only that required information has been collected. It must never be displayed or interpreted as regulatory approval, CPI passed, client qualified, or PI determination complete.
- **Known non-blocking UI issue** — browser adds `fdprocessedid` attributes to form inputs (React hydration warning badge); this is separate from the CPI workflow and did not prevent Phase 3C-2 acceptance. Track as a development/UI issue if not already resolved.
- **Evidence duplicate protection (Migration 017)** — three partial unique indexes (`WHERE removed_at IS NULL`) on `cpi_evidence_links` prevent duplicate active links per source type. `fn_link_cpi_evidence` also performs a controlled duplicate check at step 8b. Removed historical links are excluded from all indexes and do not block re-linking.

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
9. **Do not modify already-applied migrations** — migrations 001–022 are historical once applied; new schema changes use migration 023+
10. **Preserve audit / security separation** — `audit_events` (business trail) and `security_events` (access / security log) must remain distinct append-only tables with different write paths
11. **No real client personal data** until production security hardening, UAT, compliance signoff, and real-data readiness gate are formally complete

---

## Next Development Step

**Phase 3E-2 — Application/API/UI Integration (Task #18 implemented; live acceptance pending authorization)**

Phase 3E-1 is complete and accepted (Migration 022; static 115/115 PASS; live structural 28/28 PASS; live functional 27/27 PASS; 2026-08-18). Task #18 R3.2 is implemented on local `main`, with external actual-file review and local validation passed. Migrations 001–022 are frozen and immutable.

Live acceptance is not yet authorized. `tx=rollback` support, cleanup ownership/catalog predicates, Lane 2 audit/security observations, and actual Supabase Auth/MFA service behavior remain unverified. Task #20 and Task #21 are not approved and were not executed. Migration 023 remains draft/unaccepted/not applied; Migration 024 is absent.

The separate Replit post-merge operational checkpoint (`87e3d16`) configured `.replit` and `scripts/post-merge.sh` to run dependency synchronization and a production build. It is not part of Task #18's externally reviewed 19-path technical scope.

Five unresolved production-governance holds remain open across Phase 3D-1 through 3E-1 (see compliance holds in the Phase 3D-3 and Phase 3E-1 sections above). None are Phase 3E-2 technical blockers, but all must be resolved before production go-live.

The future PI Exemption / Regulatory Consequences Engine (which combines PI classification, monetary result, CPI readiness status, product scope, 15.3B consent, SPI qualification, and Streamlining Threshold) is planned but NOT implemented. Final human CPI determination / Area E workflow is also future.

---

## Continuation Instructions

Copy the following prompt when starting a new ChatGPT or Replit Agent session to continue this project:

---

> Continue the TEN Asset Account Opening / AML Assessment Workbench project from the previous conversation. Treat `docs/PROJECT_HANDOVER.md`, `docs/MIGRATION_REGISTER.md` and `docs/DEVELOPMENT_ROADMAP.md` as the authoritative project state. Do not revert completed architecture or modify already-applied migrations. First reconstruct architecture, live migration state, current tests, current phase and next unfinished task. Flag any conflict before changing anything.

---

*End of PROJECT_HANDOVER.md*
