/**
 * GET  /api/cases/[id]/exceptions  — list exceptions for a case
 * POST /api/cases/[id]/exceptions  — create a new case exception
 *
 * Exceptions are created via fn_create_case_exception (Migration 022).
 * Human confirmation is required before calling this endpoint — the UI must
 * present a separate confirmation step before submitting; the API does not
 * silently auto-create exceptions from KYC gaps.
 *
 * PERMITTED ROLES
 * ───────────────
 * GET:  ADMIN, COMPLIANCE_OFFICER, RELATIONSHIP_MANAGER, RESPONSIBLE_OFFICER, VIEWER
 * POST: ADMIN, COMPLIANCE_OFFICER (effective)
 *
 * All effective roles (primary ∪ additional) are recognized.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { resolveActorContext, requireEffectiveRole, AuthError } from '@/lib/auth/effective-role';
import {
  handleAuthError, rpcErrResponse, INVALID_INPUT, NOT_FOUND, INTERNAL_ERROR,
} from '@/lib/api/errors';

// GET /api/cases/[id]/exceptions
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

    // Verify case belongs to the actor's firm (defence-in-depth alongside RLS)
    const { data: caseRow } = await supabase
      .from('cases')
      .select('id, firm_id')
      .eq('id', id)
      .eq('firm_id', actor.firmId)
      .single();

    if (!caseRow) return NOT_FOUND('Case not found or access denied');

    const { data: exceptions, error } = await supabase
      .from('case_exceptions')
      .select(`
        id, exception_type, source, status,
        created_at, updated_at, resolved_at, reopened_at,
        raised_by:profiles!case_exceptions_raised_by_fkey(id, full_name, role),
        resolved_by:profiles!case_exceptions_resolved_by_fkey(id, full_name, role),
        events:case_exception_events(
          id, event_type, created_at,
          actor:profiles(id, full_name, role)
        )
      `)
      .eq('case_id', id)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('[api/cases/:id/exceptions GET]', error.message);
      return NextResponse.json({ error: 'Unable to load exceptions' }, { status: 500 });
    }

    return NextResponse.json({ exceptions: exceptions ?? [] });
  } catch (err) {
    console.error('[api/cases/:id/exceptions GET] unexpected', err);
    return INTERNAL_ERROR();
  }
}

// POST /api/cases/[id]/exceptions — create exception (human-confirmed)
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

    // ADMIN or CO effective role required for creation
    try {
      requireEffectiveRole(actor, 'ADMIN', 'COMPLIANCE_OFFICER');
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

    // Human-confirmed field: the UI must obtain explicit confirmation before submission.
    // The presence of confirmed:true is required.
    if (body.confirmed !== true) {
      return INVALID_INPUT(
        'Exception creation requires explicit human confirmation. ' +
        'Submit with confirmed: true after the user has reviewed the exception details.'
      );
    }

    const exceptionType = body.exception_type as string | undefined;
    const source       = body.source as string | undefined;
    const subject      = body.subject as string | undefined;
    const detail       = body.detail as string | undefined;

    if (!exceptionType) return INVALID_INPUT('exception_type is required');
    if (!source)        return INVALID_INPUT('source is required');
    if (!subject?.trim()) return INVALID_INPUT('subject is required');

    // Call fn_create_case_exception — SECURITY DEFINER (Migration 022)
    const { data: rpcResult, error: rpcError } = await (supabase as any).rpc('fn_create_case_exception', {
      p_case_id:       id,
      p_exception_type: exceptionType,
      p_source:        source,
      p_subject:       subject.trim(),
      p_detail:        detail ?? null,
    });

    if (rpcError || !rpcResult) {
      return rpcErrResponse('fn_create_case_exception', rpcError?.message);
    }

    const { data: created, error: fetchError } = await supabase
      .from('case_exceptions')
      .select(`
        id, exception_type, source, status, created_at,
        raised_by:profiles!case_exceptions_raised_by_fkey(id, full_name, role)
      `)
      .eq('id', rpcResult as string)
      .single();

    if (fetchError || !created) {
      return NextResponse.json({ exception: { id: rpcResult } }, { status: 201 });
    }

    return NextResponse.json({ exception: created }, { status: 201 });
  } catch (err) {
    console.error('[api/cases/:id/exceptions POST] unexpected', err);
    return INTERNAL_ERROR();
  }
}
