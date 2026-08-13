'use server';
/**
 * Server Actions for the case workspace page.
 *
 * logCaseViewedAction is the ONLY path for recording a CASE_VIEWED security
 * event. It is called exclusively by the <CaseViewedLogger> client component
 * on first mount — never on prefetch, never on re-render.
 *
 * Trust boundary:
 *   - Accepts only caseId from the client — case_number and all audit
 *     metadata are derived server-side from the database, never from
 *     browser-supplied arguments.
 *   - User identity resolved from the verified Supabase session (auth.getUser)
 *   - firm_id resolved from public.profiles — never from client arguments
 *   - AAL2 verified via getAuthenticatorAssuranceLevel before logging
 *   - Case ownership validated against the resolved firm_id before logging
 *   - Security logger uses the service-role admin client internally
 */

import { createClient } from '@/lib/supabase/server';
import { logSecurityEvent } from '@/lib/security/logger';

/**
 * Record a CASE_VIEWED security event for the given case.
 *
 * @param caseId  The UUID of the case being viewed — supplied by the trusted
 *                server-rendered parent page, not from user-controlled browser input.
 *                All other metadata (case_number, firm ownership) is derived
 *                server-side after authentication and authorisation checks.
 */
export async function logCaseViewedAction(caseId: string): Promise<void> {
  const supabase = await createClient();

  // 1. Verify an active authenticated session exists
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    console.warn('[logCaseViewedAction] No authenticated user; CASE_VIEWED not logged');
    return;
  }

  // 2. Resolve firm_id from the profile — never from client arguments
  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('id, firm_id, is_active')
    .eq('id', user.id)
    .single();

  if (profileError || !profile?.firm_id || !profile.is_active) {
    console.error(
      `[logCaseViewedAction] Cannot log CASE_VIEWED: ` +
      `profile missing, inactive, or has no firm_id for user ${user.id}. ` +
      `profileError=${profileError?.message ?? 'none'}`
    );
    return;
  }

  // 3. Verify the session has reached AAL2
  const { data: aalData, error: aalError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();

  if (aalError) {
    console.error(
      `[logCaseViewedAction] Could not verify AAL for CASE_VIEWED: ${aalError.message}`
    );
    return;
  }

  if (aalData?.currentLevel !== 'aal2') {
    console.warn(
      `[logCaseViewedAction] CASE_VIEWED not logged: session is ` +
      `${aalData?.currentLevel}, expected aal2. ` +
      `User ${user.id}, case ${caseId}.`
    );
    return;
  }

  // 4. Verify case ownership server-side — confirm the case belongs to this
  //    firm before passing caseId to the security logger. The DB function also
  //    performs this check independently; this is defence-in-depth.
  //    case_number is fetched here but NOT stored in metadata — the Security
  //    Audit UI joins cases(case_number) directly, so storing it in metadata
  //    would be redundant and would represent browser-untrusted data.
  const { data: caseRow, error: caseError } = await supabase
    .from('cases')
    .select('id')
    .eq('id', caseId)
    .eq('firm_id', profile.firm_id)
    .single();

  if (caseError || !caseRow) {
    console.error(
      `[logCaseViewedAction] Case ${caseId} not found or does not belong to ` +
      `firm ${profile.firm_id} for user ${user.id}. ` +
      `caseError=${caseError?.message ?? 'none'}`
    );
    return;
  }

  // 5. Log the event — fn_log_security_event independently re-validates:
  //    profile active, firm_id match, case belongs to this firm.
  //    No case_number in metadata — the Security Audit UI joins cases(case_number).
  await logSecurityEvent(
    { userId: user.id, firmId: profile.firm_id },
    'CASE_VIEWED',
    { caseId }
  );
}
