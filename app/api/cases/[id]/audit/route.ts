import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const supabase = await createClient();

    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });

    const { data: events, error } = await supabase
      .from('audit_events')
      .select(`
        id, event_type, entity_type, description,
        old_value, new_value, created_at,
        profiles(id, full_name, role)
      `)
      .eq('case_id', id)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('[api/cases/:id/audit]', error.message);
      return NextResponse.json({ error: 'Unable to load audit trail' }, { status: 500 });
    }

    return NextResponse.json({ events: events ?? [] });
  } catch (err) {
    console.error('[api/cases/:id/audit] unexpected', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
