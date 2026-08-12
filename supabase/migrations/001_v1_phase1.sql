-- =============================================================================
-- TEN Asset AML Workbench — V1 Phase 1 Migration
-- Run this in Supabase SQL Editor (Settings → SQL Editor → New query)
-- =============================================================================

-- ── Enums ────────────────────────────────────────────────────────────────────

CREATE TYPE user_role AS ENUM (
  'ADMIN',
  'COMPLIANCE_OFFICER',
  'RELATIONSHIP_MANAGER',
  'VIEWER'
);

CREATE TYPE client_type AS ENUM (
  'Individual',
  'Corporate / Institutional'
);

CREATE TYPE case_status AS ENUM (
  'Draft',
  'In Progress',
  'Compliance Review',
  'Approved',
  'Rejected',
  'On Hold'
);

-- ── Firms ────────────────────────────────────────────────────────────────────

CREATE TABLE firms (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name          TEXT NOT NULL,
  short_name    TEXT NOT NULL,          -- e.g. TAML — used in case numbers
  sfc_ce_number TEXT,                   -- SFC CE number
  jurisdiction  TEXT NOT NULL DEFAULT 'Hong Kong',
  data_region   TEXT NOT NULL DEFAULT 'ap-east-1',
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX firms_short_name_idx ON firms (short_name);

-- ── Profiles (links to auth.users) ───────────────────────────────────────────

CREATE TABLE profiles (
  id             UUID PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  firm_id        UUID NOT NULL REFERENCES firms (id),
  email          TEXT NOT NULL,
  full_name      TEXT NOT NULL,
  role           user_role NOT NULL DEFAULT 'VIEWER',
  job_title      TEXT,
  is_active      BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at  TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX profiles_firm_id_idx ON profiles (firm_id);
CREATE INDEX profiles_email_idx   ON profiles (email);

-- ── Funds ────────────────────────────────────────────────────────────────────

CREATE TABLE funds (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id        UUID NOT NULL REFERENCES firms (id),
  name           TEXT NOT NULL,
  short_name     TEXT NOT NULL,
  fund_type      TEXT,
  base_currency  TEXT NOT NULL DEFAULT 'USD',
  is_active      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX funds_firm_id_idx ON funds (firm_id);

-- ── Case number counters (concurrency-safe sequential numbering) ──────────────

CREATE TABLE case_number_counters (
  firm_id  UUID NOT NULL REFERENCES firms (id),
  year     INTEGER NOT NULL,
  counter  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (firm_id, year)
);

-- ── Cases ────────────────────────────────────────────────────────────────────

CREATE TABLE cases (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id               UUID NOT NULL REFERENCES firms (id),
  case_number           TEXT NOT NULL,
  client_name           TEXT NOT NULL,
  client_type           client_type NOT NULL DEFAULT 'Corporate / Institutional',
  fund_id               UUID REFERENCES funds (id),
  subscription_amount   NUMERIC(20,2),
  subscription_currency TEXT NOT NULL DEFAULT 'USD',
  status                case_status NOT NULL DEFAULT 'Draft',
  assigned_to           UUID REFERENCES profiles (id),
  created_by            UUID REFERENCES profiles (id),
  internal_note         TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX cases_case_number_idx   ON cases (case_number);
CREATE INDEX cases_firm_id_idx              ON cases (firm_id);
CREATE INDEX cases_client_name_idx          ON cases (firm_id, client_name);
CREATE INDEX cases_status_idx               ON cases (firm_id, status);
CREATE INDEX cases_assigned_to_idx          ON cases (firm_id, assigned_to);
CREATE INDEX cases_created_at_idx           ON cases (firm_id, created_at DESC);

-- ── Case number generation trigger ───────────────────────────────────────────

CREATE OR REPLACE FUNCTION generate_case_number()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_short_name TEXT;
  v_year       INTEGER;
  v_counter    INTEGER;
  v_case_num   TEXT;
BEGIN
  SELECT short_name INTO v_short_name FROM firms WHERE id = NEW.firm_id;
  v_year := EXTRACT(YEAR FROM NOW())::INTEGER;

  INSERT INTO case_number_counters (firm_id, year, counter)
  VALUES (NEW.firm_id, v_year, 1)
  ON CONFLICT (firm_id, year)
  DO UPDATE SET counter = case_number_counters.counter + 1
  RETURNING counter INTO v_counter;

  v_case_num := v_short_name || '-' || v_year::TEXT || '-' || LPAD(v_counter::TEXT, 4, '0');
  NEW.case_number := v_case_num;
  RETURN NEW;
END;
$$;

CREATE TRIGGER set_case_number
  BEFORE INSERT ON cases
  FOR EACH ROW
  EXECUTE FUNCTION generate_case_number();

-- ── Audit events (business audit trail — immutable) ──────────────────────────

CREATE TABLE audit_events (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id      UUID NOT NULL REFERENCES firms (id),
  case_id      UUID REFERENCES cases (id),
  user_id      UUID REFERENCES profiles (id),
  event_type   TEXT NOT NULL,     -- e.g. CASE_CREATED, CASE_UPDATED, CASE_STATUS_CHANGED
  entity_type  TEXT,              -- e.g. 'case', 'profile'
  entity_id    TEXT,
  description  TEXT NOT NULL,
  old_value    JSONB,
  new_value    JSONB,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- No UPDATE or DELETE on audit_events (enforced by RLS + no policies for those ops)
CREATE INDEX audit_events_case_id_idx   ON audit_events (case_id, created_at DESC);
CREATE INDEX audit_events_user_id_idx   ON audit_events (user_id, created_at DESC);
CREATE INDEX audit_events_firm_id_idx   ON audit_events (firm_id, created_at DESC);

-- ── Security events (access log — immutable) ──────────────────────────────────

CREATE TABLE security_events (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id        UUID REFERENCES firms (id),
  user_id        UUID REFERENCES profiles (id),
  case_id        UUID REFERENCES cases (id),
  event_type     TEXT NOT NULL,   -- LOGIN_SUCCESS, LOGIN_FAILURE, MFA_CHALLENGE_SUCCESS, etc.
  resource_type  TEXT,
  resource_id    TEXT,
  success        BOOLEAN NOT NULL DEFAULT TRUE,
  metadata       JSONB,           -- DO NOT store passwords, tokens, MFA secrets
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX security_events_user_id_idx    ON security_events (user_id, created_at DESC);
CREATE INDEX security_events_firm_id_idx    ON security_events (firm_id, created_at DESC);
CREATE INDEX security_events_event_type_idx ON security_events (event_type, created_at DESC);

-- ── updated_at triggers ───────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

CREATE TRIGGER firms_updated_at    BEFORE UPDATE ON firms    FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER profiles_updated_at BEFORE UPDATE ON profiles FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER funds_updated_at    BEFORE UPDATE ON funds    FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER cases_updated_at    BEFORE UPDATE ON cases    FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- ── Row Level Security ────────────────────────────────────────────────────────

ALTER TABLE firms                ENABLE ROW LEVEL SECURITY;
ALTER TABLE profiles             ENABLE ROW LEVEL SECURITY;
ALTER TABLE funds                ENABLE ROW LEVEL SECURITY;
ALTER TABLE cases                ENABLE ROW LEVEL SECURITY;
ALTER TABLE case_number_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events         ENABLE ROW LEVEL SECURITY;
ALTER TABLE security_events      ENABLE ROW LEVEL SECURITY;

-- Helper: get the authenticated user's firm_id
CREATE OR REPLACE FUNCTION auth_firm_id()
RETURNS UUID
LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT firm_id FROM profiles WHERE id = auth.uid();
$$;

-- Helper: get the authenticated user's role
CREATE OR REPLACE FUNCTION auth_user_role()
RETURNS user_role
LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT role FROM profiles WHERE id = auth.uid();
$$;

-- firms: users can see only their own firm
CREATE POLICY firms_select ON firms
  FOR SELECT USING (id = auth_firm_id());

-- profiles: users can see profiles in their own firm
CREATE POLICY profiles_select ON profiles
  FOR SELECT USING (firm_id = auth_firm_id());

CREATE POLICY profiles_update_own ON profiles
  FOR UPDATE USING (id = auth.uid())
  WITH CHECK (id = auth.uid() AND firm_id = auth_firm_id());

-- funds: users can see their firm's funds
CREATE POLICY funds_select ON funds
  FOR SELECT USING (firm_id = auth_firm_id());

-- cases: users can SELECT/INSERT/UPDATE their own firm's cases
CREATE POLICY cases_select ON cases
  FOR SELECT USING (firm_id = auth_firm_id());

CREATE POLICY cases_insert ON cases
  FOR INSERT WITH CHECK (firm_id = auth_firm_id());

CREATE POLICY cases_update ON cases
  FOR UPDATE USING (firm_id = auth_firm_id())
  WITH CHECK (firm_id = auth_firm_id());

-- case_number_counters: managed by trigger only (service role)
CREATE POLICY counters_select ON case_number_counters
  FOR SELECT USING (firm_id = auth_firm_id());

-- audit_events: SELECT only — no INSERT/UPDATE/DELETE via user JWT
-- (INSERT is done via service role in API routes)
CREATE POLICY audit_events_select ON audit_events
  FOR SELECT USING (firm_id = auth_firm_id());

-- security_events: ADMIN-only SELECT; no INSERT/UPDATE/DELETE via user JWT
CREATE POLICY security_events_admin_select ON security_events
  FOR SELECT USING (firm_id = auth_firm_id() AND auth_user_role() = 'ADMIN');

-- ── Grant usage ───────────────────────────────────────────────────────────────

GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT ON firms, profiles, funds, cases, audit_events TO authenticated;
GRANT SELECT ON security_events TO authenticated;
GRANT INSERT, UPDATE ON cases TO authenticated;
GRANT UPDATE ON profiles TO authenticated;
GRANT SELECT ON case_number_counters TO authenticated;
