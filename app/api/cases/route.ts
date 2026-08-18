/**
 * GET  /api/cases  — list cases for the authenticated user's firm
 * POST /api/cases  — create a new case via fn_create_case (Phase 3E-2)
 *
 * TRUST MODEL
 * ───────────
 * • auth.getUser() → active profile → firm_id → AAL2.
 * • Effective roles (primary ∪ additional) checked via resolveActorContext.
 * • Case creation through fn_create_case SECURITY DEFINER RPC only.
 * • No direct INSERT on public.cases (privilege revoked by Migration 023).
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { resolveActorContext, requireEffectiveRole, AuthError } from '@/lib/auth/effective-role';
import {
  handleAuthError, rpcErrResponse, INVALID_INPUT, INTERNAL_ERROR,
} from '@/lib/api/errors';

// GET /api/cases — list cases for authenticated firm
export async function GET() {
  try {
    const supabase = await createClient();
    let actor;
    try {
      actor = await resolveActorContext(supabase);
    } catch (e) {
      if (e instanceof AuthError) return handleAuthError(e);
      throw e;
    }

    const { data: cases, error } = await supabase
      .from('cases')
      .select(`
        id, case_number, client_name, client_type, status,
        subscription_amount, subscription_currency,
        created_at, updated_at,
        funds(id, name, short_name, base_currency),
        assignee:profiles!cases_assigned_to_fkey(id, full_name, role),
        creator:profiles!cases_created_by_fkey(id, full_name)
      `)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('[api/cases GET]', error.message);
      return NextResponse.json({ error: 'Unable to load cases' }, { status: 500 });
    }

    return NextResponse.json({ cases: cases ?? [], total: cases?.length ?? 0 });
  } catch (err) {
    console.error('[api/cases GET] unexpected', err);
    return INTERNAL_ERROR();
  }
}

// POST /api/cases — create a new case
export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient();
    let actor;
    try {
      actor = await resolveActorContext(supabase);
    } catch (e) {
      if (e instanceof AuthError) return handleAuthError(e);
      throw e;
    }

    // Require ADMIN, CO, or RM effective role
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

    // Extract and validate fields
    const clientName = (body.client_name as string | undefined)?.trim();
    const clientType = body.client_type as string | undefined;
    const fundId = (body.fund_id as string | undefined) || undefined;
    const subAmount = body.subscription_amount as number | string | undefined;
    const subCurrency = ((body.subscription_currency as string | undefined) ?? 'USD').trim() || 'USD';
    const assignedTo = (body.assigned_to as string | undefined) || undefined;
    const internalNote = (body.internal_note as string | undefined) || null;

    if (!clientName) return INVALID_INPUT('Client name is required');
    if (!clientType) return INVALID_INPUT('Client type is required');
    if (!fundId)     return INVALID_INPUT('Fund is required');
    if (subAmount === undefined || subAmount === null || isNaN(Number(subAmount))) {
      return INVALID_INPUT('Subscription amount is required');
    }

    // Call fn_create_case — SECURITY DEFINER, REVOKED from service_role
    const { data: rpcResult, error: rpcError } = await (supabase as any).rpc('fn_create_case', {
      p_client_name:           clientName,
      p_client_type:           clientType,
      p_fund_id:               fundId ?? null,
      p_subscription_amount:   Number(subAmount),
      p_subscription_currency: subCurrency,
      p_assigned_to:           assignedTo ?? null,
      p_internal_note:         internalNote,
    });

    if (rpcError || !rpcResult) {
      return rpcErrResponse('fn_create_case', rpcError?.message);
    }

    const newCaseId = rpcResult as string;

    // Fetch the created case for the response
    const { data: newCase, error: fetchError } = await supabase
      .from('cases')
      .select(`
        id, case_number, client_name, client_type, status,
        subscription_amount, subscription_currency, created_at, updated_at,
        funds(id, name, short_name)
      `)
      .eq('id', newCaseId)
      .single();

    if (fetchError || !newCase) {
      console.error('[api/cases POST] fetch after create', fetchError?.message);
      // Case was created — return minimal response
      return NextResponse.json({ case: { id: newCaseId } }, { status: 201 });
    }

    return NextResponse.json({ case: newCase }, { status: 201 });
  } catch (err) {
    console.error('[api/cases POST] unexpected', err);
    return INTERNAL_ERROR();
  }
}
