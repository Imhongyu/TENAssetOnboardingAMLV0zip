---
name: Phase 2 — Secure Document Storage Architecture
description: Upload flow, trust boundary, API routes, intent token, server-side validation, and migration 005 structure.
---

## Upload trust boundary (final hardened form)
Browser → POST prepare-upload (auth+AAL2+role+case+MIME/size) → signed upload URL + HMAC intent token → browser PUT to Storage → POST finalize (intent token verified, server downloads object, magic bytes, server SHA-256, admin INSERT) → DOCUMENT_UPLOADED logged.

No browser-supplied sha256, storagePath, firmId, or documentId trusted in finalize. All fields come from the verified HMAC intent token.

## Intent token design (Option B — stateless HMAC)
lib/documents/intent-token.ts — createIntentToken / verifyIntentToken. Payload: userId, firmId, caseId, documentId, storagePath, mimeType, documentType, originalFilename, fileSizeBytes, exp (15 min). Signed with SESSION_SECRET via HMAC-SHA256. Browser sends intentToken back verbatim in finalize body. timingSafeEqual used for comparison.

## Finalize route additions (post-review)
After intent-token verification: admin client downloads object, checks actualSizeBytes, checks magic bytes (checkMagicBytes in validate.ts), computes SHA-256 server-side via crypto.subtle. On any failure: deleteOrphan + log DOCUMENT_UPLOAD_REJECTED. Uses admin client INSERT (authenticated has no INSERT on documents).

## Migration 005 key hardening vs draft
1. REVOKE INSERT/UPDATE/DELETE/TRUNCATE on documents from PUBLIC/anon/authenticated; GRANT INSERT/UPDATE to service_role only.
2. RLS SELECT: (select auth.jwt()->>'aal') = 'aal2' + active profile + same firm + case belongs to firm.
3. BEFORE INSERT trigger fn_validate_document_insert: profile active+firm match; case firm match; bucket='taml-client-documents'; path segments 1/2/3 = firm_id/case_id/document_id.
4. sha256 NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$').
5. NO storage.objects policies — exclusively server-signed URLs.
6. fn_audit_document_created: no original_filename/storage_path/sha256; entity_type='DOCUMENT'; description='Document created: {type}'.
7. fn_log_security_event: DOCUMENT_UPLOADED/VIEWED/DOWNLOADED require document_id in metadata, validate against public.documents; resource_id = document_id (never case_id fallback). Re-asserts REVOKE/GRANT at migration end.
8. Safe DROP IF EXISTS throughout for idempotency.

## Storage SELECT policy choice
No general browser Storage SELECT or INSERT policy. Application uses server-signed URLs exclusively. Signed URLs bypass RLS (path-scoped token). No policy = no second access path for AAL1 sessions.

## View/download event semantics (Option A)
DOCUMENT_VIEWED/DOWNLOADED = "access granted (signed URL generated)" not "bytes received". metadata includes access_granted: true. Both event types kept; comment explains the limitation.

## Magic byte limitation
checkMagicBytes() in lib/documents/validate.ts confirms recognised file header for declared MIME. NOT malware scanning. SYNTHETIC FILES ONLY for Phase 2.

## Migration 005 status
Written at supabase/migrations/005_secure_documents.sql. NOT applied. Requires manual bucket creation first (taml-client-documents, private, 10MB, PDF/JPEG/PNG).

**Why:** Full server-side trust boundary prevents browser from swapping any field between prepare-upload authorization and finalize. DB-level triggers catch application bugs.
