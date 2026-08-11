import React from 'react';

type EventType = 'Human Review' | 'AI Extraction' | 'Calculation Engine' | 'Rules Engine' | 'System';

const EVENTS: {
  event: string;
  detail: string;
  timestamp: string;
  type: EventType;
  actor: string;
  assessmentType?: string;
}[] = [
  {
    event: 'Compliance Judgment — Source of Wealth accepted',
    detail: 'SOW assessment accepted pending additional documentary evidence. Exception EX-001 remains open until evidence received.',
    timestamp: '10 Aug 2026  10:35',
    type: 'Human Review',
    actor: 'Loretta Cheung',
    assessmentType: 'Compliance Judgment',
  },
  {
    event: 'Exception EX-001 raised — Source of Wealth insufficient',
    detail: 'Medium severity · Assigned to Loretta Cheung · Status: Awaiting Client',
    timestamp: '10 Aug 2026  10:32',
    type: 'Human Review',
    actor: 'Loretta Cheung',
  },
  {
    event: 'AI completed AML Assessment — total score 23 — MEDIUM',
    detail: 'Sections A–F evaluated. Section F Q16 answered NO under Firm Rule TAML-AML-F16-001.',
    timestamp: '10 Aug 2026  10:28',
    type: 'AI Extraction',
    actor: 'System',
    assessmentType: 'Calculation',
  },
  {
    event: 'Compliance officer reviewed Source of Wealth exception',
    detail: 'Exception EX-001 reviewed. Additional documentary evidence requested from client.',
    timestamp: '10 Aug 2026  10:25',
    type: 'Human Review',
    actor: 'Loretta Cheung',
    assessmentType: 'Compliance Judgment',
  },
  {
    event: 'Firm Rule applied — TAML-AML-F16-001 · Section F Q16 = NO',
    detail: 'Version 1.0 · Effective 10 Aug 2026 · AI override disabled · Score contribution: 1',
    timestamp: '10 Aug 2026  10:18',
    type: 'Rules Engine',
    actor: 'Rules Engine',
    assessmentType: 'Firm Rule',
  },
  {
    event: 'AML questionnaire answers confirmed by AI — Sections A–E',
    detail: 'Sections A–E auto-completed from evidence. Compliance Judgment items flagged for human review.',
    timestamp: '10 Aug 2026  10:17',
    type: 'AI Extraction',
    actor: 'System',
    assessmentType: 'Evidence',
  },
  {
    event: 'PI calculation completed — Route B PASS',
    detail: 'Total assets HKD 248m > threshold HKD 40m. Confirmed qualifying portfolio HKD 52.4m. Cash deposit HKD 10.75m pending eligibility review.',
    timestamp: '10 Aug 2026  10:16',
    type: 'Calculation Engine',
    actor: 'Calculation Engine',
    assessmentType: 'Calculation',
  },
  {
    event: 'Human verified — Account Name: ABC Holdings Limited',
    detail: 'Field verified against Certificate of Incorporation. AI confidence 99%. Human status: Verified.',
    timestamp: '10 Aug 2026  10:14',
    type: 'Human Review',
    actor: 'Loretta Cheung',
    assessmentType: 'Evidence',
  },
  {
    event: 'AI extraction completed — HSBC Bank Statement',
    detail: '6 fields extracted · Avg confidence 97% · Closing balance HKD 10,750,860 · Statement date 24 Jul 2026',
    timestamp: '10 Aug 2026  10:13',
    type: 'AI Extraction',
    actor: 'System',
    assessmentType: 'Evidence',
  },
  {
    event: 'KYC Golden Client Record reconciled',
    detail: 'All identity fields matched across 4 documents (Certificate of Incorporation, Bank Statement, Subscription Agreement, Audited Accounts) · 0 conflicts.',
    timestamp: '10 Aug 2026  10:10',
    type: 'Calculation Engine',
    actor: 'System',
    assessmentType: 'Calculation',
  },
  {
    event: 'Documents uploaded by Relationship Manager',
    detail: '14 documents · Certificate of Incorporation, Bank Statement – HSBC, Audited Financial Statements, Subscription Agreement, and others.',
    timestamp: '10 Aug 2026  09:45',
    type: 'Human Review',
    actor: 'Rachel Ng',
  },
  {
    event: 'Case TAML-2026-0087 created',
    detail: 'Corporate / Institutional · Silicon Alpha Global Fund · USD 5,000,000 · Assigned to Loretta Cheung',
    timestamp: '10 Aug 2026  09:40',
    type: 'System',
    actor: 'Rachel Ng',
  },
];

const typeStyle: Record<EventType, { bg: string; color: string }> = {
  'Human Review': { bg: '#e9e4ff', color: '#5b44bd' },
  'AI Extraction': { bg: '#daeeff', color: '#0a4da6' },
  'Calculation Engine': { bg: '#dff4e8', color: '#167641' },
  'Rules Engine': { bg: '#fff0d5', color: '#a76300' },
  'System': { bg: '#f0f2f5', color: '#4b5870' },
};

const assessmentTypeStyle: Record<string, { bg: string; color: string }> = {
  'Evidence': { bg: '#daeeff', color: '#0a4da6' },
  'Calculation': { bg: '#e0f4fa', color: '#0e6f8e' },
  'Firm Rule': { bg: '#fff0d5', color: '#a76300' },
  'Compliance Judgment': { bg: '#e9e4ff', color: '#5b44bd' },
};

export function CaseAuditTrailTab() {
  return (
    <div style={{ padding: 16 }}>
      <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, overflow: 'hidden' }}>
        <div style={{ padding: '12px 14px', borderBottom: '1px solid #e1e6ef', display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#fafbfc' }}>
          <div style={{ fontSize: 11, fontWeight: 700 }}>Case Audit Trail</div>
          <span style={{ fontSize: 10, color: '#657086' }}>Immutable · {EVENTS.length} events · Case TAML-2026-0087 · Times in HKT</span>
        </div>
        {EVENTS.map((ev, i) => {
          const ts = typeStyle[ev.type];
          const as_ = ev.assessmentType ? assessmentTypeStyle[ev.assessmentType] : null;
          return (
            <div
              key={i}
              style={{
                display: 'grid',
                gridTemplateColumns: '185px 1fr 130px',
                gap: 12,
                padding: '11px 14px',
                borderBottom: '1px solid #edf0f5',
                alignItems: 'start',
              }}
            >
              <div>
                <div style={{ fontSize: 10, color: '#657086', fontFamily: 'monospace', marginBottom: 4 }}>{ev.timestamp}</div>
                <span style={{ display: 'inline-block', background: ts.bg, color: ts.color, borderRadius: 4, padding: '2px 6px', fontSize: 9, fontWeight: 700 }}>
                  {ev.type}
                </span>
                {as_ && (
                  <span style={{ display: 'inline-block', marginLeft: 4, background: as_.bg, color: as_.color, borderRadius: 4, padding: '2px 6px', fontSize: 9, fontWeight: 700 }}>
                    {ev.assessmentType}
                  </span>
                )}
              </div>
              <div>
                <div style={{ fontSize: 11, fontWeight: 600, marginBottom: 3 }}>{ev.event}</div>
                <div style={{ fontSize: 10, color: '#657086', lineHeight: 1.5 }}>{ev.detail}</div>
              </div>
              <div style={{ fontSize: 10, color: '#657086', textAlign: 'right' }}>{ev.actor}</div>
            </div>
          );
        })}
        <div style={{ padding: '10px 14px', background: '#fafbfc', fontSize: 10, color: '#657086', borderTop: '1px solid #e1e6ef' }}>
          All events are immutable. Audit records cannot be edited or deleted. Each event is timestamped and attributed to either a human actor or an automated system component.
        </div>
      </div>
    </div>
  );
}
