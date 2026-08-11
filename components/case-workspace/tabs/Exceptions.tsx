'use client';
import React, { useState } from 'react';

const EXCEPTIONS = [
  {
    id: 'EX-001',
    severity: 'Medium' as const,
    title: 'Source of Wealth Explanation Insufficient',
    description: 'Client stated business income and dividends as source of wealth. Compliance requires additional documentary support — audited accounts or bank statements evidencing SOW are required before approval.',
    owner: 'Loretta Cheung',
    raised: '10 Aug 2026',
    actions: ['Request SOW Evidence', 'Accept with Rationale'],
  },
  {
    id: 'EX-002',
    severity: 'Medium' as const,
    title: 'AML Ownership Structure — Additional Clarification',
    description: 'The ownership chain discloses two corporate holding layers above the UBOs. AML policy requires confirmation of the ultimate beneficial ownership chain for all intermediate holding companies.',
    owner: 'Loretta Cheung',
    raised: '10 Aug 2026',
    actions: ['Request Structure Chart', 'Escalate to MLRO'],
  },
];

const severityStyle: Record<'Critical' | 'Medium' | 'Low', React.CSSProperties> = {
  Critical: { background: '#fff0f0', border: '1px solid #f2c1c1', color: '#a12222' },
  Medium: { background: '#fff9ef', border: '1px solid #f1d8a5', color: '#996000' },
  Low: { background: '#f5f7fb', border: '1px solid #d8dfeb', color: '#657086' },
};

export function ExceptionsTab() {
  const [resolved, setResolved] = useState<string[]>([]);

  return (
    <div style={{ padding: 16 }}>
      {EXCEPTIONS.filter(e => !resolved.includes(e.id)).map(ex => (
        <div key={ex.id} style={{ ...severityStyle[ex.severity], borderRadius: 8, padding: 14, marginBottom: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 8 }}>
            <div>
              <span style={{ fontSize: 9, fontWeight: 700, marginRight: 8, background: ex.severity === 'Medium' ? '#fff0d5' : '#fde2e2', color: ex.severity === 'Medium' ? '#a76300' : '#b32626', borderRadius: 4, padding: '2px 6px' }}>
                {ex.severity.toUpperCase()}
              </span>
              <span style={{ fontSize: 10, color: '#657086' }}>{ex.id}</span>
            </div>
            <span style={{ fontSize: 10, color: '#657086' }}>Raised: {ex.raised} · {ex.owner}</span>
          </div>
          <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>{ex.title}</div>
          <p style={{ fontSize: 11, lineHeight: 1.6, marginBottom: 12 }}>{ex.description}</p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {ex.actions.map(a => (
              <button
                key={a}
                style={{ border: 'none', background: 'rgba(0,0,0,0.06)', borderRadius: 6, padding: '7px 11px', fontSize: 11, fontWeight: 600, cursor: 'pointer', color: 'inherit' }}
                onClick={() => alert(`V0 demo: "${a}" — In V1 this will trigger the exception workflow.`)}
              >
                {a}
              </button>
            ))}
            <button
              style={{ border: 'none', background: 'rgba(0,0,0,0.06)', borderRadius: 6, padding: '7px 11px', fontSize: 11, fontWeight: 600, cursor: 'pointer', color: 'inherit', marginLeft: 'auto' }}
              onClick={() => setResolved(r => [...r, ex.id])}
            >
              Mark Resolved
            </button>
          </div>
        </div>
      ))}

      {resolved.length > 0 && (
        <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, padding: 12, background: '#fafbfc' }}>
          <div style={{ fontSize: 10, textTransform: 'uppercase', color: '#657086', fontWeight: 600, marginBottom: 8 }}>
            Resolved Exceptions ({resolved.length})
          </div>
          {EXCEPTIONS.filter(e => resolved.includes(e.id)).map(ex => (
            <div key={ex.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px dashed #eef1f5', fontSize: 11 }}>
              <span style={{ color: '#657086' }}>{ex.title}</span>
              <span style={{ color: '#1e9f61', fontWeight: 600 }}>✓ Resolved</span>
            </div>
          ))}
        </div>
      )}

      {resolved.length === EXCEPTIONS.length && (
        <div style={{ background: '#eefaf3', border: '1px solid #b7e5ca', borderRadius: 8, padding: 14, textAlign: 'center', marginTop: 12 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: '#15653a', marginBottom: 4 }}>✓ All exceptions resolved</div>
          <div style={{ fontSize: 11, color: '#1e9f61' }}>This case is now ready for compliance sign-off and approval.</div>
        </div>
      )}
    </div>
  );
}
