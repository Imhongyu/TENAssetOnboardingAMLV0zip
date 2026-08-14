---
name: Phase 2B post-migration integration bugs
description: Four bugs found and fixed after migrations 006+007 were applied; patterns to avoid in future work.
---

# Phase 2B post-migration integration bugs

**Why:** All four bugs were invisible before live testing — they only manifested when the full stack (UI → API → DB function) ran end-to-end with a real document.

## Bug 1 — Supabase RPC double-serialization of JSONB array

**Symptom:** `fn_record_extraction` inserted extraction rows but zero field rows (field_count = 0 for all versions).

**Root cause:** `process/route.ts` passed `p_fields: JSON.stringify(fieldsJson)`. The Supabase `.rpc()` client serializes all params as JSON automatically. Double-serialization produced a JSONB string (jsonb_typeof = 'string') instead of a JSONB array. The guard `jsonb_typeof(p_fields) = 'array'` in `fn_record_extraction` evaluated FALSE → INSERT skipped silently.

**Fix:** Pass `p_fields: fieldsJson` (plain JS array). The client serializes it correctly as a JSON array.

**How to apply:** Any Supabase `.rpc()` call with a JSONB parameter: pass the JS object/array directly, never `JSON.stringify()` it first.

## Bug 2 — Review button calling the process endpoint

**Symptom:** Clicking "Review" (to expand the extraction panel) created a new extraction version in the DB instead of just expanding the UI.

**Root cause:** The single button in `LiveDocuments.tsx` served three states (Process/Review/Hide) but the onClick handler had only two branches — Hide (isSelected) and everything-else → `handleProcess()`. When `ex` existed and `isSelected` was false, "Review" fell through to `handleProcess`.

**Fix:** Three explicit ordered branches: `if (isSelected) → collapse`, `if (ex) → expand (setSelectedDocId only)`, `else → handleProcess`.

**How to apply:** Any button that toggles between display-only and write actions must have an explicit guard for the display-only state before the write path.

## Bug 3 — "VERIFIED" label misrepresenting partial review outcomes

**Symptom:** A document with one CONFIRMED, one CORRECTED, one REJECTED, one NOT_APPLICABLE field showed a green "VERIFIED" label — implying all values were accepted.

**Root cause:** `extractionLabel()` in `LiveDocuments.tsx` returned 'VERIFIED' when `pending === 0`, with no regard for the distribution of non-pending statuses.

**Fix:** Changed the return string to 'REVIEW COMPLETE' and updated the style switch. UI-only change; DB `extraction_status` remains 'EXTRACTED'.

## Bug 4 — NOT_APPLICABLE misclassified as DOCUMENT_FIELD_REJECTED in audit_events

**Symptom:** Selecting NOT_APPLICABLE wrote `event_type = 'DOCUMENT_FIELD_REJECTED'` to `audit_events`.

**Root cause:** Copy-paste error in `fn_verify_extracted_field` (migration 006): `WHEN 'NOT_APPLICABLE' THEN 'DOCUMENT_FIELD_REJECTED'` — same string as the REJECTED arm and the ELSE fallback.

**Fix:** Migration 007 (`CREATE OR REPLACE FUNCTION`) changes only that one CASE arm to `'DOCUMENT_FIELD_NOT_APPLICABLE'`. Historical misclassified rows are preserved (audit tables are append-only).

**Note:** `audit_events.event_type` is TEXT NOT NULL with no CHECK constraint — no enum or schema change needed.
