import React from 'react';

const REVIEW_ITEMS = [
  {
    id: 'EX-001',
    client: 'ABC Holdings Limited',
    case: 'TAML-2026-0087',
    issue: 'Source of Wealth Explanation Insufficient',
    severity: 'Medium' as const,
    owner: 'Loretta Cheung',
    raised: '10 Aug 2026',
    description: 'Client stated business income and dividends as source of wealth. Additional documentary support required before approval.',
  },
  {
    id: 'EX-002',
    client: 'ABC Holdings Limited',
    case: 'TAML-2026-0087',
    issue: 'AML Ownership Structure Clarification',
    severity: 'Medium' as const,
    owner: 'Loretta Cheung',
    raised: '10 Aug 2026',
    description: 'Two corporate holding layers above UBOs. Ownership chain confirmation required for intermediate holding companies.',
  },
  {
    id: 'EX-003',
    client: 'Peter Wong',
    case: 'TAML-2026-0085',
    issue: 'Risk Profile Mismatch — Fund Suitability',
    severity: 'Critical' as const,
    owner: 'Loretta Cheung',
    raised: '08 Aug 2026',
    description: 'Fund requires Aggressive 4; client assessed as Growth 3. Case suspended pending client re-assessment or fund change.',
  },
];

const sev: Record<'Critical' | 'Medium' | 'Low', { bg: string; color: string; border: string }> = {
  Critical: { bg: '#fff0f0', color: '#a12222', border: '#f2c1c1' },
  Medium: { bg: '#fff9ef', color: '#996000', border: '#f1d8a5' },
  Low: { bg: '#f5f7fb', color: '#657086', border: '#d8dfeb' },
};

export function ComplianceReviewView() {
  return (
    <div style={{ padding: 20 }}>
      <div style={{ marginBottom: 16 }}>
        <div style={{ fontSize: 16, fontWeight: 700 }}>Compliance Review Queue</div>
        <div style={{ fontSize: 11, color: '#657086', marginTop: 2 }}>Exceptions requiring human judgment · {REVIEW_ITEMS.length} open items</div>
      </div>

      {REVIEW_ITEMS.map((item) => {
        const s = sev[item.severity];
        return (
          <div
            key={item.id}
            style={{ background: s.bg, border: `1px solid ${s.border}`, borderRadius: 10, padding: 16, marginBottom: 12 }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 8 }}>
              <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                <span style={{ background: item.severity === 'Critical' ? '#fde2e2' : '#fff0d5', color: item.severity === 'Critical' ? '#b32626' : '#a76300', borderRadius: 4, padding: '2px 7px', fontSize: 9, fontWeight: 700 }}>
                  {item.severity.toUpperCase()}
                </span>
                <span style={{ fontSize: 10, color: '#657086', fontFamily: 'monospace' }}>{item.id} · {item.case}</span>
              </div>
              <span style={{ fontSize: 10, color: '#657086' }}>Raised: {item.raised} · {item.owner}</span>
            </div>
            <div style={{ fontSize: 14, fontWeight: 700, color: s.color, marginBottom: 4 }}>{item.client} — {item.issue}</div>
            <p style={{ fontSize: 12, color: '#2d3f56', lineHeight: 1.6, marginBottom: 12 }}>{item.description}</p>
            <div style={{ display: 'flex', gap: 8 }}>
              <button style={{ border: 'none', background: '#1268e6', color: '#fff', borderRadius: 7, padding: '8px 14px', fontWeight: 600, fontSize: 11, cursor: 'pointer' }}>
                Open Review
              </button>
              <button style={{ border: 'none', background: 'rgba(0,0,0,0.06)', color: 'inherit', borderRadius: 7, padding: '8px 14px', fontWeight: 600, fontSize: 11, cursor: 'pointer' }}>
                Request More Info
              </button>
              <button style={{ border: 'none', background: 'rgba(0,0,0,0.06)', color: 'inherit', borderRadius: 7, padding: '8px 14px', fontWeight: 600, fontSize: 11, cursor: 'pointer' }}>
                Escalate to MLRO
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
