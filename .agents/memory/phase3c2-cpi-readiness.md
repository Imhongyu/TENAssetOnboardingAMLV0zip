---
name: Phase 3C-2 CPI Readiness architecture
description: Key bugs, design constraints, and vocabulary for the CPI Assessment Readiness layer (migration 014).
---

## Document status vocabulary (actual, from migrations 005/006)
Statuses in `public.documents.status`: 'Uploaded', 'Processing', 'Verified', 'Rejected'
- ACTIVE_CURRENT for CPI evidence: status IN ('Uploaded', 'Processing', 'Verified')
- SOURCE_UNAVAILABLE: status = 'Rejected'
There is NO 'PROCESSED' status. 'Uploaded' is the default post-upload state and remains even after extraction.

## Evaluator design constraints (cpi-evaluator.ts)

**Bug 1 — EVIDENCE_REFERENCE completeness must NOT gate on hasResponse.**
EVIDENCE_REFERENCE items never have an ANSWERED response row. The evaluator must check `currentLinksByItemId` directly, not inside a `hasResponse` branch. Original code had `isComplete = hasActiveCurrentEvidence` inside `else if (hasResponse)` — this always returned false. Fixed pattern:
```typescript
if (item.response_type === 'EVIDENCE_REFERENCE') {
  isComplete = hasActiveCurrentEvidence;
} else if (hasResponse) {
  isComplete = true;
}
```

**Bug 2 — DM completeness must use pre-computed field, not re-run check.**
The API route enriches CpiDecisionMaker objects with `information_complete: boolean` via `isDecisionMakerInformationComplete()`. The evaluator must trust `dm.information_complete` — never call `isDecisionMakerInformationComplete(dm)` inside the evaluator. If it re-runs, the fixture's `information_complete: false` override is ignored.

## Area B architecture
Area B decision makers are stored in `cpi_decision_makers`, not in `cpi_readiness_item_config`. The evaluator handles Area B separately — no config item row for Area B in the database. The incomplete list uses the synthetic code `'AREA_B_DECISION_MAKERS'` when Area B is incomplete.

## EVIDENCE_REFERENCE response model
EVIDENCE_REFERENCE items do NOT use fn_record_cpi_readiness_response for normal completion. Completeness is derived from active `cpi_evidence_links` with `link_state = 'ACTIVE_CURRENT'`. If someone passes `response_value = NULL` with `response_status = ANSWERED`, the RPC will reject it. The response route is not called for EVIDENCE_REFERENCE items in normal workflow.

## Seed structure (migration 014)
7 Area A items (3 unconditional, 3 conditional on AREA_A_EXTERNAL_TEAM=YES, 1 unconditional), 1 Area C, 1 Area D = 9 total.
Area B has no config items.
The DO block seeds TAML_ANNEX3_V1 questionnaire version and all items in one transaction. ON CONFLICT DO NOTHING makes it idempotent.

## CPI status mapping (pi_classification_config.cpi_status)
CPI_APPLICABLE: CORPORATE_STANDARD, CORPORATE_WHOLLY_OWNING, PARTNERSHIP, TRUST_CORPORATION, INVESTMENT_HOLDING_CORP
CPI_NOT_APPLICABLE: INDIVIDUAL_SOLE, INDIVIDUAL_JOINT_NON_ASSOCIATE, INSTITUTIONAL_PI
CPI_MANUAL_MAPPING_REQUIRED: INDIVIDUAL_WHOLLY_OWNED_CORP (pending TAML/legal confirmation)

**Why:** INDIVIDUAL_WHOLLY_OWNED_CORP qualifies PI through individual ownership route — regulatory ambiguity on CPI applicability. Do NOT change until TAML legal confirms.

## Smoke test runner
`npx ts-node` does not work with this project's TypeScript version (Node v24 incompatibility).
Use `npx tsx scripts/smoke-test-cpi-readiness.ts` instead.
