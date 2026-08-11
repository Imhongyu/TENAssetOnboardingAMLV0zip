import React from 'react';

const SECTIONS = [
  { id: 'A', label: 'Client Risk', score: 4, max: 10, status: 'ok' },
  { id: 'B', label: 'Geography Risk', score: 6, max: 10, status: 'ok' },
  { id: 'C', label: 'Delivery Channel Risk', score: 2, max: 5, status: 'ok' },
  { id: 'D', label: 'Transaction Risk', score: 6, max: 10, status: 'ok' },
  { id: 'E', label: 'Other Risk', score: 2, max: 5, status: 'ok' },
  { id: 'F', label: 'Product / Service / Transactions Risk', score: 3, max: 10, status: 'warn' },
];

export function AMLAssessmentTab() {
  return (
    <div style={{ padding: 16 }}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        {/* Scorecard */}
        <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, padding: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#657086', fontWeight: 600 }}>
              AML Risk Assessment Questionnaire
            </div>
            <span style={{ background: '#daeeff', color: '#0a4da6', borderRadius: 4, padding: '2px 6px', fontSize: 9, fontWeight: 600 }}>Calculation Engine</span>
          </div>

          {SECTIONS.map((s) => (
            <div key={s.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '7px 0', borderBottom: '1px dashed #eef1f5' }}>
              <span style={{ fontSize: 11, color: '#657086' }}>{s.id}. {s.label}</span>
              <strong style={{ fontSize: 11, color: s.status === 'warn' ? '#e49a15' : '#1e9f61' }}>
                {s.status === 'ok' ? '✓ ' : ''}{s.score}
              </strong>
            </div>
          ))}

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 0', borderTop: '2px solid #e1e6ef', marginTop: 4 }}>
            <span style={{ fontSize: 12, fontWeight: 700 }}>Total Score</span>
            <div style={{ textAlign: 'right' }}>
              <span style={{ fontSize: 14, fontWeight: 700 }}>23</span>
              <span style={{ marginLeft: 8 }}>
                <span style={{ background: '#fff0d5', color: '#a76300', borderRadius: 5, padding: '3px 8px', fontSize: 10, fontWeight: 600 }}>MEDIUM</span>
              </span>
            </div>
          </div>

          <div style={{ marginTop: 10, padding: 10, background: '#fafbfc', borderRadius: 6, fontSize: 10, color: '#657086' }}>
            Scoring: Low 0–15 · Medium 16–25 · High 26+. EDD required for High risk cases.
          </div>
        </div>

        {/* Firm Rule lock */}
        <div>
          <div style={{ border: '1px solid #f3cf82', background: '#fff8e8', borderRadius: 8, padding: 14, marginBottom: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <span style={{ fontSize: 13 }}>🔒</span>
              <span style={{ fontWeight: 700, color: '#996000', fontSize: 11 }}>FIRM RULE · TAML-AML-F16-001</span>
            </div>
            <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>Section F · Q16 — Holding cash or assets</div>
            <div style={{ marginBottom: 10 }}>
              <span style={{ fontSize: 12, fontWeight: 700 }}>Answer: </span>
              <span style={{ background: '#dff4e8', color: '#167641', borderRadius: 5, padding: '3px 8px', fontSize: 11, fontWeight: 700 }}>NO</span>
            </div>
            <p style={{ fontSize: 11, color: '#4a3000', lineHeight: 1.6, marginBottom: 8 }}>
              This question refers to Ten Asset Management Limited, not the underlying fund. TAML does not hold
              client money or client assets. Fund assets are held by custodians, brokers, banks or administrators.
            </p>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <span style={{ fontSize: 10, color: '#996000' }}>Version 1.0</span>
              <span style={{ fontSize: 10, color: '#657086' }}>·</span>
              <span style={{ fontSize: 10, color: '#996000' }}>Effective 10 Aug 2026</span>
              <span style={{ fontSize: 10, color: '#657086' }}>·</span>
              <span style={{ background: '#fde2e2', color: '#b32626', borderRadius: 4, padding: '1px 5px', fontSize: 9, fontWeight: 600 }}>AI Override: Disabled</span>
            </div>
          </div>

          {/* Legend */}
          <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, padding: 12 }}>
            <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#657086', fontWeight: 600, marginBottom: 10 }}>
              Assessment Type Legend
            </div>
            {[
              { type: 'Evidence', color: '#daeeff', text: '#0a4da6', desc: 'Fact drawn from a verified document' },
              { type: 'Calculation', color: '#daeeff', text: '#0a4da6', desc: 'Derived by the Calculation Engine from evidence' },
              { type: 'Firm Rule', color: '#fff0d5', text: '#a76300', desc: 'Locked policy rule — AI override disabled' },
              { type: 'Compliance Judgment', color: '#e9e4ff', text: '#5b44bd', desc: 'Human decision required' },
            ].map(r => (
              <div key={r.type} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 0', borderBottom: '1px solid #eef1f5' }}>
                <span style={{ background: r.color, color: r.text, borderRadius: 4, padding: '2px 7px', fontSize: 9, fontWeight: 700, whiteSpace: 'nowrap' }}>{r.type}</span>
                <span style={{ fontSize: 10, color: '#657086' }}>{r.desc}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
