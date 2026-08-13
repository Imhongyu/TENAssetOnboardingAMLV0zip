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
    // Log MFA_FAILURE during enrollment
    await logSecurityEvent(supabase, 'MFA_FAILURE', {
      success: false,
      metadata: { context: 'enrollment' },
    });
    return { error: 'Invalid code. Please check your authenticator app and try again.' };
  }

  // Log MFA_ENROLLED — TOTP factor successfully enrolled and verified
  await logSecurityEvent(supabase, 'MFA_ENROLLED', {
    metadata: { context: 'enrollment' },
  });

  redirect('/dashboard');
}
