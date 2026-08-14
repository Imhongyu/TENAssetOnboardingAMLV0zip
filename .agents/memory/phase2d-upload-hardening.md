---
name: Phase 2D upload hardening
description: Five upload-validation gaps fixed in Batch 1; migration 009 for REPLAY_ATTEMPT; key architectural findings about privilege boundaries.
---

## Rule: Extension-vs-MIME check is dual-layer (prepare-upload + finalize)
- `validateUploadRequest()` rejects mismatched pairs using `MIME_TO_EXTENSIONS` map.
- `checkExtensionMimeConsistency()` is re-called in finalize (step 9a) as defence-in-depth, before any Storage download.
- Both use `MIME_TO_EXTENSIONS` in `lib/documents/validate.ts` as the single source of truth.

**Why:** A malicious caller can bypass prepare-upload and directly manipulate a DB intent. Finalize must be independently authoritative.

## Rule: sanitizeFilename extracts extension before sanitizing stem
- Extension is extracted from raw filename using `getExtension()` (lastIndexOf).
- Only `.pdf`, `.jpg`, `.jpeg`, `.png` are preserved (from `MIME_TO_EXTENSIONS` values).
- Stem is sanitized; then stem is truncated to `200 - ext.length` chars; then extension is re-appended.
- Total length ≤ 200 guaranteed; extension never lost to truncation.

**Why:** Old `slice(0, 200)` on the full filename silently dropped the extension for >200-char inputs.

## Rule: REPLAY_ATTEMPT requires migration 009
- `v_allowed_reason_codes` in `fn_log_security_event` (migration 006 state) does NOT include `REPLAY_ATTEMPT`.
- Without migration 009, unknown codes are silently stored as `UNKNOWN` — not an error but misleading.
- Migration 009 = `CREATE OR REPLACE FUNCTION` adding `'REPLAY_ATTEMPT'` to the array; all other logic verbatim from migration 006.

**How to apply:** Run `supabase/migrations/009_add_replay_attempt_reason.sql` in Supabase SQL Editor after migrations 001–008.

## Rule: document_upload_intents is INSERT-only for service_role (no UPDATE/DELETE)
- Confirmed by Phase 2C probe: service_role INSERT succeeds, UPDATE and DELETE return `permission denied`.
- This is an intentional security control — prevents even the trusted server from patching stored intent values.
- Means test scripts cannot patch `expires_at` to the past; INTENT_EXPIRED live DB tests must use code analysis.
- `fn_finalize_document_upload` (SECURITY DEFINER / postgres owner) has UPDATE for `consumed_at` only.

## Rule: security_events SELECT blocked for service_role (RLS: ADMIN users only)
- `admin.from('security_events').select(...)` returns no rows for the service_role client.
- Test scripts must use `fn_log_security_event` RPC success (no exception) as the authoritative whitelist proof.
- To read stored events: use Supabase SQL Editor or an ADMIN-role user session.

## Privilege boundary summary (document tables, service_role)
| Table | INSERT | SELECT | UPDATE | DELETE |
|---|---|---|---|---|
| document_upload_intents | ✓ (via trigger) | ✓ | ✗ | ✗ |
| documents | ✗ (via fn_finalize) | ✓ | ✗ | ✗ |
| security_events | ✗ (via fn_log) | ✗ | ✗ | ✗ |
