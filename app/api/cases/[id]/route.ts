/**
 * GET   /api/cases/[id]  — retrieve a single case
 * PATCH /api/cases/[id]  — update non-status case details via fn_update_case_details
 *
 * TRUST MODEL
 * ───────────
 * • auth.getUser() → active profile → firm_id → AAL2.
 * • Effective roles (primary ∪ additional) checked via resolveActorContext.
 * • PATCH uses fn_update_case_details SECURITY DEFINER RPC — no direct UPDATE.
 * • PATCH rejects any attempt to include 'status' — use /workflow-status instead.
 * • RO (RESPONSIBLE_OFFICER) may GET but not PATCH.
 *
 * PERMITTED ROLES
 * ───────────────
 * GET:  ADMIN, COMPLIANCE_OFFICER, RELATIONSHIP_MANAGER, RESPONSIBLE_OFFICER, VIEWER
 * PATCH: ADMIN, COMPLIANCE_OFFICER, RELATIONSHIP_MANAGER
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { resolveActorContext, requireEffectiveRole, AuthError } from '@/lib/auth/effective-role';
import {
  handleAuthError, rpcErrResponse, INVALID_INPUT, NOT_FOUND, INTERNAL_ERROR,
} from '@/lib/api/errors';

// GET /api/cases/[id]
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

    // All authenticated active AAL2 users may read case data (RLS enforces firm isolation)
    const { data: dbCase, error } = await supabase
      .from('cases')
      .select(`
        id, case_number, client_name, client_type, status, internal_note,
        subscription_amount, subscription_currency,
        created_at, updated_at, firm_id,
        funds(id, name, short_name, base_currency),
        assignee:profiles!cases_assigned_to_fkey(id, full_name, role, job_title),
        creator:profiles!cases_created_by_fkey(id, full_name)
      `)
      .eq('id', id)
      .single();

    if (error || !dbCase) {
      return NOT_FOUND('Case not found or access denied');
    }

    return NextResponse.json({ case: dbCase });
  } catch (err) {
    console.error('[api/cases/:id GET]', err);
    return INTERNAL_ERROR();
  }
}

// PATCH /api/cases/[id] — non-status detail editing only
export async function PATCH(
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

    // PATCH requires ADMIN, CO, or RM effective role
    try {
      requireEffectiveRole(actor, 'ADMIN', 'COMPLIANCE_OFFICER', 'RELATIONSHIP_MANAGER');
    } catch (e) {
      if (e instanceof AuthError) return handleAuthError(e);
      throw e;
    }

    let body: Record<string, unknown>;
    try {
      body = await request.json();
    } catch {
      return INVALID_INPUT('Invalid request body');
    }

    // Reject any attempt to include 'status' — status transitions use /workflow-status
    if ('status' in body) {
      return INVALID_INPUT(
        'Status cannot be changed through this endpoint. ' +
        'Use POST /api/cases/[id]/workflow-status for workflow transitions, ' +
        'POST /api/cases/[id]/hold to place a hold, or ' +
        'POST /api/cases/[id]/hold/release to release a hold.'
      );
    }

    // Reject empty body
    if (Object.keys(body).length === 0) {
      return INVALID_INPUT('No fields to update');
    }

    // Build allowlisted JSONB patch — only pass recognised fields
    const ALLOWED = ['client_name', 'client_type', 'fund_id', 'subscription_amount',
                     'subscription_currency', 'assigned_to', 'internal_note'];
    const patch: Record<string, unknown> = {};
    for (const key of ALLOWED) {
      if (key in body) patch[key] = body[key];
    }

    if (Object.keys(patch).length === 0) {
      return INVALID_INPUT('No valid editable fields provided');
    }

    // Call fn_update_case_details — SECURITY DEFINER
    const { data: rpcResult, error: rpcError } = await (supabase as any).rpc('fn_update_case_details', {
      p_case_id: id,
      p_patch:   patch,
    });

    if (rpcError) {
      return rpcErrResponse('fn_update_case_details', rpcError?.message);
    }

    // Fetch updated case for response
    const { data: updatedCase, error: fetchError } = await supabase
      .from('cases')
      .select(`
        id, case_number, client_name, client_type, status, internal_note,
        subscription_amount, subscription_currency, created_at, updated_at,
        funds(id, name, short_name),
        assignee:profiles!cases_assigned_to_fkey(id, full_name, role)
      `)
      .eq('id', id)
      .single();

    if (fetchError || !updatedCase) {
      console.error('[api/cases/:id PATCH] fetch after update', fetchError?.message);
      return NextResponse.json({ case: { id } });
    }

    return NextResponse.json({ case: updatedCase });
  } catch (err) {
    console.error('[api/cases/:id PATCH] unexpected', err);
    return INTERNAL_ERROR();
  }
}
