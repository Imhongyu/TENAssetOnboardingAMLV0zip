import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

export async function GET() {
  try {
    const supabase = await createClient();

    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });

    // Verify ADMIN role — defence-in-depth alongside the RLS policy
    const { data: profile } = await supabase
      .from('profiles')
      .select('id, role')
      .eq('id', user.id)
      .single();

    if (!profile || profile.role !== 'ADMIN') {
      return NextResponse.json({ error: 'Permission denied' }, { status: 403 });
    }

    // RLS policy security_events_admin_select enforces ADMIN + firm isolation.
    // Join profiles for actor name, and cases for case_number display.
    const { data: events, error } = await supabase
      .from('security_events')
      .select(`
        id, event_type, resource_type, resource_id,
        case_id, success, metadata, created_at,
        profiles(id, full_name, role),
        cases(id, case_number)
      `)
      .order('created_at', { ascending: false })
      .limit(500);

    if (error) {
      console.error('[api/admin/security-events]', error.message);
      return NextResponse.json({ error: 'Unable to load security events' }, { status: 500 });
    }

    return NextResponse.json({ events: events ?? [] });
  } catch (err) {
    console.error('[api/admin/security-events] unexpected', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
