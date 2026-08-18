'use client';
/**
 * KYC Tab — Phase 3B
 *
 * IMPORTANT LANGUAGE CONSTRAINTS (enforced throughout this file)
 * ─────────────────────────────────────────────────────────────
 * • This tab shows DOCUMENTARY EVIDENCE COVERAGE and DOCUMENTARY EVIDENCE
 *   CONSISTENCY only. It does NOT show KYC approval, client approval, PI
 *   determination, AML risk, suitability, or compliance sign-off.
 * • "COMPLETE" means all configured documentary requirements are satisfied.
 *   It does NOT mean "KYC approved" or "client approved".
 * • "CURRENT" / "SUPERSEDED" describe extraction version recency — not a
 *   KYC determination.
 * • Do NOT add language implying a regulatory conclusion.
 *
 * SECTIONS (live tab)
 * ───────────────────
 * 1. Documentary KYC Status — disclaimer + summary cards
 * 2. Requirement Checks — per-rule status table
 * 3. Consistency Checks — per-rule consistency result
 * 4. Verified Document Evidence — Phase 3A evidence (preserved)
 */

import React, { useState, useEffect } from 'react';
import type {
  KycEvidenceResponse,
  KycCompletenessResponse,
  KycRequirementResult,
  KycConsistencyResult,
  RequirementStatus,
  ConsistencyStatus,
} from '@/types/database';

// ─── Public component ──────────────────────────────────────────────────────────

interface KYCTabProps {
  caseId?: string;
}

export function KYCTab({ caseId }: KYCTabProps = {}) {
  if (caseId) {
    return <KYCLiveTab caseId={caseId} />;
  }
  return <KYCDemoTab />;
}

// ─── Live tab ─────────────────────────────────────────────────────────────────

// ─── KYC-linked exception creation (Phase 3E-2) ───────────────────────────────

interface KycExceptionPrefill {
  category: string;
  source_type: 'KYC_REQUIREMENT' | 'KYC_CONSISTENCY';
  source_reference_code: string;
  subject: string;
  details: string;
}

function KYCExceptionCreateModal({
  caseId,
  prefill,
  onClose,
  onCreated,
}: {
  caseId: string;
  prefill: KycExceptionPrefill;
  onClose: () => void;
  onCreated: () => void;
}) {
  const [step, setStep]     = useState<'form' | 'confirm'>('form');
  const [form, setForm]     = useState(prefill);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError]   = useState('');

  const input: React.CSSProperties = {
    display: 'block', width: '100%', marginTop: 4, border: '1px solid #d8dfeb',
    borderRadius: 6, padding: '8px 10px', fontSize: 12, color: '#162238', boxSizing: 'border-box',
  };

  const handleSubmit = async () => {
    setSubmitting(true);
    setError('');
    try {
      const res = await fetch(`/api/cases/${caseId}/exceptions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, confirmed: true }),
      });
      const data = await res.json();
      if (!res.ok) { setError(data.error ?? 'Unable to create exception'); return; }
      onCreated();
      onClose();
    } catch { setError('Network error. Please try again.'); }
    finally { setSubmitting(false); }
  };

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
      <div style={{ background: '#fff', borderRadius: 12, padding: 24, width: 460, maxWidth: '92vw', boxShadow: '0 8px 40px rgba(0,0,0,0.22)', maxHeight: '90vh', overflowY: 'auto' }}>
        <div style={{ fontSize: 14, fontWeight: 700, color: '#162238', marginBottom: 4 }}>Create KYC Exception</div>
        <div style={{ fontSize: 11, color: '#657086', marginBottom: 14, lineHeight: 1.5 }}>
          Raise an exception for this KYC {form.source_type === 'KYC_REQUIREMENT' ? 'requirement gap' : 'consistency issue'}.
          Review the prefilled details and confirm.
        </div>

        {step === 'form' ? (
          <>
            <label style={{ display: 'block', fontSize: 10, fontWeight: 600, color: '#4c5870', marginBottom: 8 }}>
              Category
              <select value={form.category} onChange={e => setForm(f => ({ ...f, category: e.target.value }))} style={input}>
                <option value="MISSING_DOCUMENT">Missing Document</option>
                <option value="MISSING_EVIDENCE">Missing Evidence</option>
                <option value="INFORMATION_REQUEST">Information Request</option>
                <option value="COMPLIANCE_CONCERN">Compliance Concern</option>
                <option value="OTHER">Other</option>
              </select>
            </label>
            <label style={{ display: 'block', fontSize: 10, fontWeight: 600, color: '#4c5870', marginBottom: 8 }}>
              Source Type
              <input readOnly value={form.source_type.replace(/_/g, ' ')} style={{ ...input, background: '#f5f7fb', color: '#657086' }} />
            </label>
            <label style={{ display: 'block', fontSize: 10, fontWeight: 600, color: '#4c5870', marginBottom: 8 }}>
              Source Reference Code
              <input readOnly value={form.source_reference_code} style={{ ...input, background: '#f5f7fb', color: '#657086', fontFamily: 'monospace', fontSize: 11 }} />
            </label>
            <label style={{ display: 'block', fontSize: 10, fontWeight: 600, color: '#4c5870', marginBottom: 8 }}>
              Subject *
              <input value={form.subject} onChange={e => setForm(f => ({ ...f, subject: e.target.value }))} style={input} />
            </label>
            <label style={{ display: 'block', fontSize: 10, fontWeight: 600, color: '#4c5870', marginBottom: 14 }}>
              Details (optional)
              <textarea value={form.details} onChange={e => setForm(f => ({ ...f, details: e.target.value }))} rows={3} style={{ ...input, resize: 'vertical', marginTop: 4 }} />
            </label>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                onClick={() => { if (!form.subject.trim()) { setError('Subject is required'); return; } setError(''); setStep('confirm'); }}
                style={{ border: 'none', background: '#1268e6', color: '#fff', borderRadius: 6, padding: '7px 14px', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}
              >Review & Confirm →</button>
              <button onClick={onClose} style={{ border: 'none', background: '#eef2f7', color: '#4c5870', borderRadius: 6, padding: '7px 14px', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}>Cancel</button>
            </div>
            {error && <div style={{ fontSize: 11, color: '#b32626', marginTop: 8 }}>{error}</div>}
          </>
        ) : (
          <>
            <div style={{ fontSize: 11, color: '#a05000', fontWeight: 600, marginBottom: 8 }}>⚠ Confirm exception creation</div>
            <div style={{ background: '#fff', border: '1px solid #d8dfeb', borderRadius: 8, padding: 12, marginBottom: 14 }}>
              <div style={{ fontSize: 10, color: '#657086' }}>Category</div>
              <div style={{ fontSize: 12, fontWeight: 600, color: '#162238', marginBottom: 5 }}>{form.category.replace(/_/g, ' ')}</div>
              <div style={{ fontSize: 10, color: '#657086' }}>Source</div>
              <div style={{ fontSize: 12, color: '#162238', marginBottom: 5 }}>{form.source_type.replace(/_/g, ' ')} · {form.source_reference_code}</div>
              <div style={{ fontSize: 10, color: '#657086' }}>Subject</div>
              <div style={{ fontSize: 12, color: '#162238' }}>{form.subject}</div>
              {form.details && (
                <>
                  <div style={{ fontSize: 10, color: '#657086', marginTop: 5 }}>Details</div>
                  <div style={{ fontSize: 12, color: '#162238' }}>{form.details}</div>
                </>
              )}
            </div>
            {error && <div style={{ fontSize: 11, color: '#b32626', marginBottom: 8 }}>{error}</div>}
            <div style={{ display: 'flex', gap: 8 }}>
              <button onClick={handleSubmit} disabled={submitting}
                style={{ border: 'none', background: submitting ? '#b3cff7' : '#1268e6', color: '#fff', borderRadius: 6, padding: '7px 14px', fontSize: 11, fontWeight: 600, cursor: submitting ? 'default' : 'pointer' }}>
                {submitting ? 'Raising…' : 'Confirm — Raise Exception'}
              </button>
              <button onClick={() => setStep('form')} style={{ border: 'none', background: '#eef2f7', color: '#4c5870', borderRadius: 6, padding: '7px 14px', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}>← Back</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ─── Live tab ─────────────────────────────────────────────────────────────────

function KYCLiveTab({ caseId }: { caseId: string }) {
  const [completeness, setCompleteness] = useState<KycCompletenessResponse | null>(null);
  const [evidence, setEvidence]         = useState<KycEvidenceResponse[]>([]);
  const [loading, setLoading]           = useState(true);
  const [error, setError]               = useState<string | null>(null);
  const [showSuperseded, setShowSuperseded] = useState(false);
  // KYC-linked exception creation (Phase 3E-2)
  const [exceptionPrefill, setExceptionPrefill] = useState<KycExceptionPrefill | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    Promise.all([
      fetch(`/api/cases/${caseId}/kyc-completeness`).then(r => {
        if (!r.ok) throw new Error(`Completeness API HTTP ${r.status}`);
        return r.json();
      }),
      fetch(`/api/cases/${caseId}/kyc-evidence`).then(r => {
        if (!r.ok) throw new Error(`Evidence API HTTP ${r.status}`);
        return r.json();
      }),
    ])
      .then(([compData, evData]) => {
        if (cancelled) return;
        if (compData.error) throw new Error(compData.error);
        if (evData.error)   throw new Error(evData.error);
        setCompleteness(compData as KycCompletenessResponse);
        setEvidence((evData.evidence ?? []) as KycEvidenceResponse[]);
      })
      .catch(err => {
        if (!cancelled) setError(err?.message ?? 'Failed to load KYC data');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => { cancelled = true; };
  }, [caseId]);

  if (loading) {
    return (
      <div style={{ padding: 24, color: '#657086', fontSize: 12 }}>Loading…</div>
    );
  }

  if (error) {
    return (
      <div style={{ padding: 16 }}>
        <div style={{
          background: '#fdf3f3', border: '1px solid #f2c4c4', borderRadius: 8,
          padding: '12px 16px', fontSize: 12, color: '#b32626',
        }}>
          Failed to load KYC data: {error}
        </div>
      </div>
    );
  }

  const currentFacts    = evidence.filter(f => f.evidence_state === 'CURRENT');
  const supersededFacts = evidence.filter(f => f.evidence_state === 'SUPERSEDED');

  const handleCreateExceptionForReq = (req: KycRequirementResult) => {
    // R2-8: DOCUMENT_PRESENT gaps → MISSING_DOCUMENT; all other gap types → MISSING_EVIDENCE
    const category = req.kind === 'DOCUMENT_PRESENT' ? 'MISSING_DOCUMENT' : 'MISSING_EVIDENCE';
    setExceptionPrefill({
      category,
      source_type: 'KYC_REQUIREMENT',
      source_reference_code: req.requirementCode,
      subject: `KYC requirement gap: ${req.label}`,
      details: `Status: ${req.status}. Requirement code: ${req.requirementCode}.`,
    });
  };

  const handleCreateExceptionForConsistency = (rule: KycConsistencyResult) => {
    setExceptionPrefill({
      category: 'COMPLIANCE_CONCERN',
      source_type: 'KYC_CONSISTENCY',
      source_reference_code: rule.ruleCode,
      subject: `KYC consistency issue: ${rule.label}`,
      details: `Consistency status: ${rule.status}. Rule code: ${rule.ruleCode}.`,
    });
  };

  return (
    <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* KYC exception creation modal (Phase 3E-2) */}
      {exceptionPrefill && (
        <KYCExceptionCreateModal
          caseId={caseId}
          prefill={exceptionPrefill}
          onClose={() => setExceptionPrefill(null)}
          onCreated={() => setExceptionPrefill(null)}
        />
      )}

      {/* ═══════════════════════════════════════════════════════════════════════
          SECTION 1 — DOCUMENTARY KYC STATUS
          ═══════════════════════════════════════════════════════════════════════ */}

      {/* Disclaimer */}
      <div style={{
        background: '#f5f7fb',
        border: '1px solid #d6dde8',
        borderRadius: 8,
        padding: '10px 14px',
        fontSize: 11,
        color: '#4b5870',
        lineHeight: 1.55,
      }}>
        <strong style={{ color: '#162238' }}>
          Documentary completeness and consistency checks only.
        </strong>{' '}
        This does not constitute KYC approval, Professional Investor determination,
        AML risk assessment, suitability approval, or compliance sign-off.
      </div>

      {/* Summary cards */}
      {completeness && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10 }}>
          <SummaryCard
            title="Evidence Requirements"
            value={`${completeness.coverage.satisfiedCount} / ${completeness.coverage.requiredCount} satisfied`}
            subValue={`${completeness.coverage.unsatisfiedCount} unsatisfied`}
            accent="#162238"
          />
          <SummaryCard
            title="Coverage Status"
            value={completeness.coverage.status === 'COMPLETE' ? 'COMPLETE' : 'INCOMPLETE'}
            valueColor={completeness.coverage.status === 'COMPLETE' ? '#167641' : '#b32626'}
            subValue="Documentary evidence only"
          />
          <SummaryCard
            title="Consistency"
            value={consistencyLabel(completeness.consistency.status)}
            valueColor={consistencyColor(completeness.consistency.status)}
            subValue={`${completeness.consistency.rules.length} rule${completeness.consistency.rules.length !== 1 ? 's' : ''}`}
          />
          <SummaryCard
            title="As-of Date"
            value={completeness.asOfDate}
            subValue="Server UTC date"
          />
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════════════════
          SECTION 2 — REQUIREMENT CHECKS
          ═══════════════════════════════════════════════════════════════════════ */}

      {completeness && (
        <SectionCard title="Requirement Checks" count={completeness.coverage.requirements.length}>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
              <thead>
                <tr style={{ background: '#f9fafb' }}>
                  {['Requirement', 'Type', 'Status', 'Evidence', 'Freshness', 'Follow-up'].map(h => (
                    <th key={h} style={thStyle}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {completeness.coverage.requirements.map((req, i) => (
                  <RequirementRow
                    key={req.requirementCode}
                    req={req}
                    last={i === completeness.coverage.requirements.length - 1}
                    onCreateException={handleCreateExceptionForReq}
                  />
                ))}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}

      {/* ═══════════════════════════════════════════════════════════════════════
          SECTION 3 — CONSISTENCY CHECKS
          ═══════════════════════════════════════════════════════════════════════ */}

      {completeness && completeness.consistency.rules.length > 0 && (
        <SectionCard title="Consistency Checks" count={completeness.consistency.rules.length}>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
              <thead>
                <tr style={{ background: '#f9fafb' }}>
                  {['Rule', 'Canonical Keys', 'Sources', 'Result'].map(h => (
                    <th key={h} style={thStyle}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {completeness.consistency.rules.map((rule, i) => (
                  <ConsistencyRow
                    key={rule.ruleCode}
                    rule={rule}
                    last={i === completeness.consistency.rules.length - 1}
                    onCreateException={handleCreateExceptionForConsistency}
                  />
                ))}
              </tbody>
            </table>
          </div>
          {completeness.consistency.status === 'REVIEW_REQUIRED' && (
            <div style={{
              margin: '10px 12px 12px',
              padding: '8px 12px',
              background: '#fdf3f3',
              border: '1px solid #f2c4c4',
              borderRadius: 6,
              fontSize: 11,
              color: '#7a1a1a',
            }}>
              Current documentary evidence contains differing values. Human review required.
              Do not automatically select a winning value.
            </div>
          )}
        </SectionCard>
      )}

      {/* ═══════════════════════════════════════════════════════════════════════
          SECTION 4 — VERIFIED DOCUMENT EVIDENCE (Phase 3A — preserved)
          ═══════════════════════════════════════════════════════════════════════ */}

      <SectionCard title="Verified Document Evidence" count={evidence.length}>

        {/* Disclaimer for this section */}
        <div style={{
          margin: '0 0 10px',
          padding: '8px 12px',
          background: '#f5f7fb',
          border: '1px solid #d6dde8',
          borderRadius: 6,
          fontSize: 10,
          color: '#4b5870',
          lineHeight: 1.5,
        }}>
          Each row records a value confirmed or corrected by a reviewer from a specific document
          extraction. This is source evidence only — it does not constitute a KYC determination
          or satisfy any regulatory threshold.
        </div>

        {/* Current evidence */}
        <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, overflow: 'hidden', marginBottom: 10 }}>
          <div style={{
            padding: '8px 12px', background: '#f9fafb',
            borderBottom: currentFacts.length > 0 ? '1px solid #e1e6ef' : 'none',
            display: 'flex', alignItems: 'center', gap: 8,
          }}>
            <span style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em', color: '#162238' }}>
              Evidence from Current Extractions
            </span>
            <CountPill value={currentFacts.length} color="#e0f4fa" text="#0e6f8e" />
          </div>
          {currentFacts.length === 0 ? (
            <div style={{ padding: '14px 12px', fontSize: 11, color: '#657086' }}>
              No confirmed evidence from current extractions. Verify document fields to populate this section.
            </div>
          ) : (
            <EvidenceTable rows={currentFacts} />
          )}
        </div>

        {/* Superseded evidence (collapsible) */}
        {supersededFacts.length > 0 && (
          <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, overflow: 'hidden' }}>
            <button
              onClick={() => setShowSuperseded(s => !s)}
              style={{
                width: '100%', background: '#f9fafb', border: 'none', cursor: 'pointer',
                padding: '8px 12px', textAlign: 'left',
                borderBottom: showSuperseded ? '1px solid #e1e6ef' : 'none',
                display: 'flex', alignItems: 'center', gap: 8,
              }}
            >
              <span style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em', color: '#657086' }}>
                Evidence from Superseded Extractions
              </span>
              <CountPill value={supersededFacts.length} color="#f0f5ff" text="#3b5dbd" />
              <span style={{ marginLeft: 'auto', color: '#657086', fontSize: 10 }}>
                {showSuperseded ? '▲ Hide' : '▼ Show'}
              </span>
            </button>
            {showSuperseded && (
              <>
                <div style={{
                  padding: '5px 12px 7px', fontSize: 10, color: '#657086',
                  background: '#fffdf0', borderBottom: '1px solid #f0e9c4',
                }}>
                  These facts were created from an earlier extraction version. Historical evidence
                  is retained permanently for audit purposes.
                </div>
                <EvidenceTable rows={supersededFacts} dimmed />
              </>
            )}
          </div>
        )}

        {evidence.length === 0 && (
          <div style={{
            border: '1px solid #e1e6ef', borderRadius: 8, padding: '18px 14px',
            fontSize: 12, color: '#657086', textAlign: 'center',
          }}>
            No confirmed evidence yet. Review and confirm fields in the Documents tab to generate evidence.
          </div>
        )}
      </SectionCard>

    </div>
  );
}

// ─── Section card wrapper ──────────────────────────────────────────────────────

function SectionCard({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  return (
    <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, overflow: 'hidden' }}>
      <div style={{
        padding: '10px 14px', background: '#f9fafb', borderBottom: '1px solid #e1e6ef',
        display: 'flex', alignItems: 'center', gap: 8,
      }}>
        <span style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em', color: '#162238' }}>
          {title}
        </span>
        <CountPill value={count} color="#e0f4fa" text="#0e6f8e" />
      </div>
      <div style={{ padding: 12 }}>
        {children}
      </div>
    </div>
  );
}

// ─── Summary card ─────────────────────────────────────────────────────────────

function SummaryCard({
  title, value, subValue, valueColor, accent,
}: {
  title: string; value: string; subValue?: string; valueColor?: string; accent?: string;
}) {
  return (
    <div style={{
      border: '1px solid #e1e6ef', borderRadius: 8, padding: '12px 14px',
      background: '#fafbfd',
    }}>
      <div style={{ fontSize: 9, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em', color: '#657086', marginBottom: 6 }}>
        {title}
      </div>
      <div style={{ fontSize: 13, fontWeight: 700, color: valueColor ?? accent ?? '#162238', marginBottom: 3 }}>
        {value}
      </div>
      {subValue && (
        <div style={{ fontSize: 10, color: '#8a9ab5' }}>{subValue}</div>
      )}
    </div>
  );
}

// ─── Requirement row ──────────────────────────────────────────────────────────

const UNSATISFIED_REQ_STATUSES = new Set(['MISSING', 'SUPERSEDED_ONLY', 'STALE', 'FUTURE_DATED']);

function RequirementRow({
  req, last, onCreateException,
}: {
  req: KycRequirementResult;
  last: boolean;
  onCreateException?: (req: KycRequirementResult) => void;
}) {
  const isUnsatisfied = UNSATISFIED_REQ_STATUSES.has(req.status);
  return (
    <tr style={{ borderBottom: last ? 'none' : '1px solid #f0f3f8' }}>
      <td style={{ ...tdStyle, fontWeight: 600 }}>{req.label}</td>
      <td style={tdStyle}>
        <KindBadge kind={req.kind} />
      </td>
      <td style={tdStyle}>
        <RequirementBadge status={req.status} />
      </td>
      <td style={{ ...tdStyle, color: '#657086', fontSize: 10 }}>
        {req.kind === 'DOCUMENT_PRESENT'
          ? req.qualifyingEvidenceCount > 0
            ? `${req.qualifyingEvidenceCount} doc${req.qualifyingEvidenceCount !== 1 ? 's' : ''}`
            : '—'
          : req.qualifyingEvidenceCount > 0
            ? `${req.qualifyingEvidenceCount} current`
            : req.historicalEvidenceCount > 0
              ? `${req.historicalEvidenceCount} superseded`
              : '—'
        }
      </td>
      <td style={{ ...tdStyle, color: '#657086', fontSize: 10 }}>
        {req.kind === 'EVIDENCE_FRESHNESS' && req.maxAgeDays !== null
          ? req.ageDays !== null
            ? `${req.ageDays}d / ${req.maxAgeDays}d max`
            : `max ${req.maxAgeDays}d`
          : '—'
        }
      </td>
      <td style={{ ...tdStyle, color: '#7a1a1a', fontSize: 10, fontStyle: req.followUpText ? 'normal' : 'italic' }}>
        {req.followUpText ?? <span style={{ color: '#aab4c4' }}>—</span>}
      </td>
      {onCreateException && (
        <td style={{ ...tdStyle }}>
          {isUnsatisfied && (
            <button
              onClick={() => onCreateException(req)}
              style={{ border: '1px solid #f5c6c6', background: '#fdf2f2', color: '#b32626', borderRadius: 5, padding: '2px 7px', fontSize: 9, fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap' }}
            >
              Create exception
            </button>
          )}
        </td>
      )}
    </tr>
  );
}

// ─── Consistency row ──────────────────────────────────────────────────────────

function ConsistencyRow({
  rule, last, onCreateException,
}: {
  rule: KycConsistencyResult;
  last: boolean;
  onCreateException?: (rule: KycConsistencyResult) => void;
}) {
  // R2-8: CONFLICT is the correct status that signals a consistency anomaly requiring an exception
  const isIssue = (rule.status as string) === 'CONFLICT';
  return (
    <tr style={{ borderBottom: last ? 'none' : '1px solid #f0f3f8' }}>
      <td style={{ ...tdStyle, fontWeight: 600 }}>{rule.label}</td>
      <td style={{ ...tdStyle, fontFamily: 'monospace', fontSize: 10 }}>
        {rule.canonicalKeys.join(', ')}
      </td>
      <td style={{ ...tdStyle, color: '#657086', fontSize: 10 }}>
        {rule.distinctSourceDocumentCount > 0
          ? `${rule.distinctSourceDocumentCount} doc${rule.distinctSourceDocumentCount !== 1 ? 's' : ''}`
          : '—'
        }
      </td>
      <td style={tdStyle}>
        <ConsistencyBadge status={rule.status} />
      </td>
      {onCreateException && (
        <td style={tdStyle}>
          {isIssue && (
            <button
              onClick={() => onCreateException(rule)}
              style={{ border: '1px solid #f5c6c6', background: '#fdf2f2', color: '#b32626', borderRadius: 5, padding: '2px 7px', fontSize: 9, fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap' }}
            >
              Create exception
            </button>
          )}
        </td>
      )}
    </tr>
  );
}

// ─── Evidence table (Phase 3A — preserved) ────────────────────────────────────

function EvidenceTable({ rows, dimmed }: { rows: KycEvidenceResponse[]; dimmed?: boolean }) {
  return (
    <div style={{ overflowX: 'auto' }}>
      <table style={{
        width: '100%', borderCollapse: 'collapse',
        fontSize: 11, color: dimmed ? '#7a8fa8' : '#162238',
      }}>
        <thead>
          <tr style={{ background: '#f9fafb' }}>
            {['Canonical Field', 'Effective Value', 'Type', 'Doc Type', 'Extraction v.', 'Verification', 'Reviewed By', 'Reviewed At'].map(h => (
              <th key={h} style={thStyle}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((fact, i) => (
            <tr key={fact.id} style={{ borderBottom: i < rows.length - 1 ? '1px solid #f0f3f8' : 'none' }}>
              <td style={{ padding: '8px 10px', fontWeight: 600, fontFamily: 'monospace', fontSize: 10 }}>
                {fact.canonical_key}
              </td>
              <td style={{ padding: '8px 10px', maxWidth: 220, wordBreak: 'break-word' }}>
                {formatEffectiveValue(fact)}
              </td>
              <td style={{ padding: '8px 10px' }}>
                <span style={{ background: '#f0f5ff', color: '#3b5dbd', borderRadius: 4, fontSize: 9, fontWeight: 700, padding: '2px 6px' }}>
                  {fact.value_type}
                </span>
              </td>
              <td style={{ padding: '8px 10px', color: '#657086', fontSize: 10 }}>{fact.source.document_type}</td>
              <td style={{ padding: '8px 10px', color: '#657086', fontSize: 10, textAlign: 'center' }}>v{fact.source.extraction_version}</td>
              <td style={{ padding: '8px 10px' }}>
                <VerifBadge status={fact.source.verification_status} />
              </td>
              <td style={{ padding: '8px 10px', color: '#657086', fontSize: 10, whiteSpace: 'nowrap' }}>
                {fact.source.verified_by_name}
              </td>
              <td style={{ padding: '8px 10px', color: '#657086', fontSize: 10, whiteSpace: 'nowrap' }}>
                {formatDate(fact.source.verified_at)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ─── Badges ───────────────────────────────────────────────────────────────────

function RequirementBadge({ status }: { status: RequirementStatus }) {
  const map: Record<RequirementStatus, { bg: string; color: string; label: string }> = {
    SATISFIED:       { bg: '#eefaf3', color: '#167641', label: 'SATISFIED' },
    MISSING:         { bg: '#fdf3f3', color: '#b32626', label: 'MISSING' },
    SUPERSEDED_ONLY: { bg: '#fff8e6', color: '#7a5800', label: 'SUPERSEDED ONLY' },
    STALE:           { bg: '#fff3e8', color: '#a04400', label: 'STALE' },
    FUTURE_DATED:    { bg: '#f3eeff', color: '#4a1d8c', label: 'FUTURE DATED' },
  };
  const s = map[status] ?? { bg: '#f5f7fb', color: '#657086', label: status };
  return (
    <span style={{ background: s.bg, color: s.color, borderRadius: 4, fontSize: 9, fontWeight: 700, padding: '2px 6px', whiteSpace: 'nowrap' }}>
      {s.label}
    </span>
  );
}

function ConsistencyBadge({ status }: { status: ConsistencyStatus }) {
  const map: Record<ConsistencyStatus, { bg: string; color: string; label: string }> = {
    CONSISTENT:           { bg: '#eefaf3', color: '#167641', label: 'CONSISTENT' },
    CONFLICT:             { bg: '#fdf3f3', color: '#b32626', label: 'CONFLICT' },
    INSUFFICIENT_EVIDENCE: { bg: '#f5f7fb', color: '#657086', label: 'INSUFFICIENT EVIDENCE' },
  };
  const s = map[status] ?? { bg: '#f5f7fb', color: '#657086', label: status };
  return (
    <span style={{ background: s.bg, color: s.color, borderRadius: 4, fontSize: 9, fontWeight: 700, padding: '2px 6px', whiteSpace: 'nowrap' }}>
      {s.label}
    </span>
  );
}

function KindBadge({ kind }: { kind: string }) {
  const map: Record<string, string> = {
    DOCUMENT_PRESENT:   'DOC PRESENT',
    EVIDENCE_PRESENT:   'EVIDENCE',
    EVIDENCE_FRESHNESS: 'FRESHNESS',
  };
  return (
    <span style={{ background: '#f0f5ff', color: '#3b5dbd', borderRadius: 4, fontSize: 9, fontWeight: 700, padding: '2px 6px', whiteSpace: 'nowrap' }}>
      {map[kind] ?? kind}
    </span>
  );
}

function VerifBadge({ status }: { status: string }) {
  const isConfirmed = status === 'CONFIRMED';
  return (
    <span style={{
      background: isConfirmed ? '#eefaf3' : '#f0f5ff',
      color:      isConfirmed ? '#167641' : '#3b5dbd',
      borderRadius: 4, fontSize: 9, fontWeight: 700, padding: '2px 6px',
    }}>
      {status}
    </span>
  );
}

function CountPill({ value, color, text }: { value: number; color: string; text: string }) {
  return (
    <span style={{ background: color, color: text, borderRadius: 8, fontSize: 9, fontWeight: 700, padding: '1px 6px' }}>
      {value}
    </span>
  );
}

// ─── Consistency status helpers ───────────────────────────────────────────────

function consistencyLabel(status: string): string {
  switch (status) {
    case 'REVIEW_REQUIRED':       return 'REVIEW REQUIRED';
    case 'NO_CONFLICTS_DETECTED': return 'NO CONFLICTS DETECTED';
    case 'NOT_EVALUABLE':         return 'NOT EVALUABLE';
    default:                      return status;
  }
}

function consistencyColor(status: string): string {
  switch (status) {
    case 'REVIEW_REQUIRED':       return '#b32626';
    case 'NO_CONFLICTS_DETECTED': return '#167641';
    default:                      return '#657086';
  }
}

// ─── Value formatters ─────────────────────────────────────────────────────────

function formatEffectiveValue(fact: KycEvidenceResponse): React.ReactNode {
  if (fact.effective_value === null || fact.effective_value === undefined) {
    return <span style={{ color: '#aab4c4', fontStyle: 'italic' }}>—</span>;
  }
  if (fact.value_type === 'DATE') {
    try {
      const d = new Date(fact.effective_value as string);
      return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    } catch {
      return String(fact.effective_value);
    }
  }
  return String(fact.effective_value);
}

function formatDate(iso: string): string {
  try {
    const d = new Date(iso);
    return (
      d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) +
      ' ' +
      d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
    );
  } catch {
    return iso;
  }
}

// ─── Shared style tokens ──────────────────────────────────────────────────────

const thStyle: React.CSSProperties = {
  textAlign: 'left', padding: '7px 10px',
  fontSize: 9, fontWeight: 600,
  textTransform: 'uppercase', letterSpacing: '0.07em',
  color: '#657086', borderBottom: '1px solid #e1e6ef',
  whiteSpace: 'nowrap',
};

const tdStyle: React.CSSProperties = {
  padding: '8px 10px',
};

// ─── V0 Demo tab (unchanged — shown when no live caseId is provided) ───────────

function KYCDemoTab() {
  return (
    <div style={{ padding: 16 }}>
      <div style={{
        background: '#fff0d5', border: '1px solid #f5d28a', borderRadius: 8,
        padding: '10px 14px', fontSize: 11, color: '#7a4f00', marginBottom: 14,
      }}>
        <strong>Demo mode.</strong>{' '}
        This is prototype placeholder data. Open a live case to view human-reviewed document evidence.
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 12 }}>
        <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, padding: 14 }}>
          <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#657086', fontWeight: 600, marginBottom: 12 }}>
            Client Record (Demo)
          </div>
          {[
            { label: 'Legal Name',        value: 'ABC Holdings Limited' },
            { label: 'Registration No.',  value: '72188415' },
            { label: 'Registered Address', value: 'Unit 88, Central, Hong Kong' },
            { label: 'Business Nature',   value: 'Investment Holding' },
            { label: 'Directors',         value: 'David Chan, Emily Wong' },
            { label: 'Incorporation Date', value: '12 Mar 2011' },
          ].map(row => (
            <div key={row.label} style={{ display: 'flex', justifyContent: 'space-between', padding: '7px 0', borderBottom: '1px dashed #eef1f5', alignItems: 'center' }}>
              <span style={{ fontSize: 11, color: '#657086' }}>{row.label}</span>
              <strong style={{ fontSize: 11, color: '#162238' }}>{row.value}</strong>
            </div>
          ))}
        </div>

        <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, padding: 14 }}>
          <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#657086', fontWeight: 600, marginBottom: 12 }}>
            Document Sources (Demo)
          </div>
          {[
            { source: 'Certificate of Incorporation', field: 'Legal name, reg. no., address' },
            { source: 'Subscription Agreement',       field: 'Legal name, signatories' },
            { source: 'Bank Statement – HSBC',        field: 'Address, account holder' },
            { source: 'Audited Financial Statements', field: 'Entity name, FY2025' },
          ].map(r => (
            <div key={r.source} style={{ display: 'grid', gridTemplateColumns: '1.4fr 1.6fr', gap: 6, padding: '6px 0', borderBottom: '1px solid #eef1f5', alignItems: 'center' }}>
              <span style={{ fontSize: 10, color: '#162238', fontWeight: 500 }}>{r.source}</span>
              <span style={{ fontSize: 10, color: '#657086' }}>{r.field}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
