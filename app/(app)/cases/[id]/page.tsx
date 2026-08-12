import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { CasePageShell } from '@/components/case-workspace/CasePageShell';
import type { Case, Profile } from '@/types/database';

interface CasePageProps {
  params: Promise<{ id: string }>;
}

export default async function CasePage({ params }: CasePageProps) {
  const { id } = await params;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect('/login');

  const { data: profileData } = await supabase
    .from('profiles')
    .select('*, firms(*)')
    .eq('id', user.id)
    .single();

  if (!profileData) redirect('/dashboard');

  const profile = profileData as unknown as Profile;

  // Fetch the case — RLS ensures it belongs to the user's firm
  const { data: dbCase, error } = await supabase
    .from('cases')
    .select(`
      id, case_number, client_name, client_type, status, internal_note,
      subscription_amount, subscription_currency, firm_id,
      fund_id, assigned_to, created_by,
      created_at, updated_at,
      funds(id, name, short_name, base_currency),
      assignee:profiles!cases_assigned_to_fkey(id, full_name, role, job_title),
      creator:profiles!cases_created_by_fkey(id, full_name)
    `)
    .eq('id', id)
    .single();

  if (error || !dbCase) {
    // Case not found or access denied by RLS
    redirect('/dashboard?view=cases');
  }

  const caseRecord = dbCase as unknown as Case;

  // Log CASE_VIEWED security event (non-blocking)
  try {
    const admin = createAdminClient();
    await admin.from('security_events').insert({
      firm_id: profile.firm_id,
      user_id: user.id,
      case_id: id,
      event_type: 'CASE_VIEWED',
      resource_type: 'case',
      resource_id: id,
      success: true,
      metadata: { case_number: dbCase.case_number },
    });
  } catch {
    // Non-critical
  }

  return <CasePageShell profile={profile} dbCase={caseRecord} />;
}
