/**
 * POST /api/cases/[id]/exceptions/[exceptionId]/events
 *
 * Adds a NOTE_ADDED or FOLLOW_UP_RECORDED event to a case exception via
 * fn_add_case_exception_note (Migration 022).
 *
 * Accepted event_type values:
 *   • NOTE_ADDED          — an internal compliance note
 *   • FOLLOW_UP_RECORDED  — a follow-up action recorded
 *
 * event_text is SENSITIVE — validated but never echoed in responses or logs.
 *
 * PERMITTED ROLES
 * ───────────────
 * ADMIN, COMPLIANCE_OFFICER, RELATIONSHIP_MANAGER (effective)
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { resolveActorContext, requireEffectiveRole, AuthError } from '@/lib/auth/effective-role';
import {
  handleAuthError, rpcErrResponse, INVALID_INPUT, NOT_FOUND, INTERNAL_ERROR,
} from '@/lib/api/errors';

const ACCEPTED_EVENT_TYPES = ['NOTE_ADDED', 'FOLLOW_UP_RECORDED'] as const;

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; exceptionId: string }> }
) {
  try {
    const { id, exceptionId } = await params;
    const supabase = await createClient();

    let actor;
    try { actor = await resolveActorContext(supabase); }
    catch (e) { if (e instanceof AuthError) return handleAuthError(e); throw e; }

    try { requireEffectiveRole(actor, 'ADMIN', 'COMPLIANCE_OFFICER', 'RELATIONSHIP_MANAGER'); }
    catch (e) { if (e instanceof AuthError) return handleAuthError(e); throw e; }

    // Verify exception belongs to this case and firm (defence-in-depth)
    const { data: exceptionRow } = await supabase
      .from('case_exceptions')
      .select('id, case_id, status')
      .eq('id', exceptionId)
      .eq('case_id', id)
      .single();
    if (!exceptionRow) return NOT_FOUND('Exception not found or access denied');

    let body: Record<string, unknown>;
    try { body = await request.json(); }
    catch { return INVALID_INPUT('Invalid request body'); }

    const eventType = body.event_type as string | undefined;
    const eventText = body.event_text as string | undefined;

    if (!eventType) return INVALID_INPUT('event_type is required');
    if (!ACCEPTED_EVENT_TYPES.includes(eventType as typeof ACCEPTED_EVENT_TYPES[number])) {
      return INVALID_INPUT(`event_type must be one of: ${ACCEPTED_EVENT_TYPES.join(', ')}`);
    }
    // event_text is required for NOTE_ADDED and FOLLOW_UP_RECORDED
    if (!eventText?.trim()) return INVALID_INPUT('event_text is required');

    // Call fn_add_case_exception_note — SECURITY DEFINER (Migration 022)
    // Parameters: p_exception_id, p_event_type, p_event_text
    const { data: rpcResult, error: rpcError } = await (supabase as any).rpc(
      'fn_add_case_exception_note',
      {
        p_exception_id: exceptionId,
        p_event_type:   eventType,
        p_event_text:   eventText,
      }
    );

    if (rpcError) {
      return rpcErrResponse('fn_add_case_exception_note', rpcError?.message);
    }

    return NextResponse.json({ event: { id: rpcResult } }, { status: 201 });
  } catch (err) {
    // R4: structured log only — no raw error body
    console.error('[api/cases/:id/exceptions/:exceptionId/events POST] unexpected', { name: err instanceof Error ? err.name : typeof err });
    return INTERNAL_ERROR();
  }
}
