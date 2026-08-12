'use server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { redirect } from 'next/navigation';

export async function loginAction(
  _prevState: { error?: string } | null,
  formData: FormData
): Promise<{ error: string }> {
  const email = (formData.get('email') as string | null)?.trim() ?? '';
  const password = (formData.get('password') as string | null) ?? '';

  if (!email || !password) {
    return { error: 'Please enter your email and password.' };
  }

  const supabase = await createClient();

  const { data, error } = await supabase.auth.signInWithPassword({ email, password });

  if (error || !data.user) {
    // Log LOGIN_FAILURE via admin client (no user session available)
    try {
      const admin = createAdminClient();
      await admin.from('security_events').insert({
        event_type: 'LOGIN_FAILURE',
        success: false,
        metadata: { email_hint: email.slice(0, 3) + '***', reason: 'invalid_credentials' },
      });
    } catch {
      // Non-critical — don't expose logging errors
    }
    // Generic message — do not reveal whether email exists
    return { error: 'Invalid credentials. Please check your email and password.' };
  }

  // Log LOGIN_SUCCESS — get profile to resolve firm_id
  try {
    const { data: profile } = await supabase
      .from('profiles')
      .select('id, firm_id')
      .eq('id', data.user.id)
      .single();

    if (profile) {
      const admin = createAdminClient();
      await admin.from('security_events').insert({
        firm_id: profile.firm_id,
        user_id: data.user.id,
        event_type: 'LOGIN_SUCCESS',
        success: true,
        metadata: { method: 'email_password' },
      });

      // Update last_login_at
      await supabase
        .from('profiles')
        .update({ last_login_at: new Date().toISOString() })
        .eq('id', data.user.id);
    }
  } catch {
    // Non-critical
  }

  redirect('/mfa-verify');
}

export async function logoutAction(): Promise<void> {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user) {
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
          event_type: 'LOGOUT',
          success: true,
        });
      }
    } catch {
      // Non-critical
    }
    await supabase.auth.signOut();
  }

  redirect('/login');
}
