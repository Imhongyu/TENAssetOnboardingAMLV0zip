/**
 * POST /api/documents/prepare-upload
 *
 * Validates the upload request server-side, generates a server-controlled
 * storage path, persists an upload intent to public.document_upload_intents,
 * and returns a signed upload URL.
 *
 * UPLOAD INTENT DESIGN
 * ─────────────────────
 * Rather than a stateless HMAC token, a server-side intent row is inserted
 * (via the service_role admin client) containing all upload fields:
 *   document_id, firm_id, case_id, uploaded_by, storage_path, MIME, etc.
 * The browser receives only { documentId, signedUrl }.
 * The finalize route loads the intent from the database by document_id,
 * verifying the same user/firm/case before trusting any field.
 * The browser cannot reconstruct or modify the intent.
 *
 * INTENT EXPIRY NOTE
 * ──────────────────
 * The intent expires in 15 minutes (application expiry). Supabase's
 * createSignedUploadUrl may issue a Storage token with a longer lifetime.
 * The finalize route enforces the application expiry independently, so an
 * expired intent cannot be finalized even if the Storage token still works.
 * Expired unconsumed intents are cleaned up by lib/documents/orphan-cleanup.ts.
 *
 * VALIDATION ORDER
 * ────────────────
 * 1. Session auth.getUser()
 * 2. Active profile + firm_id (never from body)
 * 3. AAL2
 * 4. Role check (VIEWER may not upload)
 * 5. Case ownership
 * 6. File metadata (MIME, size, extension, document type)
 * 7. Generate documentId + sanitised storage path
 * 8. INSERT upload intent (service_role admin client)
 * 9. Create signed upload URL (admin client)
 */

import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { validateUploadRequest, sanitizeFilename } from '@/lib/documents/validate';
import { logSecurityEvent } from '@/lib/security/logger';

const INTENT_EXPIRY_MINUTES = 15;

export async function POST(request: Request) {
  // ── 1. Parse body ──────────────────────────────────────────────────────────
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }

  const caseId           = typeof body.caseId           === 'string' ? body.caseId.trim()           : '';
  const documentType     = typeof body.documentType     === 'string' ? body.documentType.trim()     : '';
  const originalFilename = typeof body.originalFilename === 'string' ? body.originalFilename        : '';
  const mimeType         = typeof body.mimeType         === 'string' ? body.mimeType.trim()         : '';
  const fileSizeBytes    = typeof body.fileSizeBytes    === 'number' ? body.fileSizeBytes           : 0;

  if (!caseId || !documentType || !originalFilename || !mimeType) {
    return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
  }

  // ── 2. Auth ────────────────────────────────────────────────────────────────
  const supabase = await createClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  }

  // ── 3. Resolve profile — firm_id never from body ───────────────────────────
  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('id, firm_id, role, is_active')
    .eq('id', user.id)
    .single();

  if (profileError || !profile?.firm_id || !profile.is_active) {
    return NextResponse.json({ error: 'Profile not found or inactive' }, { status: 403 });
  }

  // ── 4. AAL2 ───────────────────────────────────────────────────────────────
  const { data: aalData, error: aalError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aalError || aalData?.currentLevel !== 'aal2') {
    return NextResponse.json(
      { error: 'MFA verification required for document uploads' },
      { status: 403 }
    );
  }

  // ── 5. Role check ──────────────────────────────────────────────────────────
  if (profile.role === 'VIEWER') {
    return NextResponse.json({ error: 'Insufficient permissions to upload documents' }, { status: 403 });
  }

  // ── 6. Case ownership ─────────────────────────────────────────────────────
  const { data: caseRow, error: caseError } = await supabase
    .from('cases')
    .select('id, firm_id')
    .eq('id', caseId)
    .eq('firm_id', profile.firm_id)
    .single();

  if (caseError || !caseRow) {
    return NextResponse.json({ error: 'Case not found or access denied' }, { status: 404 });
  }

  // ── 7. File metadata validation ────────────────────────────────────────────
  const validation = validateUploadRequest({ mimeType, fileSizeBytes, originalFilename, documentType });
  if (!validation.ok) {
    // Fix 5: Log DOCUMENT_UPLOAD_REJECTED for file-security violations (MIME,
    // extension, size) so that malicious direct callers are captured in
    // security_events. Only logged when a mapped reason_code is present —
    // document-category validation failures (invalid documentType) have no
    // whitelisted reason_code and are not logged.
    // At this point caseId, user.id, and profile.firm_id are all verified.
    if (validation.reasonCode) {
      await logSecurityEvent(
        { userId: user.id, firmId: profile.firm_id },
        'DOCUMENT_UPLOAD_REJECTED',
        { caseId, metadata: { reason_code: validation.reasonCode } }
      );
    }
    return NextResponse.json({ error: validation.error }, { status: 422 });
  }

  // ── 8. Build server-controlled storage path ────────────────────────────────
  // Path: {firm_id}/{case_id}/{document_id}/{sanitized_filename}
  const documentId       = crypto.randomUUID();
  const sanitizedFilename = sanitizeFilename(originalFilename);
  const storagePath      = `${profile.firm_id}/${caseId}/${documentId}/${sanitizedFilename}`;

  // ── 9. Admin client — used for intent insert + signed URL ─────────────────
  let adminClient;
  try {
    adminClient = createAdminClient();
  } catch (err) {
    console.error('[prepare-upload] Admin client unavailable:', err);
    return NextResponse.json({ error: 'Storage service unavailable' }, { status: 503 });
  }

  // ── 10. INSERT upload intent — all upload fields stored server-side ────────
  const expiresAt = new Date(Date.now() + INTENT_EXPIRY_MINUTES * 60 * 1000).toISOString();

  const { error: intentError } = await adminClient
    .from('document_upload_intents')
    .insert({
      document_id:         documentId,
      firm_id:             profile.firm_id,
      case_id:             caseId,
      uploaded_by:         user.id,
      document_type:       documentType,
      original_filename:   originalFilename,
      sanitized_filename:  sanitizedFilename,
      storage_path:        storagePath,
      declared_mime_type:  mimeType,
      declared_size_bytes: fileSizeBytes,
      expires_at:          expiresAt,
      consumed_at:         null,
    });

  if (intentError) {
    console.error('[prepare-upload] Intent insert failed:', intentError.message);
    return NextResponse.json({ error: 'Failed to create upload intent' }, { status: 500 });
  }

  // ── 11. Generate signed upload URL (path-scoped to storagePath) ─────────────
  const { data: signedData, error: signedError } = await adminClient.storage
    .from('taml-client-documents')
    .createSignedUploadUrl(storagePath);

  if (signedError || !signedData?.signedUrl) {
    console.error('[prepare-upload] createSignedUploadUrl failed:', signedError?.message);
    // Clean up the intent row we just inserted
    await adminClient
      .from('document_upload_intents')
      .delete()
      .eq('document_id', documentId);
    return NextResponse.json({ error: 'Failed to create upload URL' }, { status: 500 });
  }

  return NextResponse.json({ documentId, signedUrl: signedData.signedUrl });
}
