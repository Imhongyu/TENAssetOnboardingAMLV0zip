/**
 * GET /api/cases/[id]/aml-readiness
 *
 * Returns the AML readiness summary for a case by delegating to
 * fn_get_aml_phase3d3_readiness (Migration 021, SECTION 22, SECURITY DEFINER).
 *
 * The RPC requires a p_aml_assessment_id (UUID). This route finds the current
 * (non-superseded) AML assessment for the case, then delegates to the RPC.
 *
 * READ-ONLY: no mutations.
 * The RPC already performs all auth, AAL2, active-profile, and firm checks
 * (Migration 021:R13). This route adds an application-layer defence-in-depth
 * role check.
 *
 * PERMITTED ROLES
 * ───────────────
 * ADMIN, COMPLIANCE_OFFICER, RESPONSIBLE_OFFICER (effective read-only)
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { resolveActorContext, requireEffectiveRole, AuthError } from '@/lib/auth/effective-role';
import {
  handleAuthError, rpcErrResponse, NOT_FOUND, INTERNAL_ERROR,
} from '@/lib/api/errors';

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const supabase = await createClient();

    let actor;
    try {
      actor = await resolveActorContext(supabase);
    } catch (e) {
      if (e instanceof AuthError) return handleAuthError(e);
      throw e;
    }

    // ADMIN, CO, or RO effective role required
    try {
      requireEffectiveRole(actor, 'ADMIN', 'COMPLIANCE_OFFICER', 'RESPONSIBLE_OFFICER');
    } catch (e) {
      if (e instanceof AuthError) return handleAuthError(e);
      throw e;
    }

    // Verify case belongs to firm (defence-in-depth alongside RLS)
    const { data: caseRow } = await supabase
      .from('cases')
      .select('id, firm_id, status')
      .eq('id', id)
      .eq('firm_id', actor.firmId)
      .single();

    if (!caseRow) return NOT_FOUND('Case not found or access denied');

    // Find the current (non-superseded) AML assessment for this case
    const { data: assessment, error: assessError } = await supabase
      .from('aml_assessments')
      .select('id, created_at, superseded_at')
      .eq('case_id', id)
      .is('superseded_at', null)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (assessError) {
      // R4: structured log only — no raw PostgreSQL message
      console.error('[api/cases/:id/aml-readiness] assessment lookup failed', { code: (assessError as any).code });
      return NextResponse.json({ error: 'Unable to load AML assessment' }, { status: 500 });
    }

    if (!assessment) {
      // No current AML assessment — return a clear not-ready response
      return NextResponse.json({
        ready: false,
        reason: 'No current AML assessment found for this case',
        caseId: id,
        assessmentId: null,
        readiness: null,
      });
    }

    // Delegate to fn_get_aml_phase3d3_readiness — SECURITY DEFINER (Migration 021)
    const { data: readiness, error: rpcError } = await (supabase as any).rpc(
      'fn_get_aml_phase3d3_readiness',
      { p_aml_assessment_id: assessment.id }
    );

    if (rpcError) {
      return rpcErrResponse('fn_get_aml_phase3d3_readiness', rpcError?.message);
    }

    return NextResponse.json({
      caseId:       id,
      assessmentId: assessment.id,
      caseStatus:   caseRow.status,
      readiness,
    });
  } catch (err) {
    // R4: structured log only
    console.error('[api/cases/:id/aml-readiness GET] unexpected', { name: err instanceof Error ? err.name : typeof err });
    return INTERNAL_ERROR();
  }
}
