---
name: Phase 2 — Secure Document Storage Architecture
description: Upload flow, trust boundary, API routes, and migration for the secure document layer.
---

## Upload trust boundary
Browser → POST /api/documents/prepare-upload (validate auth+AAL2+firm+case+MIME/size) → signed upload URL from admin client → browser PUTs directly to Supabase Storage → POST /api/documents/finalize (re-validates, reconstructs path server-side, inserts row, logs DOCUMENT_UPLOADED). No 10MB proxy through Next.js.

## Storage path
`{firm_id}/{case_id}/{document_id}/{sanitized_filename}` — server-generated, never browser-supplied. `sanitizeFilename()` is in `lib/documents/validate.ts`.

## fn_log_security_event signature unchanged
Still 5 params (UUID, UUID, TEXT, UUID, JSONB). document_id goes in p_metadata->>'document_id'. resource_id in security_events is set to COALESCE(metadata->>'document_id', case_id::TEXT) for DOCUMENT_* events.

## New event types
DOCUMENT_UPLOADED, DOCUMENT_VIEWED, DOCUMENT_DOWNLOADED, DOCUMENT_UPLOAD_REJECTED — added to both logger.ts SecurityEventType union and fn_log_security_event whitelist in migration 005.

## Migration 005
supabase/migrations/005_secure_documents.sql — creates public.documents, RLS, document audit trigger (fn_audit_document_created → writes DOCUMENT_CREATED to audit_events), extends fn_log_security_event, storage.objects RLS policies. NOT auto-applied.

**Why:** Document_id in metadata keeps fn_log_security_event signature stable (no new overloads to grant). SECURITY DEFINER trigger for audit keeps writes immutable.
