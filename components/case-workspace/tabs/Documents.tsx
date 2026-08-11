'use client';
import React, { useState } from 'react';

type HumanStatus = 'Verified' | 'Pending Review' | 'Conflict' | 'Rejected';

interface ExtractedField {
  field: string;
  value: string;
  confidence: string;
  humanStatus: HumanStatus;
  source: string;
  sourcePage: string;
  type: 'ai' | 'rule';
}

const INITIAL_EXTRACTED: ExtractedField[] = [
  { field: 'Account Name', value: 'ABC Holdings Limited', confidence: '99%', humanStatus: 'Verified', source: 'HSBC Bank Statement', sourcePage: 'Page 1', type: 'ai' },
  { field: 'Account Number', value: '004-123***-838', confidence: '99%', humanStatus: 'Verified', source: 'HSBC Bank Statement', sourcePage: 'Page 1', type: 'ai' },
  { field: 'Statement Date', value: '24 Jul 2026', confidence: '99%', humanStatus: 'Verified', source: 'HSBC Bank Statement', sourcePage: 'Page 1', type: 'ai' },
  { field: 'Address', value: '12/F, One Pacific Place', confidence: '98%', humanStatus: 'Pending Review', source: 'HSBC Bank Statement', sourcePage: 'Page 1', type: 'ai' },
  { field: 'Closing Balance', value: 'HKD 10,750,860', confidence: '97%', humanStatus: 'Verified', source: 'HSBC Bank Statement', sourcePage: 'Page 1', type: 'ai' },
  { field: 'Address Age', value: '34 days', confidence: '—', humanStatus: 'Verified', source: 'Calculation Engine', sourcePage: 'Rule KYC-ADDR-001', type: 'rule' },
];

const DOCS = [
  { name: 'Certificate of Incorporation', date: '10 Aug 2026' },
  { name: 'Business Registration', date: '10 Aug 2026' },
  { name: 'Memorandum & Articles', date: '10 Aug 2026' },
  { name: 'Board Resolution', date: '10 Aug 2026' },
  { name: 'Shareholder Register', date: '10 Aug 2026' },
  { name: 'UBO Declaration', date: '10 Aug 2026' },
  { name: 'Bank Statement – HSBC', date: '24 Jul 2026' },
  { name: 'Audited Financial Statements', date: '10 Aug 2026' },
  { name: 'Subscription Agreement', date: '10 Aug 2026' },
];

const humanStatusStyle: Record<HumanStatus, React.CSSProperties> = {
  'Verified': { background: '#dff4e8', color: '#167641' },
  'Pending Review': { background: '#fff0d5', color: '#a76300' },
  'Conflict': { background: '#fde2e2', color: '#b32626' },
  'Rejected': { background: '#fde2e2', color: '#b32626' },
};

export function DocumentsTab() {
  const [activeDoc, setActiveDoc] = useState(6);
  const [fields, setFields] = useState<ExtractedField[]>(INITIAL_EXTRACTED);
  const [activeEvidence, setActiveEvidence] = useState<string | null>(null);

  const flagConflict = (fieldName: string) => {
    setFields(prev => prev.map(f => f.field === fieldName ? { ...f, humanStatus: 'Conflict' } : f));
  };
  const verify = (fieldName: string) => {
    setFields(prev => prev.map(f => f.field === fieldName ? { ...f, humanStatus: 'Verified' } : f));
  };

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '200px 1fr 300px', gap: 10, padding: 12 }}>
      {/* Doc list */}
      <div style={{ border: '1px solid #e1e6ef', borderRadius: 7, overflow: 'hidden' }}>
        {DOCS.map((doc, i) => (
          <div
            key={i}
            onClick={() => setActiveDoc(i)}
            style={{ padding: '9px 10px', borderBottom: '1px solid #e1e6ef', cursor: 'pointer', background: i === activeDoc ? '#eaf3ff' : '#fff', color: i === activeDoc ? '#075fd5' : '#162238' }}
          >
            <div style={{ fontSize: 11, fontWeight: i === activeDoc ? 600 : 400 }}>{doc.name}</div>
            <div style={{ fontSize: 10, color: i === activeDoc ? '#4a90d9' : '#657086', marginTop: 2 }}>{doc.date}</div>
          </div>
        ))}
      </div>

      {/* Document preview */}
      <div style={{ border: '1px solid #e1e6ef', borderRadius: 7, background: '#f9fafb', padding: 16, overflowY: 'auto' }}>
        <div style={{ background: '#fff', border: `1px solid ${activeEvidence ? '#1268e6' : '#dfe4ec'}`, minHeight: 440, padding: 24, boxShadow: '0 4px 16px rgba(0,0,0,0.06)', transition: 'border-color 0.2s' }}>
          <div style={{ fontSize: 22, color: '#d61f26', fontWeight: 700, marginBottom: 4 }}>HSBC</div>
          <div style={{ fontSize: 11, color: '#657086', marginBottom: 16 }}>Commercial Banking · Statement of Account</div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 20 }}>
            <div style={{ fontSize: 12 }}>
              <strong style={{ background: activeEvidence === 'Account Name' ? '#fff9c4' : 'transparent' }}>ABC Holdings Limited</strong><br />
              <span style={{ color: '#657086', background: activeEvidence === 'Address' ? '#fff9c4' : 'transparent' }}>12/F, One Pacific Place, Hong Kong</span>
            </div>
            <div style={{ fontSize: 11, color: '#657086', textAlign: 'right' }}>
              Statement Date: <span style={{ background: activeEvidence === 'Statement Date' ? '#fff9c4' : 'transparent' }}>24 Jul 2026</span><br />
              Account: <span style={{ background: activeEvidence === 'Account Number' ? '#fff9c4' : 'transparent' }}>004-123***-838</span>
            </div>
          </div>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 10 }}>
            <thead>
              <tr>{['Date', 'Description', 'Debit', 'Credit', 'Balance'].map(h => (
                <th key={h} style={{ padding: '5px 7px', border: '1px solid #e6e9ef', background: '#fafbfc', fontWeight: 600, textAlign: 'left' }}>{h}</th>
              ))}</tr>
            </thead>
            <tbody>
              {[['01 Jul', 'Opening balance', '', '', '8,125,430'],
                ['08 Jul', 'Securities purchase', '450,000', '', '7,675,430'],
                ['15 Jul', 'Dividend received', '', '2,200,000', '9,875,430'],
                ['24 Jul', 'Securities sale', '', '2,800,000', '12,675,430'],
                ['28 Jul', 'Management fee', '124,570', '', '12,550,860'],
                ['31 Jul', 'Closing balance', '', '', <span key="bal" style={{ background: activeEvidence === 'Closing Balance' ? '#fff9c4' : 'transparent' }}>10,750,860</span>],
              ].map((row, i) => (
                <tr key={i}>
                  {row.map((cell, j) => (
                    <td key={j} style={{ padding: '5px 7px', border: '1px solid #e6e9ef', textAlign: j >= 2 ? 'right' : 'left' }}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {activeEvidence && (
            <div style={{ marginTop: 16, padding: '8px 12px', background: '#fff9c4', border: '1px solid #f0d060', borderRadius: 6, fontSize: 11 }}>
              📍 Highlighted: <strong>{activeEvidence}</strong> — Source: HSBC Bank Statement, Page 1
            </div>
          )}
        </div>
      </div>

      {/* AI Extracted Data panel */}
      <div style={{ border: '1px solid #e1e6ef', borderRadius: 7, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
        <div style={{ padding: '10px 12px', borderBottom: '1px solid #e1e6ef', background: '#fafbfc' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
            <div style={{ fontSize: 11, fontWeight: 700 }}>AI Extracted Data</div>
            <span style={{ background: '#daeeff', color: '#0a4da6', borderRadius: 4, padding: '2px 6px', fontSize: 9, fontWeight: 700 }}>AI Extraction</span>
          </div>
          <div style={{ fontSize: 9, color: '#b32626', background: '#fff0f0', border: '1px solid #f2c1c1', borderRadius: 4, padding: '4px 7px', fontWeight: 600 }}>
            ⚠ AI Confidence ≠ Human Verification. All fields require independent human review.
          </div>
        </div>

        <div style={{ overflowY: 'auto', flex: 1 }}>
          {fields.map((row) => (
            <div
              key={row.field}
              style={{ padding: '10px 12px', borderBottom: '1px solid #eef1f5', background: activeEvidence === row.field ? '#f0f7ff' : undefined }}
            >
              <div style={{ fontSize: 10, color: '#657086', fontWeight: 600, marginBottom: 3 }}>{row.field}</div>
              <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 5 }}>{row.value}</div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4, marginBottom: 6 }}>
                <div>
                  <div style={{ fontSize: 9, color: '#657086', marginBottom: 1 }}>AI Confidence</div>
                  <div style={{ fontSize: 10, fontWeight: 700, color: row.type === 'rule' ? '#e49a15' : '#1e9f61' }}>
                    {row.confidence}
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: 9, color: '#657086', marginBottom: 1 }}>Human Verification</div>
                  <span style={{ borderRadius: 4, padding: '2px 6px', fontSize: 9, fontWeight: 700, ...humanStatusStyle[row.humanStatus] }}>
                    {row.humanStatus}
                  </span>
                </div>
              </div>

              <div style={{ fontSize: 9, color: '#657086', marginBottom: 6 }}>
                Source: <strong style={{ color: '#162238' }}>{row.source}</strong> · {row.sourcePage}
              </div>

              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                <button
                  onClick={() => setActiveEvidence(activeEvidence === row.field ? null : row.field)}
                  style={{ border: 'none', background: activeEvidence === row.field ? '#daeeff' : '#eef2f7', borderRadius: 4, padding: '3px 7px', fontSize: 9, fontWeight: 600, cursor: 'pointer', color: activeEvidence === row.field ? '#0a4da6' : '#22324e' }}
                >
                  View Evidence
                </button>
                {row.humanStatus !== 'Verified' && (
                  <button
                    onClick={() => verify(row.field)}
                    style={{ border: 'none', background: '#dff4e8', borderRadius: 4, padding: '3px 7px', fontSize: 9, fontWeight: 600, cursor: 'pointer', color: '#167641' }}
                  >
                    Verify
                  </button>
                )}
                {row.humanStatus !== 'Conflict' && row.humanStatus !== 'Rejected' && (
                  <button
                    onClick={() => flagConflict(row.field)}
                    style={{ border: 'none', background: '#fde2e2', borderRadius: 4, padding: '3px 7px', fontSize: 9, fontWeight: 600, cursor: 'pointer', color: '#b32626' }}
                  >
                    Flag Conflict
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        <div style={{ padding: '8px 12px', borderTop: '1px solid #e1e6ef', background: '#fafbfc', fontSize: 9, color: '#657086', lineHeight: 1.5 }}>
          Human verification is independent of AI confidence. A field may have 99% AI confidence but still require human sign-off before it can be used in the case record.
        </div>
      </div>
    </div>
  );
}
