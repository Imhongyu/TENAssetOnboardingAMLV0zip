/**
 * POST /api/documents/finalize
 *
 * Called by the browser after a successful direct upload to Supabase Storage.
 * Re-validates all security checks, reconstructs the storage path server-side,
 * inserts the document metadata row, and logs the DOCUMENT_UPLOADED event.
 *
 * The server reconstructs the storage path from server-resolved values
 * (firmId from session, caseId validated against firm, documentId validated
 * as UUID, originalFilename re-sanitized). The browser does not supply the
 * storage path and it is never trusted from the request body.
 *
 * SHA-256 is computed browser-side via SubtleCrypto and accepted here as
 * an integrity reference only — it does not prove document authenticity.
 */

import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { logSecurityEvent } from '@/lib/security/logger';
import { validateUploadRequest, sanitizeFilename } from '@/lib/documents/validate';

// Simple UUID v4 format check
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  // ── 1. Parse body ──────────────────────────────────────────────────────────
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }

  const documentId     = typeof body.documentId     === 'string' ? body.documentId.trim()     : '';
  const caseId         = typeof body.caseId         === 'string' ? body.caseId.trim()         : '';
  const documentType   = typeof body.documentType   === 'string' ? body.documentType.trim()   : '';
  const originalFilename = typeof body.originalFilename === 'string' ? body.originalFilename  : '';
  const mimeType       = typeof body.mimeType       === 'string' ? body.mimeType.trim()       : '';
  const fileSizeBytes  = typeof body.fileSizeBytes  === 'number' ? body.fileSizeBytes         : 0;
  const sha256         = typeof body.sha256         === 'string' ? body.sha256.toLowerCase()  : null;

  if (!documentId || !caseId || !documentType || !originalFilename || !mimeType) {
    return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
  }

  // Validate documentId is a server-generated UUID
  if (!UUID_RE.test(documentId)) {
    return NextResponse.json({ error: 'Invalid document ID' }, { status: 400 });
  }

  // ── 2. Auth: verify session ────────────────────────────────────────────────
  const supabase = await createClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  }

  // ── 3. Resolve profile (firm_id never from body) ───────────────────────────
  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('id, firm_id, role, is_active')
    .eq('id', user.id)
    .single();

  if (profileError || !profile?.firm_id || !profile.is_active) {
    return NextResponse.json({ error: 'Profile not found or inactive' }, { status: 403 });
  }

  // ── 4. AAL2 check ──────────────────────────────────────────────────────────
  const { data: aalData, error: aalError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aalError || aalData?.currentLevel !== 'aal2') {
    return NextResponse.json(
      { error: 'MFA verification required for document uploads' },
      { status: 403 }
    );
  }

  // ── 5. Role check ──────────────────────────────────────────────────────────
  if (profile.role === 'VIEWER') {
    return NextResponse.json({ error: 'Insufficient permissions' }, { status: 403 });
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

  // ── 7. Re-validate file metadata ──────────────────────────────────────────
  const validation = validateUploadRequest({ mimeType, fileSizeBytes, originalFilename, documentType });
  if (!validation.ok) {
    return NextResponse.json({ error: validation.error }, { status: 422 });
  }

  // ── 8. Reconstruct storage path server-side ────────────────────────────────
  // Never trusts storagePath from the browser. Reconstructed from:
  //   firmId (session) / caseId (validated) / documentId (UUID-validated) / sanitizedFilename
  const safeFilename = sanitizeFilename(originalFilename);
  const storagePath  = `${profile.firm_id}/${caseId}/${documentId}/${safeFilename}`;

  // ── 9. Insert metadata row ─────────────────────────────────────────────────
  // Uses the authenticated user client — RLS INSERT policy enforces firm_id and role.
  const { data: doc, error: insertError } = await supabase
    .from('documents')
    .insert({
      id:                documentId,
      firm_id:           profile.firm_id,
      case_id:           caseId,
      uploaded_by:       user.id,
      document_type:     documentType,
      original_filename: originalFilename,
      storage_bucket:    'taml-client-documents',
      storage_path:      storagePath,
      mime_type:         mimeType,
      file_size_bytes:   fileSizeBytes,
      sha256:            sha256,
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
    return NextResponse.json({ error: 'Failed to record document metadata' }, { status: 500 });
  }

  // ── 10. Log DOCUMENT_UPLOADED security event ───────────────────────────────
  await logSecurityEvent(
    { userId: user.id, firmId: profile.firm_id },
    'DOCUMENT_UPLOADED',
    {
      caseId,
      metadata: {
        document_id:   documentId,
        document_type: documentType,
        mime_type:     mimeType,
        // sha256 included for audit traceability; not sensitive
        sha256:        sha256,
      },
    }
  );

  return NextResponse.json({ document: doc }, { status: 201 });
}
