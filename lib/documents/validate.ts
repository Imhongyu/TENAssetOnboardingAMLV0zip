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
  'Other',
] as const;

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
 * Sanitise an original filename to a safe storage-path component.
 * Strips path traversal, control characters, and non-safe Unicode.
 * Returns a non-empty string safe for use in a storage path.
 */
export function sanitizeFilename(raw: string): string {
  const name = raw
    .replace(/[/\\]/g, '')              // no directory separators
    .replace(/\.\./g, '')               // no double dots
    .replace(/[\x00-\x1f\x7f]/g, '')   // no control characters
    .replace(/\0/g, '')                 // no null bytes
    .replace(/[^\w.\-]/g, '_')          // only word chars, dot, hyphen
    .replace(/^\.+/, '')                // no leading dots (hidden files)
    .slice(0, 200);                     // max length
  return name || 'document';
}

/** Returns the lowercase file extension including the leading dot, or '' */
function getExtension(filename: string): string {
  const dot = filename.lastIndexOf('.');
  return dot >= 0 ? filename.slice(dot).toLowerCase() : '';
}

export interface ValidationResult {
  ok: boolean;
  error?: string;
}

/**
 * Validate a file upload request before generating a signed URL.
 * Called server-side in prepare-upload.
 */
export function validateUploadRequest(params: {
  mimeType: string;
  fileSizeBytes: number;
  originalFilename: string;
  documentType: string;
}): ValidationResult {
  const { mimeType, fileSizeBytes, originalFilename, documentType } = params;

  if (fileSizeBytes <= 0) {
    return { ok: false, error: 'File must not be empty.' };
  }

  if (fileSizeBytes > MAX_FILE_SIZE_BYTES) {
    return { ok: false, error: 'File exceeds the 10 MB limit.' };
  }

  if (!ALLOWED_MIME_TYPES.includes(mimeType as never)) {
    return {
      ok: false,
      error: `File type '${mimeType}' is not permitted. Allowed: PDF, JPEG, PNG.`,
    };
  }

  const ext = getExtension(originalFilename);
  if (BLOCKED_EXTENSIONS.has(ext)) {
    return {
      ok: false,
      error: `File extension '${ext}' is not permitted.`,
    };
  }

  if (!ALLOWED_DOCUMENT_TYPES.includes(documentType as never)) {
    return { ok: false, error: 'Invalid document type.' };
  }

  return { ok: true };
}
