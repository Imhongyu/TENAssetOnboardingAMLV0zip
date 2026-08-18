/**
 * POST /api/cases/[id]/cpi-decision-maker
 *
 * Manages CPI Area B decision maker records.
 * Calls fn_manage_cpi_decision_maker (SECURITY DEFINER).
 * Operations: ADD_NEW | REVISE | REMOVE
 *
 * TRUST MODEL: user-JWT only; no service-role client.
 * PERMITTED ROLES: ADMIN, COMPLIANCE_OFFICER only (effective).
 * PRIVACY: biographical fields (name, experience, qualifications) are NOT
 *          returned in success payload or written to audit events.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient }              from '@/lib/supabase/server';
import { resolveActorContext, requireEffectiveRole, AuthError } from '@/lib/auth/effective-role';
import { handleAuthError, rpcErrResponse, INVALID_INPUT, NOT_FOUND, INTERNAL_ERROR } from '@/lib/api/errors';

const VALID_OPS = ['ADD_NEW', 'REVISE', 'REMOVE'] as const;

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id: caseId } = await params;
    const supabase = await createClient();

    // ── Auth ──────────────────────────────────────────────────────────────────
    let actor;
    try { actor = await resolveActorContext(supabase); }
    catch (e) { if (e instanceof AuthError) return handleAuthError(e); throw e; }

    try { requireEffectiveRole(actor, 'ADMIN', 'COMPLIANCE_OFFICER'); }
    catch (e) { if (e instanceof AuthError) return handleAuthError(e); throw e; }

    const { data: caseRow } = await supabase
      .from('cases')
      .select('id, firm_id')
      .eq('id', caseId)
      .eq('firm_id', actor.firmId)
      .single();
    if (!caseRow) return NOT_FOUND('Case not found or access denied');

    // ── Parse body ────────────────────────────────────────────────────────────
    let body: unknown;
    try { body = await request.json(); }
    catch { return INVALID_INPUT('Invalid JSON body'); }

    const b = body as Record<string, unknown>;

    if (!VALID_OPS.includes(b.operation as typeof VALID_OPS[number])) {
      return INVALID_INPUT('operation must be ADD_NEW, REVISE, or REMOVE');
    }
    if (typeof b.cpi_assessment_id !== 'string' || !b.cpi_assessment_id.trim()) {
      return INVALID_INPUT('cpi_assessment_id is required');
    }
    if ((b.operation === 'REVISE' || b.operation === 'REMOVE') &&
        (typeof b.decision_maker_key !== 'string' || !b.decision_maker_key.trim())) {
      return INVALID_INPUT('decision_maker_key is required for REVISE and REMOVE operations');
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

    if (rpcError) return rpcErrResponse('fn_manage_cpi_decision_maker', rpcError.message);

    return NextResponse.json({
      success: true,
      operation: b.operation,
      cpi_decision_maker_id: rpcData,  // null for REMOVE
      cpi_assessment_id: (b.cpi_assessment_id as string).trim(),
      // No biographical fields returned
    });
  } catch (err) {
    console.error('[cpi-decision-maker POST] unexpected', { name: err instanceof Error ? err.name : typeof err });
    return INTERNAL_ERROR();
  }
}
