/**
 * POST /api/cases/[id]/cpi-readiness-response
 *
 * Records or supersedes a CPI readiness response for a questionnaire item.
 * Calls fn_record_cpi_readiness_response (SECURITY DEFINER).
 *
 * TRUST MODEL: user-JWT only; no service-role client.
 * PERMITTED ROLES: ADMIN, COMPLIANCE_OFFICER only (effective).
 * PRIVACY: response_value NOT returned in success payload.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient }              from '@/lib/supabase/server';
import { resolveActorContext, requireEffectiveRole, AuthError } from '@/lib/auth/effective-role';
import { handleAuthError, rpcErrResponse, INVALID_INPUT, NOT_FOUND, INTERNAL_ERROR } from '@/lib/api/errors';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id: caseId } = await params;
    const supabase = await createClient();

    // ── Auth: resolve effective-role context (includes AAL2 check) ────────────
    let actor;
    try { actor = await resolveActorContext(supabase); }
    catch (e) { if (e instanceof AuthError) return handleAuthError(e); throw e; }

    // ADMIN or COMPLIANCE_OFFICER effective role required
    try { requireEffectiveRole(actor, 'ADMIN', 'COMPLIANCE_OFFICER'); }
    catch (e) { if (e instanceof AuthError) return handleAuthError(e); throw e; }

    // Case ownership pre-check (defence-in-depth — RPC also enforces firm_id)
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

    const { cpi_assessment_id, config_item_id, response_status, response_value } =
      body as Record<string, unknown>;

    if (typeof cpi_assessment_id !== 'string' || !cpi_assessment_id.trim()) {
      return INVALID_INPUT('cpi_assessment_id is required');
    }
    if (typeof config_item_id !== 'string' || !config_item_id.trim()) {
      return INVALID_INPUT('config_item_id is required');
    }
    if (!['ANSWERED', 'NOT_APPLICABLE'].includes(response_status as string)) {
      return INVALID_INPUT('response_status must be ANSWERED or NOT_APPLICABLE');
    }
    if (response_value !== undefined && response_value !== null && typeof response_value !== 'string') {
      return INVALID_INPUT('response_value must be a string or null');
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

    if (rpcError) return rpcErrResponse('fn_record_cpi_readiness_response', rpcError.message);

    return NextResponse.json({
      success: true,
      cpi_readiness_response_id: rpcData,
      cpi_assessment_id: cpi_assessment_id.trim(),
      config_item_id:    config_item_id.trim(),
      response_status,
      // response_value NOT returned — privacy boundary
    });
  } catch (err) {
    console.error('[cpi-readiness-response POST] unexpected', { name: err instanceof Error ? err.name : typeof err });
    return INTERNAL_ERROR();
  }
}
