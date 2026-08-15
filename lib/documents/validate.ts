/**
 * Server-side document validation utilities.
 * Used by API routes — NEVER imported by client components.
 *
 * ⚠ LIMITATION: Magic-byte validation confirms the file has a recognised
 * header for the declared type. It is NOT malware scanning. This layer is not
 * production-ready for real client documents until a malware scanning /
 * quarantine step is added. SYNTHETIC FILES ONLY for Phase 2.
 */

export const ALLOWED_MIME_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
] as const;

export const ALLOWED_DOCUMENT_TYPES = [
  'Identity Document',
  'Address Proof',
  'Bank Statement',
  'Portfolio Statement',
  'Corporate Document',
  'Source of Wealth',
  'Source of Funds',
  'Subscription Document',
  'Financial Statement',
  'Other',
] as const;

/**
 * Canonical mapping from MIME type to allowed filename extensions.
 *
 * Used by validateUploadRequest() (prepare-upload) and
 * checkExtensionMimeConsistency() (finalize, defence-in-depth) to enforce
 * that the filename extension matches the declared MIME type.
 *
 * Extensions are lowercase and include the leading dot.
 * This map covers every type in ALLOWED_MIME_TYPES.
 */
export const MIME_TO_EXTENSIONS: Record<string, readonly string[]> = {
  'application/pdf': ['.pdf'],
  'image/jpeg':      ['.jpg', '.jpeg'],
  'image/png':       ['.png'],
};

/** Blocked filename extensions — checked client-side and in prepare-upload */
const BLOCKED_EXTENSIONS = new Set([
  '.exe', '.js', '.mjs', '.cjs', '.ts', '.jsx', '.tsx',
  '.html', '.htm', '.xml', '.svg',
  '.zip', '.rar', '.7z', '.tar', '.gz', '.bz2',
  '.docm', '.xlsm', '.pptm', '.xltm', '.dotm',
  '.sh', '.bash', '.zsh', '.bat', '.cmd', '.ps1', '.psm1', '.psd1',
  '.vbs', '.vbe', '.wsf', '.wsh',
  '.jar', '.war', '.ear', '.class',
  '.py', '.rb', '.php', '.pl', '.cgi',
  '.dll', '.so', '.dylib',
  '.app', '.dmg', '.iso', '.img',
]);

export const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

/** Minimum magic-byte buffer length required to identify any allowed type */
const MIN_MAGIC_BYTES = 8;

/**
 * File magic-byte signatures for allowed MIME types.
 * Used server-side in the finalize route after downloading the uploaded object.
 *
 * ⚠ LIMITATION: Confirms the file begins with a recognised header — not a
 * guarantee of file integrity or absence of malware. Synthetic files only.
 */
const MAGIC_SIGNATURES: Record<string, (bytes: Uint8Array) => boolean> = {
  'application/pdf': (b) =>
    // %PDF
    b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46,

  'image/jpeg': (b) =>
    // FF D8 FF
    b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF,

  'image/png': (b) =>
    // 89 50 4E 47 0D 0A 1A 0A
    b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47 &&
    b[4] === 0x0D && b[5] === 0x0A && b[6] === 0x1A && b[7] === 0x0A,
};

/**
 * Check whether the first bytes of a buffer match the declared MIME type's
 * magic signature.
 *
 * Called server-side after downloading the uploaded object from Storage.
 * Returns false if the buffer is too small or the type is unrecognised.
 */
export function checkMagicBytes(buffer: ArrayBuffer, declaredMimeType: string): boolean {
  if (buffer.byteLength < MIN_MAGIC_BYTES) return false;
  const checker = MAGIC_SIGNATURES[declaredMimeType];
  if (!checker) return false;
  return checker(new Uint8Array(buffer));
}

/**
 * Returns the lowercase file extension including the leading dot, or ''.
 * Example: getExtension('report.PDF') → '.pdf'
 */
export function getExtension(filename: string): string {
  const dot = filename.lastIndexOf('.');
  return dot >= 0 ? filename.slice(dot).toLowerCase() : '';
}

/**
 * Check whether a filename's extension is consistent with the declared MIME type.
 *
 * Returns true when the extension is in MIME_TO_EXTENSIONS[mimeType].
 * Returns true when mimeType is not in MIME_TO_EXTENSIONS (unknown — no rule applied).
 * Returns false when the extension is absent or maps to a different MIME type.
 *
 * Called at prepare-upload (inside validateUploadRequest) and at finalize
 * (defence-in-depth, using the stored intent's original_filename + declared MIME).
 */
export function checkExtensionMimeConsistency(filename: string, mimeType: string): boolean {
  const allowedExts = MIME_TO_EXTENSIONS[mimeType];
  if (allowedExts === undefined) return true; // MIME not in canonical map — no rule
  const ext = getExtension(filename);
  return allowedExts.includes(ext);
}

/**
 * Sanitise an original filename to a safe storage-path component.
 *
 * Changes from the earlier version:
 *   • Extracts the file extension BEFORE sanitizing, then re-attaches it so
 *     a long stem cannot cause truncation to swallow the extension.
 *   • Only .pdf, .jpg, .jpeg, .png are preserved; all other extensions are
 *     treated as part of the stem and sanitized along with it.
 *   • Total sanitized filename length is guaranteed ≤ 200 characters.
 *
 * Invariants maintained from the original version:
 *   • No directory separators (/ or \) can survive.
 *   • No traversal tokens (.. sequences) can create additional path segments.
 *   • No control characters, null bytes, or non-ASCII-safe characters.
 *   • No leading dots (hidden-file pattern).
 *   • Result is never empty.
 */
export function sanitizeFilename(raw: string): string {
  // ── Step 1: Extract a known safe extension BEFORE sanitizing ─────────────
  // Uses MIME_TO_EXTENSIONS values as the authoritative safe extension set.
  // If the raw extension is not in that set (e.g. .exe, .docx, .sh, or no
  // extension at all), the entire raw string is treated as the stem.
  const rawExt = getExtension(raw);
  const safeExtensions = new Set<string>(
    Object.values(MIME_TO_EXTENSIONS).flat()
  );
  const preservedExt = safeExtensions.has(rawExt) ? rawExt : '';
  // Remove the extension from the end of raw before sanitizing the stem.
  // slice(0, negative) behaves as slice(0, 0) → '' for a string shorter than
  // the extension, which the empty-stem fallback below handles correctly.
  const rawStem = preservedExt
    ? raw.slice(0, raw.length - preservedExt.length)
    : raw;

  // ── Step 2: Sanitize the stem ─────────────────────────────────────────────
  const sanitizedStem = rawStem
    .replace(/[/\\]/g, '')              // no directory separators
    .replace(/\.\./g, '')               // no double dots
    .replace(/[\x00-\x1f\x7f]/g, '')   // no control characters
    .replace(/\0/g, '')                 // no null bytes
    .replace(/[^\w.\-]/g, '_')          // only word chars, dot, hyphen
    .replace(/^\.+/, '');               // no leading dots (hidden files)

  // ── Step 3: Truncate stem so that total length ≤ 200 characters ──────────
  // preservedExt is at most 5 chars (.jpeg), so maxStemLength ≥ 195.
  const maxStemLength = 200 - preservedExt.length;
  const truncatedStem = sanitizedStem.slice(0, maxStemLength);

  // ── Step 4: Build result — stem must not be empty ─────────────────────────
  return (truncatedStem || 'document') + preservedExt;
}

export interface ValidationResult {
  ok: boolean;
  error?: string;
  /**
   * Machine-readable rejection code matching the DB-whitelisted reason_code
   * values in fn_log_security_event (v_allowed_reason_codes in migration 005,
   * extended by migration 009). Present only when ok is false.
   * Used by the prepare-upload route to log DOCUMENT_UPLOAD_REJECTED events.
   */
  reasonCode?: string;
}

/**
 * Validate a file upload request before generating a signed URL.
 * Called server-side in prepare-upload.
 *
 * Returns { ok: true } on success, or { ok: false, error, reasonCode } on
 * rejection. reasonCode values correspond to the DB-whitelisted reason_code
 * set in fn_log_security_event; the prepare-upload route logs them into
 * security_events via DOCUMENT_UPLOAD_REJECTED.
 *
 * Validation order:
 *   1. File size > 0
 *   2. File size ≤ 10 MB
 *   3. MIME type in ALLOWED_MIME_TYPES
 *   4. Extension not in BLOCKED_EXTENSIONS
 *   5. Extension consistent with declared MIME (MIME_TO_EXTENSIONS)  ← NEW
 *   6. Document type in ALLOWED_DOCUMENT_TYPES
 */
export function validateUploadRequest(params: {
  mimeType: string;
  fileSizeBytes: number;
  originalFilename: string;
  documentType: string;
}): ValidationResult {
  const { mimeType, fileSizeBytes, originalFilename, documentType } = params;

  if (fileSizeBytes <= 0) {
    return { ok: false, error: 'File must not be empty.', reasonCode: 'ZERO_BYTE_FILE' };
  }

  if (fileSizeBytes > MAX_FILE_SIZE_BYTES) {
    return { ok: false, error: 'File exceeds the 10 MB limit.', reasonCode: 'FILE_TOO_LARGE' };
  }

  if (!ALLOWED_MIME_TYPES.includes(mimeType as never)) {
    return {
      ok: false,
      error: `File type '${mimeType}' is not permitted. Allowed: PDF, JPEG, PNG.`,
      reasonCode: 'INVALID_MIME',
    };
  }

  const ext = getExtension(originalFilename);
  if (BLOCKED_EXTENSIONS.has(ext)) {
    return {
      ok: false,
      error: `File extension '${ext}' is not permitted.`,
      reasonCode: 'INVALID_EXTENSION',
    };
  }

  // Extension-vs-MIME consistency (Fix 1).
  // The MIME type passed the allowlist above, so MIME_TO_EXTENSIONS[mimeType]
  // is always defined here. A .pdf name with image/png MIME (and vice versa)
  // is rejected both here and in finalize (defence-in-depth).
  if (!checkExtensionMimeConsistency(originalFilename, mimeType)) {
    return {
      ok: false,
      error: 'The file extension does not match the declared file type.',
      reasonCode: 'INVALID_EXTENSION',
    };
  }

  if (!ALLOWED_DOCUMENT_TYPES.includes(documentType as never)) {
    // No reasonCode — document category is a form field, not a file-security
    // issue; it has no corresponding DB-whitelisted reason_code.
    return { ok: false, error: 'Invalid document type.' };
  }

  return { ok: true };
}
