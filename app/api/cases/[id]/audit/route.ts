/**
 * GET /api/cases/[id]/audit
 *
 * Returns the audit event trail for a case.
 *
 * PERMITTED ROLES
 * ───────────────
 * ADMIN, COMPLIANCE_OFFICER, RELATIONSHIP_MANAGER, RESPONSIBLE_OFFICER, VIEWER
 * (all active same-firm AAL2 users may read the audit trail)
 *
 * All effective roles (primary ∪ additional) are recognized.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { resolveActorContext, AuthError } from '@/lib/auth/effective-role';
import { handleAuthError, NOT_FOUND, INTERNAL_ERROR } from '@/lib/api/errors';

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

    // Verify the case belongs to the actor's firm (defence-in-depth alongside RLS)
    const { data: caseRow } = await supabase
      .from('cases')
      .select('id, firm_id')
      .eq('id', id)
      .eq('firm_id', actor.firmId)
      .single();

    if (!caseRow) {
      return NOT_FOUND('Case not found or access denied');
    }

    const { data: events, error } = await supabase
      .from('audit_events')
      .select(`
        id, event_type, entity_type, description,
        old_value, new_value, created_at,
        profiles(id, full_name, role)
      `)
      .eq('case_id', id)
      .order('created_at', { ascending: false });

    if (error) {
      // R4: structured log only — no raw PostgreSQL message
      console.error('[api/cases/:id/audit] query failed', { code: (error as any).code });
      return NextResponse.json({ error: 'Unable to load audit trail' }, { status: 500 });
    }

    return NextResponse.json({ events: events ?? [] });
  } catch (err) {
    // R4: structured log only — no raw error body
    console.error('[api/cases/:id/audit] unexpected', { name: err instanceof Error ? err.name : typeof err });
    return INTERNAL_ERROR();
  }
}
