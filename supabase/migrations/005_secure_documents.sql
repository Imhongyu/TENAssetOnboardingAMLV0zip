-- =============================================================================
-- TEN Asset AML Workbench — V1 Phase 2 — Secure Document Storage Foundation
-- Run this in Supabase SQL Editor (Settings → SQL Editor → New query)
--
-- ⚠  DO NOT apply automatically. Review fully before execution.
-- ⚠  DO NOT apply before the taml-client-documents bucket is created manually.
-- ⚠  This is a versioned one-way migration. Do not re-run on a live database.
-- =============================================================================
--
-- DESIGN DECISIONS
-- ────────────────
--
-- A. DOCUMENT INSERT PATH
--    authenticated INSERT on public.documents is REVOKED. The sole trusted
--    INSERT path is:
--      browser → POST /api/documents/prepare-upload
--             → INSERT public.document_upload_intents (admin/service_role)
--             → browser PUT to signed URL
--             → POST /api/documents/finalize
--             → load + validate intent (service_role)
--             → INSERT public.documents (service_role admin client)
--             → mark intent consumed
--
-- B. UPLOAD INTENT TABLE (public.document_upload_intents)
--    Server-side intent record created by prepare-upload. finalize loads it by
--    document_id — the browser supplies only document_id, not storage path,
--    firm, case, or MIME type. Prevents swapping any field between the
--    authorization step and the finalization step.
--    15-minute application expiry (independent of the Supabase signed-upload
--    token lifetime, which may be longer — see Section 7 / orphan cleanup).
--    No browser SELECT/INSERT/UPDATE/DELETE on this table.
--
-- C. AAL2 RESTRICTIVE POLICY
--    A RESTRICTIVE policy ("documents_require_aal2") ensures AAL2 is always
--    enforced at the DB level even if a future permissive SELECT policy is
--    added. It is paired with a separate permissive firm-membership policy.
--    Both must pass for a SELECT to succeed.
--
-- D. IMMUTABLE DOCUMENTS (Phase 2)
--    service_role has SELECT + INSERT on public.documents. No UPDATE or DELETE
--    in Phase 2. Documents are regulatory records.
--    updated_at column is present but no trigger updates it — it equals
--    created_at until a future audited status-update migration is implemented.
--
-- E. EXACT PATH VALIDATION
--    fn_validate_document_insert requires EXACTLY 4 path segments and validates
--    segment 4 (filename) for empty/dot/dotdot/illegal-character values.
--
-- F. SECURITY EVENT SAFE METADATA
--    fn_log_security_event constructs a controlled JSONB value for document
--    events rather than storing p_metadata directly. Browsers cannot inject
--    arbitrary fields into security_events via the metadata column.
--
-- G. STORAGE POLICIES — NONE
--    Private bucket, server-signed URLs only. No general authenticated INSERT
--    or SELECT policies on storage.objects. See earlier design notes.
--
-- H. AUDIT TRAIL PRIVACY
--    fn_audit_document_created writes DOCUMENT_CREATED without original_filename,
--    storage_path, or sha256 in the new_value payload.
--
-- I. MALWARE SCANNING LIMITATION
--    ⚠ Magic-byte validation in finalize/route.ts confirms a recognised file
--    header. It is NOT malware scanning. SYNTHETIC / DEMO FILES ONLY in Phase 2.
-- =============================================================================


-- =============================================================================
-- SECTION 1: Drop storage policies that may exist from earlier development drafts
-- (This migration has never been applied; these are safety guards only.)
-- =============================================================================

DROP POLICY IF EXISTS "taml_documents_select_firm" ON storage.objects;
DROP POLICY IF EXISTS "taml_documents_insert_firm" ON storage.objects;


-- =============================================================================
-- SECTION 2: public.document_upload_intents — server-side upload intent table
-- =============================================================================
--
-- Created by prepare-upload; consumed by finalize.
-- No browser access — service_role only.
-- Expiry is enforced in application code (finalize route) and can be used
-- by server-side orphan cleanup to identify uncompleted uploads.

CREATE TABLE public.document_upload_intents (
  id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),

  -- document_id is the UUID the server generated for the eventual document row.
  -- UNIQUE ensures each intent is consumed at most once.
  document_id         UUID        NOT NULL UNIQUE,

  -- Tenant + case binding — set server-side; never trusted from the browser.
  firm_id             UUID        NOT NULL REFERENCES public.firms(id)    ON DELETE RESTRICT,
  case_id             UUID        NOT NULL REFERENCES public.cases(id)    ON DELETE RESTRICT,
  uploaded_by         UUID        NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,

  -- Document classification and file identity
  document_type       TEXT        NOT NULL,
  original_filename   TEXT        NOT NULL
    CHECK (length(original_filename) > 0 AND length(original_filename) <= 255),
  sanitized_filename  TEXT        NOT NULL
    CHECK (length(sanitized_filename) > 0 AND length(sanitized_filename) <= 200),
  storage_path        TEXT        NOT NULL UNIQUE,
  declared_mime_type  TEXT        NOT NULL
    CHECK (declared_mime_type IN ('application/pdf', 'image/jpeg', 'image/png')),
  declared_size_bytes BIGINT      NOT NULL
    CHECK (declared_size_bytes > 0 AND declared_size_bytes <= 10485760),

  -- Application expiry — 15 minutes from creation.
  -- The Supabase signed upload URL may have a longer lifetime; this expiry
  -- is enforced in application code independently of the Storage token.
  -- An expired intent MUST NOT be finalized even if the upload token works.
  expires_at          TIMESTAMPTZ NOT NULL,

  -- Set to now() by finalize after the document row is successfully inserted.
  -- NULL means unconsumed. NOT NULL means a document row exists or an error occurred.
  consumed_at         TIMESTAMPTZ NULL,

  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_upload_intents_document_id  ON public.document_upload_intents (document_id);
CREATE INDEX idx_upload_intents_uploaded_by  ON public.document_upload_intents (uploaded_by);
CREATE INDEX idx_upload_intents_expires_at   ON public.document_upload_intents (expires_at)
  WHERE consumed_at IS NULL;  -- supports orphan cleanup queries

-- RLS: enabled with no policies → blocks all authenticated-role access.
-- service_role bypasses RLS; the REVOKE below denies all other roles.
ALTER TABLE public.document_upload_intents ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.document_upload_intents
  FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE
  ON TABLE public.document_upload_intents
  TO service_role;


-- =============================================================================
-- SECTION 3: public.documents — document metadata table
-- =============================================================================

CREATE TABLE public.documents (
  id                 UUID        PRIMARY KEY DEFAULT gen_random_uuid(),

  firm_id            UUID        NOT NULL REFERENCES public.firms(id)    ON DELETE RESTRICT,
  case_id            UUID        NOT NULL REFERENCES public.cases(id)    ON DELETE RESTRICT,
  uploaded_by        UUID        NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,

  document_type      TEXT        NOT NULL
    CHECK (document_type IN (
      'Identity Document', 'Address Proof', 'Bank Statement',
      'Portfolio Statement', 'Corporate Document', 'Source of Wealth',
      'Source of Funds', 'Subscription Document', 'Other'
    )),

  original_filename  TEXT        NOT NULL
    CHECK (length(original_filename) > 0 AND length(original_filename) <= 255),

  storage_bucket     TEXT        NOT NULL DEFAULT 'taml-client-documents'
    CHECK (storage_bucket = 'taml-client-documents'),
  storage_path       TEXT        NOT NULL UNIQUE,

  mime_type          TEXT        NOT NULL
    CHECK (mime_type IN ('application/pdf', 'image/jpeg', 'image/png')),

  file_size_bytes    BIGINT      NOT NULL
    CHECK (file_size_bytes > 0 AND file_size_bytes <= 10485760),

  -- Computed server-side in finalize/route.ts. NOT NULL — finalize only
  -- inserts after a successful server-side SHA-256 computation.
  sha256             TEXT        NOT NULL
    CHECK (sha256 ~ '^[0-9a-f]{64}$'),

  status             TEXT        NOT NULL DEFAULT 'Uploaded'
    CHECK (status IN ('Uploaded', 'Processing', 'Verified', 'Rejected')),

  -- updated_at is present for schema compatibility. No UPDATE trigger is
  -- attached in Phase 2 (documents are immutable). A future audited
  -- status-update migration may attach one.
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_documents_firm_id     ON public.documents (firm_id);
CREATE INDEX idx_documents_case_id     ON public.documents (case_id);
CREATE INDEX idx_documents_uploaded_by ON public.documents (uploaded_by);
CREATE INDEX idx_documents_created_at  ON public.documents (created_at DESC);


-- =============================================================================
-- SECTION 4: Privilege hardening on public.documents
-- =============================================================================

-- No role may INSERT, UPDATE, DELETE, or TRUNCATE documents directly.
-- INSERT is performed exclusively by the service_role admin client in the
-- finalize route after full intent validation.
-- No UPDATE or DELETE in Phase 2 — documents are immutable regulatory records.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE
  ON TABLE public.documents
  FROM PUBLIC, anon, authenticated;

-- service_role may INSERT and SELECT (admin client in finalize + read paths).
-- UPDATE is intentionally withheld in Phase 2 to enforce immutability.
-- A future migration may grant UPDATE to service_role for status transitions
-- after implementing a dedicated audited status-update flow.
GRANT SELECT, INSERT ON TABLE public.documents TO service_role;

-- authenticated users may SELECT (subject to the two RLS policies below).
GRANT SELECT ON TABLE public.documents TO authenticated;


-- =============================================================================
-- SECTION 5: Row Level Security on public.documents — two-policy model
-- =============================================================================

ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;

-- POLICY 1 — RESTRICTIVE: AAL2 required
-- ─────────────────────────────────────
-- A RESTRICTIVE policy is ANDed with all permissive policies.
-- This guarantees AAL2 is enforced at the DB level even if a future permissive
-- SELECT policy is added. An AAL1 JWT cannot satisfy this policy, so any
-- additional permissive policy cannot compensate for its absence.
-- The subquery form evaluates the expression once per query, not per row.
CREATE POLICY "documents_require_aal2"
  ON public.documents
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.jwt()->>'aal') = 'aal2');

-- POLICY 2 — PERMISSIVE: firm membership + role + case consistency
-- ────────────────────────────────────────────────────────────────
-- Must pass alongside the RESTRICTIVE policy above.
-- All four roles (including VIEWER) may read documents for their firm.
-- Case sub-check: the document's case must belong to the same firm as the
-- document (defence-in-depth — the tenant-consistency trigger also enforces this).
CREATE POLICY "documents_select_firm_members"
  ON public.documents
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
       WHERE p.id   = auth.uid()
         AND p.is_active = TRUE
         AND p.role IN ('ADMIN', 'COMPLIANCE_OFFICER', 'RELATIONSHIP_MANAGER', 'VIEWER')
         AND p.firm_id = public.documents.firm_id
    )
    AND EXISTS (
      SELECT 1 FROM public.cases c
       WHERE c.id      = public.documents.case_id
         AND c.firm_id = public.documents.firm_id
    )
  );

-- No INSERT / UPDATE / DELETE policies for authenticated.
-- INSERT is performed by the service_role admin client exclusively.


-- =============================================================================
-- SECTION 6: Tenant-consistency BEFORE INSERT trigger
-- =============================================================================
--
-- Final DB-level consistency check on every INSERT into public.documents.
-- Runs as SECURITY DEFINER so it can query profiles and cases regardless
-- of the calling role's own RLS policies.
--
-- Validates:
--   • uploaded_by profile exists, is active, belongs to NEW.firm_id
--   • case exists, belongs to NEW.firm_id
--   • storage_bucket = 'taml-client-documents'
--   • storage_path has EXACTLY 4 segments: firm_id/case_id/document_id/filename
--   • segment 4 (filename): non-empty, not '.' or '..', no illegal characters

DROP TRIGGER IF EXISTS trg_validate_document_insert ON public.documents;
DROP FUNCTION IF EXISTS public.fn_validate_document_insert();

CREATE FUNCTION public.fn_validate_document_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_path_parts TEXT[];
  v_filename   TEXT;
BEGIN
  -- 1. Uploader profile must exist, be active, and belong to NEW.firm_id
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p
     WHERE p.id       = NEW.uploaded_by
       AND p.is_active = TRUE
       AND p.firm_id  = NEW.firm_id
  ) THEN
    RAISE EXCEPTION
      'fn_validate_document_insert: uploaded_by profile missing, inactive, or firm mismatch';
  END IF;

  -- 2. Case must exist and belong to NEW.firm_id
  IF NOT EXISTS (
    SELECT 1 FROM public.cases c
     WHERE c.id      = NEW.case_id
       AND c.firm_id = NEW.firm_id
  ) THEN
    RAISE EXCEPTION
      'fn_validate_document_insert: case_id does not exist or does not belong to firm_id';
  END IF;

  -- 3. Storage bucket
  IF NEW.storage_bucket <> 'taml-client-documents' THEN
    RAISE EXCEPTION
      'fn_validate_document_insert: storage_bucket must be ''taml-client-documents''';
  END IF;

  -- 4. Storage path: EXACTLY 4 segments
  v_path_parts := string_to_array(NEW.storage_path, '/');

  IF array_length(v_path_parts, 1) <> 4 THEN
    RAISE EXCEPTION
      'fn_validate_document_insert: storage_path must have exactly 4 segments (firm/case/document/filename), got %',
      array_length(v_path_parts, 1);
  END IF;

  IF v_path_parts[1] <> NEW.firm_id::TEXT THEN
    RAISE EXCEPTION
      'fn_validate_document_insert: storage_path segment 1 must equal firm_id';
  END IF;

  IF v_path_parts[2] <> NEW.case_id::TEXT THEN
    RAISE EXCEPTION
      'fn_validate_document_insert: storage_path segment 2 must equal case_id';
  END IF;

  IF v_path_parts[3] <> NEW.id::TEXT THEN
    RAISE EXCEPTION
      'fn_validate_document_insert: storage_path segment 3 must equal document_id';
  END IF;

  -- 5. Segment 4 (filename) — must be server-sanitized
  v_filename := v_path_parts[4];

  IF length(v_filename) = 0 THEN
    RAISE EXCEPTION
      'fn_validate_document_insert: storage_path segment 4 (filename) must not be empty';
  END IF;

  IF v_filename = '.' OR v_filename = '..' THEN
    RAISE EXCEPTION
      'fn_validate_document_insert: storage_path segment 4 must not be "." or ".."';
  END IF;

  -- Reject slashes, backslashes, control characters (U+0000–U+001F, U+007F), null bytes
  -- The regex matches any character in those ranges.
  IF v_filename ~ '[/\\\x00-\x1f\x7f]' THEN
    RAISE EXCEPTION
      'fn_validate_document_insert: storage_path segment 4 contains illegal characters (slashes, backslashes, or control characters)';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_validate_document_insert()
  FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_validate_document_insert
  BEFORE INSERT ON public.documents
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_validate_document_insert();


-- =============================================================================
-- SECTION 7: Business audit trigger — fn_audit_document_created
-- =============================================================================
--
-- Writes DOCUMENT_CREATED to public.audit_events after each INSERT.
-- SECURITY DEFINER — can INSERT into audit_events regardless of RLS.
--
-- PRIVACY: original_filename, storage_path, and sha256 are intentionally
-- excluded. The audit record identifies what kind of document was created,
-- not the filename, storage location, or cryptographic hash.
--
-- entity_type = 'DOCUMENT' (uppercase, consistent with 'CASE').

DROP TRIGGER IF EXISTS trg_audit_document_created ON public.documents;
DROP FUNCTION IF EXISTS public.fn_audit_document_created();

CREATE FUNCTION public.fn_audit_document_created()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.audit_events (
    firm_id,
    case_id,
    user_id,
    event_type,
    entity_type,
    entity_id,
    description,
    old_value,
    new_value
  ) VALUES (
    NEW.firm_id,
    NEW.case_id,
    NEW.uploaded_by,
    'DOCUMENT_CREATED',
    'DOCUMENT',
    NEW.id::TEXT,
    'Document created: ' || NEW.document_type,
    NULL,
    jsonb_build_object(
      'document_id',     NEW.id,
      'document_type',   NEW.document_type,
      'mime_type',       NEW.mime_type,
      'file_size_bytes', NEW.file_size_bytes,
      'status',          NEW.status
      -- Excluded: original_filename, storage_path, sha256
    )
  );
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_audit_document_created()
  FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_audit_document_created
  AFTER INSERT ON public.documents
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_audit_document_created();


-- =============================================================================
-- SECTION 8: Extend fn_log_security_event — Phase 2 document events
-- =============================================================================
--
-- Full CREATE OR REPLACE. Signature unchanged: (UUID, UUID, TEXT, UUID, JSONB).
-- The EXECUTE grant from migration 003 is in effect; re-asserted at the end.
--
-- NEW BEHAVIOUR FOR DOCUMENT EVENTS (changes from migration 003):
--
--   1. Four new event types added to the whitelist.
--
--   2. DOCUMENT_UPLOADED / DOCUMENT_VIEWED / DOCUMENT_DOWNLOADED:
--      - p_metadata->>'document_id' validated as a UUID, then looked up in
--        public.documents with firm_id + case_id match. Event rejected if not found.
--      - resource_id = validated document_id (never a case_id fallback).
--      - Stored metadata constructed by the function — not p_metadata directly:
--          DOCUMENT_UPLOADED:   {"document_id": "<uuid>"}
--          DOCUMENT_VIEWED:     {"document_id": "<uuid>", "access_granted": true}
--          DOCUMENT_DOWNLOADED: {"document_id": "<uuid>", "access_granted": true}
--
--   3. DOCUMENT_UPLOAD_REJECTED:
--      - case_id validated; used as resource_id (no finalized document exists).
--      - p_metadata->>'reason_code' extracted and validated against a whitelist.
--        Unknown or missing codes default to 'UNKNOWN'.
--      - Stored metadata: {"reason_code": "<whitelisted_value>"}
--
--   4. All Phase 1 auth events: stored metadata is p_metadata unchanged
--      (server-generated only; no browser-controlled fields in those events).

CREATE OR REPLACE FUNCTION public.fn_log_security_event(
  p_user_id    UUID,
  p_firm_id    UUID,
  p_event_type TEXT,
  p_case_id    UUID  DEFAULT NULL,
  p_metadata   JSONB DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_allowed_types TEXT[] := ARRAY[
    'PRIMARY_AUTH_SUCCESS', 'LOGIN_SUCCESS', 'MFA_ENROLLED', 'MFA_VERIFIED',
    'MFA_FAILURE', 'LOGOUT', 'CASE_VIEWED', 'PERMISSION_DENIED', 'SESSION_EXPIRED',
    'DOCUMENT_UPLOADED', 'DOCUMENT_VIEWED', 'DOCUMENT_DOWNLOADED',
    'DOCUMENT_UPLOAD_REJECTED'
  ];
  v_allowed_reason_codes TEXT[] := ARRAY[
    'INVALID_MIME', 'INVALID_EXTENSION', 'INVALID_SIGNATURE',
    'FILE_TOO_LARGE', 'ZERO_BYTE_FILE', 'INTENT_EXPIRED',
    'HASH_FAILED', 'FINALIZATION_FAILED'
  ];
  v_profile_active BOOLEAN;
  v_profile_firm   UUID;
  v_resource_type  TEXT;
  v_success        BOOLEAN;
  v_resource_id    TEXT;
  v_document_id    UUID;
  v_reason_code    TEXT;
  -- The value actually stored in security_events.metadata.
  -- For document events this is constructed by the function, not taken from p_metadata.
  v_stored_metadata JSONB;
BEGIN
  -- ── Whitelist check ────────────────────────────────────────────────────────
  IF p_event_type IS NULL OR NOT (p_event_type = ANY(v_allowed_types)) THEN
    RAISE EXCEPTION 'fn_log_security_event: unsupported event_type ''%''', p_event_type;
  END IF;

  -- ── Identity ───────────────────────────────────────────────────────────────
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'fn_log_security_event: p_user_id is required';
  END IF;
  IF p_firm_id IS NULL THEN
    RAISE EXCEPTION 'fn_log_security_event: p_firm_id is required';
  END IF;

  -- ── Active profile check ───────────────────────────────────────────────────
  SELECT is_active, firm_id
    INTO v_profile_active, v_profile_firm
    FROM public.profiles
   WHERE id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_log_security_event: no profile for user_id %', p_user_id;
  END IF;
  IF v_profile_active IS NOT TRUE THEN
    RAISE EXCEPTION 'fn_log_security_event: profile for user_id % is inactive', p_user_id;
  END IF;
  IF v_profile_firm IS DISTINCT FROM p_firm_id THEN
    RAISE EXCEPTION 'fn_log_security_event: firm_id mismatch for user_id %', p_user_id;
  END IF;

  -- ── Event-specific logic ───────────────────────────────────────────────────
  CASE p_event_type

    -- ── Phase 1: Auth events ─────────────────────────────────────────────────
    -- Metadata is server-generated; stored as-is from p_metadata.

    WHEN 'CASE_VIEWED' THEN
      IF p_case_id IS NULL THEN
        RAISE EXCEPTION 'fn_log_security_event: CASE_VIEWED requires p_case_id';
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM public.cases WHERE id = p_case_id AND firm_id = p_firm_id
      ) THEN
        RAISE EXCEPTION 'fn_log_security_event: case % not in firm %', p_case_id, p_firm_id;
      END IF;
      v_resource_type   := 'CASE';
      v_resource_id     := p_case_id::TEXT;
      v_success         := TRUE;
      v_stored_metadata := p_metadata;

    WHEN 'MFA_VERIFIED' THEN
      IF p_case_id IS NOT NULL THEN
        RAISE EXCEPTION 'fn_log_security_event: MFA_VERIFIED must not include a case_id';
      END IF;
      v_resource_type   := 'AUTH';
      v_resource_id     := NULL;
      v_success         := TRUE;
      v_stored_metadata := p_metadata;

    WHEN 'MFA_FAILURE' THEN
      v_resource_type   := 'AUTH';
      v_resource_id     := NULL;
      v_success         := FALSE;
      v_stored_metadata := p_metadata;

    WHEN 'MFA_ENROLLED' THEN
      v_resource_type   := 'AUTH';
      v_resource_id     := NULL;
      v_success         := TRUE;
      v_stored_metadata := p_metadata;

    WHEN 'PRIMARY_AUTH_SUCCESS' THEN
      IF p_case_id IS NOT NULL THEN
        RAISE EXCEPTION 'fn_log_security_event: PRIMARY_AUTH_SUCCESS must not include a case_id';
      END IF;
      v_resource_type   := 'AUTH';
      v_resource_id     := NULL;
      v_success         := TRUE;
      v_stored_metadata := p_metadata;

    WHEN 'LOGIN_SUCCESS' THEN
      IF p_case_id IS NOT NULL THEN
        RAISE EXCEPTION 'fn_log_security_event: LOGIN_SUCCESS must not include a case_id';
      END IF;
      v_resource_type   := 'AUTH';
      v_resource_id     := NULL;
      v_success         := TRUE;
      v_stored_metadata := p_metadata;

    WHEN 'LOGOUT' THEN
      IF p_case_id IS NOT NULL THEN
        RAISE EXCEPTION 'fn_log_security_event: LOGOUT must not include a case_id';
      END IF;
      v_resource_type   := 'AUTH';
      v_resource_id     := NULL;
      v_success         := TRUE;
      v_stored_metadata := p_metadata;

    WHEN 'PERMISSION_DENIED' THEN
      v_resource_type   := 'AUTH';
      v_resource_id     := NULL;
      v_success         := FALSE;
      v_stored_metadata := p_metadata;

    WHEN 'SESSION_EXPIRED' THEN
      v_resource_type   := 'AUTH';
      v_resource_id     := NULL;
      v_success         := FALSE;
      v_stored_metadata := p_metadata;

    -- ── Phase 2: Document events — safe constructed metadata ─────────────────
    -- p_metadata is used only to extract validated fields.
    -- v_stored_metadata is constructed entirely by this function.

    WHEN 'DOCUMENT_UPLOADED', 'DOCUMENT_VIEWED', 'DOCUMENT_DOWNLOADED' THEN
      IF p_case_id IS NULL THEN
        RAISE EXCEPTION 'fn_log_security_event: % requires p_case_id', p_event_type;
      END IF;
      IF p_metadata IS NULL OR (p_metadata->>'document_id') IS NULL THEN
        RAISE EXCEPTION 'fn_log_security_event: % requires p_metadata.document_id', p_event_type;
      END IF;

      BEGIN
        v_document_id := (p_metadata->>'document_id')::UUID;
      EXCEPTION WHEN others THEN
        RAISE EXCEPTION 'fn_log_security_event: p_metadata.document_id is not a valid UUID';
      END;

      -- Validate document belongs to the stated firm and case
      IF NOT EXISTS (
        SELECT 1 FROM public.documents d
         WHERE d.id      = v_document_id
           AND d.firm_id = p_firm_id
           AND d.case_id = p_case_id
      ) THEN
        RAISE EXCEPTION
          'fn_log_security_event: document % not found for firm %/case %',
          v_document_id, p_firm_id, p_case_id;
      END IF;

      v_resource_type := 'DOCUMENT';
      v_resource_id   := v_document_id::TEXT;
      v_success       := TRUE;

      -- Construct safe stored metadata — do NOT store p_metadata
      IF p_event_type = 'DOCUMENT_UPLOADED' THEN
        v_stored_metadata := jsonb_build_object('document_id', v_document_id);
      ELSE
        -- DOCUMENT_VIEWED and DOCUMENT_DOWNLOADED: access_granted = true
        v_stored_metadata := jsonb_build_object(
          'document_id',   v_document_id,
          'access_granted', TRUE
        );
      END IF;

    WHEN 'DOCUMENT_UPLOAD_REJECTED' THEN
      IF p_case_id IS NULL THEN
        RAISE EXCEPTION 'fn_log_security_event: DOCUMENT_UPLOAD_REJECTED requires p_case_id';
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM public.cases WHERE id = p_case_id AND firm_id = p_firm_id
      ) THEN
        RAISE EXCEPTION 'fn_log_security_event: case % not in firm %', p_case_id, p_firm_id;
      END IF;

      -- Extract and whitelist the reason_code — reject arbitrary values
      v_reason_code := COALESCE(p_metadata->>'reason_code', '');
      IF NOT (v_reason_code = ANY(v_allowed_reason_codes)) THEN
        v_reason_code := 'UNKNOWN';
      END IF;

      v_resource_type   := 'DOCUMENT';
      v_resource_id     := p_case_id::TEXT;
      v_success         := FALSE;
      -- Construct safe stored metadata
      v_stored_metadata := jsonb_build_object('reason_code', v_reason_code);

    ELSE
      RAISE EXCEPTION 'fn_log_security_event: unhandled event_type ''%''', p_event_type;

  END CASE;

  -- ── Insert ─────────────────────────────────────────────────────────────────
  INSERT INTO public.security_events (
    firm_id, user_id, case_id,
    event_type, resource_type, resource_id,
    success, metadata
  ) VALUES (
    p_firm_id, p_user_id, p_case_id,
    p_event_type, v_resource_type, v_resource_id,
    v_success, v_stored_metadata
  );
END;
$$;


-- =============================================================================
-- SECTION 9: Re-assert fn_log_security_event privileges
-- =============================================================================

REVOKE EXECUTE
  ON FUNCTION public.fn_log_security_event(UUID, UUID, TEXT, UUID, JSONB)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE
  ON FUNCTION public.fn_log_security_event(UUID, UUID, TEXT, UUID, JSONB)
  TO service_role;


-- =============================================================================
-- SECTION 10: Orphan cleanup — design notes
-- =============================================================================
--
-- Supabase's createSignedUploadUrl may issue a token with a lifetime longer
-- than our 15-minute application intent. An expired application intent MUST NOT
-- be finalizable (enforced in finalize/route.ts) even if the Storage token works.
--
-- Orphan identification:
--   SELECT * FROM public.document_upload_intents
--    WHERE expires_at < now()
--      AND consumed_at IS NULL;
--
-- Cleanup strategy (implemented in lib/documents/orphan-cleanup.ts):
--   For each orphaned intent:
--     1. Check public.documents WHERE id = intent.document_id
--     2. If NO documents row exists → delete Storage object via admin client
--        (the upload may or may not have completed; either way the object is unfinalized)
--     3. If a documents row EXISTS → do NOT touch the Storage object
--        (this should not happen — consumed_at should be set — but never delete a
--        finalized document via cleanup)
--     4. After Storage cleanup: optionally mark expired intent for archival
--        (do not DELETE intent rows — they form part of the audit trail)
--
-- The cleanup function is server-side infrastructure only.
-- No Delete button is exposed in the UI.
-- The idx_upload_intents_expires_at partial index supports these queries.


-- =============================================================================
-- VERIFICATION QUERIES (run after applying)
-- =============================================================================

-- 1. Confirm both tables created with RLS enabled:
-- SELECT relname, relrowsecurity FROM pg_class
--   WHERE relname IN ('documents','document_upload_intents')
--     AND relnamespace = 'public'::regnamespace;

-- 2. Confirm RESTRICTIVE AAL2 policy exists:
-- SELECT policyname, permissive, cmd FROM pg_policies
--   WHERE tablename = 'documents' ORDER BY policyname;
-- Expected: documents_require_aal2 (RESTRICTIVE), documents_select_firm_members (PERMISSIVE)

-- 3. Confirm service_role has SELECT+INSERT only on documents (no UPDATE):
-- SELECT grantee, privilege_type
--   FROM information_schema.role_table_grants
--   WHERE table_schema='public' AND table_name='documents'
--   ORDER BY grantee, privilege_type;

-- 4. Confirm tenant-consistency trigger attached:
-- SELECT tgname, tgtype FROM pg_trigger
--   WHERE tgrelid = 'public.documents'::regclass;

-- 5. Confirm no storage.objects policies for taml-client-documents:
-- SELECT policyname FROM pg_policies
--   WHERE tablename='objects' AND schemaname='storage';

-- 6. Confirm fn_log_security_event EXECUTE: service_role only:
-- SELECT grantee, privilege_type FROM information_schema.routine_privileges
--   WHERE routine_name='fn_log_security_event' AND routine_schema='public';

-- 7. After a test upload: confirm audit_events new_value has no filename/path/hash:
-- SELECT event_type, entity_type, description, new_value
--   FROM public.audit_events WHERE event_type='DOCUMENT_CREATED'
--   ORDER BY created_at DESC LIMIT 3;
