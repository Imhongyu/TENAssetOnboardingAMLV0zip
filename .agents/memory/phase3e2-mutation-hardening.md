---
name: Phase 3E-2 Case Mutation Hardening
description: Security decisions, RPC design, and invariants for Migration 023 case write hardening through R6.
---

# Phase 3E-2 — Case Mutation Hardening

## Core principle
All writes to `public.cases` go through three SECURITY DEFINER RPCs. Direct INSERT/UPDATE/DELETE
was REVOKED from PUBLIC, anon, authenticated, service_role in Migration 023.

## Three new RPCs (Migration 023)
- `fn_create_case(...)` — status fixed to 'Draft'; firm_id and created_by from profile; case_number from BEFORE INSERT trigger (Migration 001)
- `fn_update_case_details(UUID, JSONB)` — allowlisted patch; no status field; internal_note is SENSITIVE (not audited)
- `fn_transition_case_workflow_status(UUID, case_status)` — only: Draft, In Progress, Compliance Review, Ready for Approval; On Hold → fn_place_case_on_hold; Approved → fn_record_aml_ro_final_decision; Rejected → deferred

## Role routing
- CO > ADMIN > RM for case creates/updates/workflow
- RO (effective or primary) gets read-only access only (kyc, evidence, pi, cpi, audit, aml-readiness)
- RM cannot set Ready for Approval
- VIEWER and standalone RO may not execute generic workflow transitions

## Effective-role helper
`lib/auth/effective-role.ts` — `resolveActorContext()` returns `{ primaryRole, additionalRoles, effectiveRoles }`.
Never uses service_role. AAL2 verified before fetching additional roles.

## Read-route RO addition
RESPONSIBLE_OFFICER added to PERMITTED_ROLES in: kyc-completeness, kyc-evidence, pi-assessment, cpi-assessment.
audit/route.ts and cases/[id]/route.ts also accept RO (all authenticated AAL2 users via RLS).

## New API routes added
- POST /api/cases/[id]/workflow-status — fn_transition_case_workflow_status
- GET/POST /api/cases/[id]/exceptions — fn_create_case_exception; POST requires confirmed:true
- POST /api/cases/[id]/exceptions/[id]/events|resolve|reopen
- GET/POST /api/cases/[id]/hold — fn_place_case_on_hold
- POST /api/cases/[id]/hold/release — fn_release_case_hold
- GET /api/compliance-review — live queue from case_exceptions + case_holds; RM filtered to assigned
- GET /api/cases/[id]/aml-readiness — finds current aml_assessment then calls fn_get_aml_phase3d3_readiness
- GET/POST /api/admin/profiles/[id]/additional-roles — fn_grant_additional_role
- DELETE /api/admin/profiles/[id]/additional-roles/[role] — fn_revoke_additional_role

## Invariants (enforced by both DB and application layer)
- status cannot appear in PATCH /api/cases/[id] body (rejected with 400 + redirect)
- On Hold, Approved, Rejected cannot be set via /workflow-status (rejected with 400)
- Exception creation: confirmed:true must be explicit; two-step UI enforces human confirmation
- internal_note, resolution_rationale, hold_reason are SENSITIVE — never echoed in error bodies or logs

**Why:** The legacy GRANT INSERT, UPDATE on cases TO authenticated (Migration 001) allowed any
authenticated user to bypass all application-layer controls. Migration 023 closes this bypass
permanently. The RESTRICTIVE AAL2 RLS policy adds a DB-level AAL2 gate independent of application code.

## R4 repair summary (static check now 199/199)
- 7 route console.error calls sanitized: no raw `.message` (structured `{ code }` / `{ name }` only).
- 5 PI/CPI write routes converted from primary-role `WRITE_ROLES` to `resolveActorContext` + `requireEffectiveRole(ADMIN, CO)`.
- `Overview.tsx`: `handleHoldStateChange` useCallback re-fetches case; `isTerminalOrHold` derived; Change button hidden when On Hold/Approved/Rejected; useEffect closes workflow panel on terminal transition; `onHoldStateChange` passed to LiveHoldPanel.
- `LiveExceptions.tsx`: `+ New Exception` button and create panel both gated behind `canWriteException`.

## R5 repair summary (static check now 209/209)
- `rpcErrResponse` in lib/api/errors.ts no longer logs rawMessage; logs only `{ rpcName, code }`.
- `handleCreate()` in LiveExceptions.tsx gets fail-closed `if (!canWriteException) return` guard.
- `can_write: boolean` added to PiAssessmentResponse and CpiAssessmentListResponse; both GET routes derive from effectiveRoles.
- PIAssessment.tsx uses `data.can_write`; CPIAssessment.tsx renamed prop `callerRole → canWrite`.

## R6 repair summary (static check now 246/246)
Five accepted PI/CPI write RPCs (Migrations 012, 014, 016, 017) authorized using primary role only.
Users with ADMIN/CO as additional role were accepted at the app layer but rejected at the DB layer.

**Fix:** In Migration 023, before COMMIT, added CREATE OR REPLACE FUNCTION for all five RPCs,
copied verbatim from their latest accepted definitions with only the role check replaced by calls to
`public.fn_profile_has_effective_role` (Migration 022 SECTION 7). Each function followed by its
original REVOKE/GRANT pair (FROM PUBLIC, anon, service_role; TO authenticated).

Five functions amended:
- `fn_set_pi_case_classification` (source: Migration 012)
- `fn_record_cpi_readiness_response` (source: Migration 014)
- `fn_manage_cpi_decision_maker` (source: Migration 016)
- `fn_link_cpi_evidence` (source: Migration 017)
- `fn_remove_cpi_evidence_link` (source: Migration 014)

**Checker quirk:** `revokeSlice` window for fn_manage_cpi_decision_maker must be ≥600 chars because
its signature is very long (~120 chars) and the GRANT line follows the REVOKE line closely.
Window set to 600 in `extractSqlFnBlock` REVOKE/GRANT check.

Migration 023 final state: 1630 lines, 72278 bytes, SHA-256 = 5fefb2a1b932b7d2d921da533a089481ff41e7c31dc806abe1511a4498e6edf5.
Static checker: 246/246 checks pass.
Diff artifact: `phase3e2_R6_full_review.diff.txt` (1962 lines, SHA-256 `34fbee2c…`).
