/**
 * GET /api/documents/[id]/extractions
 *
 * Returns the latest extraction record + its candidate fields for a document.
 * Requires auth + AAL2 + same firm (enforced by RLS on both tables).
 *
 * PRIVACY
 * ───────
 * extracted_text is stored in document_extractions but is NEVER returned to the
 * browser by this endpoint. Only metadata + candidate field values are returned.
 *
 * Returns 404 if no extraction exists for the document (not an error — the
 * document simply has not been processed yet; the UI should show "Not Processed").
 */

import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import type { DocumentExtraction, DocumentExtractedField } from '@/types/database';

export async function GET(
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
    .select('id, firm_id, is_active')
    .eq('id', user.id)
    .single();

  if (profileError || !profile?.firm_id || !profile.is_active) {
    return NextResponse.json({ error: 'Profile not found or inactive' }, { status: 403 });
  }

  // ── 3. AAL2 ───────────────────────────────────────────────────────────────
  const { data: aalData, error: aalError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aalError || aalData?.currentLevel !== 'aal2') {
    return NextResponse.json({ error: 'MFA verification required' }, { status: 403 });
  }

  // ── 4. Verify document belongs to user's firm ─────────────────────────────
  // RLS on documents enforces AAL2 + firm isolation. Explicit firm_id filter
  // is defence-in-depth.
  const { data: doc, error: docError } = await supabase
    .from('documents')
    .select('id, case_id, firm_id')
    .eq('id', documentId)
    .eq('firm_id', profile.firm_id)
    .single();

  if (docError || !doc) {
    return NextResponse.json({ error: 'Document not found or access denied' }, { status: 404 });
  }

  // ── 5. Fetch latest extraction — RLS on document_extractions applies ───────
  // RLS: RESTRICTIVE AAL2 + PERMISSIVE firm membership.
  // Order by version DESC, take one → the latest extraction.
  // extracted_text is EXCLUDED from the SELECT — never sent to the browser.
  const { data: extractionRow, error: extractionError } = await supabase
    .from('document_extractions')
    .select(
      'id, firm_id, case_id, document_id, version, extraction_status, ' +
      'extractor_name, extractor_version, page_count, character_count, ' +
      // extracted_text intentionally omitted
      'failure_code, failure_message_safe, created_by, created_at, completed_at'
    )
    .eq('document_id', documentId)
    .eq('firm_id', profile.firm_id)
    .order('version', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (extractionError) {
    console.error('[extractions] fetch error:', extractionError.message);
    return NextResponse.json({ error: 'Failed to load extraction data' }, { status: 500 });
  }

  // No extraction yet — not an error; document simply hasn't been processed
  if (!extractionRow) {
    return NextResponse.json({ extraction: null, fields: [] });
  }

  const extraction = extractionRow as unknown as DocumentExtraction;

  // ── 6. Fetch candidate fields for this extraction ─────────────────────────
  // RLS on document_extracted_fields applies (same AAL2 + firm policies).
  const { data: fieldRows, error: fieldsError } = await supabase
    .from('document_extracted_fields')
    .select(
      'id, firm_id, case_id, document_id, extraction_id, field_name, ' +
      'candidate_value, normalized_value, confidence, source_page, source_snippet, ' +
      'verification_status, verified_value, verified_by, verified_at, created_at'
    )
    .eq('extraction_id', extraction.id)
    .eq('firm_id', profile.firm_id)
    .order('created_at', { ascending: true });

  if (fieldsError) {
    console.error('[extractions] fields fetch error:', fieldsError.message);
    return NextResponse.json({ error: 'Failed to load extraction fields' }, { status: 500 });
  }

  const fields = (fieldRows ?? []) as unknown as DocumentExtractedField[];

  return NextResponse.json({ extraction, fields });
}
