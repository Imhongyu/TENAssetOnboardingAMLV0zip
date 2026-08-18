/**
 * GET  /api/cases/[id]/exceptions  — list exceptions for a case
 * POST /api/cases/[id]/exceptions  — create a new case exception
 *
 * Uses fn_raise_case_exception (Migration 022) for POST.
 * Human confirmation required: POST body must include confirmed: true.
 *
 * SCHEMA REFERENCE (case_exceptions table, Migration 022)
 * ──────────────────────────────────────────────────────
 * category: 'MISSING_DOCUMENT' | 'MISSING_EVIDENCE' | 'INFORMATION_REQUEST' | 'COMPLIANCE_CONCERN' | 'OTHER'
 * source_type: 'MANUAL' | 'KYC_REQUIREMENT' | 'KYC_CONSISTENCY'
 * source_reference_code: TEXT (NULL for MANUAL; nonblank Phase 3B code for KYC_*)
 * subject: TEXT (SENSITIVE — not logged)
 * details: TEXT (SENSITIVE — not logged)
 * status: 'OPEN' | 'RESOLVED'
 * raised_as_role: 'ADMIN' | 'COMPLIANCE_OFFICER'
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

// GET /api/cases/[id]/exceptions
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

    // Verify case belongs to the actor's firm (defence-in-depth alongside RLS)
    const { data: caseRow } = await supabase
      .from('cases')
      .select('id, firm_id')
      .eq('id', id)
      .eq('firm_id', actor.firmId)
      .single();
    if (!caseRow) return NOT_FOUND('Case not found or access denied');

    // R2-2: updated_at does not exist on case_exceptions — removed.
    // subject and details are SENSITIVE — selected but never logged.
    // event_text is SENSITIVE — selected for display only, never logged.
    const { data: exceptions, error } = await supabase
      .from('case_exceptions')
      .select(`
        id, category, source_type, source_reference_code, status,
        subject, details,
        raised_as_role, raised_at, resolved_as_role, resolved_at,
        raised_by:profiles!case_exceptions_raised_by_fkey(id, full_name, role),
        resolved_by:profiles!case_exceptions_resolved_by_fkey(id, full_name, role),
        events:case_exception_events(
          id, seq_no, event_type, event_text, event_at, acted_as_role,
          actor:profiles!case_exception_events_actor_fkey(id, full_name, role)
        )
      `)
      .eq('case_id', id)
      .order('raised_at', { ascending: false });

    if (error) {
      console.error('[api/cases/:id/exceptions GET]', error.message);
      return NextResponse.json({ error: 'Unable to load exceptions' }, { status: 500 });
    }

    // Sort each exception's events by seq_no ascending (canonical order)
    const withSortedEvents = (exceptions ?? []).map((ex: any) => ({
      ...ex,
      events: (ex.events ?? []).sort((a: any, b: any) => (a.seq_no ?? 0) - (b.seq_no ?? 0)),
    }));

    return NextResponse.json({ exceptions: withSortedEvents });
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
    try { actor = await resolveActorContext(supabase); }
    catch (e) { if (e instanceof AuthError) return handleAuthError(e); throw e; }

    // ADMIN or CO effective role required for creation
    try { requireEffectiveRole(actor, 'ADMIN', 'COMPLIANCE_OFFICER'); }
    catch (e) { if (e instanceof AuthError) return handleAuthError(e); throw e; }

    let body: Record<string, unknown>;
    try { body = await request.json(); }
    catch { return INVALID_INPUT('Invalid request body'); }

    // Human-confirmed gate: UI must obtain explicit confirmation before submission.
    // Automatic exception creation is NOT permitted; confirmed:true must come from user action.
    if (body.confirmed !== true) {
      return INVALID_INPUT(
        'Exception creation requires explicit human confirmation. ' +
        'Submit with confirmed: true after the user has reviewed the exception details.'
      );
    }

    // Required fields for fn_raise_case_exception (Migration 022)
    const category           = body.category as string | undefined;
    const sourceType         = body.source_type as string | undefined;
    const sourceReferenceCode = body.source_reference_code as string | undefined ?? null;
    const subject            = body.subject as string | undefined;
    const details            = body.details as string | undefined ?? null;

    if (!category)          return INVALID_INPUT('category is required');
    if (!sourceType)        return INVALID_INPUT('source_type is required');
    if (!subject?.trim())   return INVALID_INPUT('subject is required');

    // MANUAL source_type must not have a reference code
    if (sourceType === 'MANUAL' && sourceReferenceCode) {
      return INVALID_INPUT('source_reference_code must be null for MANUAL source_type');
    }
    // KYC_* source_types must have a reference code
    if ((sourceType === 'KYC_REQUIREMENT' || sourceType === 'KYC_CONSISTENCY') && !sourceReferenceCode) {
      return INVALID_INPUT('source_reference_code is required for KYC_REQUIREMENT and KYC_CONSISTENCY source types');
    }

    // Call fn_raise_case_exception — SECURITY DEFINER (Migration 022)
    const { data: rpcResult, error: rpcError } = await (supabase as any).rpc('fn_raise_case_exception', {
      p_case_id:               id,
      p_category:              category,
      p_source_type:           sourceType,
      p_source_reference_code: sourceReferenceCode,
      p_subject:               subject.trim(),
      p_details:               details,
    });

    if (rpcError || !rpcResult) {
      return rpcErrResponse('fn_raise_case_exception', rpcError?.message);
    }

    const { data: created, error: fetchError } = await supabase
      .from('case_exceptions')
      .select(`
        id, category, source_type, source_reference_code, status, raised_as_role, raised_at, created_at,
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
