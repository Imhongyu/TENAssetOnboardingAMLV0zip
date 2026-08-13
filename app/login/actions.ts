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
    // LOGIN_FAILURE is intentionally NOT logged here via application code.
    // Unauthenticated callers have no path to fn_log_security_event (EXECUTE
    // revoked from anon). Supabase native Auth logs capture failed attempts
    // with IP, timestamp, and email — this is the authoritative record for
    // V1 Phase 1 login failures.
    return { error: 'Invalid credentials. Please check your email and password.' };
  }

  // Password authentication succeeded (AAL1 only — MFA not yet verified).
  // This is NOT LOGIN_SUCCESS; that event is reserved for AAL2 completion.
  // Resolve profile server-side to obtain firm_id — never from form data.
  const { data: profileData } = await supabase
    .from('profiles')
    .select('id, firm_id, is_active')
    .eq('id', data.user.id)
    .single();

  if (profileData?.firm_id && profileData.is_active) {
    await logSecurityEvent(
      { userId: data.user.id, firmId: profileData.firm_id },
      'PRIMARY_AUTH_SUCCESS',
      { metadata: { method: 'email_password' } }
    );
  } else {
    // Profile missing or inactive — log a safe diagnostic; do not block login.
    console.error(
      `[loginAction] Cannot log PRIMARY_AUTH_SUCCESS: profile not found or inactive for user ${data.user.id}`
    );
  }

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
    // Resolve profile to obtain firm_id before the session is invalidated.
    const { data: profileData } = await supabase
      .from('profiles')
      .select('id, firm_id, is_active')
      .eq('id', user.id)
      .single();

    if (profileData?.firm_id && profileData.is_active) {
      // Log LOGOUT before signOut invalidates the session token.
      await logSecurityEvent(
        { userId: user.id, firmId: profileData.firm_id },
        'LOGOUT'
      );
    } else {
      console.error(
        `[logoutAction] Cannot log LOGOUT: profile not found or inactive for user ${user.id}`
      );
    }

    await supabase.auth.signOut();
  }

  redirect('/login');
}
