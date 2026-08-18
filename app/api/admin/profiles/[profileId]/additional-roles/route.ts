/**
 * GET  /api/admin/profiles/[profileId]/additional-roles
 * POST /api/admin/profiles/[profileId]/additional-roles
 *
 * Read and grant additional roles for a profile.
 * Uses fn_grant_profile_additional_role (Migration 022) for POST.
 *
 * AUTHORIZATION
 * ─────────────
 * Effective ADMIN role required (primary ∪ additional).
 * A user with additional ADMIN role (but non-ADMIN primary) must be permitted.
 * Uses requireEffectiveRole(actor, 'ADMIN').
 *
 * The DB triggers enforce:
 *  • No role matching the primary role (trg_validate_profile_additional_role).
 *  • No duplicate active grants.
 *  • No future primary-role change that would duplicate an active additional role
 *    (trg_prevent_role_duplication_on_primary_change, Migration 022).
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { resolveActorContext, requireEffectiveRole, AuthError } from '@/lib/auth/effective-role';
import {
  handleAuthError, rpcErrResponse, INVALID_INPUT, NOT_FOUND, INTERNAL_ERROR,
} from '@/lib/api/errors';

// GET — list additional roles for a profile
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ profileId: string }> }
) {
  try {
    const { profileId } = await params;
    const supabase = await createClient();

    let actor;
    try { actor = await resolveActorContext(supabase); }
    catch (e) { if (e instanceof AuthError) return handleAuthError(e); throw e; }

    // Effective ADMIN role required (primary or additional)
    try { requireEffectiveRole(actor, 'ADMIN'); }
    catch (e) { if (e instanceof AuthError) return handleAuthError(e); throw e; }

    // Verify target profile belongs to the same firm as the actor
    const { data: targetProfile, error: profileError } = await supabase
      .from('profiles')
      .select('id, full_name, role, firm_id, is_active')
      .eq('id', profileId)
      .eq('firm_id', actor.firmId)
      .single();

    if (profileError || !targetProfile) {
      return NOT_FOUND('Profile not found or access denied');
    }

    const { data: roles, error: rolesError } = await supabase
      .from('profile_additional_roles')
      .select(`
        id, role, granted_at, revoked_at,
        granted_by:profiles!profile_additional_roles_granted_by_fkey(id, full_name, role),
        revoked_by:profiles!profile_additional_roles_revoked_by_fkey(id, full_name, role)
      `)
      .eq('profile_id', profileId)
      .order('granted_at', { ascending: false });

    if (rolesError) {
      console.error('[api/admin/profiles/:id/additional-roles GET]', rolesError.message);
      return NextResponse.json({ error: 'Unable to load additional roles' }, { status: 500 });
    }

    return NextResponse.json({
      profile: {
        id:       targetProfile.id,
        fullName: targetProfile.full_name,
        role:     targetProfile.role,
        isActive: targetProfile.is_active,
      },
      additionalRoles: roles ?? [],
    });
  } catch (err) {
    console.error('[api/admin/profiles/:id/additional-roles GET] unexpected', err);
    return INTERNAL_ERROR();
  }
}

// POST — grant an additional role
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ profileId: string }> }
) {
  try {
    const { profileId } = await params;
    const supabase = await createClient();

    let actor;
    try { actor = await resolveActorContext(supabase); }
    catch (e) { if (e instanceof AuthError) return handleAuthError(e); throw e; }

    // Effective ADMIN role required (primary or additional)
    try { requireEffectiveRole(actor, 'ADMIN'); }
    catch (e) { if (e instanceof AuthError) return handleAuthError(e); throw e; }

    let body: Record<string, unknown>;
    try { body = await request.json(); }
    catch { return INVALID_INPUT('Invalid request body'); }

    const role = body.role as string | undefined;
    if (!role) return INVALID_INPUT('role is required');

    // Call fn_grant_profile_additional_role — SECURITY DEFINER (Migration 022)
    // Parameters: p_profile_id UUID, p_role public.user_role
    const { data: rpcResult, error: rpcError } = await (supabase as any).rpc(
      'fn_grant_profile_additional_role',
      {
        p_profile_id: profileId,
        p_role:       role,
      }
    );

    if (rpcError || !rpcResult) {
      return rpcErrResponse('fn_grant_profile_additional_role', rpcError?.message);
    }

    return NextResponse.json({ grantId: rpcResult }, { status: 201 });
  } catch (err) {
    console.error('[api/admin/profiles/:id/additional-roles POST] unexpected', err);
    return INTERNAL_ERROR();
  }
}
