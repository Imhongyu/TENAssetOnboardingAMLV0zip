'use client';
import React, { useState } from 'react';

const DOCS = [
  { name: 'Certificate of Incorporation', date: '10 Aug 2026', status: 'ok' },
  { name: 'Business Registration', date: '10 Aug 2026', status: 'ok' },
  { name: 'Memorandum & Articles', date: '10 Aug 2026', status: 'ok' },
  { name: 'Board Resolution', date: '10 Aug 2026', status: 'ok' },
  { name: 'Shareholder Register', date: '10 Aug 2026', status: 'ok' },
  { name: 'UBO Declaration', date: '10 Aug 2026', status: 'ok' },
  { name: 'Bank Statement – HSBC', date: '24 Jul 2026', status: 'active' },
  { name: 'Audited Financial Statements', date: '10 Aug 2026', status: 'ok' },
  { name: 'Subscription Agreement', date: '10 Aug 2026', status: 'review' },
];

const EXTRACTED = [
  { field: 'Account Name', value: 'ABC Holdings Limited', confidence: '99%', type: 'ai' },
  { field: 'Account Number', value: '004-123***-838', confidence: '99%', type: 'ai' },
  { field: 'Statement Date', value: '24 Jul 2026', confidence: '99%', type: 'ai' },
  { field: 'Address', value: '12/F, One Pacific Place', confidence: '98%', type: 'ai' },
  { field: 'Closing Balance', value: 'HKD 10,750,860', confidence: '97%', type: 'ai' },
  { field: 'Address Age', value: '34 days', confidence: 'Rule', type: 'rule' },
];

export function DocumentsTab() {
  const [activeDoc, setActiveDoc] = useState(6);

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '210px 1fr 280px', gap: 10, padding: 12 }}>
      {/* Doc list */}
      <div style={{ border: '1px solid #e1e6ef', borderRadius: 7, overflow: 'hidden' }}>
        {DOCS.map((doc, i) => (
          <div
            key={i}
            onClick={() => setActiveDoc(i)}
            style={{
              padding: '9px 10px',
              borderBottom: '1px solid #e1e6ef',
              cursor: 'pointer',
              background: i === activeDoc ? '#eaf3ff' : '#fff',
              color: i === activeDoc ? '#075fd5' : '#162238',
            }}
          >
            <div style={{ fontSize: 11, fontWeight: i === activeDoc ? 600 : 400 }}>{doc.name}</div>
            <div style={{ fontSize: 10, color: i === activeDoc ? '#4a90d9' : '#657086', marginTop: 2 }}>{doc.date}</div>
          </div>
        ))}
      </div>

      {/* Document preview */}
      <div style={{ border: '1px solid #e1e6ef', borderRadius: 7, background: '#f9fafb', padding: 16, overflowY: 'auto' }}>
        <div style={{ background: '#fff', border: '1px solid #dfe4ec', minHeight: 440, padding: 24, boxShadow: '0 4px 16px rgba(0,0,0,0.06)' }}>
          <div style={{ fontSize: 22, color: '#d61f26', fontWeight: 700, marginBottom: 4 }}>HSBC</div>
          <div style={{ fontSize: 11, color: '#657086', marginBottom: 16 }}>Commercial Banking · Statement of Account</div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 20 }}>
            <div style={{ fontSize: 12 }}>
              <strong>ABC Holdings Limited</strong><br />
              <span style={{ color: '#657086' }}>12/F, One Pacific Place, Hong Kong</span>
            </div>
            <div style={{ fontSize: 11, color: '#657086', textAlign: 'right' }}>
              Statement Date: 24 Jul 2026<br />
              Account: 004-123***-838
            </div>
          </div>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 10 }}>
            <thead>
              <tr>
                {['Date', 'Description', 'Debit', 'Credit', 'Balance'].map((h) => (
                  <th key={h} style={{ padding: '5px 7px', border: '1px solid #e6e9ef', background: '#fafbfc', fontWeight: 600, textAlign: 'left' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[
                ['01 Jul', 'Opening balance', '', '', '8,125,430'],
                ['08 Jul', 'Securities purchase', '450,000', '', '7,675,430'],
                ['15 Jul', 'Dividend received', '', '2,200,000', '9,875,430'],
                ['24 Jul', 'Securities sale', '', '2,800,000', '12,675,430'],
                ['28 Jul', 'Management fee', '124,570', '', '12,550,860'],
                ['31 Jul', 'Closing balance', '', '', '10,750,860'],
              ].map((row, i) => (
                <tr key={i}>
                  {row.map((cell, j) => (
                    <td key={j} style={{ padding: '5px 7px', border: '1px solid #e6e9ef', fontFamily: j >= 2 ? 'monospace' : 'inherit', textAlign: j >= 2 ? 'right' : 'left' }}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* AI extracted data */}
      <div style={{ border: '1px solid #e1e6ef', borderRadius: 7, padding: 12 }}>
        <div style={{ fontSize: 11, fontWeight: 700, marginBottom: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          AI Extracted Data
          <span style={{ background: '#daeeff', color: '#0a4da6', borderRadius: 4, padding: '2px 6px', fontSize: 9, fontWeight: 600 }}>AI Extraction</span>
        </div>
        {EXTRACTED.map((row) => (
          <div key={row.field} style={{ display: 'grid', gridTemplateColumns: '1fr 1.2fr 44px', gap: 6, padding: '7px 0', borderBottom: '1px solid #eef1f5', alignItems: 'center' }}>
            <span style={{ fontSize: 10, color: '#657086' }}>{row.field}</span>
            <strong style={{ fontSize: 11 }}>{row.value}</strong>
            <span style={{ fontSize: 10, color: row.type === 'rule' ? '#e49a15' : '#1e9f61', fontWeight: 600, textAlign: 'right' }}>{row.confidence}</span>
          </div>
        ))}
        <div style={{ marginTop: 12, display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button style={{ border: 'none', background: '#eef2f7', borderRadius: 6, padding: '7px 10px', fontSize: 11, fontWeight: 600, cursor: 'pointer', color: '#22324e' }}>
            View Extraction Log
          </button>
        </div>
        <div style={{ marginTop: 12, padding: 8, background: '#f7f9fc', borderRadius: 6, fontSize: 10, color: '#657086', lineHeight: 1.5 }}>
          Confidence scores are AI-generated estimates. All extracted data must be verified by a compliance officer before use.
        </div>
      </div>
    </div>
  );
}
