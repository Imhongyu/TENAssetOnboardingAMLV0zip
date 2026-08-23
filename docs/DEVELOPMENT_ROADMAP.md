# TEN Asset AML Workbench — Development Roadmap

> This document records the planned product development sequence for the TEN Asset Account Opening / AML Assessment Workbench.
>
> **Design principle:** This is a configurable core platform, not a TAML-only codebase. Future client firms may have different forms, KYC rules, AML questionnaires, approval workflows, and document taxonomies without requiring the core engine to be rebuilt. Tenant data isolation is an absolute invariant regardless of configuration.
>
> Dates are not estimated. Phases are sequenced by dependency and compliance logic, not calendar priority.

---

## Status Key

| Symbol | Meaning |
|---|---|
| ✅ COMPLETE | Formally accepted; live in the codebase and database |
| 🟡 IMPLEMENTED | Applied locally; live acceptance or production authorization remains pending |
| 🔜 NEXT | The immediate next development phase; not yet started |
| 🔲 FUTURE | Planned; sequence and scope not yet detailed |

---

## ✅ PHASE 1 — Security / Tenancy Foundation

**Status: COMPLETE**

Established the multi-tenant security architecture that all subsequent phases depend on.

**Delivered:**
- Supabase authentication (email + password)
- Mandatory TOTP MFA; AAL2 enforcement at DB level (RESTRICTIVE RLS policies)
- Multi-tenant firm architecture; firm-scoped RLS on all tables
- Role model: ADMIN, COMPLIANCE_OFFICER, RELATIONSHIP_MANAGER, VIEWER
- Active profile checks; firm isolation
- Business audit trail (`audit_events`) — append-only; SECURITY DEFINER trigger
- Security event log (`security_events`) — append-only; SECURITY DEFINER RPC (`fn_log_security_event`); service_role EXECUTE only; no browser insert path
- Server-side service-role architecture; no `NEXT_PUBLIC_` credential exposure
- Case lifecycle: Draft → In Progress → Compliance Review → Ready for Approval → Approved / Rejected / On Hold
- Demo / synthetic-data restrictions established

**Migrations:** 001, 002, 003, 004

---

## ✅ PHASE 2 — Secure Document Storage

**Status: COMPLETE**

Private document storage with a server-controlled upload intent flow. No permanent public URLs.

**Delivered:**
- Private Supabase Storage bucket (`taml-client-documents`)
- Signed upload flow: server-side intent → browser PUT → server finalize
- Signed read/view/download flow
- `document_upload_intents` — server-controlled; browser cannot modify intent fields
- 15-minute application expiry; intent consumption enforcement
- SHA-256 integrity validation
- Controlled MIME types: PDF, JPEG, PNG; max 10 MB
- Magic-byte checking (not malware scanning — synthetic files only)
- Document audit trail via SECURITY DEFINER trigger
- Document security events via `fn_log_security_event()`

**Migration:** 005

---

## ✅ PHASE 2B — Document Extraction & Human Verification

**Status: COMPLETE**

PDF text extraction with structured candidate fields and mandatory human-in-the-loop verification.

**Delivered:**
- PDF parsing (`pdf-parse`) — server-side only; extracted text never sent to browser
- Extraction versioning — each reprocess creates a new version; prior versions immutable
- `document_extractions`, `document_extracted_fields`
- Candidate field extraction for Address Proof: full_name, address, document_date, issuer_name
- Human review decisions: CONFIRMED, CORRECTED, REJECTED, NOT_APPLICABLE
- Immutable terminal decisions (migration 008): once set, requires new extraction to amend
- Advisory lock + row-level lock: prevents concurrent reprocess racing concurrent verification
- `document_field_verification_history` — append-only; ADMIN/CO only; value snapshots never in audit log
- Verification audit events: DOCUMENT_FIELD_CONFIRMED/CORRECTED/REJECTED/NOT_APPLICABLE

**Migrations:** 006, 007, 008

---

## ✅ PHASE 2C / 2D — Document Security Hardening

**Status: COMPLETE**

Additional upload security: replay protection, distinct rejection reason codes, and orphan cleanup.

**Delivered:**
- Replay protection: consumed intent detection; `REPLAY_ATTEMPT` security-event reason code
- Single finalization enforcement
- Full rejection reason code set: INVALID_MIME, INVALID_EXTENSION, INVALID_SIGNATURE, FILE_TOO_LARGE, ZERO_BYTE_FILE, INTENT_EXPIRED, HASH_FAILED, FINALIZATION_FAILED, REPLAY_ATTEMPT
- Orphan upload cleanup (`lib/documents/orphan-cleanup.ts`) — removes Storage objects after failed finalization
- `sanitizeFilename()` with extension preservation
- Phase 2D acceptance test conducted

**Migration:** 009

---

## ✅ PHASE 3A — Canonical KYC Evidence Model

**Status: COMPLETE — Formally accepted August 2026**

Structured, typed, provenance-bearing KYC evidence facts derived from human-verified document fields. Establishes the data foundation all future KYC, PI, AML, and forms engines will read from.

**Delivered:**
- `kyc_field_mappings` — firm-configurable `(document_type, field_name)` → `(canonical_key, value_type)` mapping
- `kyc_evidence_facts` — append-only typed evidence with full provenance
- SECURITY DEFINER trigger: PENDING → CONFIRMED/CORRECTED creates evidence; REJECTED/NOT_APPLICABLE silent skip
- Trigger Option A: type conversion failure rolls back entire verification transaction
- Strict DATE validation: ISO 8601 YYYY-MM-DD only; non-ISO → transaction rollback
- CURRENT / SUPERSEDED: derived at query time; no mutable flag stored
- TAML Address Proof mappings seeded: address_proof.name, address_proof.address, address_proof.document_date, address_proof.issuer_name
- Idempotent backfill of pre-existing verified fields
- `GET /api/cases/[id]/kyc-evidence` — typed evidence API with CURRENT/SUPERSEDED derivation
- KYC tab in case workspace — displays evidence facts with language constraints (no "KYC Approved" etc.)
- Live smoke test: 63 passed, 0 failed

**Migration:** 010

---

## ✅ PHASE 3B — KYC Completeness & Document Consistency Engine

**Status: COMPLETE — Formally accepted August 2026**

Rules-based documentary completeness and consistency evaluation. Evaluates whether the collected KYC evidence is sufficient and internally consistent for a given case.

**Delivered:**
- `kyc_requirement_rules` — firm-configurable documentary completeness and freshness requirements; three evaluation kinds: `DOCUMENT_PRESENT`, `EVIDENCE_PRESENT`, `EVIDENCE_FRESHNESS`; pure data configuration with no executable SQL; CHECK constraints enforce valid field combinations per kind
- `kyc_consistency_rules` — firm-configurable cross-document consistency rules; five deterministic comparison modes: `EXACT_TEXT`, `NORMALIZED_TEXT`, `DATE`, `NUMBER`, `BOOLEAN`; no AI, no fuzzy matching
- RLS on both tables: AAL2 RESTRICTIVE + firm-membership PERMISSIVE; `REVOKE ALL` then `GRANT SELECT` only; no browser DML path
- Pure evaluator library: `lib/kyc/completeness.ts`, `lib/kyc/consistency.ts` — side-effect-free; no DB calls; server-supplied UTC date only
- Fail-closed DOCUMENT_PRESENT status allowlist: `Uploaded`, `Processing`, `Verified` qualify; `Rejected` and unknown future statuses produce `MISSING`
- Deterministic evidence ordering (ORDER BY id ASC) — removes implicit PostgreSQL ordering dependence
- `GET /api/cases/[id]/kyc-completeness` — user-JWT client only; no admin client; live evaluation, no persisted snapshot
- KYC tab updated: disclaimer banner, summary cards, requirement checks table, consistency checks section; Phase 3A evidence section preserved; language constraints enforced throughout
- TAML seed: 4 requirement rules + 2 consistency rules; `applicable_case_types = NULL` (all case types)
- Live acceptance test: 58 passed, 0 failed, 0 pre-migration expected

**Does not include:** KYC approval determination, PI assessment, AML assessment, risk scoring, or approval workflow.

**Migration:** 011

---

## ✅ PHASE 3C-1 — PI Financial Evidence & Monetary Threshold Assessment

**Status: COMPLETE — Formally accepted August 2026**

Professional Investor financial evidence model and deterministic monetary threshold assessment engine. Does NOT constitute final PI classification, Corporate Professional Investor assessment, suitability determination, compliance approval, or regulatory sign-off. Human PI determination remains separate.

**Delivered:**

**Database (Migrations 012 + 013):**
- 9 new PI tables: `pi_regulatory_baselines`, `pi_threshold_config`, `pi_evidence_policy_config`, `pi_classification_config`, `pi_financial_field_mappings`, `pi_case_classifications`, `pi_financial_evidence`, `pi_eligibility_assessments`, `pi_fx_conversions`
- All PI tables: AAL2 RESTRICTIVE + firm-membership PERMISSIVE RLS; no browser DML; all writes through SECURITY DEFINER RPCs or triggers
- `documents` and `fn_validate_intent_insert` extended to accept `Financial Statement` document type
- `pi_financial_evidence` written exclusively by `fn_create_pi_financial_evidence` SECURITY DEFINER trigger (atomic triplet logic)
- `pi_case_classifications` written exclusively by `fn_set_pi_case_classification` SECURITY DEFINER RPC
- `pi_eligibility_assessments` written exclusively by `fn_record_pi_eligibility_assessment` SECURITY DEFINER RPC
- `pi_fx_conversions` written exclusively by `fn_record_pi_fx_conversion` SECURITY DEFINER RPC
- Regulatory floor enforcement trigger: `trg_pi_threshold_floor` / `fn_check_pi_threshold_floor` — firm threshold may never fall below regulatory baseline
- Migration 013 bugfix: corrected `pg_advisory_xact_lock(bigint, bigint)` (invalid overload) to single-BIGINT `pg_catalog.hashtextextended(...)` in all three write RPCs; Migration 012 unchanged and immutable

**TAML seeds:**
- 3 regulatory baselines (SFO Cap. 571D, effective 2003-04-01): INDIVIDUAL/PORTFOLIO HKD 8,000,000; CORPORATE/PORTFOLIO HKD 8,000,000; CORPORATE/TOTAL_ASSETS HKD 40,000,000
- 3 firm threshold configs (at regulatory floor)
- 2 evidence policy rows: MAX_EVIDENCE_AGE 6 months ROLLING_CALENDAR_MONTHS; MULTI_STATEMENT_CALENDAR_MONTH true
- 9 selectable PI classifications (UNDETERMINED not selectable)
- 3 financial field mappings: Bank Statement → CASH_BALANCE; Portfolio Statement → PORTFOLIO_VALUE; Financial Statement → TOTAL_ASSETS

**Application:**
- Pure deterministic monetary evaluator: `lib/pi/monetary.ts` — no DB calls; all inputs supplied by caller
- `GET /api/cases/[id]/pi-assessment` — user-JWT only; AAL2; same-firm; all four roles may read; returns classification, evidence, evaluator result, policy config, available classifications, caller role
- `POST /api/cases/[id]/pi-classification` — ADMIN/COMPLIANCE_OFFICER only; user-JWT; AAL2; calls `fn_set_pi_case_classification`; no direct PI DML; no service-role
- PI Assessment tab: live for all cases; config-driven classification selector (from `pi_classification_config`); two-step confirmation UI; ADMIN/COMPLIANCE_OFFICER write control; RELATIONSHIP_MANAGER/VIEWER read-only; auto-refresh after classification

**Classification routing (Phase 3C-1):**
- INDIVIDUAL_SOLE, INDIVIDUAL_JOINT_NON_ASSOCIATE, INDIVIDUAL_WHOLLY_OWNED_CORP → INDIVIDUAL_PORTFOLIO route (Route A, HKD 8M)
- CORPORATE_STANDARD, CORPORATE_WHOLLY_OWNING → Route A (HKD 8M) + Route B TOTAL_ASSETS (HKD 40M)
- INSTITUTIONAL_PI → INSTITUTIONAL_REVIEW_REQUIRED (no monetary calculation)
- PARTNERSHIP, TRUST_CORPORATION, INVESTMENT_HOLDING_CORP → MANUAL_ROUTE_REQUIRED
- No classification set → CLASSIFICATION_REQUIRED

**Evidence model (fail-closed):**
- CURRENT/SUPERSEDED derived at query time; never stored; fact is CURRENT only if its `source_extraction_id` = latest extraction for `source_document_id`
- Route A: PORTFOLIO_VALUE, CASH_BALANCE, SECURITIES_VALUE; every contributing fact requires `is_qualifying = true` eligibility assessment; stale / foreign-currency / unassessed facts do not silently contribute
- Route B: TOTAL_ASSETS; no eligibility assessment required in Phase 3C-1; recency policy and FX still apply
- Stale policy: ROLLING_CALENDAR_MONTHS; evidence outside rolling window → STALE_UNDER_FIRM_POLICY
- Multi-statement policy: multiple statements must share same YYYY-MM or → MULTI_STATEMENT_MONTH_INCONSISTENCY

**Prohibited terminology:** PI APPROVED, PI PASS, QUALIFIED, COMPLIANT — never appear in result fields or labels.

**Privacy:** No financial amounts written to `audit_events` or `security_events`; `is_qualifying` excluded from audit event details.

**Acceptance results:**
- Post-Migration-012 live acceptance: **116 / 116 PASS, 0 failures**
- TypeScript: EXIT 0
- Pure monetary smoke test: 25 PASS, 0 FAIL
- Phase 3A regression: PASS; Phase 3B regression: PASS
- Synthetic end-to-end acceptance (TAML-2026-0002, CORPORATE_STANDARD, after Migration 013 bugfix): **PASS** — classification written, audit trail recorded, UI refreshed, Route A + Route B evaluated, overall INSUFFICIENT_EVIDENCE (no financial evidence loaded)

**Synthetic acceptance state (PRESERVE — not disposable):**
- Case TAML-2026-0002 (`1d1835ac-bc77-4ec7-9262-c1e02a774b46`) holds a `pi_case_classifications` record: CORPORATE_STANDARD, note "Synthetic Phase 3C-1 acceptance test — no real client data"

**Does not include:** Final PI determination, CPI assessment, PI exemption / regulatory consequences engine, suitability determination, compliance sign-off.

**Migrations:** 012, 013

---

## ✅ PHASE 3C-2 — Corporate Professional Investor Assessment Readiness

**Status: COMPLETE — Formally accepted August 2026**

CPI assessment readiness using the actual TAML Annex 3 structure. Builds on the Phase 3C-1 classification and monetary evidence foundation. Does NOT perform final CPI determination, PI approval, suitability determination, compliance approval, or regulatory sign-off. Human CPI determination remains a separate future workflow.

**Delivered:**

**Database (Migrations 014–017):**
- 7 new CPI tables: `cpi_scope_config`, `cpi_questionnaire_versions`, `cpi_assessments`, `cpi_readiness_item_config`, `cpi_readiness_responses`, `cpi_decision_makers`, `cpi_evidence_links`; all firm-scoped; AAL2 RESTRICTIVE + firm-membership PERMISSIVE RLS; no browser DML; all writes through SECURITY DEFINER RPCs only
- `pi_classification_config.cpi_status` added: `CPI_APPLICABLE`, `CPI_NOT_APPLICABLE`, `CPI_MANUAL_MAPPING_REQUIRED`; no UNDETERMINED; 9 existing classifications mapped
- 6 SECURITY DEFINER write RPCs: `fn_create_cpi_assessment`, `fn_supersede_cpi_assessment`, `fn_record_cpi_readiness_response`, `fn_manage_cpi_decision_maker`, `fn_link_cpi_evidence`, `fn_remove_cpi_evidence_link`; all enforce auth.uid(), AAL2, active profile, same-firm, ADMIN/COMPLIANCE_OFFICER role, single-BIGINT advisory lock, audit privacy
- Migration 015 bugfix: `actor_id` → `user_id` + missing `description` in all 6 RPC audit inserts
- Migration 016 bugfix: `v_existing` unassigned RECORD in `fn_manage_cpi_decision_maker` ADD_NEW path
- Migration 017 hardening: 3 partial unique indexes (`WHERE removed_at IS NULL`) + step-8b duplicate-active-link check in `fn_link_cpi_evidence`

**Application:**
- Pure CPI evaluator: `lib/pi/cpi-evaluator.ts` + `lib/pi/cpi-types.ts` — side-effect-free; no DB calls; 54/54 pure smoke tests passing
- `GET /api/cases/[id]/cpi-assessment` — user-JWT; AAL2; same-firm; all four roles read; server-derives evidence link currentness; returns full assessment detail, readiness result, available scopes, CPI classification status
- 6 write API routes (ADMIN/COMPLIANCE_OFFICER only; user-JWT; no service-role)
- CPI Assessment tab in case workspace: gated by CPI classification status; Areas A–D readiness display; Step 1C two-condition model for Area D

**Architecture:**
- Scope-specific: one active assessment per (firm, case, scope); scope snapshots preserved
- Questionnaire versioning: `TAML_ANNEX3_V1` seeded; Areas A–D implemented; Area E NOT implemented
- Readiness derived live (not stored): `NOT_EVALUABLE` → `PENDING` → `INFORMATION_INCOMPLETE` → `INFORMATION_COMPLETE`
- Area D requires both explicit compliance human action (ANSWERED) AND at least one ACTIVE_CURRENT evidence link
- Evidence source types: DOCUMENT, KYC_FACT, PI_EVIDENCE; link currentness derived server-side at GET time; soft-delete with removed_at/removed_by preserves history; duplicate active links prevented at DB and RPC level

**CPI classification mapping (TAML — production regulatory validation still required):**
- INDIVIDUAL_SOLE / INDIVIDUAL_JOINT_NON_ASSOCIATE / INSTITUTIONAL_PI → `CPI_NOT_APPLICABLE`
- CORPORATE_STANDARD / CORPORATE_WHOLLY_OWNING / PARTNERSHIP / TRUST_CORPORATION / INVESTMENT_HOLDING_CORP → `CPI_APPLICABLE`
- INDIVIDUAL_WHOLLY_OWNED_CORP → `CPI_MANUAL_MAPPING_REQUIRED`

**Acceptance results:**
- Pure CPI evaluator smoke test: **54 / 54 PASS**
- TypeScript: EXIT 0
- Live manual acceptance: all areas A–D proved end-to-end on TAML-2026-0002; INFORMATION_COMPLETE confirmed
- Phase 3C-1 / 3B / 3A regression: unaffected throughout

**Synthetic acceptance state (PRESERVE — not disposable):**
- Case TAML-2026-0002 holds an active CPI assessment (scope `SYNTHETIC_CPI_TEST_SCOPE_001`, readiness `INFORMATION_COMPLETE`, decision maker `SYNTHETIC_DM_001`, 1 active DOCUMENT evidence link, 1 removed historical duplicate)

**Prohibited terminology:** CPI PASS, CPI FAIL, PI APPROVED, QUALIFIED — never appear in result fields or labels.

**Does not include:** Final human CPI assessment / Area E, PI Exemption / Regulatory Consequences Engine, 15.3B consent, SPI qualification, Streamlining Threshold, production scope taxonomy, production legal/regulatory mapping validation.

**Future — PI Exemption / Regulatory Consequences Engine (NOT Phase 3C-2):**

Not implemented. Planned future engine that will combine PI classification + monetary result, CPI readiness status, product / market scope, 15.3B consent / procedural preconditions, SPI qualification, and Streamlining Threshold / Product Categories. Potential future statuses: ELIGIBLE, PRECONDITIONS_MISSING, AVAILABLE_TO_DISAPPLY, DISAPPLIED, NOT_AVAILABLE, STREAMLINED, MANUAL_REVIEW.

**Migrations:** 014, 015, 016, 017

---

## ✅ PHASE 3D-1 — AML Questionnaire Foundation

**Status: COMPLETE — Formally accepted August 2026**

AML questionnaire data model and write RPCs based on TAML Annex D (March 2023). Lays the structured assessment layer that Phase 3D-2 and 3D-3 build on.

**Delivered:**

**Database (Migrations 018 + 019):**
- 8 new AML tables: `aml_questionnaire_versions`, `aml_question_config`, `aml_question_sub_options`, `aml_risk_category_config`, `aml_presumptive_high_rules`, `aml_firm_rules`, `aml_assessments`, `aml_responses`; all firm-scoped; AAL2 RESTRICTIVE + firm-membership PERMISSIVE RLS; no browser DML; all writes through SECURITY DEFINER RPCs only
- TAML Annex D questionnaire version `TAML_AML_ANNEX_D_2023_03`: 19 questions (Sections A–F), 13 sub-options (Q6: 9, Q10: 2, Q11: 2), 3 risk categories, 9 presumptive-HIGH rules (Q2, Q3, Q4, Q5, Q7, Q8, Q15, Q17, Q18 → YES), Q13 zero executable HIGH rules (source anomaly — TAML Compliance direction required)
- F16 TAML firm rule `TAML-AML-F16-001`: forced response `{"yes_no": false}`, `response_origin = FIRM_RULE`, `override_allowed = false`, `ai_override_allowed = false`; auto-created at assessment creation; human write attempts raise `FIRM_RULE_VIOLATION`
- Client applicability: `CORPORATE_ONLY` = CORPORATE_PARTNERSHIP only; `INDIVIDUAL_ONLY` = INDIVIDUAL only; TRUST satisfies neither pending TAML Compliance confirmation; no physical NOT_APPLICABLE rows stored
- Response type vocabulary: `YES_NO`, `YES_NO_WITH_DETAILS`, `YES_NO_WITH_MULTI_SELECT`, `YES_NO_WITH_MULTI_SELECT_AND_OTHER`; full JSONB shape validation in RPC
- Append-only supersession model (responses and assessments); assessment_key inherited across supersessions; partial unique indexes enforce exactly one active record
- 2 SECURITY DEFINER write RPCs: `fn_create_aml_assessment`, `fn_save_aml_response`; both enforce auth.uid(), AAL2, active profile, same-firm, ADMIN/COMPLIANCE_OFFICER role, single-BIGINT advisory lock, audit privacy
- Migration 019 hotfix: three-step supersession (mark inactive → insert new → back-fill superseded_by) fixes immediate self-referencing FK violation present in both RPCs in 018

**Important hotfix history:**
- Migration 018 contained a latent FK sequencing defect: `old.superseded_by = <new UUID>` was set before the new row existed, causing `ERROR: 23503`. Migration 019 corrected both RPCs with the safe three-step sequence. Do NOT collapse this history or edit Migration 018 retrospectively.

**Acceptance results:**
- Live structural verification: **11/11 PASS**
- Initial assessment creation, F16 auto-response, F16 non-overridability, human response, response supersession, assessment supersession: all **PASS**

**Synthetic acceptance state (PRESERVE — not disposable):**
- Case TAML-2026-0002: active AML assessment `f8530287-2378-4964-8023-26e2217558aa`; prior superseded assessment `5c5931c4-001c-451a-a984-1864531ad80f`; shared `assessment_key` `d607846e-2f19-4ddd-af9e-eacfba19a848`
- Do not recreate Phase 3D-1 architecture from older conversation state

**Pre-production confirmations still required (not Phase 3D-1 technical blockers):**
1. Q13 anomaly: TAML Compliance must confirm the intended HIGH-trigger direction
2. TRUST applicability: TAML Compliance must confirm applicability of Sections C and D
3. Questionnaire currency: TAML must confirm March 2023 Annex D remains the operative version
4. Real client data prohibited until the broader production security/privacy/UAT gate passes

**Migrations:** 018, 019

---

## ✅ PHASE 3D-2 — AML SOW/SOF, Evidence and CDD Follow-up Foundation

**Status: COMPLETE — Formally accepted 2026-08-17**

Source of Wealth and Source of Funds evidence collection and CDD follow-up configuration foundation. Builds on the Phase 3D-1 questionnaire and assessment model. Does NOT implement case-level CDD completion state, human AML risk determination, screening, management approval, or compliance review — those are Phase 3D-3.

**Delivered:**

**Database (Migration 020):**
- 5 new tables: `aml_sow_entries`, `aml_sof_entries`, `aml_evidence_links`, `aml_cdd_requirement_config`, `aml_cdd_requirement_options`; all firm-scoped; AAL2 RESTRICTIVE + firm-membership PERMISSIVE RLS; no browser DML; all writes through SECURITY DEFINER RPCs only
- 4 human-write SECURITY DEFINER RPCs: `fn_save_aml_sow_entry`, `fn_save_aml_sof_entry`, `fn_link_aml_evidence`, `fn_remove_aml_evidence_link`; all enforce auth.uid(), AAL2, active profile, same-firm, ADMIN/COMPLIANCE_OFFICER role, single-BIGINT advisory lock, audit privacy
- 5 trigger-only SECURITY DEFINER validation functions (`BEFORE INSERT OR UPDATE`; `REVOKE EXECUTE FROM PUBLIC, anon, authenticated, service_role`): enforce DB-level tenant/parent consistency on all 5 tables; SOW/SOF triggers also validate `superseded_by` lineage (same firm/case/assessment/entry_key) and reject self-supersession
- SOW/SOF append-only supersession: Migration-019-safe three-step order; stable `entry_key` across versions; non-null caller-supplied key must resolve active lineage
- AML evidence links: 9 partial unique indexes prevent duplicate active links; exactly-one-anchor + exactly-one-source DB CHECK constraints; document status positive allowlist; KYC/PI evidence currentness fail-closed (Phase 3A / 3C-1 MAX version model + document_id defence-in-depth); removal rejects superseded assessments
- CDD configuration: 19 requirements seeded (H1–H10 REQUIRED/CONDITIONAL, M1–M5 REQUIRED, L1–L4 OPTIONAL); 9 nested options (H1×3, H9×3, M1×3); fail-closed seed prerequisites + 5 post-seed count assertions (all RAISE EXCEPTION); entire migration wrapped in explicit `BEGIN;` / `COMMIT;` (atomic — any error rolls back all schema changes)
- Audit payloads: metadata only (`evidence_link_id`, `assessment_id`, `anchor_type`, `source_type`); `link_purpose_code`, notes, narrative, amounts, currency all excluded; `user_id` throughout

**Acceptance results:**
- Static pre-apply audit: **109 / 109 PASS**
- Live consolidated acceptance: **23 / 23 PASS**

**Synthetic acceptance state (PRESERVE — not disposable):**
- Case TAML-2026-0002, AML assessment `f8530287-2378-4964-8023-26e2217558aa`
- SOW: `entry_key` `b2d4b1c7-e519-4768-b9ef-b9db2b205e9d`; historical row `35175d74-0c77-490f-bbb9-ff4003ab4be9`; active row `39415f13-73d8-451d-bcce-b61a2fe80b9d`; 2 versions, 1 active, 1 historical; supersession chain verified
- SOF: `entry_key` `d013e83b-1d13-41cf-94da-8efbe6ada10d`; historical row `cb72b1b2-bef4-4cd0-be0e-d1b811c03bde`; active row `55f7a365-04f5-4593-9128-e9a648bbb126`; 2 versions, 1 active, 1 historical
- Document evidence link: active re-link `e5a22b97-26ee-40d9-8759-930c510d4f1f` (original `f26513d9-b04d-48ef-b801-deb804a62fdc` soft-removed); lifecycle: link → duplicate rejection → soft removal → re-link proved
- KYC currentness: stale KYC fact (extraction v7) correctly rejected; current KYC fact `56dbca46-1cf4-47a6-9c5a-0a7355950701` (v10) linked as `819f0074-f52f-4b92-a676-bd4ba82411df`
- Historical anchor rejection: attempt to link evidence to superseded SOW `35175d74-0c77-490f-bbb9-ff4003ab4be9` rejected correctly; zero residue
- Security: AAL1 write attempt rejected; service_role EXECUTE denied; PUBLIC EXECUTE denied
- RM/VIEWER direct behavioral test: N/A — no suitable synthetic identity existed; role gate and privilege controls confirmed PASS by RPC inspection

**Pre-production confirmations still required (not Phase 3D-2 technical blockers):**
1. Q13 anomaly: TAML Compliance must confirm the intended HIGH-trigger direction (inherited from Phase 3D-1)
2. TRUST applicability: TAML Compliance must confirm applicability of Sections C and D (inherited from Phase 3D-1)
3. Questionnaire currency: TAML must confirm March 2023 Annex D remains operative (inherited from Phase 3D-1)
4. All 19 CDD requirement labels and 9 option labels must be validated by TAML Compliance before production use
5. Real client data prohibited until the broader production security/privacy/UAT gate passes

**Does not include:** Case-level CDD completion state, human AML risk determination, screening, management approval, compliance review/sign-off — all deferred to Phase 3D-3.

**Migration:** 020

---

## ✅ PHASE 3D-3 — AML Screening, Human Risk Determination, CDD Follow-up, and Responsible Officer Approval

**Status: COMPLETE — Formally accepted August 2026**

Complete AML assessment workflow: Refinitiv name-search screening, human risk determination, per-assessment CDD instantiation and follow-up, and Responsible Officer final-decision authority. Builds on the Phase 3D-1 questionnaire model and Phase 3D-2 SOW/SOF evidence and CDD configuration foundation.

**Delivered:**

**Database (Migration 021):**
- `user_role` ENUM extended with `RESPONSIBLE_OFFICER` (additive, non-transactional — `ALTER TYPE ADD VALUE IF NOT EXISTS` placed outside `BEGIN/COMMIT`)
- 9 new tables: `aml_screening_records`, `aml_screening_potential_matches`, `aml_screening_match_events`, `aml_screening_evidence_links`, `aml_risk_determinations`, `aml_cdd_requirement_instances`, `aml_cdd_requirement_events`, `aml_cdd_evidence_links`, `aml_ro_final_decisions`; all firm-scoped; AAL2 RESTRICTIVE + firm-membership PERMISSIVE RLS; no browser DML; all writes through SECURITY DEFINER RPCs only
- 12 human-write SECURITY DEFINER RPCs: `fn_save_aml_screening_record`, `fn_finalize_aml_screening_record`, `fn_record_aml_screening_match`, `fn_resolve_aml_screening_match`, `fn_link_aml_screening_evidence`, `fn_remove_aml_screening_evidence_link`, `fn_finalize_aml_risk_determination`, `fn_record_aml_cdd_requirement_action`, `fn_record_aml_cdd_option_selection`, `fn_link_aml_cdd_evidence`, `fn_remove_aml_cdd_evidence_link`, `fn_record_aml_ro_final_decision`
- 1 read-only SECURITY DEFINER STABLE RPC: `fn_get_aml_phase3d3_readiness(UUID) → JSONB`
- 9 SECURITY DEFINER trigger-only validation functions: enforce DB-level immutability, chain integrity, screening provider lock, RO decision uniqueness; no EXECUTE grant to any application role
- Refinitiv-only screening: DB CHECK constraint `provider = 'REFINITIV'`
- Human-only AML risk determination with DB-computed `presumptive_high` (advisory; human category is authoritative)
- Append/supersede model: screening records and risk determinations never deleted; full history preserved
- Potential-match lifecycle: DRAFT → FINALIZED → human CLEARED/CONFIRMED resolution
- CDD instantiation: `fn_finalize_aml_risk_determination` atomically instantiates CDD instances from Phase 3D-2 configuration; count verified at instantiation and RO gate
- CDD option state machine: per-option OPTION_SELECTED / OPTION_DESELECTED with `seq_no BIGSERIAL` + `clock_timestamp()` under advisory lock for monotonic event ordering
- Questionnaire response snapshot: `JSONB NOT NULL`; exact match required at RO approval gate (fail-closed currency check)
- RO final-decision gate: 13 sequential gates (screening, zero potential matches, no confirmed match, determination, snapshot currency, CDD count, per-type completion, CONDITIONAL CDD, OPTIONAL non-blocking, three attestations, no duplicate APPROVED)
- Assessment-first lock ordering: all 9 child mutation RPCs acquire `SELECT … FOR SHARE` on assessment before any advisory or row lock; serializes with `fn_record_aml_ro_final_decision` which holds `FOR UPDATE`
- Audit privacy: all 9 sensitive content categories excluded from all audit payloads

**Architecture decisions:**
- RESPONSIBLE_OFFICER is the sole final approver; ADMIN/COMPLIANCE_OFFICER explicitly rejected in RO decision RPC
- RETURNED_FOR_REMEDIATION requires only: active assessment + current finalized screening + current determination + RO actor; no match-clearance, no CDD, no attestation required; no automatic downstream action
- CONFIRMED_MATCH blocks RO APPROVED decision; no automatic risk assignment or regulatory action
- OPTIONAL CDD requirements do not block approval
- AI remains advisory only; human decision authority explicit throughout

**Acceptance results:**
- Static review: **PASS** — source-locked at SHA-256 `7e821268c66066ee812b1daaa08c02e9453eb59077e5a4daeda2e92aedbcfda3`
- Live combined acceptance: **33 / 33 PASS** (17 structural/security + 16 functional)
- Functional testing used synthetic data and rolled back completely — zero persistent synthetic test data

**Synthetic acceptance state:** No persistent synthetic test data — functional acceptance conducted with full self-rollback.

**Open compliance holds (not Phase 3D-3 technical blockers):**
1. Q13 HIGH-trigger direction — awaiting TAML Compliance direction
2. TRUST Section C/D questionnaire applicability — awaiting TAML Compliance direction
3. March 2023 Annex D version currency — pending TAML confirmation
4. All 19 CDD requirement labels and 9 option labels — regulatory review pending
5. Production security gate — external penetration test required before go-live

**Does not include:** Automated risk scoring, automated screening API calls, case-level AML UI, management/compliance UI workflows, external screening provider integration beyond the DB layer.

**Migration:** 021

---

## ✅ PHASE 3E-1 — Exceptions, Holds, and Multi-Role Foundation

**Status: COMPLETE / ACCEPTED — 2026-08-18**

Database foundation for the exception workflow, case hold management, and multi-effective-role model. Does not include application code, API routes, or UI — those are Phase 3E-2 onwards.

**Delivered:**

**Database (Migration 022):**
- 4 new tables: `profile_additional_roles`, `case_exceptions`, `case_exception_events`, `case_holds`; all firm-scoped; AAL2 RESTRICTIVE + firm-membership PERMISSIVE RLS; no browser DML; all writes through SECURITY DEFINER RPCs only
- 8 authenticated human-write SECURITY DEFINER RPCs: `fn_grant_profile_additional_role`, `fn_revoke_profile_additional_role`, `fn_raise_case_exception`, `fn_add_case_exception_note`, `fn_resolve_case_exception`, `fn_reopen_case_exception`, `fn_place_case_on_hold`, `fn_release_case_hold`; all enforce auth.uid(), AAL2, active profile, same-firm, ADMIN-only or ADMIN/COMPLIANCE_OFFICER role gate, advisory lock, audit privacy
- 1 internal effective-role helper: `fn_profile_has_effective_role(UUID, UUID, user_role) → BOOLEAN`; SECURITY DEFINER; REVOKE EXECUTE from all application principals; callable only from within other SECURITY DEFINER functions
- 7 SECURITY DEFINER trigger-only validation functions (no EXECUTE grant to any application role): `fn_trg_validate_profile_additional_role`, `fn_trg_prevent_role_duplication_on_primary_change`, `fn_trg_validate_case_exception`, `fn_trg_validate_case_exception_event`, `fn_trg_validate_case_hold`, `fn_trg_enforce_hold_on_case_status`, `fn_trg_block_aml_approval_while_held`
- `fn_record_aml_ro_final_decision` replaced via CREATE OR REPLACE to use `fn_profile_has_effective_role` for role authorization, extending it to honour additional effective roles
- All tables: 8 RLS policies (4 tables × 2: AAL2 RESTRICTIVE + same-firm PERMISSIVE), 14 indexes (7 composite, 3 partial unique covering active-grant, active-exception, and active-hold uniqueness)

**Effective multi-role model:**
- TAML supports multiple effective roles for one person: a primary role plus active additional roles granted by an ADMIN
- A small-firm user may act as both COMPLIANCE_OFFICER and RESPONSIBLE_OFFICER simultaneously
- Each workflow action remains separately attributed to the role/capacity in which it was performed
- The Responsible Officer retains exclusive final-decision authority
- Role grant and revoke histories are append-only and immutable

**Exception lifecycle:**
- Exceptions are raised (OPEN), may accumulate notes (append-only), resolved (RESOLVED), and reopened (OPEN); each transition is a SECURITY DEFINER RPC with full audit trail
- Duplicate-source prevention: only one OPEN non-MANUAL exception per source per case; `fn_reopen_case_exception` explicitly rejects reopen when a conflicting OPEN non-MANUAL source exists

**Case hold mechanics:**
- `fn_place_case_on_hold` blocks APPROVED on the AML RO final-decision gate while any hold is active
- `fn_release_case_hold` lifts the hold and restores the approval path
- `RETURNED_FOR_REMEDIATION` remains available while held and causes no automatic downstream action

**Privilege hardening:**
- Direct authenticated/service-role UPDATE access to `public.profiles` is revoked (`REVOKE UPDATE ON TABLE public.profiles FROM PUBLIC, anon, authenticated, service_role`); the legacy Migration 001 own-profile UPDATE RLS policy remains present but is inert; future profile-edit operations must use a dedicated narrow RPC
- `service_role` bypassing RLS does not override the missing table-level UPDATE privilege

**Audit privacy:**
- Sensitive exception notes, hold reasons, screening and risk narratives, and RO remarks remain excluded from all audit payloads; only identifiers and generic metadata are recorded

**Advisory-lock and concurrency protections:**
- `CASE_HOLD:<firm_id>:<case_id>` advisory lock in the AML approval gate prevents hold-placement/approval races
- `PROFILE_EFFECTIVE_ROLE:<firm_id>:<profile_id>` advisory lock in all role grant/revoke paths (RPC and trigger); lock acquired before target-profile read (no FOR UPDATE row lock) in all INSERT paths
- `CASE_EXCEPTION:<firm_id>:<case_id>` case-level advisory lock in `fn_reopen_case_exception`
- All trigger functions that fire on UPDATE and DELETE unconditionally reject mutations to released or revoked records

**No seed data.** Migration 022 creates no test data and contains no `INSERT` for business records.

**Acceptance results:**
- Static acceptance: **115 / 115 PASS** (Sections A–R including all R1–R7 repairs)
- Live structural/security acceptance: **28 / 28 PASS**
- Live rollback-only functional acceptance: **27 / 27 PASS** (checks 1–27; check 999 absent; all fixture data rolled back; no residual synthetic data)
- Source-locked SHA-256: `b04c7c9dc116c13b9400a2ed984f30de7a7f7d28e9b3933c58b829e91ec3e119`
- Migrations 001–022 are now accepted and immutable
- TypeScript: EXIT 0

**Open compliance holds (unchanged from Phase 3D-3):**
1. Q13 HIGH-trigger direction — awaiting TAML Compliance direction
2. TRUST Section C/D questionnaire applicability — awaiting TAML Compliance direction
3. March 2023 Annex D version currency — pending TAML confirmation
4. All 19 CDD requirement labels and 9 option labels — regulatory review pending
5. Production security gate — external penetration test required before go-live

**Migration:** 022

---

## 🟡 PHASE 3E-2 — Application/API/UI Integration

**Status: IMPLEMENTED LOCALLY — LIVE ACCEPTANCE NOT YET AUTHORIZED**

### Task #18 — Harness Safety Repair

Task #18 R3.2 is implemented and applied to local `main`. External actual-file review passed, and final local validation passed.

**Technical Task #18 main commit:** `5be3fd2`
**Approved technical scope:** 19 paths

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
- Canonical identity established by repository provenance review:
  `supabase/migrations/023_phase3e2_case_mutation_hardening.sql`
- Canonical SHA-256:
  `810901d484b10431664f60146a61c0b9f5eb053f703d74245618edb07baebf46`
- The root `023_phase3e2_case_mutation_hardening.sql.txt` is a superseded,
  non-canonical draft and must not be used for preflight or application.
- Migration 024: **ABSENT**

**Migration 023 identity blocker:** RESOLVED. This resolves file identity only;
final acceptance-readiness review is still required. No controlled live
preflight is authorized. Task #20 and Task #21 live gates remain POST-023,
the future rollback probe primitive requires a later separately reviewed
migration, and Migration 024 has not been created.

**Live acceptance limitations:**
- `tx=rollback` support remains unverified live
- Cleanup ownership/catalog predicates remain unverified live
- Actual Lane 2 audit/security observations remain unverified live
- Actual Supabase Auth/MFA service behavior remains unexecuted

**Task #20:** NOT APPROVED / NOT EXECUTED
**Task #21:** NOT APPROVED / NOT EXECUTED

The separate Replit post-merge operational checkpoint (`87e3d16`) modifies `.replit`, adds `scripts/post-merge.sh`, runs `npm ci --ignore-scripts --no-audit --no-fund`, and runs `npm run build`. It is not part of Task #18's externally reviewed 19-path technical scope.

---

## 🔲 PHASE 3F — Forms Engine / Form Population

**Status: FUTURE**

Populates client-specific regulatory and internal forms from the canonical KYC evidence layer.

**Planned scope (not yet designed):**
- Map `kyc_evidence_facts` canonical keys to form field identifiers
- Support multiple form templates per firm (different clients have different forms)
- Individual Subscription Agreement, Corporate Subscription Agreement, PI Declaration, AML Questionnaire — configurable per client firm
- Form output: pre-populated PDF or structured data for human review and wet/e-signature
- Architecture allows another financial institution to use entirely different internal forms without rewriting the core KYC/AML engine

---

## 🔲 PHASE 4 — Approval Workflow / Maker-Checker / Compliance Signoff

**Status: FUTURE**

Multi-level human approval workflow for completed case assessments.

**Planned scope (not yet designed):**
- Maker-checker: separate submission and approval roles
- Compliance officer signoff gate
- Authorised approver final approval
- Approval delegation and escalation
- Audit trail for every approval decision
- Rejection with reasons and resubmission path
- No automated approval — human judgment is final at every stage

---

## 🔲 PHASE 5 — AI Assistance / Reasoning Layer

**Status: FUTURE**

AI-assisted analysis and recommendations, with human judgment remaining final.

**Planned scope (not yet designed):**
- Document classification assistance
- Field extraction quality review
- Consistency and plausibility checks
- AML risk flag suggestions
- Evidence gap identification
- AI output is advisory only: every AI suggestion must be reviewed and confirmed by a human reviewer before it is recorded as a decision
- No automated KYC or AML decisions; no autonomous approval

---

## 🔲 PHASE 6 — External Integrations

**Status: FUTURE**

Connections to external data providers and screening services.

**Planned scope (not yet designed):**
- Sanctions screening (e.g. UN, OFAC, HK MAS lists)
- PEP (Politically Exposed Person) screening
- Adverse media screening
- Company registry / corporate data providers
- CRM / fund administration / custodian integrations (where appropriate and scoped)
- All external data ingested as structured evidence; reviewed by human before any action

---

## 🔲 PHASE 7 — Client-Specific Configuration / Templates & Rules

**Status: FUTURE**

Full per-client firm configurability of rules, templates, workflows, and document taxonomies.

**Planned scope (not yet designed):**
- Firm-specific KYC completeness rules
- Firm-specific AML risk matrices
- Firm-specific form templates
- Firm-specific document type taxonomies
- Firm-specific approval workflow configuration
- Admin UI for configuration management
- Enables onboarding of a second or third licensed firm without platform rebuild

---

## 🔲 PHASE 8 — Reporting / Exports / Management Dashboards

**Status: FUTURE**

Operational reporting and management visibility.

**Planned scope (not yet designed):**
- Case pipeline dashboard (by status, by reviewer, by fund)
- Evidence completeness reporting
- AML risk distribution reporting
- Compliance throughput metrics
- Regulatory export formats (where applicable)
- Audit log exports for external review

---

## 🔲 PHASE 9 — Production Security Hardening

**Status: FUTURE**

Comprehensive production security controls required before real client data may be processed.

**Planned scope (not yet designed):**
- Malware scanning and quarantine for all uploaded documents (current magic-byte check is insufficient)
- Persistent distributed idempotency for upload and finalization flows (current in-DB consumed flag is adequate for single-region dev)
- Production secrets management and key rotation policies
- Application and infrastructure monitoring / alerting
- Backup and recovery — validated restore procedures
- Incident response plan
- Penetration testing and security review by independent party
- Privacy controls: data minimisation, access logging, PII handling procedures
- Data retention policy and deletion procedures
- Operational controls: access provisioning / deprovisioning, audit log review cadence

**Note:** Phase 9 is a prerequisite for real-client-data readiness, even if some Phase 10 activities run in parallel.

---

## 🔲 PHASE 10 — UAT / Deployment / Production Readiness

**Status: FUTURE**

Formal acceptance testing, compliance signoff, and production deployment gate.

**Planned scope (not yet designed):**
- Synthetic UAT: structured test scenarios with real platform workflows using synthetic data
- Controlled pilot: limited real-case onboarding under supervision, before full rollout
- Security signoff: confirmation from security review (Phase 9) that production controls are adequate
- Compliance signoff: confirmation from compliance officer that workflows and evidence standards meet regulatory requirements
- **Real-client-data readiness gate:** formal confirmation that all of the above are satisfied before any real client PII may be processed in the system
- Production deployment: Replit or appropriate cloud production environment
- Operational handover: runbooks, support procedures, escalation paths

---

## Invariants That Apply Across All Phases

These constraints must be respected in every future phase:

1. **Evidence ≠ KYC approval** — `kyc_evidence_facts` records document content; it does not record regulatory satisfaction
2. **Human judgment is final** — no automated KYC, AML, PI, or approval decisions; AI remains advisory
3. **Tenant isolation is absolute** — no cross-firm data leakage in any configuration
4. **Applied migrations are immutable** — new schema changes use the next migration number
5. **No real client PII** until Phase 10 real-data readiness gate is formally passed
6. **Service-role credential never reaches the browser** — all service-role operations are server-side only
7. **AAL2 enforcement must not be weakened** — mandatory TOTP MFA and RESTRICTIVE RLS policies are non-negotiable
8. **Audit and security logs are append-only** — no UPDATE or DELETE on `audit_events` or `security_events` for any role

---

*End of DEVELOPMENT_ROADMAP.md*
