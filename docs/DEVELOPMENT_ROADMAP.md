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

## 🔜 PHASE 3C — Professional Investor Assessment Engine

**Status: NEXT — Not yet started**

Structured assessment of whether a client meets the Professional Investor threshold under applicable regulations (Hong Kong SFO / SFC requirements).

**Planned scope (not yet designed):**
- Individual PI assessment: portfolio value threshold check
- Corporate / Institutional PI assessment: assets threshold check
- TAML-specific rule context: licensed corporation holding cash or assets (expected answer: NO for TAML)
- Rules engine reads from `kyc_evidence_facts`; does not re-read raw documents
- Result is a structured assessment output — NOT an automatic KYC approval
- Configurable per firm: different thresholds and rules for future clients

---

## 🔲 PHASE 3D — AML / Risk Assessment Engine

**Status: FUTURE**

Structured AML risk assessment for each client and subscription, reading from the canonical KYC evidence layer.

**Planned scope (not yet designed):**
- Source of Wealth (SOW) assessment
- Source of Funds (SOF) assessment
- Geographic risk scoring (country of residence, nationality, fund domicile)
- Occupation / business risk classification
- Client risk rating (overall)
- Product risk (fund type, subscription amount reasonableness)
- Transaction reasonableness relative to declared SOW / SOF
- Risk rating output: Low / Medium / High / Unacceptable
- Rules engine is firm-configurable; different clients may have different risk matrices
- Human reviewer sees structured risk factors, not an automatic pass/fail
- AML Section F Q16 TAML firm-specific context to be incorporated when AML engine is designed (do not implement now)

---

## 🔲 PHASE 3E — Exceptions / Missing Information / Compliance Review

**Status: FUTURE**

Workflow for tracking outstanding items, requesting additional documents or information, and managing the compliance review queue.

**Planned scope (not yet designed):**
- Missing document / missing evidence tracking
- Exception raising and resolution log
- Reviewer notes and follow-up actions
- Case hold management
- Integration with completeness engine (Phase 3B) output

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
