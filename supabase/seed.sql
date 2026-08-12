-- =============================================================================
-- TEN Asset AML Workbench — Seed Data (DUMMY DATA ONLY)
-- Run AFTER 001_v1_phase1.sql
-- DO NOT insert real credentials, real personal data, or real API keys.
-- =============================================================================

-- ── 1. Firm ───────────────────────────────────────────────────────────────────

INSERT INTO firms (id, name, short_name, sfc_ce_number, jurisdiction, data_region)
VALUES (
  'f1000000-0000-0000-0000-000000000001',
  'Ten Asset Management Limited',
  'TAML',
  'AXX999',
  'Hong Kong',
  'ap-east-1'
);

-- ── 2. Funds ──────────────────────────────────────────────────────────────────

INSERT INTO funds (id, firm_id, name, short_name, fund_type, base_currency)
VALUES
  (
    'fd000000-0000-0000-0000-000000000001',
    'f1000000-0000-0000-0000-000000000001',
    'Ten Fund Global',
    'TFG',
    'Open-ended Fund Company',
    'USD'
  ),
  (
    'fd000000-0000-0000-0000-000000000002',
    'f1000000-0000-0000-0000-000000000001',
    'Spring River Greater China Fund',
    'SRGCF',
    'Open-ended Fund Company',
    'HKD'
  ),
  (
    'fd000000-0000-0000-0000-000000000003',
    'f1000000-0000-0000-0000-000000000001',
    'Silicon Alpha Global Fund',
    'SAGF',
    'Open-ended Fund Company',
    'USD'
  );

-- ── 3. Create the initial ADMIN user ─────────────────────────────────────────
--
-- You CANNOT create users via SQL INSERT — Supabase Auth manages auth.users.
-- Follow these steps in the Supabase Dashboard:
--
-- Step A: Create the user
--   1. Go to Authentication → Users → Add User
--   2. Email: admin@tenasset.com.hk  (or any email you control)
--   3. Password: choose a strong password (12+ chars, upper, lower, number, symbol)
--   4. Click "Create user" — note the UUID that is assigned
--
-- Step B: Insert the matching profile row (replace <USER_UUID> with the real UUID)
--
--   INSERT INTO profiles (id, firm_id, email, full_name, role, job_title)
--   VALUES (
--     '<USER_UUID>',
--     'f1000000-0000-0000-0000-000000000001',
--     'admin@tenasset.com.hk',
--     'Loretta Cheung',
--     'ADMIN',
--     'Head of Compliance'
--   );
--
-- Step C: Set up MFA
--   The user must log in at your app URL and complete the /mfa-enroll flow.
--   MFA is mandatory before any protected route is accessible.
--
-- ── 4. Additional test users (optional) ──────────────────────────────────────
--
-- After creating each user in Authentication → Users, insert their profile:
--
--   INSERT INTO profiles (id, firm_id, email, full_name, role, job_title)
--   VALUES (
--     '<USER_UUID_2>',
--     'f1000000-0000-0000-0000-000000000001',
--     'rachel.ng@tenasset.com.hk',
--     'Rachel Ng',
--     'RELATIONSHIP_MANAGER',
--     'Relationship Manager'
--   );
