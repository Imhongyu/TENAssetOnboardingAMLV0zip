/**
 * POST /api/cases/[id]/exceptions/[exceptionId]/resolve
 *
 * Resolves a case exception via fn_resolve_case_exception (Migration 022).
 * Resolution rationale is SENSITIVE and must not appear in logs or error bodies.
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

    let body: Record<string, unknown>;
    try {
      body = await request.json();
    } catch {
      return INVALID_INPUT('Invalid request body');
    }

    // resolution_rationale is SENSITIVE — validated but never echoed in responses or logs
    const rationale = body.resolution_rationale as string | undefined;
    if (!rationale?.trim()) return INVALID_INPUT('resolution_rationale is required');

    const { error: rpcError } = await (supabase as any).rpc('fn_resolve_case_exception', {
      p_exception_id:       exceptionId,
      p_resolution_rationale: rationale,
    });

    if (rpcError) {
      return rpcErrResponse('fn_resolve_case_exception', rpcError?.message);
    }

    return NextResponse.json({ resolved: true });
  } catch (err) {
    console.error('[api/cases/:id/exceptions/:exceptionId/resolve POST] unexpected', err);
    return INTERNAL_ERROR();
  }
}
