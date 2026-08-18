/**
 * DELETE /api/cases/[id]/cpi-evidence-link/[linkId]
 *
 * Soft-removes an active CPI evidence link.
 * Calls fn_remove_cpi_evidence_link (SECURITY DEFINER).
 *
 * TRUST MODEL: user-JWT only; no service-role client.
 * PERMITTED ROLES: ADMIN, COMPLIANCE_OFFICER only (effective).
 * PRIVACY: link_note NOT returned in success payload or audit events.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient }              from '@/lib/supabase/server';
import { resolveActorContext, requireEffectiveRole, AuthError } from '@/lib/auth/effective-role';
import { handleAuthError, rpcErrResponse, INVALID_INPUT, NOT_FOUND, INTERNAL_ERROR } from '@/lib/api/errors';

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; linkId: string }> },
) {
  try {
    const { id: caseId, linkId } = await params;
    const supabase = await createClient();

    // ── Auth ──────────────────────────────────────────────────────────────────
    let actor;
    try { actor = await resolveActorContext(supabase); }
    catch (e) { if (e instanceof AuthError) return handleAuthError(e); throw e; }

    try { requireEffectiveRole(actor, 'ADMIN', 'COMPLIANCE_OFFICER'); }
    catch (e) { if (e instanceof AuthError) return handleAuthError(e); throw e; }

    // Case ownership pre-check (not strictly required since RPC enforces firm_id,
    // but provides a clearer 404 to the caller)
    const { data: caseRow } = await supabase
      .from('cases')
      .select('id, firm_id')
      .eq('id', caseId)
      .eq('firm_id', actor.firmId)
      .single();
    if (!caseRow) return NOT_FOUND('Case not found or access denied');

    if (!linkId || !linkId.trim()) return INVALID_INPUT('linkId path parameter is required');

    // ── Call RPC ──────────────────────────────────────────────────────────────
    const { error: rpcError } = await supabase.rpc(
      'fn_remove_cpi_evidence_link',
      { p_cpi_evidence_link_id: linkId.trim() },
    );

    if (rpcError) return rpcErrResponse('fn_remove_cpi_evidence_link', rpcError.message);

    return NextResponse.json({
      success: true,
      cpi_evidence_link_id: linkId.trim(),
    });
  } catch (err) {
    console.error('[cpi-evidence-link DELETE] unexpected', { name: err instanceof Error ? err.name : typeof err });
    return INTERNAL_ERROR();
  }
}
