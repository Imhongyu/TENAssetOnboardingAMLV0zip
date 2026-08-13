'use server';
/**
 * Server Actions for the case workspace page.
 *
 * logCaseViewedAction is the ONLY path for recording a CASE_VIEWED security
 * event. It is called exclusively by the <CaseViewedLogger> client component
 * on first mount — never on prefetch, never on re-render.
 *
 * Trust boundary:
 *   - User identity resolved from the verified Supabase session (auth.getUser)
 *   - firm_id resolved from public.profiles — never from client arguments
 *   - AAL2 verified via getAuthenticatorAssuranceLevel before logging
 *   - Case ownership validated against the resolved firm_id
 *   - Security logger uses the service-role admin client internally
 */

import { createClient } from '@/lib/supabase/server';
import { logSecurityEvent } from '@/lib/security/logger';

/**
 * Record a CASE_VIEWED security event for the given case.
 *
 * @param caseId  The UUID of the case being viewed — supplied by the trusted
 *                server-rendered page, not from user-controlled browser input.
 * @param caseNumber  Human-readable identifier stored in safe metadata only.
 */
export async function logCaseViewedAction(
  caseId: string,
  caseNumber: string
): Promise<void> {
  const supabase = await createClient();

  // 1. Verify an active authenticated session exists
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    // No authenticated session — silently abort; do not log an event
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
  // CASE_VIEWED must only be recorded for fully authenticated (AAL2) sessions.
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

  // 4. Log the event — fn_log_security_event will independently validate:
  //    - profile active and firm_id match
  //    - case belongs to this firm (cross-firm check in the DB function)
  await logSecurityEvent(
    { userId: user.id, firmId: profile.firm_id },
    'CASE_VIEWED',
    {
      caseId,
      metadata: { case_number: caseNumber },
    }
  );
}
