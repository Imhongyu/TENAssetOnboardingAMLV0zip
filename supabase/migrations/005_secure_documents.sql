-- =============================================================================
-- TEN Asset AML Workbench — V1 Phase 2 — Secure Document Storage Foundation
-- Run this in Supabase SQL Editor (Settings → SQL Editor → New query)
--
-- ⚠  DO NOT apply automatically. Review fully before execution.
-- =============================================================================
--
-- WHAT THIS MIGRATION DOES
-- ────────────────────────
-- 1. Creates public.documents — metadata table for uploaded case documents
-- 2. Enables RLS on public.documents with firm-scoped policies
-- 3. Creates fn_audit_document_created() trigger function + trigger
--    to write DOCUMENT_CREATED to public.audit_events on INSERT
-- 4. Extends public.fn_log_security_event() whitelist with four document events
-- 5. Adds storage.objects RLS policies for the taml-client-documents bucket
--
-- STORAGE BUCKET
-- ──────────────
-- The taml-client-documents bucket must be created MANUALLY in the Supabase
-- dashboard before running this migration. See manual steps at the bottom.
-- This migration creates the RLS policies for that bucket but cannot create
-- the bucket itself via SQL.
--
-- TRUST MODEL (unchanged from Phase 1)
-- ─────────────────────────────────────
-- • All document operations require AAL2, enforced in server API routes
-- • Signed upload URLs generated server-side after full validation
-- • No browser-supplied firm_id, storage path, or resource_id trusted
-- • fn_log_security_event callable only by service_role (EXECUTE GRANT unchanged)
-- • No direct browser writes to public.documents or public.security_events
-- =============================================================================


-- ── 1. public.documents — document metadata table ────────────────────────────

CREATE TABLE IF NOT EXISTS public.documents (
  id                 UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  firm_id            UUID        NOT NULL REFERENCES public.firms(id),
  case_id            UUID        NOT NULL REFERENCES public.cases(id),
  uploaded_by        UUID        NOT NULL REFERENCES public.profiles(id),
  document_type      TEXT        NOT NULL,
  original_filename  TEXT        NOT NULL,
  storage_bucket     TEXT        NOT NULL DEFAULT 'taml-client-documents',
  storage_path       TEXT        NOT NULL UNIQUE,
  mime_type          TEXT        NOT NULL,
  file_size_bytes    BIGINT      NOT NULL,
  sha256             TEXT,
  status             TEXT        NOT NULL DEFAULT 'Uploaded',
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Validate document_type at the database level
ALTER TABLE public.documents
  ADD CONSTRAINT documents_type_check CHECK (document_type IN (
    'Identity Document',
    'Address Proof',
    'Bank Statement',
    'Portfolio Statement',
    'Corporate Document',
    'Source of Wealth',
    'Source of Funds',
    'Subscription Document',
    'Other'
  ));

-- Validate mime_type at the database level (belt-and-suspenders: API also validates)
ALTER TABLE public.documents
  ADD CONSTRAINT documents_mime_check CHECK (mime_type IN (
    'application/pdf',
    'image/jpeg',
    'image/png'
  ));

-- Validate file size: reject zero-byte and files over 10 MB
ALTER TABLE public.documents
  ADD CONSTRAINT documents_size_check CHECK (
    file_size_bytes > 0 AND file_size_bytes <= 10485760
  );

-- Validate status values
ALTER TABLE public.documents
  ADD CONSTRAINT documents_status_check CHECK (status IN (
    'Uploaded', 'Processing', 'Verified', 'Rejected'
  ));

-- Performance indexes
CREATE INDEX IF NOT EXISTS idx_documents_case_id    ON public.documents(case_id);
CREATE INDEX IF NOT EXISTS idx_documents_firm_id    ON public.documents(firm_id);
CREATE INDEX IF NOT EXISTS idx_documents_uploaded_by ON public.documents(uploaded_by);
CREATE INDEX IF NOT EXISTS idx_documents_created_at  ON public.documents(created_at DESC);

-- Auto-update updated_at
CREATE OR REPLACE FUNCTION public.fn_update_documents_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_documents_updated_at
  BEFORE UPDATE ON public.documents
  FOR EACH ROW EXECUTE FUNCTION public.fn_update_documents_updated_at();


-- ── 2. RLS on public.documents ────────────────────────────────────────────────

ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;

-- SELECT: ADMIN, COMPLIANCE_OFFICER, RELATIONSHIP_MANAGER, VIEWER
-- may read documents belonging to their own active firm
CREATE POLICY "documents_select_firm_members"
  ON public.documents
  FOR SELECT
  TO authenticated
  USING (
    firm_id = (
      SELECT p.firm_id
        FROM public.profiles p
       WHERE p.id = auth.uid()
         AND p.is_active = TRUE
       LIMIT 1
    )
  );

-- INSERT: ADMIN, COMPLIANCE_OFFICER, RELATIONSHIP_MANAGER only
-- (VIEWER is read-only; the role check happens here and in the API route)
CREATE POLICY "documents_insert_non_viewer"
  ON public.documents
  FOR INSERT
  TO authenticated
  WITH CHECK (
    firm_id = (
      SELECT p.firm_id
        FROM public.profiles p
       WHERE p.id = auth.uid()
         AND p.is_active = TRUE
         AND p.role IN ('ADMIN', 'COMPLIANCE_OFFICER', 'RELATIONSHIP_MANAGER')
       LIMIT 1
    )
    AND uploaded_by = auth.uid()
  );

-- No UPDATE or DELETE policies in Phase 2.
-- Documents are immutable once uploaded (regulatory records).


-- ── 3. Business audit trigger for documents ───────────────────────────────────
-- Writes DOCUMENT_CREATED to public.audit_events after INSERT on public.documents.
-- Runs as SECURITY DEFINER so it can INSERT into audit_events regardless of RLS.
-- Does NOT modify or replace the existing fn_audit_case_changes trigger.

CREATE OR REPLACE FUNCTION public.fn_audit_document_created()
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
    'document',
    NEW.id::TEXT,
    'Document uploaded: ' || NEW.document_type || ' — ' || NEW.original_filename,
    NULL,
    jsonb_build_object(
      'document_type',    NEW.document_type,
      'original_filename', NEW.original_filename,
      'mime_type',        NEW.mime_type,
      'file_size_bytes',  NEW.file_size_bytes,
      'status',           NEW.status
      -- NOTE: storage_path and sha256 are intentionally excluded from the
      -- immutable audit log. Storage path is retrievable from public.documents.
    )
  );
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_audit_document_created
  AFTER INSERT ON public.documents
  FOR EACH ROW EXECUTE FUNCTION public.fn_audit_document_created();


-- ── 4. Extend fn_log_security_event with document event types ─────────────────
-- Full CREATE OR REPLACE — includes all Phase 1 event types plus four new ones.
-- Signature is unchanged (same 5 parameters). EXECUTE GRANT to service_role
-- from migration 003 remains in effect for the same signature.
--
-- New events:
--   DOCUMENT_UPLOADED        — document successfully stored
--   DOCUMENT_VIEWED          — signed preview URL generated
--   DOCUMENT_DOWNLOADED      — signed download URL generated
--   DOCUMENT_UPLOAD_REJECTED — upload rejected (MIME/size/auth failure)
--
-- For document events, document_id is passed in p_metadata->>'document_id'.
-- resource_id is set to document_id when present, otherwise case_id::TEXT.

CREATE OR REPLACE FUNCTION public.fn_log_security_event(
  p_user_id        UUID,
  p_firm_id        UUID,
  p_event_type     TEXT,
  p_case_id        UUID    DEFAULT NULL,
  p_metadata       JSONB   DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_allowed_types TEXT[] := ARRAY[
    -- Auth events (Phase 1)
    'PRIMARY_AUTH_SUCCESS',
    'LOGIN_SUCCESS',
    'MFA_ENROLLED',
    'MFA_VERIFIED',
    'MFA_FAILURE',
    'LOGOUT',
    'CASE_VIEWED',
    'PERMISSION_DENIED',
    'SESSION_EXPIRED',
    -- Document events (Phase 2)
    'DOCUMENT_UPLOADED',
    'DOCUMENT_VIEWED',
    'DOCUMENT_DOWNLOADED',
    'DOCUMENT_UPLOAD_REJECTED'
  ];
  v_profile_active BOOLEAN;
  v_profile_firm   UUID;
  v_resource_type  TEXT;
  v_success        BOOLEAN;
  v_resource_id    TEXT;
BEGIN
  -- ── Whitelist check (NULL-safe) ────────────────────────────────────────────
  IF p_event_type IS NULL OR NOT (p_event_type = ANY(v_allowed_types)) THEN
    RAISE EXCEPTION
      'fn_log_security_event: unsupported event_type ''%''', p_event_type;
  END IF;

  -- ── Identity validation ────────────────────────────────────────────────────
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION
      'fn_log_security_event: p_user_id is required; anonymous events are not supported';
  END IF;

  IF p_firm_id IS NULL THEN
    RAISE EXCEPTION
      'fn_log_security_event: p_firm_id is required; events without a firm are not supported';
  END IF;

  -- ── Active profile check ───────────────────────────────────────────────────
  SELECT is_active, firm_id
    INTO v_profile_active, v_profile_firm
    FROM public.profiles
    WHERE id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION
      'fn_log_security_event: no profile found for user_id %', p_user_id;
  END IF;

  IF v_profile_active IS NOT TRUE THEN
    RAISE EXCEPTION
      'fn_log_security_event: profile for user_id % is inactive', p_user_id;
  END IF;

  IF v_profile_firm IS DISTINCT FROM p_firm_id THEN
    RAISE EXCEPTION
      'fn_log_security_event: firm_id mismatch for user_id %', p_user_id;
  END IF;

  -- ── Event-specific constraints ─────────────────────────────────────────────
  CASE p_event_type

    WHEN 'CASE_VIEWED' THEN
      IF p_case_id IS NULL THEN
        RAISE EXCEPTION 'fn_log_security_event: CASE_VIEWED requires p_case_id';
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM public.cases WHERE id = p_case_id AND firm_id = p_firm_id
      ) THEN
        RAISE EXCEPTION
          'fn_log_security_event: case_id % does not belong to firm %', p_case_id, p_firm_id;
      END IF;
      v_resource_type := 'CASE';
      v_resource_id   := p_case_id::TEXT;
      v_success       := TRUE;

    WHEN 'MFA_VERIFIED' THEN
      IF p_case_id IS NOT NULL THEN
        RAISE EXCEPTION 'fn_log_security_event: MFA_VERIFIED must not include a case_id';
      END IF;
      v_resource_type := 'AUTH';
      v_resource_id   := NULL;
      v_success       := TRUE;

    WHEN 'MFA_FAILURE' THEN
      v_resource_type := 'AUTH';
      v_resource_id   := NULL;
      v_success       := FALSE;

    WHEN 'MFA_ENROLLED' THEN
      v_resource_type := 'AUTH';
      v_resource_id   := NULL;
      v_success       := TRUE;

    WHEN 'PRIMARY_AUTH_SUCCESS' THEN
      IF p_case_id IS NOT NULL THEN
        RAISE EXCEPTION 'fn_log_security_event: PRIMARY_AUTH_SUCCESS must not include a case_id';
      END IF;
      v_resource_type := 'AUTH';
      v_resource_id   := NULL;
      v_success       := TRUE;

    WHEN 'LOGIN_SUCCESS' THEN
      IF p_case_id IS NOT NULL THEN
        RAISE EXCEPTION 'fn_log_security_event: LOGIN_SUCCESS must not include a case_id';
      END IF;
      v_resource_type := 'AUTH';
      v_resource_id   := NULL;
      v_success       := TRUE;

    WHEN 'LOGOUT' THEN
      IF p_case_id IS NOT NULL THEN
        RAISE EXCEPTION 'fn_log_security_event: LOGOUT must not include a case_id';
      END IF;
      v_resource_type := 'AUTH';
      v_resource_id   := NULL;
      v_success       := TRUE;

    WHEN 'PERMISSION_DENIED' THEN
      v_resource_type := 'AUTH';
      v_resource_id   := NULL;
      v_success       := FALSE;

    WHEN 'SESSION_EXPIRED' THEN
      v_resource_type := 'AUTH';
      v_resource_id   := NULL;
      v_success       := FALSE;

    -- ── Document events (Phase 2) ──────────────────────────────────────────

    WHEN 'DOCUMENT_UPLOADED' THEN
      IF p_case_id IS NULL THEN
        RAISE EXCEPTION 'fn_log_security_event: DOCUMENT_UPLOADED requires p_case_id';
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM public.cases WHERE id = p_case_id AND firm_id = p_firm_id
      ) THEN
        RAISE EXCEPTION
          'fn_log_security_event: case_id % does not belong to firm %', p_case_id, p_firm_id;
      END IF;
      v_resource_type := 'DOCUMENT';
      -- document_id is in p_metadata->>'document_id' when supplied by the logger
      v_resource_id   := COALESCE(p_metadata->>'document_id', p_case_id::TEXT);
      v_success       := TRUE;

    WHEN 'DOCUMENT_VIEWED' THEN
      IF p_case_id IS NULL THEN
        RAISE EXCEPTION 'fn_log_security_event: DOCUMENT_VIEWED requires p_case_id';
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM public.cases WHERE id = p_case_id AND firm_id = p_firm_id
      ) THEN
        RAISE EXCEPTION
          'fn_log_security_event: case_id % does not belong to firm %', p_case_id, p_firm_id;
      END IF;
      v_resource_type := 'DOCUMENT';
      v_resource_id   := COALESCE(p_metadata->>'document_id', p_case_id::TEXT);
      v_success       := TRUE;

    WHEN 'DOCUMENT_DOWNLOADED' THEN
      IF p_case_id IS NULL THEN
        RAISE EXCEPTION 'fn_log_security_event: DOCUMENT_DOWNLOADED requires p_case_id';
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM public.cases WHERE id = p_case_id AND firm_id = p_firm_id
      ) THEN
        RAISE EXCEPTION
          'fn_log_security_event: case_id % does not belong to firm %', p_case_id, p_firm_id;
      END IF;
      v_resource_type := 'DOCUMENT';
      v_resource_id   := COALESCE(p_metadata->>'document_id', p_case_id::TEXT);
      v_success       := TRUE;

    WHEN 'DOCUMENT_UPLOAD_REJECTED' THEN
      IF p_case_id IS NULL THEN
        RAISE EXCEPTION 'fn_log_security_event: DOCUMENT_UPLOAD_REJECTED requires p_case_id';
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM public.cases WHERE id = p_case_id AND firm_id = p_firm_id
      ) THEN
        RAISE EXCEPTION
          'fn_log_security_event: case_id % does not belong to firm %', p_case_id, p_firm_id;
      END IF;
      v_resource_type := 'DOCUMENT';
      v_resource_id   := COALESCE(p_metadata->>'document_id', p_case_id::TEXT);
      v_success       := FALSE;

    ELSE
      RAISE EXCEPTION
        'fn_log_security_event: unhandled event_type ''%''', p_event_type;

  END CASE;

  -- ── Insert the security event ──────────────────────────────────────────────
  INSERT INTO public.security_events (
    firm_id,
    user_id,
    case_id,
    event_type,
    resource_type,
    resource_id,
    success,
    metadata
  ) VALUES (
    p_firm_id,
    p_user_id,
    p_case_id,
    p_event_type,
    v_resource_type,
    v_resource_id,
    v_success,
    p_metadata
  );
END;
$$;

-- Re-confirm GRANT to service_role (CREATE OR REPLACE preserves existing grants
-- for the same signature, but this makes the intent explicit and auditable).
-- REVOKE from non-superuser roles is already in effect from migration 003.
GRANT EXECUTE
  ON FUNCTION public.fn_log_security_event(UUID, UUID, TEXT, UUID, JSONB)
  TO service_role;


-- ── 5. Storage RLS policies for taml-client-documents ─────────────────────────
-- Defense-in-depth policies for any direct SDK access.
-- Primary enforcement is in the API routes (auth + AAL2 + firm + case checks).
--
-- Path structure: {firm_id}/{case_id}/{document_id}/{sanitized_filename}
-- split_part(name, '/', 1) = firm_id
-- split_part(name, '/', 2) = case_id

-- SELECT: authenticated firm members may read objects in their firm's prefix
CREATE POLICY "taml_documents_select_firm"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'taml-client-documents'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
       WHERE p.id = auth.uid()
         AND p.is_active = TRUE
         AND p.firm_id::TEXT = split_part(name, '/', 1)
    )
  );

-- INSERT: authenticated non-VIEWER firm members may upload to their firm prefix
-- (signed URLs from the admin client bypass RLS; this policy applies to any
-- direct authenticated SDK upload — an additional safeguard only)
CREATE POLICY "taml_documents_insert_firm"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'taml-client-documents'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
       WHERE p.id = auth.uid()
         AND p.is_active = TRUE
         AND p.role IN ('ADMIN', 'COMPLIANCE_OFFICER', 'RELATIONSHIP_MANAGER')
         AND p.firm_id::TEXT = split_part(name, '/', 1)
    )
  );

-- No UPDATE, DELETE, or TRUNCATE policies for Phase 2.


-- =============================================================================
-- MANUAL SUPABASE STORAGE STEPS (cannot be done via SQL)
-- =============================================================================
-- Before running this migration, complete these steps in the Supabase dashboard:
--
-- 1. Go to Storage → New bucket
-- 2. Name: taml-client-documents
-- 3. Public bucket: OFF (private)
-- 4. File size limit: 10485760 (10 MB)
-- 5. Allowed MIME types:
--      application/pdf
--      image/jpeg
--      image/png
-- 6. Click Create bucket
--
-- After creating the bucket, run this migration.
-- The storage.objects RLS policies above will apply to the new bucket.
-- =============================================================================


-- =============================================================================
-- VERIFICATION QUERIES
-- Run after applying this migration.
-- =============================================================================

-- 1. Confirm documents table exists with RLS enabled:
-- SELECT relname, relrowsecurity FROM pg_class
--   WHERE relname = 'documents' AND relnamespace = 'public'::regnamespace;

-- 2. Confirm document RLS policies:
-- SELECT policyname, cmd, roles FROM pg_policies
--   WHERE tablename = 'documents';

-- 3. Confirm audit trigger exists:
-- SELECT tgname, tgenabled FROM pg_trigger
--   WHERE tgrelid = 'public.documents'::regclass;

-- 4. Confirm fn_log_security_event has new event types (spot-check):
-- SELECT prosrc FROM pg_proc
--   WHERE proname = 'fn_log_security_event'
--     AND pronamespace = 'public'::regnamespace;
-- Look for 'DOCUMENT_UPLOADED' in the source.

-- 5. Confirm storage RLS policies:
-- SELECT policyname, cmd FROM pg_policies
--   WHERE tablename = 'objects' AND schemaname = 'storage';
