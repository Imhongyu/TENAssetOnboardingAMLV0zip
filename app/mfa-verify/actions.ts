'use server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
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

  // Verify
  const { error: verifyError } = await supabase.auth.mfa.verify({
    factorId,
    challengeId: challengeData.id,
    code,
  });

  if (verifyError) {
    try {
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
          metadata: { context: 'verification' },
        });
      }
    } catch {
      // Non-critical
    }
    return { error: 'Invalid code. Please check your authenticator app and try again.' };
  }

  // Success — log
  try {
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
        metadata: { context: 'verification' },
      });
    }
  } catch {
    // Non-critical
  }

  redirect('/dashboard');
}
