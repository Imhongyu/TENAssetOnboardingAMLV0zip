import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

// GET /api/cases/[id]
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

    const { data: dbCase, error } = await supabase
      .from('cases')
      .select(`
        id, case_number, client_name, client_type, status, internal_note,
        subscription_amount, subscription_currency,
        created_at, updated_at, firm_id,
        funds(id, name, short_name, base_currency),
        assignee:profiles!cases_assigned_to_fkey(id, full_name, role, job_title),
        creator:profiles!cases_created_by_fkey(id, full_name)
      `)
      .eq('id', id)
      .single();

    if (error || !dbCase) {
      return NextResponse.json({ error: 'Case not found or access denied' }, { status: 404 });
    }

    return NextResponse.json({ case: dbCase });
  } catch (err) {
    console.error('[api/cases/:id GET]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

// PATCH /api/cases/[id]
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });

    const { data: profile } = await supabase
      .from('profiles')
      .select('id, firm_id, full_name')
      .eq('id', user.id)
      .single();

    if (!profile) return NextResponse.json({ error: 'Profile not found' }, { status: 403 });

    // Fetch existing case (RLS enforces firm isolation)
    const { data: existingCase, error: fetchError } = await supabase
      .from('cases')
      .select('id, case_number, client_name, status, assigned_to, firm_id')
      .eq('id', id)
      .single();

    if (fetchError || !existingCase) {
      return NextResponse.json({ error: 'Case not found or access denied' }, { status: 404 });
    }

    let body: Record<string, unknown>;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }

    // Build update payload (only allow editable fields)
    const allowedFields = [
      'client_name', 'client_type', 'fund_id', 'subscription_amount',
      'subscription_currency', 'assigned_to', 'status', 'internal_note',
    ];
    const updates: Record<string, unknown> = {};
    for (const field of allowedFields) {
      if (field in body) updates[field] = body[field];
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: 'No valid fields to update' }, { status: 400 });
    }

    // Validate status value against the enum — prevents arbitrary strings
    // reaching the database. Must be kept in sync with public.case_status.
    if ('status' in updates) {
      const validStatuses = [
        'Draft', 'In Progress', 'Compliance Review', 'Ready for Approval',
        'Approved', 'Rejected', 'On Hold',
      ];
      if (!validStatuses.includes(updates.status as string)) {
        return NextResponse.json({ error: 'Invalid status value' }, { status: 400 });
      }
    }

    const { data: updatedCase, error: updateError } = await supabase
      .from('cases')
      .update(updates)
      .eq('id', id)
      .select(`
        id, case_number, client_name, client_type, status, internal_note,
        subscription_amount, subscription_currency, created_at, updated_at,
        funds(id, name, short_name),
        assignee:profiles!cases_assigned_to_fkey(id, full_name, role)
      `)
      .single();

    if (updateError || !updatedCase) {
      console.error('[api/cases/:id PATCH]', updateError?.message);
      return NextResponse.json({ error: 'Unable to update case' }, { status: 500 });
    }

    // CASE_UPDATED and CASE_STATUS_CHANGED audit events are now written automatically
    // by the DB trigger fn_audit_case_changes (AFTER UPDATE on cases) in the same
    // transaction as the UPDATE — no application-level audit write needed.

    return NextResponse.json({ case: updatedCase });
  } catch (err) {
    console.error('[api/cases/:id PATCH] unexpected', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
