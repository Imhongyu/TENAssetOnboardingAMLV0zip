/**
 * GET /api/cases/[id]/pi-assessment
 *
 * Returns the PI financial evidence assessment for a case:
 * — PI case classification (if set)
 * — All financial evidence facts with CURRENT/SUPERSEDED state
 * — Active eligibility assessments and FX conversions
 * — Monetary threshold evaluation result (pure deterministic)
 * — Firm policy configuration
 *
 * TRUST MODEL
 * ───────────
 * • auth.getUser() → active profile → firm_id → AAL2 → case ownership.
 * • firm_id always from server-verified profile, never browser-supplied.
 * • RLS on all PI tables is defence-in-depth.
 *
 * PERMITTED ROLES
 * ───────────────
 * ADMIN, COMPLIANCE_OFFICER, RELATIONSHIP_MANAGER, VIEWER (read-only).
 *
 * REGULATORY BOUNDARY
 * ───────────────────
 * This endpoint returns financial evidence and monetary threshold calculations.
 * It does NOT return PI approval, PI qualification, CPI assessment, suitability
 * determination, compliance approval, or regulatory sign-off.
 *
 * PRIVACY
 * ───────
 * No financial amounts are written to audit events or security events.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient }              from '@/lib/supabase/server';
import { evaluatePiMonetary }        from '@/lib/pi/monetary';
import {
  PI_ASSESSMENT_DISCLAIMER,
  type PiAssessmentResponse,
  type PiFinancialEvidence,
  type PiEvidencePolicy,
  type PiThreshold,
  type PiEligibilityAssessment,
  type PiFxConversion,
  type PiCaseClassification,
  type PiClassificationCode,
  type PiClassificationOption,
  type PiTier,
  type PiMetricType,
}                                    from '@/lib/pi/types';

const PERMITTED_ROLES = [
  'ADMIN', 'COMPLIANCE_OFFICER', 'RELATIONSHIP_MANAGER', 'RESPONSIBLE_OFFICER', 'VIEWER',
] as const;

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: caseId } = await params;

  // ── 1. Auth ────────────────────────────────────────────────────────────────
  const supabase = await createClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  }

  // ── 2. Profile ─────────────────────────────────────────────────────────────
  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('id, firm_id, role, is_active')
    .eq('id', user.id)
    .single();

  if (profileError || !profile?.firm_id || !profile.is_active) {
    return NextResponse.json({ error: 'Profile not found or inactive' }, { status: 403 });
  }

  // ── 3. Role ────────────────────────────────────────────────────────────────
  if (!PERMITTED_ROLES.includes(profile.role as typeof PERMITTED_ROLES[number])) {
    return NextResponse.json({ error: 'Insufficient permissions' }, { status: 403 });
  }

  // ── 4. AAL2 ───────────────────────────────────────────────────────────────
  const { data: aalData, error: aalError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aalError || aalData?.currentLevel !== 'aal2') {
    return NextResponse.json({ error: 'MFA verification required' }, { status: 403 });
  }

  // ── 5. Case belongs to firm ────────────────────────────────────────────────
  const { data: caseRow, error: caseError } = await supabase
    .from('cases')
    .select('id, firm_id')
    .eq('id', caseId)
    .eq('firm_id', profile.firm_id)
    .single();

  if (caseError || !caseRow) {
    return NextResponse.json({ error: 'Case not found' }, { status: 404 });
  }

  // ── 6. Fetch PI data (parallel queries) ───────────────────────────────────
  const [
    classificationResult,
    thresholdConfigResult,
    policyConfigResult,
    evidenceResult,
    eligibilityResult,
    fxResult,
    latestExtractionsResult,
    classificationConfigResult,
  ] = await Promise.all([
    // Active PI classification for this case
    supabase
      .from('pi_case_classifications')
      .select(`
        id, classification_code, selected_by, selected_at, note,
        pi_classification_config!inner(label, pi_tier)
      `)
      .eq('case_id', caseId)
      .eq('firm_id', profile.firm_id)
      .is('superseded_at', null)
      .maybeSingle(),

    // Active firm threshold configuration (joined to regulatory baseline)
    supabase
      .from('pi_threshold_config')
      .select(`
        id, firm_threshold_hkd, is_active,
        pi_regulatory_baselines!inner(client_tier, test_route, threshold_hkd)
      `)
      .eq('firm_id', profile.firm_id)
      .eq('is_active', true),

    // Active firm evidence policy
    supabase
      .from('pi_evidence_policy_config')
      .select('policy_code, policy_value_months, policy_value_boolean, policy_mode')
      .eq('firm_id', profile.firm_id)
      .eq('is_active', true),

    // All PI financial evidence for this case
    supabase
      .from('pi_financial_evidence')
      .select(`
        id, firm_id, case_id, metric_type,
        original_amount, original_currency, as_of_date,
        source_document_id, source_extraction_id,
        source_amount_field_id, source_currency_field_id, source_date_field_id,
        created_at
      `)
      .eq('case_id', caseId)
      .eq('firm_id', profile.firm_id)
      .order('created_at', { ascending: false }),

    // Active eligibility assessments for this case's evidence
    supabase
      .from('pi_eligibility_assessments')
      .select(`
        id, firm_id, pi_financial_evidence_id,
        is_qualifying, eligibility_basis,
        assessed_by, assessed_at
      `)
      .eq('firm_id', profile.firm_id)
      .is('superseded_at', null),

    // Active FX conversions for this case's evidence
    supabase
      .from('pi_fx_conversions')
      .select(`
        id, firm_id, pi_financial_evidence_id,
        hkd_equivalent, fx_rate, fx_rate_source, fx_rate_date,
        converted_by, converted_at
      `)
      .eq('firm_id', profile.firm_id)
      .is('superseded_at', null),

    // Latest extraction ID per document (for CURRENT/SUPERSEDED derivation)
    // Uses a subquery pattern: fetch documents for this case, then extractions
    supabase
      .from('document_extractions')
      .select('id, document_id, version')
      .in(
        'document_id',
        // Nested select: document IDs for this case
        (await supabase
          .from('documents')
          .select('id')
          .eq('case_id', caseId)
          .eq('firm_id', profile.firm_id)
        ).data?.map((d: { id: string }) => d.id) ?? [],
      )
      .order('version', { ascending: false }),

    // Selectable classifications for this firm (UNDETERMINED excluded) — for UI selector
    supabase
      .from('pi_classification_config')
      .select('classification_code, label, pi_tier')
      .eq('firm_id', profile.firm_id)
      .eq('is_active', true)
      .neq('classification_code', 'UNDETERMINED')
      .order('label', { ascending: true }),
  ]);

  // ── 7. Derive CURRENT/SUPERSEDED for each evidence fact ───────────────────
  // A fact is CURRENT iff its source_extraction_id is the latest extraction
  // (highest version) for its source_document_id. Fail-closed: if a newer
  // extraction exists with no complete PI triplet, evidence is SUPERSEDED.
  const latestExtractionPerDocument = new Map<string, string>();
  for (const ext of (latestExtractionsResult.data ?? [])) {
    if (!latestExtractionPerDocument.has(ext.document_id)) {
      // data is ordered version DESC, so first seen = latest
      latestExtractionPerDocument.set(ext.document_id, ext.id);
    }
  }

  const rawEvidence = evidenceResult.data ?? [];
  const financialEvidence: PiFinancialEvidence[] = rawEvidence.map((ev) => ({
    id:                     ev.id,
    firm_id:                ev.firm_id,
    case_id:                ev.case_id,
    metric_type:            ev.metric_type as PiMetricType,
    original_amount:        Number(ev.original_amount),
    original_currency:      ev.original_currency,
    as_of_date:             ev.as_of_date,
    source_document_id:     ev.source_document_id,
    source_extraction_id:   ev.source_extraction_id,
    source_amount_field_id:   ev.source_amount_field_id,
    source_currency_field_id: ev.source_currency_field_id,
    source_date_field_id:     ev.source_date_field_id,
    created_at:             ev.created_at,
    evidence_state:
      latestExtractionPerDocument.get(ev.source_document_id) === ev.source_extraction_id
        ? 'CURRENT'
        : 'SUPERSEDED',
  }));

  // ── 8. Build eligibility and FX lookup maps ────────────────────────────────
  const evidenceIds = new Set(financialEvidence.map((e) => e.id));

  const eligibilityMap: Record<string, PiEligibilityAssessment> = {};
  for (const ea of (eligibilityResult.data ?? [])) {
    if (evidenceIds.has(ea.pi_financial_evidence_id)) {
      eligibilityMap[ea.pi_financial_evidence_id] = {
        id:                      ea.id,
        firm_id:                 ea.firm_id,
        pi_financial_evidence_id: ea.pi_financial_evidence_id,
        is_qualifying:           ea.is_qualifying,
        eligibility_basis:       ea.eligibility_basis,
        assessed_by:             ea.assessed_by,
        assessed_at:             ea.assessed_at,
      };
    }
  }

  const fxMap: Record<string, PiFxConversion> = {};
  for (const fx of (fxResult.data ?? [])) {
    if (evidenceIds.has(fx.pi_financial_evidence_id)) {
      fxMap[fx.pi_financial_evidence_id] = {
        id:                      fx.id,
        firm_id:                 fx.firm_id,
        pi_financial_evidence_id: fx.pi_financial_evidence_id,
        hkd_equivalent:          Number(fx.hkd_equivalent),
        fx_rate:                 Number(fx.fx_rate),
        fx_rate_source:          fx.fx_rate_source,
        fx_rate_date:            fx.fx_rate_date,
        converted_by:            fx.converted_by,
        converted_at:            fx.converted_at,
      };
    }
  }

  // ── 9. Build thresholds ───────────────────────────────────────────────────
  const thresholds: PiThreshold[] = (thresholdConfigResult.data ?? []).map((tc) => {
    const baseline = (tc as unknown as {
      pi_regulatory_baselines: { client_tier: string; test_route: string; threshold_hkd: number }
    }).pi_regulatory_baselines;
    return {
      client_tier:   baseline.client_tier as 'INDIVIDUAL' | 'CORPORATE',
      test_route:    baseline.test_route  as 'PORTFOLIO' | 'TOTAL_ASSETS',
      threshold_hkd: Number(tc.firm_threshold_hkd),
    };
  });

  // ── 10. Build firm policy ─────────────────────────────────────────────────
  const policyRows = policyConfigResult.data ?? [];
  const agePolicy = policyRows.find((p) => p.policy_code === 'MAX_EVIDENCE_AGE');
  const monthPolicy = policyRows.find((p) => p.policy_code === 'MULTI_STATEMENT_CALENDAR_MONTH');

  const policy: PiEvidencePolicy = {
    max_evidence_age_months:         agePolicy?.policy_value_months   ?? 6,
    max_evidence_age_mode:           'ROLLING_CALENDAR_MONTHS',
    multi_statement_same_calendar_month: monthPolicy?.policy_value_boolean ?? true,
  };

  // ── 11. Build classification ───────────────────────────────────────────────
  let classification: PiCaseClassification | null = null;
  if (classificationResult.data) {
    const cr = classificationResult.data as unknown as {
      id: string;
      classification_code: string;
      selected_by: string;
      selected_at: string;
      note: string | null;
      pi_classification_config: { label: string; pi_tier: string };
    };
    classification = {
      id:                  cr.id,
      classification_code: cr.classification_code as PiClassificationCode,
      label:               cr.pi_classification_config.label,
      pi_tier:             cr.pi_classification_config.pi_tier as 'INDIVIDUAL' | 'CORPORATE' | 'INSTITUTIONAL',
      selected_by:         cr.selected_by,
      selected_at:         cr.selected_at,
      note:                cr.note,
    };
  }

  // ── 12. Server-side assessment date (UTC) ─────────────────────────────────
  const now = new Date();
  const assessmentDate = [
    now.getUTCFullYear(),
    String(now.getUTCMonth() + 1).padStart(2, '0'),
    String(now.getUTCDate()).padStart(2, '0'),
  ].join('-');

  // ── 13. Run pure evaluator ────────────────────────────────────────────────
  const monetaryResult = evaluatePiMonetary({
    classification,
    allEvidence: financialEvidence,
    eligibilityAssessments: eligibilityMap,
    fxConversions: fxMap,
    thresholds,
    policy,
    assessmentDate,
  });

  // ── 14. Build available classifications list ──────────────────────────────
  const availableClassifications: PiClassificationOption[] =
    (classificationConfigResult.data ?? []).map((c) => ({
      classification_code: c.classification_code as PiClassificationCode,
      label:               c.label,
      pi_tier:             c.pi_tier as PiTier,
    }));

  // ── 15. Build response ────────────────────────────────────────────────────
  const response: PiAssessmentResponse = {
    case_id:         caseId,
    assessed_at:     now.toISOString(),
    classification,
    monetary_result: monetaryResult,
    financial_evidence:              financialEvidence,
    active_eligibility_assessments:  Object.values(eligibilityMap),
    active_fx_conversions:           Object.values(fxMap),
    policy,
    thresholds,
    disclaimer:               PI_ASSESSMENT_DISCLAIMER,
    available_classifications: availableClassifications,
    caller_role:               profile.role,
  };

  return NextResponse.json(response);
}
