/**
 * POST /api/documents/finalize
 *
 * Called by the browser after a successful direct PUT to Supabase Storage.
 * The browser supplies only { documentId }. All upload intent fields
 * (storagePath, firm_id, case_id, MIME type, etc.) are loaded server-side
 * from public.document_upload_intents — never trusted from the browser.
 *
 * TRUST MODEL
 * ───────────
 * • Browser supplies: documentId (UUID) only
 * • Server loads: firm_id, case_id, uploaded_by, storage_path, declared_mime_type,
 *   document_type, original_filename, sanitized_filename — all from the intent row
 * • Server re-verifies: auth.getUser() + active profile + AAL2 + role + case ownership
 * • Server checks: intent.uploaded_by === current user; intent.firm_id === current firm;
 *   expires_at > now(); consumed_at IS NULL
 * • Server downloads the object and checks: actual size, magic bytes, SHA-256
 * • Server inserts public.documents via admin client (service_role)
 * • Server marks intent consumed; logs DOCUMENT_UPLOADED
 *
 * ORPHAN CLEANUP
 * ──────────────
 * If storage/validation checks fail after the object has been uploaded,
 * deleteOrphan() removes it via the admin client and DOCUMENT_UPLOAD_REJECTED
 * is logged with a whitelisted reason_code.
 *
 * ⚠ LIMITATION: Magic-byte validation is NOT malware scanning. SYNTHETIC FILES ONLY.
 */

import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { logSecurityEvent } from '@/lib/security/logger';
import { checkMagicBytes, checkExtensionMimeConsistency, MAX_FILE_SIZE_BYTES } from '@/lib/documents/validate';
import type { SecurityLogOptions } from '@/lib/security/logger';
import type { Document, DocumentType, DocumentStatus } from '@/types/database';

// ── Whitelisted rejection reason codes ────────────────────────────────────────
// Must match v_allowed_reason_codes in fn_log_security_event.
// REPLAY_ATTEMPT was added in migration 009.
type RejectReason =
  | 'INVALID_MIME'
  | 'INVALID_EXTENSION'
  | 'INVALID_SIGNATURE'
  | 'FILE_TOO_LARGE'
  | 'ZERO_BYTE_FILE'
  | 'INTENT_EXPIRED'
  | 'HASH_FAILED'
  | 'FINALIZATION_FAILED'
  | 'REPLAY_ATTEMPT';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Attempt to delete an orphaned Storage object after a failed finalization.
 * Errors are logged but never thrown.
 */
async function deleteOrphan(adminClient: ReturnType<typeof createAdminClient>, storagePath: string): Promise<void> {
  try {
    const { error } = await adminClient.storage
      .from('taml-client-documents')
      .remove([storagePath]);
    if (error) {
      console.error('[finalize] Orphan cleanup failed:', storagePath, error.message);
    } else {
      console.info('[finalize] Orphan cleaned up:', storagePath);
    }
  } catch (err) {
    console.error('[finalize] Orphan cleanup error:', err);
  }
}

export async function POST(request: Request) {
  // ── 1. Parse body — only documentId accepted from the browser ─────────────
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }

  const documentId = typeof body.documentId === 'string' ? body.documentId.trim() : '';
  if (!documentId || !UUID_RE.test(documentId)) {
    return NextResponse.json({ error: 'Missing or invalid document ID' }, { status: 400 });
  }

  // ── 2. Auth ────────────────────────────────────────────────────────────────
  const supabase = await createClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  }

  // ── 3. Resolve profile ─────────────────────────────────────────────────────
  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('id, firm_id, role, is_active, full_name')
    .eq('id', user.id)
    .single();

  if (profileError || !profile?.firm_id || !profile.is_active) {
    return NextResponse.json({ error: 'Profile not found or inactive' }, { status: 403 });
  }

  // ── 4. AAL2 ───────────────────────────────────────────────────────────────
  const { data: aalData, error: aalError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aalError || aalData?.currentLevel !== 'aal2') {
    return NextResponse.json({ error: 'MFA verification required' }, { status: 403 });
  }

  // ── 5. Role check ──────────────────────────────────────────────────────────
  if (profile.role === 'VIEWER') {
    return NextResponse.json({ error: 'Insufficient permissions' }, { status: 403 });
  }

  // ── 6. Admin client ────────────────────────────────────────────────────────
  let adminClient: ReturnType<typeof createAdminClient>;
  try {
    adminClient = createAdminClient();
  } catch (err) {
    console.error('[finalize] Admin client unavailable:', err);
    return NextResponse.json({ error: 'Service unavailable' }, { status: 503 });
  }

  // ── 7. Load upload intent from DB ──────────────────────────────────────────
  // All upload fields come from here — never from the browser.
  const { data: intent, error: intentError } = await adminClient
    .from('document_upload_intents')
    .select('*')
    .eq('document_id', documentId)
    .single();

  if (intentError || !intent) {
    return NextResponse.json({ error: 'Upload intent not found' }, { status: 404 });
  }

  // ── 8. Intent validation ───────────────────────────────────────────────────

  // Same user must finalize
  if (intent.uploaded_by !== user.id) {
    return NextResponse.json({ error: 'Upload intent user mismatch' }, { status: 403 });
  }

  // Same firm
  if (intent.firm_id !== profile.firm_id) {
    return NextResponse.json({ error: 'Upload intent firm mismatch' }, { status: 403 });
  }

  // Application expiry — independent of the Supabase Storage token lifetime.
  // Fix 2: call deleteOrphan before logging — the browser may have already PUT
  // the file to Storage before the intent expired. deleteOrphan is tolerant of
  // object-not-found (404) so it is safe even if no PUT was ever made.
  if (new Date(intent.expires_at) <= new Date()) {
    await deleteOrphan(adminClient, intent.storage_path);
    await logRejection(user.id, profile.firm_id, intent.case_id, 'INTENT_EXPIRED');
    return NextResponse.json({ error: 'Upload intent has expired. Please start a new upload.' }, { status: 422 });
  }

  // Intent must not be already consumed.
  // Fix 3: log REPLAY_ATTEMPT before returning 409 so that duplicate / automated
  // replay attempts are captured in security_events.
  // REPLAY_ATTEMPT is whitelisted in fn_log_security_event since migration 009.
  if (intent.consumed_at !== null) {
    await logRejection(user.id, profile.firm_id, intent.case_id, 'REPLAY_ATTEMPT');
    return NextResponse.json({ error: 'Upload intent has already been used' }, { status: 409 });
  }

  // ── 9. Case ownership ─────────────────────────────────────────────────────
  const { data: caseRow, error: caseError } = await supabase
    .from('cases')
    .select('id, firm_id')
    .eq('id', intent.case_id)
    .eq('firm_id', profile.firm_id)
    .single();

  if (caseError || !caseRow) {
    return NextResponse.json({ error: 'Case not found or access denied' }, { status: 404 });
  }

  // ── 9a. Extension-vs-MIME consistency check (defence-in-depth) ───────────────
  // The same check runs in validateUploadRequest() at prepare-upload time.
  // Re-running it here (using stored intent fields, not browser-supplied values)
  // catches the case where a malicious actor bypassed prepare-upload and directly
  // inserted an intent with mismatched fields.
  // deleteOrphan is called because the browser may have already PUT the file.
  if (!checkExtensionMimeConsistency(intent.original_filename, intent.declared_mime_type)) {
    await deleteOrphan(adminClient, intent.storage_path);
    await logRejection(user.id, profile.firm_id, intent.case_id, 'INVALID_EXTENSION');
    return NextResponse.json(
      { error: 'File extension does not match the declared file type.' },
      { status: 422 }
    );
  }

  // ── 10. Download object from Storage via admin client ─────────────────────
  // Path comes from the DB intent — never from the browser.
  const { data: blob, error: downloadError } = await adminClient.storage
    .from('taml-client-documents')
    .download(intent.storage_path);

  if (downloadError || !blob) {
    await logRejection(user.id, profile.firm_id, intent.case_id, 'FINALIZATION_FAILED');
    return NextResponse.json(
      { error: 'Uploaded file not found in storage. Please try again.' },
      { status: 422 }
    );
  }

  const fileBuffer = await blob.arrayBuffer();
  const actualSizeBytes = fileBuffer.byteLength;

  // ── 11. Actual size check ──────────────────────────────────────────────────
  if (actualSizeBytes === 0) {
    await deleteOrphan(adminClient, intent.storage_path);
    await logRejection(user.id, profile.firm_id, intent.case_id, 'ZERO_BYTE_FILE');
    return NextResponse.json({ error: 'Uploaded file is empty.' }, { status: 422 });
  }
  if (actualSizeBytes > MAX_FILE_SIZE_BYTES) {
    await deleteOrphan(adminClient, intent.storage_path);
    await logRejection(user.id, profile.firm_id, intent.case_id, 'FILE_TOO_LARGE');
    return NextResponse.json({ error: 'File exceeds the 10 MB limit.' }, { status: 422 });
  }

  // ── 12. Magic-byte validation ──────────────────────────────────────────────
  //
  // ⚠ LIMITATION: Confirms a recognised file header for the declared MIME type.
  // This is NOT malware scanning. SYNTHETIC FILES ONLY in Phase 2.
  if (!checkMagicBytes(fileBuffer, intent.declared_mime_type)) {
    await deleteOrphan(adminClient, intent.storage_path);
    await logRejection(user.id, profile.firm_id, intent.case_id, 'INVALID_SIGNATURE');
    return NextResponse.json(
      { error: 'File content does not match the declared file type.' },
      { status: 422 }
    );
  }

  // ── 13. Server-side SHA-256 ────────────────────────────────────────────────
  // Computed from the bytes the server downloaded — not trusted from the browser.
  let sha256: string;
  try {
    const hashBuffer = await crypto.subtle.digest('SHA-256', fileBuffer);
    sha256 = Array.from(new Uint8Array(hashBuffer))
      .map(b => b.toString(16).padStart(2, '0'))
      .join('');
  } catch (err) {
    console.error('[finalize] SHA-256 computation failed:', err);
    await deleteOrphan(adminClient, intent.storage_path);
    await logRejection(user.id, profile.firm_id, intent.case_id, 'HASH_FAILED');
    return NextResponse.json({ error: 'Integrity check failed. Please try again.' }, { status: 500 });
  }

  // ── 14. Atomic finalization via fn_finalize_document_upload ──────────────────
  //
  // ONE PostgreSQL transaction performs:
  //   a. SELECT … FOR UPDATE on the intent (serializes concurrent finalize calls)
  //   b. Re-verifies: consumed_at IS NULL, expires_at > now(), user/firm/role/case
  //   c. INSERT public.documents (classification/path loaded from the intent row)
  //   d. UPDATE document_upload_intents SET consumed_at = now()
  //
  // service_role has no direct INSERT on public.documents; the SECURITY DEFINER
  // function (owned by postgres) performs it — mirroring fn_log_security_event.
  // trg_audit_document_created fires inside the same transaction.
  // If any step fails the entire transaction rolls back — no partial state.
  //
  // The application-level intent checks above (steps 7–9) are fast-fail guards
  // that avoid the expensive Storage download when the intent is obviously invalid.
  // The DB function re-validates them authoritatively under a row lock.
  const { data: finalizeResult, error: finalizeError } = await adminClient
    .rpc('fn_finalize_document_upload', {
      p_document_id:       documentId,
      p_user_id:           user.id,
      p_firm_id:           profile.firm_id,
      p_actual_mime_type:  intent.declared_mime_type,
      p_actual_size_bytes: actualSizeBytes,
      p_sha256:            sha256,
    });

  if (finalizeError || !finalizeResult) {
    console.error('[finalize] fn_finalize_document_upload failed:', finalizeError?.message);
    await deleteOrphan(adminClient, intent.storage_path);
    await logRejection(user.id, profile.firm_id, intent.case_id, 'FINALIZATION_FAILED');
    return NextResponse.json({ error: 'Failed to record document metadata' }, { status: 500 });
  }

  // ── 15. Construct response document — no secondary PostgREST fetch ───────────
  //
  // ROOT CAUSE OF PREVIOUS FAILURE:
  // fn_finalize_document_upload is a SECURITY DEFINER function that runs as the
  // postgres owner and writes directly to the DB, bypassing PostgREST entirely.
  // A follow-up adminClient.from('documents') call routes through PostgREST.
  // The documents table was brand-new when migration 005 was applied; PostgREST's
  // schema cache had not yet refreshed to include the FK constraint
  // documents_uploaded_by_fkey needed to resolve the embedded uploader join,
  // so that query returned an error — causing the spurious 500 response despite
  // the document having been committed successfully.
  //
  // FIX:
  // fn_finalize_document_upload already returns all document field values as JSONB.
  // The uploader join is satisfied from the profile already loaded and validated
  // in step 3 (full_name was added to that SELECT for this purpose).
  // No secondary PostgREST query is needed or performed.
  //
  // RLS / AAL2 preservation:
  // This path is reached only after auth.getUser() + active profile + AAL2 +
  // role + case/firm validation have all passed. The document row was created by
  // the SECURITY DEFINER function under those same verified identities.
  // The response is constructed server-side from trusted DB output; no client
  // field is reflected back.

  const r = finalizeResult as Record<string, unknown>;
  const doc: Document = {
    id:                String(r.id),
    firm_id:           String(r.firm_id),
    case_id:           String(r.case_id),
    uploaded_by:       String(r.uploaded_by),
    document_type:     r.document_type     as DocumentType,
    original_filename: String(r.original_filename),
    storage_bucket:    String(r.storage_bucket),
    storage_path:      String(r.storage_path),
    mime_type:         String(r.mime_type),
    file_size_bytes:   Number(r.file_size_bytes),
    sha256,                              // server-computed in step 13; in scope here
    status:            r.status          as DocumentStatus,
    created_at:        String(r.created_at),
    updated_at:        String(r.created_at), // = created_at on first insert (no UPDATE trigger)
    uploader: {
      id:        profile.id,
      full_name: (profile as Record<string, unknown>).full_name as string,
      role:      profile.role,
    },
  };

  // ── 16. Log DOCUMENT_UPLOADED — after the atomic transaction commits ────────
  // Logged after fn_finalize_document_upload so the business data transaction
  // remains the atomic unit. fn_log_security_event validates the document_id
  // against public.documents — the row now exists.
  await logSecurityEvent(
    { userId: user.id, firmId: profile.firm_id },
    'DOCUMENT_UPLOADED',
    {
      caseId:   intent.case_id,
      metadata: { document_id: documentId },
    }
  );

  return NextResponse.json({ document: doc }, { status: 201 });
}

/** Log a document upload rejection with a whitelisted reason_code. */
async function logRejection(
  userId: string,
  firmId: string,
  caseId: string,
  reasonCode: RejectReason
): Promise<void> {
  await logSecurityEvent(
    { userId, firmId },
    'DOCUMENT_UPLOAD_REJECTED',
    { caseId, metadata: { reason_code: reasonCode } } as SecurityLogOptions
  );
}
