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

    const { data: funds, error } = await supabase
      .from('funds')
      .select('id, name, short_name, fund_type, base_currency')
      .eq('is_active', true)
      .order('name');

    if (error) {
      console.error('[api/funds]', error.message);
      return NextResponse.json({ error: 'Unable to load funds' }, { status: 500 });
    }

    return NextResponse.json({ funds: funds ?? [] });
  } catch (err) {
    console.error('[api/funds] unexpected', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
