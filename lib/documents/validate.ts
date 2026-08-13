/**
 * Server-side document validation utilities.
 * Used by API routes — NEVER imported by client components.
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

/** Blocked filename extensions — checked in addition to MIME type */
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
 * Called server-side — trusts the browser-declared MIME type as a first check;
 * the bucket-level MIME restrictions provide an additional enforcement layer.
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
