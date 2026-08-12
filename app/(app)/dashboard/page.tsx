import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { AppShell } from '@/components/layout/AppShell';
import type { Profile } from '@/types/database';

interface DashboardPageProps {
  searchParams: Promise<{ view?: string }>;
}

export default async function DashboardPage({ searchParams }: DashboardPageProps) {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect('/login');

  // Fetch profile with firm data
  let profile: Profile | null = null;
  const { data: profileData } = await supabase
    .from('profiles')
    .select('*, firms(*)')
    .eq('id', user.id)
    .single();

  profile = profileData;

  // Fallback if profile doesn't exist yet
  if (!profile) {
    profile = {
      id: user.id,
      firm_id: '',
      email: user.email ?? '',
      full_name: user.email ?? 'User',
      role: 'VIEWER',
      job_title: null,
      is_active: true,
      last_login_at: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
  }

  const params = await searchParams;
  const initialView = params?.view ?? 'dashboard';

  return <AppShell profile={profile} initialView={initialView} />;
}
