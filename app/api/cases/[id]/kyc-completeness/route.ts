/**
 * GET /api/cases/[id]/kyc-completeness
 *
 * Dynamically evaluates KYC documentary completeness and consistency for a case.
 * Rules are read from firm-configurable tables (kyc_requirement_rules,
 * kyc_consistency_rules). Assessment is derived live — no persisted result snapshot.
 *
 * IMPORTANT LANGUAGE CONSTRAINTS
 * ───────────────────────────────
 * This route evaluates DOCUMENTARY EVIDENCE COVERAGE and DOCUMENTARY EVIDENCE
 * CONSISTENCY only. It does NOT determine:
 *   - KYC approval / KYC complete
 *   - Client approval
 *   - Professional Investor qualification
 *   - AML risk level
 *   - Suitability
 *   - Compliance sign-off
 *
 * TRUST MODEL
 * ───────────
 * • auth.getUser() → active profile → firm_id → AAL2 → case ownership.
 * • firm_id is always from the server-verified profile, never the browser.
 * • RLS on kyc_requirement_rules and kyc_consistency_rules: AAL2 + firm.
 * • RLS on kyc_evidence_facts: AAL2 + firm + case ownership.
 *
 * PERMITTED ROLES
 * ───────────────
 * ADMIN, COMPLIANCE_OFFICER, RELATIONSHIP_MANAGER, VIEWER — all four may read.
 *
 * EVALUATION DATE
 * ───────────────
 * as_of_date is computed server-side as UTC date. Age calculations in
 * lib/kyc/completeness.ts use UTC-date arithmetic. Browser-local time is
 * never used.
 *
 * PII SAFETY
 * ──────────
 * Evidence values (value_text, value_date, value_number, value_boolean) are
 * passed to the pure evaluator but are NEVER written to:
 *   - console.log / console.error
 *   - audit_events
 *   - security_events
 *   - API error bodies
 *   - response JSON (values are not returned)
 *
 * AUDIT
 * ─────
 * GET evaluation is read-only and deterministic. No audit event is created
 * on every request. Human review/signoff will be audited in a later phase.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import {
  evaluateRequirement,
  evaluateConsistency,
  computeCoverageSummary,
  computeConsistencyOverallStatus,
  filterApplicableRules,
  type RequirementRule,
  type ConsistencyRule,
  type EvidenceFactForEval,
  type DocumentForEval,
  type RequirementResult,
  type ConsistencyResult,
  type CoverageSummary,
  type ConsistencyOverallStatus,
} from '@/lib/kyc';
import type { KycCompletenessResponse } from '@/types/database';

const PERMITTED_ROLES = ['ADMIN', 'COMPLIANCE_OFFICER', 'RELATIONSHIP_MANAGER', 'RESPONSIBLE_OFFICER', 'VIEWER'] as const;

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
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
    .select('id, firm_id, client_type')
    .eq('id', caseId)
    .eq('firm_id', profile.firm_id)
    .single();

  if (caseError || !caseRow) {
    return NextResponse.json({ error: 'Case not found or access denied' }, { status: 404 });
  }

  // ── 6. Evaluation date (server-side UTC) ───────────────────────────────────
  // Use server-side UTC date. Age calculations in the evaluator use UTC-date
  // arithmetic. This is documented in the response as as_of_date.
  // Time zone assumption: UTC. No firm-timezone conversion in Phase 3B.
  const nowUtc    = new Date();
  const asOfDate  = nowUtc.toISOString().slice(0, 10); // YYYY-MM-DD UTC

  const firmId      = profile.firm_id as string;
  const clientType  = caseRow.client_type as string | null;

  // ── 7. Fetch requirement and consistency rules (firm-scoped, RLS applied) ──
  const [reqRulesRes, consRulesRes] = await Promise.all([
    (supabase as any)
      .from('kyc_requirement_rules')
      .select(
        'id, firm_id, requirement_code, label, description, requirement_kind, ' +
        'document_type, canonical_key, max_age_days, requires_current_evidence, ' +
        'applicable_case_types, is_required, sort_order, is_active'
      )
      .eq('firm_id', firmId)
      .eq('is_active', true)
      .order('sort_order', { ascending: true }),

    (supabase as any)
      .from('kyc_consistency_rules')
      .select(
        'id, firm_id, rule_code, label, description, canonical_keys, ' +
        'comparison_mode, minimum_evidence_count, distinct_source_documents, ' +
        'applicable_case_types, sort_order, is_active'
      )
      .eq('firm_id', firmId)
      .eq('is_active', true)
      .order('sort_order', { ascending: true }),
  ]);

  if (reqRulesRes.error) {
    // Tables may not exist yet (migration 011 not applied).
    const msg = (reqRulesRes.error as any).message ?? '';
    if (msg.includes('does not exist') || msg.includes('relation') || msg.includes('not found')) {
      return NextResponse.json(
        { error: 'KYC completeness rules not yet configured. Migration 011 may not be applied.' },
        { status: 503 }
      );
    }
    console.error('[kyc-completeness] requirement rules fetch error:', msg);
    return NextResponse.json({ error: 'Failed to load requirement rules' }, { status: 500 });
  }

  if (consRulesRes.error) {
    const msg = (consRulesRes.error as any).message ?? '';
    console.error('[kyc-completeness] consistency rules fetch error:', msg);
    return NextResponse.json({ error: 'Failed to load consistency rules' }, { status: 500 });
  }

  const allReqRules:  RequirementRule[]  = reqRulesRes.data  ?? [];
  const allConsRules: ConsistencyRule[]  = consRulesRes.data ?? [];

  // Filter rules by applicable_case_types (NULL = all case types).
  const reqRules  = filterApplicableRules(allReqRules,  clientType);
  const consRules = filterApplicableRules(allConsRules, clientType);

  // ── 8. Fetch case documents (firm + case scoped) ───────────────────────────
  const { data: docRows, error: docError } = await supabase
    .from('documents')
    .select('id, document_type, status')
    .eq('case_id', caseId)
    .eq('firm_id', firmId);

  if (docError) {
    console.error('[kyc-completeness] documents fetch error:', (docError as any).message);
    return NextResponse.json({ error: 'Failed to load case documents' }, { status: 500 });
  }

  const docs: DocumentForEval[] = (docRows ?? []).map(d => ({
    id:            d.id as string,
    document_type: d.document_type as string,
    status:        d.status as string,
  }));

  // ── 9. Fetch evidence facts (firm + case scoped) ───────────────────────────
  const { data: factRows, error: factsError } = await (supabase as any)
    .from('kyc_evidence_facts')
    .select(
      'id, canonical_key, value_type, ' +
      'value_text, value_date, value_number, value_boolean, ' +
      'source_document_id, source_extraction_id'
    )
    .eq('case_id', caseId)
    .eq('firm_id', firmId)
    // Deterministic ordering: UUID id is stable across queries.
    // Migration 010 guarantees at most one CURRENT fact per (source_extraction_id,
    // canonical_key), so this only matters for future defensive robustness.
    .order('id', { ascending: true });

  if (factsError) {
    console.error('[kyc-completeness] evidence facts fetch error:', (factsError as any).message);
    return NextResponse.json({ error: 'Failed to load evidence facts' }, { status: 500 });
  }

  const rawFacts: any[] = factRows ?? [];

  // ── 10. Determine CURRENT vs SUPERSEDED ───────────────────────────────────
  // For each source document, find the latest extraction ID (highest version).
  // An evidence fact is CURRENT iff source_extraction_id = latest for its document.
  // Do NOT use evidence created_at or verified_at — extraction version is authoritative.
  const docIds = [...new Set(rawFacts.map(f => f.source_document_id as string))];

  let latestExtractionIdByDoc: Record<string, string> = {};

  if (docIds.length > 0) {
    const { data: extractionRows, error: extError } = await (supabase as any)
      .from('document_extractions')
      .select('id, document_id, version')
      .in('document_id', docIds)
      .eq('firm_id', firmId)
      .order('version', { ascending: false });

    if (extError) {
      console.error('[kyc-completeness] extractions fetch error:', (extError as any).message);
      return NextResponse.json({ error: 'Failed to resolve evidence state' }, { status: 500 });
    }

    for (const e of (extractionRows ?? [])) {
      const docId = e.document_id as string;
      if (!(docId in latestExtractionIdByDoc)) {
        latestExtractionIdByDoc[docId] = e.id as string;
      }
    }
  }

  // Build typed evidence facts with isCurrent pre-computed.
  // ⚠ value_text, value_date, value_number, value_boolean may contain PII.
  // They are passed to the evaluator but NEVER written to logs or the response.
  const facts: EvidenceFactForEval[] = rawFacts.map(f => ({
    id:                    f.id as string,
    canonical_key:         f.canonical_key as string,
    value_type:            f.value_type as string,
    value_text:            f.value_text  as string  | null,
    value_date:            f.value_date  as string  | null,
    value_number:          f.value_number as number | null,
    value_boolean:         f.value_boolean as boolean | null,
    source_document_id:    f.source_document_id as string,
    source_extraction_id:  f.source_extraction_id as string,
    isCurrent:             latestExtractionIdByDoc[f.source_document_id as string] === f.source_extraction_id,
  }));

  // ── 11. Evaluate requirements ──────────────────────────────────────────────
  const requirementResults: RequirementResult[] = reqRules.map(rule =>
    evaluateRequirement(rule, docs, facts, asOfDate)
  );

  // Compute overall coverage summary (required rules only).
  const requiredResults  = requirementResults.filter((_, i) => reqRules[i].is_required);
  const coverageSummary  = computeCoverageSummary(requiredResults);

  // ── 12. Evaluate consistency ───────────────────────────────────────────────
  const consistencyResults: ConsistencyResult[] = consRules.map(rule =>
    evaluateConsistency(rule, facts)
  );

  const consistencyOverall: ConsistencyOverallStatus =
    consistencyResults.length > 0
      ? computeConsistencyOverallStatus(consistencyResults)
      : 'NOT_EVALUABLE';

  // ── 13. Build response ────────────────────────────────────────────────────
  // Do NOT include: evidence values, storage_path, SHA-256, source_snippet,
  // raw extracted text, service-role information.
  const response: KycCompletenessResponse = {
    asOfDate,
    coverage: {
      status:           coverageSummary.status,
      requiredCount:    coverageSummary.requiredCount,
      satisfiedCount:   coverageSummary.satisfiedCount,
      unsatisfiedCount: coverageSummary.unsatisfiedCount,
      requirements:     requirementResults.map(r => ({
        requirementCode:         r.requirementCode,
        label:                   r.label,
        kind:                    r.kind,
        status:                  r.status,
        documentType:            r.documentType,
        canonicalKey:            r.canonicalKey,
        maxAgeDays:              r.maxAgeDays,
        ageDays:                 r.ageDays,
        qualifyingEvidenceCount: r.qualifyingEvidenceCount,
        historicalEvidenceCount: r.historicalEvidenceCount,
        sourceDocumentIds:       r.sourceDocumentIds,
        sourceEvidenceIds:       r.sourceEvidenceIds,
        followUpText:            r.followUpText,
      })),
    },
    consistency: {
      status: consistencyOverall,
      rules: consistencyResults.map(r => ({
        ruleCode:                   r.ruleCode,
        label:                      r.label,
        status:                     r.status,
        evidenceCount:              r.evidenceCount,
        distinctSourceDocumentCount: r.distinctSourceDocumentCount,
        canonicalKeys:              r.canonicalKeys,
        sourceDocumentIds:          r.sourceDocumentIds,
        sourceEvidenceIds:          r.sourceEvidenceIds,
      })),
    },
  };

  return NextResponse.json(response);
}
