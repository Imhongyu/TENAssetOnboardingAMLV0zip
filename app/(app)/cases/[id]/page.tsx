import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { CasePageShell } from '@/components/case-workspace/CasePageShell';
import { CaseViewedLogger } from '@/components/case-workspace/CaseViewedLogger';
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

  // CASE_VIEWED is logged by <CaseViewedLogger> — a client component that
  // fires a Server Action on first browser mount only.
  //
  // This removes the audit side-effect from the Server Component entirely:
  // Server Components render on prefetch requests as well as real navigations,
  // so logging here would produce spurious CASE_VIEWED records. The client
  // component's useEffect only runs after the workspace has genuinely painted
  // in the browser, which is the correct signal for a real case view.
  //
  // The Server Action (app/(app)/cases/[id]/actions.ts) independently
  // re-verifies the session, resolves firm_id from the DB, confirms AAL2,
  // and validates case ownership before calling the security logger.

  return (
    <>
      <CaseViewedLogger caseId={id} caseNumber={dbCase.case_number} />
      <CasePageShell profile={profile} dbCase={caseRecord} />
    </>
  );
}
