/**
 * DELETE /api/cases/[id]/cpi-evidence-link/[linkId]
 *
 * Soft-removes an active CPI evidence link.
 * Calls fn_remove_cpi_evidence_link (SECURITY DEFINER).
 *
 * TRUST MODEL: user-JWT only; no service-role client.
 * PERMITTED ROLES: ADMIN, COMPLIANCE_OFFICER only.
 * PRIVACY: link_note NOT returned in success payload or audit events.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient }              from '@/lib/supabase/server';

const WRITE_ROLES = ['ADMIN', 'COMPLIANCE_OFFICER'] as const;

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; linkId: string }> },
) {
  const { id: caseId, linkId } = await params;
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

  // Case ownership pre-check (not strictly required since RPC enforces firm_id,
  // but provides a clearer 404 to the caller)
  const { data: caseRow, error: caseError } = await supabase
    .from('cases')
    .select('id, firm_id')
    .eq('id', caseId)
    .eq('firm_id', profile.firm_id)
    .single();

  if (caseError || !caseRow) {
    return NextResponse.json({ error: 'Case not found' }, { status: 404 });
  }

  if (!linkId || !linkId.trim()) {
    return NextResponse.json({ error: 'linkId path parameter is required' }, { status: 400 });
  }

  // ── Call RPC ──────────────────────────────────────────────────────────────
  const { error: rpcError } = await supabase.rpc(
    'fn_remove_cpi_evidence_link',
    { p_cpi_evidence_link_id: linkId.trim() },
  );

  if (rpcError) {
    return NextResponse.json({ error: rpcError.message ?? 'Evidence link removal failed' }, { status: 400 });
  }

  return NextResponse.json({
    success: true,
    cpi_evidence_link_id: linkId.trim(),
  });
}
