'use client';
/**
 * Live document panel for DB-backed case workspaces.
 *
 * Upload flow (browser never proxies file through Next.js):
 *   1. User selects doc type + file
 *   2. Client validates MIME, size, extension
 *   3. Client computes SHA-256 via SubtleCrypto
 *   4. Client POSTs to /api/documents/prepare-upload → receives signedUrl + documentId
 *   5. Client PUTs file directly to Supabase Storage via signedUrl
 *   6. Client POSTs to /api/documents/finalize → receives persisted document row
 *   7. Document list refreshes
 *
 * View / Download: fetches a 60-second signed URL from the server after
 * re-validation, then opens it in a new tab. The signed URL is not stored.
 *
 * SYNTHETIC FILES ONLY — this component prominently surfaces the demo
 * environment warning. No real personal data should ever be uploaded here.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { Document, DocumentType } from '@/types/database';

const DOCUMENT_TYPES: DocumentType[] = [
  'Identity Document',
  'Address Proof',
  'Bank Statement',
  'Portfolio Statement',
  'Corporate Document',
  'Source of Wealth',
  'Source of Funds',
  'Subscription Document',
  'Other',
];

const ALLOWED_MIME_TYPES = ['application/pdf', 'image/jpeg', 'image/png'];
const BLOCKED_EXTENSIONS = new Set([
  '.exe', '.js', '.html', '.htm', '.svg', '.zip', '.rar', '.7z',
  '.docm', '.xlsm', '.pptm', '.sh', '.bat', '.cmd', '.ps1',
]);
const MAX_FILE_SIZE = 10 * 1024 * 1024;

type UploadStage = 'idle' | 'hashing' | 'preparing' | 'uploading' | 'finalizing' | 'done' | 'error';

interface Props {
  caseId: string;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString('en-HK', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false,
  });
}

// SHA-256 is computed server-side in finalize/route.ts from the downloaded object.
// The browser does not compute or supply a hash — it is not trusted from the browser.

function getExtension(filename: string): string {
  const dot = filename.lastIndexOf('.');
  return dot >= 0 ? filename.slice(dot).toLowerCase() : '';
}

function validateFileClient(file: File): string | null {
  if (file.size === 0) return 'File is empty.';
  if (file.size > MAX_FILE_SIZE) return `File exceeds 10 MB limit (${formatBytes(file.size)}).`;
  if (!ALLOWED_MIME_TYPES.includes(file.type)) {
    return `File type '${file.type}' is not allowed. Use PDF, JPEG, or PNG.`;
  }
  const ext = getExtension(file.name);
  if (BLOCKED_EXTENSIONS.has(ext)) {
    return `File extension '${ext}' is not permitted.`;
  }
  return null;
}

export function LiveDocumentsTab({ caseId }: Props) {
  const [documents, setDocuments]     = useState<Document[]>([]);
  const [loadError, setLoadError]     = useState<string | null>(null);
  const [loadingDocs, setLoadingDocs] = useState(true);

  const [docType, setDocType] = useState<DocumentType>('Identity Document');
  const [file, setFile]       = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [stage, setStage]           = useState<UploadStage>('idle');
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<string>('');

  const [actionError, setActionError] = useState<string | null>(null);
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);
  // Synchronous in-flight guard (useRef — not subject to React state-batching delay).
  // Prevents a rapid double-click from firing two requests in the window between
  // the first setActionLoadingId() call and the React re-render that disables the button.
  const accessInFlightRef = useRef<Set<string>>(new Set());

  // ── Fetch document list ────────────────────────────────────────────────────
  const fetchDocuments = useCallback(async () => {
    setLoadingDocs(true);
    setLoadError(null);
    try {
      const res = await fetch(`/api/documents?caseId=${encodeURIComponent(caseId)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setDocuments(data.documents ?? []);
    } catch (err) {
      setLoadError('Failed to load documents. Please refresh.');
      console.error('[LiveDocuments] fetch error:', err);
    } finally {
      setLoadingDocs(false);
    }
  }, [caseId]);

  useEffect(() => { fetchDocuments(); }, [fetchDocuments]);

  // ── File selection ─────────────────────────────────────────────────────────
  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const selected = e.target.files?.[0] ?? null;
    setFile(selected);
    setFileError(selected ? validateFileClient(selected) : null);
    setUploadError(null);
    setStage('idle');
  }

  // ── Upload flow ────────────────────────────────────────────────────────────
  async function handleUpload() {
    if (!file || fileError) return;
    setUploadError(null);

    // Re-validate client-side
    const clientErr = validateFileClient(file);
    if (clientErr) { setFileError(clientErr); return; }

    try {
      // Stage 1: Request signed URL from trusted server (intent stored server-side)
      setStage('preparing');
      setUploadProgress('Requesting upload authorisation…');
      const prepRes = await fetch('/api/documents/prepare-upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          caseId,
          documentType: docType,
          originalFilename: file.name,
          mimeType: file.type,
          fileSizeBytes: file.size,
        }),
      });

      if (!prepRes.ok) {
        const err = await prepRes.json().catch(() => ({ error: 'Upload rejected.' }));
        setUploadError(err.error ?? 'Upload preparation failed.');
        setStage('error');
        return;
      }

      const { documentId, signedUrl } = await prepRes.json();

      // Stage 3: Upload directly to Supabase Storage
      setStage('uploading');
      setUploadProgress('Uploading to private storage…');
      const putRes = await fetch(signedUrl, {
        method: 'PUT',
        headers: { 'Content-Type': file.type },
        body: file,
      });

      if (!putRes.ok) {
        setUploadError('Upload to storage failed. Please try again.');
        setStage('error');
        return;
      }

      // Stage 4: Finalize — server loads the intent from DB by documentId,
      // re-validates all checks, downloads the object, verifies magic bytes,
      // computes SHA-256 server-side, then records metadata.
      // Only documentId is sent — all other fields come from the server-side intent.
      setStage('finalizing');
      setUploadProgress('Verifying and recording document…');
      const finalRes = await fetch('/api/documents/finalize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ documentId }),
      });

      if (!finalRes.ok) {
        const err = await finalRes.json().catch(() => ({ error: 'Metadata record failed.' }));

        if (err.uploaded === true) {
          // Case B — Upload and finalization SUCCEEDED but the server could not
          // construct the response document (e.g. transient read-back issue).
          // The document EXISTS in the database. Do NOT show a retry button —
          // retrying would attempt to upload a new file over the same storage path
          // and could create a duplicate document row.
          setStage('done');
          setUploadProgress('Document uploaded and recorded. Refreshing list…');
          setFile(null);
          if (fileInputRef.current) fileInputRef.current.value = '';
          await fetchDocuments(); // reload list; the document now exists in DB
          setTimeout(() => { setStage('idle'); setUploadProgress(''); }, 3000);
          return;
        }

        // Case A — Finalization itself failed. The document was NOT created.
        // The user may safely retry with the same or a different file.
        setUploadError(err.error ?? 'Failed to record document metadata.');
        setStage('error');
        return;
      }

      const { document: newDoc } = await finalRes.json();

      // Success — optimistically prepend the new document to the list.
      // The document object is constructed server-side from the DB function
      // result; no secondary PostgREST query is needed.
      setStage('done');
      setUploadProgress('');
      setFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      setDocuments(prev => [newDoc, ...prev]);

      // Reset stage after a moment
      setTimeout(() => setStage('idle'), 2000);

    } catch (err) {
      console.error('[LiveDocuments] upload error:', err);
      setUploadError('An unexpected error occurred. Please try again.');
      setStage('error');
    }
  }

  // ── View / Download ────────────────────────────────────────────────────────
  //
  // DUPLICATE-LOGGING PREVENTION — THREE LAYERS
  // ────────────────────────────────────────────
  // 1. useRef synchronous guard (accessInFlightRef):
  //    Checked and set before any async work. useRef mutations are synchronous
  //    and immediate — they are not subject to React's state-batching cycle.
  //    A rapid double-click is blocked here before any fetch is issued.
  //
  // 2. POST method:
  //    RFC 7231 §4.2.1 — HTTP intermediaries (proxies, CDNs, the Replit mTLS
  //    proxy) are permitted to automatically retry safe (GET) requests on
  //    connection errors. POST is not safe/idempotent; no compliant intermediary
  //    may retry it. This eliminates the root cause of the verified duplicate
  //    (a proxy retry ~13 s after the original request, each reaching the server
  //    handler and logging DOCUMENT_VIEWED independently).
  //
  // 3. Server-side idempotency key:
  //    A crypto.randomUUID() is generated per button press and sent in the POST
  //    body. The server uses it with a 90-second in-memory dedup store. If the
  //    same key arrives twice (e.g., non-compliant middleware retries a POST),
  //    the second logSecurityEvent call is suppressed while the signed URL is
  //    still returned. See app/api/documents/[id]/signed-url/route.ts.
  async function handleAccess(docId: string, action: 'view' | 'download') {
    const flightKey = docId + action;

    // ── Layer 1: synchronous guard ───────────────────────────────────────────
    if (accessInFlightRef.current.has(flightKey)) return;
    accessInFlightRef.current.add(flightKey);

    setActionError(null);
    setActionLoadingId(flightKey);
    try {
      // ── Layer 2: POST + Layer 3: idempotency key ─────────────────────────
      const res = await fetch(
        `/api/documents/${encodeURIComponent(docId)}/signed-url?action=${action}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // One UUID per button press. A new press after this one completes
          // will generate a fresh UUID — intentional re-access is logged normally.
          body: JSON.stringify({ idempotencyKey: crypto.randomUUID() }),
        }
      );
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: 'Access denied.' }));
        setActionError(err.error ?? 'Could not access document.');
        return;
      }
      const { url } = await res.json();
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch {
      setActionError('Failed to retrieve access URL. Please try again.');
    } finally {
      accessInFlightRef.current.delete(flightKey);
      setActionLoadingId(null);
    }
  }

  // ── Styles ─────────────────────────────────────────────────────────────────
  const s = {
    root:       { padding: '0 0 24px 0' } as React.CSSProperties,
    banner:     { background: '#fffbea', border: '1px solid #e6c440', borderRadius: 6, padding: '8px 12px', marginBottom: 12, fontSize: 11, color: '#7a5c00', fontWeight: 600 } as React.CSSProperties,
    privateBadge: { display: 'inline-flex', gap: 10, alignItems: 'center', background: '#f0f5ff', border: '1px solid #c3d3f5', borderRadius: 6, padding: '6px 12px', fontSize: 10, color: '#2457b8', fontWeight: 600, marginBottom: 14 } as React.CSSProperties,
    section:    { background: '#fff', border: '1px solid #e6e8ed', borderRadius: 8, padding: 16, marginBottom: 14 } as React.CSSProperties,
    sectionTitle: { fontSize: 11, fontWeight: 700, color: '#1a1f36', marginBottom: 12, textTransform: 'uppercase' as const, letterSpacing: '0.06em' },
    label:      { display: 'block', fontSize: 10, fontWeight: 600, color: '#4c5870', marginBottom: 4 } as React.CSSProperties,
    select:     { width: '100%', border: '1px solid #d0d5e0', borderRadius: 5, padding: '6px 8px', fontSize: 11, marginBottom: 10, background: '#fff' } as React.CSSProperties,
    fileRow:    { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10 } as React.CSSProperties,
    fileInput:  { flex: 1, border: '1px solid #d0d5e0', borderRadius: 5, padding: '5px 8px', fontSize: 11 } as React.CSSProperties,
    btnPrimary: (disabled: boolean) => ({
      border: 'none', background: disabled ? '#b3cff7' : '#1268e6',
      color: '#fff', borderRadius: 6, padding: '7px 16px', fontSize: 11,
      fontWeight: 600, cursor: disabled ? 'default' : 'pointer', whiteSpace: 'nowrap' as const,
    }),
    btnSmall:   (loading: boolean) => ({
      border: '1px solid #d0d5e0', background: loading ? '#f5f7fb' : '#fff',
      color: '#1a1f36', borderRadius: 5, padding: '4px 10px', fontSize: 10,
      fontWeight: 600, cursor: loading ? 'default' : 'pointer',
    }),
    progress:   { fontSize: 11, color: '#5c6880', marginTop: 4 } as React.CSSProperties,
    errText:    { fontSize: 11, color: '#b32626', marginTop: 4 } as React.CSSProperties,
    successText: { fontSize: 11, color: '#167641', marginTop: 4 } as React.CSSProperties,
    table:      { width: '100%', borderCollapse: 'collapse' as const, fontSize: 11 },
    th:         { textAlign: 'left' as const, padding: '6px 8px', borderBottom: '2px solid #e6e8ed', fontSize: 10, fontWeight: 700, color: '#6b7a99', textTransform: 'uppercase' as const, letterSpacing: '0.05em' },
    td:         { padding: '8px 8px', borderBottom: '1px solid #f0f2f5', verticalAlign: 'middle' as const, color: '#1a1f36' },
    docName:    { fontWeight: 600, color: '#1a1f36' } as React.CSSProperties,
    docMeta:    { color: '#6b7a99', fontSize: 10 } as React.CSSProperties,
    statusPill: (s: string) => ({
      display: 'inline-block', borderRadius: 4, padding: '2px 7px', fontSize: 10,
      fontWeight: 600,
      background: s === 'Uploaded' ? '#e0f4fa' : s === 'Verified' ? '#dff4e8' : s === 'Rejected' ? '#fde2e2' : '#f0f2f5',
      color:      s === 'Uploaded' ? '#0e6f8e' : s === 'Verified' ? '#167641' : s === 'Rejected' ? '#b32626' : '#4b5870',
    }),
    actionCell: { display: 'flex', gap: 6 } as React.CSSProperties,
  };

  const isUploading = ['hashing', 'preparing', 'uploading', 'finalizing'].includes(stage);
  const uploadReady = !!file && !fileError && !isUploading;

  return (
    <div style={s.root}>
      {/* ── Environment warning ── */}
      <div style={s.banner}>
        ⚠ DEMO / DEVELOPMENT ENVIRONMENT — DO NOT UPLOAD REAL CLIENT PERSONAL DATA
      </div>

      {/* ── Storage status ── */}
      <div style={s.privateBadge}>
        <span>🔒 Private storage</span>
        <span>·</span>
        <span>Access controlled</span>
        <span>·</span>
        <span>Activity logged</span>
        <span>·</span>
        <span>SYNTHETIC FILES ONLY</span>
      </div>

      {/* ── Upload area ── */}
      <div style={s.section}>
        <div style={s.sectionTitle}>Upload Document</div>

        <label style={s.label}>Document Type</label>
        <select
          value={docType}
          onChange={e => setDocType(e.target.value as DocumentType)}
          style={s.select}
          disabled={isUploading}
        >
          {DOCUMENT_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
        </select>

        <label style={s.label}>File (PDF, JPEG, or PNG · max 10 MB)</label>
        <div style={s.fileRow}>
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.jpg,.jpeg,.png"
            onChange={handleFileChange}
            disabled={isUploading}
            style={s.fileInput}
          />
          <button
            onClick={handleUpload}
            disabled={!uploadReady}
            style={s.btnPrimary(!uploadReady)}
          >
            {isUploading ? 'Uploading…' : 'Upload'}
          </button>
        </div>

        {fileError   && <div style={s.errText}>⚠ {fileError}</div>}
        {uploadError && <div style={s.errText}>⚠ {uploadError}</div>}
        {isUploading && <div style={s.progress}>{uploadProgress}</div>}
        {stage === 'done' && <div style={s.successText}>✓ Document uploaded successfully</div>}

        <div style={{ fontSize: 10, color: '#8090a8', marginTop: 8 }}>
          Allowed file types: PDF, JPEG, PNG. Maximum size: 10 MB.
          Files are stored in private, access-controlled storage and are not publicly accessible.
        </div>
      </div>

      {/* ── Document list ── */}
      <div style={s.section}>
        <div style={s.sectionTitle}>
          Case Documents
          {!loadingDocs && ` (${documents.length})`}
        </div>

        {actionError && (
          <div style={{ ...s.errText, marginBottom: 8 }}>⚠ {actionError}</div>
        )}

        {loadingDocs ? (
          <div style={{ fontSize: 11, color: '#6b7a99', padding: '16px 0' }}>
            Loading documents…
          </div>
        ) : loadError ? (
          <div style={{ ...s.errText, padding: '12px 0' }}>{loadError}</div>
        ) : documents.length === 0 ? (
          <div style={{ fontSize: 11, color: '#8090a8', padding: '16px 0', textAlign: 'center' }}>
            No documents uploaded yet. Use the upload area above to add your first synthetic document.
          </div>
        ) : (
          <table style={s.table}>
            <thead>
              <tr>
                <th style={s.th}>Document</th>
                <th style={s.th}>Type</th>
                <th style={s.th}>Size</th>
                <th style={s.th}>Uploaded By</th>
                <th style={s.th}>Uploaded At</th>
                <th style={s.th}>Status</th>
                <th style={s.th}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {documents.map(doc => {
                const uploaderName = (doc as any).uploader?.full_name ?? 'Unknown';
                const viewLoading  = actionLoadingId === doc.id + 'view';
                const dlLoading    = actionLoadingId === doc.id + 'download';
                return (
                  <tr key={doc.id}>
                    <td style={s.td}>
                      <div style={s.docName}>{doc.original_filename}</div>
                      <div style={s.docMeta}>{doc.mime_type}</div>
                    </td>
                    <td style={s.td}>{doc.document_type}</td>
                    <td style={s.td}>{formatBytes(doc.file_size_bytes)}</td>
                    <td style={s.td}>{uploaderName}</td>
                    <td style={s.td}>{formatDate(doc.created_at)}</td>
                    <td style={s.td}>
                      <span style={s.statusPill(doc.status)}>{doc.status}</span>
                    </td>
                    <td style={s.td}>
                      <div style={s.actionCell}>
                        <button
                          onClick={() => handleAccess(doc.id, 'view')}
                          disabled={viewLoading || dlLoading}
                          style={s.btnSmall(viewLoading)}
                        >
                          {viewLoading ? '…' : 'View'}
                        </button>
                        <button
                          onClick={() => handleAccess(doc.id, 'download')}
                          disabled={viewLoading || dlLoading}
                          style={s.btnSmall(dlLoading)}
                        >
                          {dlLoading ? '…' : 'Download'}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
