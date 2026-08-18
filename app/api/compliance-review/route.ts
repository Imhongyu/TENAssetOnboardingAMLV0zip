/**
 * GET /api/compliance-review
 *
 * Returns the compliance queue: cases with OPEN exceptions and/or active holds,
 * ordered by urgency. Data is live from case_exceptions + case_holds tables.
 *
 * PERMITTED ROLES
 * ───────────────
 * ADMIN, COMPLIANCE_OFFICER, RESPONSIBLE_OFFICER (effective)
 * RELATIONSHIP_MANAGER: sees only their assigned cases (same-firm filter applied)
 *
 * Note: RM queue filtering is based on cases.assigned_to = actor.userId.
 * This is safe because (a) assigned_to is set only by the accepted RPCs,
 * (b) the RLS policy enforces firm isolation, and (c) the filter is server-derived.
 */

import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { resolveActorContext, AuthError } from '@/lib/auth/effective-role';
import { handleAuthError, FORBIDDEN, INTERNAL_ERROR } from '@/lib/api/errors';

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

    const hasAdminOrCo =
      actor.effectiveRoles.includes('ADMIN') ||
      actor.effectiveRoles.includes('COMPLIANCE_OFFICER');
    const hasRo   = actor.effectiveRoles.includes('RESPONSIBLE_OFFICER');
    const hasRm   = actor.effectiveRoles.includes('RELATIONSHIP_MANAGER');
    const isViewer = actor.effectiveRoles.every(r => r === 'VIEWER');

    if (isViewer && !hasAdminOrCo && !hasRo && !hasRm) {
      return FORBIDDEN('Compliance queue requires ADMIN, CO, RO, or RM role');
    }

    // ── Cases with OPEN exceptions ────────────────────────────────────────────
    let exceptionsQuery = supabase
      .from('case_exceptions')
      .select(`
        id, exception_type, source, status, created_at, updated_at,
        case_id,
        cases!inner(
          id, case_number, client_name, client_type, status,
          firm_id, assigned_to,
          assignee:profiles!cases_assigned_to_fkey(id, full_name)
        )
      `)
      .eq('status', 'OPEN')
      .order('created_at', { ascending: true });

    // RM sees only their assigned cases
    if (hasRm && !hasAdminOrCo && !hasRo) {
      exceptionsQuery = exceptionsQuery.eq('cases.assigned_to', actor.userId);
    }

    const { data: openExceptions, error: excError } = await exceptionsQuery;

    if (excError) {
      console.error('[api/compliance-review GET] exceptions query', excError.message);
      return NextResponse.json({ error: 'Unable to load compliance queue' }, { status: 500 });
    }

    // ── Cases with ACTIVE holds ────────────────────────────────────────────────
    let holdsQuery = supabase
      .from('case_holds')
      .select(`
        id, status, placed_at, created_at,
        case_id,
        placed_by:profiles!case_holds_placed_by_fkey(id, full_name, role),
        cases!inner(
          id, case_number, client_name, client_type, status,
          firm_id, assigned_to,
          assignee:profiles!cases_assigned_to_fkey(id, full_name)
        )
      `)
      .eq('status', 'ACTIVE')
      .order('placed_at', { ascending: true });

    if (hasRm && !hasAdminOrCo && !hasRo) {
      holdsQuery = holdsQuery.eq('cases.assigned_to', actor.userId);
    }

    const { data: activeHolds, error: holdError } = await holdsQuery;

    if (holdError) {
      console.error('[api/compliance-review GET] holds query', holdError.message);
      return NextResponse.json({ error: 'Unable to load compliance queue' }, { status: 500 });
    }

    // ── Summary stats ─────────────────────────────────────────────────────────
    const openExceptionCount  = openExceptions?.length ?? 0;
    const activeHoldCount     = activeHolds?.length ?? 0;

    // Unique case IDs requiring attention
    const exceptionCaseIds = new Set((openExceptions ?? []).map((e: any) => e.case_id));
    const holdCaseIds      = new Set((activeHolds ?? []).map((h: any) => h.case_id));
    const allCaseIds       = new Set([...exceptionCaseIds, ...holdCaseIds]);

    return NextResponse.json({
      openExceptions:   openExceptions  ?? [],
      activeHolds:      activeHolds     ?? [],
      summary: {
        casesRequiringAttention: allCaseIds.size,
        openExceptionCount,
        activeHoldCount,
      },
      actorRole: {
        primaryRole:     actor.primaryRole,
        effectiveRoles:  actor.effectiveRoles,
        isRestrictedToAssigned: hasRm && !hasAdminOrCo && !hasRo,
      },
    });
  } catch (err) {
    console.error('[api/compliance-review GET] unexpected', err);
    return INTERNAL_ERROR();
  }
}
