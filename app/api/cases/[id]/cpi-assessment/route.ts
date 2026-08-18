/**
 * GET /api/cases/[id]/cpi-assessment
 * POST /api/cases/[id]/cpi-assessment
 *
 * GET: Returns all active CPI assessments for a case with readiness evaluation.
 * POST: Creates a new CPI assessment scope (calls fn_create_cpi_assessment).
 *
 * TRUST MODEL
 * ───────────
 * • auth.getUser() → active profile → firm_id → AAL2 → case ownership.
 * • firm_id always from server-verified profile; never browser-supplied.
 * • RLS on all CPI tables is defence-in-depth.
 * • No service-role client used in any CPI route.
 *
 * PERMITTED ROLES
 * ───────────────
 * GET:  ADMIN, COMPLIANCE_OFFICER, RELATIONSHIP_MANAGER, VIEWER
 * POST: ADMIN, COMPLIANCE_OFFICER only
 *
 * REGULATORY BOUNDARY
 * ───────────────────
 * This endpoint returns CPI readiness status only.
 * It does NOT return CPI determination, PI approval, suitability determination,
 * compliance approval, or regulatory sign-off.
 *
 * PRIVACY
 * ───────
 * No biographical fields, response values, scope descriptions, or financial
 * amounts are written to audit events or security events.
 * Evidence link currentness is derived server-side; no raw field values exposed.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient }              from '@/lib/supabase/server';
import { evaluateCpiReadiness, isDecisionMakerInformationComplete } from '@/lib/pi/cpi-evaluator';
import {
  CPI_READINESS_DISCLAIMER,
  type CpiAssessmentListResponse,
  type CpiAssessmentDetail,
  type CpiScopeConfig,
  type CpiAssessment,
  type CpiQuestionnaireVersion,
  type CpiReadinessItemConfig,
  type CpiReadinessResponse,
  type CpiDecisionMaker,
  type CpiEvidenceLink,
  type CpiEvidenceLinkState,
  type CreateCpiAssessmentBody,
} from '@/lib/pi/cpi-types';

const ALL_ROLES    = ['ADMIN', 'COMPLIANCE_OFFICER', 'RELATIONSHIP_MANAGER', 'RESPONSIBLE_OFFICER', 'VIEWER'] as const;
const WRITE_ROLES  = ['ADMIN', 'COMPLIANCE_OFFICER'] as const;

/** Document statuses that count as ACTIVE_CURRENT for CPI evidence linking. */
const CURRENT_DOCUMENT_STATUSES = ['Uploaded', 'Processing', 'Verified'] as const;

// ─── GET ──────────────────────────────────────────────────────────────────────

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: caseId } = await params;
  const supabase = await createClient();

  // ── Auth ──────────────────────────────────────────────────────────────────
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  }

  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('id, firm_id, role, is_active')
    .eq('id', user.id)
    .single();

  if (profileError || !profile?.firm_id || !profile.is_active) {
    return NextResponse.json({ error: 'Profile not found or inactive' }, { status: 403 });
  }

  if (!ALL_ROLES.includes(profile.role as typeof ALL_ROLES[number])) {
    return NextResponse.json({ error: 'Insufficient permissions' }, { status: 403 });
  }

  const { data: aalData, error: aalError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aalError || aalData?.currentLevel !== 'aal2') {
    return NextResponse.json({ error: 'MFA verification required' }, { status: 403 });
  }

  // ── Case ownership ────────────────────────────────────────────────────────
  const { data: caseRow, error: caseError } = await supabase
    .from('cases')
    .select('id, firm_id')
    .eq('id', caseId)
    .eq('firm_id', profile.firm_id)
    .single();

  if (caseError || !caseRow) {
    return NextResponse.json({ error: 'Case not found' }, { status: 404 });
  }

  // ── Fetch active PI classification ───────────────────────────────────────
  // Two-step query: classification row first, then cpi_status from config.
  // Avoids a single embedded join whose schema-cache correctness depends on
  // PostgREST having refreshed after the ALTER TABLE that added cpi_status.
  const { data: piClassRow, error: piClassErr } = await supabase
    .from('pi_case_classifications')
    .select('id, classification_code, classification_config_id')
    .eq('case_id', caseId)
    .eq('firm_id', profile.firm_id)
    .is('superseded_at', null)
    .maybeSingle();

  if (piClassErr) {
    console.error('[cpi-assessment GET] pi_case_classifications query error:', piClassErr);
  }

  let cpiStatus: 'CPI_APPLICABLE' | 'CPI_NOT_APPLICABLE' | 'CPI_MANUAL_MAPPING_REQUIRED' | null = null;
  if (piClassRow?.classification_config_id) {
    const { data: configRow, error: configErr } = await supabase
      .from('pi_classification_config')
      .select('cpi_status')
      .eq('id', piClassRow.classification_config_id)
      .single();
    if (configErr) {
      console.error('[cpi-assessment GET] pi_classification_config cpi_status query error:', configErr);
    }
    cpiStatus = ((configRow as any)?.cpi_status ?? null) as typeof cpiStatus;
  }

  const activeClassificationId = piClassRow?.id ?? null;
  const activeClassificationCode = piClassRow?.classification_code ?? null;

  // ── Fetch available scopes + active CPI assessments (parallel) ────────────
  const [scopesResult, assessmentsResult] = await Promise.all([
    supabase
      .from('cpi_scope_config')
      .select('id, firm_id, scope_code, label, product_scope_description, market_scope_description, sort_order, is_active, created_at')
      .eq('firm_id', profile.firm_id)
      .eq('is_active', true)
      .order('sort_order', { ascending: true }),

    supabase
      .from('cpi_assessments')
      .select('*')
      .eq('case_id', caseId)
      .eq('firm_id', profile.firm_id)
      .is('superseded_at', null)
      .order('created_at', { ascending: true }),
  ]);

  const availableScopes: CpiScopeConfig[] = (scopesResult.data ?? []) as CpiScopeConfig[];
  const activeAssessments: CpiAssessment[] = (assessmentsResult.data ?? []) as CpiAssessment[];

  if (!activeAssessments.length) {
    const response: CpiAssessmentListResponse = {
      case_id: caseId,
      assessed_at: new Date().toISOString(),
      classification_cpi_status: cpiStatus,
      active_pi_classification_id: activeClassificationId,
      active_pi_classification_code: activeClassificationCode,
      available_scopes: availableScopes,
      assessments: [],
      caller_role: profile.role,
      disclaimer: CPI_READINESS_DISCLAIMER,
    };
    return NextResponse.json(response);
  }

  // ── For each active assessment: fetch detail + evaluate readiness ──────────
  const assessmentIds = activeAssessments.map((a) => a.id);

  const [
    versionsResult,
    configItemsResult,
    responsesResult,
    decisionMakersResult,
    evidenceLinksResult,
  ] = await Promise.all([
    // Questionnaire versions for these assessments
    supabase
      .from('cpi_questionnaire_versions')
      .select('*')
      .in('id', activeAssessments.map((a) => a.questionnaire_version_id)),

    // Config items for these assessments' versions
    supabase
      .from('cpi_readiness_item_config')
      .select('*')
      .in('questionnaire_version_id', activeAssessments.map((a) => a.questionnaire_version_id))
      .eq('firm_id', profile.firm_id)
      .eq('is_active', true)
      .order('area', { ascending: true })
      .order('sort_order', { ascending: true }),

    // Active responses for these assessments
    supabase
      .from('cpi_readiness_responses')
      .select('*')
      .in('cpi_assessment_id', assessmentIds)
      .eq('firm_id', profile.firm_id)
      .is('superseded_at', null),

    // Active decision makers
    supabase
      .from('cpi_decision_makers')
      .select('*')
      .in('cpi_assessment_id', assessmentIds)
      .eq('firm_id', profile.firm_id)
      .is('superseded_at', null),

    // Evidence links (all — including removed; UI shows state)
    supabase
      .from('cpi_evidence_links')
      .select('*')
      .in('cpi_assessment_id', assessmentIds)
      .eq('firm_id', profile.firm_id),
  ]);

  const versionsMap = new Map<string, CpiQuestionnaireVersion>();
  for (const v of (versionsResult.data ?? [])) {
    versionsMap.set(v.id, v as CpiQuestionnaireVersion);
  }

  const rawConfigItems = (configItemsResult.data ?? []) as CpiReadinessItemConfig[];
  const rawResponses = (responsesResult.data ?? []) as CpiReadinessResponse[];
  const rawDecisionMakers = (decisionMakersResult.data ?? []) as Omit<CpiDecisionMaker, 'information_complete'>[];
  const rawEvidenceLinks = (evidenceLinksResult.data ?? []);

  // ── Derive evidence link states ───────────────────────────────────────────
  // We need document statuses and KYC/PI evidence currentness.
  // Collect IDs for bulk queries.
  const docIds   = rawEvidenceLinks.filter((l) => l.source_document_id).map((l) => l.source_document_id as string);
  const kycIds   = rawEvidenceLinks.filter((l) => l.source_kyc_evidence_fact_id).map((l) => l.source_kyc_evidence_fact_id as string);
  const piEvidIds = rawEvidenceLinks.filter((l) => l.source_pi_financial_evidence_id).map((l) => l.source_pi_financial_evidence_id as string);

  const [docsResult, kycResult, piEvidResult] = await Promise.all([
    docIds.length > 0
      ? supabase.from('documents').select('id, status').in('id', docIds)
      : Promise.resolve({ data: [], error: null }),
    // For KYC facts: need to determine CURRENT/SUPERSEDED
    // A fact is CURRENT if its source_extraction_id = latest extraction for source_document_id
    kycIds.length > 0
      ? supabase
          .from('kyc_evidence_facts')
          .select('id, source_document_id, source_extraction_id')
          .in('id', kycIds)
      : Promise.resolve({ data: [], error: null }),
    // For PI evidence: same CURRENT/SUPERSEDED pattern
    piEvidIds.length > 0
      ? supabase
          .from('pi_financial_evidence')
          .select('id, source_document_id, source_extraction_id')
          .in('id', piEvidIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  // Build document status map
  const docStatusMap = new Map<string, string>();
  for (const d of (docsResult.data ?? [])) {
    docStatusMap.set(d.id, d.status);
  }

  // For KYC facts and PI evidence: fetch latest extraction IDs per document
  const kycDocIds = [...new Set((kycResult.data ?? []).map((r: any) => r.source_document_id))];
  const piDocIds  = [...new Set((piEvidResult.data ?? []).map((r: any) => r.source_document_id))];
  const allDocIdsForExtraction = [...new Set([...kycDocIds, ...piDocIds])];

  const latestExtractionMap = new Map<string, string>(); // doc_id → latest extraction_id
  if (allDocIdsForExtraction.length > 0) {
    const { data: extractions } = await supabase
      .from('document_extractions')
      .select('id, document_id')
      .in('document_id', allDocIdsForExtraction)
      .order('created_at', { ascending: false });

    // Keep first (latest) per document
    for (const e of (extractions ?? [])) {
      if (!latestExtractionMap.has(e.document_id)) {
        latestExtractionMap.set(e.document_id, e.id);
      }
    }
  }

  // Build KYC fact currentness map
  const kycCurrentMap = new Map<string, boolean>(); // fact_id → is_current
  for (const f of (kycResult.data ?? [])) {
    const latestExtId = latestExtractionMap.get(f.source_document_id);
    kycCurrentMap.set(f.id, latestExtId === f.source_extraction_id);
  }

  // Build PI evidence currentness map
  const piEvidCurrentMap = new Map<string, boolean>();
  for (const e of (piEvidResult.data ?? [])) {
    const latestExtId = latestExtractionMap.get(e.source_document_id);
    piEvidCurrentMap.set(e.id, latestExtId === e.source_extraction_id);
  }

  // Derive link state for each evidence link
  const enrichedLinks: CpiEvidenceLink[] = rawEvidenceLinks.map((link) => {
    let linkState: CpiEvidenceLinkState;

    if (link.removed_at !== null) {
      linkState = 'REMOVED';
    } else if (link.source_document_id) {
      const status = docStatusMap.get(link.source_document_id);
      linkState = status && CURRENT_DOCUMENT_STATUSES.includes(status as typeof CURRENT_DOCUMENT_STATUSES[number])
        ? 'ACTIVE_CURRENT'
        : 'SOURCE_UNAVAILABLE';
    } else if (link.source_kyc_evidence_fact_id) {
      const isCurrent = kycCurrentMap.get(link.source_kyc_evidence_fact_id);
      linkState = isCurrent === true
        ? 'ACTIVE_CURRENT'
        : isCurrent === false
          ? 'ACTIVE_SOURCE_SUPERSEDED'
          : 'SOURCE_UNAVAILABLE';
    } else if (link.source_pi_financial_evidence_id) {
      const isCurrent = piEvidCurrentMap.get(link.source_pi_financial_evidence_id);
      linkState = isCurrent === true
        ? 'ACTIVE_CURRENT'
        : isCurrent === false
          ? 'ACTIVE_SOURCE_SUPERSEDED'
          : 'SOURCE_UNAVAILABLE';
    } else {
      linkState = 'SOURCE_UNAVAILABLE';
    }

    return { ...link, link_state: linkState } as CpiEvidenceLink;
  });

  // ── Enrich decision makers with information_complete ──────────────────────
  const enrichedDecisionMakers: CpiDecisionMaker[] = rawDecisionMakers.map((dm) => ({
    ...(dm as any),
    information_complete: isDecisionMakerInformationComplete(dm as any),
  }));

  // ── Build per-assessment detail ───────────────────────────────────────────
  const assessmentDetails: CpiAssessmentDetail[] = activeAssessments.map((assessment) => {
    const version = versionsMap.get(assessment.questionnaire_version_id)!;
    const items = rawConfigItems.filter(
      (c) => c.questionnaire_version_id === assessment.questionnaire_version_id
    );
    const responses = rawResponses.filter((r) => r.cpi_assessment_id === assessment.id);
    const dms = enrichedDecisionMakers.filter((dm) => dm.cpi_assessment_id === assessment.id);
    const links = enrichedLinks.filter((l) => l.cpi_assessment_id === assessment.id);

    const readiness = evaluateCpiReadiness({
      assessment,
      configItems: items,
      activeResponses: responses,
      activeDecisionMakers: dms,
      evidenceLinks: links,
      classificationCpiStatus: cpiStatus ?? 'CPI_NOT_APPLICABLE',
    });

    return {
      assessment,
      questionnaire_version: version,
      config_items: items,
      active_responses: responses,
      active_decision_makers: dms,
      evidence_links: links,
      readiness,
    };
  });

  const response: CpiAssessmentListResponse = {
    case_id: caseId,
    assessed_at: new Date().toISOString(),
    classification_cpi_status: cpiStatus,
    active_pi_classification_id: activeClassificationId,
    active_pi_classification_code: activeClassificationCode,
    available_scopes: availableScopes,
    assessments: assessmentDetails,
    caller_role: profile.role,
    disclaimer: CPI_READINESS_DISCLAIMER,
  };

  return NextResponse.json(response);
}

// ─── POST ─────────────────────────────────────────────────────────────────────

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: caseId } = await params;
  const supabase = await createClient();

  // ── Auth ──────────────────────────────────────────────────────────────────
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  }

  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('id, firm_id, role, is_active')
    .eq('id', user.id)
    .single();

  if (profileError || !profile?.firm_id || !profile.is_active) {
    return NextResponse.json({ error: 'Profile not found or inactive' }, { status: 403 });
  }

  if (!WRITE_ROLES.includes(profile.role as typeof WRITE_ROLES[number])) {
    return NextResponse.json(
      { error: 'Insufficient permissions — ADMIN or COMPLIANCE_OFFICER required' },
      { status: 403 },
    );
  }

  const { data: aalData, error: aalError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aalError || aalData?.currentLevel !== 'aal2') {
    return NextResponse.json({ error: 'MFA verification required' }, { status: 403 });
  }

  const { data: caseRow, error: caseError } = await supabase
    .from('cases')
    .select('id, firm_id')
    .eq('id', caseId)
    .eq('firm_id', profile.firm_id)
    .single();

  if (caseError || !caseRow) {
    return NextResponse.json({ error: 'Case not found' }, { status: 404 });
  }

  // ── Parse body ────────────────────────────────────────────────────────────
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const { pi_case_classification_id, cpi_scope_config_id, effective_date, review_date } =
    body as Record<string, unknown>;

  if (typeof pi_case_classification_id !== 'string' || !pi_case_classification_id.trim()) {
    return NextResponse.json({ error: 'pi_case_classification_id is required' }, { status: 400 });
  }
  if (typeof cpi_scope_config_id !== 'string' || !cpi_scope_config_id.trim()) {
    return NextResponse.json({ error: 'cpi_scope_config_id is required' }, { status: 400 });
  }
  if (typeof effective_date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(effective_date)) {
    return NextResponse.json({ error: 'effective_date is required in YYYY-MM-DD format' }, { status: 400 });
  }
  if (review_date !== undefined && review_date !== null &&
      (typeof review_date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(review_date))) {
    return NextResponse.json({ error: 'review_date must be YYYY-MM-DD or omitted' }, { status: 400 });
  }

  // ── Call RPC ──────────────────────────────────────────────────────────────
  const { data: rpcData, error: rpcError } = await supabase.rpc(
    'fn_create_cpi_assessment',
    {
      p_case_id:                   caseId,
      p_pi_case_classification_id: pi_case_classification_id.trim(),
      p_cpi_scope_config_id:       cpi_scope_config_id.trim(),
      p_effective_date:            effective_date,
      p_review_date:               typeof review_date === 'string' ? review_date : null,
    },
  );

  if (rpcError) {
    return NextResponse.json({ error: rpcError.message ?? 'CPI assessment creation failed' }, { status: 400 });
  }

  return NextResponse.json({
    success: true,
    case_id: caseId,
    cpi_assessment_id: rpcData,
  });
}
