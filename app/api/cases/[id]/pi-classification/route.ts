/**
 * POST /api/cases/[id]/pi-classification
 *
 * Sets or changes the PI case classification for a live case by calling the
 * SECURITY DEFINER RPC fn_set_pi_case_classification.
 *
 * TRUST MODEL
 * ───────────
 * • resolveActorContext() → effective roles → firm_id → AAL2 (all server-side).
 * • The RPC enforces all the same gates server-side; this route adds an
 *   application-layer pre-check so callers get a clear HTTP 4xx before DB.
 * • No service-role client. No direct DML on PI tables.
 *
 * PERMITTED ROLES
 * ───────────────
 * ADMIN, COMPLIANCE_OFFICER only (effective).
 *
 * PRIVACY
 * ───────
 * No financial values are written to logs, audit events, or security events.
 * The RPC itself writes only classification_code (not monetary amounts) to
 * the audit trail.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient }              from '@/lib/supabase/server';
import { resolveActorContext, requireEffectiveRole, AuthError } from '@/lib/auth/effective-role';
import { handleAuthError, rpcErrResponse, INVALID_INPUT, NOT_FOUND, INTERNAL_ERROR } from '@/lib/api/errors';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id: caseId } = await params;
    const supabase = await createClient();

    // ── 1. Auth: resolve effective-role context (includes AAL2 + profile) ─────
    let actor;
    try { actor = await resolveActorContext(supabase); }
    catch (e) { if (e instanceof AuthError) return handleAuthError(e); throw e; }

    // ── 2. Role: ADMIN or COMPLIANCE_OFFICER only (effective) ─────────────────
    try { requireEffectiveRole(actor, 'ADMIN', 'COMPLIANCE_OFFICER'); }
    catch (e) { if (e instanceof AuthError) return handleAuthError(e); throw e; }

    // ── 3. Case belongs to this firm ──────────────────────────────────────────
    const { data: caseRow } = await supabase
      .from('cases')
      .select('id, firm_id')
      .eq('id', caseId)
      .eq('firm_id', actor.firmId)
      .single();
    if (!caseRow) return NOT_FOUND('Case not found or access denied');

    // ── 4. Parse and validate body ────────────────────────────────────────────
    let body: unknown;
    try { body = await request.json(); }
    catch { return INVALID_INPUT('Invalid JSON body'); }

    const { classification_code, note } = body as Record<string, unknown>;

    if (typeof classification_code !== 'string' || !classification_code.trim()) {
      return INVALID_INPUT('classification_code is required');
    }
    if (note !== undefined && note !== null && typeof note !== 'string') {
      return INVALID_INPUT('note must be a string or omitted');
    }

    // ── 5. Validate classification_code is active for this firm ───────────────
    // (The RPC also validates this; the pre-check gives a clearer HTTP 400.)
    const { data: configRow } = await supabase
      .from('pi_classification_config')
      .select('id, classification_code, label')
      .eq('firm_id', actor.firmId)
      .eq('classification_code', classification_code.trim())
      .eq('is_active', true)
      .neq('classification_code', 'UNDETERMINED')
      .maybeSingle();

    if (!configRow) {
      return INVALID_INPUT(`classification_code '${classification_code}' is not an active classification for this firm`);
    }

    // ── 6. Call RPC ───────────────────────────────────────────────────────────
    // fn_set_pi_case_classification is SECURITY DEFINER and enforces:
    //   auth.uid(), AAL2, active profile, ADMIN/COMPLIANCE_OFFICER role,
    //   firm ownership, and valid classification_code internally.
    const { data: rpcData, error: rpcError } = await supabase.rpc(
      'fn_set_pi_case_classification',
      {
        p_case_id:             caseId,
        p_classification_code: classification_code.trim(),
        p_note:                typeof note === 'string' ? note.trim() || null : null,
      },
    );

    if (rpcError) return rpcErrResponse('fn_set_pi_case_classification', rpcError.message);

    // ── 7. Return safe success metadata ───────────────────────────────────────
    return NextResponse.json({
      success: true,
      case_id:             caseId,
      classification_code: classification_code.trim(),
      label:               configRow.label,
      rpc_result:          rpcData,
    });
  } catch (err) {
    console.error('[pi-classification POST] unexpected', { name: err instanceof Error ? err.name : typeof err });
    return INTERNAL_ERROR();
  }
}
