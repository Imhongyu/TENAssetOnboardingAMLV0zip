import React from 'react';
import { KPICard } from '@/components/dashboard/KPICard';

const DOC_QUEUE = [
  { name: 'Certificate of Incorporation — ABC Holdings Limited', case: 'TAML-2026-0087', type: 'Corporate Docs', confidence: '99%', status: 'Processed', date: '10 Aug 2026' },
  { name: 'Bank Statement — HSBC', case: 'TAML-2026-0087', type: 'Bank Statement', confidence: '97%', status: 'Processed', date: '10 Aug 2026' },
  { name: 'Audited Financial Statements FY2025', case: 'TAML-2026-0087', type: 'Financial', confidence: '96%', status: 'Processed', date: '10 Aug 2026' },
  { name: 'HKID — John Chan', case: 'TAML-2026-0086', type: 'Identity', confidence: '99%', status: 'Processed', date: '09 Aug 2026' },
  { name: 'Address Proof — Utility Bill', case: 'TAML-2026-0086', type: 'Address', confidence: '95%', status: 'Review', date: '09 Aug 2026' },
  { name: 'Passport — Peter Wong', case: 'TAML-2026-0085', type: 'Identity', confidence: '99%', status: 'Processed', date: '08 Aug 2026' },
  { name: 'Source of Wealth Declaration — Peter Wong', case: 'TAML-2026-0085', type: 'SOW', confidence: '—', status: 'Review', date: '08 Aug 2026' },
];

const statusStyle: Record<string, React.CSSProperties> = {
  Processed: { background: '#dff4e8', color: '#167641' },
  Review: { background: '#fff0d5', color: '#a76300' },
  Rejected: { background: '#fde2e2', color: '#b32626' },
};

export function DocumentsView() {
  return (
    <div style={{ padding: 20 }}>
      <div style={{ marginBottom: 16 }}>
        <div style={{ fontSize: 16, fontWeight: 700 }}>Document Processing Queue</div>
        <div style={{ fontSize: 11, color: '#657086', marginTop: 2 }}>AI extraction and evidence review queue</div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 12, marginBottom: 16 }}>
        <KPICard label="Uploaded Today" value={27} />
        <KPICard label="Processed" value={24} variant="success" />
        <KPICard label="Needs Review" value={3} variant="warn" />
        <KPICard label="Rejected" value={0} />
        <KPICard label="Avg Confidence" value="97%" variant="success" />
      </div>

      <div style={{ background: '#fff', border: '1px solid #e1e6ef', borderRadius: 10, overflow: 'hidden', boxShadow: '0 1px 3px rgba(20,35,60,0.04)' }}>
        <div style={{ padding: '12px 16px', borderBottom: '1px solid #e1e6ef', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ fontSize: 13, fontWeight: 600 }}>All Documents</div>
          <button style={{ border: 'none', background: '#eef2f7', borderRadius: 6, padding: '7px 12px', fontSize: 11, fontWeight: 600, cursor: 'pointer', color: '#22324e' }}>
            Upload Documents
          </button>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table>
            <thead>
              <tr>
                {['Document', 'Case', 'Type', 'AI Confidence', 'Status', 'Uploaded', 'Action'].map(h => <th key={h}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {DOC_QUEUE.map((d, i) => (
                <tr key={i}>
                  <td style={{ fontWeight: 500 }}>{d.name}</td>
                  <td style={{ fontFamily: 'monospace', fontSize: 10, color: '#657086' }}>{d.case}</td>
                  <td>{d.type}</td>
                  <td style={{ color: d.confidence === '—' ? '#657086' : '#1e9f61', fontWeight: 600 }}>{d.confidence}</td>
                  <td>
                    <span style={{ borderRadius: 5, padding: '3px 7px', fontSize: 10, fontWeight: 600, ...statusStyle[d.status] }}>
                      {d.status}
                    </span>
                  </td>
                  <td style={{ color: '#657086' }}>{d.date}</td>
                  <td>
                    <button style={{ border: 'none', background: '#eef2f7', borderRadius: 5, padding: '5px 9px', fontSize: 10, fontWeight: 600, cursor: 'pointer', color: '#22324e' }}>
                      Review
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
