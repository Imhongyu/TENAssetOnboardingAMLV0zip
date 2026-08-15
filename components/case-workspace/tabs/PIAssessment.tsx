'use client';

/**
 * PIAssessment tab — Phase 3C-1
 *
 * Displays live PI financial evidence and monetary threshold assessment.
 *
 * REGULATORY BOUNDARY
 * ───────────────────
 * This tab shows monetary evidence assessment only. It does NOT show
 * PI approval, PI qualification, CPI assessment, suitability determination,
 * compliance approval, or regulatory sign-off.
 *
 * Prohibited terminology: PI APPROVED, PASS, QUALIFIED, COMPLIANT.
 */

import { useEffect, useState, useCallback } from 'react';
import type {
  PiAssessmentResponse,
  PiAssessmentResult,
  PiFinancialEvidence,
  IndividualPiMonetaryResult,
  CorporateRouteAResult,
  CorporateRouteBResult,
  CorporatePiMonetaryResult,
  PiRouteStatus,
  PiEvidenceContribution,
  PiClassificationOption,
} from '@/lib/pi/types';

const CLASSIFICATION_WRITE_ROLES = ['ADMIN', 'COMPLIANCE_OFFICER'];

// ─── Styles ──────────────────────────────────────────────────────────────────

const S = {
  container: {
    padding: '24px',
    fontFamily: 'system-ui, -apple-system, sans-serif',
    color: '#1a1a2e',
    maxWidth: 960,
  } as const,

  disclaimer: {
    background: '#fef3c7',
    border: '1px solid #f59e0b',
    borderRadius: 6,
    padding: '10px 14px',
    fontSize: 12,
    color: '#78350f',
    marginBottom: 24,
    lineHeight: 1.5,
  } as const,

  section: {
    marginBottom: 28,
  } as const,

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

  statusBadge: (status: PiRouteStatus) => ({
    display: 'inline-block',
    padding: '4px 10px',
    borderRadius: 4,
    fontSize: 12,
    fontWeight: 600,
    background: statusBg(status),
    color: statusColor(status),
    letterSpacing: '0.04em',
  } as const),

  classificationBadge: {
    display: 'inline-block',
    padding: '4px 12px',
    borderRadius: 4,
    fontSize: 12,
    fontWeight: 600,
    background: '#dbeafe',
    color: '#1e40af',
  } as const,

  table: {
    width: '100%',
    borderCollapse: 'collapse' as const,
    fontSize: 13,
  } as const,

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

  metaRow: {
    display: 'flex',
    gap: 8,
    alignItems: 'baseline',
    marginBottom: 6,
  } as const,

  label: {
    fontSize: 12,
    color: '#9ca3af',
    minWidth: 140,
  } as const,

  value: {
    fontSize: 13,
    color: '#1f2937',
    fontWeight: 500,
  } as const,

  error: {
    background: '#fef2f2',
    border: '1px solid #fca5a5',
    borderRadius: 6,
    padding: '12px 16px',
    color: '#991b1b',
    fontSize: 13,
  } as const,

  loading: {
    color: '#6b7280',
    fontSize: 13,
    padding: 24,
  } as const,

  totalRow: {
    background: '#f0fdf4',
  } as const,

  totalLabel: {
    fontWeight: 700,
    fontSize: 13,
    color: '#166534',
  } as const,

  warningBox: {
    background: '#fff7ed',
    border: '1px solid #fed7aa',
    borderRadius: 6,
    padding: '8px 12px',
    fontSize: 12,
    color: '#9a3412',
    marginTop: 8,
  } as const,

  placeholder: {
    background: '#f9fafb',
    border: '1px dashed #d1d5db',
    borderRadius: 6,
    padding: '16px',
    color: '#9ca3af',
    fontSize: 13,
    textAlign: 'center' as const,
  } as const,

  thresholdRow: {
    display: 'flex',
    gap: 32,
    marginBottom: 12,
  } as const,

  thresholdCard: {
    border: '1px solid #e5e7eb',
    borderRadius: 8,
    padding: '12px 16px',
    minWidth: 180,
    flex: 1,
  } as const,
};

// ─── Status helpers ───────────────────────────────────────────────────────────

function statusBg(status: PiRouteStatus): string {
  switch (status) {
    case 'THRESHOLD_SUPPORTED':               return '#dcfce7';
    case 'THRESHOLD_NOT_SUPPORTED':           return '#fee2e2';
    case 'CLASSIFICATION_REQUIRED':           return '#fef9c3';
    case 'INSUFFICIENT_EVIDENCE':             return '#f3f4f6';
    case 'ELIGIBILITY_REVIEW_REQUIRED':       return '#fef3c7';
    case 'FOREIGN_CURRENCY_REVIEW_REQUIRED':  return '#fef3c7';
    case 'MULTI_STATEMENT_MONTH_INCONSISTENCY': return '#fef3c7';
    case 'STALE_UNDER_FIRM_POLICY':           return '#fee2e2';
    case 'MANUAL_ROUTE_REQUIRED':             return '#f3f4f6';
    case 'INSTITUTIONAL_REVIEW_REQUIRED':     return '#f3f4f6';
    default:                                  return '#f3f4f6';
  }
}

function statusColor(status: PiRouteStatus): string {
  switch (status) {
    case 'THRESHOLD_SUPPORTED':               return '#166534';
    case 'THRESHOLD_NOT_SUPPORTED':           return '#991b1b';
    case 'CLASSIFICATION_REQUIRED':           return '#713f12';
    case 'INSUFFICIENT_EVIDENCE':             return '#4b5563';
    case 'ELIGIBILITY_REVIEW_REQUIRED':       return '#78350f';
    case 'FOREIGN_CURRENCY_REVIEW_REQUIRED':  return '#78350f';
    case 'MULTI_STATEMENT_MONTH_INCONSISTENCY': return '#78350f';
    case 'STALE_UNDER_FIRM_POLICY':           return '#991b1b';
    case 'MANUAL_ROUTE_REQUIRED':             return '#4b5563';
    case 'INSTITUTIONAL_REVIEW_REQUIRED':     return '#4b5563';
    default:                                  return '#4b5563';
  }
}

function statusLabel(status: PiRouteStatus): string {
  switch (status) {
    case 'THRESHOLD_SUPPORTED':               return 'Threshold Supported';
    case 'THRESHOLD_NOT_SUPPORTED':           return 'Threshold Not Supported';
    case 'CLASSIFICATION_REQUIRED':           return 'Classification Required';
    case 'INSUFFICIENT_EVIDENCE':             return 'Insufficient Evidence';
    case 'ELIGIBILITY_REVIEW_REQUIRED':       return 'Eligibility Review Required';
    case 'FOREIGN_CURRENCY_REVIEW_REQUIRED':  return 'Foreign Currency — Review Required';
    case 'MULTI_STATEMENT_MONTH_INCONSISTENCY': return 'Multi-Statement Month Inconsistency';
    case 'STALE_UNDER_FIRM_POLICY':           return 'Stale Under Firm Policy';
    case 'MANUAL_ROUTE_REQUIRED':             return 'Manual Route Required';
    case 'INSTITUTIONAL_REVIEW_REQUIRED':     return 'Status Verification Required';
    default:                                  return status;
  }
}

// ─── Formatting ───────────────────────────────────────────────────────────────

function fmtHkd(n: number): string {
  return 'HKD ' + new Intl.NumberFormat('en-HK', { maximumFractionDigits: 0 }).format(n);
}

function fmtAmount(amount: number, currency: string): string {
  return currency + ' ' + new Intl.NumberFormat('en-HK', { maximumFractionDigits: 2 }).format(amount);
}

// ─── Sub-components ───────────────────────────────────────────────────────────

function EvidenceTable({
  contributions,
}: {
  contributions: PiEvidenceContribution[];
}) {
  if (contributions.length === 0) {
    return <p style={{ color: '#9ca3af', fontSize: 13 }}>No current evidence found for this route.</p>;
  }
  return (
    <table style={S.table}>
      <thead>
        <tr>
          <th style={S.th}>Metric</th>
          <th style={S.th}>As Of</th>
          <th style={S.th}>Original</th>
          <th style={S.th}>HKD Amount</th>
          <th style={S.th}>Status</th>
        </tr>
      </thead>
      <tbody>
        {contributions.map((c) => (
          <tr key={c.evidence_id}>
            <td style={S.td}>{c.metric_type.replace(/_/g, ' ')}</td>
            <td style={S.td}>{c.as_of_date}</td>
            <td style={S.td}>{fmtAmount(c.original_amount, c.original_currency)}</td>
            <td style={S.td}>
              {c.included_in_total
                ? fmtHkd(c.hkd_amount)
                : c.exclusion_reason
                  ? <span style={{ color: '#9ca3af' }}>—</span>
                  : fmtHkd(c.hkd_amount)}
            </td>
            <td style={S.td}>
              {c.included_in_total
                ? <span style={{ color: '#166534', fontSize: 12, fontWeight: 600 }}>Contributing</span>
                : c.exclusion_reason
                  ? <span style={S.statusBadge(c.exclusion_reason)}>{statusLabel(c.exclusion_reason)}</span>
                  : <span style={{ color: '#9ca3af', fontSize: 12 }}>Excluded</span>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function RouteAPanel({
  result,
  label,
}: {
  result: IndividualPiMonetaryResult | CorporateRouteAResult;
  label: string;
}) {
  return (
    <div style={{ marginBottom: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
        <span style={{ fontSize: 13, fontWeight: 600, color: '#374151' }}>{label}</span>
        <span style={S.statusBadge(result.status)}>{statusLabel(result.status)}</span>
      </div>
      <div style={S.thresholdRow}>
        <div style={S.thresholdCard}>
          <div style={{ fontSize: 11, color: '#9ca3af', marginBottom: 2 }}>Threshold</div>
          <div style={{ fontSize: 15, fontWeight: 700 }}>{fmtHkd(result.threshold_hkd)}</div>
        </div>
        <div style={S.thresholdCard}>
          <div style={{ fontSize: 11, color: '#9ca3af', marginBottom: 2 }}>Confirmed Qualifying</div>
          <div style={{ fontSize: 15, fontWeight: 700, color: '#166534' }}>
            {fmtHkd(result.confirmed_qualifying_hkd)}
          </div>
        </div>
      </div>
      <EvidenceTable contributions={result.evidence_contributions} />
      {result.policy_warnings.length > 0 && (
        <div style={S.warningBox}>
          ⚠ Policy warnings: {result.policy_warnings.map(statusLabel).join('; ')}
        </div>
      )}
    </div>
  );
}

function RouteBPanel({ result }: { result: CorporateRouteBResult }) {
  return (
    <div style={{ marginBottom: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
        <span style={{ fontSize: 13, fontWeight: 600, color: '#374151' }}>Route B — Total Assets</span>
        <span style={S.statusBadge(result.status)}>{statusLabel(result.status)}</span>
      </div>
      <div style={S.thresholdRow}>
        <div style={S.thresholdCard}>
          <div style={{ fontSize: 11, color: '#9ca3af', marginBottom: 2 }}>Threshold</div>
          <div style={{ fontSize: 15, fontWeight: 700 }}>{fmtHkd(result.threshold_hkd)}</div>
        </div>
        <div style={S.thresholdCard}>
          <div style={{ fontSize: 11, color: '#9ca3af', marginBottom: 2 }}>Verified Total Assets</div>
          <div style={{ fontSize: 15, fontWeight: 700, color: '#166534' }}>
            {result.evidence_hkd !== null ? fmtHkd(result.evidence_hkd) : '—'}
          </div>
        </div>
      </div>
      <EvidenceTable contributions={result.evidence_contributions} />
      {result.policy_warnings.length > 0 && (
        <div style={S.warningBox}>
          ⚠ Policy warnings: {result.policy_warnings.map(statusLabel).join('; ')}
        </div>
      )}
    </div>
  );
}

function MonetaryResultPanel({ result }: { result: PiAssessmentResult }) {
  // ── Corporate standard: has route_a + route_b + overall_status (no .status) ─
  if ('route_a' in result && 'route_b' in result) {
    return (
      <div>
        <div style={{ marginBottom: 16, display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ fontSize: 13, color: '#6b7280' }}>Overall monetary status:</span>
          <span style={S.statusBadge(result.overall_status)}>{statusLabel(result.overall_status)}</span>
        </div>
        <RouteAPanel result={result.route_a} label="Route A — Portfolio (HKD 8M)" />
        <RouteBPanel result={result.route_b} />
      </div>
    );
  }

  // ── Individual portfolio route ─────────────────────────────────────────────
  if ('route' in result && result.route === 'INDIVIDUAL_PORTFOLIO') {
    return (
      <div>
        <div style={{ marginBottom: 16, display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ fontSize: 13, color: '#6b7280' }}>Overall monetary status:</span>
          <span style={S.statusBadge(result.status)}>{statusLabel(result.status)}</span>
        </div>
        <RouteAPanel result={result} label="Route A — Portfolio" />
      </div>
    );
  }

  // ── Remaining: ClassificationRequiredResult | ManualRouteResult | InstitutionalPiResult ─
  // All have .status and .classification_code
  const flat = result as { status: PiRouteStatus; classification_code?: string };

  if (flat.status === 'CLASSIFICATION_REQUIRED') {
    return (
      <div style={{ padding: '12px 0' }}>
        <span style={S.statusBadge('CLASSIFICATION_REQUIRED')}>{statusLabel('CLASSIFICATION_REQUIRED')}</span>
        <p style={{ fontSize: 13, color: '#6b7280', marginTop: 8 }}>
          A PI classification must be selected before the monetary assessment can be performed.
        </p>
      </div>
    );
  }

  if (flat.status === 'MANUAL_ROUTE_REQUIRED') {
    return (
      <div style={{ padding: '12px 0' }}>
        <span style={S.statusBadge('MANUAL_ROUTE_REQUIRED')}>Manual Route Required</span>
        <p style={{ fontSize: 13, color: '#6b7280', marginTop: 8 }}>
          Classification <strong>{(flat.classification_code ?? '').replace(/_/g, ' ')}</strong> requires
          manual review. Automated monetary calculation is not available in Phase 3C-1 for this route.
        </p>
      </div>
    );
  }

  if (flat.status === 'INSTITUTIONAL_REVIEW_REQUIRED') {
    return (
      <div style={{ padding: '12px 0' }}>
        <span style={S.statusBadge('INSTITUTIONAL_REVIEW_REQUIRED')}>Status Verification Required</span>
        <p style={{ fontSize: 13, color: '#6b7280', marginTop: 8 }}>
          Institutional Professional Investor status requires institutional verification.
          No monetary threshold calculation is applicable.
        </p>
      </div>
    );
  }

  return null;
}

function AllEvidenceTable({ evidence }: { evidence: PiFinancialEvidence[] }) {
  if (evidence.length === 0) {
    return <p style={{ color: '#9ca3af', fontSize: 13 }}>No PI financial evidence recorded for this case.</p>;
  }
  return (
    <table style={S.table}>
      <thead>
        <tr>
          <th style={S.th}>Metric</th>
          <th style={S.th}>Amount</th>
          <th style={S.th}>Currency</th>
          <th style={S.th}>As Of</th>
          <th style={S.th}>State</th>
        </tr>
      </thead>
      <tbody>
        {evidence.map((ev) => (
          <tr key={ev.id} style={ev.evidence_state === 'SUPERSEDED' ? { opacity: 0.55 } : undefined}>
            <td style={S.td}>{ev.metric_type.replace(/_/g, ' ')}</td>
            <td style={S.td}>
              {new Intl.NumberFormat('en-HK', { maximumFractionDigits: 2 }).format(ev.original_amount)}
            </td>
            <td style={S.td}>{ev.original_currency}</td>
            <td style={S.td}>{ev.as_of_date}</td>
            <td style={S.td}>
              <span style={{
                fontSize: 11,
                fontWeight: 600,
                color: ev.evidence_state === 'CURRENT' ? '#166534' : '#9ca3af',
              }}>
                {ev.evidence_state}
              </span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ─── Classification control (ADMIN / COMPLIANCE_OFFICER only) ─────────────────

type ClassifyStep = 'idle' | 'form' | 'confirm';

interface ClassifyState {
  step: ClassifyStep;
  selectedCode: string;
  note: string;
  loading: boolean;
  error: string | null;
}

const CLASSIFY_INIT: ClassifyState = {
  step: 'idle',
  selectedCode: '',
  note: '',
  loading: false,
  error: null,
};

function ClassificationControl({
  caseId,
  options,
  currentCode,
  onSuccess,
}: {
  caseId: string;
  options: PiClassificationOption[];
  currentCode: string | undefined;
  onSuccess: () => void;
}) {
  const [state, setState] = useState<ClassifyState>(CLASSIFY_INIT);

  const open = () =>
    setState({ ...CLASSIFY_INIT, step: 'form', selectedCode: currentCode ?? '' });
  const cancel = () => setState(CLASSIFY_INIT);

  const toConfirm = () => {
    if (!state.selectedCode) return;
    setState((s) => ({ ...s, step: 'confirm', error: null }));
  };

  const submit = async () => {
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const res = await fetch(`/api/cases/${caseId}/pi-classification`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          classification_code: state.selectedCode,
          note: state.note.trim() || undefined,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setState((s) => ({ ...s, loading: false, error: json?.error ?? `HTTP ${res.status}` }));
        return;
      }
      setState(CLASSIFY_INIT);
      onSuccess();
    } catch (err) {
      setState((s) => ({
        ...s,
        loading: false,
        error: err instanceof Error ? err.message : 'Request failed',
      }));
    }
  };

  const selectedOption = options.find((o) => o.classification_code === state.selectedCode);
  const btnLabel = currentCode ? 'Change PI Classification' : 'Set PI Classification';

  if (state.step === 'idle') {
    return (
      <button
        onClick={open}
        style={{
          marginTop: 12,
          padding: '6px 14px',
          fontSize: 12,
          fontWeight: 600,
          background: '#1d4ed8',
          color: '#fff',
          border: 'none',
          borderRadius: 5,
          cursor: 'pointer',
        }}
      >
        {btnLabel}
      </button>
    );
  }

  if (state.step === 'form') {
    return (
      <div style={{
        marginTop: 12,
        border: '1px solid #dbeafe',
        borderRadius: 7,
        padding: '14px 16px',
        background: '#f0f9ff',
      }}>
        <div style={{ fontSize: 13, fontWeight: 600, color: '#1e40af', marginBottom: 10 }}>
          {btnLabel}
        </div>

        <div style={{ marginBottom: 10 }}>
          <label style={{ fontSize: 12, color: '#374151', display: 'block', marginBottom: 4 }}>
            Classification
          </label>
          <select
            value={state.selectedCode}
            onChange={(e) => setState((s) => ({ ...s, selectedCode: e.target.value }))}
            style={{
              width: '100%',
              padding: '7px 10px',
              fontSize: 13,
              border: '1px solid #cbd5e1',
              borderRadius: 5,
              background: '#fff',
              color: '#1f2937',
            }}
          >
            <option value="">— Select classification —</option>
            {options.map((o) => (
              <option key={o.classification_code} value={o.classification_code}>
                {o.label} ({o.pi_tier})
              </option>
            ))}
          </select>
        </div>

        <div style={{ marginBottom: 12 }}>
          <label style={{ fontSize: 12, color: '#374151', display: 'block', marginBottom: 4 }}>
            Note <span style={{ color: '#9ca3af' }}>(optional)</span>
          </label>
          <textarea
            value={state.note}
            onChange={(e) => setState((s) => ({ ...s, note: e.target.value }))}
            rows={2}
            placeholder="Reason for classification selection…"
            style={{
              width: '100%',
              padding: '7px 10px',
              fontSize: 13,
              border: '1px solid #cbd5e1',
              borderRadius: 5,
              background: '#fff',
              color: '#1f2937',
              resize: 'vertical',
              boxSizing: 'border-box',
            }}
          />
        </div>

        {state.error && (
          <div style={{ color: '#991b1b', fontSize: 12, marginBottom: 8 }}>{state.error}</div>
        )}

        <div style={{ display: 'flex', gap: 8 }}>
          <button
            onClick={toConfirm}
            disabled={!state.selectedCode}
            style={{
              padding: '6px 14px',
              fontSize: 12,
              fontWeight: 600,
              background: state.selectedCode ? '#1d4ed8' : '#94a3b8',
              color: '#fff',
              border: 'none',
              borderRadius: 5,
              cursor: state.selectedCode ? 'pointer' : 'not-allowed',
            }}
          >
            Review &amp; Confirm
          </button>
          <button
            onClick={cancel}
            style={{
              padding: '6px 12px',
              fontSize: 12,
              background: 'transparent',
              color: '#6b7280',
              border: '1px solid #d1d5db',
              borderRadius: 5,
              cursor: 'pointer',
            }}
          >
            Cancel
          </button>
        </div>
      </div>
    );
  }

  // step === 'confirm'
  return (
    <div style={{
      marginTop: 12,
      border: '1px solid #fde68a',
      borderRadius: 7,
      padding: '14px 16px',
      background: '#fffbeb',
    }}>
      <div style={{ fontSize: 13, fontWeight: 600, color: '#92400e', marginBottom: 8 }}>
        Confirm Classification Change
      </div>
      <div style={{ fontSize: 12, color: '#78350f', marginBottom: 10, lineHeight: 1.6 }}>
        Setting classification to: <strong>{selectedOption?.label ?? state.selectedCode}</strong>
        {' '}({selectedOption?.pi_tier})<br />
        Changing the PI classification changes which monetary assessment route is evaluated.
        This action is recorded in the audit trail.
        {state.note && (
          <><br />Note: <em>{state.note}</em></>
        )}
      </div>

      {state.error && (
        <div style={{ color: '#991b1b', fontSize: 12, marginBottom: 8 }}>{state.error}</div>
      )}

      <div style={{ display: 'flex', gap: 8 }}>
        <button
          onClick={submit}
          disabled={state.loading}
          style={{
            padding: '6px 14px',
            fontSize: 12,
            fontWeight: 600,
            background: state.loading ? '#94a3b8' : '#15803d',
            color: '#fff',
            border: 'none',
            borderRadius: 5,
            cursor: state.loading ? 'not-allowed' : 'pointer',
          }}
        >
          {state.loading ? 'Saving…' : 'Confirm'}
        </button>
        <button
          onClick={() => setState((s) => ({ ...s, step: 'form', error: null }))}
          disabled={state.loading}
          style={{
            padding: '6px 12px',
            fontSize: 12,
            background: 'transparent',
            color: '#6b7280',
            border: '1px solid #d1d5db',
            borderRadius: 5,
            cursor: 'pointer',
          }}
        >
          Back
        </button>
      </div>
    </div>
  );
}

// ─── Main component ───────────────────────────────────────────────────────────

interface Props {
  caseId: string;
}

/** Named export used by V0 demo workspace (no caseId required — shows placeholder). */
export function PIAssessmentTab({ caseId }: Partial<Props> = {}) {
  if (!caseId) {
    return (
      <div style={{ padding: 24 }}>
        <div style={{
          background: '#f9fafb',
          border: '1px dashed #d1d5db',
          borderRadius: 8,
          padding: '32px',
          textAlign: 'center',
          color: '#9ca3af',
          fontSize: 13,
        }}>
          PI Assessment is available for live cases only.
        </div>
      </div>
    );
  }
  return <PIAssessment caseId={caseId} />;
}

export default function PIAssessment({ caseId }: Props) {
  const [data, setData]     = useState<PiAssessmentResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError]   = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/cases/${caseId}/pi-assessment`);
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error ?? `HTTP ${res.status}`);
      }
      const json: PiAssessmentResponse = await res.json();
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load PI assessment.');
    } finally {
      setLoading(false);
    }
  }, [caseId]);

  useEffect(() => { load(); }, [load]);

  if (loading) {
    return <div style={S.loading}>Loading PI assessment…</div>;
  }

  if (error) {
    return (
      <div style={{ padding: 24 }}>
        <div style={S.error}>
          <strong>Error loading PI assessment:</strong> {error}
        </div>
      </div>
    );
  }

  if (!data) return null;

  const overallStatus: PiRouteStatus = (() => {
    const r = data.monetary_result;
    if ('overall_status' in r) return r.overall_status;
    // All non-corporate results have .status
    return (r as { status: PiRouteStatus }).status;
  })();

  return (
    <div style={S.container}>

      {/* Disclaimer */}
      <div style={S.disclaimer}>
        ⚖ {data.disclaimer}
      </div>

      {/* 1. PI Classification */}
      <div style={S.section}>
        <div style={S.sectionTitle}>1 — PI Classification</div>
        {data.classification ? (
          <>
            <div style={S.metaRow}>
              <span style={S.label}>Classification</span>
              <span style={S.classificationBadge}>{data.classification.label}</span>
            </div>
            <div style={S.metaRow}>
              <span style={S.label}>Code</span>
              <span style={S.value}>{data.classification.classification_code}</span>
            </div>
            <div style={S.metaRow}>
              <span style={S.label}>Tier</span>
              <span style={S.value}>{data.classification.pi_tier}</span>
            </div>
            <div style={S.metaRow}>
              <span style={S.label}>Set by</span>
              <span style={S.value}>{data.classification.selected_by}</span>
            </div>
            <div style={S.metaRow}>
              <span style={S.label}>Set at</span>
              <span style={S.value}>{new Date(data.classification.selected_at).toLocaleString()}</span>
            </div>
            {data.classification.note && (
              <div style={S.metaRow}>
                <span style={S.label}>Note</span>
                <span style={S.value}>{data.classification.note}</span>
              </div>
            )}
          </>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={S.statusBadge('CLASSIFICATION_REQUIRED')}>Classification Required</span>
            <span style={{ fontSize: 13, color: '#6b7280' }}>
              No PI classification has been set for this case.
            </span>
          </div>
        )}

        {/* Write control — ADMIN / COMPLIANCE_OFFICER only */}
        {CLASSIFICATION_WRITE_ROLES.includes(data.caller_role) && (
          <ClassificationControl
            caseId={caseId}
            options={data.available_classifications}
            currentCode={data.classification?.classification_code}
            onSuccess={load}
          />
        )}
      </div>

      {/* 2. Monetary Assessment (overall) */}
      <div style={S.section}>
        <div style={S.sectionTitle}>2 — Monetary Assessment</div>
        <div style={S.metaRow}>
          <span style={S.label}>Assessed at</span>
          <span style={S.value}>{new Date(data.assessed_at).toLocaleString()} (UTC)</span>
        </div>
        <div style={S.metaRow}>
          <span style={S.label}>Overall status</span>
          <span style={S.statusBadge(overallStatus)}>{statusLabel(overallStatus)}</span>
        </div>
        <div style={S.metaRow}>
          <span style={S.label}>Age policy</span>
          <span style={S.value}>
            {data.policy.max_evidence_age_months} months rolling — evidence must be dated on or
            after {data.assessed_at.slice(0, 10)} minus {data.policy.max_evidence_age_months} months
          </span>
        </div>
        <div style={S.metaRow}>
          <span style={S.label}>Multi-statement</span>
          <span style={S.value}>
            {data.policy.multi_statement_same_calendar_month
              ? 'Multiple statements must share the same calendar month'
              : 'No calendar-month grouping requirement'}
          </span>
        </div>
      </div>

      {/* 3 + 4. Route A / Route B panels */}
      <div style={S.section}>
        <div style={S.sectionTitle}>3–4 — Threshold Evaluation</div>
        <MonetaryResultPanel result={data.monetary_result} />
      </div>

      {/* 5. Supporting Financial Evidence */}
      <div style={S.section}>
        <div style={S.sectionTitle}>5 — Supporting Financial Evidence</div>
        <AllEvidenceTable evidence={data.financial_evidence} />
      </div>

      {/* 6. Policy Warnings */}
      {data.active_fx_conversions.length > 0 || data.active_eligibility_assessments.length > 0 ? (
        <div style={S.section}>
          <div style={S.sectionTitle}>6 — Human Assessments</div>
          {data.active_eligibility_assessments.length > 0 && (
            <>
              <p style={{ fontSize: 12, color: '#6b7280', marginBottom: 8 }}>
                Active eligibility assessments ({data.active_eligibility_assessments.length}):
              </p>
              <table style={S.table}>
                <thead>
                  <tr>
                    <th style={S.th}>Evidence ID</th>
                    <th style={S.th}>Qualifying</th>
                    <th style={S.th}>Basis</th>
                    <th style={S.th}>Assessed</th>
                  </tr>
                </thead>
                <tbody>
                  {data.active_eligibility_assessments.map((ea) => (
                    <tr key={ea.id}>
                      <td style={S.td}><code style={{ fontSize: 11 }}>{ea.pi_financial_evidence_id.slice(0, 8)}…</code></td>
                      <td style={S.td}>{ea.is_qualifying ? '✓ Yes' : '✗ No'}</td>
                      <td style={S.td}>{ea.eligibility_basis}</td>
                      <td style={S.td}>{new Date(ea.assessed_at).toLocaleDateString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          {data.active_fx_conversions.length > 0 && (
            <>
              <p style={{ fontSize: 12, color: '#6b7280', marginTop: 12, marginBottom: 8 }}>
                Active FX conversions ({data.active_fx_conversions.length}):
              </p>
              <table style={S.table}>
                <thead>
                  <tr>
                    <th style={S.th}>Evidence ID</th>
                    <th style={S.th}>HKD Equivalent</th>
                    <th style={S.th}>Rate Source</th>
                    <th style={S.th}>Rate Date</th>
                  </tr>
                </thead>
                <tbody>
                  {data.active_fx_conversions.map((fx) => (
                    <tr key={fx.id}>
                      <td style={S.td}><code style={{ fontSize: 11 }}>{fx.pi_financial_evidence_id.slice(0, 8)}…</code></td>
                      <td style={S.td}>{fmtHkd(fx.hkd_equivalent)}</td>
                      <td style={S.td}>{fx.fx_rate_source}</td>
                      <td style={S.td}>{fx.fx_rate_date}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </div>
      ) : null}

      {/* 7. Future CPI — Placeholder only */}
      <div style={S.section}>
        <div style={S.sectionTitle}>7 — Corporate Professional Investor Assessment</div>
        <div style={S.placeholder}>
          Corporate Professional Investor (CPI) questionnaire — Phase 3C-2.
          Not yet implemented. Monetary eligibility does not constitute a CPI assessment.
        </div>
      </div>

    </div>
  );
}
