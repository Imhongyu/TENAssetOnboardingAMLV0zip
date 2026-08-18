'use client';

/**
 * CPIAssessment.tsx — Phase 3C-2
 *
 * Corporate Professional Investor Assessment Readiness tab section.
 * Embedded within PIAssessment.tsx below the monetary assessment.
 *
 * REGULATORY BOUNDARY
 * ───────────────────
 * This component shows CPI assessment readiness information collection only.
 * It does NOT show:
 *   • CPI determination (pass / fail)
 *   • PI approval or qualification
 *   • Suitability determination
 *   • Compliance approval or regulatory sign-off
 *
 * The HUMAN ASSESSMENT REQUIRED banner is ALWAYS displayed when CPI is
 * applicable, even when readiness status is INFORMATION_COMPLETE.
 *
 * Prohibited terminology: CPI_PASS, CPI_FAIL, PI_APPROVED, QUALIFIED, COMPLIANT.
 */

import { useEffect, useState, useCallback } from 'react';
import type {
  CpiAssessmentListResponse,
  CpiAssessmentDetail,
  CpiReadinessItemConfig,
  CpiReadinessResponse,
  CpiDecisionMaker,
  CpiEvidenceLink,
  CpiItemReadiness,
  CpiAreaBReadiness,
  CpiReadinessStatus,
  CpiArea,
} from '@/lib/pi/cpi-types';

// ─── Props ────────────────────────────────────────────────────────────────────

interface CPIAssessmentProps {
  caseId: string;
  /** Effective-role write permission — passed from parent's PI assessment response. */
  canWrite: boolean;
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const S = {
  section: { marginBottom: 28 } as const,
  sectionTitle: {
    fontSize: 14,
    fontWeight: 700,
    color: '#374151',
    marginBottom: 10,
    textTransform: 'uppercase' as const,
    letterSpacing: '0.06em',
    borderBottom: '1px solid #e5e7eb',
    paddingBottom: 6,
  } as const,
  subsectionTitle: {
    fontSize: 12,
    fontWeight: 700,
    color: '#6b7280',
    marginBottom: 8,
    textTransform: 'uppercase' as const,
    letterSpacing: '0.05em',
  } as const,
  banner: (type: 'warning' | 'info' | 'success' | 'error' | 'regulatory') => {
    const colors = {
      warning:    { bg: '#fef3c7', border: '#f59e0b', text: '#78350f' },
      info:       { bg: '#eff6ff', border: '#3b82f6', text: '#1e40af' },
      success:    { bg: '#f0fdf4', border: '#22c55e', text: '#15803d' },
      error:      { bg: '#fef2f2', border: '#ef4444', text: '#991b1b' },
      regulatory: { bg: '#fdf4ff', border: '#a855f7', text: '#6b21a8' },
    }[type];
    return {
      background: colors.bg,
      border: `1px solid ${colors.border}`,
      borderRadius: 6,
      padding: '10px 14px',
      fontSize: 12,
      color: colors.text,
      marginBottom: 16,
      lineHeight: 1.5,
    } as const;
  },
  readinessBadge: (status: CpiReadinessStatus) => {
    const styles: Record<CpiReadinessStatus, { bg: string; color: string }> = {
      INFORMATION_COMPLETE:   { bg: '#dcfce7', color: '#15803d' },
      INFORMATION_INCOMPLETE: { bg: '#fef9c3', color: '#854d0e' },
      PENDING:                { bg: '#f3f4f6', color: '#4b5563' },
      NOT_EVALUABLE:          { bg: '#f1f5f9', color: '#64748b' },
    };
    const s = styles[status];
    return {
      display: 'inline-block',
      padding: '4px 10px',
      borderRadius: 4,
      fontSize: 12,
      fontWeight: 600,
      background: s.bg,
      color: s.color,
      letterSpacing: '0.04em',
    } as const;
  },
  table: { width: '100%', borderCollapse: 'collapse' as const, fontSize: 13 } as const,
  th: {
    textAlign: 'left' as const,
    padding: '7px 10px',
    background: '#f8fafc',
    borderBottom: '1px solid #e5e7eb',
    fontWeight: 600,
    color: '#6b7280',
    fontSize: 11,
    textTransform: 'uppercase' as const,
    letterSpacing: '0.05em',
  } as const,
  td: {
    padding: '8px 10px',
    borderBottom: '1px solid #f3f4f6',
    color: '#374151',
    verticalAlign: 'top' as const,
  } as const,
  btn: (variant: 'primary' | 'danger' | 'ghost') => {
    const base = {
      padding: '6px 14px',
      borderRadius: 4,
      fontSize: 13,
      fontWeight: 600,
      cursor: 'pointer',
      border: 'none',
      fontFamily: 'system-ui, -apple-system, sans-serif',
    } as const;
    if (variant === 'primary') return { ...base, background: '#2563eb', color: '#fff' } as const;
    if (variant === 'danger')  return { ...base, background: '#ef4444', color: '#fff' } as const;
    return { ...base, background: '#f1f5f9', color: '#374151' } as const;
  },
  input: {
    width: '100%',
    padding: '7px 10px',
    borderRadius: 4,
    border: '1px solid #d1d5db',
    fontSize: 13,
    color: '#1a1a2e',
    boxSizing: 'border-box' as const,
    fontFamily: 'system-ui, -apple-system, sans-serif',
  } as const,
  select: {
    padding: '6px 10px',
    borderRadius: 4,
    border: '1px solid #d1d5db',
    fontSize: 13,
    color: '#1a1a2e',
    background: '#fff',
    cursor: 'pointer',
    fontFamily: 'system-ui, -apple-system, sans-serif',
  } as const,
  areaTab: (active: boolean) => ({
    padding: '6px 14px',
    borderRadius: 4,
    fontSize: 12,
    fontWeight: 600,
    cursor: 'pointer',
    border: '1px solid',
    borderColor: active ? '#2563eb' : '#d1d5db',
    background: active ? '#2563eb' : '#fff',
    color: active ? '#fff' : '#374151',
    fontFamily: 'system-ui, -apple-system, sans-serif',
  } as const),
  itemCard: (complete: boolean, applicable: boolean) => ({
    border: `1px solid ${!applicable ? '#e5e7eb' : complete ? '#86efac' : '#fca5a5'}`,
    borderRadius: 6,
    padding: '12px 14px',
    marginBottom: 10,
    background: !applicable ? '#f9fafb' : complete ? '#f0fdf4' : '#fef2f2',
    opacity: !applicable ? 0.7 : 1,
  } as const),
} as const;

// ─── Helpers ──────────────────────────────────────────────────────────────────

function readinessLabel(s: CpiReadinessStatus): string {
  const m: Record<CpiReadinessStatus, string> = {
    INFORMATION_COMPLETE:   'Information Complete',
    INFORMATION_INCOMPLETE: 'Information Incomplete',
    PENDING:                'Pending — No Responses Recorded',
    NOT_EVALUABLE:          'Not Evaluable',
  };
  return m[s];
}

const AREA_LABELS: Record<CpiArea | 'B', string> = {
  A: 'Area A — Corporate Structure & Investment Controls',
  B: 'Area B — Persons Responsible for Investment Decisions',
  C: 'Area C — Risk Awareness',
  D: 'Area D — Supporting Information',
};

const CPI_STATUS_LABEL: Record<string, string> = {
  CPI_APPLICABLE:               'CPI Applicable',
  CPI_NOT_APPLICABLE:           'CPI Not Applicable',
  CPI_MANUAL_MAPPING_REQUIRED:  'Manual Mapping Required',
};

// ─── Main component ───────────────────────────────────────────────────────────

export default function CPIAssessment({
  caseId,
  canWrite,
}: CPIAssessmentProps) {
  const [data, setData] = useState<CpiAssessmentListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [activeAssessmentIdx, setActiveAssessmentIdx] = useState(0);
  const [activeArea, setActiveArea] = useState<CpiArea>('A');
  const [showDmForm, setShowDmForm] = useState(false);
  const [dmForm, setDmForm] = useState<Record<string, string>>({
    person_reference: '',
    role_title: '',
    responsibility_description: '',
    investment_experience_summary: '',
    financial_sector_experience_summary: '',
    experience_duration_years: '',
    academic_qualifications_summary: '',
    professional_qualifications_summary: '',
    products_markets_in_scope: '',
  });
  const [editDmKey, setEditDmKey] = useState<string | null>(null);

  // R5: use server-computed effective-role permission — not primary-role string matching.
  const isWriter = canWrite;

  // ── Fetch ─────────────────────────────────────────────────────────────────
  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/cases/${caseId}/cpi-assessment`);
      if (!res.ok) {
        const e = await res.json().catch(() => ({}));
        throw new Error(e.error ?? `HTTP ${res.status}`);
      }
      const d: CpiAssessmentListResponse = await res.json();
      setData(d);
    } catch (e: any) {
      setError(e.message ?? 'Failed to load CPI assessment data');
    } finally {
      setLoading(false);
    }
  }, [caseId]);

  useEffect(() => { fetchData(); }, [fetchData]);

  // ── Response submit ───────────────────────────────────────────────────────
  async function submitResponse(
    cpi_assessment_id: string,
    config_item_id: string,
    response_status: 'ANSWERED' | 'NOT_APPLICABLE',
    response_value: string | null,
  ) {
    setSubmitting(true);
    setStatusMsg(null);
    try {
      const res = await fetch(`/api/cases/${caseId}/cpi-readiness-response`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cpi_assessment_id, config_item_id, response_status, response_value }),
      });
      if (!res.ok) {
        const e = await res.json().catch(() => ({}));
        setStatusMsg(`Error: ${e.error ?? 'Request failed'}`);
      } else {
        setStatusMsg(null);
        await fetchData();
      }
    } catch (e: any) {
      setStatusMsg(`Error: ${e.message}`);
    } finally {
      setSubmitting(false);
    }
  }

  // ── Decision maker submit ─────────────────────────────────────────────────
  async function submitDecisionMaker(
    operation: 'ADD_NEW' | 'REVISE' | 'REMOVE',
    cpi_assessment_id: string,
    decision_maker_key?: string,
  ) {
    setSubmitting(true);
    setStatusMsg(null);
    const payload: Record<string, unknown> = {
      operation,
      cpi_assessment_id,
      decision_maker_key,
    };
    if (operation !== 'REMOVE') {
      Object.assign(payload, {
        person_reference:                    dmForm.person_reference.trim() || undefined,
        role_title:                          dmForm.role_title.trim() || undefined,
        responsibility_description:          dmForm.responsibility_description || undefined,
        investment_experience_summary:       dmForm.investment_experience_summary || undefined,
        financial_sector_experience_summary: dmForm.financial_sector_experience_summary || undefined,
        experience_duration_years:           dmForm.experience_duration_years ? parseFloat(dmForm.experience_duration_years) : undefined,
        academic_qualifications_summary:     dmForm.academic_qualifications_summary || undefined,
        professional_qualifications_summary: dmForm.professional_qualifications_summary || undefined,
        products_markets_in_scope:           dmForm.products_markets_in_scope || undefined,
      });
    }
    try {
      const res = await fetch(`/api/cases/${caseId}/cpi-decision-maker`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const e = await res.json().catch(() => ({}));
        setStatusMsg(`Error: ${e.error ?? 'Request failed'}`);
      } else {
        setShowDmForm(false);
        setEditDmKey(null);
        setDmForm({
          person_reference: '', role_title: '', responsibility_description: '',
          investment_experience_summary: '', financial_sector_experience_summary: '',
          experience_duration_years: '', academic_qualifications_summary: '',
          professional_qualifications_summary: '', products_markets_in_scope: '',
        });
        setStatusMsg(null);
        await fetchData();
      }
    } catch (e: any) {
      setStatusMsg(`Error: ${e.message}`);
    } finally {
      setSubmitting(false);
    }
  }

  // ── Evidence link remove ──────────────────────────────────────────────────
  async function removeEvidenceLink(linkId: string) {
    if (!confirm('Remove this evidence link? This is a soft-delete — the historical record is preserved.')) return;
    setSubmitting(true);
    setStatusMsg(null);
    try {
      const res = await fetch(`/api/cases/${caseId}/cpi-evidence-link/${linkId}`, { method: 'DELETE' });
      if (!res.ok) {
        const e = await res.json().catch(() => ({}));
        setStatusMsg(`Error: ${e.error ?? 'Removal failed'}`);
      } else {
        await fetchData();
      }
    } catch (e: any) {
      setStatusMsg(`Error: ${e.message}`);
    } finally {
      setSubmitting(false);
    }
  }

  // ─────────────────────────────────────────────────────────────────────────

  if (loading) {
    return (
      <div style={{ color: '#6b7280', fontSize: 13, padding: '16px 0' }}>
        Loading CPI assessment…
      </div>
    );
  }

  if (error) {
    return (
      <div style={S.banner('error')}>
        CPI Assessment load error: {error}
      </div>
    );
  }

  if (!data) return null;

  // Read classification fields from the API response — do NOT use props derived
  // from the PI assessment route, which does not select cpi_status.
  const classificationCpiStatus = data.classification_cpi_status;
  const activeClassificationCode = data.active_pi_classification_code;

  // ── CPI NOT APPLICABLE ───────────────────────────────────────────────────
  if (classificationCpiStatus === 'CPI_NOT_APPLICABLE') {
    return (
      <div style={S.section}>
        <div style={S.sectionTitle}>7 — Corporate Professional Investor Assessment</div>
        <div style={S.banner('info')}>
          <strong>CPI Assessment: Not Applicable</strong><br />
          The current PI classification ({activeClassificationCode ?? 'none'}) maps to{' '}
          <strong>CPI NOT APPLICABLE</strong>.
          No Corporate Professional Investor assessment is required for this classification route.
        </div>
      </div>
    );
  }

  // ── NO CLASSIFICATION YET ─────────────────────────────────────────────────
  if (!classificationCpiStatus || !activeClassificationCode) {
    return (
      <div style={S.section}>
        <div style={S.sectionTitle}>7 — Corporate Professional Investor Assessment</div>
        <div style={S.banner('warning')}>
          A PI classification must be set before the CPI assessment section is available.
          Complete the PI Classification step first.
        </div>
      </div>
    );
  }

  // ── MANUAL MAPPING REQUIRED ───────────────────────────────────────────────
  if (classificationCpiStatus === 'CPI_MANUAL_MAPPING_REQUIRED') {
    return (
      <div style={S.section}>
        <div style={S.sectionTitle}>7 — Corporate Professional Investor Assessment</div>
        <div style={S.banner('warning')}>
          <strong>CPI Applicability: Manual Determination Required</strong><br />
          The current PI classification ({activeClassificationCode}) requires manual legal review to
          determine whether a Corporate Professional Investor assessment is applicable.
          Contact TAML Compliance before proceeding.
        </div>
      </div>
    );
  }

  // ── CPI APPLICABLE ────────────────────────────────────────────────────────
  // classificationCpiStatus === 'CPI_APPLICABLE'

  const activeAssessment: CpiAssessmentDetail | undefined =
    data.assessments[activeAssessmentIdx];

  return (
    <div style={S.section}>
      <div style={S.sectionTitle}>7 — Corporate Professional Investor Assessment</div>

      {/* Regulatory header */}
      <div style={S.banner('info')}>
        <strong>CPI Assessment — Readiness Information Collection</strong><br />
        Classification: <strong>{activeClassificationCode}</strong> →{' '}
        <strong>{CPI_STATUS_LABEL[classificationCpiStatus]}</strong>.
        This section collects Annex 3 information for Areas A–D only.
        Area E and the final CPI determination are a separate compliance workflow.
      </div>

      {/* HUMAN ASSESSMENT REQUIRED — always shown when CPI_APPLICABLE */}
      <div style={S.banner('regulatory')}>
        <strong>⚠ HUMAN ASSESSMENT REQUIRED</strong><br />
        Completion of this readiness section does not constitute a CPI assessment,
        PI approval, suitability determination, or regulatory sign-off.
        A qualified Compliance Officer must conduct the final Corporate Professional Investor
        assessment and determination independently.
      </div>

      {statusMsg && (
        <div style={S.banner(statusMsg.startsWith('Error') ? 'error' : 'success')}>{statusMsg}</div>
      )}

      {/* No scope config yet */}
      {data.available_scopes.length === 0 && (
        <div style={S.banner('warning')}>
          <strong>CPI Scope Configuration Required</strong><br />
          No product/market scopes have been configured for this firm.
          A Compliance Administrator must define CPI scope categories in the SQL Editor
          (insert into <code>cpi_scope_config</code>) before assessments can be created.
        </div>
      )}

      {/* No assessments yet — show create button if scopes exist */}
      {data.available_scopes.length > 0 && data.assessments.length === 0 && (
        <div>
          <p style={{ fontSize: 13, color: '#6b7280', marginBottom: 12 }}>
            No CPI assessment has been created for this case yet.
          </p>
          {isWriter && data.active_pi_classification_id && (
            <div style={{ background: '#f8fafc', border: '1px solid #e5e7eb', borderRadius: 6, padding: 16, maxWidth: 480 }}>
              <div style={S.subsectionTitle}>Create CPI Assessment Scope</div>
              <CreateAssessmentForm
                caseId={caseId}
                piClassificationId={data.active_pi_classification_id}
                availableScopes={data.available_scopes}
                onSuccess={fetchData}
              />
            </div>
          )}
        </div>
      )}

      {/* Assessments exist */}
      {data.assessments.length > 0 && (
        <>
          {/* Scope selector (if multiple) */}
          {data.assessments.length > 1 && (
            <div style={{ marginBottom: 16, display: 'flex', gap: 8, flexWrap: 'wrap' as const }}>
              {data.assessments.map((a, i) => (
                <button
                  key={a.assessment.id}
                  style={S.areaTab(i === activeAssessmentIdx)}
                  onClick={() => setActiveAssessmentIdx(i)}
                >
                  {a.assessment.scope_label_snapshot}
                </button>
              ))}
            </div>
          )}

          {activeAssessment && (
            <AssessmentDetail
              caseId={caseId}
              detail={activeAssessment}
              isWriter={isWriter}
              submitting={submitting}
              activeArea={activeArea}
              setActiveArea={setActiveArea}
              showDmForm={showDmForm}
              setShowDmForm={setShowDmForm}
              dmForm={dmForm}
              setDmForm={setDmForm}
              editDmKey={editDmKey}
              setEditDmKey={setEditDmKey}
              onSubmitResponse={submitResponse}
              onSubmitDecisionMaker={submitDecisionMaker}
              onRemoveEvidenceLink={removeEvidenceLink}
              onEvidenceAdded={fetchData}
            />
          )}

          {/* Add another scope */}
          {isWriter && data.active_pi_classification_id && data.available_scopes.length > data.assessments.length && (
            <div style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid #e5e7eb' }}>
              <div style={S.subsectionTitle}>Add Assessment for Another Scope</div>
              <CreateAssessmentForm
                caseId={caseId}
                piClassificationId={data.active_pi_classification_id}
                availableScopes={data.available_scopes.filter(
                  (s) => !data.assessments.some((a) => a.assessment.cpi_scope_config_id === s.id)
                )}
                onSuccess={fetchData}
              />
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ─── CreateAssessmentForm ─────────────────────────────────────────────────────

function CreateAssessmentForm({
  caseId,
  piClassificationId,
  availableScopes,
  onSuccess,
}: {
  caseId: string;
  piClassificationId: string;
  availableScopes: CpiAssessmentListResponse['available_scopes'];
  onSuccess: () => void;
}) {
  const [scopeId, setScopeId] = useState(availableScopes[0]?.id ?? '');
  const [effectiveDate, setEffectiveDate] = useState(new Date().toISOString().slice(0, 10));
  const [reviewDate, setReviewDate] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function handleCreate() {
    if (!scopeId || !effectiveDate) {
      setErr('Scope and effective date are required');
      return;
    }
    setSubmitting(true);
    setErr(null);
    try {
      const res = await fetch(`/api/cases/${caseId}/cpi-assessment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pi_case_classification_id: piClassificationId,
          cpi_scope_config_id: scopeId,
          effective_date: effectiveDate,
          review_date: reviewDate || null,
        }),
      });
      if (!res.ok) {
        const e = await res.json().catch(() => ({}));
        setErr(e.error ?? 'Creation failed');
      } else {
        onSuccess();
      }
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column' as const, gap: 10 }}>
      {err && <div style={{ color: '#dc2626', fontSize: 12 }}>{err}</div>}
      <div>
        <div style={{ fontSize: 11, fontWeight: 600, color: '#6b7280', marginBottom: 4 }}>Scope</div>
        <select
          style={S.select}
          value={scopeId}
          onChange={(e) => setScopeId(e.target.value)}
        >
          {availableScopes.map((s) => (
            <option key={s.id} value={s.id}>{s.label}</option>
          ))}
        </select>
      </div>
      <div style={{ display: 'flex', gap: 10 }}>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: '#6b7280', marginBottom: 4 }}>Effective Date</div>
          <input
            type="date"
            style={S.input}
            value={effectiveDate}
            onChange={(e) => setEffectiveDate(e.target.value)}
          />
        </div>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: '#6b7280', marginBottom: 4 }}>Review Date (optional)</div>
          <input
            type="date"
            style={S.input}
            value={reviewDate}
            onChange={(e) => setReviewDate(e.target.value)}
          />
        </div>
      </div>
      <div>
        <button
          style={S.btn('primary')}
          onClick={handleCreate}
          disabled={submitting}
        >
          {submitting ? 'Creating…' : 'Create CPI Assessment'}
        </button>
      </div>
    </div>
  );
}

// ─── AssessmentDetail ─────────────────────────────────────────────────────────

function AssessmentDetail({
  caseId,
  detail,
  isWriter,
  submitting,
  activeArea,
  setActiveArea,
  showDmForm,
  setShowDmForm,
  dmForm,
  setDmForm,
  editDmKey,
  setEditDmKey,
  onSubmitResponse,
  onSubmitDecisionMaker,
  onRemoveEvidenceLink,
  onEvidenceAdded,
}: {
  caseId: string;
  detail: CpiAssessmentDetail;
  isWriter: boolean;
  submitting: boolean;
  activeArea: CpiArea;
  setActiveArea: (a: CpiArea) => void;
  showDmForm: boolean;
  setShowDmForm: (v: boolean) => void;
  dmForm: Record<string, string>;
  setDmForm: (v: Record<string, string>) => void;
  editDmKey: string | null;
  setEditDmKey: (k: string | null) => void;
  onSubmitResponse: (assessmentId: string, itemId: string, status: 'ANSWERED' | 'NOT_APPLICABLE', value: string | null) => void;
  onSubmitDecisionMaker: (op: 'ADD_NEW' | 'REVISE' | 'REMOVE', assessmentId: string, key?: string) => void;
  onRemoveEvidenceLink: (linkId: string) => void;
  onEvidenceAdded: () => void;
}) {
  const { assessment, config_items, active_responses, active_decision_makers, evidence_links, readiness } = detail;

  const responseMap = new Map<string, CpiReadinessResponse>();
  for (const r of active_responses) {
    responseMap.set(r.config_item_id, r);
  }

  const linksByItemId = new Map<string, CpiEvidenceLink[]>();
  for (const l of evidence_links) {
    const arr = linksByItemId.get(l.config_item_id) ?? [];
    arr.push(l);
    linksByItemId.set(l.config_item_id, arr);
  }

  const areaItems = config_items.filter((c) => c.area === activeArea);
  const areasWithItems = [...new Set(config_items.map((c) => c.area))].sort() as CpiArea[];

  return (
    <div>
      {/* Assessment header */}
      <div style={{ marginBottom: 16, display: 'flex', gap: 16, alignItems: 'flex-start', flexWrap: 'wrap' as const }}>
        <div>
          <div style={{ fontSize: 11, color: '#9ca3af', fontWeight: 600, textTransform: 'uppercase' as const, marginBottom: 2 }}>Scope</div>
          <div style={{ fontSize: 14, fontWeight: 700, color: '#1a1a2e' }}>{assessment.scope_label_snapshot}</div>
          {assessment.product_scope_description_snapshot && (
            <div style={{ fontSize: 12, color: '#6b7280', marginTop: 2 }}>
              Products: {assessment.product_scope_description_snapshot}
            </div>
          )}
          {assessment.market_scope_description_snapshot && (
            <div style={{ fontSize: 12, color: '#6b7280' }}>
              Markets: {assessment.market_scope_description_snapshot}
            </div>
          )}
        </div>
        <div>
          <div style={{ fontSize: 11, color: '#9ca3af', fontWeight: 600, textTransform: 'uppercase' as const, marginBottom: 2 }}>Readiness</div>
          <span style={S.readinessBadge(readiness.status)}>
            {readinessLabel(readiness.status)}
          </span>
        </div>
        <div>
          <div style={{ fontSize: 11, color: '#9ca3af', fontWeight: 600, textTransform: 'uppercase' as const, marginBottom: 2 }}>Effective</div>
          <div style={{ fontSize: 13, color: '#374151' }}>{assessment.effective_date}</div>
          {assessment.review_date && (
            <div style={{ fontSize: 12, color: '#9ca3af' }}>Review: {assessment.review_date}</div>
          )}
        </div>
      </div>

      {/* Readiness summary — incomplete items */}
      {readiness.incomplete_required_items.length > 0 && (
        <div style={{ ...S.banner('warning'), marginBottom: 16 }}>
          <strong>Incomplete required items:</strong>{' '}
          {readiness.incomplete_required_items.join(', ')}
        </div>
      )}

      {/* Area tabs */}
      <div style={{ display: 'flex', gap: 6, marginBottom: 16, flexWrap: 'wrap' as const }}>
        {areasWithItems.map((area) => {
          const aCount = readiness.item_readiness.filter((ir) => ir.area === area && ir.is_required && ir.is_applicable && !ir.is_complete).length;
          return (
            <button key={area} style={S.areaTab(activeArea === area)} onClick={() => setActiveArea(area)}>
              {area}{aCount > 0 ? ` (${aCount} incomplete)` : ''}
            </button>
          );
        })}
        <button
          style={S.areaTab(activeArea === 'B' as CpiArea)}
          onClick={() => setActiveArea('B' as CpiArea)}
        >
          B{!readiness.area_b_readiness.is_area_b_complete ? ' (incomplete)' : ''}
        </button>
      </div>

      {/* Area B — Decision Makers */}
      {activeArea === ('B' as CpiArea) && (
        <AreaBPanel
          assessment={assessment}
          decisionMakers={active_decision_makers}
          areaBReadiness={readiness.area_b_readiness}
          isWriter={isWriter}
          submitting={submitting}
          showDmForm={showDmForm}
          setShowDmForm={setShowDmForm}
          dmForm={dmForm}
          setDmForm={setDmForm}
          editDmKey={editDmKey}
          setEditDmKey={setEditDmKey}
          onSubmitDecisionMaker={onSubmitDecisionMaker}
        />
      )}

      {/* Areas A, C, D — Config items */}
      {activeArea !== ('B' as CpiArea) && (
        <div>
          <div style={S.subsectionTitle}>{AREA_LABELS[activeArea]}</div>
          {areaItems.length === 0 && (
            <div style={{ color: '#9ca3af', fontSize: 13 }}>No items configured for this area.</div>
          )}
          {areaItems.map((item) => {
            const ir = readiness.item_readiness.find((r) => r.config_item_id === item.id);
            const response = responseMap.get(item.id) ?? null;
            const links = linksByItemId.get(item.id) ?? [];
            const isApplicable = ir?.is_applicable ?? true;
            const isComplete = ir?.is_complete ?? false;

            return (
              <div key={item.id} style={S.itemCard(isComplete, isApplicable)}>
                {/* Item header */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, marginBottom: 6 }}>
                  <div>
                    {!isApplicable && (
                      <span style={{ fontSize: 10, fontWeight: 600, color: '#9ca3af', marginRight: 8, textTransform: 'uppercase' as const }}>
                        N/A (conditional)
                      </span>
                    )}
                    <span style={{ fontSize: 13, fontWeight: 600, color: '#374151' }}>{item.label}</span>
                    {item.is_required && isApplicable && (
                      <span style={{ color: '#ef4444', marginLeft: 4, fontSize: 11 }}>*</span>
                    )}
                  </div>
                  <span style={{ fontSize: 10, color: '#9ca3af', whiteSpace: 'nowrap' as const }}>{item.item_code}</span>
                </div>

                {item.description && (
                  <div style={{ fontSize: 12, color: '#6b7280', marginBottom: 8 }}>{item.description}</div>
                )}

                {/* Response section */}
                {isApplicable && item.response_type !== 'EVIDENCE_REFERENCE' && (
                  <ResponseInput
                    item={item}
                    currentResponse={response}
                    isWriter={isWriter}
                    submitting={submitting}
                    onSubmit={(status, value) => onSubmitResponse(assessment.id, item.id, status, value)}
                  />
                )}

                {/* Evidence reference section */}
                {isApplicable && item.response_type === 'EVIDENCE_REFERENCE' && (
                  <EvidenceSection
                    caseId={caseId}
                    assessmentId={assessment.id}
                    itemId={item.id}
                    links={links}
                    isWriter={isWriter}
                    submitting={submitting}
                    hasActiveCurrentEvidence={ir?.has_active_current_evidence ?? false}
                    currentResponse={response ?? null}
                    onMarkAddressed={() => onSubmitResponse(assessment.id, item.id, 'ANSWERED', null)}
                    onRemove={onRemoveEvidenceLink}
                    onAdded={onEvidenceAdded}
                  />
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Readiness summary panel */}
      <ReadinessSummary readiness={detail.readiness} />
    </div>
  );
}

// ─── ResponseInput ────────────────────────────────────────────────────────────

function ResponseInput({
  item,
  currentResponse,
  isWriter,
  submitting,
  onSubmit,
}: {
  item: CpiReadinessItemConfig;
  currentResponse: CpiReadinessResponse | null;
  isWriter: boolean;
  submitting: boolean;
  onSubmit: (status: 'ANSWERED' | 'NOT_APPLICABLE', value: string | null) => void;
}) {
  const [textVal, setTextVal] = useState(
    item.response_type === 'TEXT' ? (currentResponse?.response_value ?? '') : ''
  );

  const current = currentResponse;

  if (!isWriter) {
    if (!current) {
      return <div style={{ fontSize: 12, color: '#9ca3af' }}>No response recorded</div>;
    }
    if (current.response_status === 'NOT_APPLICABLE') {
      return <span style={{ fontSize: 12, color: '#6b7280', fontStyle: 'italic' }}>Not applicable</span>;
    }
    if (item.response_type === 'YES_NO') {
      return (
        <span style={{
          display: 'inline-block',
          padding: '3px 10px',
          borderRadius: 4,
          fontSize: 12,
          fontWeight: 700,
          background: current.response_value === 'YES' ? '#dcfce7' : '#fee2e2',
          color: current.response_value === 'YES' ? '#15803d' : '#991b1b',
        }}>
          {current.response_value}
        </span>
      );
    }
    return <div style={{ fontSize: 13, color: '#374151' }}>{current.response_value}</div>;
  }

  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' as const, alignItems: 'center' }}>
      {item.response_type === 'YES_NO' && (
        <>
          <button
            style={{
              ...S.btn(current?.response_value === 'YES' ? 'primary' : 'ghost'),
              minWidth: 48,
            }}
            disabled={submitting}
            onClick={() => onSubmit('ANSWERED', 'YES')}
          >
            Yes
          </button>
          <button
            style={{
              ...S.btn(current?.response_value === 'NO' ? 'danger' : 'ghost'),
              minWidth: 48,
            }}
            disabled={submitting}
            onClick={() => onSubmit('ANSWERED', 'NO')}
          >
            No
          </button>
          {item.allow_not_applicable && (
            <button
              style={S.btn(current?.response_status === 'NOT_APPLICABLE' ? 'ghost' : 'ghost')}
              disabled={submitting}
              onClick={() => onSubmit('NOT_APPLICABLE', null)}
            >
              N/A
            </button>
          )}
          {current && (
            <span style={{ fontSize: 12, color: '#6b7280' }}>
              Current: <strong>{current.response_status === 'NOT_APPLICABLE' ? 'N/A' : current.response_value}</strong>
            </span>
          )}
        </>
      )}
      {item.response_type === 'TEXT' && (
        <div style={{ width: '100%' }}>
          {current?.response_status === 'NOT_APPLICABLE' && (
            <div style={{ fontSize: 12, color: '#6b7280', marginBottom: 4, fontStyle: 'italic' }}>Current: Not applicable</div>
          )}
          {current?.response_status === 'ANSWERED' && !textVal && (
            <div style={{ fontSize: 12, color: '#374151', marginBottom: 4 }}>Current: {current.response_value}</div>
          )}
          <textarea
            style={{ ...S.input, minHeight: 64, resize: 'vertical' as const }}
            placeholder="Enter response text…"
            value={textVal}
            onChange={(e) => setTextVal(e.target.value)}
          />
          <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
            <button
              style={S.btn('primary')}
              disabled={submitting || !textVal.trim()}
              onClick={() => onSubmit('ANSWERED', textVal.trim())}
            >
              Save
            </button>
            {item.allow_not_applicable && (
              <button
                style={S.btn('ghost')}
                disabled={submitting}
                onClick={() => onSubmit('NOT_APPLICABLE', null)}
              >
                Mark N/A
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── EvidenceSection ──────────────────────────────────────────────────────────

function EvidenceSection({
  caseId,
  assessmentId,
  itemId,
  links,
  isWriter,
  submitting,
  hasActiveCurrentEvidence,
  currentResponse,
  onMarkAddressed,
  onRemove,
  onAdded,
}: {
  caseId: string;
  assessmentId: string;
  itemId: string;
  links: CpiEvidenceLink[];
  isWriter: boolean;
  submitting: boolean;
  hasActiveCurrentEvidence: boolean;
  currentResponse: CpiReadinessResponse | null;
  onMarkAddressed: () => void;
  onRemove: (id: string) => void;
  onAdded: () => void;
}) {
  const isAddressed = currentResponse?.response_status === 'ANSWERED';
  const [showForm, setShowForm] = useState(false);
  const [sourceType, setSourceType] = useState<'DOCUMENT' | 'KYC_FACT' | 'PI_EVIDENCE'>('DOCUMENT');
  const [sourceId, setSourceId] = useState('');
  const [linkNote, setLinkNote] = useState('');
  const [linkErr, setLinkErr] = useState<string | null>(null);
  const [linkSubmitting, setLinkSubmitting] = useState(false);

  async function handleLink() {
    if (!sourceId.trim()) { setLinkErr('Source ID is required'); return; }
    setLinkSubmitting(true);
    setLinkErr(null);
    try {
      const res = await fetch(`/api/cases/${caseId}/cpi-evidence-link`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cpi_assessment_id: assessmentId,
          config_item_id: itemId,
          source_type: sourceType,
          source_id: sourceId.trim(),
          link_note: linkNote.trim() || undefined,
        }),
      });
      if (!res.ok) {
        const e = await res.json().catch(() => ({}));
        setLinkErr(e.error ?? 'Link failed');
      } else {
        setSourceId('');
        setLinkNote('');
        setShowForm(false);
        onAdded();
        // Parent will refetch via the assessment fetch
        window.dispatchEvent(new CustomEvent('cpi-data-changed'));
      }
    } catch (e: any) {
      setLinkErr(e.message);
    } finally {
      setLinkSubmitting(false);
    }
  }

  const activeLinks = links.filter((l) => l.removed_at === null);
  const removedLinks = links.filter((l) => l.removed_at !== null);

  const stateBadge = (state: CpiEvidenceLink['link_state']) => {
    const m: Record<CpiEvidenceLink['link_state'], { label: string; bg: string; color: string }> = {
      ACTIVE_CURRENT:          { label: 'Current',          bg: '#dcfce7', color: '#15803d' },
      ACTIVE_SOURCE_SUPERSEDED: { label: 'Source Superseded', bg: '#fef9c3', color: '#854d0e' },
      REMOVED:                 { label: 'Removed',           bg: '#f3f4f6', color: '#6b7280' },
      SOURCE_UNAVAILABLE:      { label: 'Source Unavailable', bg: '#fee2e2', color: '#991b1b' },
    };
    const s = m[state];
    return (
      <span style={{ display: 'inline-block', padding: '2px 7px', borderRadius: 3, fontSize: 10, fontWeight: 700, background: s.bg, color: s.color }}>
        {s.label}
      </span>
    );
  };

  return (
    <div>
      {/* ── Step 1C status: both conditions must be satisfied ── */}
      <div style={{ display: 'flex', flexDirection: 'column' as const, gap: 6, marginBottom: 10 }}>
        {/* Condition 1 — human compliance action */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{
            display: 'inline-block', width: 16, height: 16, borderRadius: '50%',
            background: isAddressed ? '#22c55e' : '#e5e7eb',
            flexShrink: 0,
          }} />
          <span style={{ fontSize: 12, color: isAddressed ? '#15803d' : '#6b7280' }}>
            {isAddressed
              ? `✓ Marked as addressed by compliance officer`
              : 'Compliance officer action required — item not yet marked as addressed'}
          </span>
        </div>
        {/* Condition 2 — active current evidence */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{
            display: 'inline-block', width: 16, height: 16, borderRadius: '50%',
            background: hasActiveCurrentEvidence ? '#22c55e' : '#e5e7eb',
            flexShrink: 0,
          }} />
          <span style={{ fontSize: 12, color: hasActiveCurrentEvidence ? '#15803d' : '#6b7280' }}>
            {hasActiveCurrentEvidence
              ? '✓ At least one active current evidence record linked'
              : 'No active current evidence linked'}
          </span>
        </div>
      </div>

      {/* Mark as Addressed — explicit human compliance action (Step 1C) */}
      {isWriter && !isAddressed && (
        <div style={{ marginBottom: 10 }}>
          <button
            style={{ ...S.btn('primary'), fontSize: 12, padding: '6px 12px' }}
            disabled={submitting}
            onClick={onMarkAddressed}
          >
            Mark Supporting Information as Addressed
          </button>
          <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 4 }}>
            This records your compliance action separately from the evidence link provenance.
            Both are required for this item to be complete.
          </div>
        </div>
      )}

      {activeLinks.length > 0 && (
        <table style={{ ...S.table, marginBottom: 8 }}>
          <thead>
            <tr>
              <th style={S.th}>Source Type</th>
              <th style={S.th}>Source ID</th>
              <th style={S.th}>State</th>
              {isWriter && <th style={S.th}></th>}
            </tr>
          </thead>
          <tbody>
            {activeLinks.map((link) => (
              <tr key={link.id}>
                <td style={S.td}>{link.source_type}</td>
                <td style={S.td}>
                  <code style={{ fontSize: 11 }}>
                    {(link.source_document_id ?? link.source_kyc_evidence_fact_id ?? link.source_pi_financial_evidence_id ?? '')
                      .slice(0, 12)}…
                  </code>
                </td>
                <td style={S.td}>{stateBadge(link.link_state)}</td>
                {isWriter && (
                  <td style={S.td}>
                    <button
                      style={{ ...S.btn('ghost'), padding: '3px 8px', fontSize: 11 }}
                      disabled={submitting}
                      onClick={() => onRemove(link.id)}
                    >
                      Remove
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {removedLinks.length > 0 && (
        <div style={{ fontSize: 11, color: '#9ca3af', marginBottom: 6 }}>
          {removedLinks.length} removed link(s) (historical record preserved)
        </div>
      )}

      {isWriter && !showForm && (
        <button
          style={{ ...S.btn('ghost'), fontSize: 12, padding: '4px 10px' }}
          onClick={() => setShowForm(true)}
        >
          + Link Evidence
        </button>
      )}

      {isWriter && showForm && (
        <div style={{ background: '#f8fafc', border: '1px solid #e5e7eb', borderRadius: 6, padding: 12, marginTop: 8 }}>
          {linkErr && <div style={{ color: '#dc2626', fontSize: 12, marginBottom: 6 }}>{linkErr}</div>}
          <div style={{ display: 'flex', gap: 8, marginBottom: 8, flexWrap: 'wrap' as const }}>
            <div>
              <div style={{ fontSize: 11, fontWeight: 600, color: '#6b7280', marginBottom: 3 }}>Source Type</div>
              <select
                style={S.select}
                value={sourceType}
                onChange={(e) => setSourceType(e.target.value as 'DOCUMENT' | 'KYC_FACT' | 'PI_EVIDENCE')}
              >
                <option value="DOCUMENT">Document</option>
                <option value="KYC_FACT">KYC Fact</option>
                <option value="PI_EVIDENCE">PI Evidence</option>
              </select>
            </div>
            <div style={{ flex: 1, minWidth: 200 }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: '#6b7280', marginBottom: 3 }}>Source ID (UUID)</div>
              <input
                style={S.input}
                placeholder="e.g. 3fa85f64-5717-…"
                value={sourceId}
                onChange={(e) => setSourceId(e.target.value)}
              />
            </div>
            <div style={{ flex: 1, minWidth: 160 }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: '#6b7280', marginBottom: 3 }}>Note (optional)</div>
              <input
                style={S.input}
                placeholder="Brief description"
                value={linkNote}
                onChange={(e) => setLinkNote(e.target.value)}
              />
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              style={S.btn('primary')}
              disabled={linkSubmitting}
              onClick={handleLink}
            >
              {linkSubmitting ? 'Linking…' : 'Link'}
            </button>
            <button style={S.btn('ghost')} onClick={() => setShowForm(false)}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── AreaBPanel ───────────────────────────────────────────────────────────────

function AreaBPanel({
  assessment,
  decisionMakers,
  areaBReadiness,
  isWriter,
  submitting,
  showDmForm,
  setShowDmForm,
  dmForm,
  setDmForm,
  editDmKey,
  setEditDmKey,
  onSubmitDecisionMaker,
}: {
  assessment: CpiAssessmentDetail['assessment'];
  decisionMakers: CpiDecisionMaker[];
  areaBReadiness: CpiAreaBReadiness;
  isWriter: boolean;
  submitting: boolean;
  showDmForm: boolean;
  setShowDmForm: (v: boolean) => void;
  dmForm: Record<string, string>;
  setDmForm: (v: Record<string, string>) => void;
  editDmKey: string | null;
  setEditDmKey: (k: string | null) => void;
  onSubmitDecisionMaker: (op: 'ADD_NEW' | 'REVISE' | 'REMOVE', assessmentId: string, key?: string) => void;
}) {
  return (
    <div>
      <div style={S.subsectionTitle}>{AREA_LABELS['B']}</div>
      <div style={{ ...S.banner('info'), marginBottom: 12 }}>
        Area B requires identification of persons responsible for investment decisions.
        At least one person must be documented with complete information.
        Information completeness is assessed for data presence only — sufficiency is a human judgment.
      </div>

      <div style={{ marginBottom: 8, display: 'flex', gap: 12, alignItems: 'center' }}>
        <span style={{ fontSize: 13, color: '#374151' }}>
          Active: <strong>{areaBReadiness.total_active}</strong>
        </span>
        <span style={{ fontSize: 13, color: '#374151' }}>
          Information complete: <strong>{areaBReadiness.information_complete_count}</strong>
        </span>
        <span style={S.readinessBadge(areaBReadiness.is_area_b_complete ? 'INFORMATION_COMPLETE' : 'INFORMATION_INCOMPLETE')}>
          {areaBReadiness.is_area_b_complete ? 'Complete' : 'Incomplete'}
        </span>
      </div>

      {decisionMakers.map((dm) => (
        <div key={dm.id} style={{
          border: '1px solid',
          borderColor: dm.information_complete ? '#86efac' : '#fca5a5',
          borderRadius: 6,
          padding: '12px 14px',
          marginBottom: 10,
          background: dm.information_complete ? '#f0fdf4' : '#fef2f2',
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div>
              <div style={{ fontWeight: 700, fontSize: 14, color: '#1a1a2e' }}>{dm.person_reference}</div>
              <div style={{ fontSize: 13, color: '#374151' }}>{dm.role_title}</div>
              {dm.experience_duration_years !== null && (
                <div style={{ fontSize: 12, color: '#6b7280', marginTop: 2 }}>
                  {dm.experience_duration_years} years experience
                </div>
              )}
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              {dm.information_complete ? (
                <span style={{ fontSize: 10, fontWeight: 700, color: '#15803d', background: '#dcfce7', padding: '2px 7px', borderRadius: 3 }}>
                  Info Complete
                </span>
              ) : (
                <span style={{ fontSize: 10, fontWeight: 700, color: '#991b1b', background: '#fee2e2', padding: '2px 7px', borderRadius: 3 }}>
                  Info Incomplete
                </span>
              )}
            </div>
          </div>
          {dm.responsibility_description && (
            <div style={{ fontSize: 12, color: '#6b7280', marginTop: 6 }}>{dm.responsibility_description}</div>
          )}
          {isWriter && (
            <div style={{ display: 'flex', gap: 6, marginTop: 10 }}>
              <button
                style={{ ...S.btn('ghost'), fontSize: 12, padding: '3px 10px' }}
                disabled={submitting}
                onClick={() => {
                  setEditDmKey(dm.decision_maker_key);
                  setDmForm({
                    person_reference:                    dm.person_reference,
                    role_title:                          dm.role_title,
                    responsibility_description:          dm.responsibility_description ?? '',
                    investment_experience_summary:       dm.investment_experience_summary ?? '',
                    financial_sector_experience_summary: dm.financial_sector_experience_summary ?? '',
                    experience_duration_years:           dm.experience_duration_years?.toString() ?? '',
                    academic_qualifications_summary:     dm.academic_qualifications_summary ?? '',
                    professional_qualifications_summary: dm.professional_qualifications_summary ?? '',
                    products_markets_in_scope:           dm.products_markets_in_scope ?? '',
                  });
                  setShowDmForm(true);
                }}
              >
                Revise
              </button>
              <button
                style={{ ...S.btn('danger'), fontSize: 12, padding: '3px 10px' }}
                disabled={submitting}
                onClick={() => {
                  if (confirm('Remove this decision maker record? The historical record will be preserved.')) {
                    onSubmitDecisionMaker('REMOVE', assessment.id, dm.decision_maker_key);
                  }
                }}
              >
                Remove
              </button>
            </div>
          )}
        </div>
      ))}

      {isWriter && !showDmForm && (
        <button
          style={S.btn('primary')}
          onClick={() => {
            setEditDmKey(null);
            setDmForm({
              person_reference: '', role_title: '', responsibility_description: '',
              investment_experience_summary: '', financial_sector_experience_summary: '',
              experience_duration_years: '', academic_qualifications_summary: '',
              professional_qualifications_summary: '', products_markets_in_scope: '',
            });
            setShowDmForm(true);
          }}
        >
          + Add Decision Maker
        </button>
      )}

      {isWriter && showDmForm && (
        <DecisionMakerForm
          assessmentId={assessment.id}
          dmForm={dmForm}
          setDmForm={setDmForm}
          editDmKey={editDmKey}
          submitting={submitting}
          onSubmit={onSubmitDecisionMaker}
          onCancel={() => { setShowDmForm(false); setEditDmKey(null); }}
        />
      )}
    </div>
  );
}

// ─── DecisionMakerForm ────────────────────────────────────────────────────────

function DecisionMakerForm({
  assessmentId,
  dmForm,
  setDmForm,
  editDmKey,
  submitting,
  onSubmit,
  onCancel,
}: {
  assessmentId: string;
  dmForm: Record<string, string>;
  setDmForm: (v: Record<string, string>) => void;
  editDmKey: string | null;
  submitting: boolean;
  onSubmit: (op: 'ADD_NEW' | 'REVISE' | 'REMOVE', assessmentId: string, key?: string) => void;
  onCancel: () => void;
}) {
  function updateField(key: string, val: string) {
    setDmForm({ ...dmForm, [key]: val });
  }

  const Field = ({ label, fieldKey, multiline, type }: { label: string; fieldKey: string; multiline?: boolean; type?: string }) => (
    <div style={{ marginBottom: 10 }}>
      <div style={{ fontSize: 11, fontWeight: 600, color: '#6b7280', marginBottom: 4 }}>{label}</div>
      {multiline ? (
        <textarea
          style={{ ...S.input, minHeight: 60, resize: 'vertical' as const }}
          value={dmForm[fieldKey] ?? ''}
          onChange={(e) => updateField(fieldKey, e.target.value)}
        />
      ) : (
        <input
          type={type ?? 'text'}
          style={S.input}
          value={dmForm[fieldKey] ?? ''}
          onChange={(e) => updateField(fieldKey, e.target.value)}
        />
      )}
    </div>
  );

  return (
    <div style={{ background: '#f8fafc', border: '1px solid #e5e7eb', borderRadius: 6, padding: 16, marginTop: 12 }}>
      <div style={S.subsectionTitle}>{editDmKey ? 'Revise Decision Maker' : 'Add Decision Maker'}</div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 16px' } as any}>
        <Field label="Person Reference *" fieldKey="person_reference" />
        <Field label="Role Title *" fieldKey="role_title" />
      </div>
      <Field label="Responsibility Description *" fieldKey="responsibility_description" multiline />
      <Field label="Experience Duration (years) *" fieldKey="experience_duration_years" type="number" />
      <Field label="Investment Experience Summary *" fieldKey="investment_experience_summary" multiline />
      <Field label="Financial Sector Experience Summary" fieldKey="financial_sector_experience_summary" multiline />
      <Field label="Academic Qualifications Summary" fieldKey="academic_qualifications_summary" multiline />
      <Field label="Professional Qualifications Summary" fieldKey="professional_qualifications_summary" multiline />
      <Field label="Products & Markets in Scope" fieldKey="products_markets_in_scope" />
      <p style={{ fontSize: 11, color: '#9ca3af', marginTop: 0, marginBottom: 12 }}>
        * Required for information completeness. Sufficiency is a human judgment — the system checks information presence only.
      </p>
      <div style={{ display: 'flex', gap: 8 }}>
        <button
          style={S.btn('primary')}
          disabled={submitting}
          onClick={() => onSubmit(editDmKey ? 'REVISE' : 'ADD_NEW', assessmentId, editDmKey ?? undefined)}
        >
          {submitting ? 'Saving…' : editDmKey ? 'Save Revision' : 'Add Person'}
        </button>
        <button style={S.btn('ghost')} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

// ─── ReadinessSummary ─────────────────────────────────────────────────────────

function ReadinessSummary({ readiness }: { readiness: CpiAssessmentDetail['readiness'] }) {
  const incomplete = readiness.incomplete_required_items;

  return (
    <div style={{ marginTop: 20, paddingTop: 16, borderTop: '1px solid #e5e7eb' }}>
      <div style={S.subsectionTitle}>Readiness Summary</div>
      <div style={{ display: 'flex', gap: 16, alignItems: 'center', marginBottom: 12 }}>
        <div>
          <div style={{ fontSize: 11, color: '#9ca3af', fontWeight: 600, textTransform: 'uppercase' as const, marginBottom: 2 }}>
            Overall Readiness
          </div>
          <span style={S.readinessBadge(readiness.status)}>
            {readinessLabel(readiness.status)}
          </span>
        </div>
        <div>
          <div style={{ fontSize: 11, color: '#9ca3af', fontWeight: 600, textTransform: 'uppercase' as const, marginBottom: 2 }}>
            Area B
          </div>
          <span style={{
            fontSize: 12, fontWeight: 700,
            color: readiness.area_b_readiness.is_area_b_complete ? '#15803d' : '#991b1b',
          }}>
            {readiness.area_b_readiness.information_complete_count}/{readiness.area_b_readiness.total_active} complete
          </span>
        </div>
      </div>

      {readiness.status === 'NOT_EVALUABLE' && readiness.not_evaluable_reason && (
        <div style={{ fontSize: 12, color: '#64748b', marginBottom: 8 }}>
          Not evaluable: {readiness.not_evaluable_reason}
        </div>
      )}

      {incomplete.length > 0 && (
        <div style={{ fontSize: 12, color: '#374151' }}>
          <strong>Incomplete required items ({incomplete.length}):</strong>
          <ul style={{ margin: '4px 0 0', paddingLeft: 20 }}>
            {incomplete.map((code) => (
              <li key={code} style={{ color: '#dc2626' }}>{code}</li>
            ))}
          </ul>
        </div>
      )}

      {readiness.status === 'INFORMATION_COMPLETE' && (
        <div style={S.banner('success')}>
          All required information has been collected. A Compliance Officer must now
          conduct the independent CPI determination. Readiness does not constitute a CPI assessment.
        </div>
      )}

      {/* Human assessment required — always shown regardless of readiness status */}
      <div style={{
        marginTop: 12,
        background: '#fdf4ff',
        border: '2px solid #a855f7',
        borderRadius: 6,
        padding: '12px 14px',
        fontSize: 12,
        color: '#6b21a8',
        fontWeight: 600,
      }}>
        ⚠ HUMAN ASSESSMENT REQUIRED — This readiness information collection does not constitute
        a Corporate Professional Investor assessment, PI approval, suitability determination,
        compliance approval, or regulatory sign-off. Human determination by a qualified
        Compliance Officer is mandatory.
      </div>
    </div>
  );
}
