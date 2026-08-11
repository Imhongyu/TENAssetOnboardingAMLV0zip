import React from 'react';

type EventType = 'Human Review' | 'AI Extraction' | 'Calculation Engine' | 'Rules Engine' | 'System';

const EVENTS: { event: string; detail: string; timestamp: string; type: EventType; actor: string }[] = [
  { event: 'Compliance officer reviewed Source of Wealth exception', detail: 'Exception EX-001 reviewed; additional evidence requested', timestamp: '10 Aug 2026  10:28', type: 'Human Review', actor: 'Loretta Cheung' },
  { event: 'AI completed AML Assessment — Medium risk', detail: 'Total score: 23 · Sections A–F evaluated', timestamp: '10 Aug 2026  10:20', type: 'AI Extraction', actor: 'System' },
  { event: 'Firm Rule applied: TAML-AML-F16-001 · Section F Q16 = NO', detail: 'Rule version 1.0 · AI override disabled', timestamp: '10 Aug 2026  10:18', type: 'Rules Engine', actor: 'Rules Engine' },
  { event: 'PI Assessment calculation completed', detail: 'Total qualifying portfolio HKD 52.4m · Threshold HKD 8m · PASS', timestamp: '10 Aug 2026  10:16', type: 'Calculation Engine', actor: 'Calculation Engine' },
  { event: 'Bank statement extracted — HSBC', detail: 'Confidence 97% · Closing balance HKD 10,750,860', timestamp: '10 Aug 2026  10:13', type: 'AI Extraction', actor: 'System' },
  { event: 'KYC Golden Client Record reconciled', detail: 'All identity fields matched across 4 documents · 0 conflicts', timestamp: '10 Aug 2026  10:10', type: 'Calculation Engine', actor: 'System' },
  { event: 'Documents uploaded by Relationship Manager', detail: '14 documents · Certificate of Incorporation, Bank Statement, Financial Statements and others', timestamp: '10 Aug 2026  09:45', type: 'Human Review', actor: 'Rachel Ng' },
  { event: 'Case TAML-2026-0087 created', detail: 'Corporate · Silicon Alpha Global Fund · USD 5,000,000', timestamp: '10 Aug 2026  09:40', type: 'System', actor: 'Rachel Ng' },
];

const typeStyle: Record<EventType | 'System', { bg: string; color: string }> = {
  'Human Review': { bg: '#e9e4ff', color: '#5b44bd' },
  'AI Extraction': { bg: '#daeeff', color: '#0a4da6' },
  'Calculation Engine': { bg: '#dff4e8', color: '#167641' },
  'Rules Engine': { bg: '#fff0d5', color: '#a76300' },
  'System': { bg: '#f0f2f5', color: '#4b5870' },
};

export function CaseAuditTrailTab() {
  return (
    <div style={{ padding: 16 }}>
      <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, overflow: 'hidden' }}>
        <div style={{ padding: '12px 14px', borderBottom: '1px solid #e1e6ef', display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#fafbfc' }}>
          <div style={{ fontSize: 11, fontWeight: 700 }}>Case Audit Trail</div>
          <span style={{ fontSize: 10, color: '#657086' }}>Immutable · {EVENTS.length} events · Case TAML-2026-0087</span>
        </div>
        {EVENTS.map((ev, i) => {
          const ts = typeStyle[ev.type] ?? typeStyle['System'];
          return (
            <div key={i} style={{ display: 'grid', gridTemplateColumns: '170px 1fr 160px', gap: 12, padding: '12px 14px', borderBottom: '1px solid #edf0f5', alignItems: 'start' }}>
              <div>
                <div style={{ fontSize: 10, color: '#657086', fontFamily: 'monospace' }}>{ev.timestamp}</div>
                <span style={{ display: 'inline-block', marginTop: 4, background: ts.bg, color: ts.color, borderRadius: 4, padding: '2px 6px', fontSize: 9, fontWeight: 700 }}>
                  {ev.type}
                </span>
              </div>
              <div>
                <div style={{ fontSize: 11, fontWeight: 600, marginBottom: 3 }}>{ev.event}</div>
                <div style={{ fontSize: 10, color: '#657086' }}>{ev.detail}</div>
              </div>
              <div style={{ fontSize: 10, color: '#657086', textAlign: 'right' }}>{ev.actor}</div>
            </div>
          );
        })}
        <div style={{ padding: '10px 14px', background: '#fafbfc', fontSize: 10, color: '#657086' }}>
          All events are cryptographically hashed and immutable. Audit records cannot be edited or deleted.
        </div>
      </div>
    </div>
  );
}
