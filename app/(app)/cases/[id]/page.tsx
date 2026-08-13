import { redirect } from 'next/navigation';
import { headers } from 'next/headers';
import { createClient } from '@/lib/supabase/server';
import { logSecurityEvent } from '@/lib/security/logger';
import { CasePageShell } from '@/components/case-workspace/CasePageShell';
import type { Case, Profile } from '@/types/database';

interface CasePageProps {
  params: Promise<{ id: string }>;
}

export default async function CasePage({ params }: CasePageProps) {
  const { id } = await params;

  // ── CASE_VIEWED anti-prefetch guard ────────────────────────────────────────
  //
  // Next.js App Router prefetches linked routes in the background — a <Link>
  // to /cases/[id] can cause this Server Component to run before the user has
  // deliberately navigated to the case. Prefetch requests carry the header
  // `next-router-prefetch: 1`. We skip security event logging for those
  // requests so that incidental rendering never fabricates audit records.
  //
  // Only a deliberate full navigation (no prefetch header) causes CASE_VIEWED
  // to be logged. This is the closest approximation to "user opened the case"
  // available in the Next.js App Router without a client-side effect.
  const requestHeaders = await headers();
  const isPrefetch =
    requestHeaders.get('next-router-prefetch') === '1' ||
    requestHeaders.get('purpose') === 'prefetch';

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

  // ── CASE_VIEWED security event ─────────────────────────────────────────────
  //
  // Only log on deliberate navigation (not prefetch).
  // Only log if the session has reached AAL2 — this application requires MFA,
  // so a case page should only ever be reached after full authentication.
  // If AAL2 is not confirmed, we still render the page (middleware / proxy.ts
  // is responsible for enforcing AAL2 access control), but we do not log a
  // CASE_VIEWED event that would incorrectly imply full authenticated access.
  if (!isPrefetch && profileData.firm_id && profileData.is_active) {
    const { data: aalData, error: aalError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();

    if (aalError) {
      console.error('[CasePage] Could not verify AAL for CASE_VIEWED logging:', aalError.message);
    } else if (aalData?.currentLevel === 'aal2') {
      await logSecurityEvent(
        { userId: user.id, firmId: profileData.firm_id },
        'CASE_VIEWED',
        {
          caseId: id,
          metadata: { case_number: dbCase.case_number },
        }
      );
    } else {
      // AAL1 session reached a case page — should not happen in production if
      // proxy.ts is working correctly. Log a safe diagnostic.
      console.warn(
        `[CasePage] CASE_VIEWED not logged: session is ${aalData?.currentLevel}, ` +
        `expected aal2. User ${user.id}, case ${id}.`
      );
    }
  }

  return <CasePageShell profile={profile} dbCase={caseRecord} />;
}
