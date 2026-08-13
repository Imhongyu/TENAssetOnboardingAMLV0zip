/**
 * GET /api/documents/[id]/signed-url?action=view|download
 *
 * Generates a short-lived (60-second) signed URL for a private document after
 * verifying the caller's identity, AAL2, firm membership, and document existence.
 *
 * EVENT SEMANTICS — OPTION A
 * ───────────────────────────
 * DOCUMENT_VIEWED and DOCUMENT_DOWNLOADED are logged when the signed URL is
 * successfully generated ("access granted"), not when the browser retrieves
 * the object bytes. The server can authoritatively prove it authorised access;
 * it cannot prove the browser received the file.
 *
 * fn_log_security_event constructs the stored metadata:
 *   { "document_id": "<uuid>", "access_granted": true }
 * Only document_id is passed in p_metadata for DB-level validation.
 *
 * SECURITY
 * ────────
 * • 60-second signed URL — short enough to be effectively single-use
 * • Generated server-side after full auth + AAL2 + firm + doc ownership
 * • Never stored in the database
 * • Storage path comes from the DB record — never from the client
 * • No general authenticated Storage SELECT policy exists — this is the only
 *   access path for private documents
 */

import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { logSecurityEvent } from '@/lib/security/logger';

const SIGNED_URL_EXPIRY_SECONDS = 60;

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: documentId } = await params;
  const url    = new URL(request.url);
  const action = url.searchParams.get('action') === 'download' ? 'download' : 'view';

  // ── 1. Auth ────────────────────────────────────────────────────────────────
  const supabase = await createClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  }

  // ── 2. Resolve profile ─────────────────────────────────────────────────────
  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('id, firm_id, is_active')
    .eq('id', user.id)
    .single();

  if (profileError || !profile?.firm_id || !profile.is_active) {
    return NextResponse.json({ error: 'Profile not found or inactive' }, { status: 403 });
  }

  // ── 3. AAL2 check ──────────────────────────────────────────────────────────
  const { data: aalData, error: aalError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aalError || aalData?.currentLevel !== 'aal2') {
    return NextResponse.json({ error: 'MFA verification required to access documents' }, { status: 403 });
  }

  // ── 4. Fetch document — RLS enforces AAL2 + firm isolation ────────────────
  // The RESTRICTIVE "documents_require_aal2" RLS policy on documents provides
  // a DB-level AAL2 check in addition to the application-level check above.
  // The explicit firm_id filter is defence-in-depth alongside RLS.
  const { data: doc, error: docError } = await supabase
    .from('documents')
    .select('id, firm_id, case_id, storage_bucket, storage_path, original_filename, document_type')
    .eq('id', documentId)
    .eq('firm_id', profile.firm_id)
    .single();

  if (docError || !doc) {
    return NextResponse.json({ error: 'Document not found or access denied' }, { status: 404 });
  }

  // ── 5. Generate signed URL via admin client ────────────────────────────────
  // Storage path is from the DB record — never from the client.
  let adminClient;
  try {
    adminClient = createAdminClient();
  } catch (err) {
    console.error('[signed-url] Admin client unavailable:', err);
    return NextResponse.json({ error: 'Storage service unavailable' }, { status: 503 });
  }

  const downloadOpts = action === 'download'
    ? { download: doc.original_filename }
    : undefined;

  const { data: signedData, error: signedError } = await adminClient.storage
    .from(doc.storage_bucket)
    .createSignedUrl(doc.storage_path, SIGNED_URL_EXPIRY_SECONDS, downloadOpts);

  if (signedError || !signedData?.signedUrl) {
    console.error('[signed-url] createSignedUrl failed:', signedError?.message);
    return NextResponse.json({ error: 'Failed to generate access URL' }, { status: 500 });
  }

  // ── 6. Log access event ────────────────────────────────────────────────────
  // fn_log_security_event constructs safe metadata: { document_id, access_granted: true }
  // Only document_id is passed here for DB-level validation.
  const eventType = action === 'download' ? 'DOCUMENT_DOWNLOADED' : 'DOCUMENT_VIEWED';
  await logSecurityEvent(
    { userId: user.id, firmId: profile.firm_id },
    eventType,
    {
      caseId:   doc.case_id,
      metadata: { document_id: doc.id },
    }
  );

  const expiresAt = new Date(Date.now() + SIGNED_URL_EXPIRY_SECONDS * 1000).toISOString();

  return NextResponse.json({ url: signedData.signedUrl, expiresAt, expiresIn: SIGNED_URL_EXPIRY_SECONDS });
}
