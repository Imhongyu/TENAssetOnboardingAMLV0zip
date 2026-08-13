/**
 * Upload Intent Token — server-side only.
 *
 * PROBLEM SOLVED (item 8 / "Upload Intent Integrity")
 * ─────────────────────────────────────────────────────
 * After prepare-upload returns a signed upload URL, the browser directly PUTs
 * the file to Supabase Storage. The finalize endpoint must then trust that the
 * document being finalized is exactly the one that was authorised — not a
 * swapped documentId, case, path, or firm supplied by a manipulated browser.
 *
 * DESIGN CHOICE: Option B — server-signed HMAC token (stateless)
 * ────────────────────────────────────────────────────────────────
 * prepare-upload encodes all non-sensitive upload intent fields into a JSON
 * payload, base64url-encodes it, and HMAC-SHA256-signs it with SESSION_SECRET.
 * The combined token (`{base64url}.{hex-hmac}`) is returned to the browser and
 * sent back verbatim in the finalize request.
 *
 * finalize verifies the HMAC using timingSafeEqual before trusting ANY field
 * from the payload. If the HMAC is invalid or expired, the request is rejected.
 * All upload intent fields (userId, firmId, caseId, documentId, storagePath,
 * mimeType, documentType, originalFilename, fileSizeBytes) are taken from the
 * verified token — never from additional browser-supplied body fields.
 *
 * Advantages over a DB intent table:
 *   • No extra schema, no cleanup job needed
 *   • Stateless horizontal scalability
 *   • Intent automatically expires (15-minute window)
 *   • Cryptographically bound — cannot be forged without SESSION_SECRET
 *
 * SECURITY CONSTRAINTS
 * ─────────────────────
 * • SESSION_SECRET must be ≥ 32 bytes of entropy (set in Replit Secrets)
 * • NEVER include: passwords, TOTP codes, JWT/session tokens, Supabase keys,
 *   file contents, or extracted text in the payload
 * • storagePath is included because it is non-sensitive (UUIDs only) and
 *   needs to be bound to the identity of the authorised intent
 * • sha256 is NOT included — it is computed server-side after upload
 *
 * NEVER import this module in client components ('use client').
 */

import { createHmac, timingSafeEqual } from 'crypto';

/** How long an intent token remains valid after issuance (milliseconds) */
const INTENT_EXPIRY_MS = 15 * 60 * 1000; // 15 minutes

export interface UploadIntent {
  /** Token schema version — reject unknown versions */
  v: 1;
  /** auth.uid() from the session that issued prepare-upload */
  userId: string;
  /** firm_id from the issuing user's profile */
  firmId: string;
  /** Case ID validated against firmId during prepare-upload */
  caseId: string;
  /** Server-generated UUID for this document */
  documentId: string;
  /** Server-generated canonical storage path */
  storagePath: string;
  /** Validated MIME type declared by the browser */
  mimeType: string;
  /** Validated document type */
  documentType: string;
  /** Original (un-sanitized) filename from the browser */
  originalFilename: string;
  /** Declared file size in bytes (validated in prepare-upload) */
  fileSizeBytes: number;
  /** Unix timestamp (ms) after which this token is invalid */
  exp: number;
}

/**
 * Create a signed upload intent token.
 * Called only in prepare-upload after all server-side validations pass.
 */
export function createIntentToken(intent: Omit<UploadIntent, 'v' | 'exp'>): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 16) {
    throw new Error('SESSION_SECRET is missing or too short for intent signing');
  }

  const payload: UploadIntent = {
    v:   1,
    exp: Date.now() + INTENT_EXPIRY_MS,
    ...intent,
  };

  // Canonical JSON with explicit key order — ensures consistent HMAC input
  const payloadJson = JSON.stringify(payload, [
    'v', 'exp', 'userId', 'firmId', 'caseId', 'documentId',
    'storagePath', 'mimeType', 'documentType', 'originalFilename', 'fileSizeBytes',
  ]);
  const payloadB64 = Buffer.from(payloadJson, 'utf-8').toString('base64url');
  const hmac = createHmac('sha256', secret).update(payloadB64).digest('hex');

  return `${payloadB64}.${hmac}`;
}

export interface VerifyResult {
  ok: true;
  intent: UploadIntent;
}

export interface VerifyError {
  ok: false;
  reason: string;
}

/**
 * Verify an intent token returned by the browser.
 * Returns the decoded intent if valid, or an error reason.
 *
 * Always use timingSafeEqual to prevent timing-oracle attacks on the HMAC.
 */
export function verifyIntentToken(token: string): VerifyResult | VerifyError {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 16) {
    return { ok: false, reason: 'Server misconfiguration: SESSION_SECRET unavailable' };
  }

  if (typeof token !== 'string' || !token.includes('.')) {
    return { ok: false, reason: 'Malformed intent token' };
  }

  const dotIdx = token.lastIndexOf('.');
  const payloadB64 = token.slice(0, dotIdx);
  const receivedHmac = token.slice(dotIdx + 1);

  // Compute expected HMAC
  const expectedHmac = createHmac('sha256', secret).update(payloadB64).digest('hex');

  // Constant-time comparison to prevent timing attacks
  let hmacValid = false;
  try {
    const receivedBuf = Buffer.from(receivedHmac, 'hex');
    const expectedBuf = Buffer.from(expectedHmac, 'hex');
    if (receivedBuf.length === expectedBuf.length) {
      hmacValid = timingSafeEqual(receivedBuf, expectedBuf);
    }
  } catch {
    return { ok: false, reason: 'Intent token HMAC verification failed' };
  }

  if (!hmacValid) {
    return { ok: false, reason: 'Intent token HMAC verification failed' };
  }

  // Decode and parse payload — safe because HMAC is verified
  let intent: UploadIntent;
  try {
    const payloadJson = Buffer.from(payloadB64, 'base64url').toString('utf-8');
    intent = JSON.parse(payloadJson) as UploadIntent;
  } catch {
    return { ok: false, reason: 'Intent token payload decode failed' };
  }

  // Schema version check
  if (intent.v !== 1) {
    return { ok: false, reason: `Unknown intent token version: ${intent.v}` };
  }

  // Expiry check
  if (Date.now() > intent.exp) {
    return { ok: false, reason: 'Intent token has expired (15-minute window)' };
  }

  // Required field presence
  if (!intent.userId || !intent.firmId || !intent.caseId ||
      !intent.documentId || !intent.storagePath || !intent.mimeType ||
      !intent.documentType || !intent.originalFilename) {
    return { ok: false, reason: 'Intent token missing required fields' };
  }

  return { ok: true, intent };
}
