/**
 * GET /api/compliance-review
 *
 * Returns the compliance queue: cases with OPEN exceptions and/or active holds.
 * case_holds has no explicit status column; active hold derived from released_at IS NULL.
 *
 * PERMITTED ROLES (R2-4)
 * ───────────────────────
 * ADMIN, COMPLIANCE_OFFICER (effective) — full queue.
 * RELATIONSHIP_MANAGER (effective)      — own assigned cases only.
 * RESPONSIBLE_OFFICER (standalone)      — NO access to compliance queue.
 * VIEWER (standalone)                   — NO access to compliance queue.
 *
 * A person holding RO plus ADMIN/CO remains permitted through their ADMIN/CO effective role.
 */

import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { resolveActorContext, AuthError } from '@/lib/auth/effective-role';
import { handleAuthError, FORBIDDEN, INTERNAL_ERROR } from '@/lib/api/errors';

export async function GET() {
  try {
    const supabase = await createClient();

    let actor;
    try { actor = await resolveActorContext(supabase); }
    catch (e) { if (e instanceof AuthError) return handleAuthError(e); throw e; }

    const hasAdminOrCo = actor.effectiveRoles.includes('ADMIN') ||
                         actor.effectiveRoles.includes('COMPLIANCE_OFFICER');
    const hasRm  = actor.effectiveRoles.includes('RELATIONSHIP_MANAGER');

    // R2-4: RESPONSIBLE_OFFICER and VIEWER (standalone) have no compliance queue access.
    // A person with RO + ADMIN/CO is permitted via ADMIN/CO. A person with only RO is not.
    if (!hasAdminOrCo && !hasRm) {
      return FORBIDDEN('Compliance queue requires ADMIN, COMPLIANCE_OFFICER, or RELATIONSHIP_MANAGER effective role');
    }

    // RM-only: sees assigned cases only
    const rmOnly = hasRm && !hasAdminOrCo;

    // ── Cases with OPEN exceptions ────────────────────────────────────────────
    let exceptionsQ = (supabase as any)
      .from('case_exceptions')
      .select(`
        id, category, source_type, source_reference_code, status, raised_at, raised_as_role,
        case_id,
        cases!inner(
          id, case_number, client_name, client_type, status,
          firm_id, assigned_to,
          assignee:profiles!cases_assigned_to_fkey(id, full_name)
        )
      `)
      .eq('status', 'OPEN')
      .order('raised_at', { ascending: true });

    if (rmOnly) {
      exceptionsQ = exceptionsQ.eq('cases.assigned_to', actor.userId);
    }

    const { data: openExceptions, error: excError } = await exceptionsQ;
    if (excError) {
      console.error('[api/compliance-review GET] exceptions query failed');
      return NextResponse.json({ error: 'Unable to load compliance queue' }, { status: 500 });
    }

    // ── Cases with ACTIVE holds (released_at IS NULL) ─────────────────────────
    let holdsQ = (supabase as any)
      .from('case_holds')
      .select(`
        id, previous_status, placed_at, placed_as_role,
        case_id,
        placed_by:profiles!case_holds_placed_by_fkey(id, full_name, role),
        cases!inner(
          id, case_number, client_name, client_type, status,
          firm_id, assigned_to,
          assignee:profiles!cases_assigned_to_fkey(id, full_name)
        )
      `)
      .is('released_at', null)
      .order('placed_at', { ascending: true });

    if (rmOnly) {
      holdsQ = holdsQ.eq('cases.assigned_to', actor.userId);
    }

    const { data: activeHolds, error: holdError } = await holdsQ;
    if (holdError) {
      console.error('[api/compliance-review GET] holds query failed');
      return NextResponse.json({ error: 'Unable to load compliance queue' }, { status: 500 });
    }

    const openExceptionCount = openExceptions?.length ?? 0;
    const activeHoldCount    = activeHolds?.length ?? 0;
    const exceptionCaseIds   = new Set((openExceptions ?? []).map((e: any) => e.case_id));
    const holdCaseIds        = new Set((activeHolds ?? []).map((h: any) => h.case_id));
    const allCaseIds         = new Set([...exceptionCaseIds, ...holdCaseIds]);

    return NextResponse.json({
      openExceptions:  openExceptions ?? [],
      activeHolds:     activeHolds    ?? [],
      summary: {
        casesRequiringAttention: allCaseIds.size,
        openExceptionCount,
        activeHoldCount,
      },
      actorRole: {
        primaryRole:            actor.primaryRole,
        effectiveRoles:         actor.effectiveRoles,
        isRestrictedToAssigned: rmOnly,
      },
    });
  } catch (err) {
    console.error('[api/compliance-review GET] unexpected error');
    return INTERNAL_ERROR();
  }
}
