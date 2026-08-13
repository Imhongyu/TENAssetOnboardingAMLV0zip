'use client';
import React, { useEffect, useState } from 'react';
import type { Document } from '@/types/database';

// ── V0 prototype data (kept below live section) ────────────────────────────────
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
    humanVerification: 'Verified', integrity: 'No Exception', date: '10 Aug 2026',
  },
  {
    name: 'Bank Statement — HSBC',
    case: 'TAML-2026-0087', type: 'Bank Statement',
    aiProcessing: 'Extracted', confidence: '97%',
    humanVerification: 'Pending Review', integrity: 'Review Required', date: '10 Aug 2026',
  },
  {
    name: 'Audited Financial Statements FY2025',
    case: 'TAML-2026-0087', type: 'Financial',
    aiProcessing: 'Extracted', confidence: '96%',
    humanVerification: 'Verified', integrity: 'No Exception', date: '10 Aug 2026',
  },
  {
    name: 'HKID — John Chan',
    case: 'TAML-2026-0086', type: 'Identity',
    aiProcessing: 'Extracted', confidence: '99%',
    humanVerification: 'Verified', integrity: 'No Exception', date: '09 Aug 2026',
  },
  {
    name: 'Address Proof — Utility Bill',
    case: 'TAML-2026-0086', type: 'Address',
    aiProcessing: 'Extracted', confidence: '95%',
    humanVerification: 'Conflict', integrity: 'Review Required', date: '09 Aug 2026',
  },
  {
    name: 'Passport — Jane Smith',
    case: 'TAML-2026-0085', type: 'Identity',
    aiProcessing: 'Processing', confidence: '—',
    humanVerification: 'Pending Review', integrity: 'No Exception', date: '08 Aug 2026',
  },
  {
    name: 'Source of Funds — Wire Transfer Records',
    case: 'TAML-2026-0085', type: 'Financial',
    aiProcessing: 'Extraction Failed', confidence: '—',
    humanVerification: 'Rejected', integrity: 'Critical Exception', date: '08 Aug 2026',
  },
];

// ── Style helpers ─────────────────────────────────────────────────────────────
const aiStyle: Record<AIProcessing, React.CSSProperties> = {
  'Extracted':         { background: '#dff4e8', color: '#167641' },
  'Processing':        { background: '#fff0d5', color: '#a76300' },
  'Extraction Failed': { background: '#fde2e2', color: '#b32626' },
};
const hvStyle: Record<HumanVerification, React.CSSProperties> = {
  'Verified':      { background: '#dff4e8', color: '#167641' },
  'Pending Review': { background: '#fff0d5', color: '#a76300' },
  'Conflict':      { background: '#fde2e2', color: '#b32626' },
  'Rejected':      { background: '#fde2e2', color: '#b32626' },
};
const intStyle: Record<DocIntegrity, React.CSSProperties> = {
  'No Exception':      { background: '#f0f2f5', color: '#4b5870' },
  'Review Required':   { background: '#fff0d5', color: '#a76300' },
  'Critical Exception': { background: '#fde2e2', color: '#b32626' },
};

function Pill({ label, style }: { label: string; style: React.CSSProperties }) {
  return (
    <span style={{
      display: 'inline-block', borderRadius: 4, padding: '2px 7px',
      fontSize: 10, fontWeight: 600, ...style,
    }}>
      {label}
    </span>
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-HK', {
    day: '2-digit', month: 'short', year: 'numeric',
  });
}

// ── Live status pill ──────────────────────────────────────────────────────────
function LiveStatusPill({ status }: { status: string }) {
  const style: React.CSSProperties =
    status === 'Uploaded'   ? { background: '#e0f4fa', color: '#0e6f8e' } :
    status === 'Verified'   ? { background: '#dff4e8', color: '#167641' } :
    status === 'Rejected'   ? { background: '#fde2e2', color: '#b32626' } :
                              { background: '#f0f2f5', color: '#4b5870' };
  return <Pill label={status} style={style} />;
}

// ─────────────────────────────────────────────────────────────────────────────

export function DocumentsView() {
  const [liveDocs, setLiveDocs]     = useState<Document[]>([]);
  const [liveLoading, setLiveLoading] = useState(true);
  const [liveError, setLiveError]   = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/documents')
      .then(r => r.json())
      .then(d => setLiveDocs(d.documents ?? []))
      .catch(() => setLiveError('Could not load live documents.'))
      .finally(() => setLiveLoading(false));
  }, []);

  const th: React.CSSProperties = {
    textAlign: 'left', padding: '6px 10px', borderBottom: '2px solid #e6e8ed',
    fontSize: 10, fontWeight: 700, color: '#6b7a99',
    textTransform: 'uppercase', letterSpacing: '0.05em',
  };
  const td: React.CSSProperties = {
    padding: '8px 10px', borderBottom: '1px solid #f0f2f5',
    fontSize: 11, color: '#1a1f36', verticalAlign: 'middle',
  };

  return (
    <div style={{ padding: 20 }}>

      {/* ── Page header ── */}
      <div style={{ marginBottom: 16 }}>
        <h2 style={{ fontSize: 16, fontWeight: 700, color: '#1a1f36', margin: '0 0 4px 0' }}>
          Documents
        </h2>
        <p style={{ fontSize: 11, color: '#6b7a99', margin: 0 }}>
          Firm-wide document records. Open a live case workspace to upload new documents.
        </p>
      </div>

      {/* ── Live documents section ─────────────────────────────────────────── */}
      <div style={{
        background: '#fff', border: '1px solid #e6e8ed', borderRadius: 8,
        marginBottom: 20, overflow: 'hidden',
      }}>
        <div style={{
          display: 'flex', alignItems: 'center', gap: 10,
          padding: '12px 16px', borderBottom: '1px solid #e6e8ed',
          background: '#f8faff',
        }}>
          <span style={{ fontSize: 12, fontWeight: 700, color: '#1a1f36' }}>
            Live Documents
          </span>
          <span style={{
            fontSize: 9, fontWeight: 700, letterSpacing: '0.05em',
            background: '#dff4e8', color: '#167641', borderRadius: 4, padding: '2px 6px',
          }}>
            DATABASE
          </span>
          <span style={{
            marginLeft: 'auto', fontSize: 10, fontWeight: 600,
            background: '#f0f5ff', color: '#2457b8', borderRadius: 4,
            padding: '3px 8px', border: '1px solid #c3d3f5',
          }}>
            🔒 Private storage · Access controlled · Activity logged
          </span>
        </div>

        {liveLoading ? (
          <div style={{ padding: '20px 16px', fontSize: 11, color: '#8090a8' }}>
            Loading live documents…
          </div>
        ) : liveError ? (
          <div style={{ padding: '16px', fontSize: 11, color: '#b32626' }}>{liveError}</div>
        ) : liveDocs.length === 0 ? (
          <div style={{ padding: '20px 16px', fontSize: 11, color: '#8090a8', textAlign: 'center' }}>
            No live documents yet. Open a case workspace and go to the Documents tab to upload.
          </div>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
            <thead>
              <tr>
                <th style={th}>Filename</th>
                <th style={th}>Type</th>
                <th style={th}>Case</th>
                <th style={th}>Size</th>
                <th style={th}>Uploaded</th>
                <th style={th}>Status</th>
              </tr>
            </thead>
            <tbody>
              {liveDocs.map(doc => (
                <tr key={doc.id}>
                  <td style={td}>
                    <span style={{ fontWeight: 600 }}>{doc.original_filename}</span>
                    <div style={{ fontSize: 10, color: '#8090a8' }}>{doc.mime_type}</div>
                  </td>
                  <td style={td}>{doc.document_type}</td>
                  <td style={td}>
                    <span style={{ fontFamily: 'monospace', fontSize: 10, color: '#4c5870' }}>
                      {doc.case_id.slice(0, 8)}…
                    </span>
                  </td>
                  <td style={td}>{formatBytes(doc.file_size_bytes)}</td>
                  <td style={td}>{formatDate(doc.created_at)}</td>
                  <td style={td}><LiveStatusPill status={doc.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* ── Prototype / demo section ────────────────────────────────────────── */}
      <div style={{
        background: '#fff', border: '1px dashed #d0b060', borderRadius: 8,
        overflow: 'hidden',
      }}>
        <div style={{
          display: 'flex', alignItems: 'center', gap: 10,
          padding: '10px 16px', borderBottom: '1px dashed #d0b060',
          background: '#fffbea',
        }}>
          <span style={{ fontSize: 12, fontWeight: 700, color: '#7a5c00' }}>
            ⚠ Prototype / Demo Data
          </span>
          <span style={{
            fontSize: 9, fontWeight: 700, letterSpacing: '0.05em',
            background: '#fff0d5', color: '#a76300', borderRadius: 4, padding: '2px 6px',
          }}>
            NOT LIVE · STATIC MOCK
          </span>
          <span style={{ marginLeft: 'auto', fontSize: 10, color: '#7a5c00' }}>
            This section will be replaced as AI extraction features are implemented in Phase 3+
          </span>
        </div>

        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
          <thead>
            <tr>
              <th style={th}>Document / Case</th>
              <th style={th}>Type</th>
              <th style={th}>AI Processing</th>
              <th style={th}>AI Confidence</th>
              <th style={th}>Human Verification</th>
              <th style={th}>Doc Integrity</th>
              <th style={th}>Uploaded</th>
              <th style={th}>Action</th>
            </tr>
          </thead>
          <tbody>
            {DOC_QUEUE.map((doc, i) => (
              <tr key={i}>
                <td style={td}>
                  <div style={{ fontWeight: 600 }}>{doc.name}</div>
                  <div style={{ fontSize: 10, color: '#6b7a99' }}>{doc.case}</div>
                </td>
                <td style={td}>{doc.type}</td>
                <td style={td}><Pill label={doc.aiProcessing} style={aiStyle[doc.aiProcessing]} /></td>
                <td style={{ ...td, textAlign: 'center' }}>{doc.confidence}</td>
                <td style={td}><Pill label={doc.humanVerification} style={hvStyle[doc.humanVerification]} /></td>
                <td style={td}><Pill label={doc.integrity} style={intStyle[doc.integrity]} /></td>
                <td style={td}>{doc.date}</td>
                <td style={td}>
                  <button style={{
                    border: '1px solid #d0d5e0', background: '#f5f7fb',
                    borderRadius: 5, padding: '4px 10px', fontSize: 10,
                    fontWeight: 600, cursor: 'default', color: '#4c5870',
                  }}>
                    Review
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div style={{
          padding: '10px 16px', fontSize: 10, color: '#8090a8',
          borderTop: '1px dashed #e0c060', background: '#fffbea',
        }}>
          ⚠ Prototype data only — AI extraction and human verification columns are placeholders.
          AI confidence scores shown here are not authoritative assessments.
          Human sign-off is always required before compliance decisions.
        </div>
      </div>
    </div>
  );
}
