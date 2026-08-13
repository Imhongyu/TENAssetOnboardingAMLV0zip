/**
 * POST /api/documents/prepare-upload
 *
 * Validates the upload request server-side, generates a server-controlled
 * storage path, issues a signed upload URL, and returns a cryptographically
 * signed intent token.
 *
 * TRUST BOUNDARY
 * ──────────────
 * • firm_id — resolved from the verified session profile, never from the body
 * • documentId — UUID generated here on the server
 * • storagePath — built here from server-known values only
 * • intentToken — HMAC-SHA256 signed with SESSION_SECRET; binds all of the
 *   above to the authorised upload and is verified by the finalize route
 *   (see lib/documents/intent-token.ts)
 *
 * The browser cannot swap documentId / case / path / firm between this
 * endpoint and finalize — every field is cryptographically bound to the
 * verified session identity.
 *
 * VALIDATION ORDER
 * ────────────────
 * 1. Session auth.getUser()
 * 2. Active profile + firm_id
 * 3. AAL2 confirmed
 * 4. Role check (VIEWER may not upload)
 * 5. Case ownership (explicit firm_id match, not just RLS)
 * 6. File metadata (MIME, size, extension, document type)
 * 7. Generate documentId + sanitised storage path
 * 8. Create signed upload URL via admin client
 * 9. Issue signed intent token
 */

import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { validateUploadRequest, sanitizeFilename } from '@/lib/documents/validate';
import { createIntentToken } from '@/lib/documents/intent-token';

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

  // ── 5. Role check: VIEWER may not upload ───────────────────────────────────
  if (profile.role === 'VIEWER') {
    return NextResponse.json({ error: 'Insufficient permissions to upload documents' }, { status: 403 });
  }

  // ── 6. Case ownership: must belong to the user's firm ─────────────────────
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
    return NextResponse.json({ error: validation.error }, { status: 422 });
  }

  // ── 8. Build server-controlled storage path ────────────────────────────────
  // Path: {firm_id}/{case_id}/{document_id}/{sanitized_filename}
  const documentId   = crypto.randomUUID();
  const safeFilename = sanitizeFilename(originalFilename);
  const storagePath  = `${profile.firm_id}/${caseId}/${documentId}/${safeFilename}`;

  // ── 9. Generate signed upload URL via admin client ─────────────────────────
  let adminClient;
  try {
    adminClient = createAdminClient();
  } catch (err) {
    console.error('[prepare-upload] Admin client unavailable:', err);
    return NextResponse.json({ error: 'Storage service unavailable' }, { status: 503 });
  }

  const { data: signedData, error: signedError } = await adminClient.storage
    .from('taml-client-documents')
    .createSignedUploadUrl(storagePath);

  if (signedError || !signedData?.signedUrl) {
    console.error('[prepare-upload] createSignedUploadUrl failed:', signedError?.message);
    return NextResponse.json({ error: 'Failed to create upload URL' }, { status: 500 });
  }

  // ── 10. Issue signed intent token ──────────────────────────────────────────
  // The intent token cryptographically binds userId, firmId, caseId,
  // documentId, storagePath, mimeType, documentType, originalFilename, and
  // fileSizeBytes to this authorised upload. The finalize route verifies the
  // HMAC before trusting any of these fields (see lib/documents/intent-token.ts).
  let intentToken: string;
  try {
    intentToken = createIntentToken({
      userId:           user.id,
      firmId:           profile.firm_id,
      caseId,
      documentId,
      storagePath,
      mimeType,
      documentType,
      originalFilename,
      fileSizeBytes,
    });
  } catch (err) {
    console.error('[prepare-upload] Intent token creation failed:', err);
    return NextResponse.json({ error: 'Failed to create upload intent' }, { status: 500 });
  }

  return NextResponse.json({
    documentId,
    storagePath,
    signedUrl:   signedData.signedUrl,
    intentToken,
  });
}
