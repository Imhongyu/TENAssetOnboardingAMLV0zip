/**
 * POST /api/cases/[id]/pi-classification
 *
 * Sets or changes the PI case classification for a live case by calling the
 * SECURITY DEFINER RPC fn_set_pi_case_classification.
 *
 * TRUST MODEL
 * ───────────
 * • auth.getUser() → active profile → firm_id → AAL2 → case ownership.
 * • The RPC enforces all the same gates server-side; this route adds an
 *   application-layer pre-check so callers get a clear HTTP 403 before
 *   reaching the DB.
 * • No service-role client. No direct DML on PI tables.
 *
 * PERMITTED ROLES
 * ───────────────
 * ADMIN, COMPLIANCE_OFFICER only.
 *
 * PRIVACY
 * ───────
 * No financial values are written to logs, audit events, or security events.
 * The RPC itself writes only classification_code (not monetary amounts) to
 * the audit trail.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient }              from '@/lib/supabase/server';

const WRITE_ROLES = ['ADMIN', 'COMPLIANCE_OFFICER'] as const;
type WriteRole = typeof WRITE_ROLES[number];

function isWriteRole(r: string): r is WriteRole {
  return (WRITE_ROLES as readonly string[]).includes(r);
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: caseId } = await params;

  // ── 1. Auth ────────────────────────────────────────────────────────────────
  const supabase = await createClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  }

  // ── 2. Profile ─────────────────────────────────────────────────────────────
  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('id, firm_id, role, is_active')
    .eq('id', user.id)
    .single();

  if (profileError || !profile?.firm_id || !profile.is_active) {
    return NextResponse.json({ error: 'Profile not found or inactive' }, { status: 403 });
  }

  // ── 3. Role — ADMIN or COMPLIANCE_OFFICER only ────────────────────────────
  if (!isWriteRole(profile.role)) {
    return NextResponse.json(
      { error: 'Insufficient permissions — ADMIN or COMPLIANCE_OFFICER required' },
      { status: 403 },
    );
  }

  // ── 4. AAL2 ───────────────────────────────────────────────────────────────
  const { data: aalData, error: aalError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aalError || aalData?.currentLevel !== 'aal2') {
    return NextResponse.json({ error: 'MFA verification required' }, { status: 403 });
  }

  // ── 5. Case belongs to this firm ──────────────────────────────────────────
  const { data: caseRow, error: caseError } = await supabase
    .from('cases')
    .select('id, firm_id')
    .eq('id', caseId)
    .eq('firm_id', profile.firm_id)
    .single();

  if (caseError || !caseRow) {
    return NextResponse.json({ error: 'Case not found' }, { status: 404 });
  }

  // ── 6. Parse and validate body ────────────────────────────────────────────
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const { classification_code, note } = body as Record<string, unknown>;

  if (typeof classification_code !== 'string' || !classification_code.trim()) {
    return NextResponse.json({ error: 'classification_code is required' }, { status: 400 });
  }

  if (note !== undefined && note !== null && typeof note !== 'string') {
    return NextResponse.json({ error: 'note must be a string or omitted' }, { status: 400 });
  }

  // ── 7. Validate classification_code is active for this firm ───────────────
  // (The RPC also validates this; the pre-check gives a clearer HTTP 400.)
  const { data: configRow, error: configError } = await supabase
    .from('pi_classification_config')
    .select('id, classification_code, label')
    .eq('firm_id', profile.firm_id)
    .eq('classification_code', classification_code.trim())
    .eq('is_active', true)
    .neq('classification_code', 'UNDETERMINED')
    .maybeSingle();

  if (configError || !configRow) {
    return NextResponse.json(
      { error: `classification_code '${classification_code}' is not an active classification for this firm` },
      { status: 400 },
    );
  }

  // ── 8. Call RPC ───────────────────────────────────────────────────────────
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

  if (rpcError) {
    // Surface the DB-level message (does not contain financial values)
    const msg = rpcError.message ?? 'Classification RPC failed';
    return NextResponse.json({ error: msg }, { status: 400 });
  }

  // ── 9. Return safe success metadata ───────────────────────────────────────
  return NextResponse.json({
    success: true,
    case_id:             caseId,
    classification_code: classification_code.trim(),
    label:               configRow.label,
    rpc_result:          rpcData,
  });
}
