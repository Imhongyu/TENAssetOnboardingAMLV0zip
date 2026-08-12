import React from 'react';
import { KPICard } from '@/components/dashboard/KPICard';

type AIProcessing = 'Extracted' | 'Processing' | 'Extraction Failed';
type HumanVerification = 'Verified' | 'Pending Review' | 'Conflict' | 'Rejected';
type DocIntegrity = 'No Exception' | 'Review Required' | 'Critical Exception';

interface DocRow {
  name: string;
  case: string;
  type: string;
  aiProcessing: AIProcessing;
  confidence: string;
  humanVerification: HumanVerification;
  integrity: DocIntegrity;
  date: string;
}

const DOC_QUEUE: DocRow[] = [
  {
    name: 'Certificate of Incorporation — ABC Holdings Limited',
    case: 'TAML-2026-0087', type: 'Corporate Docs',
    aiProcessing: 'Extracted', confidence: '99%',
    humanVerification: 'Verified', integrity: 'No Exception',
    date: '10 Aug 2026',
  },
  {
    name: 'Bank Statement — HSBC',
    case: 'TAML-2026-0087', type: 'Bank Statement',
    aiProcessing: 'Extracted', confidence: '97%',
    humanVerification: 'Pending Review', integrity: 'Review Required',
    date: '10 Aug 2026',
  },
  {
    name: 'Audited Financial Statements FY2025',
    case: 'TAML-2026-0087', type: 'Financial',
    aiProcessing: 'Extracted', confidence: '96%',
    humanVerification: 'Verified', integrity: 'No Exception',
    date: '10 Aug 2026',
  },
  {
    name: 'HKID — John Chan',
    case: 'TAML-2026-0086', type: 'Identity',
    aiProcessing: 'Extracted', confidence: '99%',
    humanVerification: 'Verified', integrity: 'No Exception',
    date: '09 Aug 2026',
  },
  {
    name: 'Address Proof — Utility Bill',
    case: 'TAML-2026-0086', type: 'Address',
    aiProcessing: 'Extracted', confidence: '95%',
    humanVerification: 'Conflict', integrity: 'Review Required',
    date: '09 Aug 2026',
  },
  {
    name: 'Passport — Peter Wong',
    case: 'TAML-2026-0085', type: 'Identity',
    aiProcessing: 'Extracted', confidence: '99%',
    humanVerification: 'Verified', integrity: 'No Exception',
    date: '08 Aug 2026',
  },
  {
    name: 'Source of Wealth Declaration — Peter Wong',
    case: 'TAML-2026-0085', type: 'SOW',
    aiProcessing: 'Extraction Failed', confidence: '—',
    humanVerification: 'Pending Review', integrity: 'Review Required',
    date: '08 Aug 2026',
  },
];

const aiProcessingStyle: Record<AIProcessing, React.CSSProperties> = {
  'Extracted':         { background: '#dff4e8', color: '#167641' },
  'Processing':        { background: '#e0f4fa', color: '#0e6f8e' },
  'Extraction Failed': { background: '#fde2e2', color: '#b32626' },
};

const humanVerificationStyle: Record<HumanVerification, React.CSSProperties> = {
  'Verified':      { background: '#dff4e8', color: '#167641' },
  'Pending Review':{ background: '#fff0d5', color: '#a76300' },
  'Conflict':      { background: '#ffe8d5', color: '#a05000' },
  'Rejected':      { background: '#fde2e2', color: '#b32626' },
};

const integrityStyle: Record<DocIntegrity, React.CSSProperties> = {
  'No Exception':      { background: '#f0f2f5', color: '#4b5870' },
  'Review Required':   { background: '#fff0d5', color: '#a76300' },
  'Critical Exception':{ background: '#fde2e2', color: '#b32626' },
};

function Pill({ label, style }: { label: string; style: React.CSSProperties }) {
  return (
    <span style={{ borderRadius: 4, padding: '3px 7px', fontSize: 9, fontWeight: 700, whiteSpace: 'nowrap', ...style }}>
      {label}
    </span>
  );
}

export function DocumentsView() {
  return (
    <div style={{ padding: 20 }}>
      <div style={{ marginBottom: 16 }}>
        <div style={{ fontSize: 16, fontWeight: 700 }}>Document Processing Queue</div>
        <div style={{ fontSize: 11, color: '#657086', marginTop: 2 }}>
          AI extraction status · Human verification status · Document integrity — these are independent stages
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 12, marginBottom: 16 }}>
        <KPICard label="Uploaded Today" value={27} />
        <KPICard label="AI Extracted" value={24} variant="success" />
        <KPICard label="Pending Human Review" value={3} variant="warn" />
        <KPICard label="Conflicts / Failed" value={2} variant="danger" />
        <KPICard label="Avg AI Confidence" value="97%" variant="success" />
      </div>

      {/* Legend */}
      <div style={{ display: 'flex', gap: 16, marginBottom: 12, flexWrap: 'wrap', alignItems: 'center', fontSize: 10, color: '#657086' }}>
        <span style={{ fontWeight: 700 }}>Key:</span>
        <span>
          <Pill label="AI Processing" style={{ background: '#f0f2f5', color: '#4b5870' }} />
          {' '}— whether AI has extracted data from the document
        </span>
        <span>
          <Pill label="Human Verification" style={{ background: '#e9e4ff', color: '#5b44bd' }} />
          {' '}— whether a compliance officer has verified the extracted data
        </span>
        <span style={{ color: '#d94141', fontWeight: 600 }}>
          ⚠ AI extraction ≠ compliance approval
        </span>
      </div>

      <div style={{ background: '#fff', border: '1px solid #e1e6ef', borderRadius: 10, overflow: 'hidden', boxShadow: '0 1px 3px rgba(20,35,60,0.04)' }}>
        <div style={{ padding: '12px 16px', borderBottom: '1px solid #e1e6ef', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ fontSize: 13, fontWeight: 600 }}>All Documents</div>
          <button style={{ border: 'none', background: '#eef2f7', borderRadius: 6, padding: '7px 12px', fontSize: 11, fontWeight: 600, cursor: 'pointer', color: '#22324e' }}>
            Upload Documents
          </button>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ minWidth: 1000 }}>
            <thead>
              <tr>
                {['Document', 'Case', 'Type', 'AI Processing', 'AI Confidence', 'Human Verification', 'Doc Integrity', 'Uploaded', 'Action'].map(h => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {DOC_QUEUE.map((d, i) => (
                <tr key={i}>
                  <td style={{ fontWeight: 500 }}>{d.name}</td>
                  <td style={{ fontFamily: 'monospace', fontSize: 10, color: '#657086' }}>{d.case}</td>
                  <td>{d.type}</td>
                  <td><Pill label={d.aiProcessing} style={aiProcessingStyle[d.aiProcessing]} /></td>
                  <td style={{ color: d.confidence === '—' ? '#657086' : d.aiProcessing === 'Extraction Failed' ? '#b32626' : '#162238', fontWeight: 600 }}>
                    {d.confidence}
                  </td>
                  <td><Pill label={d.humanVerification} style={humanVerificationStyle[d.humanVerification]} /></td>
                  <td><Pill label={d.integrity} style={integrityStyle[d.integrity]} /></td>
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
        <div style={{ padding: '9px 16px', fontSize: 10, color: '#657086', borderTop: '1px solid #e1e6ef', background: '#fafbfc' }}>
          AI Processing shows whether data extraction has been attempted. Human Verification shows whether a compliance officer has independently confirmed the extracted fields.
          Document Integrity flags any authenticity or consistency concerns. These three statuses are independent — extracted data is advisory only until human-verified.
        </div>
      </div>
    </div>
  );
}
