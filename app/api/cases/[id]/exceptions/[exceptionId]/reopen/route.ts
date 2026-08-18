/**
 * POST /api/cases/[id]/exceptions/[exceptionId]/reopen
 *
 * Reopens a resolved case exception via fn_reopen_case_exception (Migration 022).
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
  { params }: { params: Promise<{ id: string; exceptionId: string }> }
) {
  try {
    const { id, exceptionId } = await params;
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

    // Verify exception belongs to this case and firm
    const { data: exceptionRow } = await supabase
      .from('case_exceptions')
      .select('id, case_id, status, cases!inner(firm_id)')
      .eq('id', exceptionId)
      .eq('case_id', id)
      .single();

    if (!exceptionRow) return NOT_FOUND('Exception not found or access denied');

    let body: Record<string, unknown> = {};
    try {
      body = await request.json();
    } catch {
      // reopen may not require a body
    }

    const reason = body.reason as string | undefined;

    const { error: rpcError } = await (supabase as any).rpc('fn_reopen_case_exception', {
      p_exception_id: exceptionId,
      p_reason:       reason ?? null,
    });

    if (rpcError) {
      return rpcErrResponse('fn_reopen_case_exception', rpcError?.message);
    }

    return NextResponse.json({ reopened: true });
  } catch (err) {
    console.error('[api/cases/:id/exceptions/:exceptionId/reopen POST] unexpected', err);
    return INTERNAL_ERROR();
  }
}
