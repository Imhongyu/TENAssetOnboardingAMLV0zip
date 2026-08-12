'use server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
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
    // Log MFA failure
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        const { data: profile } = await supabase
          .from('profiles')
          .select('id, firm_id')
          .eq('id', user.id)
          .single();
        if (profile) {
          const admin = createAdminClient();
          await admin.from('security_events').insert({
            firm_id: profile.firm_id,
            user_id: user.id,
            event_type: 'MFA_CHALLENGE_FAILURE',
            success: false,
            metadata: { context: 'enrollment' },
          });
        }
      }
    } catch {
      // Non-critical
    }
    return { error: 'Invalid code. Please check your authenticator app and try again.' };
  }

  // Log MFA success
  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (user) {
      const { data: profile } = await supabase
        .from('profiles')
        .select('id, firm_id')
        .eq('id', user.id)
        .single();
      if (profile) {
        const admin = createAdminClient();
        await admin.from('security_events').insert({
          firm_id: profile.firm_id,
          user_id: user.id,
          event_type: 'MFA_CHALLENGE_SUCCESS',
          success: true,
          metadata: { context: 'enrollment' },
        });
      }
    }
  } catch {
    // Non-critical
  }

  redirect('/dashboard');
}
