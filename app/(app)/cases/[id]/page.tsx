import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { logSecurityEvent } from '@/lib/security/logger';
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

  // Log CASE_VIEWED — one deliberate navigation event per case open.
  // Runs server-side via fn_log_security_event() SECURITY DEFINER function.
  // fn_log_security_event validates case_id belongs to the user's firm
  // before inserting — no cross-tenant fabrication possible.
  await logSecurityEvent(supabase, 'CASE_VIEWED', {
    caseId: id,
    resourceType: 'case',
    resourceId: id,
    metadata: { case_number: dbCase.case_number },
  });

  return <CasePageShell profile={profile} dbCase={caseRecord} />;
}
