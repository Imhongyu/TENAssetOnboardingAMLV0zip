/**
 * GET /api/admin/profiles
 *
 * Returns all profiles belonging to the actor's firm.
 * Used by RoleAdminView to populate the profile list.
 *
 * AUTHORIZATION (R2-7)
 * ─────────────────────
 * • Effective ADMIN role required (primary ∪ additional).
 * • AAL2 required (enforced by resolveActorContext).
 * • Same-firm access only (enforced by firm_id filter).
 */

import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { resolveActorContext, requireEffectiveRole, AuthError } from '@/lib/auth/effective-role';
import { handleAuthError, INTERNAL_ERROR } from '@/lib/api/errors';

export async function GET() {
  try {
    const supabase = await createClient();

    let actor;
    try { actor = await resolveActorContext(supabase); }
    catch (e) { if (e instanceof AuthError) return handleAuthError(e); throw e; }

    // Effective ADMIN role required (primary or additional)
    try { requireEffectiveRole(actor, 'ADMIN'); }
    catch (e) { if (e instanceof AuthError) return handleAuthError(e); throw e; }

    // Return all profiles for the actor's firm (same-firm access only)
    const { data: profiles, error } = await supabase
      .from('profiles')
      .select('id, full_name, role, is_active')
      .eq('firm_id', actor.firmId)
      .order('full_name', { ascending: true });

    if (error) {
      console.error('[api/admin/profiles GET] query failed');
      return NextResponse.json({ error: 'Unable to load profiles' }, { status: 500 });
    }

    return NextResponse.json({ profiles: profiles ?? [] });
  } catch (err) {
    console.error('[api/admin/profiles GET] unexpected error');
    return INTERNAL_ERROR();
  }
}
