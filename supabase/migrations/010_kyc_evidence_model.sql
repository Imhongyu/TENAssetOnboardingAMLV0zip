-- =============================================================================
-- TEN Asset AML Workbench — Phase 3A — Canonical KYC Evidence Model
-- Run this in Supabase SQL Editor (Settings → SQL Editor → New query)
--
-- ⚠  DO NOT apply automatically. Review fully before execution.
-- ⚠  Migrations 001–009 must be applied before this migration.
-- ⚠  This is a versioned one-way migration. Do not re-run on a live database.
-- =============================================================================
--
-- WHAT THIS MIGRATION DOES
-- ────────────────────────
-- 1.  Creates public.kyc_field_mappings — firm-configurable mapping of a
--     document extracted field name → a standardised canonical evidence key.
--     Seeded with Address Proof mappings for TAML (firm f1000000-...).
-- 2.  Creates public.kyc_evidence_facts — append-only table of typed,
--     human-reviewed KYC evidence facts with full provenance.
-- 3.  RLS on both tables: AAL2 (RESTRICTIVE) + firm membership (PERMISSIVE).
--     All four roles may read. No authenticated INSERT/UPDATE/DELETE.
-- 4.  fn_create_kyc_evidence_from_field_verification() — SECURITY DEFINER
--     AFTER UPDATE trigger on document_extracted_fields. Fires only on
--     PENDING → CONFIRMED/CORRECTED transitions. Enforces strict typed
--     conversion (DATE must be ISO 8601 YYYY-MM-DD; failures roll back the
--     entire verification transaction to preserve evidence integrity). Silent
--     skip when no mapping exists for the field.
-- 5.  Safe idempotent backfill of all pre-existing CONFIRMED/CORRECTED fields
--     that have a matching active kyc_field_mapping. Uses ON CONFLICT DO NOTHING.
--
-- DESIGN DECISIONS
-- ────────────────
-- A. EVIDENCE ≠ KYC APPROVAL
--    A kyc_evidence_fact records "the reviewer confirmed that the source
--    document contains this value." It does NOT record "the KYC requirement
--    is satisfied." The distinction is enforced by language: evidence facts
--    have canonical keys (address_proof.name) not KYC conclusions (legal_name).
--
-- B. IMMUTABLE EVIDENCE
--    No UPDATE or DELETE on kyc_evidence_facts for any role. Evidence created
--    from a superseded extraction remains permanently in the table and is
--    distinguished by comparing source_extraction_id against the current latest
--    extraction for the same document — a derived property, not a mutable flag.
--
-- C. TRIGGER OPTION A (FAIL THE TRANSACTION)
--    If the trigger encounters an unexpected error during evidence creation
--    (e.g. a DATE value in non-ISO format), the entire verification transaction
--    is rolled back. This preserves the invariant that every CONFIRMED/CORRECTED
--    field with an active mapping has a corresponding evidence fact. A reviewer
--    who receives an error must either CORRECT the field with a valid value or
--    mark it REJECTED/NOT_APPLICABLE to proceed.
--
-- D. DATE STRICT PARSING
--    Only YYYY-MM-DD is accepted for DATE evidence. Text dates ("10 August 2026"),
--    DD/MM/YYYY, and similar are rejected. Normalised values stored by the
--    extraction system (normalized_value) are ISO; non-ISO candidate_values
--    will fail verification and must be corrected.
--
-- E. NO KYC_EVIDENCE_MAPPED AUDIT EVENT
--    The human verification action is already recorded in audit_events and
--    document_field_verification_history. kyc_evidence_facts provides full
--    provenance (source field, extraction version, verified_by, verified_at).
--    A redundant audit event would add noise without adding compliance value.
--
-- F. PII SAFETY
--    No evidence values (value_text, value_date, value_number) are stored in
--    audit_events or security_events at any point in this migration.
--    The trigger function is SECURITY DEFINER; it never logs sensitive fields.
--
-- G. BACKFILL SKIPS UNCONVERTIBLE DATES
--    Unlike the trigger (which fails on non-ISO dates), the backfill silently
--    skips DATE fields whose effective value is not ISO 8601. Historical
--    REJECTED records can never produce evidence so this only affects
--    CONFIRMED/CORRECTED DATE fields with non-ISO values, which should not
--    exist in practice (the extraction system normalises dates on extraction).
--
-- VERIFICATION QUERIES (run after applying)
-- ─────────────────────────────────────────
-- 1. Tables exist:
--    SELECT table_name FROM information_schema.tables
--     WHERE table_schema = 'public'
--       AND table_name IN ('kyc_field_mappings', 'kyc_evidence_facts');
--    Expected: 2 rows.
--
-- 2. Mappings seeded for TAML:
--    SELECT document_type, extracted_field_name, canonical_key, value_type, is_active
--      FROM public.kyc_field_mappings
--     WHERE firm_id = 'f1000000-0000-0000-0000-000000000001'
--     ORDER BY extracted_field_name;
--    Expected: 4 rows (full_name, address, document_date, issuer_name).
--
-- 3. Backfill populated (run after applying — reflects live DB state):
--    SELECT canonical_key, source_verification_status, source_extraction_version
--      FROM public.kyc_evidence_facts
--     ORDER BY source_extraction_version, canonical_key;
--    Expected rows (matching live verified fields):
--      address_proof.name    CONFIRMED  v7
--      address_proof.address CORRECTED  v7
--      address_proof.name    CONFIRMED  v10
--
-- 4. No INSERT/UPDATE/DELETE/TRUNCATE for authenticated on either table:
--    SELECT grantee, table_name, privilege_type
--      FROM information_schema.role_table_grants
--     WHERE table_schema = 'public'
--       AND table_name IN ('kyc_field_mappings', 'kyc_evidence_facts')
--       AND grantee = 'authenticated'
--       AND privilege_type IN ('INSERT','UPDATE','DELETE','TRUNCATE');
--    Expected: ZERO rows.
--
-- 5. Trigger exists on document_extracted_fields:
--    SELECT trigger_name, event_manipulation, action_timing
--      FROM information_schema.triggers
--     WHERE event_object_table = 'document_extracted_fields'
--       AND trigger_name = 'trg_kyc_evidence_from_verification';
--    Expected: 1 row (AFTER UPDATE).
--
-- 6. RLS enabled on both tables:
--    SELECT tablename, rowsecurity
--      FROM pg_tables
--     WHERE schemaname = 'public'
--       AND tablename IN ('kyc_field_mappings', 'kyc_evidence_facts');
--    Expected: rowsecurity = true for both.
--
-- 7. Verify trigger function is SECURITY DEFINER:
--    SELECT proname, prosecdef FROM pg_proc
--     WHERE proname = 'fn_create_kyc_evidence_from_field_verification'
--       AND pronamespace = 'public'::regnamespace;
--    Expected: prosecdef = true.
-- =============================================================================


-- =============================================================================
-- SECTION 1: public.kyc_field_mappings
-- =============================================================================
--
-- Maps an extracted document field name to a standardised canonical evidence
-- key for a specific firm and document type. Allows different client firms to
-- map their own document taxonomy to the same canonical keys without modifying
-- the core evidence engine.
--
-- The canonical_key format is: <document_category>.<field_semantic>
-- e.g. address_proof.name, address_proof.address, address_proof.document_date
--
-- Only TEXT, DATE, NUMBER, BOOLEAN value types are supported. Do not introduce
-- arbitrary executable expressions.
--
-- WRITE PATH: INSERT/UPDATE via postgres owner only (Supabase SQL Editor).
-- No application-role or service_role writes in Phase 3A.

CREATE TABLE public.kyc_field_mappings (
  id                   UUID        PRIMARY KEY DEFAULT gen_random_uuid(),

  firm_id              UUID        NOT NULL REFERENCES public.firms(id)  ON DELETE RESTRICT,

  -- Document type must match the document_type stored in public.documents.
  document_type        TEXT        NOT NULL
    CHECK (length(document_type) > 0 AND length(document_type) <= 100),

  -- Exact field_name as stored in document_extracted_fields.field_name.
  extracted_field_name TEXT        NOT NULL
    CHECK (length(extracted_field_name) > 0 AND length(extracted_field_name) <= 100),

  -- Standardised canonical key in the form <category>.<semantic>.
  -- Only lowercase letters, digits, underscores, and dots.
  canonical_key        TEXT        NOT NULL
    CHECK (canonical_key ~ '^[a-z][a-z0-9_.]*$' AND length(canonical_key) <= 100),

  value_type           TEXT        NOT NULL
    CHECK (value_type IN ('TEXT', 'DATE', 'NUMBER', 'BOOLEAN')),

  -- Soft-delete: set is_active = false to retire a mapping without losing history.
  is_active            BOOLEAN     NOT NULL DEFAULT true,

  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Uniqueness: no two active mappings may share the same
-- (firm, document_type, field_name, canonical_key) combination.
-- Partial index so that inactive (retired) mappings do not block future re-activation.
CREATE UNIQUE INDEX kyc_field_mappings_active_unique
  ON public.kyc_field_mappings (firm_id, document_type, extracted_field_name, canonical_key)
  WHERE is_active = true;

CREATE INDEX kyc_field_mappings_lookup_idx
  ON public.kyc_field_mappings (firm_id, document_type, extracted_field_name)
  WHERE is_active = true;

COMMENT ON TABLE public.kyc_field_mappings IS
  'Firm-configurable mapping of document extracted field names to canonical KYC evidence keys. '
  'Supports multi-client reuse without modifying core engine. '
  'Configuration edits via postgres owner only; no application-role writes in Phase 3A.';


-- =============================================================================
-- SECTION 2: public.kyc_evidence_facts
-- =============================================================================
--
-- Stores one typed KYC evidence fact per (source field, canonical key) pair.
-- Every row has complete provenance: exactly which document, extraction, field,
-- verification action, reviewer, and timestamp produced it.
--
-- APPEND-ONLY: No UPDATE or DELETE for any role. Historical evidence from
-- superseded extraction versions remains permanently. Current vs superseded
-- status is derived at query time by comparing source_extraction_id against
-- the latest extraction for source_document_id.
--
-- WRITE PATH: exclusively via the trigger function
-- fn_create_kyc_evidence_from_field_verification (SECURITY DEFINER / postgres).
-- Backfill INSERT in Section 8 runs as postgres via Supabase SQL Editor.
--
-- ⚠  SENSITIVE: value_text, value_date, value_number, value_boolean may contain
--    personal data (names, addresses, dates). NEVER copy into audit_events,
--    security_events, console logs, error messages, or API error bodies.

CREATE TABLE public.kyc_evidence_facts (
  id                        UUID        PRIMARY KEY DEFAULT gen_random_uuid(),

  firm_id                   UUID        NOT NULL REFERENCES public.firms(id)                    ON DELETE RESTRICT,
  case_id                   UUID        NOT NULL REFERENCES public.cases(id)                    ON DELETE RESTRICT,

  -- Canonical key matching the mapping that produced this fact.
  canonical_key             TEXT        NOT NULL
    CHECK (canonical_key ~ '^[a-z][a-z0-9_.]*$' AND length(canonical_key) <= 100),

  value_type                TEXT        NOT NULL
    CHECK (value_type IN ('TEXT', 'DATE', 'NUMBER', 'BOOLEAN')),

  -- ⚠ SENSITIVE — typed effective value.
  -- Exactly one of these is non-null, matching value_type.
  value_text                TEXT        NULL,
  value_date                DATE        NULL,
  value_number              NUMERIC     NULL,
  value_boolean             BOOLEAN     NULL,

  -- Full provenance — from server-authoritative sources only.
  source_document_id        UUID        NOT NULL REFERENCES public.documents(id)                ON DELETE RESTRICT,
  source_extraction_id      UUID        NOT NULL REFERENCES public.document_extractions(id)     ON DELETE RESTRICT,
  source_extracted_field_id UUID        NOT NULL REFERENCES public.document_extracted_fields(id) ON DELETE RESTRICT,

  -- Denormalised for query convenience (avoids joins on the read path).
  source_document_type      TEXT        NOT NULL,
  source_extraction_version INTEGER     NOT NULL CHECK (source_extraction_version >= 1),
  source_verification_status TEXT       NOT NULL
    CHECK (source_verification_status IN ('CONFIRMED', 'CORRECTED')),

  verified_by               UUID        NOT NULL REFERENCES public.profiles(id)  ON DELETE RESTRICT,
  verified_at               TIMESTAMPTZ NOT NULL,

  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- Idempotency guarantee: one evidence fact per (field, canonical_key) pair.
  -- ON CONFLICT DO NOTHING in both trigger and backfill.
  CONSTRAINT uq_kyc_evidence_field_key UNIQUE (source_extracted_field_id, canonical_key)
);

CREATE INDEX kyc_evidence_case_firm_idx    ON public.kyc_evidence_facts (case_id, firm_id);
CREATE INDEX kyc_evidence_canonical_idx    ON public.kyc_evidence_facts (firm_id, case_id, canonical_key);
CREATE INDEX kyc_evidence_document_idx     ON public.kyc_evidence_facts (source_document_id, source_extraction_id);
CREATE INDEX kyc_evidence_extraction_idx   ON public.kyc_evidence_facts (source_extraction_id);

COMMENT ON TABLE public.kyc_evidence_facts IS
  'Append-only canonical KYC evidence facts. Each row has full document/extraction/field provenance. '
  'Sensitive values (names, addresses, dates). Never copy to audit_events, security_events, or logs. '
  'No UPDATE or DELETE for any role. Evidence from superseded extractions is never deleted.';

COMMENT ON COLUMN public.kyc_evidence_facts.value_text    IS '⚠ SENSITIVE. Never copy to audit/security logs.';
COMMENT ON COLUMN public.kyc_evidence_facts.value_date    IS '⚠ SENSITIVE. Never copy to audit/security logs.';
COMMENT ON COLUMN public.kyc_evidence_facts.value_number  IS '⚠ SENSITIVE. Never copy to audit/security logs.';
COMMENT ON COLUMN public.kyc_evidence_facts.value_boolean IS '⚠ SENSITIVE. Never copy to audit/security logs.';


-- =============================================================================
-- SECTION 3: Row Level Security — kyc_field_mappings
-- =============================================================================
--
-- SELECT: AAL2 (RESTRICTIVE) + active profile same firm (PERMISSIVE).
-- All four roles (ADMIN, CO, RM, VIEWER) may read their firm's mappings.
-- No INSERT/UPDATE/DELETE/TRUNCATE for authenticated or service_role.
-- Configuration changes must go through the postgres owner (SQL Editor) in Phase 3A.

ALTER TABLE public.kyc_field_mappings ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.kyc_field_mappings
  FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT ON TABLE public.kyc_field_mappings TO service_role;
GRANT SELECT ON TABLE public.kyc_field_mappings TO authenticated;

-- RESTRICTIVE: AAL2 required at DB level. Cannot be overridden by a permissive policy.
CREATE POLICY "kyc_mappings_require_aal2"
  ON public.kyc_field_mappings
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT auth.jwt()->>'aal') = 'aal2');

-- PERMISSIVE: active profile belonging to same firm. All four roles accepted.
CREATE POLICY "kyc_mappings_select_firm_members"
  ON public.kyc_field_mappings
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    public.kyc_field_mappings.firm_id = (
      SELECT p.firm_id FROM public.profiles p
       WHERE p.id        = auth.uid()
         AND p.is_active = true
         AND p.role      IN ('ADMIN', 'COMPLIANCE_OFFICER', 'RELATIONSHIP_MANAGER', 'VIEWER')
    )
  );


-- =============================================================================
-- SECTION 4: Row Level Security — kyc_evidence_facts
-- =============================================================================
--
-- SELECT: AAL2 (RESTRICTIVE) + active profile same firm + case belongs to firm
--   (PERMISSIVE). All four roles may read.
-- No INSERT/UPDATE/DELETE/TRUNCATE for authenticated or service_role.
-- Evidence is written only by the SECURITY DEFINER trigger and by the backfill
-- INSERT in Section 8 (which runs as the postgres owner in SQL Editor).

ALTER TABLE public.kyc_evidence_facts ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.kyc_evidence_facts
  FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT ON TABLE public.kyc_evidence_facts TO service_role;
GRANT SELECT ON TABLE public.kyc_evidence_facts TO authenticated;

-- RESTRICTIVE: AAL2 required.
CREATE POLICY "kyc_evidence_require_aal2"
  ON public.kyc_evidence_facts
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT auth.jwt()->>'aal') = 'aal2');

-- PERMISSIVE: active profile, same firm, case belongs to firm.
-- The EXISTS sub-check on cases adds defence-in-depth tenant consistency.
CREATE POLICY "kyc_evidence_select_firm_members"
  ON public.kyc_evidence_facts
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    public.kyc_evidence_facts.firm_id = (
      SELECT p.firm_id FROM public.profiles p
       WHERE p.id        = auth.uid()
         AND p.is_active = true
         AND p.role      IN ('ADMIN', 'COMPLIANCE_OFFICER', 'RELATIONSHIP_MANAGER', 'VIEWER')
    )
    AND EXISTS (
      SELECT 1 FROM public.cases c
       WHERE c.id      = public.kyc_evidence_facts.case_id
         AND c.firm_id = public.kyc_evidence_facts.firm_id
    )
  );


-- =============================================================================
-- SECTION 5: fn_create_kyc_evidence_from_field_verification — SECURITY DEFINER
-- =============================================================================
--
-- AFTER UPDATE trigger function on public.document_extracted_fields.
-- Fires only when verification_status transitions from 'PENDING' to
-- 'CONFIRMED' or 'CORRECTED'. REJECTED and NOT_APPLICABLE produce no evidence.
--
-- TRIGGER OPTION A — FAIL THE TRANSACTION ON TYPE CONVERSION ERROR:
-- If a mapped field's effective value cannot be safely converted to the
-- configured value_type (e.g., a DATE field with a non-ISO value), the trigger
-- raises an exception, rolling back the entire verification transaction. This
-- ensures every CONFIRMED/CORRECTED field with an active mapping produces a
-- well-formed evidence fact. The reviewer must either CORRECT the field with a
-- valid value, or mark it REJECTED/NOT_APPLICABLE, to proceed.
--
-- SILENT SKIP (expected, non-error cases):
--   • No active mapping found for this (firm, document_type, field_name).
--   • verification_status is not transitioning from PENDING.
--   • (The trigger condition WHERE clause handles both naturally.)
--
-- IDEMPOTENCY: ON CONFLICT (source_extracted_field_id, canonical_key) DO NOTHING
-- ensures that if the trigger fires more than once for the same field
-- (which should not occur under normal schema constraints), no duplicate
-- evidence is created.
--
-- PII SAFETY: This function never writes evidence values to audit_events,
-- security_events, or PostgreSQL logs. Error messages reference only field
-- names, not their values.

CREATE OR REPLACE FUNCTION public.fn_create_kyc_evidence_from_field_verification()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_document_type      TEXT;
  v_mapping            RECORD;
  v_effective_value    TEXT;
  v_extraction_version INTEGER;
  v_value_text         TEXT;
  v_value_date         DATE;
  v_value_number       NUMERIC;
BEGIN
  -- ── Guard: only act on PENDING → CONFIRMED/CORRECTED transitions ──────────
  -- REJECTED and NOT_APPLICABLE silently produce no evidence.
  -- Any other transition (should not occur under normal constraints) is also skipped.
  IF OLD.verification_status <> 'PENDING'
     OR NEW.verification_status NOT IN ('CONFIRMED', 'CORRECTED')
  THEN
    RETURN NEW;
  END IF;

  -- ── 1. Look up document type ───────────────────────────────────────────────
  SELECT d.document_type INTO v_document_type
    FROM public.documents d
   WHERE d.id = NEW.document_id;

  IF NOT FOUND THEN
    -- Document not found — unexpected; fail to preserve evidence integrity.
    RAISE EXCEPTION
      'fn_create_kyc_evidence: document % not found for field %',
      NEW.document_id, NEW.id;
  END IF;

  -- ── 2. Find active mapping for (firm, document_type, field_name) ──────────
  SELECT m.canonical_key, m.value_type
    INTO v_mapping
    FROM public.kyc_field_mappings m
   WHERE m.firm_id              = NEW.firm_id
     AND m.document_type        = v_document_type
     AND m.extracted_field_name = NEW.field_name
     AND m.is_active            = true
   LIMIT 1;

  -- No mapping found — expected for unmapped fields; silently skip.
  -- This is NOT an error: the verification succeeds; no evidence is created.
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  -- ── 3. Determine effective value ───────────────────────────────────────────
  --    CONFIRMED → use candidate_value (human confirmed the machine extraction)
  --    CORRECTED → use verified_value (human provided a corrected value)
  v_effective_value := CASE NEW.verification_status
    WHEN 'CONFIRMED' THEN NEW.candidate_value
    WHEN 'CORRECTED' THEN NEW.verified_value
  END;

  -- Null or blank effective value means no evidence can be created.
  -- fn_verify_extracted_field already rejects CONFIRMED with null candidate_value,
  -- but guard here as defence-in-depth.
  IF v_effective_value IS NULL OR trim(v_effective_value) = '' THEN
    RAISE EXCEPTION
      'fn_create_kyc_evidence: effective value is null or empty for field ''%'' '
      '(verification_status: %). Verification transaction rolled back.',
      NEW.field_name, NEW.verification_status;
  END IF;

  -- ── 4. Look up extraction version ─────────────────────────────────────────
  SELECT e.version INTO v_extraction_version
    FROM public.document_extractions e
   WHERE e.id = NEW.extraction_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION
      'fn_create_kyc_evidence: extraction % not found for field %',
      NEW.extraction_id, NEW.id;
  END IF;

  -- ── 5. Type-normalize the effective value ─────────────────────────────────
  --    Type conversion failures roll back the entire verification transaction
  --    (Option A — institutional compliance evidence integrity).
  --    Error messages include only field name, never the sensitive value.
  CASE v_mapping.value_type

    WHEN 'TEXT' THEN
      -- Trim surrounding whitespace. Do not rewrite the content.
      v_value_text := trim(v_effective_value);

    WHEN 'DATE' THEN
      -- Strict ISO 8601 only: YYYY-MM-DD.
      -- Reject text dates ("10 August 2026"), DD/MM/YYYY, and ambiguous formats.
      -- This prevents silent misinterpretation and satisfies the conservative
      -- typed-conversion requirement. Reviewers must CORRECT non-ISO dates
      -- or mark the field REJECTED/NOT_APPLICABLE.
      IF v_effective_value !~ '^\d{4}-\d{2}-\d{2}$' THEN
        RAISE EXCEPTION
          'fn_create_kyc_evidence: field ''%'' is mapped to value_type DATE but its '
          'effective value is not in ISO 8601 format (YYYY-MM-DD). '
          'To proceed: use CORRECTED to supply an ISO-format date, or mark the field '
          'REJECTED or NOT_APPLICABLE. Verification transaction rolled back.',
          NEW.field_name;
      END IF;
      BEGIN
        v_value_date := v_effective_value::DATE;
      EXCEPTION WHEN others THEN
        RAISE EXCEPTION
          'fn_create_kyc_evidence: field ''%'' DATE conversion failed even though '
          'format appeared valid. Ensure the value is a real calendar date in YYYY-MM-DD.',
          NEW.field_name;
      END;

    WHEN 'NUMBER' THEN
      -- Strict numeric only: ^-?[0-9]+(\.[0-9]+)?$
      -- Identical rule to the historical backfill.
      -- Accepted:  100, -100, 100.25, -100.25
      -- Rejected:  scientific notation (1.5e3), unary-plus (+5), currency symbols,
      --            commas (1,000), arbitrary text, whitespace after trimming.
      IF trim(v_effective_value) !~ '^-?[0-9]+(\.[0-9]+)?$' THEN
        RAISE EXCEPTION
          'fn_create_kyc_evidence: field ''%'' is mapped to value_type NUMBER but '
          'its effective value is not a strict numeric. '
          'Accepted: integers and decimals (e.g. 100, -100, 100.25). '
          'Rejected: scientific notation, unary-plus, currency symbols, commas. '
          'Verification transaction rolled back.',
          NEW.field_name;
      END IF;
      v_value_number := trim(v_effective_value)::NUMERIC;

    WHEN 'BOOLEAN' THEN
      -- BOOLEAN is reserved for future phases. No BOOLEAN mappings are seeded
      -- in Phase 3A. Reject to prevent accidental misconfiguration from silently
      -- creating unhandled evidence rows.
      RAISE EXCEPTION
        'fn_create_kyc_evidence: BOOLEAN value_type is not yet supported in Phase 3A. '
        'Field ''%'' cannot produce BOOLEAN evidence. Verification transaction rolled back.',
        NEW.field_name;

    ELSE
      RAISE EXCEPTION
        'fn_create_kyc_evidence: unknown value_type ''%'' for canonical_key ''%''. '
        'Verification transaction rolled back.',
        v_mapping.value_type, v_mapping.canonical_key;

  END CASE;

  -- ── 6. Insert evidence fact ────────────────────────────────────────────────
  -- ON CONFLICT DO NOTHING provides idempotency. Under normal operation the
  -- uniqueness constraint (source_extracted_field_id, canonical_key) is never
  -- violated because a field can only transition from PENDING once. The guard
  -- ensures robustness regardless.
  INSERT INTO public.kyc_evidence_facts (
    firm_id,
    case_id,
    canonical_key,
    value_type,
    value_text,
    value_date,
    value_number,
    value_boolean,
    source_document_id,
    source_extraction_id,
    source_extracted_field_id,
    source_document_type,
    source_extraction_version,
    source_verification_status,
    verified_by,
    verified_at
  ) VALUES (
    NEW.firm_id,
    NEW.case_id,
    v_mapping.canonical_key,
    v_mapping.value_type,
    v_value_text,
    v_value_date,
    v_value_number,
    NULL,           -- value_boolean: reserved for future phases
    NEW.document_id,
    NEW.extraction_id,
    NEW.id,
    v_document_type,
    v_extraction_version,
    NEW.verification_status,
    NEW.verified_by,
    coalesce(NEW.verified_at, now())
  )
  ON CONFLICT (source_extracted_field_id, canonical_key) DO NOTHING;

  RETURN NEW;
END;
$$;

-- Trigger functions have RETURNS TRIGGER so cannot be invoked via RPC.
-- The REVOKE is for documentation and defence-in-depth.
REVOKE EXECUTE
  ON FUNCTION public.fn_create_kyc_evidence_from_field_verification()
  FROM PUBLIC, anon, authenticated, service_role;


-- =============================================================================
-- SECTION 6: AFTER UPDATE trigger on document_extracted_fields
-- =============================================================================
--
-- Fires AFTER every UPDATE on document_extracted_fields, FOR EACH ROW.
-- The function's first guard (OLD.verification_status <> 'PENDING' OR
-- NEW.verification_status NOT IN ('CONFIRMED','CORRECTED')) short-circuits
-- immediately for all non-evidence transitions, making the trigger
-- negligible overhead on the existing verification path.

DROP TRIGGER IF EXISTS trg_kyc_evidence_from_verification
  ON public.document_extracted_fields;

CREATE TRIGGER trg_kyc_evidence_from_verification
  AFTER UPDATE ON public.document_extracted_fields
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_create_kyc_evidence_from_field_verification();


-- =============================================================================
-- SECTION 7: Seed kyc_field_mappings — TAML firm (f1000000-...)
-- =============================================================================
--
-- Seed ONLY fields confirmed by actual TAML extraction behaviour (Phase 2B):
--   - Address Proof: full_name, address, document_date, issuer_name
--
-- Do NOT seed Identity Document fields (extractor fields not yet confirmed).
-- Additional document types can be added later by inserting rows here or via
-- a future configuration UI.

INSERT INTO public.kyc_field_mappings (
  firm_id,
  document_type,
  extracted_field_name,
  canonical_key,
  value_type,
  is_active
)
SELECT
  f.id,
  seeds.document_type,
  seeds.extracted_field_name,
  seeds.canonical_key,
  seeds.value_type,
  true
FROM public.firms f
CROSS JOIN (
  VALUES
    ('Address Proof', 'full_name',      'address_proof.name',          'TEXT'),
    ('Address Proof', 'address',        'address_proof.address',       'TEXT'),
    ('Address Proof', 'document_date',  'address_proof.document_date', 'DATE'),
    ('Address Proof', 'issuer_name',    'address_proof.issuer_name',   'TEXT')
) AS seeds(document_type, extracted_field_name, canonical_key, value_type)
WHERE f.id = 'f1000000-0000-0000-0000-000000000001'::uuid
ON CONFLICT DO NOTHING;


-- =============================================================================
-- SECTION 8: Safe idempotent backfill of existing verified fields
-- =============================================================================
--
-- Migration 010 is introduced after existing synthetic fields have already
-- been human-reviewed (prior to this migration's trigger being installed).
-- This backfill creates evidence facts for all pre-existing CONFIRMED and
-- CORRECTED fields that have a matching active kyc_field_mapping.
--
-- RULES (same as the trigger):
--   • CONFIRMED → effective value = candidate_value
--   • CORRECTED → effective value = verified_value
--   • REJECTED / NOT_APPLICABLE / PENDING → skipped (no evidence)
--   • No mapping → skipped
--   • DATE: only ISO 8601 YYYY-MM-DD; non-ISO values are skipped silently
--     (unlike the trigger which fails: historical data cannot be retroactively
--      rejected, and REJECTED date fields cannot produce evidence anyway)
--   • NUMBER: only strict numeric strings accepted; others skipped silently
--
-- This statement is safe to run once. ON CONFLICT DO NOTHING makes it a no-op
-- on subsequent runs.
--
-- Does NOT modify any existing document_extracted_fields,
-- document_field_verification_history, or audit_events rows.

INSERT INTO public.kyc_evidence_facts (
  firm_id,
  case_id,
  canonical_key,
  value_type,
  value_text,
  value_date,
  value_number,
  value_boolean,
  source_document_id,
  source_extraction_id,
  source_extracted_field_id,
  source_document_type,
  source_extraction_version,
  source_verification_status,
  verified_by,
  verified_at
)
SELECT
  f.firm_id,
  f.case_id,
  m.canonical_key,
  m.value_type,
  -- value_text: trim for TEXT; NULL for other types
  CASE WHEN m.value_type = 'TEXT'
    THEN trim(
      CASE f.verification_status
        WHEN 'CONFIRMED' THEN f.candidate_value
        WHEN 'CORRECTED' THEN f.verified_value
      END
    )
    ELSE NULL
  END,
  -- value_date: ISO 8601 YYYY-MM-DD only; silently NULL for non-ISO (backfill tolerance)
  CASE WHEN m.value_type = 'DATE' THEN (
    CASE WHEN (
      CASE f.verification_status
        WHEN 'CONFIRMED' THEN f.candidate_value
        WHEN 'CORRECTED' THEN f.verified_value
      END
    ) ~ '^\d{4}-\d{2}-\d{2}$'
    THEN (
      CASE f.verification_status
        WHEN 'CONFIRMED' THEN f.candidate_value
        WHEN 'CORRECTED' THEN f.verified_value
      END
    )::DATE
    ELSE NULL
    END
  ) ELSE NULL END,
  -- value_number: strict numeric; silently NULL for non-numeric (backfill tolerance)
  CASE WHEN m.value_type = 'NUMBER' THEN (
    CASE WHEN (
      CASE f.verification_status
        WHEN 'CONFIRMED' THEN f.candidate_value
        WHEN 'CORRECTED' THEN f.verified_value
      END
    ) ~ '^-?[0-9]+(\.[0-9]+)?$'
    THEN (
      CASE f.verification_status
        WHEN 'CONFIRMED' THEN f.candidate_value
        WHEN 'CORRECTED' THEN f.verified_value
      END
    )::NUMERIC
    ELSE NULL
    END
  ) ELSE NULL END,
  NULL,   -- value_boolean: reserved
  f.document_id,
  f.extraction_id,
  f.id,
  d.document_type,
  e.version,
  f.verification_status,
  f.verified_by,
  f.verified_at
FROM public.document_extracted_fields f
JOIN public.document_extractions e
  ON e.id = f.extraction_id
JOIN public.documents d
  ON d.id = f.document_id
JOIN public.kyc_field_mappings m
  ON m.firm_id              = f.firm_id
  AND m.document_type       = d.document_type
  AND m.extracted_field_name = f.field_name
  AND m.is_active           = true
WHERE f.verification_status IN ('CONFIRMED', 'CORRECTED')
  AND f.verified_by  IS NOT NULL
  AND f.verified_at  IS NOT NULL
  -- Skip rows where the effective value is null or blank
  AND (
    CASE f.verification_status
      WHEN 'CONFIRMED' THEN f.candidate_value
      WHEN 'CORRECTED' THEN f.verified_value
    END
  ) IS NOT NULL
  AND trim(
    CASE f.verification_status
      WHEN 'CONFIRMED' THEN f.candidate_value
      WHEN 'CORRECTED' THEN f.verified_value
    END
  ) <> ''
  -- DATE: silently skip non-ISO values (backfill tolerance; trigger would fail)
  AND (
    m.value_type <> 'DATE'
    OR (
      CASE f.verification_status
        WHEN 'CONFIRMED' THEN f.candidate_value
        WHEN 'CORRECTED' THEN f.verified_value
      END
    ) ~ '^\d{4}-\d{2}-\d{2}$'
  )
  -- NUMBER: silently skip non-numeric values
  AND (
    m.value_type <> 'NUMBER'
    OR (
      CASE f.verification_status
        WHEN 'CONFIRMED' THEN f.candidate_value
        WHEN 'CORRECTED' THEN f.verified_value
      END
    ) ~ '^-?[0-9]+(\.[0-9]+)?$'
  )
ON CONFLICT (source_extracted_field_id, canonical_key) DO NOTHING;
