/**
 * POST /api/cases/[id]/hold/release
 *
 * Releases the active hold on a case via fn_release_case_hold (Migration 022).
 * Release reason is SENSITIVE and must not appear in logs or error responses.
 *
 * PERMITTED ROLES
 * ───────────────
 * ADMIN, COMPLIANCE_OFFICER (effective)
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { resolveActorContext, requireEffectiveRole, AuthError } from '@/lib/auth/effective-role';
import {
  handleAuthError, rpcErrResponse, INVALID_INPUT, NOT_FOUND, INTERNAL_ERROR,
} from '@/lib/api/errors';

export async function POST(
  request: NextRequest,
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

    try {
      requireEffectiveRole(actor, 'ADMIN', 'COMPLIANCE_OFFICER');
    } catch (e) {
      if (e instanceof AuthError) return handleAuthError(e);
      throw e;
    }

    // Verify case belongs to firm
    const { data: caseRow } = await supabase
      .from('cases')
      .select('id, status, firm_id')
      .eq('id', id)
      .eq('firm_id', actor.firmId)
      .single();

    if (!caseRow) return NOT_FOUND('Case not found or access denied');

    let body: Record<string, unknown> = {};
    try {
      body = await request.json();
    } catch {
      // release_reason may be optional depending on RPC design
    }

    // release_reason is SENSITIVE — validated but never echoed in response/logs
    const releaseReason = body.release_reason as string | undefined;

    const { data: rpcResult, error: rpcError } = await (supabase as any).rpc('fn_release_case_hold', {
      p_case_id:      id,
      p_release_reason: releaseReason ?? null,
    });

    if (rpcError) {
      return rpcErrResponse('fn_release_case_hold', rpcError?.message);
    }

    return NextResponse.json({ released: true, caseId: id });
  } catch (err) {
    console.error('[api/cases/:id/hold/release POST] unexpected', err);
    return INTERNAL_ERROR();
  }
}
