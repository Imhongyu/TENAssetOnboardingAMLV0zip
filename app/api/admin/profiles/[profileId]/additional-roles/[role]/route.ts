/**
 * DELETE /api/admin/profiles/[profileId]/additional-roles/[role]
 *
 * Revokes an active additional role from a profile via fn_revoke_additional_role
 * (Migration 022).
 *
 * ADMIN-ONLY (primary role check).
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { resolveActorContext, AuthError } from '@/lib/auth/effective-role';
import {
  handleAuthError, rpcErrResponse, NOT_FOUND, FORBIDDEN, INTERNAL_ERROR,
} from '@/lib/api/errors';

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ profileId: string; role: string }> }
) {
  try {
    const { profileId, role } = await params;
    const supabase = await createClient();

    let actor;
    try {
      actor = await resolveActorContext(supabase);
    } catch (e) {
      if (e instanceof AuthError) return handleAuthError(e);
      throw e;
    }

    // ADMIN primary role required
    if (actor.primaryRole !== 'ADMIN') {
      return FORBIDDEN('ADMIN primary role required');
    }

    // Verify target profile belongs to ADMIN's firm
    const { data: targetProfile } = await supabase
      .from('profiles')
      .select('id, firm_id')
      .eq('id', profileId)
      .eq('firm_id', actor.firmId)
      .single();

    if (!targetProfile) {
      return NOT_FOUND('Profile not found or access denied');
    }

    // Call fn_revoke_additional_role — SECURITY DEFINER (Migration 022)
    const { error: rpcError } = await (supabase as any).rpc('fn_revoke_additional_role', {
      p_profile_id: profileId,
      p_role:       role,
    });

    if (rpcError) {
      return rpcErrResponse('fn_revoke_additional_role', rpcError?.message);
    }

    return NextResponse.json({ revoked: true });
  } catch (err) {
    console.error('[api/admin/profiles/:id/additional-roles/:role DELETE] unexpected', err);
    return INTERNAL_ERROR();
  }
}
