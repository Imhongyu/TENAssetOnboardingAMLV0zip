/**
 * POST /api/documents/finalize
 *
 * Called by the browser after a successful direct PUT to Supabase Storage.
 * This route is the authoritative trust boundary for document metadata:
 *
 *   1. Verify the signed intent token (HMAC-SHA256 bound to userId/firmId/
 *      caseId/documentId/storagePath/mimeType from the prepare-upload step)
 *   2. Re-run all session + AAL2 + role + case checks
 *   3. Download the uploaded object from Storage via admin client
 *   4. Verify actual size > 0 and ≤ 10 MB
 *   5. Verify file magic bytes match the declared MIME type
 *   6. Compute SHA-256 server-side from the downloaded bytes
 *   7. Insert the documents metadata row via admin client (not user client —
 *      authenticated users have INSERT revoked on public.documents)
 *   8. Log DOCUMENT_UPLOADED security event (after insert so fn_log_security_event
 *      can validate the document_id against public.documents)
 *
 * FAILURE PATH (orphan cleanup)
 * ──────────────────────────────
 * If any check in steps 3–7 fails, the orphaned Storage object is deleted via
 * the admin client and DOCUMENT_UPLOAD_REJECTED is logged (when a case_id is
 * available). The browser receives a 422 with a reason string safe for display.
 *
 * TRUST MODEL
 * ───────────
 * • Only `intentToken` is accepted from the browser. All other fields are
 *   derived from the verified intent payload — never from additional body fields.
 * • sha256 is computed here from the downloaded object — never trusted from
 *   the browser.
 * • The INSERT uses the admin client (service_role), which is the only role
 *   with INSERT on public.documents after migration 005.
 * • The DB-level tenant-consistency trigger (fn_validate_document_insert)
 *   provides a final check even if server code contains a bug.
 *
 * ⚠ LIMITATION: Magic-byte validation is NOT malware scanning. SYNTHETIC FILES ONLY.
 */

import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { logSecurityEvent } from '@/lib/security/logger';
import { checkMagicBytes, MAX_FILE_SIZE_BYTES } from '@/lib/documents/validate';
import { verifyIntentToken } from '@/lib/documents/intent-token';

/**
 * Attempt to delete an orphaned storage object after a failed finalization.
 * Errors are logged but never thrown — cleanup failure must not mask the
 * original validation error returned to the browser.
 */
async function deleteOrphan(storagePath: string): Promise<void> {
  try {
    const admin = createAdminClient();
    const { error } = await admin.storage
      .from('taml-client-documents')
      .remove([storagePath]);
    if (error) {
      console.error('[finalize] Orphan cleanup failed for path:', storagePath, error.message);
    } else {
      console.info('[finalize] Orphan cleaned up:', storagePath);
    }
  } catch (err) {
    console.error('[finalize] Orphan cleanup error:', err);
  }
}

export async function POST(request: Request) {
  // ── 1. Parse body — only intentToken is accepted from the browser ──────────
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }

  const intentToken = typeof body.intentToken === 'string' ? body.intentToken : '';
  if (!intentToken) {
    return NextResponse.json({ error: 'Missing intent token' }, { status: 400 });
  }

  // ── 2. Verify intent token ─────────────────────────────────────────────────
  const intentResult = verifyIntentToken(intentToken);
  if (!intentResult.ok) {
    console.warn('[finalize] Intent token verification failed:', intentResult.reason);
    return NextResponse.json({ error: 'Upload intent verification failed' }, { status: 403 });
  }
  const intent = intentResult.intent;

  // ── 3. Auth: verify session ────────────────────────────────────────────────
  const supabase = await createClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  }

  // Intent must match the currently authenticated user
  if (intent.userId !== user.id) {
    await deleteOrphan(intent.storagePath);
    return NextResponse.json({ error: 'Upload intent user mismatch' }, { status: 403 });
  }

  // ── 4. Resolve profile ─────────────────────────────────────────────────────
  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('id, firm_id, role, is_active')
    .eq('id', user.id)
    .single();

  if (profileError || !profile?.firm_id || !profile.is_active) {
    await deleteOrphan(intent.storagePath);
    return NextResponse.json({ error: 'Profile not found or inactive' }, { status: 403 });
  }

  // Intent firm must match the current profile's firm
  if (intent.firmId !== profile.firm_id) {
    await deleteOrphan(intent.storagePath);
    return NextResponse.json({ error: 'Upload intent firm mismatch' }, { status: 403 });
  }

  // ── 5. AAL2 check ──────────────────────────────────────────────────────────
  const { data: aalData, error: aalError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aalError || aalData?.currentLevel !== 'aal2') {
    await deleteOrphan(intent.storagePath);
    return NextResponse.json(
      { error: 'MFA verification required for document uploads' },
      { status: 403 }
    );
  }

  // ── 6. Role check ──────────────────────────────────────────────────────────
  if (profile.role === 'VIEWER') {
    await deleteOrphan(intent.storagePath);
    return NextResponse.json({ error: 'Insufficient permissions' }, { status: 403 });
  }

  // ── 7. Case ownership ─────────────────────────────────────────────────────
  const { data: caseRow, error: caseError } = await supabase
    .from('cases')
    .select('id, firm_id')
    .eq('id', intent.caseId)
    .eq('firm_id', profile.firm_id)
    .single();

  if (caseError || !caseRow) {
    await deleteOrphan(intent.storagePath);
    return NextResponse.json({ error: 'Case not found or access denied' }, { status: 404 });
  }

  // ── 8. Create admin client for Storage + DB operations ────────────────────
  let adminClient;
  try {
    adminClient = createAdminClient();
  } catch (err) {
    console.error('[finalize] Admin client unavailable:', err);
    return NextResponse.json({ error: 'Storage service unavailable' }, { status: 503 });
  }

  // ── 9. Download the uploaded object to perform server-side validation ──────
  // We use the storage path from the verified intent — not from the browser.
  const { data: downloadData, error: downloadError } = await adminClient.storage
    .from('taml-client-documents')
    .download(intent.storagePath);

  if (downloadError || !downloadData) {
    // Object does not exist or is not accessible — nothing to clean up
    await logSecurityEvent(
      { userId: user.id, firmId: profile.firm_id },
      'DOCUMENT_UPLOAD_REJECTED',
      {
        caseId: intent.caseId,
        metadata: { reason: 'Object not found after upload', document_type: intent.documentType },
      }
    );
    return NextResponse.json(
      { error: 'Uploaded file not found in storage. Please try again.' },
      { status: 422 }
    );
  }

  const fileBuffer = await downloadData.arrayBuffer();
  const actualSizeBytes = fileBuffer.byteLength;

  // ── 10. Verify actual file size ────────────────────────────────────────────
  if (actualSizeBytes <= 0 || actualSizeBytes > MAX_FILE_SIZE_BYTES) {
    await deleteOrphan(intent.storagePath);
    await logSecurityEvent(
      { userId: user.id, firmId: profile.firm_id },
      'DOCUMENT_UPLOAD_REJECTED',
      {
        caseId: intent.caseId,
        metadata: {
          reason:            'File size out of bounds',
          actual_size_bytes: actualSizeBytes,
          document_type:     intent.documentType,
        },
      }
    );
    return NextResponse.json(
      { error: `File size (${actualSizeBytes} bytes) is outside the permitted range.` },
      { status: 422 }
    );
  }

  // ── 11. Verify magic bytes (file type signature) ───────────────────────────
  //
  // ⚠ LIMITATION: This confirms the file has a recognised header for the
  // declared MIME type. It is NOT malware scanning. SYNTHETIC FILES ONLY.
  if (!checkMagicBytes(fileBuffer, intent.mimeType)) {
    await deleteOrphan(intent.storagePath);
    await logSecurityEvent(
      { userId: user.id, firmId: profile.firm_id },
      'DOCUMENT_UPLOAD_REJECTED',
      {
        caseId: intent.caseId,
        metadata: {
          reason:        'Magic byte mismatch',
          declared_mime: intent.mimeType,
          document_type: intent.documentType,
        },
      }
    );
    return NextResponse.json(
      { error: 'File content does not match the declared file type.' },
      { status: 422 }
    );
  }

  // ── 12. Compute SHA-256 server-side ────────────────────────────────────────
  // Computed from the bytes the server actually downloaded — not trusted from
  // the browser. This is an integrity reference stored with the record.
  let sha256: string;
  try {
    const hashBuffer = await crypto.subtle.digest('SHA-256', fileBuffer);
    sha256 = Array.from(new Uint8Array(hashBuffer))
      .map(b => b.toString(16).padStart(2, '0'))
      .join('');
  } catch (err) {
    console.error('[finalize] SHA-256 computation failed:', err);
    await deleteOrphan(intent.storagePath);
    return NextResponse.json({ error: 'Integrity check failed. Please try again.' }, { status: 500 });
  }

  // ── 13. Insert document metadata via admin client ──────────────────────────
  // Uses service_role — the only role with INSERT on public.documents after
  // migration 005. All fields come from the verified intent or server computation.
  // The DB-level fn_validate_document_insert trigger provides a final consistency
  // check (firm/case/path structure) even if this server code contains a bug.
  const { data: doc, error: insertError } = await adminClient
    .from('documents')
    .insert({
      id:                intent.documentId,
      firm_id:           intent.firmId,        // from verified intent
      case_id:           intent.caseId,        // from verified intent
      uploaded_by:       user.id,              // from verified session
      document_type:     intent.documentType,  // from verified intent
      original_filename: intent.originalFilename, // from verified intent
      storage_bucket:    'taml-client-documents',
      storage_path:      intent.storagePath,   // from verified intent
      mime_type:         intent.mimeType,      // from verified intent
      file_size_bytes:   actualSizeBytes,      // from actual downloaded object
      sha256,                                  // computed server-side
      status:            'Uploaded',
    })
    .select(`
      id, firm_id, case_id, uploaded_by, document_type, original_filename,
      storage_bucket, storage_path, mime_type, file_size_bytes, sha256,
      status, created_at, updated_at,
      uploader:profiles!documents_uploaded_by_fkey(id, full_name, role)
    `)
    .single();

  if (insertError || !doc) {
    console.error('[finalize] Insert failed:', insertError?.message);
    await deleteOrphan(intent.storagePath);
    await logSecurityEvent(
      { userId: user.id, firmId: profile.firm_id },
      'DOCUMENT_UPLOAD_REJECTED',
      {
        caseId: intent.caseId,
        metadata: { reason: 'Metadata insert failed', document_type: intent.documentType },
      }
    );
    return NextResponse.json({ error: 'Failed to record document metadata' }, { status: 500 });
  }

  // ── 14. Log DOCUMENT_UPLOADED after insert ─────────────────────────────────
  // fn_log_security_event validates document_id against public.documents, so
  // this must be called after the insert in step 13 succeeds.
  await logSecurityEvent(
    { userId: user.id, firmId: profile.firm_id },
    'DOCUMENT_UPLOADED',
    {
      caseId: intent.caseId,
      metadata: {
        document_id:       intent.documentId,
        document_type:     intent.documentType,
        mime_type:         intent.mimeType,
        file_size_bytes:   actualSizeBytes,
        sha256,
      },
    }
  );

  return NextResponse.json({ document: doc }, { status: 201 });
}
