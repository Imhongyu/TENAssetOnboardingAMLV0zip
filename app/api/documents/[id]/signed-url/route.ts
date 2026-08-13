/**
 * POST /api/documents/[id]/signed-url?action=view|download
 *
 * Generates a short-lived (60-second) signed URL for a private document after
 * verifying the caller's identity, AAL2, firm membership, and document existence.
 *
 * WHY POST (NOT GET)
 * ──────────────────
 * RFC 7231 §4.2.1 classifies GET as safe and idempotent. HTTP intermediaries
 * (reverse proxies, CDNs, the Replit mTLS proxy layer) are permitted to retry
 * GET requests automatically on connection errors or timeouts. This endpoint
 * has a non-idempotent side effect — logging a DOCUMENT_VIEWED / DOCUMENT_DOWNLOADED
 * security event — so a proxy retry of a GET would log the event twice for one
 * user action. POST is not safe/idempotent; no compliant intermediary may
 * auto-retry it.
 *
 * IDEMPOTENCY (BELT-AND-SUSPENDERS)
 * ───────────────────────────────────
 * The client sends a per-button-press `idempotencyKey` (crypto.randomUUID()) in
 * the request body. The server maintains a module-level in-memory Map keyed by
 * `userId:documentId:action:idempotencyKey` with a 90-second TTL. If the same
 * compound key arrives twice within that window, the signed URL is still returned
 * but the security event is not logged a second time. This is narrowly scoped to
 * this one endpoint and touches no database schema.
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

// ── Narrow in-memory idempotency store (document access events only) ──────────
// Key: `${userId}:${documentId}:${action}:${idempotencyKey}`
// Value: expiry timestamp (ms since epoch)
//
// This is a last-resort deduplication layer. The primary protection is the POST
// method (proxies do not auto-retry POST). This store catches any edge-case
// where the same body reaches the handler twice within IDEMPOTENCY_WINDOW_MS.
// Module-level — shared across requests within one Node.js worker process.
// Does not persist across restarts or scale horizontally, which is acceptable:
// the window is short (90 s) and the only consequence of a miss is an extra
// security event row, not a security breach.
const _accessIdempotencyStore = new Map<string, number>();
const IDEMPOTENCY_WINDOW_MS = 90_000; // 90 seconds

/**
 * Returns true if this (key) has been seen within the idempotency window
 * (i.e. this is a duplicate). On first call for a key: records it and returns
 * false. Lazily prunes expired entries on every call.
 */
function _checkAccessIdempotency(key: string): boolean {
  const now = Date.now();
  // Lazy prune — O(n) but n stays tiny (one entry per active user action)
  for (const [k, expiry] of _accessIdempotencyStore) {
    if (expiry <= now) _accessIdempotencyStore.delete(k);
  }
  if (_accessIdempotencyStore.has(key)) return true; // duplicate
  _accessIdempotencyStore.set(key, now + IDEMPOTENCY_WINDOW_MS);
  return false;
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: documentId } = await params;
  const url    = new URL(request.url);
  const action = url.searchParams.get('action') === 'download' ? 'download' : 'view';

  // ── Parse idempotency key from body ───────────────────────────────────────
  let idempotencyKey: string | undefined;
  try {
    const body = await request.json();
    if (typeof body?.idempotencyKey === 'string' && body.idempotencyKey.length > 0) {
      idempotencyKey = body.idempotencyKey;
    }
  } catch { /* body absent or not JSON — idempotency key will be absent */ }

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

  // ── 6. Idempotency check — skip duplicate logging if same key seen again ───
  // The primary anti-duplication measure is the POST method (proxies must not
  // auto-retry POST). This in-memory check is the belt-and-suspenders layer.
  //
  // A duplicate is only possible if:
  //   (a) the network layer retried despite POST (non-compliant middleware), or
  //   (b) the client sent the same idempotencyKey twice (client bug).
  // In either case: still return the signed URL so the user can access the doc,
  // but skip logging so exactly one DOCUMENT_VIEWED/DOWNLOADED event is recorded.
  const eventType  = action === 'download' ? 'DOCUMENT_DOWNLOADED' : 'DOCUMENT_VIEWED';
  const dedupKey   = idempotencyKey ? `${user.id}:${documentId}:${action}:${idempotencyKey}` : null;
  const isDuplicate = dedupKey ? _checkAccessIdempotency(dedupKey) : false;

  if (!isDuplicate) {
    // fn_log_security_event constructs safe metadata: { document_id, access_granted: true }
    // Only document_id is passed here for DB-level validation.
    await logSecurityEvent(
      { userId: user.id, firmId: profile.firm_id },
      eventType,
      {
        caseId:   doc.case_id,
        metadata: { document_id: doc.id },
      }
    );
  } else {
    console.warn(
      `[signed-url] Duplicate ${eventType} suppressed — idempotencyKey="${idempotencyKey}" ` +
      `user="${user.id}" doc="${documentId}" action="${action}"`
    );
  }

  const expiresAt = new Date(Date.now() + SIGNED_URL_EXPIRY_SECONDS * 1000).toISOString();

  return NextResponse.json({ url: signedData.signedUrl, expiresAt, expiresIn: SIGNED_URL_EXPIRY_SECONDS });
}
