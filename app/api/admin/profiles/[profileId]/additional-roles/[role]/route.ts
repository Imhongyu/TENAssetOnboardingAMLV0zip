/**
 * DELETE /api/admin/profiles/[profileId]/additional-roles/[role]
 *
 * Revokes an active additional role from a profile via
 * fn_revoke_profile_additional_role (Migration 022).
 *
 * AUTHORIZATION
 * ─────────────
 * Effective ADMIN role required (primary or additional).
 * Uses requireEffectiveRole(actor, 'ADMIN').
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { resolveActorContext, requireEffectiveRole, AuthError } from '@/lib/auth/effective-role';
import {
  handleAuthError, rpcErrResponse, NOT_FOUND, INTERNAL_ERROR,
} from '@/lib/api/errors';

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ profileId: string; role: string }> }
) {
  try {
    const { profileId, role } = await params;
    const supabase = await createClient();

    let actor;
    try { actor = await resolveActorContext(supabase); }
    catch (e) { if (e instanceof AuthError) return handleAuthError(e); throw e; }

    // Effective ADMIN role required (primary or additional)
    try { requireEffectiveRole(actor, 'ADMIN'); }
    catch (e) { if (e instanceof AuthError) return handleAuthError(e); throw e; }

    // Verify target profile belongs to the same firm as the actor
    const { data: targetProfile } = await supabase
      .from('profiles')
      .select('id, firm_id')
      .eq('id', profileId)
      .eq('firm_id', actor.firmId)
      .single();

    if (!targetProfile) {
      return NOT_FOUND('Profile not found or access denied');
    }

    // Call fn_revoke_profile_additional_role — SECURITY DEFINER (Migration 022)
    // Parameters: p_profile_id UUID, p_role public.user_role
    const { error: rpcError } = await (supabase as any).rpc('fn_revoke_profile_additional_role', {
      p_profile_id: profileId,
      p_role:       role,
    });

    if (rpcError) {
      return rpcErrResponse('fn_revoke_profile_additional_role', rpcError?.message);
    }

    return NextResponse.json({ revoked: true });
  } catch (err) {
    console.error('[api/admin/profiles/:id/additional-roles/:role DELETE] unexpected', err);
    return INTERNAL_ERROR();
  }
}
