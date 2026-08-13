'use server';
import { createClient } from '@/lib/supabase/server';
import { logSecurityEvent } from '@/lib/security/logger';
import { redirect } from 'next/navigation';

export async function verifyEnrollmentAction(
  _prevState: { error?: string } | null,
  formData: FormData
): Promise<{ error: string }> {
  const factorId = (formData.get('factorId') as string | null) ?? '';
  const code = (formData.get('code') as string | null)?.replace(/\s/g, '') ?? '';

  if (!factorId || code.length !== 6) {
    return { error: 'Please enter the 6-digit code from your authenticator app.' };
  }

  const supabase = await createClient();

  // Verify caller has an authenticated session
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  // Resolve profile server-side — never accept user/firm identity from form data
  const { data: profileData } = await supabase
    .from('profiles')
    .select('id, firm_id, is_active')
    .eq('id', user.id)
    .single();

  const hasProfile = !!(profileData?.firm_id && profileData.is_active);

  // Create a challenge
  const { data: challengeData, error: challengeError } = await supabase.auth.mfa.challenge({
    factorId,
  });

  if (challengeError || !challengeData) {
    return { error: 'Failed to create verification challenge. Please try again.' };
  }

  // Verify the code
  const { error: verifyError } = await supabase.auth.mfa.verify({
    factorId,
    challengeId: challengeData.id,
    code,
  });

  if (verifyError) {
    // Log MFA_FAILURE during enrollment (user is AAL1 authenticated)
    if (hasProfile) {
      await logSecurityEvent(
        { userId: user.id, firmId: profileData!.firm_id! },
        'MFA_FAILURE',
        { metadata: { context: 'enrollment' } }
      );
    } else {
      console.error(
        `[verifyEnrollmentAction] Cannot log MFA_FAILURE: profile not found or inactive for user ${user.id}`
      );
    }
    return { error: 'Invalid code. Please check your authenticator app and try again.' };
  }

  // TOTP enrollment and verification succeeded. Log MFA_ENROLLED.
  // Note: enrollment verify does not require an existing AAL2 session — this IS
  // the flow that establishes the TOTP factor for future AAL2 logins.
  if (hasProfile) {
    await logSecurityEvent(
      { userId: user.id, firmId: profileData!.firm_id! },
      'MFA_ENROLLED',
      { metadata: { context: 'enrollment' } }
    );
  } else {
    console.error(
      `[verifyEnrollmentAction] Cannot log MFA_ENROLLED: profile not found or inactive for user ${user.id}`
    );
  }

  redirect('/dashboard');
}
