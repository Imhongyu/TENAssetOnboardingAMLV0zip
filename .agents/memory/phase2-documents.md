---
name: Phase 2 — Secure Document Storage Architecture
description: Upload flow, DB intent table, server-side validation, migration 005 final structure.
---

## Upload flow (final hardened form)
Browser → POST prepare-upload (auth+AAL2+role+case+MIME/size) → INSERT document_upload_intents (admin client) → signed upload URL → browser PUT to Storage → POST finalize({ documentId } only) → server loads intent by documentId → re-validates user/firm/AAL2/role/case/expiry/consumed_at → downloads object → magic bytes → server SHA-256 → admin client INSERT public.documents → mark intent consumed → DOCUMENT_UPLOADED logged.

## Intent table design (Option B — DB-backed, not HMAC)
public.document_upload_intents: document_id (UNIQUE), firm_id, case_id, uploaded_by, document_type, original_filename, sanitized_filename, storage_path (UNIQUE), declared_mime_type, declared_size_bytes, expires_at (15 min), consumed_at (NULL until finalized), created_at. RLS enabled with no policies + REVOKE all from PUBLIC/anon/authenticated. service_role: SELECT, INSERT, UPDATE, DELETE. intent-token.ts deleted.

## Migration 005 final hardened form (not yet applied)
1. No destructive Section 0. Clean CREATE TABLE statements (migration never applied).
2. DROP POLICY IF EXISTS for storage policies only (from prior drafts).
3. DROP TRIGGER/FUNCTION IF EXISTS for validate+audit triggers before CREATE.
4. Two-policy AAL2 model: RESTRICTIVE "documents_require_aal2" + PERMISSIVE "documents_select_firm_members" (includes explicit role IN check + case firm match).
5. service_role: SELECT + INSERT only on documents. No UPDATE (immutable in Phase 2). No UPDATE trigger.
6. fn_validate_document_insert: EXACTLY 4 segments; segment 4 validated (non-empty, not ./.. , no slashes/backslashes/control chars via regex '[/\\\x00-\x1f\x7f]').
7. fn_audit_document_created: entity_type='DOCUMENT', description='Document created: {type}', no filename/path/sha256 in new_value.
8. fn_log_security_event: constructs safe v_stored_metadata for document events (not p_metadata directly). DOCUMENT_UPLOADED → {document_id}. DOCUMENT_VIEWED/DOWNLOADED → {document_id, access_granted:true}. DOCUMENT_UPLOAD_REJECTED → extracts+whitelists reason_code from p_metadata; defaults to 'UNKNOWN'.
9. Re-asserts REVOKE+GRANT on fn_log_security_event.
10. No storage.objects policies.

## Reject reason codes (whitelisted)
INVALID_MIME, INVALID_EXTENSION, INVALID_SIGNATURE, FILE_TOO_LARGE, ZERO_BYTE_FILE, INTENT_EXPIRED, HASH_FAILED, FINALIZATION_FAILED. Passed in metadata:{reason_code:'...'} to logSecurityEvent for DOCUMENT_UPLOAD_REJECTED.

## Orphan cleanup
lib/documents/orphan-cleanup.ts — cleanupOrphanedUploads(). Finds expired+unconsumed intents; checks public.documents; if no doc row → removes Storage object via admin client. Never deletes finalized documents. Server-side only, no UI Delete button.

## Magic byte limitation
checkMagicBytes() confirms recognised file header. NOT malware scanning. SYNTHETIC FILES ONLY.

## Migration 005 status
supabase/migrations/005_secure_documents.sql — NOT applied. Requires manual bucket creation first (taml-client-documents, private, 10MB, PDF/JPEG/PNG).

**Why:** DB intent table prevents browser from swapping any field between prepare-upload and finalize. RESTRICTIVE AAL2 policy survives future permissive policy additions. Exact 4-segment path + segment-4 char validation blocks path traversal at DB level. Constructed safe metadata blocks browser injection into security_events.
