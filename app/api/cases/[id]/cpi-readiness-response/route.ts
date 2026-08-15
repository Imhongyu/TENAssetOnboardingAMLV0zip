/**
 * POST /api/cases/[id]/cpi-readiness-response
 *
 * Records or supersedes a CPI readiness response for a questionnaire item.
 * Calls fn_record_cpi_readiness_response (SECURITY DEFINER).
 *
 * TRUST MODEL: user-JWT only; no service-role client.
 * PERMITTED ROLES: ADMIN, COMPLIANCE_OFFICER only.
 * PRIVACY: response_value NOT returned in success payload.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient }              from '@/lib/supabase/server';

const WRITE_ROLES = ['ADMIN', 'COMPLIANCE_OFFICER'] as const;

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

  // Case ownership pre-check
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

  const { cpi_assessment_id, config_item_id, response_status, response_value } =
    body as Record<string, unknown>;

  if (typeof cpi_assessment_id !== 'string' || !cpi_assessment_id.trim()) {
    return NextResponse.json({ error: 'cpi_assessment_id is required' }, { status: 400 });
  }
  if (typeof config_item_id !== 'string' || !config_item_id.trim()) {
    return NextResponse.json({ error: 'config_item_id is required' }, { status: 400 });
  }
  if (!['ANSWERED', 'NOT_APPLICABLE'].includes(response_status as string)) {
    return NextResponse.json(
      { error: 'response_status must be ANSWERED or NOT_APPLICABLE' },
      { status: 400 },
    );
  }
  if (response_value !== undefined && response_value !== null && typeof response_value !== 'string') {
    return NextResponse.json({ error: 'response_value must be a string or null' }, { status: 400 });
  }

  // ── Call RPC ──────────────────────────────────────────────────────────────
  const { data: rpcData, error: rpcError } = await supabase.rpc(
    'fn_record_cpi_readiness_response',
    {
      p_cpi_assessment_id: cpi_assessment_id.trim(),
      p_config_item_id:    config_item_id.trim(),
      p_response_status:   response_status as string,
      p_response_value:    typeof response_value === 'string' ? response_value : null,
    },
  );

  if (rpcError) {
    return NextResponse.json({ error: rpcError.message ?? 'Response recording failed' }, { status: 400 });
  }

  return NextResponse.json({
    success: true,
    cpi_readiness_response_id: rpcData,
    cpi_assessment_id: cpi_assessment_id.trim(),
    config_item_id:    config_item_id.trim(),
    response_status,
    // response_value NOT returned — privacy boundary
  });
}
