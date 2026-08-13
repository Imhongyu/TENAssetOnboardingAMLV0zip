/**
 * GET /api/documents/[id]/signed-url?action=view|download
 *
 * Generates a short-lived (60-second) signed URL for a private document after
 * verifying the caller's identity, AAL2, firm membership, and document existence.
 *
 * EVENT SEMANTICS — OPTION A (chosen)
 * ────────────────────────────────────
 * DOCUMENT_VIEWED and DOCUMENT_DOWNLOADED are logged when a signed URL is
 * successfully generated (access granted), not when the browser retrieves the
 * object bytes. This server can authoritatively prove it authorised access —
 * it cannot prove the browser received the file (no callback from the CDN).
 *
 * The security event metadata includes `access_granted: true` to make this
 * semantic explicit in the audit record. For regulatory purposes, "access was
 * authorised" is the provable and auditable fact.
 *
 * SECURITY
 * ────────
 * • Signed URLs expire after 60 seconds — effectively single-use
 * • Signed URLs are generated server-side after full auth+AAL2+ownership chain
 * • Signed URLs are NEVER stored in the database
 * • No permanent/public URL for any private document is ever returned
 * • Storage path is fetched from the DB — never trusted from the client
 * • The taml-client-documents bucket has no general browser Storage SELECT
 *   policy — these server-signed URLs are the ONLY access path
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
    return NextResponse.json(
      { error: 'MFA verification required to access documents' },
      { status: 403 }
    );
  }

  // ── 4. Fetch document — RLS enforces firm isolation + AAL2 ────────────────
  // The RLS SELECT policy on documents additionally requires aal = 'aal2'
  // in the JWT, so this query will return zero rows for an AAL1 session.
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
  // Storage path comes from the DB — never from the client.
  // The taml-client-documents bucket is private with no browser SELECT policy;
  // this server-signed URL is the ONLY access path for authenticated users.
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

  // ── 6. Log security event — access granted (Option A semantics) ────────────
  // DOCUMENT_VIEWED / DOCUMENT_DOWNLOADED record that access was authorised
  // (signed URL generated). This is the provable server-side fact. Whether the
  // browser retrieved the bytes is not auditable at this layer.
  const eventType = action === 'download' ? 'DOCUMENT_DOWNLOADED' : 'DOCUMENT_VIEWED';
  await logSecurityEvent(
    { userId: user.id, firmId: profile.firm_id },
    eventType,
    {
      caseId: doc.case_id,
      metadata: {
        document_id:   doc.id,
        document_type: doc.document_type,
        access_granted: true,   // explicit: URL generated, not bytes confirmed received
        expires_in_s:  SIGNED_URL_EXPIRY_SECONDS,
      },
    }
  );

  const expiresAt = new Date(Date.now() + SIGNED_URL_EXPIRY_SECONDS * 1000).toISOString();

  return NextResponse.json({
    url:       signedData.signedUrl,
    expiresAt,
    expiresIn: SIGNED_URL_EXPIRY_SECONDS,
  });
}
