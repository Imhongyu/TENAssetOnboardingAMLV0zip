-- ============================================================
-- MIGRATION 017 — PREVENT DUPLICATE ACTIVE CPI EVIDENCE LINKS
-- ============================================================
--
-- Phase 3C-2 hardening: prevent more than one ACTIVE evidence link
-- for the same (firm, CPI assessment, config item, source record).
--
-- WHAT THIS MIGRATION DOES
-- ─────────────────────────
-- 1. Adds three partial unique indexes on cpi_evidence_links — one per
--    source type — covering only active (removed_at IS NULL) rows.
--
--    Historical soft-deleted rows (removed_at IS NOT NULL) are excluded
--    from all three indexes, so:
--      - The existing removed historical duplicate is NOT affected.
--      - A source may be re-linked after its previous link is removed.
--
-- 2. CREATE OR REPLACE fn_link_cpi_evidence to add an explicit
--    duplicate-active-link check after the advisory lock is acquired
--    and before the INSERT.  The partial unique indexes remain the
--    final concurrency defence against races.
--
-- WHAT THIS MIGRATION DOES NOT CHANGE
-- ─────────────────────────────────────
-- - No other tables, columns, or functions.
-- - No existing data modified.
-- - Function signature, SECURITY DEFINER, SET search_path = '',
--   AAL2, role check, same-firm checks, source validation,
--   exact-one-FK logic, advisory lock structure, audit behavior,
--   audit privacy, grants/revokes, and return value are all preserved.
--
-- DO NOT APPLY until review is complete.
-- ============================================================


-- ============================================================
-- SECTION 1 — Partial unique indexes on cpi_evidence_links
-- ============================================================
-- Each index covers one source type and only active rows.
-- Removed rows (removed_at IS NOT NULL) are invisible to these
-- indexes and can never cause creation or uniqueness failures.

-- 1a. DOCUMENT — unique active link per (firm, assessment, item, document)
CREATE UNIQUE INDEX IF NOT EXISTS uq_cpi_evidence_links_active_document
  ON public.cpi_evidence_links (
    firm_id,
    cpi_assessment_id,
    config_item_id,
    source_document_id
  )
  WHERE removed_at IS NULL
    AND source_type = 'DOCUMENT';

-- 1b. KYC_FACT — unique active link per (firm, assessment, item, kyc fact)
CREATE UNIQUE INDEX IF NOT EXISTS uq_cpi_evidence_links_active_kyc_fact
  ON public.cpi_evidence_links (
    firm_id,
    cpi_assessment_id,
    config_item_id,
    source_kyc_evidence_fact_id
  )
  WHERE removed_at IS NULL
    AND source_type = 'KYC_FACT';

-- 1c. PI_EVIDENCE — unique active link per (firm, assessment, item, PI evidence)
CREATE UNIQUE INDEX IF NOT EXISTS uq_cpi_evidence_links_active_pi_evidence
  ON public.cpi_evidence_links (
    firm_id,
    cpi_assessment_id,
    config_item_id,
    source_pi_financial_evidence_id
  )
  WHERE removed_at IS NULL
    AND source_type = 'PI_EVIDENCE';


-- ============================================================
-- SECTION 2 — fn_link_cpi_evidence (with duplicate-active check)
-- ============================================================
-- Full CREATE OR REPLACE preserving every security control from
-- Migration 015.  The only addition is step 8b — the explicit
-- duplicate-active-link guard added after the advisory lock and
-- after source validation, before the INSERT.

CREATE OR REPLACE FUNCTION public.fn_link_cpi_evidence(
  p_cpi_assessment_id  UUID,
  p_config_item_id     UUID,
  p_source_type        TEXT,    -- 'DOCUMENT' | 'KYC_FACT' | 'PI_EVIDENCE'
  p_source_id          UUID,
  p_link_note          TEXT DEFAULT NULL
)
  RETURNS UUID
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_profile     RECORD;
  v_assessment  RECORD;
  v_config_item RECORD;
  v_new_id      UUID;
  v_doc_id      UUID := NULL;
  v_kyc_id      UUID := NULL;
  v_pi_id       UUID := NULL;
BEGIN
  -- ── 1–3. Auth / AAL2 / Role ───────────────────────────────────────────────
  SELECT p.id, p.firm_id, p.role, p.is_active
    INTO v_profile
    FROM public.profiles p
   WHERE p.id = auth.uid() AND p.is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_link_cpi_evidence: not authenticated or profile inactive';
  END IF;
  IF (SELECT (auth.jwt() -> 'aal')::text) IS DISTINCT FROM '"aal2"' THEN
    RAISE EXCEPTION 'fn_link_cpi_evidence: AAL2 MFA required';
  END IF;
  IF v_profile.role NOT IN ('ADMIN', 'COMPLIANCE_OFFICER') THEN
    RAISE EXCEPTION 'fn_link_cpi_evidence: ADMIN or COMPLIANCE_OFFICER role required';
  END IF;

  -- ── 4. Validate source_type ───────────────────────────────────────────────
  IF p_source_type NOT IN ('DOCUMENT', 'KYC_FACT', 'PI_EVIDENCE') THEN
    RAISE EXCEPTION 'fn_link_cpi_evidence: source_type must be DOCUMENT, KYC_FACT, or PI_EVIDENCE; got ''%''', p_source_type;
  END IF;

  -- ── 5. Fetch assessment ───────────────────────────────────────────────────
  SELECT id, firm_id, case_id, superseded_at
    INTO v_assessment
    FROM public.cpi_assessments
   WHERE id = p_cpi_assessment_id
     AND firm_id = v_profile.firm_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_link_cpi_evidence: assessment not found or belongs to different firm';
  END IF;
  IF v_assessment.superseded_at IS NOT NULL THEN
    RAISE EXCEPTION 'fn_link_cpi_evidence: assessment is superseded; cannot add evidence links';
  END IF;

  -- ── 6. Advisory lock ──────────────────────────────────────────────────────
  -- Single BIGINT lock scoped to (firm, assessment, config item).
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'CPI_EVIDENCE_LINK:' || v_profile.firm_id::text || ':' ||
      p_cpi_assessment_id::text || ':' || p_config_item_id::text,
      0
    )
  );

  -- ── 7. Validate config item ───────────────────────────────────────────────
  SELECT id, firm_id, item_code, area, response_type, is_active
    INTO v_config_item
    FROM public.cpi_readiness_item_config
   WHERE id = p_config_item_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'fn_link_cpi_evidence: config_item_id not found';
  END IF;
  IF v_config_item.firm_id <> v_profile.firm_id THEN
    RAISE EXCEPTION 'fn_link_cpi_evidence: config item belongs to different firm';
  END IF;

  -- ── 8. Validate source exists and belongs to same firm ────────────────────
  CASE p_source_type
    WHEN 'DOCUMENT' THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.documents
         WHERE id = p_source_id AND firm_id = v_profile.firm_id
      ) THEN
        RAISE EXCEPTION 'fn_link_cpi_evidence: DOCUMENT % not found for this firm', p_source_id;
      END IF;
      v_doc_id := p_source_id;

    WHEN 'KYC_FACT' THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.kyc_evidence_facts
         WHERE id = p_source_id AND firm_id = v_profile.firm_id
      ) THEN
        RAISE EXCEPTION 'fn_link_cpi_evidence: KYC_FACT % not found for this firm', p_source_id;
      END IF;
      v_kyc_id := p_source_id;

    WHEN 'PI_EVIDENCE' THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.pi_financial_evidence
         WHERE id = p_source_id AND firm_id = v_profile.firm_id
      ) THEN
        RAISE EXCEPTION 'fn_link_cpi_evidence: PI_EVIDENCE % not found for this firm', p_source_id;
      END IF;
      v_pi_id := p_source_id;
  END CASE;

  -- ── 8b. Duplicate-active-link check ──────────────────────────────────────
  -- After the advisory lock is held: check that this exact source record
  -- is not already actively linked to this assessment item.
  -- Removed historical links (removed_at IS NOT NULL) do NOT block a re-link.
  -- The partial unique indexes (Migration 017) are the final concurrency fence.
  IF EXISTS (
    SELECT 1
      FROM public.cpi_evidence_links
     WHERE firm_id           = v_profile.firm_id
       AND cpi_assessment_id = p_cpi_assessment_id
       AND config_item_id    = p_config_item_id
       AND source_type       = p_source_type
       AND (
             (p_source_type = 'DOCUMENT'     AND source_document_id              = p_source_id)
          OR (p_source_type = 'KYC_FACT'     AND source_kyc_evidence_fact_id     = p_source_id)
          OR (p_source_type = 'PI_EVIDENCE'  AND source_pi_financial_evidence_id  = p_source_id)
         )
       AND removed_at IS NULL
  ) THEN
    RAISE EXCEPTION
      'fn_link_cpi_evidence: this evidence source is already actively linked to this CPI assessment item';
  END IF;

  -- ── 9. Insert link ────────────────────────────────────────────────────────
  INSERT INTO public.cpi_evidence_links (
    firm_id, cpi_assessment_id, config_item_id,
    source_type,
    source_document_id, source_kyc_evidence_fact_id, source_pi_financial_evidence_id,
    link_note, linked_by
  ) VALUES (
    v_profile.firm_id, p_cpi_assessment_id, p_config_item_id,
    p_source_type,
    v_doc_id, v_kyc_id, v_pi_id,
    p_link_note, auth.uid()
  )
  RETURNING id INTO v_new_id;

  -- ── 10. Audit (link_note NOT logged) ──────────────────────────────────────
  -- link_note NOT included per audit privacy policy.
  INSERT INTO public.audit_events (
    firm_id, case_id, user_id, event_type,
    entity_type, entity_id,
    description, new_value
  ) VALUES (
    v_profile.firm_id, v_assessment.case_id, auth.uid(),
    'CPI_EVIDENCE_LINKED',
    'CPI_EVIDENCE_LINK', v_new_id::TEXT,
    'CPI evidence linked to item ' || v_config_item.item_code,
    jsonb_build_object(
      'evidence_link_id',   v_new_id,
      'assessment_id',      p_cpi_assessment_id,
      'config_item_id',     p_config_item_id,
      'item_code',          v_config_item.item_code,
      'source_type',        p_source_type,
      'source_id',          p_source_id
      -- link_note NOT included
    )
  );

  RETURN v_new_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_link_cpi_evidence(UUID, UUID, TEXT, UUID, TEXT)
  FROM PUBLIC, anon, service_role;
GRANT  EXECUTE ON FUNCTION public.fn_link_cpi_evidence(UUID, UUID, TEXT, UUID, TEXT)
  TO authenticated;


-- ============================================================
-- END OF MIGRATION 017
-- ============================================================
-- Summary of changes:
--
--   New partial unique indexes (3):
--     uq_cpi_evidence_links_active_document
--     uq_cpi_evidence_links_active_kyc_fact
--     uq_cpi_evidence_links_active_pi_evidence
--
--   Updated function (1):
--     fn_link_cpi_evidence — step 8b duplicate-active-link check added.
--     All existing security controls, advisory lock, audit behavior,
--     audit privacy, grants/revokes, and return value are unchanged.
--
--   No tables altered.
--   No columns created or dropped.
--   No other functions modified.
--   Compatible with live state: 1 active link + 1 removed historical
--   duplicate (removed rows excluded from all three partial indexes).
--
--   DO NOT APPLY until review is complete.
-- ============================================================
