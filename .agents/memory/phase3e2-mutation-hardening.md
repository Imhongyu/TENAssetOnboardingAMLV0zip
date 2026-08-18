---
name: Phase 3E-2 Case Mutation Hardening
description: Security decisions, RPC design, and invariants for Migration 023 case write hardening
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
- Diff artifact: `phase3e2_R4_full_review.diff.txt` (8109 lines, SHA-256 `be388ee4…`). R4 commit: `550fd8e`.
