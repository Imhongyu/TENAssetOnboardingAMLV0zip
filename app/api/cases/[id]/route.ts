import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';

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

    // Audit trail
    try {
      const admin = createAdminClient();
      const auditEvents: object[] = [];

      auditEvents.push({
        firm_id: profile.firm_id,
        case_id: id,
        user_id: user.id,
        event_type: 'CASE_UPDATED',
        entity_type: 'case',
        entity_id: id,
        description: `Case ${existingCase.case_number} updated`,
        old_value: { client_name: existingCase.client_name, status: existingCase.status },
        new_value: updates,
      });

      if (updates.status && updates.status !== existingCase.status) {
        auditEvents.push({
          firm_id: profile.firm_id,
          case_id: id,
          user_id: user.id,
          event_type: 'CASE_STATUS_CHANGED',
          entity_type: 'case',
          entity_id: id,
          description: `Case ${existingCase.case_number} status changed from ${existingCase.status} to ${updates.status}`,
          old_value: { status: existingCase.status },
          new_value: { status: updates.status },
        });
      }

      if (updates.assigned_to && updates.assigned_to !== existingCase.assigned_to) {
        auditEvents.push({
          firm_id: profile.firm_id,
          case_id: id,
          user_id: user.id,
          event_type: 'CASE_ASSIGNED',
          entity_type: 'case',
          entity_id: id,
          description: `Case ${existingCase.case_number} reassigned`,
          old_value: { assigned_to: existingCase.assigned_to },
          new_value: { assigned_to: updates.assigned_to },
        });
      }

      await admin.from('audit_events').insert(auditEvents);
    } catch (auditErr) {
      console.error('[api/cases/:id PATCH] audit', auditErr);
    }

    return NextResponse.json({ case: updatedCase });
  } catch (err) {
    console.error('[api/cases/:id PATCH] unexpected', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
