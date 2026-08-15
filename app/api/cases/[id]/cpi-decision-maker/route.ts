/**
 * POST /api/cases/[id]/cpi-decision-maker
 *
 * Manages CPI Area B decision maker records.
 * Calls fn_manage_cpi_decision_maker (SECURITY DEFINER).
 * Operations: ADD_NEW | REVISE | REMOVE
 *
 * TRUST MODEL: user-JWT only; no service-role client.
 * PERMITTED ROLES: ADMIN, COMPLIANCE_OFFICER only.
 * PRIVACY: biographical fields (name, experience, qualifications) are NOT
 *          returned in success payload or written to audit events.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient }              from '@/lib/supabase/server';

const WRITE_ROLES = ['ADMIN', 'COMPLIANCE_OFFICER'] as const;
const VALID_OPS   = ['ADD_NEW', 'REVISE', 'REMOVE'] as const;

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

  if (!VALID_OPS.includes(b.operation as typeof VALID_OPS[number])) {
    return NextResponse.json(
      { error: 'operation must be ADD_NEW, REVISE, or REMOVE' },
      { status: 400 },
    );
  }
  if (typeof b.cpi_assessment_id !== 'string' || !b.cpi_assessment_id.trim()) {
    return NextResponse.json({ error: 'cpi_assessment_id is required' }, { status: 400 });
  }
  if ((b.operation === 'REVISE' || b.operation === 'REMOVE') &&
      (typeof b.decision_maker_key !== 'string' || !b.decision_maker_key.trim())) {
    return NextResponse.json(
      { error: 'decision_maker_key is required for REVISE and REMOVE operations' },
      { status: 400 },
    );
  }

  // ── Call RPC ──────────────────────────────────────────────────────────────
  const { data: rpcData, error: rpcError } = await supabase.rpc(
    'fn_manage_cpi_decision_maker',
    {
      p_operation:                           b.operation,
      p_cpi_assessment_id:                   (b.cpi_assessment_id as string).trim(),
      p_decision_maker_key:                  typeof b.decision_maker_key === 'string' ? b.decision_maker_key.trim() : null,
      p_person_reference:                    typeof b.person_reference === 'string' ? b.person_reference.trim() || null : null,
      p_role_title:                          typeof b.role_title === 'string' ? b.role_title.trim() || null : null,
      p_responsibility_description:          typeof b.responsibility_description === 'string' ? b.responsibility_description || null : null,
      p_investment_experience_summary:       typeof b.investment_experience_summary === 'string' ? b.investment_experience_summary || null : null,
      p_financial_sector_experience_summary: typeof b.financial_sector_experience_summary === 'string' ? b.financial_sector_experience_summary || null : null,
      p_experience_duration_years:           typeof b.experience_duration_years === 'number' ? b.experience_duration_years : null,
      p_academic_qualifications_summary:     typeof b.academic_qualifications_summary === 'string' ? b.academic_qualifications_summary || null : null,
      p_professional_qualifications_summary: typeof b.professional_qualifications_summary === 'string' ? b.professional_qualifications_summary || null : null,
      p_products_markets_in_scope:           typeof b.products_markets_in_scope === 'string' ? b.products_markets_in_scope || null : null,
    },
  );

  if (rpcError) {
    return NextResponse.json({ error: rpcError.message ?? 'Decision maker operation failed' }, { status: 400 });
  }

  return NextResponse.json({
    success: true,
    operation: b.operation,
    cpi_decision_maker_id: rpcData,  // null for REMOVE
    cpi_assessment_id: (b.cpi_assessment_id as string).trim(),
    // No biographical fields returned
  });
}
