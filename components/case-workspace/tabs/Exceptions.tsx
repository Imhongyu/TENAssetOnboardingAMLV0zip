'use client';
import React, { useState } from 'react';

type Severity = 'Critical' | 'High' | 'Medium' | 'Low';
type ExStatus = 'Open' | 'Under Review' | 'Awaiting Client' | 'Resolved' | 'Escalated';
type AssessmentType = 'Evidence' | 'Calculation' | 'Firm Rule' | 'Compliance Judgment';

interface Exception {
  id: string;
  severity: Severity;
  category: string;
  title: string;
  description: string;
  source: string;
  assignedTo: string;
  status: ExStatus;
  requiredAction: string;
  assessmentType: AssessmentType;
  raised: string;
  age: string;
  dueDate: string;
  blocksOnboarding: boolean;
}

const INITIAL: Exception[] = [
  {
    id: 'EX-001',
    severity: 'Medium',
    category: 'AML / KYC',
    title: 'Source of Wealth Explanation Insufficient',
    description: 'Client stated business income and dividends as source of wealth. Compliance requires additional documentary support — audited accounts or third-party evidence of the specific income stream(s) before approval can proceed.',
    source: 'AML Assessment — Section D, Q2',
    assignedTo: 'Loretta Cheung',
    status: 'Awaiting Client',
    requiredAction: 'Obtain documentary evidence of source of wealth — e.g. audited financial statements, dividend payment records or tax returns.',
    assessmentType: 'Compliance Judgment',
    raised: '10 Aug 2026',
    age: '1 day',
    dueDate: '13 Aug 2026',
    blocksOnboarding: true,
  },
  {
    id: 'EX-002',
    severity: 'Medium',
    category: 'AML / Corporate Structure',
    title: 'AML Ownership Structure — Additional Clarification Required',
    description: 'The ownership chart discloses two intermediate corporate holding entities above the UBOs. AML policy requires confirmation of the ultimate beneficial ownership chain and the business purpose of each intermediate entity.',
    source: 'AML Assessment — Section A, Q3',
    assignedTo: 'Loretta Cheung',
    status: 'Under Review',
    requiredAction: 'Obtain a complete ownership diagram with entity names, jurisdictions, and incorporation numbers for all intermediate entities. Confirm UBO chain.',
    assessmentType: 'Compliance Judgment',
    raised: '10 Aug 2026',
    age: '1 day',
    dueDate: '14 Aug 2026',
    blocksOnboarding: false,
  },
];

const sevStyle: Record<Severity, React.CSSProperties> = {
  Critical: { background: '#fde2e2', color: '#b32626' },
  High: { background: '#ffe8d5', color: '#a05000' },
  Medium: { background: '#fff0d5', color: '#a76300' },
  Low: { background: '#f0f2f5', color: '#4b5870' },
};

const statusStyle: Record<ExStatus, React.CSSProperties> = {
  Open: { background: '#fde2e2', color: '#b32626' },
  'Under Review': { background: '#fff0d5', color: '#a76300' },
  'Awaiting Client': { background: '#fff9ef', color: '#996000' },
  Resolved: { background: '#dff4e8', color: '#167641' },
  Escalated: { background: '#e9e4ff', color: '#5b44bd' },
};

const typeStyle: Record<AssessmentType, { bg: string; color: string }> = {
  'Evidence': { bg: '#daeeff', color: '#0a4da6' },
  'Calculation': { bg: '#e0f4fa', color: '#0e6f8e' },
  'Firm Rule': { bg: '#fff0d5', color: '#a76300' },
  'Compliance Judgment': { bg: '#e9e4ff', color: '#5b44bd' },
};

export function ExceptionsTab() {
  const [exceptions, setExceptions] = useState<Exception[]>(INITIAL);
  const [comments, setComments] = useState<Record<string, string>>({});
  const [showComment, setShowComment] = useState<string | null>(null);

  const updateStatus = (id: string, status: ExStatus) => {
    setExceptions(e => e.map(ex => ex.id === id ? { ...ex, status } : ex));
  };

  const open = exceptions.filter(e => e.status !== 'Resolved');
  const resolved = exceptions.filter(e => e.status === 'Resolved');

  return (
    <div style={{ padding: 16 }}>
      {/* Summary */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10, marginBottom: 14 }}>
        {(['Open', 'Under Review', 'Awaiting Client', 'Resolved'] as ExStatus[]).map(s => (
          <div key={s} style={{ border: '1px solid #e1e6ef', borderRadius: 7, padding: '10px 12px', textAlign: 'center' }}>
            <div style={{ fontSize: 18, fontWeight: 700, color: s === 'Resolved' ? '#1e9f61' : s === 'Open' ? '#d94141' : '#e49a15' }}>
              {exceptions.filter(e => e.status === s).length}
            </div>
            <div style={{ fontSize: 10, color: '#657086', marginTop: 2 }}>{s}</div>
          </div>
        ))}
      </div>

      {open.map((ex) => {
        const ts = typeStyle[ex.assessmentType];
        return (
          <div key={ex.id} style={{ border: `1px solid ${ex.severity === 'Medium' ? '#f1d8a5' : '#f2c1c1'}`, borderRadius: 10, padding: 16, marginBottom: 12, background: ex.severity === 'Medium' ? '#fffcf7' : '#fff8f8' }}>
            {/* Header */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 10 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <span style={{ borderRadius: 4, padding: '2px 7px', fontSize: 9, fontWeight: 700, ...sevStyle[ex.severity] }}>{ex.severity.toUpperCase()}</span>
                <span style={{ background: ts.bg, color: ts.color, borderRadius: 4, padding: '2px 7px', fontSize: 9, fontWeight: 700 }}>{ex.assessmentType}</span>
                <span style={{ fontFamily: 'monospace', fontSize: 10, color: '#657086' }}>{ex.id}</span>
              </div>
              <span style={{ borderRadius: 4, padding: '2px 8px', fontSize: 10, fontWeight: 600, ...statusStyle[ex.status] }}>{ex.status}</span>
            </div>

            <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>{ex.title}</div>

            {/* Fields grid */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '4px 20px', marginBottom: 10 }}>
              {[
                { label: 'Category', value: ex.category },
                { label: 'Source', value: ex.source },
                { label: 'Assigned To', value: ex.assignedTo },
                { label: 'Raised', value: ex.raised },
                { label: 'Age', value: ex.age },
                { label: 'Due Date', value: ex.dueDate },
              ].map(f => (
                <div key={f.label} style={{ display: 'flex', gap: 6, fontSize: 11 }}>
                  <span style={{ color: '#657086', minWidth: 80 }}>{f.label}:</span>
                  <strong>{f.value}</strong>
                </div>
              ))}
              <div style={{ display: 'flex', gap: 6, fontSize: 11, alignItems: 'center' }}>
                <span style={{ color: '#657086', minWidth: 80 }}>Blocks Onboarding:</span>
                <span style={{
                  borderRadius: 4, padding: '2px 7px', fontSize: 9, fontWeight: 700,
                  background: ex.blocksOnboarding ? '#fde2e2' : '#dff4e8',
                  color: ex.blocksOnboarding ? '#b32626' : '#167641',
                }}>
                  {ex.blocksOnboarding ? 'YES' : 'NO'}
                </span>
              </div>
            </div>

            <p style={{ fontSize: 11, color: '#2d3f56', lineHeight: 1.6, marginBottom: 8 }}>{ex.description}</p>

            <div style={{ background: 'rgba(0,0,0,0.03)', borderRadius: 6, padding: '8px 10px', marginBottom: 10, fontSize: 11 }}>
              <span style={{ fontWeight: 700, color: '#657086' }}>Required Action: </span>{ex.requiredAction}
            </div>

            {/* Comment */}
            {showComment === ex.id && (
              <div style={{ marginBottom: 10 }}>
                <textarea
                  value={comments[ex.id] ?? ''}
                  onChange={e => setComments(c => ({ ...c, [ex.id]: e.target.value }))}
                  placeholder="Add a compliance note..."
                  rows={3}
                  style={{ width: '100%', border: '1px solid #d8dfeb', borderRadius: 6, padding: '8px 10px', fontSize: 11, resize: 'vertical', outline: 'none' }}
                />
                <button onClick={() => setShowComment(null)} style={{ border: 'none', background: '#1268e6', color: '#fff', borderRadius: 5, padding: '5px 10px', fontSize: 11, fontWeight: 600, cursor: 'pointer', marginTop: 4 }}>Save Note</button>
              </div>
            )}

            {/* Actions */}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                onClick={() => updateStatus(ex.id, 'Under Review')}
                style={{ border: 'none', background: '#eef2f7', borderRadius: 6, padding: '7px 12px', fontSize: 11, fontWeight: 600, cursor: 'pointer', color: '#22324e' }}
              >
                Review
              </button>
              <button
                onClick={() => updateStatus(ex.id, 'Awaiting Client')}
                style={{ border: 'none', background: '#eef2f7', borderRadius: 6, padding: '7px 12px', fontSize: 11, fontWeight: 600, cursor: 'pointer', color: '#22324e' }}
              >
                Request Information
              </button>
              <button
                onClick={() => updateStatus(ex.id, 'Resolved')}
                style={{ border: 'none', background: '#dff4e8', borderRadius: 6, padding: '7px 12px', fontSize: 11, fontWeight: 600, cursor: 'pointer', color: '#167641' }}
              >
                Resolve
              </button>
              <button
                onClick={() => updateStatus(ex.id, 'Escalated')}
                style={{ border: 'none', background: '#e9e4ff', borderRadius: 6, padding: '7px 12px', fontSize: 11, fontWeight: 600, cursor: 'pointer', color: '#5b44bd' }}
              >
                Escalate
              </button>
              <button
                onClick={() => setShowComment(showComment === ex.id ? null : ex.id)}
                style={{ border: 'none', background: '#f5f7fb', borderRadius: 6, padding: '7px 12px', fontSize: 11, fontWeight: 600, cursor: 'pointer', color: '#657086' }}
              >
                + Add Comment
              </button>
            </div>
          </div>
        );
      })}

      {resolved.length > 0 && (
        <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, padding: 12, background: '#fafbfc' }}>
          <div style={{ fontSize: 10, textTransform: 'uppercase', color: '#657086', fontWeight: 600, marginBottom: 8 }}>
            Resolved Exceptions ({resolved.length})
          </div>
          {resolved.map(ex => (
            <div key={ex.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px dashed #eef1f5', fontSize: 11 }}>
              <span style={{ color: '#657086' }}>{ex.title}</span>
              <span style={{ color: '#1e9f61', fontWeight: 600 }}>✓ Resolved</span>
            </div>
          ))}
        </div>
      )}

      {open.length === 0 && resolved.length > 0 && (
        <div style={{ background: '#eefaf3', border: '1px solid #b7e5ca', borderRadius: 8, padding: 14, textAlign: 'center', marginTop: 12 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: '#15653a', marginBottom: 4 }}>✓ All exceptions resolved</div>
          <div style={{ fontSize: 11, color: '#1e9f61' }}>This case is now ready for compliance sign-off and approval.</div>
        </div>
      )}
    </div>
  );
}
