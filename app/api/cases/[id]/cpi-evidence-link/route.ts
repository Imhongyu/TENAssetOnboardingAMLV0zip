/**
 * POST /api/cases/[id]/cpi-evidence-link
 *
 * Links an existing evidence record to a CPI (assessment × config item).
 * Calls fn_link_cpi_evidence (SECURITY DEFINER).
 * Source types: DOCUMENT | KYC_FACT | PI_EVIDENCE
 *
 * TRUST MODEL: user-JWT only; no service-role client.
 * PERMITTED ROLES: ADMIN, COMPLIANCE_OFFICER only (effective).
 * PRIVACY: link_note NOT returned in success payload or audit events.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient }              from '@/lib/supabase/server';
import { resolveActorContext, requireEffectiveRole, AuthError } from '@/lib/auth/effective-role';
import { handleAuthError, rpcErrResponse, INVALID_INPUT, NOT_FOUND, INTERNAL_ERROR } from '@/lib/api/errors';

const VALID_SRC_TYPES = ['DOCUMENT', 'KYC_FACT', 'PI_EVIDENCE'] as const;

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id: caseId } = await params;
    const supabase = await createClient();

    // ── Auth ──────────────────────────────────────────────────────────────────
    let actor;
    try { actor = await resolveActorContext(supabase); }
    catch (e) { if (e instanceof AuthError) return handleAuthError(e); throw e; }

    try { requireEffectiveRole(actor, 'ADMIN', 'COMPLIANCE_OFFICER'); }
    catch (e) { if (e instanceof AuthError) return handleAuthError(e); throw e; }

    const { data: caseRow } = await supabase
      .from('cases')
      .select('id, firm_id')
      .eq('id', caseId)
      .eq('firm_id', actor.firmId)
      .single();
    if (!caseRow) return NOT_FOUND('Case not found or access denied');

    // ── Parse body ────────────────────────────────────────────────────────────
    let body: unknown;
    try { body = await request.json(); }
    catch { return INVALID_INPUT('Invalid JSON body'); }

    const b = body as Record<string, unknown>;

    if (typeof b.cpi_assessment_id !== 'string' || !b.cpi_assessment_id.trim()) {
      return INVALID_INPUT('cpi_assessment_id is required');
    }
    if (typeof b.config_item_id !== 'string' || !b.config_item_id.trim()) {
      return INVALID_INPUT('config_item_id is required');
    }
    if (!VALID_SRC_TYPES.includes(b.source_type as typeof VALID_SRC_TYPES[number])) {
      return INVALID_INPUT('source_type must be DOCUMENT, KYC_FACT, or PI_EVIDENCE');
    }
    if (typeof b.source_id !== 'string' || !b.source_id.trim()) {
      return INVALID_INPUT('source_id is required');
    }
    if (b.link_note !== undefined && b.link_note !== null && typeof b.link_note !== 'string') {
      return INVALID_INPUT('link_note must be a string or omitted');
    }

    // ── Call RPC ──────────────────────────────────────────────────────────────
    const { data: rpcData, error: rpcError } = await supabase.rpc(
      'fn_link_cpi_evidence',
      {
        p_cpi_assessment_id: (b.cpi_assessment_id as string).trim(),
        p_config_item_id:    (b.config_item_id as string).trim(),
        p_source_type:       b.source_type as string,
        p_source_id:         (b.source_id as string).trim(),
        p_link_note:         typeof b.link_note === 'string' ? b.link_note.trim() || null : null,
      },
    );

    if (rpcError) return rpcErrResponse('fn_link_cpi_evidence', rpcError.message);

    return NextResponse.json({
      success: true,
      cpi_evidence_link_id: rpcData,
      cpi_assessment_id:    (b.cpi_assessment_id as string).trim(),
      config_item_id:       (b.config_item_id as string).trim(),
      source_type:          b.source_type,
      source_id:            (b.source_id as string).trim(),
      // link_note NOT returned — privacy boundary
    });
  } catch (err) {
    console.error('[cpi-evidence-link POST] unexpected', { name: err instanceof Error ? err.name : typeof err });
    return INTERNAL_ERROR();
  }
}
