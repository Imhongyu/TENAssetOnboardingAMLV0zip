/**
 * POST /api/cases/[id]/exceptions/[exceptionId]/events
 *
 * Adds a note event to a case exception via fn_add_case_exception_event (Migration 022).
 *
 * PERMITTED ROLES
 * ───────────────
 * ADMIN, COMPLIANCE_OFFICER, RELATIONSHIP_MANAGER (effective)
 *
 * Note text is SENSITIVE and must not appear in server-side logs or error responses.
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
      requireEffectiveRole(actor, 'ADMIN', 'COMPLIANCE_OFFICER', 'RELATIONSHIP_MANAGER');
    } catch (e) {
      if (e instanceof AuthError) return handleAuthError(e);
      throw e;
    }

    // Verify exception belongs to this case and firm
    const { data: exceptionRow } = await supabase
      .from('case_exceptions')
      .select('id, case_id, cases!inner(firm_id)')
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

    const eventType = body.event_type as string | undefined;
    const noteText  = body.note as string | undefined;

    if (!eventType) return INVALID_INPUT('event_type is required');
    // Note: noteText may be optional depending on event type — the RPC validates

    const { data: rpcResult, error: rpcError } = await (supabase as any).rpc(
      'fn_add_case_exception_event',
      {
        p_exception_id: exceptionId,
        p_event_type:   eventType,
        p_note:         noteText ?? null,
      }
    );

    if (rpcError) {
      return rpcErrResponse('fn_add_case_exception_event', rpcError?.message);
    }

    return NextResponse.json({ event: { id: rpcResult } }, { status: 201 });
  } catch (err) {
    console.error('[api/cases/:id/exceptions/:exceptionId/events POST] unexpected', err);
    return INTERNAL_ERROR();
  }
}
