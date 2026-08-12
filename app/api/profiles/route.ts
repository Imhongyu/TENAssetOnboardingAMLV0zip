import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

export async function GET() {
  try {
    const supabase = await createClient();

    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
    }

    // RLS ensures only profiles in the user's firm are returned
    const { data: profiles, error } = await supabase
      .from('profiles')
      .select('id, full_name, role, job_title')
      .eq('is_active', true)
      .order('full_name');

    if (error) {
      console.error('[api/profiles]', error.message);
      return NextResponse.json({ error: 'Unable to load profiles' }, { status: 500 });
    }

    return NextResponse.json({ profiles: profiles ?? [] });
  } catch (err) {
    console.error('[api/profiles] unexpected', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
