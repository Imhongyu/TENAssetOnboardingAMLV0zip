import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import type { Profile } from '@/types/database';

export async function createClient() {
  const cookieStore = await cookies();

  return createServerClient(
    process.env.SUPABASE_URL!,
    process.env.SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // setAll called from a Server Component — cookies can be set by middleware
          }
        },
      },
    }
  );
}

/**
 * Get the authenticated user + their profile. Redirects to /login if not authenticated.
 */
export async function getAuthenticatedProfile(): Promise<{
  userId: string;
  profile: Profile;
}> {
  const supabase = await createClient();

  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    redirect('/login');
  }

  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('*, firms(*)')
    .eq('id', user.id)
    .single();

  if (profileError || !profile) {
    // Profile not yet created — still allow through with minimal data
    const fallback: Profile = {
      id: user.id,
      firm_id: '',
      email: user.email ?? '',
      full_name: user.email ?? 'Unknown User',
      role: 'VIEWER',
      job_title: null,
      is_active: true,
      last_login_at: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    return { userId: user.id, profile: fallback };
  }

  return { userId: user.id, profile };
}
