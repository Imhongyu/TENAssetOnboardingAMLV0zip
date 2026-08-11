'use client';
import React, { useState } from 'react';

type Eligibility = 'Qualifying' | 'Non-Qualifying' | 'Eligibility Review Required';
type EvidenceStatus = 'Verified' | 'Pending Review' | 'Conflict';
type AssessmentType = 'Evidence' | 'Calculation' | 'Firm Rule' | 'Compliance Judgment';

type EvidenceValidity = 'Valid' | 'Expiring Soon' | 'Expired' | 'Pending Verification';

interface AssetRow {
  doc: string;
  desc: string;
  ccy: string;
  amount: number;
  fx: number;
  eligibility: Eligibility;
  evidenceStatus: EvidenceStatus;
  assessmentType: AssessmentType;
  evidenceDate?: string;
  evidenceValidity?: EvidenceValidity;
  note?: string;
}

const ASSETS: AssetRow[] = [
  {
    doc: 'Audited Financial Statements',
    desc: 'Investment portfolio FY2025',
    ccy: 'HKD',
    amount: 48_000_000,
    fx: 1.0,
    eligibility: 'Qualifying',
    evidenceStatus: 'Verified',
    assessmentType: 'Evidence',
    evidenceDate: '31 Mar 2026',
    evidenceValidity: 'Valid',
  },
  {
    doc: 'HSBC Securities Account',
    desc: 'Brokerage account balance',
    ccy: 'HKD',
    amount: 4_400_000,
    fx: 1.0,
    eligibility: 'Qualifying',
    evidenceStatus: 'Verified',
    assessmentType: 'Evidence',
    evidenceDate: '30 Jun 2026',
    evidenceValidity: 'Valid',
  },
  {
    doc: 'HSBC Bank Statement',
    desc: 'Current account / cash deposit',
    ccy: 'HKD',
    amount: 10_750_860,
    fx: 1.0,
    eligibility: 'Eligibility Review Required',
    evidenceStatus: 'Pending Review',
    assessmentType: 'Compliance Judgment',
    evidenceDate: '24 Jul 2026',
    evidenceValidity: 'Pending Verification',
    note: 'Eligibility Review Required — account/document classification not yet confirmed.',
  },
];

const CONFIRMED_QUALIFYING = ASSETS.filter(a => a.eligibility === 'Qualifying').reduce((s, a) => s + a.amount * a.fx, 0);
const PENDING_REVIEW_AMOUNT = ASSETS.filter(a => a.eligibility === 'Eligibility Review Required').reduce((s, a) => s + a.amount * a.fx, 0);
const TOTAL_ASSETS_DECLARED = 248_000_000; // From audited financial statements
const PORTFOLIO_THRESHOLD = 8_000_000;
const TOTAL_ASSETS_THRESHOLD = 40_000_000;

const routeAStatus = CONFIRMED_QUALIFYING >= PORTFOLIO_THRESHOLD ? 'PASS' : CONFIRMED_QUALIFYING + PENDING_REVIEW_AMOUNT >= PORTFOLIO_THRESHOLD ? 'PENDING REVIEW' : 'FAIL';
const routeBStatus = TOTAL_ASSETS_DECLARED >= TOTAL_ASSETS_THRESHOLD ? 'PASS' : 'FAIL';

const eligibilityStyle: Record<Eligibility, React.CSSProperties> = {
  'Qualifying': { background: '#dff4e8', color: '#167641' },
  'Non-Qualifying': { background: '#fde2e2', color: '#b32626' },
  'Eligibility Review Required': { background: '#fff0d5', color: '#a76300' },
};

const evidenceStatusStyle: Record<EvidenceStatus, React.CSSProperties> = {
  'Verified': { background: '#dff4e8', color: '#167641' },
  'Pending Review': { background: '#fff0d5', color: '#a76300' },
  'Conflict': { background: '#fde2e2', color: '#b32626' },
};

const evidenceValidityStyle: Record<EvidenceValidity, React.CSSProperties> = {
  'Valid':               { background: '#dff4e8', color: '#167641' },
  'Expiring Soon':       { background: '#fff0d5', color: '#a76300' },
  'Expired':             { background: '#fde2e2', color: '#b32626' },
  'Pending Verification':{ background: '#f0f2f5', color: '#4b5870' },
};

const assessmentBadge: Record<AssessmentType, { bg: string; color: string }> = {
  'Evidence': { bg: '#daeeff', color: '#0a4da6' },
  'Calculation': { bg: '#e0f4fa', color: '#0e6f8e' },
  'Firm Rule': { bg: '#fff0d5', color: '#a76300' },
  'Compliance Judgment': { bg: '#e9e4ff', color: '#5b44bd' },
};

function Pill({ label, style }: { label: string; style: React.CSSProperties }) {
  return (
    <span style={{ borderRadius: 4, padding: '2px 7px', fontSize: 9, fontWeight: 700, whiteSpace: 'nowrap', ...style }}>
      {label}
    </span>
  );
}

function AssessmentBadge({ type }: { type: AssessmentType }) {
  const s = assessmentBadge[type];
  return <Pill label={type} style={{ background: s.bg, color: s.color }} />;
}

function fmt(n: number) {
  return n.toLocaleString('en-HK');
}

function RouteCard({
  route, label, threshold, confirmed, pending, total, status,
}: {
  route: 'A' | 'B'; label: string; threshold: number;
  confirmed?: number; pending?: number; total?: number; status: 'PASS' | 'FAIL' | 'PENDING REVIEW';
}) {
  const statusStyle: Record<string, React.CSSProperties> = {
    PASS: { background: '#eefaf3', border: '1px solid #b7e5ca', color: '#15653a' },
    FAIL: { background: '#fff0f0', border: '1px solid #f2c1c1', color: '#a12222' },
    'PENDING REVIEW': { background: '#fff9ef', border: '1px solid #f1d8a5', color: '#996000' },
  };
  return (
    <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, padding: 14, flex: 1 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 8 }}>
        <div>
          <div style={{ fontSize: 9, fontWeight: 700, color: '#657086', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 2 }}>
            Route {route}
          </div>
          <div style={{ fontSize: 13, fontWeight: 700 }}>{label}</div>
        </div>
        <AssessmentBadge type="Calculation" />
      </div>
      <div style={{ fontSize: 10, color: '#657086', marginBottom: 10 }}>
        Threshold: <strong style={{ color: '#162238' }}>HKD {fmt(threshold)}</strong>
      </div>
      {confirmed !== undefined && (
        <>
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: '5px 0', borderBottom: '1px dashed #eef1f5' }}>
            <span style={{ fontSize: 11, color: '#657086' }}>Confirmed Qualifying</span>
            <strong style={{ fontSize: 11, color: '#1e9f61' }}>HKD {fmt(confirmed)}</strong>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: '5px 0', borderBottom: '1px dashed #eef1f5' }}>
            <span style={{ fontSize: 11, color: '#657086' }}>Pending Eligibility Review</span>
            <strong style={{ fontSize: 11, color: '#e49a15' }}>HKD {fmt(pending ?? 0)}</strong>
          </div>
        </>
      )}
      {total !== undefined && (
        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '5px 0', borderBottom: '1px dashed #eef1f5' }}>
          <span style={{ fontSize: 11, color: '#657086' }}>Total Assets (Declared)</span>
          <strong style={{ fontSize: 11 }}>HKD {fmt(total)}</strong>
        </div>
      )}
      <div style={{ marginTop: 10, padding: '8px 10px', borderRadius: 6, fontWeight: 700, fontSize: 11, ...statusStyle[status] }}>
        {status === 'PASS' ? '✓' : status === 'FAIL' ? '✗' : '⏳'} {status}
      </div>
    </div>
  );
}

export function PIAssessmentTab() {
  const [activeEvidence, setActiveEvidence] = useState<string | null>(null);

  const overallStatus =
    routeAStatus === 'PASS' || routeBStatus === 'PASS'
      ? 'PROFESSIONAL INVESTOR — PASS'
      : routeAStatus === 'PENDING REVIEW'
      ? 'PROFESSIONAL INVESTOR — PENDING ELIGIBILITY REVIEW'
      : 'PROFESSIONAL INVESTOR — FAIL';

  const qualifyingRoute =
    routeAStatus === 'PASS' && routeBStatus === 'PASS'
      ? 'Qualified under both Route A and Route B'
      : routeBStatus === 'PASS' && routeAStatus !== 'PASS'
      ? 'Qualified under Route B — Total Assets Test'
      : routeAStatus === 'PASS'
      ? 'Qualified under Route A — Portfolio Test'
      : routeAStatus === 'PENDING REVIEW'
      ? 'Route A pending eligibility review; Route B passed'
      : 'Does not qualify under either route';

  const overallStyle: React.CSSProperties =
    overallStatus.includes('PASS')
      ? { background: '#eefaf3', border: '1px solid #b7e5ca', color: '#15653a' }
      : overallStatus.includes('PENDING')
      ? { background: '#fff9ef', border: '1px solid #f1d8a5', color: '#996000' }
      : { background: '#fff0f0', border: '1px solid #f2c1c1', color: '#a12222' };

  return (
    <div style={{ padding: 16 }}>
      {/* Route A / B */}
      <div style={{ marginBottom: 10 }}>
        <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#657086', fontWeight: 600, marginBottom: 8 }}>
          Corporate / Institutional PI Qualification — Alternative Routes
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'stretch' }}>
          <RouteCard
            route="A" label="Portfolio Test"
            threshold={PORTFOLIO_THRESHOLD}
            confirmed={CONFIRMED_QUALIFYING} pending={PENDING_REVIEW_AMOUNT}
            status={routeAStatus as any}
          />
          <div style={{ display: 'flex', alignItems: 'center', padding: '0 6px', color: '#657086', fontWeight: 700, fontSize: 13 }}>OR</div>
          <RouteCard
            route="B" label="Total Assets Test"
            threshold={TOTAL_ASSETS_THRESHOLD}
            total={TOTAL_ASSETS_DECLARED}
            status={routeBStatus as any}
          />
        </div>
      </div>

      {/* Overall status */}
      <div style={{ padding: '12px 14px', borderRadius: 8, marginBottom: 14, ...overallStyle }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div style={{ fontSize: 13, fontWeight: 700 }}>{overallStatus}</div>
            <div style={{ fontSize: 11, marginTop: 2, opacity: 0.85 }}>{qualifyingRoute}</div>
          </div>
          <AssessmentBadge type="Calculation" />
        </div>
        {routeAStatus === 'PENDING REVIEW' && (
          <div style={{ marginTop: 8, fontSize: 10, opacity: 0.85 }}>
            ⚠ The HSBC cash deposit (HKD {fmt(PENDING_REVIEW_AMOUNT)}) is pending eligibility review. If excluded, Route A still passes under Route B. A compliance officer must determine the regulatory treatment of this asset.
          </div>
        )}
      </div>

      {/* Asset calculation table */}
      <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, overflow: 'hidden', marginBottom: 14 }}>
        <div style={{ padding: '11px 14px', borderBottom: '1px solid #e1e6ef', display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#fafbfc' }}>
          <div style={{ fontSize: 11, fontWeight: 700 }}>Qualifying Asset Calculation</div>
          <div style={{ display: 'flex', gap: 6 }}>
            <Pill label="Calculation Engine" style={{ background: '#e0f4fa', color: '#0e6f8e' }} />
            <Pill label="Evidence-Supported" style={{ background: '#daeeff', color: '#0a4da6' }} />
          </div>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ minWidth: 900 }}>
            <thead>
              <tr>
                {['Evidence Document', 'Description', 'CCY', 'Amount', 'FX', 'HKD Equiv.', 'Eligibility', 'Incl. in PI Total', 'Evidence Date', 'Validity', 'Evidence Status', 'Type', 'Actions'].map(h => <th key={h}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {ASSETS.map((row) => {
                const hkd = row.amount * row.fx;
                const included = row.eligibility === 'Qualifying';
                const isActive = activeEvidence === row.doc;
                return (
                  <tr key={row.doc} style={{ background: isActive ? '#f0f7ff' : row.eligibility === 'Eligibility Review Required' ? '#fffcf5' : undefined }}>
                    <td style={{ fontWeight: 500 }}>{row.doc}</td>
                    <td style={{ color: '#657086' }}>{row.desc}{row.note && <div style={{ fontSize: 9, color: '#996000', marginTop: 2 }}>⚠ {row.note}</div>}</td>
                    <td>{row.ccy}</td>
                    <td style={{ textAlign: 'right', fontFamily: 'monospace' }}>{fmt(row.amount)}</td>
                    <td style={{ textAlign: 'right', fontFamily: 'monospace' }}>{row.fx.toFixed(2)}</td>
                    <td style={{ textAlign: 'right', fontFamily: 'monospace', fontWeight: 600 }}>{fmt(hkd)}</td>
                    <td><Pill label={row.eligibility} style={eligibilityStyle[row.eligibility]} /></td>
                    <td style={{ textAlign: 'center', color: included ? '#1e9f61' : '#e49a15', fontWeight: 700 }}>
                      {included ? '✓ Yes' : row.eligibility === 'Eligibility Review Required' ? '⏳ Pending' : '— No'}
                    </td>
                    <td style={{ fontSize: 10, color: '#657086', fontFamily: 'monospace' }}>{row.evidenceDate ?? '—'}</td>
                    <td>{row.evidenceValidity ? <Pill label={row.evidenceValidity} style={evidenceValidityStyle[row.evidenceValidity]} /> : '—'}</td>
                    <td><Pill label={row.evidenceStatus} style={evidenceStatusStyle[row.evidenceStatus]} /></td>
                    <td><AssessmentBadge type={row.assessmentType} /></td>
                    <td>
                      <div style={{ display: 'flex', gap: 5 }}>
                        <button onClick={() => setActiveEvidence(isActive ? null : row.doc)} style={{ border: 'none', background: '#eef2f7', borderRadius: 5, padding: '4px 8px', fontSize: 10, fontWeight: 600, cursor: 'pointer', color: '#22324e' }}>
                          {isActive ? 'Close' : 'View Evidence'}
                        </button>
                        {row.eligibility === 'Eligibility Review Required' && (
                          <button style={{ border: 'none', background: '#fff0d5', borderRadius: 5, padding: '4px 8px', fontSize: 10, fontWeight: 600, cursor: 'pointer', color: '#a76300' }}>
                            Review Eligibility
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              <tr style={{ background: '#fafbfc' }}>
                <td colSpan={5} style={{ fontWeight: 700, textAlign: 'right', color: '#162238' }}>Confirmed Qualifying Portfolio Total</td>
                <td style={{ fontWeight: 700, textAlign: 'right', fontFamily: 'monospace', color: '#1e9f61' }}>{fmt(CONFIRMED_QUALIFYING)}</td>
                <td colSpan={5} />
              </tr>
              <tr style={{ background: '#fffcf5' }}>
                <td colSpan={5} style={{ fontWeight: 600, textAlign: 'right', color: '#996000' }}>Assets Pending Eligibility Review</td>
                <td style={{ fontWeight: 600, textAlign: 'right', fontFamily: 'monospace', color: '#e49a15' }}>{fmt(PENDING_REVIEW_AMOUNT)}</td>
                <td colSpan={5} />
              </tr>
            </tbody>
          </table>
        </div>
        <div style={{ padding: '9px 14px', fontSize: 10, color: '#657086', borderTop: '1px solid #e1e6ef', background: '#fafbfc' }}>
          Assets marked "Eligibility Review Required" are not automatically included or excluded. A compliance officer must determine the regulatory treatment before the PI total is finalised. All figures require verification against source documents.
        </div>
      </div>

      {/* Evidence detail */}
      {activeEvidence && (
        <div style={{ border: '1px solid #cfe0fb', borderRadius: 8, padding: 14, background: '#f0f7ff', marginBottom: 14 }}>
          <div style={{ fontSize: 11, fontWeight: 700, marginBottom: 6, color: '#075fd5' }}>
            Evidence Detail — {activeEvidence}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '120px 1fr', gap: '4px 12px', fontSize: 11 }}>
            <span style={{ color: '#657086' }}>Source</span><strong>{activeEvidence}</strong>
            <span style={{ color: '#657086' }}>Page Reference</span><strong>Page 1</strong>
            <span style={{ color: '#657086' }}>Date</span><strong>{activeEvidence.includes('HSBC') ? '24 Jul 2026' : '31 Mar 2026'}</strong>
            <span style={{ color: '#657086' }}>Extracted By</span><strong>AI Extraction — 97% confidence</strong>
            <span style={{ color: '#657086' }}>Verified By</span><strong>{activeEvidence.includes('HSBC') ? '⏳ Pending human verification' : '✓ Loretta Cheung — 10 Aug 2026'}</strong>
          </div>
        </div>
      )}
    </div>
  );
}
