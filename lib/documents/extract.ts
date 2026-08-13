/**
 * Server-side document text extraction — Phase 2B.
 *
 * TRUST BOUNDARY
 * ──────────────
 * This module runs exclusively on the trusted Next.js server.
 * It NEVER exposes extracted_text to the browser:
 *   • the API route that calls this module returns only metadata + candidate
 *     field names/values to the browser, not the raw extracted text.
 *   • extracted_text is stored DB-side via fn_record_extraction and is never
 *     included in the JSON response to the client.
 *
 * PRIVACY RULES (enforced by callers and DB function)
 * ─────────────────────────────────────────────────────
 * • NEVER copy extracted_text into audit_events or security_events.
 * • NEVER put extracted_text into console.log (only character counts / status).
 * • NEVER put extracted_text into URLs or query strings.
 *
 * SCOPE LIMIT — Phase 2B V1
 * ──────────────────────────
 * • PDF: text extraction via pdf-parse v2 class API (text-based PDFs only).
 * • JPEG / PNG: returns OCR_REQUIRED immediately — no fake extraction.
 * • Scanned / image-only PDFs (< 100 meaningful characters): OCR_REQUIRED.
 * • Encrypted / corrupted PDFs: FAILED with a safe error code.
 * • No OCR, no external LLM, no OpenAI, no Gemini in this phase.
 *
 * LIBRARY — pdf-parse v2 class API
 * ──────────────────────────────────
 * pdf-parse 2.x exposes a PDFParse class rather than a callable function.
 * Usage:
 *   const parser = new PDFParse({ data: nodeBuffer });
 *   const result = await parser.getText();   // { text: string; total: number }
 *   await parser.destroy();                  // always called in finally
 *
 * next.config.js lists 'pdf-parse' and '@napi-rs/canvas' in serverExternalPackages
 * so that Turbopack delegates resolution to native Node rather than bundling them.
 */

// pdf-parse v2 exports a PDFParse class, not a callable function.
// serverExternalPackages in next.config.js ensures this is resolved by the
// host Node runtime so that @napi-rs/canvas (used internally by pdfjs-dist)
// loads its native binding rather than hitting a Turbopack bundle boundary.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { PDFParse } = require('pdf-parse') as {
  PDFParse: new (options: { data: Buffer }) => {
    getText(): Promise<{ text: string; total: number }>;
    destroy(): Promise<void>;
  };
};

export type ExtractionOutcome = 'EXTRACTED' | 'OCR_REQUIRED' | 'FAILED';

export interface ExtractionResult {
  /** Terminal status of the extraction attempt. */
  status: ExtractionOutcome;
  /** Number of pages in the PDF. Null for images or on parse failure. */
  pageCount?: number | null;
  /**
   * Number of meaningful characters after whitespace normalisation.
   * Callers should use this for OCR_REQUIRED threshold logic, not extracted_text.length.
   */
  characterCount?: number | null;
  /**
   * Raw extracted text — stored DB-side by fn_record_extraction.
   * NEVER included in API responses to the browser.
   * NEVER logged (server or client).
   */
  extractedText?: string | null;
  /** Whitelisted code for FAILED outcomes. Safe to store and return. */
  failureCode?: string | null;
  /** Human-readable safe message for FAILED outcomes. No PII or stack traces. */
  failureSafeMessage?: string | null;
}

/**
 * Minimum character count after whitespace normalisation considered "meaningful
 * selectable text". PDFs below this threshold are treated as image-only and
 * returned as OCR_REQUIRED rather than EXTRACTED.
 *
 * Rationale: a PDF with < 100 printable characters is almost certainly scanned
 * or composed of embedded images. 100 is a conservative lower bound that avoids
 * false OCR_REQUIRED for very short text-only documents (e.g. a 1-line cert).
 */
const MIN_MEANINGFUL_CHAR_COUNT = 100;

/**
 * Extract text from an ArrayBuffer whose MIME type was validated upstream.
 *
 * @param buffer   — ArrayBuffer downloaded from private Storage by the server
 * @param mimeType — validated MIME ('application/pdf' | 'image/jpeg' | 'image/png')
 * @returns        ExtractionResult — caller stores .extractedText DB-side; never logs it
 */
export async function extractFromBuffer(
  buffer: ArrayBuffer,
  mimeType: string
): Promise<ExtractionResult> {

  // ── Images: OCR is a future phase ─────────────────────────────────────────
  if (mimeType === 'image/jpeg' || mimeType === 'image/png') {
    return { status: 'OCR_REQUIRED', pageCount: null, characterCount: null };
  }

  // ── PDF ────────────────────────────────────────────────────────────────────
  if (mimeType === 'application/pdf') {
    const nodeBuffer = Buffer.from(buffer);
    const parser = new PDFParse({ data: nodeBuffer });

    try {
      const result = await parser.getText();

      const rawText: string = typeof result.text === 'string' ? result.text : '';

      // Page count: accept only a finite positive integer from the parser.
      // Do not invent or default a page count.
      const pageCount: number | null =
        typeof result.total === 'number' &&
        Number.isFinite(result.total) &&
        result.total > 0
          ? result.total
          : null;

      // Normalise for counting: collapse internal whitespace
      const normalisedText = rawText.replace(/\s+/g, ' ').trim();
      const characterCount = normalisedText.length;

      // Image-only / scanned PDF: fewer than MIN_MEANINGFUL_CHAR_COUNT characters
      if (characterCount < MIN_MEANINGFUL_CHAR_COUNT) {
        // IMPORTANT: do not log rawText or normalisedText content.
        console.info(
          `[extract] PDF has ${characterCount} chars after normalisation — below threshold; ` +
          `pages=${pageCount ?? 'unknown'}; treating as OCR_REQUIRED`
        );
        return {
          status: 'OCR_REQUIRED',
          pageCount,
          characterCount,
          extractedText: null,
        };
      }

      // Meaningful text found — log only safe metadata, never content.
      console.info(
        `[extract] PDF extracted successfully; pages=${pageCount ?? 'unknown'}; ` +
        `chars=${characterCount} (text content not logged)`
      );
      return {
        status: 'EXTRACTED',
        pageCount,
        characterCount,
        extractedText: rawText,    // stored DB-side; never included in API response
      };

    } catch (err: unknown) {
      // Truncate to 200 chars to prevent any accidental content leakage via
      // error messages that may embed fragments of the PDF stream.
      const safeErrMsg = err instanceof Error ? err.message.slice(0, 200) : 'unknown';
      const safeErrClass = err instanceof Error ? err.constructor.name : 'UnknownError';
      console.error(
        `[extract] pdf-parse failed (no document content logged): ` +
        `${safeErrClass} — ${safeErrMsg}`
      );

      // Distinguish encrypted/invalid PDFs from generic processing failures.
      const isParseFail =
        safeErrMsg.toLowerCase().includes('invalid pdf') ||
        safeErrMsg.toLowerCase().includes('encrypted') ||
        safeErrMsg.toLowerCase().includes('password');

      return {
        status: 'FAILED',
        failureCode: isParseFail ? 'PDF_INVALID_OR_ENCRYPTED' : 'PDF_PARSE_ERROR',
        failureSafeMessage: isParseFail
          ? 'The PDF appears to be encrypted, password-protected, or structurally invalid. Please re-upload a standard text-based PDF.'
          : 'PDF text extraction failed due to a processing error. The document may be corrupted. Try re-uploading.',
      };

    } finally {
      // parser.destroy() is always called — even when getText() throws.
      await parser.destroy();
    }
  }

  // ── Unsupported MIME (should not reach here after upstream validation) ─────
  return {
    status: 'FAILED',
    failureCode: 'UNSUPPORTED_MIME',
    failureSafeMessage: 'Unsupported file type for text extraction.',
  };
}
