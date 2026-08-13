/**
 * POST /api/documents/fields/[fieldId]/verify
 *
 * Human verification of a machine-extracted candidate field.
 *
 * TRUST MODEL
 * ───────────
 * • Browser supplies: verificationStatus (CONFIRMED|CORRECTED|REJECTED|NOT_APPLICABLE)
 *   and optionally verifiedValue (required for CORRECTED).
 * • Server verifies: auth.getUser() + active profile + role (ADMIN/CO only) + AAL2 +
 *   firm/case/document/extraction/field ownership — from authoritative server sources.
 * • Server derives: verified_by from the authenticated session (never from the browser).
 * • The DB function fn_verify_extracted_field performs all validation and the UPDATE
 *   within a single server-side transaction.
 *
 * VERIFICATION ROLES
 * ──────────────────
 * ADMIN, COMPLIANCE_OFFICER: may confirm, correct, reject, or mark not-applicable.
 * RELATIONSHIP_MANAGER: may view candidates but cannot be the final verifier in V1.
 * VIEWER: read-only; cannot perform any verification action.
 *
 * AUDIT
 * ─────
 * fn_verify_extracted_field writes a DOCUMENT_FIELD_CONFIRMED/CORRECTED/REJECTED
 * audit event containing only: document_id, document_type, extraction_id, field_name,
 * verification_action. The candidate_value and verified_value are NEVER stored in
 * audit_events or security_events.
 */

import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import type { VerificationStatus } from '@/types/database';

const VERIFICATION_ROLES = ['ADMIN', 'COMPLIANCE_OFFICER'] as const;

const ALLOWED_STATUSES: VerificationStatus[] = [
  'CONFIRMED',
  'CORRECTED',
  'REJECTED',
  'NOT_APPLICABLE',
];

export async function POST(
  request: Request,
  { params }: { params: Promise<{ fieldId: string }> }
) {
  const { fieldId } = await params;

  // ── 1. Parse body ──────────────────────────────────────────────────────────
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }

  const verificationStatus = typeof body.verificationStatus === 'string'
    ? body.verificationStatus as VerificationStatus
    : null;

  const verifiedValue = typeof body.verifiedValue === 'string'
    ? body.verifiedValue.trim()
    : null;

  if (!verificationStatus || !ALLOWED_STATUSES.includes(verificationStatus)) {
    return NextResponse.json(
      { error: `verificationStatus must be one of: ${ALLOWED_STATUSES.join(', ')}` },
      { status: 400 }
    );
  }

  if (verificationStatus === 'CORRECTED' && (!verifiedValue || verifiedValue.length === 0)) {
    return NextResponse.json(
      { error: 'verifiedValue is required for CORRECTED status' },
      { status: 400 }
    );
  }

  // ── 2. Auth ────────────────────────────────────────────────────────────────
  const supabase = await createClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  }

  // ── 3. Profile ─────────────────────────────────────────────────────────────
  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('id, firm_id, role, is_active')
    .eq('id', user.id)
    .single();

  if (profileError || !profile?.firm_id || !profile.is_active) {
    return NextResponse.json({ error: 'Profile not found or inactive' }, { status: 403 });
  }

  // ── 4. Role ────────────────────────────────────────────────────────────────
  if (!VERIFICATION_ROLES.includes(profile.role as typeof VERIFICATION_ROLES[number])) {
    return NextResponse.json(
      { error: 'Insufficient permissions. Only ADMIN and COMPLIANCE_OFFICER may verify extracted fields.' },
      { status: 403 }
    );
  }

  // ── 5. AAL2 ───────────────────────────────────────────────────────────────
  const { data: aalData, error: aalError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aalError || aalData?.currentLevel !== 'aal2') {
    return NextResponse.json({ error: 'MFA verification required' }, { status: 403 });
  }

  // ── 6. Admin client ────────────────────────────────────────────────────────
  let adminClient: ReturnType<typeof createAdminClient>;
  try {
    adminClient = createAdminClient();
  } catch (err) {
    console.error('[verify-field] Admin client unavailable:', err);
    return NextResponse.json({ error: 'Service unavailable' }, { status: 503 });
  }

  // ── 7. fn_verify_extracted_field — SECURITY DEFINER ───────────────────────
  // This function:
  //   a. Verifies field exists and belongs to p_firm_id
  //   b. Validates verificationStatus
  //   c. For CORRECTED: ensures verifiedValue is non-empty
  //   d. UPDATE document_extracted_fields (verification_status, verified_value,
  //      verified_by=p_user_id, verified_at=now())
  //   e. Writes privacy-safe audit event (no candidate/verified values in audit)
  //   f. Returns updated field as JSONB
  //
  // p_firm_id and p_user_id are from the verified server session — never from
  // browser form data.
  const { data: updatedField, error: verifyError } = await adminClient
    .rpc('fn_verify_extracted_field', {
      p_field_id:            fieldId,
      p_user_id:             user.id,
      p_firm_id:             profile.firm_id,
      p_verification_status: verificationStatus,
      p_verified_value:      verifiedValue ?? null,
    });

  if (verifyError || !updatedField) {
    const msg = verifyError?.message ?? 'Unknown error';
    console.error('[verify-field] fn_verify_extracted_field failed:', msg);

    // Surface safe error messages (firm mismatch, not-found, invalid status)
    if (msg.includes('not found') || msg.includes('firm mismatch')) {
      return NextResponse.json({ error: 'Field not found or access denied' }, { status: 404 });
    }
    if (msg.includes('invalid verification_status') || msg.includes('verified_value')) {
      return NextResponse.json({ error: msg.replace('fn_verify_extracted_field: ', '') }, { status: 400 });
    }
    return NextResponse.json({ error: 'Verification failed. Please try again.' }, { status: 500 });
  }

  return NextResponse.json({ field: updatedField });
}
