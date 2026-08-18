/**
 * GET /api/auth/me
 *
 * Returns the authenticated actor's effective role context for UI display.
 * Used by client components to gate role-dependent UI actions (R2-9).
 *
 * RETURNS
 * ───────
 * {
 *   userId:        string;
 *   primaryRole:   string;
 *   effectiveRoles: string[];
 *   fullName:      string;
 * }
 *
 * SECURITY
 * ────────
 * • Requires AAL2 (enforced by resolveActorContext).
 * • No sensitive content is included in the response.
 */

import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { resolveActorContext, AuthError } from '@/lib/auth/effective-role';
import { handleAuthError, INTERNAL_ERROR } from '@/lib/api/errors';

export async function GET() {
  try {
    const supabase = await createClient();

    let actor;
    try { actor = await resolveActorContext(supabase); }
    catch (e) { if (e instanceof AuthError) return handleAuthError(e); throw e; }

    return NextResponse.json({
      userId:         actor.userId,
      primaryRole:    actor.primaryRole,
      effectiveRoles: actor.effectiveRoles,
      fullName:       actor.fullName,
    });
  } catch (err) {
    console.error('[api/auth/me GET] unexpected error');
    return INTERNAL_ERROR();
  }
}
