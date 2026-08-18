/**
 * POST /api/cases/[id]/workflow-status
 *
 * Transitions a case to a non-terminal workflow status via
 * fn_transition_case_workflow_status (SECURITY DEFINER, Migration 023).
 *
 * Permitted destinations: Draft, In Progress, Compliance Review, Ready for Approval.
 * Rejected destinations: On Hold (use /hold), Approved, Rejected.
 *
 * PERMITTED ROLES (R2-5)
 * ───────────────────────
 * ADMIN, COMPLIANCE_OFFICER: any permitted destination.
 * RELATIONSHIP_MANAGER: Draft, In Progress, Compliance Review only (NOT Ready for Approval).
 * VIEWER, RESPONSIBLE_OFFICER: not permitted.
 *
 * All role checks use effective roles (primary ∪ additional).
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { resolveActorContext, requireEffectiveRole, AuthError } from '@/lib/auth/effective-role';
import { handleAuthError, rpcErrResponse, INVALID_INPUT, FORBIDDEN, INTERNAL_ERROR } from '@/lib/api/errors';

const ALLOWED_STATUSES = ['Draft', 'In Progress', 'Compliance Review', 'Ready for Approval'] as const;
const FORBIDDEN_STATUSES = ['On Hold', 'Approved', 'Rejected'];
// RM may not transition to Ready for Approval (DB also enforces this)
const RM_FORBIDDEN = ['Ready for Approval'] as const;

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

    // R2-5: VIEWER and standalone RESPONSIBLE_OFFICER must be rejected.
    // Only ADMIN, COMPLIANCE_OFFICER, and RELATIONSHIP_MANAGER may transition.
    try {
      requireEffectiveRole(actor, 'ADMIN', 'COMPLIANCE_OFFICER', 'RELATIONSHIP_MANAGER');
    } catch (e) {
      if (e instanceof AuthError) return handleAuthError(e);
      throw e;
    }

    let body: { status?: unknown };
    try {
      body = await request.json();
    } catch {
      return INVALID_INPUT('Invalid request body');
    }

    const newStatus = body.status as string | undefined;
    if (!newStatus) return INVALID_INPUT('status is required');

    // Reject terminal / hold statuses at application layer
    if (FORBIDDEN_STATUSES.includes(newStatus)) {
      if (newStatus === 'On Hold') {
        return INVALID_INPUT('Use POST /api/cases/[id]/hold to place a case on hold');
      }
      return INVALID_INPUT(`'${newStatus}' cannot be set through this endpoint`);
    }

    // Validate destination is a recognised workflow status
    if (!ALLOWED_STATUSES.includes(newStatus as typeof ALLOWED_STATUSES[number])) {
      return INVALID_INPUT(`Invalid status value: '${newStatus}'`);
    }

    // R2-5: RELATIONSHIP_MANAGER may not transition to Ready for Approval.
    // Enforce at application layer (DB also enforces via fn_transition_case_workflow_status).
    const hasAdminOrCo = actor.effectiveRoles.includes('ADMIN') ||
                         actor.effectiveRoles.includes('COMPLIANCE_OFFICER');
    if (!hasAdminOrCo && RM_FORBIDDEN.includes(newStatus as typeof RM_FORBIDDEN[number])) {
      return FORBIDDEN(
        `Relationship Managers may not set status to '${newStatus}'. ` +
        'That transition requires ADMIN or COMPLIANCE_OFFICER.'
      );
    }

    // Call fn_transition_case_workflow_status — SECURITY DEFINER
    const { error: rpcError } = await (supabase as any).rpc('fn_transition_case_workflow_status', {
      p_case_id:    id,
      p_new_status: newStatus,
    });

    if (rpcError) {
      return rpcErrResponse('fn_transition_case_workflow_status', rpcError?.message);
    }

    // Fetch updated case for response
    const { data: updatedCase, error: fetchError } = await supabase
      .from('cases')
      .select(`
        id, case_number, client_name, client_type, status,
        subscription_amount, subscription_currency, created_at, updated_at,
        funds(id, name, short_name),
        assignee:profiles!cases_assigned_to_fkey(id, full_name, role)
      `)
      .eq('id', id)
      .single();

    if (fetchError || !updatedCase) {
      return NextResponse.json({ case: { id, status: newStatus } });
    }

    return NextResponse.json({ case: updatedCase });
  } catch (err) {
    console.error('[api/cases/:id/workflow-status POST] unexpected error');
    return INTERNAL_ERROR();
  }
}
