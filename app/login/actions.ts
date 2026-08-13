'use server';
import { createClient } from '@/lib/supabase/server';
import { logSecurityEvent } from '@/lib/security/logger';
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
    // Log LOGIN_FAILURE — no authenticated session, so auth.uid() is NULL inside
    // fn_log_security_event. The function permits this for LOGIN_FAILURE only.
    // Email is masked — never log the full credential.
    await logSecurityEvent(supabase, 'LOGIN_FAILURE', {
      success: false,
      metadata: {
        email_hint: email.slice(0, 3) + '***',
        reason: 'invalid_credentials',
      },
    });
    // Generic message — do not reveal whether the email address exists
    return { error: 'Invalid credentials. Please check your email and password.' };
  }

  // Log LOGIN_SUCCESS — user is now authenticated (AAL1); update last_login_at
  await logSecurityEvent(supabase, 'LOGIN_SUCCESS', {
    metadata: { method: 'email_password' },
  });

  // Update last_login_at (non-critical — do not block redirect on failure)
  supabase
    .from('profiles')
    .update({ last_login_at: new Date().toISOString() })
    .eq('id', data.user.id)
    .then(({ error: upErr }) => {
      if (upErr) console.error('[loginAction] last_login_at update failed:', upErr.message);
    });

  redirect('/mfa-verify');
}

export async function logoutAction(): Promise<void> {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user) {
    // Log LOGOUT before signOut invalidates the session
    await logSecurityEvent(supabase, 'LOGOUT');
    await supabase.auth.signOut();
  }

  redirect('/login');
}
