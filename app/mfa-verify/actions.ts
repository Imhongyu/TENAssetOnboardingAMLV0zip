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

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/login');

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
    // Log MFA_FAILURE — user is authenticated (AAL1) but code was wrong
    await logSecurityEvent(supabase, 'MFA_FAILURE', {
      success: false,
      metadata: { context: 'verification' },
    });
    return { error: 'Invalid code. Please check your authenticator app and try again.' };
  }

  // Log MFA_VERIFIED — user has now reached AAL2
  await logSecurityEvent(supabase, 'MFA_VERIFIED', {
    metadata: { context: 'verification' },
  });

  redirect('/dashboard');
}
