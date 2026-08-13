---
name: Case audit trigger architecture
description: How business audit events are written for cases — DB trigger (not application code)
---

## Rule
Case business audit events (CASE_CREATED, CASE_STATUS_CHANGED, CASE_UPDATED) are written
by the PostgreSQL trigger `audit_case_changes` on `public.cases`, NOT by application code.

**Why:** Application-level writes via admin client were silently failing (swallowed in try/catch),
leaving `audit_events` permanently empty. DB trigger guarantees the audit record is written in
the SAME transaction as the case mutation — atomically.

## How to apply
- Any new case mutation routes must NOT add application-level audit_events inserts for these event types.
- The trigger function `fn_audit_case_changes()` is SECURITY DEFINER (owner: postgres) so it can
  INSERT into audit_events regardless of RLS. Normal authenticated users retain SELECT-only access.
- `auth.uid()` works correctly inside the SECURITY DEFINER trigger because it reads
  `request.jwt.claims` (a session setting), not a permission-restricted table.
- Migration file: `supabase/migrations/002_audit_triggers.sql` — must be run in Supabase SQL Editor.

## Material fields tracked by CASE_UPDATED trigger
client_name, client_type, fund_id, subscription_amount, subscription_currency, assigned_to, internal_note

## Event logic
- INSERT → CASE_CREATED (always)
- UPDATE, status changes → CASE_STATUS_CHANGED
- UPDATE, other material fields change → CASE_UPDATED
- Both can fire in same transaction (status + material fields changed together)
- Pure updated_at change → no event (intentionally excluded from v_material_changed check)
