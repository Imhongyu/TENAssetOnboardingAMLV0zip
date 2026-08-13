/**
 * POST /api/documents/prepare-upload
 *
 * Validates the upload request server-side, generates a server-controlled
 * storage path, and returns a short-lived signed upload URL.
 * The browser uploads directly to Supabase Storage using that URL —
 * no 10 MB file passes through Next.js.
 *
 * TRUST BOUNDARY
 * ──────────────
 * The server derives firm_id from the verified session — never from the body.
 * The server generates document_id and storage_path — never accepts them from
 * the browser. The signed URL is path-specific and time-limited; it can only
 * be used to PUT to exactly the server-chosen path.
 *
 * VALIDATION ORDER
 * ────────────────
 * 1. auth.getUser() — session verification
 * 2. Active profile + firm_id
 * 3. AAL2 confirmed
 * 4. Role check (VIEWER may not upload)
 * 5. Case ownership (RLS + explicit firm check)
 * 6. File metadata (MIME, size, extension, document type)
 * 7. Generate document_id + sanitized storage path
 * 8. Create signed upload URL via admin client
 */

import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { validateUploadRequest, sanitizeFilename } from '@/lib/documents/validate';

export async function POST(request: Request) {
  // ── 1. Parse body ──────────────────────────────────────────────────────────
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }

  const caseId        = typeof body.caseId        === 'string' ? body.caseId.trim()        : '';
  const documentType  = typeof body.documentType  === 'string' ? body.documentType.trim()  : '';
  const originalFilename = typeof body.originalFilename === 'string' ? body.originalFilename : '';
  const mimeType      = typeof body.mimeType      === 'string' ? body.mimeType.trim()      : '';
  const fileSizeBytes = typeof body.fileSizeBytes === 'number' ? body.fileSizeBytes        : 0;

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
  // No PII in any path component.
  const documentId     = crypto.randomUUID();
  const safeFilename   = sanitizeFilename(originalFilename);
  const storagePath    = `${profile.firm_id}/${caseId}/${documentId}/${safeFilename}`;

  // ── 9. Generate signed upload URL via admin client ─────────────────────────
  // The admin client generates a token authorising exactly this path.
  // The browser uses PUT {signedUrl} with Content-Type: {mimeType} to upload.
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

  return NextResponse.json({
    documentId,
    storagePath,
    signedUrl: signedData.signedUrl,
  });
}
