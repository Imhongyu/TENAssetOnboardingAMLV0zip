---
name: Phase 2B — Document Extraction & Human Verification
description: Architecture decisions, privacy rules, and implementation notes for the Phase 2B extraction pipeline.
---

## What was built
- `lib/documents/extract.ts` — `extractFromBuffer(buffer, mimeType)` using pdf-parse; returns ExtractionResult (status/pageCount/characterCount/extractedText/failureCode)
- `lib/documents/fields.ts` — `extractCandidateFields(text, documentType)` rule-based regex; confidence scale: LABELED=0.85, CONTEXT=0.65, LOOSE=0.45
- `app/api/documents/[id]/process/route.ts` — POST; roles: ADMIN/CO/RM; calls extract→fields→fn_record_extraction→logSecurityEvent
- `app/api/documents/[id]/extractions/route.ts` — GET; returns latest extraction (no extracted_text) + fields; user SSR client (RLS enforced)
- `app/api/documents/fields/[fieldId]/verify/route.ts` — POST; roles: ADMIN/CO only; calls fn_verify_extracted_field
- `supabase/migrations/006_document_extraction.sql` — full migration; **NOT APPLIED** — user must run manually
- `components/case-workspace/tabs/LiveDocuments.tsx` — updated with Process button, extraction status column, expandable verification table

## Privacy rules (critical)
- `extracted_text` stored DB-side ONLY — never in API responses, audit_events, security_events, or console.log
- `candidate_value` / `verified_value` never in audit_events or security_events
- Source snippets capped at 150 chars (enforced in fields.ts) and 200 chars (enforced in fn_record_extraction)

## DB function design
- `fn_record_extraction`: SECURITY DEFINER; advisory lock on document_id for version serialisation; returns `{extraction_id, version}` only
- `fn_verify_extracted_field`: SECURITY DEFINER; firm validation inside fn; returns updated field JSONB
- Both: REVOKE ALL from all roles; GRANT EXECUTE to service_role only
- `fn_log_security_event`: extended with DOCUMENT_PROCESSING_COMPLETED + DOCUMENT_PROCESSING_FAILED; validates extraction_id against document_extractions table

## New security event types (added to logger.ts)
- `DOCUMENT_PROCESSING_COMPLETED` — success=true; metadata: {document_id, extraction_id, extraction_status}
- `DOCUMENT_PROCESSING_FAILED` — success=false; metadata: {document_id, extraction_id, failure_code}

## pdf-parse import quirk
**Why:** pdf-parse index.js has a test-runner side-effect on first import. Use `require('pdf-parse')` directly (not the lib path) — in Next.js 16 + Turbopack environment, the direct require works cleanly.

## Process flow summary
POST /process → auth+AAL2+role → admin client downloads object → extractFromBuffer → extractCandidateFields (if EXTRACTED) → fn_record_extraction RPC → re-fetch extractions endpoint (to get DB-assigned field IDs) → return to client

## Re-processing
Each call to /process creates a new extraction version (monotonically increasing). Prior versions are preserved. The UI shows "Reprocess" button in the extraction panel.

## UI state
LiveDocuments uses `selectedDocId` state to show/hide the extraction panel below the selected doc's row. Process button double-serves as "Process" (no extraction) and "Review" (has extraction). "Hide" collapses the panel.
