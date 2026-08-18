/**
 * POST /api/cases/[id]/exceptions/[exceptionId]/reopen
 *
 * Reopens a resolved case exception via fn_reopen_case_exception (Migration 022).
 *
 * R2-1: reopening_reason is REQUIRED (nonblank) and SENSITIVE.
 * - Exact RPC argument: p_reopening_reason (not p_reason).
 * - API enforces nonblank before calling RPC.
 * - reopening_reason is never logged, echoed, or included in error bodies.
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

    // Parse body — reopening_reason is REQUIRED and SENSITIVE
    let body: Record<string, unknown> = {};
    try {
      body = await request.json();
    } catch {
      return INVALID_INPUT('Request body is required');
    }

    const reopeningReason = typeof body.reopening_reason === 'string'
      ? body.reopening_reason.trim()
      : '';

    // Enforce nonblank at application layer (DB also enforces via fn_reopen_case_exception)
    if (!reopeningReason) {
      return INVALID_INPUT('reopening_reason is required and must be nonblank');
    }

    // Call fn_reopen_case_exception — SECURITY DEFINER (Migration 022)
    // p_reopening_reason is SENSITIVE: not logged, not echoed
    const { error: rpcError } = await (supabase as any).rpc('fn_reopen_case_exception', {
      p_exception_id:    exceptionId,
      p_reopening_reason: reopeningReason,
    });

    if (rpcError) {
      return rpcErrResponse('fn_reopen_case_exception', rpcError?.message);
    }

    return NextResponse.json({ reopened: true });
  } catch (err) {
    console.error('[api/cases/:id/exceptions/:exceptionId/reopen POST] unexpected error');
    return INTERNAL_ERROR();
  }
}
