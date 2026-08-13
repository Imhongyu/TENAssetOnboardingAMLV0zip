'use server';
import { createClient } from '@/lib/supabase/server';
import { logSecurityEvent } from '@/lib/security/logger';
import { redirect } from 'next/navigation';

export async function verifyMFAAction(
  _prevState: { error?: string } | null,
  formData: FormData
): Promise<{ error: string }> {
  const factorId = (formData.get('factorId') as string | null) ?? '';
  const code = (formData.get('code') as string | null)?.replace(/\s/g, '') ?? '';

  if (!factorId || code.length !== 6) {
    return { error: 'Please enter the 6-digit code.' };
  }

  const supabase = await createClient();

  // Verify the caller has an authenticated session (AAL1 at minimum)
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  // Resolve profile server-side — never accept user/firm identity from form data
  const { data: profileData } = await supabase
    .from('profiles')
    .select('id, firm_id, is_active')
    .eq('id', user.id)
    .single();

  const hasProfile = !!(profileData?.firm_id && profileData.is_active);

  // Create challenge
  const { data: challengeData, error: challengeError } = await supabase.auth.mfa.challenge({
    factorId,
  });

  if (challengeError || !challengeData) {
    return { error: 'Unable to create challenge. Please try again.' };
  }

  // Verify the TOTP code
  const { error: verifyError } = await supabase.auth.mfa.verify({
    factorId,
    challengeId: challengeData.id,
    code,
  });

  if (verifyError) {
    // Log MFA_FAILURE — user is authenticated (AAL1) but code was wrong.
    // Only log if we have a valid profile to associate the event with.
    if (hasProfile) {
      await logSecurityEvent(
        { userId: user.id, firmId: profileData!.firm_id! },
        'MFA_FAILURE',
        { metadata: { context: 'login_verification' } }
      );
    } else {
      console.error(
        `[verifyMFAAction] Cannot log MFA_FAILURE: profile not found or inactive for user ${user.id}`
      );
    }
    return { error: 'Invalid code. Please check your authenticator app and try again.' };
  }

  // TOTP verification succeeded. Now confirm the session has actually reached AAL2.
  // Do NOT log MFA_VERIFIED or LOGIN_SUCCESS based on the mfa.verify() call alone —
  // the session assurance level must be confirmed independently.
  const { data: aalData, error: aalError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();

  if (aalError || aalData?.currentLevel !== 'aal2') {
    // This should not normally happen after a successful verify(), but if it does,
    // do not grant or record AAL2 status.
    console.error(
      `[verifyMFAAction] AAL2 not confirmed after successful verify. ` +
      `currentLevel=${aalData?.currentLevel}. aalError=${aalError?.message}`
    );
    return {
      error: 'Authentication assurance could not be confirmed. Please try again.',
    };
  }

  // AAL2 is confirmed. Log both MFA_VERIFIED (the TOTP event) and LOGIN_SUCCESS
  // (the full mandatory auth flow completing at AAL2). Only log if profile is valid.
  if (hasProfile) {
    const ctx = { userId: user.id, firmId: profileData!.firm_id! };

    await logSecurityEvent(ctx, 'MFA_VERIFIED', {
      metadata: { context: 'login_verification' },
    });

    await logSecurityEvent(ctx, 'LOGIN_SUCCESS', {
      metadata: { aal: 'aal2', method: 'totp' },
    });
  } else {
    console.error(
      `[verifyMFAAction] Cannot log MFA_VERIFIED / LOGIN_SUCCESS: ` +
      `profile not found or inactive for user ${user.id}`
    );
  }

  redirect('/dashboard');
}
