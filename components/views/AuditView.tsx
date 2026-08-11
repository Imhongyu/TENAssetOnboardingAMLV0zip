import React from 'react';

type EventType = 'Human Review' | 'AI Extraction' | 'Calculation Engine' | 'Rules Engine' | 'System';

const EVENTS: { event: string; detail: string; case: string; actor: string; timestamp: string; type: EventType }[] = [
  { event: 'Onboarding approved — ABC Holdings Limited', detail: 'Case TAML-2026-0087 · Approved after compliance review', case: 'TAML-2026-0087', actor: 'Loretta Cheung', timestamp: '10 Aug 2026  11:02', type: 'Human Review' },
  { event: 'Compliance officer reviewed exception EX-001', detail: 'SOW exception reviewed; additional evidence requested from client', case: 'TAML-2026-0087', actor: 'Loretta Cheung', timestamp: '10 Aug 2026  10:28', type: 'Human Review' },
  { event: 'AML rule TAML-AML-F16-001 applied — Section F Q16 = NO', detail: 'Rule version 1.0 · AI override disabled · Score contribution: 0', case: 'TAML-2026-0087', actor: 'Rules Engine', timestamp: '10 Aug 2026  10:18', type: 'Rules Engine' },
  { event: 'PI calculation completed — PASS', detail: 'Total qualifying portfolio HKD 52.4m · Threshold HKD 8m', case: 'TAML-2026-0087', actor: 'Calculation Engine', timestamp: '10 Aug 2026  10:16', type: 'Calculation Engine' },
  { event: 'Bank statement extracted — HSBC', detail: 'Confidence 97% · Closing balance HKD 10,750,860', case: 'TAML-2026-0087', actor: 'AI Extraction System', timestamp: '10 Aug 2026  10:13', type: 'AI Extraction' },
  { event: 'KYC reconciliation completed', detail: '4 documents cross-checked · 0 conflicts', case: 'TAML-2026-0087', actor: 'System', timestamp: '10 Aug 2026  10:10', type: 'Calculation Engine' },
  { event: 'Case TAML-2026-0086 created — John Chan', detail: 'Individual · Ten Fund Global · USD 1,000,000', case: 'TAML-2026-0086', actor: 'Rachel Ng', timestamp: '09 Aug 2026  09:30', type: 'System' },
  { event: 'PI calculation completed — PASS', detail: 'Individual threshold HKD 8m · Portfolio HKD 12.6m', case: 'TAML-2026-0086', actor: 'Calculation Engine', timestamp: '09 Aug 2026  10:05', type: 'Calculation Engine' },
  { event: 'Case TAML-2026-0085 suspended — Peter Wong', detail: 'Risk profile mismatch: client Growth 3, fund requires Aggressive 4', case: 'TAML-2026-0085', actor: 'Loretta Cheung', timestamp: '08 Aug 2026  14:30', type: 'Human Review' },
  { event: 'Case TAML-2026-0087 created — ABC Holdings Limited', detail: 'Corporate · Silicon Alpha Global Fund · USD 5,000,000', case: 'TAML-2026-0087', actor: 'Rachel Ng', timestamp: '10 Aug 2026  09:40', type: 'System' },
];

const typeStyle: Record<EventType | 'System', { bg: string; color: string }> = {
  'Human Review': { bg: '#e9e4ff', color: '#5b44bd' },
  'AI Extraction': { bg: '#daeeff', color: '#0a4da6' },
  'Calculation Engine': { bg: '#dff4e8', color: '#167641' },
  'Rules Engine': { bg: '#fff0d5', color: '#a76300' },
  'System': { bg: '#f0f2f5', color: '#4b5870' },
};

export function AuditView() {
  return (
    <div style={{ padding: 20 }}>
      <div style={{ marginBottom: 16 }}>
        <div style={{ fontSize: 16, fontWeight: 700 }}>System Audit Trail</div>
        <div style={{ fontSize: 11, color: '#657086', marginTop: 2 }}>Immutable system-wide activity log · {EVENTS.length} events shown</div>
      </div>

      <div style={{ background: '#fff', border: '1px solid #e1e6ef', borderRadius: 10, overflow: 'hidden', boxShadow: '0 1px 3px rgba(20,35,60,0.04)' }}>
        <div style={{ padding: '12px 16px', borderBottom: '1px solid #e1e6ef', display: 'flex', gap: 10, alignItems: 'center', background: '#fafbfc' }}>
          <div style={{ fontSize: 12, fontWeight: 700, flex: 1 }}>All Events</div>
          <div style={{ display: 'flex', gap: 8 }}>
            {(['Human Review', 'AI Extraction', 'Calculation Engine', 'Rules Engine', 'System'] as EventType[]).map(t => {
              const s = typeStyle[t];
              return (
                <span key={t} style={{ background: s.bg, color: s.color, borderRadius: 4, padding: '2px 7px', fontSize: 9, fontWeight: 700 }}>
                  {t}
                </span>
              );
            })}
          </div>
        </div>
        {EVENTS.map((ev, i) => {
          const ts = typeStyle[ev.type] ?? typeStyle['System'];
          return (
            <div
              key={i}
              style={{
                display: 'grid',
                gridTemplateColumns: '180px 1fr 150px 130px',
                gap: 12,
                padding: '12px 16px',
                borderBottom: '1px solid #edf0f5',
                alignItems: 'start',
              }}
            >
              <div>
                <div style={{ fontSize: 10, color: '#657086', fontFamily: 'monospace' }}>{ev.timestamp}</div>
                <span style={{ display: 'inline-block', marginTop: 4, background: ts.bg, color: ts.color, borderRadius: 4, padding: '2px 6px', fontSize: 9, fontWeight: 700 }}>
                  {ev.type}
                </span>
              </div>
              <div>
                <div style={{ fontSize: 11, fontWeight: 600, marginBottom: 2 }}>{ev.event}</div>
                <div style={{ fontSize: 10, color: '#657086' }}>{ev.detail}</div>
              </div>
              <div style={{ fontSize: 10, color: '#075fd5', fontFamily: 'monospace' }}>{ev.case}</div>
              <div style={{ fontSize: 10, color: '#657086', textAlign: 'right' }}>{ev.actor}</div>
            </div>
          );
        })}
        <div style={{ padding: '10px 16px', background: '#fafbfc', fontSize: 10, color: '#657086', borderTop: '1px solid #e1e6ef' }}>
          All events are cryptographically hashed and immutable. Audit records cannot be edited or deleted. Timestamps are in HKT (UTC+8).
        </div>
      </div>
    </div>
  );
}
