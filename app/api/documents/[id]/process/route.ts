/**
 * POST /api/documents/[id]/process
 *
 * Initiates server-side text extraction for a private document.
 *
 * TRUST MODEL
 * ───────────
 * • Browser supplies: nothing beyond the session cookie (document ID is in the URL).
 * • Server verifies: auth.getUser() + active profile + role + AAL2 + firm/case/document
 *   ownership — all from authoritative server-side sources.
 * • Server obtains the Storage object using the admin client (service-role credential
 *   never reaches the browser).
 * • extracted_text is stored DB-side via fn_record_extraction and is NEVER included
 *   in the response body returned to the browser.
 * • Source snippets in candidate fields are short (≤ 150 chars) and shown in the
 *   verification UI under AAL2 only.
 *
 * ROLES PERMITTED TO PROCESS
 * ───────────────────────────
 * ADMIN, COMPLIANCE_OFFICER, RELATIONSHIP_MANAGER
 * VIEWER: read-only — rejected here with 403.
 *
 * VERSIONING
 * ──────────
 * Each invocation creates a new extraction version (computed by fn_record_extraction).
 * Prior versions are never overwritten. Reprocessing a document is safe and creates
 * version N+1 alongside existing versions.
 *
 * EXTRACTION SCOPE — Phase 2B V1
 * ───────────────────────────────
 * • text-based PDFs → EXTRACTED + candidate fields
 * • image-only / scanned PDFs (< 100 chars) → OCR_REQUIRED (no fake text)
 * • JPEG / PNG → OCR_REQUIRED immediately
 * • Encrypted / corrupt PDFs → FAILED with safe error code
 * • No OCR, no LLM, no OpenAI, no Gemini in this phase
 */

import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { logSecurityEvent } from '@/lib/security/logger';
import { extractFromBuffer } from '@/lib/documents/extract';
import { extractCandidateFields } from '@/lib/documents/fields';
import type { DocumentType } from '@/types/database';

// Extractor identity — written into document_extractions for audit purposes.
const EXTRACTOR_NAME    = 'pdf-parse';
const EXTRACTOR_VERSION = '3.x';   // major version; exact patch resolved at runtime

const PROCESSING_ROLES = ['ADMIN', 'COMPLIANCE_OFFICER', 'RELATIONSHIP_MANAGER'] as const;

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: documentId } = await params;

  // ── 1. Auth ────────────────────────────────────────────────────────────────
  const supabase = await createClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  }

  // ── 2. Profile ─────────────────────────────────────────────────────────────
  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('id, firm_id, role, is_active')
    .eq('id', user.id)
    .single();

  if (profileError || !profile?.firm_id || !profile.is_active) {
    return NextResponse.json({ error: 'Profile not found or inactive' }, { status: 403 });
  }

  // ── 3. Role ────────────────────────────────────────────────────────────────
  if (!PROCESSING_ROLES.includes(profile.role as typeof PROCESSING_ROLES[number])) {
    return NextResponse.json(
      { error: 'Insufficient permissions. VIEWER role cannot initiate document processing.' },
      { status: 403 }
    );
  }

  // ── 4. AAL2 ───────────────────────────────────────────────────────────────
  const { data: aalData, error: aalError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aalError || aalData?.currentLevel !== 'aal2') {
    return NextResponse.json({ error: 'MFA verification required to process documents' }, { status: 403 });
  }

  // ── 5. Admin client ────────────────────────────────────────────────────────
  let adminClient: ReturnType<typeof createAdminClient>;
  try {
    adminClient = createAdminClient();
  } catch (err) {
    console.error('[process] Admin client unavailable:', err);
    return NextResponse.json({ error: 'Service unavailable' }, { status: 503 });
  }

  // ── 6. Load document — firm + case ownership verified ─────────────────────
  // Use the user SSR client so RLS (including the AAL2 restrictive policy) applies.
  // This also confirms the document belongs to the user's firm.
  const { data: doc, error: docError } = await supabase
    .from('documents')
    .select('id, firm_id, case_id, storage_bucket, storage_path, mime_type, document_type, status')
    .eq('id', documentId)
    .eq('firm_id', profile.firm_id)
    .single();

  if (docError || !doc) {
    return NextResponse.json({ error: 'Document not found or access denied' }, { status: 404 });
  }

  // ── 7. Download object from Storage (server-side, admin client) ───────────
  // storage_path comes from the DB — never from the browser.
  // The admin client is used so the object is fetched under the service-role
  // credential; the signed URL is never exposed to the browser.
  const { data: blob, error: downloadError } = await adminClient.storage
    .from(doc.storage_bucket)
    .download(doc.storage_path);

  if (downloadError || !blob) {
    console.error('[process] Storage download failed:', downloadError?.message);
    return NextResponse.json(
      { error: 'Failed to retrieve document from storage. Please try again.' },
      { status: 502 }
    );
  }

  const fileBuffer = await blob.arrayBuffer();

  // ── 8. Server-side text extraction ────────────────────────────────────────
  // extractFromBuffer never logs extracted_text content.
  const extraction = await extractFromBuffer(fileBuffer, doc.mime_type);

  // ── 9. Rule-based candidate field extraction ───────────────────────────────
  // Only run for EXTRACTED status (meaningful text found).
  // NEVER fabricate values — patterns return null if they do not match.
  let candidateFields: ReturnType<typeof extractCandidateFields> = [];
  if (extraction.status === 'EXTRACTED' && extraction.extractedText) {
    try {
      candidateFields = extractCandidateFields(
        extraction.extractedText,
        doc.document_type as DocumentType
      );
    } catch (err) {
      // Field extraction failure must not block recording the extraction result.
      console.error('[process] Field extraction error (no text logged):', err instanceof Error ? err.message : 'unknown');
      candidateFields = [];
    }
  }

  // ── 10. Atomic DB write via fn_record_extraction ───────────────────────────
  // This SECURITY DEFINER function:
  //   a. Validates document/firm/case ownership
  //   b. Computes next version (SELECT MAX(version) + 1)
  //   c. INSERTs document_extractions row
  //   d. INSERTs document_extracted_fields rows from p_fields JSONB
  //   e. Writes DOCUMENT_PROCESSED audit event (privacy-safe; no extracted_text)
  //   f. Returns { extraction_id, version }
  //
  // extracted_text is passed here to be stored DB-side; it is NOT included in
  // the response to the browser.
  const fieldsJson = candidateFields.map(f => ({
    field_name:      f.field_name,
    candidate_value: f.candidate_value,
    normalized_value: f.normalized_value,
    confidence:      f.confidence,
    source_page:     f.source_page,
    source_snippet:  f.source_snippet,
  }));

  const { data: recordResult, error: recordError } = await adminClient
    .rpc('fn_record_extraction', {
      p_document_id:           documentId,
      p_user_id:               user.id,
      p_firm_id:               profile.firm_id,
      p_case_id:               doc.case_id,
      p_extractor_name:        EXTRACTOR_NAME,
      p_extractor_version:     EXTRACTOR_VERSION,
      p_extraction_status:     extraction.status,
      p_page_count:            extraction.pageCount ?? null,
      p_character_count:       extraction.characterCount ?? null,
      p_extracted_text:        extraction.extractedText ?? null,
      p_failure_code:          extraction.failureCode ?? null,
      p_failure_message_safe:  extraction.failureSafeMessage ?? null,
      p_fields:                JSON.stringify(fieldsJson),
    });

  if (recordError || !recordResult) {
    console.error('[process] fn_record_extraction failed:', recordError?.message);
    return NextResponse.json(
      { error: 'Failed to record extraction results.' },
      { status: 500 }
    );
  }

  const { extraction_id: extractionId, version } = recordResult as {
    extraction_id: string;
    version: number;
  };

  // ── 11. Security event logging ─────────────────────────────────────────────
  // Metadata: document_id + extraction_id + status. Never extracted_text or values.
  const securityEventType = extraction.status === 'FAILED'
    ? 'DOCUMENT_PROCESSING_FAILED'
    : 'DOCUMENT_PROCESSING_COMPLETED';

  await logSecurityEvent(
    { userId: user.id, firmId: profile.firm_id },
    securityEventType,
    {
      caseId: doc.case_id,
      metadata: {
        document_id:      documentId,
        extraction_id:    extractionId,
        extraction_status: extraction.status,
        ...(extraction.status === 'FAILED' && extraction.failureCode
          ? { failure_code: extraction.failureCode }
          : {}),
      },
    }
  );

  // ── 12. Build response — extracted_text is NEVER included ─────────────────
  // The browser receives only metadata + candidate fields (field names + values).
  // The full extracted_text remains server-side in public.document_extractions.
  return NextResponse.json({
    extraction: {
      id:                  extractionId,
      version,
      document_id:         documentId,
      firm_id:             profile.firm_id,
      case_id:             doc.case_id,
      extraction_status:   extraction.status,
      extractor_name:      EXTRACTOR_NAME,
      extractor_version:   EXTRACTOR_VERSION,
      page_count:          extraction.pageCount ?? null,
      character_count:     extraction.characterCount ?? null,
      // extracted_text: intentionally omitted
      failure_code:        extraction.failureCode ?? null,
      failure_message_safe: extraction.failureSafeMessage ?? null,
      created_by:          user.id,
      completed_at:        new Date().toISOString(),
    },
    fields: candidateFields.map(f => ({
      // field_id comes from DB via the extractions fetch — not available here
      // since fn_record_extraction returns extraction_id only.
      // The caller should re-fetch the extraction to get field IDs for verification.
      field_name:          f.field_name,
      candidate_value:     f.candidate_value,
      normalized_value:    f.normalized_value,
      confidence:          f.confidence,
      source_page:         f.source_page,
      source_snippet:      f.source_snippet,
      verification_status: 'PENDING',
      verified_value:      null,
      verified_by:         null,
      verified_at:         null,
    })),
    fieldCount: candidateFields.length,
  }, { status: 201 });
}
