-- =============================================================================
-- TEN Asset AML Workbench — V1 Phase 1 — Audit Trigger Migration
-- Run this in Supabase SQL Editor (Settings → SQL Editor → New query)
-- =============================================================================
--
-- What this does:
--   1. Creates fn_audit_case_changes() — a SECURITY DEFINER trigger function
--      that writes to audit_events in the SAME transaction as any case mutation.
--   2. Attaches the trigger AFTER INSERT OR UPDATE on public.cases.
--
-- Security model:
--   • SECURITY DEFINER — function runs as its owner (postgres/superuser) so it
--     can INSERT into audit_events regardless of RLS on the calling user's role.
--   • SET search_path = public — prevents search_path injection attacks.
--   • Normal authenticated users retain SELECT-only access to audit_events
--     (existing audit_events_select RLS policy). No INSERT/UPDATE/DELETE policies
--     exist for authenticated users — this is enforced by the absence of such
--     policies, not additional GRANTs.
--
-- Audit event types written:
--   CASE_CREATED         — on INSERT
--   CASE_STATUS_CHANGED  — on UPDATE where status changes
--   CASE_UPDATED         — on UPDATE where other material fields change
--
-- Material fields (non-status): client_name, client_type, fund_id,
--   subscription_amount, subscription_currency, assigned_to, internal_note
-- =============================================================================

-- ── Trigger function ──────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION fn_audit_case_changes()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id          UUID;
  v_status_changed   BOOLEAN;
  v_material_changed BOOLEAN;
BEGIN
  -- Capture the authenticated user from the JWT session setting.
  -- auth.uid() reads request.jwt.claims — works correctly in SECURITY DEFINER
  -- context because it is a session-level setting, not a permission-restricted
  -- table. Returns NULL for service-role callers (no user JWT present).
  v_user_id := auth.uid();

  -- ── INSERT: new case created ─────────────────────────────────────────────
  IF TG_OP = 'INSERT' THEN
    -- NOTE: The BEFORE INSERT trigger set_case_number runs first, so
    -- NEW.case_number already holds the generated case number here.
    INSERT INTO public.audit_events (
      firm_id, case_id, user_id,
      event_type, entity_type, entity_id,
      description, old_value, new_value
    ) VALUES (
      NEW.firm_id,
      NEW.id,
      COALESCE(v_user_id, NEW.created_by),
      'CASE_CREATED',
      'CASE',
      NEW.id::TEXT,
      'Created case ' || NEW.case_number || ' for ' || NEW.client_name,
      NULL,
      jsonb_build_object(
        'case_number',           NEW.case_number,
        'client_name',           NEW.client_name,
        'client_type',           NEW.client_type::TEXT,
        'status',                NEW.status::TEXT,
        'subscription_amount',   NEW.subscription_amount,
        'subscription_currency', NEW.subscription_currency
      )
    );

    RETURN NEW;
  END IF;

  -- ── UPDATE ───────────────────────────────────────────────────────────────
  IF TG_OP = 'UPDATE' THEN

    -- Detect status change
    v_status_changed := (NEW.status IS DISTINCT FROM OLD.status);

    -- Detect material non-status field changes
    v_material_changed := (
      NEW.client_name           IS DISTINCT FROM OLD.client_name           OR
      NEW.client_type           IS DISTINCT FROM OLD.client_type           OR
      NEW.fund_id               IS DISTINCT FROM OLD.fund_id               OR
      NEW.subscription_amount   IS DISTINCT FROM OLD.subscription_amount   OR
      NEW.subscription_currency IS DISTINCT FROM OLD.subscription_currency OR
      NEW.assigned_to           IS DISTINCT FROM OLD.assigned_to           OR
      NEW.internal_note         IS DISTINCT FROM OLD.internal_note
    );

    -- Write CASE_STATUS_CHANGED when status changes.
    -- old_value / new_value store the canonical DB enum label ('Draft', 'Compliance Review', etc.)
    -- which IS the authoritative stored value for case_status.
    IF v_status_changed THEN
      INSERT INTO public.audit_events (
        firm_id, case_id, user_id,
        event_type, entity_type, entity_id,
        description, old_value, new_value
      ) VALUES (
        NEW.firm_id,
        NEW.id,
        v_user_id,
        'CASE_STATUS_CHANGED',
        'CASE',
        NEW.id::TEXT,
        'Changed case status from ' || OLD.status::TEXT || ' to ' || NEW.status::TEXT,
        jsonb_build_object('status', OLD.status::TEXT),
        jsonb_build_object('status', NEW.status::TEXT)
      );
    END IF;

    -- Write CASE_UPDATED when material non-status fields change.
    -- Records a snapshot of old vs new values for all material fields.
    -- updated_at is intentionally excluded — it changes on every UPDATE
    -- and is not a business-meaningful field for the audit trail.
    IF v_material_changed THEN
      INSERT INTO public.audit_events (
        firm_id, case_id, user_id,
        event_type, entity_type, entity_id,
        description, old_value, new_value
      ) VALUES (
        NEW.firm_id,
        NEW.id,
        v_user_id,
        'CASE_UPDATED',
        'CASE',
        NEW.id::TEXT,
        'Updated case ' || NEW.case_number || ' details',
        jsonb_build_object(
          'client_name',           OLD.client_name,
          'client_type',           OLD.client_type::TEXT,
          'fund_id',               OLD.fund_id::TEXT,
          'subscription_amount',   OLD.subscription_amount,
          'subscription_currency', OLD.subscription_currency,
          'assigned_to',           OLD.assigned_to::TEXT,
          'internal_note',         OLD.internal_note
        ),
        jsonb_build_object(
          'client_name',           NEW.client_name,
          'client_type',           NEW.client_type::TEXT,
          'fund_id',               NEW.fund_id::TEXT,
          'subscription_amount',   NEW.subscription_amount,
          'subscription_currency', NEW.subscription_currency,
          'assigned_to',           NEW.assigned_to::TEXT,
          'internal_note',         NEW.internal_note
        )
      );
    END IF;

    -- If both status and material fields changed: both events are written.
    -- If only status changed: only CASE_STATUS_CHANGED is written.
    -- If only material fields changed: only CASE_UPDATED is written.
    -- If neither changed (e.g. a no-op UPDATE): nothing is written.

  END IF;

  RETURN NEW;
END;
$$;

-- ── Attach trigger to cases ──────────────────────────────────────────────────

DROP TRIGGER IF EXISTS audit_case_changes ON public.cases;

CREATE TRIGGER audit_case_changes
  AFTER INSERT OR UPDATE ON public.cases
  FOR EACH ROW
  EXECUTE FUNCTION fn_audit_case_changes();

-- =============================================================================
-- VERIFICATION QUERIES
-- Run these after applying the migration to confirm correct setup.
-- =============================================================================

-- 1. Confirm trigger exists
-- SELECT trigger_name, event_manipulation, action_timing
--   FROM information_schema.triggers
--   WHERE event_object_table = 'cases' AND trigger_schema = 'public';

-- 2. Confirm audit_events RLS is enabled with SELECT-only policies
-- SELECT tablename, rowsecurity FROM pg_tables WHERE tablename = 'audit_events';
-- SELECT policyname, cmd FROM pg_policies WHERE tablename = 'audit_events';

-- 3. After testing, confirm rows exist:
-- SELECT event_type, description, old_value, new_value, created_at
--   FROM public.audit_events
--   ORDER BY created_at DESC
--   LIMIT 10;
