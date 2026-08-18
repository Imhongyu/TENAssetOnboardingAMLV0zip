/**
 * GET /api/cases/[id]/kyc-evidence
 *
 * Returns canonical KYC evidence facts for a case, with full provenance and a
 * current/superseded indicator for each fact.
 *
 * TRUST MODEL
 * ───────────
 * • auth.getUser() → active profile → firm_id → AAL2 → case ownership.
 * • firm_id is always from the server-verified profile, never from the browser.
 * • RLS on kyc_evidence_facts is defence-in-depth: AAL2 + same firm + case
 *   belongs to firm.
 *
 * PERMITTED ROLES
 * ───────────────
 * ADMIN, COMPLIANCE_OFFICER, RELATIONSHIP_MANAGER, VIEWER — all four may read.
 *
 * EVIDENCE STATE
 * ─────────────
 * CURRENT: the evidence fact's source_extraction_id is the latest extraction
 *   for the source document (highest version).
 * SUPERSEDED: an earlier extraction version produced this evidence. A newer
 *   extraction exists for the same document (its fields may or may not have
 *   been verified yet).
 *
 * PRIVACY
 * ───────
 * Does NOT return: storage_path, SHA-256, signed URLs, extracted_text,
 * raw document content, or source_snippet.
 * Returns: typed effective value, canonical_key, provenance IDs, verifier name.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import type { KycEvidenceResponse } from '@/types/database';

const PERMITTED_ROLES = ['ADMIN', 'COMPLIANCE_OFFICER', 'RELATIONSHIP_MANAGER', 'RESPONSIBLE_OFFICER', 'VIEWER'] as const;

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: caseId } = await params;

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
  if (!PERMITTED_ROLES.includes(profile.role as typeof PERMITTED_ROLES[number])) {
    return NextResponse.json({ error: 'Insufficient permissions' }, { status: 403 });
  }

  // ── 4. AAL2 ───────────────────────────────────────────────────────────────
  const { data: aalData, error: aalError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aalError || aalData?.currentLevel !== 'aal2') {
    return NextResponse.json({ error: 'MFA verification required' }, { status: 403 });
  }

  // ── 5. Case belongs to firm ────────────────────────────────────────────────
  // RLS on cases also enforces this; explicit filter is defence-in-depth.
  const { data: caseRow, error: caseError } = await supabase
    .from('cases')
    .select('id, firm_id')
    .eq('id', caseId)
    .eq('firm_id', profile.firm_id)
    .single();

  if (caseError || !caseRow) {
    return NextResponse.json({ error: 'Case not found or access denied' }, { status: 404 });
  }

  // ── 6. Fetch evidence facts ───────────────────────────────────────────────
  // RLS on kyc_evidence_facts (AAL2 + firm + case-belongs-to-firm) applies.
  // Explicit firm_id + case_id filters are defence-in-depth.
  // kyc_evidence_facts is not in the generated Supabase types — use `as any`.
  const { data: factRows, error: factsError } = await (supabase as any)
    .from('kyc_evidence_facts')
    .select(
      'id, canonical_key, value_type, ' +
      'value_text, value_date, value_number, value_boolean, ' +
      'source_document_id, source_extraction_id, source_extracted_field_id, ' +
      'source_document_type, source_extraction_version, source_verification_status, ' +
      'verified_by, verified_at, created_at'
    )
    .eq('case_id', caseId)
    .eq('firm_id', profile.firm_id)
    .order('canonical_key', { ascending: true })
    .order('source_extraction_version', { ascending: false });

  if (factsError) {
    console.error('[kyc-evidence] facts fetch error:', (factsError as any).message);
    return NextResponse.json({ error: 'Failed to load evidence' }, { status: 500 });
  }

  const facts: any[] = factRows ?? [];

  if (facts.length === 0) {
    return NextResponse.json({ evidence: [] });
  }

  // ── 7. Determine CURRENT vs SUPERSEDED ────────────────────────────────────
  // For each source document, find the latest extraction ID.
  // An evidence fact is CURRENT iff its source_extraction_id is the latest.
  const docIds = [...new Set(facts.map(f => f.source_document_id as string))];

  const { data: extractionRows, error: extError } = await (supabase as any)
    .from('document_extractions')
    .select('id, document_id, version')
    .in('document_id', docIds)
    .eq('firm_id', profile.firm_id)
    .order('version', { ascending: false });

  if (extError) {
    console.error('[kyc-evidence] extractions fetch error:', extError.message);
    return NextResponse.json({ error: 'Failed to resolve evidence state' }, { status: 500 });
  }

  // Build a map: document_id → latest extraction id (highest version)
  const latestExtractionIdByDoc: Record<string, string> = {};
  for (const e of (extractionRows ?? [])) {
    const docId = e.document_id as string;
    // Since rows are ordered version DESC, the first encountered is the latest.
    if (!(docId in latestExtractionIdByDoc)) {
      latestExtractionIdByDoc[docId] = e.id as string;
    }
  }

  // ── 8. Resolve verifier display names ─────────────────────────────────────
  const verifierIds = [...new Set(facts.map(f => f.verified_by as string).filter(Boolean))];
  const verifierNames: Record<string, string> = {};

  if (verifierIds.length > 0) {
    const { data: profileRows } = await supabase
      .from('profiles')
      .select('id, full_name')
      .in('id', verifierIds)
      .eq('firm_id', profile.firm_id);

    for (const p of (profileRows ?? [])) {
      verifierNames[p.id as string] = p.full_name as string;
    }
  }

  // ── 9. Build response ──────────────────────────────────────────────────────
  // Do NOT include: storage_path, SHA-256, signed URLs, extracted_text,
  // source_snippet, raw document content.
  const evidence: KycEvidenceResponse[] = facts.map(f => {
    const docId       = f.source_document_id as string;
    const extrId      = f.source_extraction_id as string;
    const isCurrent   = latestExtractionIdByDoc[docId] === extrId;

    // Effective value: pull from the typed column matching value_type.
    let effectiveValue: string | number | boolean | null = null;
    switch (f.value_type) {
      case 'TEXT':    effectiveValue = (f.value_text   as string  | null); break;
      case 'DATE':    effectiveValue = (f.value_date   as string  | null); break;
      case 'NUMBER':  effectiveValue = (f.value_number as number  | null); break;
      case 'BOOLEAN': effectiveValue = (f.value_boolean as boolean | null); break;
    }

    return {
      id:             f.id as string,
      canonical_key:  f.canonical_key as string,
      value_type:     f.value_type as string,
      effective_value: effectiveValue,
      source: {
        document_id:         docId,
        document_type:       f.source_document_type as string,
        extraction_id:       extrId,
        extraction_version:  f.source_extraction_version as number,
        field_id:            f.source_extracted_field_id as string,
        verification_status: f.source_verification_status as string,
        verified_by:         f.verified_by as string,
        verified_by_name:    verifierNames[f.verified_by as string] ?? 'Unknown',
        verified_at:         f.verified_at as string,
      },
      evidence_state: isCurrent ? 'CURRENT' : 'SUPERSEDED',
      created_at:     f.created_at as string,
    };
  });

  return NextResponse.json({ evidence });
}
