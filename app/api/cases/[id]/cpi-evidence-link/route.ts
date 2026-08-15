/**
 * POST /api/cases/[id]/cpi-evidence-link
 *
 * Links an existing evidence record to a CPI (assessment × config item).
 * Calls fn_link_cpi_evidence (SECURITY DEFINER).
 * Source types: DOCUMENT | KYC_FACT | PI_EVIDENCE
 *
 * TRUST MODEL: user-JWT only; no service-role client.
 * PERMITTED ROLES: ADMIN, COMPLIANCE_OFFICER only.
 * PRIVACY: link_note NOT returned in success payload or audit events.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient }              from '@/lib/supabase/server';

const WRITE_ROLES     = ['ADMIN', 'COMPLIANCE_OFFICER'] as const;
const VALID_SRC_TYPES = ['DOCUMENT', 'KYC_FACT', 'PI_EVIDENCE'] as const;

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: caseId } = await params;
  const supabase = await createClient();

  // ── Auth ──────────────────────────────────────────────────────────────────
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  }

  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('id, firm_id, role, is_active')
    .eq('id', user.id)
    .single();

  if (profileError || !profile?.firm_id || !profile.is_active) {
    return NextResponse.json({ error: 'Profile not found or inactive' }, { status: 403 });
  }

  if (!WRITE_ROLES.includes(profile.role as typeof WRITE_ROLES[number])) {
    return NextResponse.json(
      { error: 'Insufficient permissions — ADMIN or COMPLIANCE_OFFICER required' },
      { status: 403 },
    );
  }

  const { data: aalData, error: aalError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aalError || aalData?.currentLevel !== 'aal2') {
    return NextResponse.json({ error: 'MFA verification required' }, { status: 403 });
  }

  const { data: caseRow, error: caseError } = await supabase
    .from('cases')
    .select('id, firm_id')
    .eq('id', caseId)
    .eq('firm_id', profile.firm_id)
    .single();

  if (caseError || !caseRow) {
    return NextResponse.json({ error: 'Case not found' }, { status: 404 });
  }

  // ── Parse body ────────────────────────────────────────────────────────────
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const b = body as Record<string, unknown>;

  if (typeof b.cpi_assessment_id !== 'string' || !b.cpi_assessment_id.trim()) {
    return NextResponse.json({ error: 'cpi_assessment_id is required' }, { status: 400 });
  }
  if (typeof b.config_item_id !== 'string' || !b.config_item_id.trim()) {
    return NextResponse.json({ error: 'config_item_id is required' }, { status: 400 });
  }
  if (!VALID_SRC_TYPES.includes(b.source_type as typeof VALID_SRC_TYPES[number])) {
    return NextResponse.json(
      { error: 'source_type must be DOCUMENT, KYC_FACT, or PI_EVIDENCE' },
      { status: 400 },
    );
  }
  if (typeof b.source_id !== 'string' || !b.source_id.trim()) {
    return NextResponse.json({ error: 'source_id is required' }, { status: 400 });
  }
  if (b.link_note !== undefined && b.link_note !== null && typeof b.link_note !== 'string') {
    return NextResponse.json({ error: 'link_note must be a string or omitted' }, { status: 400 });
  }

  // ── Call RPC ──────────────────────────────────────────────────────────────
  const { data: rpcData, error: rpcError } = await supabase.rpc(
    'fn_link_cpi_evidence',
    {
      p_cpi_assessment_id: (b.cpi_assessment_id as string).trim(),
      p_config_item_id:    (b.config_item_id as string).trim(),
      p_source_type:       b.source_type as string,
      p_source_id:         (b.source_id as string).trim(),
      p_link_note:         typeof b.link_note === 'string' ? b.link_note.trim() || null : null,
    },
  );

  if (rpcError) {
    return NextResponse.json({ error: rpcError.message ?? 'Evidence linking failed' }, { status: 400 });
  }

  return NextResponse.json({
    success: true,
    cpi_evidence_link_id: rpcData,
    cpi_assessment_id:    (b.cpi_assessment_id as string).trim(),
    config_item_id:       (b.config_item_id as string).trim(),
    source_type:          b.source_type,
    source_id:            (b.source_id as string).trim(),
    // link_note NOT returned — privacy boundary
  });
}
