/**
 * GET /api/documents?caseId={uuid}    — documents for a specific case
 * GET /api/documents                  — all documents for the user's firm
 *
 * RLS on public.documents provides firm isolation automatically.
 * An additional explicit firm_id filter is added for defence-in-depth.
 */

import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

export async function GET(request: Request) {
  // ── 1. Auth ────────────────────────────────────────────────────────────────
  const supabase = await createClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  }

  // ── 2. Resolve profile ─────────────────────────────────────────────────────
  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('id, firm_id, is_active')
    .eq('id', user.id)
    .single();

  if (profileError || !profile?.firm_id || !profile.is_active) {
    return NextResponse.json({ error: 'Profile not found or inactive' }, { status: 403 });
  }

  // ── 3. Optional caseId filter ──────────────────────────────────────────────
  const url    = new URL(request.url);
  const caseId = url.searchParams.get('caseId');

  // ── 4. Query with explicit firm_id (defence-in-depth alongside RLS) ────────
  let query = supabase
    .from('documents')
    .select(`
      id, firm_id, case_id, uploaded_by, document_type, original_filename,
      mime_type, file_size_bytes, sha256, status, created_at, updated_at,
      uploader:profiles!documents_uploaded_by_fkey(id, full_name, role)
    `)
    .eq('firm_id', profile.firm_id)
    .order('created_at', { ascending: false });

  if (caseId) {
    query = query.eq('case_id', caseId);
  }

  const { data: documents, error: queryError } = await query;

  if (queryError) {
    console.error('[api/documents GET]', queryError.message);
    return NextResponse.json({ error: 'Failed to fetch documents' }, { status: 500 });
  }

  return NextResponse.json({ documents: documents ?? [] });
}
