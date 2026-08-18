/**
 * GET  /api/cases/[id]/hold  — get current hold state and history
 * POST /api/cases/[id]/hold  — place case on hold via fn_place_case_on_hold (Migration 022)
 *
 * case_holds has no explicit status column; active hold is derived from released_at IS NULL.
 * hold_reason is SENSITIVE and must not appear in logs or error responses.
 *
 * fn_place_case_on_hold parameters:
 *   p_case_id      UUID
 *   p_hold_reason  TEXT       — REQUIRED, SENSITIVE
 *   p_exception_id UUID       — OPTIONAL, links hold to an open exception
 *
 * PERMITTED ROLES
 * ───────────────
 * GET:  ADMIN, COMPLIANCE_OFFICER, RELATIONSHIP_MANAGER, RESPONSIBLE_OFFICER, VIEWER (effective)
 * POST: ADMIN, COMPLIANCE_OFFICER (effective)
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { resolveActorContext, requireEffectiveRole, AuthError } from '@/lib/auth/effective-role';
import {
  handleAuthError, rpcErrResponse, INVALID_INPUT, NOT_FOUND, INTERNAL_ERROR,
} from '@/lib/api/errors';

// GET /api/cases/[id]/hold
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const supabase = await createClient();

    let actor;
    try { actor = await resolveActorContext(supabase); }
    catch (e) { if (e instanceof AuthError) return handleAuthError(e); throw e; }

    // Verify case belongs to firm
    const { data: caseRow } = await supabase
      .from('cases')
      .select('id, status, firm_id')
      .eq('id', id)
      .eq('firm_id', actor.firmId)
      .single();
    if (!caseRow) return NOT_FOUND('Case not found or access denied');

    // Active hold: released_at IS NULL
    const { data: holds, error } = await supabase
      .from('case_holds')
      .select(`
        id, previous_status, placed_at, placed_as_role,
        released_at, released_as_role,
        exception_id,
        placed_by:profiles!case_holds_placed_by_fkey(id, full_name, role),
        released_by:profiles!case_holds_released_by_fkey(id, full_name, role)
      `)
      .eq('case_id', id)
      .order('placed_at', { ascending: false });

    if (error) {
      console.error('[api/cases/:id/hold GET]', error.message);
      return NextResponse.json({ error: 'Unable to load hold state' }, { status: 500 });
    }

    const allHolds = holds ?? [];
    // Active hold: the one where released_at IS NULL
    const activeHold = allHolds.find((h: any) => h.released_at === null) ?? null;
    const isOnHold = activeHold !== null;

    return NextResponse.json({
      isOnHold,
      activeHold,
      holds: allHolds,
      caseStatus: caseRow.status,
    });
  } catch (err) {
    console.error('[api/cases/:id/hold GET] unexpected', err);
    return INTERNAL_ERROR();
  }
}

// POST /api/cases/[id]/hold — place case on hold
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const supabase = await createClient();

    let actor;
    try { actor = await resolveActorContext(supabase); }
    catch (e) { if (e instanceof AuthError) return handleAuthError(e); throw e; }

    try { requireEffectiveRole(actor, 'ADMIN', 'COMPLIANCE_OFFICER'); }
    catch (e) { if (e instanceof AuthError) return handleAuthError(e); throw e; }

    let body: Record<string, unknown>;
    try { body = await request.json(); }
    catch { return INVALID_INPUT('Invalid request body'); }

    // hold_reason is SENSITIVE — REQUIRED; never echoed in response or logs
    const holdReason   = body.hold_reason as string | undefined;
    const exceptionId  = (body.exception_id as string | undefined) ?? null;

    if (!holdReason?.trim()) return INVALID_INPUT('hold_reason is required');

    // Call fn_place_case_on_hold — SECURITY DEFINER (Migration 022)
    const { data: rpcResult, error: rpcError } = await (supabase as any).rpc('fn_place_case_on_hold', {
      p_case_id:      id,
      p_hold_reason:  holdReason,
      p_exception_id: exceptionId,
    });

    if (rpcError) {
      return rpcErrResponse('fn_place_case_on_hold', rpcError?.message);
    }

    return NextResponse.json({ holdId: rpcResult }, { status: 201 });
  } catch (err) {
    console.error('[api/cases/:id/hold POST] unexpected', err);
    return INTERNAL_ERROR();
  }
}
