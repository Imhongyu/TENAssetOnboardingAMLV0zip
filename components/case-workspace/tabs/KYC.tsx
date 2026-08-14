'use client';
/**
 * KYC Tab — Phase 3A
 *
 * Renders canonical KYC evidence facts sourced from human-reviewed document
 * extractions. Evidence is read from the server via GET /api/cases/[id]/kyc-evidence.
 *
 * LANGUAGE CONSTRAINTS (per spec)
 * ────────────────────────────────
 * • Do NOT use "KYC Passed", "KYC Approved", "KYC Complete", "KYC Clear",
 *   "KYC Status", or any language implying a KYC decision or approval.
 * • Evidence facts are NOT KYC conclusions. A fact records what a reviewer
 *   confirmed a document contains — not whether a KYC requirement is satisfied.
 * • "CURRENT" and "SUPERSEDED" refer to extraction version recency only.
 *
 * PHASE 3A SCOPE
 * ──────────────
 * Evidence evidence for CONFIRMED and CORRECTED fields with a mapping.
 * NOT included: PI assessment, AML assessment, risk scoring, 90-day checks,
 * PEP/sanctions, UBO details, AI analysis, forms, or approval workflows.
 */

import React, { useState, useEffect } from 'react';
import type { KycEvidenceResponse } from '@/types/database';

// ─── Public component ──────────────────────────────────────────────────────────

interface KYCTabProps {
  /** Live case UUID. When provided renders live DB-backed evidence. When absent renders the V0 demo. */
  caseId?: string;
}

export function KYCTab({ caseId }: KYCTabProps = {}) {
  if (caseId) {
    return <KYCLiveTab caseId={caseId} />;
  }
  return <KYCDemoTab />;
}

// ─── Live evidence tab ─────────────────────────────────────────────────────────

function KYCLiveTab({ caseId }: { caseId: string }) {
  const [evidence, setEvidence]       = useState<KycEvidenceResponse[]>([]);
  const [loading, setLoading]         = useState(true);
  const [error, setError]             = useState<string | null>(null);
  const [showSuperseded, setShowSuperseded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    fetch(`/api/cases/${caseId}/kyc-evidence`)
      .then(r => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then(data => {
        if (cancelled) return;
        if (data.error) {
          setError(data.error as string);
        } else {
          setEvidence((data.evidence ?? []) as KycEvidenceResponse[]);
        }
      })
      .catch(err => {
        if (!cancelled) setError(err?.message ?? 'Failed to load evidence');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => { cancelled = true; };
  }, [caseId]);

  if (loading) {
    return (
      <div style={{ padding: 24, color: '#657086', fontSize: 12 }}>
        Loading evidence…
      </div>
    );
  }

  if (error) {
    return (
      <div style={{ padding: 16 }}>
        <div style={{
          background: '#fdf3f3', border: '1px solid #f2c4c4', borderRadius: 8,
          padding: '12px 16px', fontSize: 12, color: '#b32626',
        }}>
          Failed to load KYC evidence: {error}
        </div>
      </div>
    );
  }

  const currentFacts     = evidence.filter(f => f.evidence_state === 'CURRENT');
  const supersededFacts  = evidence.filter(f => f.evidence_state === 'SUPERSEDED');

  return (
    <div style={{ padding: 16 }}>

      {/* Disclaimer banner */}
      <div style={{
        background: '#f5f7fb',
        border: '1px solid #d6dde8',
        borderRadius: 8,
        padding: '10px 14px',
        fontSize: 11,
        color: '#4b5870',
        lineHeight: 1.55,
        marginBottom: 14,
      }}>
        <strong style={{ color: '#162238' }}>Document evidence — human reviewed.</strong>{' '}
        Each row records a value confirmed or corrected by a reviewer from a specific
        document extraction. This is source evidence only — it does not constitute a
        KYC determination or satisfy any regulatory threshold.
      </div>

      {/* Current evidence */}
      <div style={{
        border: '1px solid #e1e6ef', borderRadius: 8, overflow: 'hidden', marginBottom: 12,
      }}>
        <div style={{
          padding: '10px 14px',
          background: '#f9fafb',
          borderBottom: evidence.length > 0 ? '1px solid #e1e6ef' : 'none',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
        }}>
          <span style={{
            fontSize: 10, fontWeight: 700, textTransform: 'uppercase',
            letterSpacing: '0.07em', color: '#162238',
          }}>
            Evidence from Current Extractions
          </span>
          <span style={{
            background: '#e0f4fa', color: '#0e6f8e', borderRadius: 8,
            fontSize: 9, fontWeight: 700, padding: '1px 6px',
          }}>
            {currentFacts.length}
          </span>
        </div>

        {currentFacts.length === 0 ? (
          <div style={{ padding: '16px 14px', fontSize: 12, color: '#657086' }}>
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
              padding: '10px 14px', textAlign: 'left',
              borderBottom: showSuperseded ? '1px solid #e1e6ef' : 'none',
              display: 'flex', alignItems: 'center', gap: 8,
            }}
          >
            <span style={{
              fontSize: 10, fontWeight: 700, textTransform: 'uppercase',
              letterSpacing: '0.07em', color: '#657086',
            }}>
              Evidence from Superseded Extractions
            </span>
            <span style={{
              background: '#f0f5ff', color: '#3b5dbd', borderRadius: 8,
              fontSize: 9, fontWeight: 700, padding: '1px 6px',
            }}>
              {supersededFacts.length}
            </span>
            <span style={{ marginLeft: 'auto', color: '#657086', fontSize: 10 }}>
              {showSuperseded ? '▲ Hide' : '▼ Show'}
            </span>
          </button>

          {showSuperseded && (
            <>
              <div style={{
                padding: '6px 14px 8px',
                fontSize: 10, color: '#657086',
                background: '#fffdf0', borderBottom: '1px solid #f0e9c4',
              }}>
                These facts were created from an earlier extraction version. A newer
                extraction exists for the same document but its fields may not yet be verified.
                Historical evidence is retained permanently for audit purposes.
              </div>
              <EvidenceTable rows={supersededFacts} dimmed />
            </>
          )}
        </div>
      )}

      {evidence.length === 0 && currentFacts.length === 0 && (
        <div style={{
          border: '1px solid #e1e6ef', borderRadius: 8, padding: '20px 16px',
          fontSize: 12, color: '#657086', textAlign: 'center',
        }}>
          No confirmed evidence yet. Review and confirm fields in the Documents tab to generate evidence.
        </div>
      )}

    </div>
  );
}

// ─── Evidence table ────────────────────────────────────────────────────────────

function EvidenceTable({ rows, dimmed }: { rows: KycEvidenceResponse[]; dimmed?: boolean }) {
  return (
    <div style={{ overflowX: 'auto' }}>
      <table style={{
        width: '100%', borderCollapse: 'collapse',
        fontSize: 11, color: dimmed ? '#7a8fa8' : '#162238',
      }}>
        <thead>
          <tr style={{ background: '#f9fafb' }}>
            {[
              'Canonical Field', 'Effective Value', 'Type',
              'Doc Type', 'Extraction v.', 'Verification',
              'Reviewed By', 'Reviewed At',
            ].map(h => (
              <th key={h} style={{
                textAlign: 'left', padding: '7px 10px',
                fontSize: 9, fontWeight: 600,
                textTransform: 'uppercase', letterSpacing: '0.07em',
                color: '#657086', borderBottom: '1px solid #e1e6ef',
                whiteSpace: 'nowrap',
              }}>
                {h}
              </th>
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
                <span style={{
                  background: '#f0f5ff', color: '#3b5dbd', borderRadius: 4,
                  fontSize: 9, fontWeight: 700, padding: '2px 6px',
                }}>
                  {fact.value_type}
                </span>
              </td>
              <td style={{ padding: '8px 10px', color: '#657086', fontSize: 10 }}>
                {fact.source.document_type}
              </td>
              <td style={{ padding: '8px 10px', color: '#657086', fontSize: 10, textAlign: 'center' }}>
                v{fact.source.extraction_version}
              </td>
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

function formatEffectiveValue(fact: KycEvidenceResponse): React.ReactNode {
  if (fact.effective_value === null || fact.effective_value === undefined) {
    return <span style={{ color: '#aab4c4', fontStyle: 'italic' }}>—</span>;
  }
  if (fact.value_type === 'DATE') {
    // ISO date — display as DD MMM YYYY for readability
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
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) +
      ' ' +
      d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return iso;
  }
}

// ─── V0 Demo tab (unchanged — shown when no live caseId is provided) ───────────

function KYCDemoTab() {
  return (
    <div style={{ padding: 16 }}>

      {/* Demo mode notice */}
      <div style={{
        background: '#fff0d5', border: '1px solid #f5d28a', borderRadius: 8,
        padding: '10px 14px', fontSize: 11, color: '#7a4f00', marginBottom: 14,
      }}>
        <strong>Demo mode.</strong>{' '}
        This is prototype placeholder data. Open a live case to view human-reviewed document evidence.
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 12 }}>
        {/* Golden Client Record */}
        <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, padding: 14 }}>
          <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#657086', fontWeight: 600, marginBottom: 12 }}>
            Client Record (Demo)
          </div>
          {[
            { label: 'Legal Name', value: 'ABC Holdings Limited' },
            { label: 'Registration No.', value: '72188415' },
            { label: 'Registered Address', value: 'Unit 88, Central, Hong Kong' },
            { label: 'Business Nature', value: 'Investment Holding' },
            { label: 'Directors', value: 'David Chan, Emily Wong' },
            { label: 'Incorporation Date', value: '12 Mar 2011' },
          ].map((row) => (
            <div key={row.label} style={{ display: 'flex', justifyContent: 'space-between', padding: '7px 0', borderBottom: '1px dashed #eef1f5', alignItems: 'center' }}>
              <span style={{ fontSize: 11, color: '#657086' }}>{row.label}</span>
              <strong style={{ fontSize: 11, color: '#162238' }}>{row.value}</strong>
            </div>
          ))}
        </div>

        {/* Document Sources */}
        <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, padding: 14 }}>
          <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#657086', fontWeight: 600, marginBottom: 12 }}>
            Document Sources (Demo)
          </div>
          {[
            { source: 'Certificate of Incorporation', field: 'Legal name, reg. no., address' },
            { source: 'Subscription Agreement', field: 'Legal name, signatories' },
            { source: 'Bank Statement – HSBC', field: 'Address, account holder' },
            { source: 'Audited Financial Statements', field: 'Entity name, FY2025' },
          ].map((r) => (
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
