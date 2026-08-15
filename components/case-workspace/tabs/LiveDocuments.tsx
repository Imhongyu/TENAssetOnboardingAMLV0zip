'use client';
/**
 * Live document panel — Phase 2A upload/view/download + Phase 2B extraction/verification.
 *
 * Upload flow: browser → prepare-upload → Storage PUT → finalize → DB record
 * View/Download: POST signed-url endpoint (60 s, single-use semantics)
 * Process: POST /api/documents/[id]/process → server extraction → DB record
 * Verify: POST /api/documents/fields/[fieldId]/verify → SECURITY DEFINER fn
 *
 * SYNTHETIC FILES ONLY — this component prominently surfaces the demo warning.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import type {
  Document, DocumentType, ExtractionWithFields,
  DocumentExtractedField, VerificationStatus,
} from '@/types/database';

const DOCUMENT_TYPES: DocumentType[] = [
  'Identity Document', 'Address Proof', 'Bank Statement', 'Portfolio Statement',
  'Corporate Document', 'Source of Wealth', 'Source of Funds', 'Subscription Document',
  'Financial Statement', 'Other',
];
const ALLOWED_MIME_TYPES = ['application/pdf', 'image/jpeg', 'image/png'];
const BLOCKED_EXTENSIONS = new Set([
  '.exe', '.js', '.html', '.htm', '.svg', '.zip', '.rar', '.7z',
  '.docm', '.xlsm', '.pptm', '.sh', '.bat', '.cmd', '.ps1',
]);
const MAX_FILE_SIZE = 10 * 1024 * 1024;

type UploadStage = 'idle' | 'hashing' | 'preparing' | 'uploading' | 'finalizing' | 'done' | 'error';

interface Props { caseId: string; }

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
function getExtension(filename: string): string {
  const dot = filename.lastIndexOf('.');
  return dot >= 0 ? filename.slice(dot).toLowerCase() : '';
}
function validateFileClient(file: File): string | null {
  if (file.size === 0) return 'File is empty.';
  if (file.size > MAX_FILE_SIZE) return `File exceeds 10 MB limit (${formatBytes(file.size)}).`;
  if (!ALLOWED_MIME_TYPES.includes(file.type)) return `File type '${file.type}' is not allowed. Use PDF, JPEG, or PNG.`;
  if (BLOCKED_EXTENSIONS.has(getExtension(file.name))) return `File extension '${getExtension(file.name)}' is not permitted.`;
  return null;
}

/** Pretty field name: snake_case → Title Case */
function formatFieldName(name: string): string {
  return name.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

/** Derive a human-readable processing label from the latest extraction state. */
function extractionLabel(ex: ExtractionWithFields | undefined): string {
  if (!ex) return 'NOT PROCESSED';
  switch (ex.extraction_status) {
    case 'EXTRACTED': {
      const pending = ex.fields.filter(f => f.verification_status === 'PENDING').length;
      if (ex.fields.length === 0) return 'EXTRACTED';
      if (pending === 0) return 'REVIEW COMPLETE';
      return 'VERIFICATION PENDING';
    }
    case 'OCR_REQUIRED': return 'OCR REQUIRED';
    case 'FAILED':       return 'FAILED';
    case 'PROCESSING':   return 'PROCESSING';
    case 'PENDING':      return 'PENDING';
    default:             return ex.extraction_status;
  }
}

function extractionLabelStyle(label: string): React.CSSProperties {
  switch (label) {
    case 'EXTRACTED':            return { background: '#e0f4fa', color: '#0e6f8e' };
    case 'VERIFICATION PENDING': return { background: '#fff0d5', color: '#a76300' };
    case 'REVIEW COMPLETE':      return { background: '#dff4e8', color: '#167641' };
    case 'OCR REQUIRED':         return { background: '#fff0d5', color: '#a76300' };
    case 'FAILED':               return { background: '#fde2e2', color: '#b32626' };
    case 'PROCESSING':
    case 'PENDING':              return { background: '#f5f5ff', color: '#5b44bd' };
    default:                     return { background: '#f0f2f5', color: '#4b5870' }; // NOT PROCESSED
  }
}

function verificationStatusStyle(status: string): React.CSSProperties {
  switch (status) {
    case 'CONFIRMED':      return { background: '#dff4e8', color: '#167641' };
    case 'CORRECTED':      return { background: '#e0f4fa', color: '#0e6f8e' };
    case 'REJECTED':       return { background: '#fde2e2', color: '#b32626' };
    case 'NOT_APPLICABLE': return { background: '#f0f2f5', color: '#4b5870' };
    default:               return { background: '#fff0d5', color: '#a76300' }; // PENDING
  }
}

// ── Styles ─────────────────────────────────────────────────────────────────────
const S = {
  root:         { padding: '0 0 24px 0' } as React.CSSProperties,
  banner:       { background: '#fffbea', border: '1px solid #e6c440', borderRadius: 6, padding: '8px 12px', marginBottom: 12, fontSize: 11, color: '#7a5c00', fontWeight: 600 } as React.CSSProperties,
  privateBadge: { display: 'inline-flex', gap: 10, alignItems: 'center', background: '#f0f5ff', border: '1px solid #c3d3f5', borderRadius: 6, padding: '6px 12px', fontSize: 10, color: '#2457b8', fontWeight: 600, marginBottom: 14 } as React.CSSProperties,
  section:      { background: '#fff', border: '1px solid #e6e8ed', borderRadius: 8, padding: 16, marginBottom: 14 } as React.CSSProperties,
  sectionTitle: { fontSize: 11, fontWeight: 700, color: '#1a1f36', marginBottom: 12, textTransform: 'uppercase' as const, letterSpacing: '0.06em' },
  label:        { display: 'block', fontSize: 10, fontWeight: 600, color: '#4c5870', marginBottom: 4 } as React.CSSProperties,
  select:       { width: '100%', border: '1px solid #d0d5e0', borderRadius: 5, padding: '6px 8px', fontSize: 11, marginBottom: 10, background: '#fff' } as React.CSSProperties,
  fileRow:      { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10 } as React.CSSProperties,
  fileInput:    { flex: 1, border: '1px solid #d0d5e0', borderRadius: 5, padding: '5px 8px', fontSize: 11 } as React.CSSProperties,
  progress:     { fontSize: 11, color: '#5c6880', marginTop: 4 } as React.CSSProperties,
  errText:      { fontSize: 11, color: '#b32626', marginTop: 4 } as React.CSSProperties,
  successText:  { fontSize: 11, color: '#167641', marginTop: 4 } as React.CSSProperties,
  table:        { width: '100%', borderCollapse: 'collapse' as const, fontSize: 11 },
  th:           { textAlign: 'left' as const, padding: '6px 8px', borderBottom: '2px solid #e6e8ed', fontSize: 10, fontWeight: 700, color: '#6b7a99', textTransform: 'uppercase' as const, letterSpacing: '0.05em' },
  td:           { padding: '8px 8px', borderBottom: '1px solid #f0f2f5', verticalAlign: 'middle' as const, color: '#1a1f36' },
  pill:         (style: React.CSSProperties) => ({ display: 'inline-block', borderRadius: 4, padding: '2px 7px', fontSize: 10, fontWeight: 600, ...style }),
  btnPrimary:   (disabled: boolean) => ({ border: 'none', background: disabled ? '#b3cff7' : '#1268e6', color: '#fff', borderRadius: 6, padding: '7px 16px', fontSize: 11, fontWeight: 600, cursor: disabled ? 'default' : 'pointer', whiteSpace: 'nowrap' as const }),
  btnSmall:     (loading: boolean) => ({ border: '1px solid #d0d5e0', background: loading ? '#f5f7fb' : '#fff', color: '#1a1f36', borderRadius: 5, padding: '4px 10px', fontSize: 10, fontWeight: 600, cursor: loading ? 'default' : 'pointer' }),
  btnTiny:      (variant: 'confirm' | 'correct' | 'reject' | 'na' | 'neutral', disabled: boolean) => {
    const colors = {
      confirm: { bg: '#dff4e8', color: '#167641', border: '#a8d9b8' },
      correct: { bg: '#e0f4fa', color: '#0e6f8e', border: '#9dd4e8' },
      reject:  { bg: '#fde2e2', color: '#b32626', border: '#f5aaaa' },
      na:      { bg: '#f0f2f5', color: '#4b5870', border: '#d0d5e0' },
      neutral: { bg: '#f5f7fb', color: '#1a1f36', border: '#d0d5e0' },
    };
    const c = colors[variant];
    return { border: `1px solid ${c.border}`, background: disabled ? '#f5f7fb' : c.bg, color: disabled ? '#9aabb8' : c.color, borderRadius: 4, padding: '3px 8px', fontSize: 10, fontWeight: 600, cursor: disabled ? 'default' : 'pointer' };
  },
  actionCell:   { display: 'flex', gap: 6, flexWrap: 'wrap' as const },
};

export function LiveDocumentsTab({ caseId }: Props) {
  // ── Upload state ───────────────────────────────────────────────────────────
  const [documents, setDocuments] = useState<Document[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadingDocs, setLoadingDocs] = useState(true);
  const [docType, setDocType] = useState<DocumentType>('Identity Document');
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [stage, setStage] = useState<UploadStage>('idle');
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<string>('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);
  const accessInFlightRef = useRef<Set<string>>(new Set());

  // ── Extraction / verification state ────────────────────────────────────────
  const [extractions, setExtractions] = useState<Record<string, ExtractionWithFields>>({});
  const [processingDocId, setProcessingDocId] = useState<string | null>(null);
  const [processError, setProcessError] = useState<string | null>(null);
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [verifyingFieldId, setVerifyingFieldId] = useState<string | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [correctionValues, setCorrectionValues] = useState<Record<string, string>>({});
  const [showCorrectionInput, setShowCorrectionInput] = useState<Record<string, boolean>>({});

  // ── Load extractions for a list of documents ───────────────────────────────
  const loadExtractions = useCallback(async (docs: Document[]) => {
    if (docs.length === 0) return;
    const results = await Promise.allSettled(
      docs.map(d => fetch(`/api/documents/${encodeURIComponent(d.id)}/extractions`).then(r => r.json()))
    );
    const newExtractions: Record<string, ExtractionWithFields> = {};
    docs.forEach((d, i) => {
      const r = results[i];
      if (r.status === 'fulfilled' && r.value?.extraction) {
        newExtractions[d.id] = { ...r.value.extraction, fields: r.value.fields ?? [] };
      }
    });
    setExtractions(newExtractions);
  }, []);

  // ── Fetch document list ────────────────────────────────────────────────────
  const fetchDocuments = useCallback(async () => {
    setLoadingDocs(true);
    setLoadError(null);
    try {
      const res = await fetch(`/api/documents?caseId=${encodeURIComponent(caseId)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const docs: Document[] = data.documents ?? [];
      setDocuments(docs);
      await loadExtractions(docs);
    } catch (err) {
      setLoadError('Failed to load documents. Please refresh.');
      console.error('[LiveDocuments] fetch error:', err);
    } finally {
      setLoadingDocs(false);
    }
  }, [caseId, loadExtractions]);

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
    const clientErr = validateFileClient(file);
    if (clientErr) { setFileError(clientErr); return; }

    try {
      setStage('preparing');
      setUploadProgress('Requesting upload authorisation…');
      const prepRes = await fetch('/api/documents/prepare-upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ caseId, documentType: docType, originalFilename: file.name, mimeType: file.type, fileSizeBytes: file.size }),
      });
      if (!prepRes.ok) {
        const err = await prepRes.json().catch(() => ({ error: 'Upload rejected.' }));
        setUploadError(err.error ?? 'Upload preparation failed.');
        setStage('error'); return;
      }
      const { documentId, signedUrl } = await prepRes.json();

      setStage('uploading');
      setUploadProgress('Uploading to private storage…');
      const putRes = await fetch(signedUrl, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file });
      if (!putRes.ok) {
        setUploadError('Upload to storage failed. Please try again.');
        setStage('error'); return;
      }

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
          setStage('done');
          setUploadProgress('Document uploaded and recorded. Refreshing list…');
          setFile(null);
          if (fileInputRef.current) fileInputRef.current.value = '';
          await fetchDocuments();
          setTimeout(() => { setStage('idle'); setUploadProgress(''); }, 3000);
          return;
        }
        setUploadError(err.error ?? 'Failed to record document metadata.');
        setStage('error'); return;
      }

      const { document: newDoc } = await finalRes.json();
      setStage('done');
      setUploadProgress('');
      setFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      setDocuments(prev => [newDoc, ...prev]);
      setTimeout(() => setStage('idle'), 2000);

    } catch (err) {
      console.error('[LiveDocuments] upload error:', err);
      setUploadError('An unexpected error occurred. Please try again.');
      setStage('error');
    }
  }

  // ── View / Download ────────────────────────────────────────────────────────
  async function handleAccess(docId: string, action: 'view' | 'download') {
    const flightKey = docId + action;
    if (accessInFlightRef.current.has(flightKey)) return;
    accessInFlightRef.current.add(flightKey);
    setActionError(null);
    setActionLoadingId(flightKey);
    try {
      const res = await fetch(
        `/api/documents/${encodeURIComponent(docId)}/signed-url?action=${action}`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idempotencyKey: crypto.randomUUID() }) }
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

  // ── Process document ───────────────────────────────────────────────────────
  async function handleProcess(docId: string) {
    setProcessingDocId(docId);
    setProcessError(null);
    setSelectedDocId(null);
    try {
      const res = await fetch(`/api/documents/${encodeURIComponent(docId)}/process`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        setProcessError(data.error ?? 'Document processing failed.');
        return;
      }
      // Re-fetch extraction with DB-assigned field IDs for verification
      const exRes = await fetch(`/api/documents/${encodeURIComponent(docId)}/extractions`);
      const exData = await exRes.json();
      if (exData.extraction) {
        setExtractions(prev => ({ ...prev, [docId]: { ...exData.extraction, fields: exData.fields ?? [] } }));
      }
      setSelectedDocId(docId);
    } catch {
      setProcessError('Processing request failed. Please try again.');
    } finally {
      setProcessingDocId(null);
    }
  }

  // ── Verify field ───────────────────────────────────────────────────────────
  async function handleVerify(
    docId: string,
    fieldId: string,
    status: VerificationStatus,
    correctedValue?: string
  ) {
    setVerifyingFieldId(fieldId);
    setVerifyError(null);
    try {
      const res = await fetch(`/api/documents/fields/${encodeURIComponent(fieldId)}/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ verificationStatus: status, verifiedValue: correctedValue ?? null }),
      });
      const data = await res.json();
      if (!res.ok) {
        setVerifyError(data.error ?? 'Verification failed.');
        return;
      }
      const updatedField: DocumentExtractedField = data.field;
      setExtractions(prev => {
        const ex = prev[docId];
        if (!ex) return prev;
        return {
          ...prev,
          [docId]: { ...ex, fields: ex.fields.map(f => f.id === fieldId ? { ...f, ...updatedField } : f) },
        };
      });
      setShowCorrectionInput(p => ({ ...p, [fieldId]: false }));
      setCorrectionValues(p => ({ ...p, [fieldId]: '' }));
    } catch {
      setVerifyError('Verification request failed. Please try again.');
    } finally {
      setVerifyingFieldId(null);
    }
  }

  const isUploading = ['hashing', 'preparing', 'uploading', 'finalizing'].includes(stage);
  const uploadReady = !!file && !fileError && !isUploading;

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div style={S.root}>
      {/* Environment warning */}
      <div style={S.banner}>⚠ DEMO / DEVELOPMENT ENVIRONMENT — DO NOT UPLOAD REAL CLIENT PERSONAL DATA</div>
      <div style={S.privateBadge}>
        <span>🔒 Private storage</span><span>·</span><span>Access controlled</span>
        <span>·</span><span>Activity logged</span><span>·</span><span>SYNTHETIC FILES ONLY</span>
      </div>

      {/* Upload area */}
      <div style={S.section}>
        <div style={S.sectionTitle}>Upload Document</div>
        <label style={S.label}>Document Type</label>
        <select value={docType} onChange={e => setDocType(e.target.value as DocumentType)} style={S.select} disabled={isUploading}>
          {DOCUMENT_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
        </select>
        <label style={S.label}>File (PDF, JPEG, or PNG · max 10 MB)</label>
        <div style={S.fileRow}>
          <input ref={fileInputRef} type="file" accept=".pdf,.jpg,.jpeg,.png" onChange={handleFileChange} disabled={isUploading} style={S.fileInput} />
          <button onClick={handleUpload} disabled={!uploadReady} style={S.btnPrimary(!uploadReady)}>
            {isUploading ? 'Uploading…' : 'Upload'}
          </button>
        </div>
        {fileError   && <div style={S.errText}>⚠ {fileError}</div>}
        {uploadError && <div style={S.errText}>⚠ {uploadError}</div>}
        {isUploading && <div style={S.progress}>{uploadProgress}</div>}
        {stage === 'done' && !uploadProgress && <div style={S.successText}>✓ Document uploaded successfully</div>}
        {stage === 'done' && uploadProgress   && <div style={S.progress}>{uploadProgress}</div>}
        <div style={{ fontSize: 10, color: '#8090a8', marginTop: 8 }}>
          Allowed: PDF, JPEG, PNG. Maximum 10 MB. Files stored in private, access-controlled storage.
        </div>
      </div>

      {/* Error banners */}
      {actionError  && <div style={{ ...S.errText, marginBottom: 8 }}>⚠ {actionError}</div>}
      {processError && <div style={{ ...S.errText, marginBottom: 8 }}>⚠ Processing: {processError}</div>}

      {/* Document list */}
      <div style={S.section}>
        <div style={S.sectionTitle}>
          Case Documents{!loadingDocs && ` (${documents.length})`}
        </div>

        {loadingDocs ? (
          <div style={{ fontSize: 11, color: '#6b7a99', padding: '16px 0' }}>Loading documents…</div>
        ) : loadError ? (
          <div style={{ ...S.errText, padding: '12px 0' }}>{loadError}</div>
        ) : documents.length === 0 ? (
          <div style={{ fontSize: 11, color: '#8090a8', padding: '16px 0', textAlign: 'center' }}>
            No documents uploaded yet. Use the upload area above to add your first synthetic document.
          </div>
        ) : (
          <table style={S.table}>
            <thead>
              <tr>
                <th style={S.th}>Document</th>
                <th style={S.th}>Type</th>
                <th style={S.th}>Size</th>
                <th style={S.th}>Uploaded By</th>
                <th style={S.th}>Date</th>
                <th style={S.th}>Status</th>
                <th style={S.th}>Extraction</th>
                <th style={S.th}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {documents.map(doc => {
                const uploaderName = (doc as unknown as { uploader?: { full_name?: string } }).uploader?.full_name ?? 'Unknown';
                const viewLoading  = actionLoadingId === doc.id + 'view';
                const dlLoading    = actionLoadingId === doc.id + 'download';
                const isProcessing = processingDocId === doc.id;
                const ex = extractions[doc.id];
                const exLabel = extractionLabel(ex);
                const exStyle = extractionLabelStyle(exLabel);
                const isSelected = selectedDocId === doc.id;

                const statusPillStyle: React.CSSProperties = {
                  display: 'inline-block', borderRadius: 4, padding: '2px 7px', fontSize: 10, fontWeight: 600,
                  background: doc.status === 'Uploaded' ? '#e0f4fa' : doc.status === 'Verified' ? '#dff4e8' : doc.status === 'Rejected' ? '#fde2e2' : '#f0f2f5',
                  color:      doc.status === 'Uploaded' ? '#0e6f8e' : doc.status === 'Verified' ? '#167641'  : doc.status === 'Rejected' ? '#b32626'  : '#4b5870',
                };

                return (
                  <React.Fragment key={doc.id}>
                    <tr>
                      <td style={S.td}>
                        <div style={{ fontWeight: 600 }}>{doc.original_filename}</div>
                        <div style={{ color: '#6b7a99', fontSize: 10 }}>{doc.mime_type}</div>
                      </td>
                      <td style={S.td}>{doc.document_type}</td>
                      <td style={S.td}>{formatBytes(doc.file_size_bytes)}</td>
                      <td style={S.td}>{uploaderName}</td>
                      <td style={S.td}>{formatDate(doc.created_at)}</td>
                      <td style={S.td}><span style={statusPillStyle}>{doc.status}</span></td>
                      <td style={S.td}>
                        <span style={S.pill(exStyle)}>{exLabel}</span>
                        {ex?.page_count != null && (
                          <div style={{ fontSize: 9, color: '#8090a8', marginTop: 2 }}>{ex.page_count} page{ex.page_count !== 1 ? 's' : ''}</div>
                        )}
                      </td>
                      <td style={S.td}>
                        <div style={S.actionCell}>
                          <button onClick={() => handleAccess(doc.id, 'view')} disabled={viewLoading || dlLoading} style={S.btnSmall(viewLoading)}>
                            {viewLoading ? '…' : 'View'}
                          </button>
                          <button onClick={() => handleAccess(doc.id, 'download')} disabled={viewLoading || dlLoading} style={S.btnSmall(dlLoading)}>
                            {dlLoading ? '…' : 'Download'}
                          </button>
                          <button
                            onClick={() => {
                              if (isSelected) {
                                setSelectedDocId(null);
                                return;
                              }

                              if (ex) {
                                setSelectedDocId(doc.id);
                                return;
                              }

                              if (!isProcessing) {
                                handleProcess(doc.id);
                              }
                            }}
                            disabled={isProcessing}
                            style={S.btnSmall(isProcessing)}
                            title={ex ? 'Reprocess (creates new version)' : 'Run server-side text extraction'}
                          >
                            {isProcessing ? '…' : ex ? (isSelected ? 'Hide' : 'Review') : 'Process'}
                          </button>
                        </div>
                      </td>
                    </tr>

                    {/* ── Extraction detail panel ── */}
                    {isSelected && ex && (
                      <tr>
                        <td colSpan={8} style={{ padding: 0, background: '#f8faff' }}>
                          <ExtractionPanel
                            docId={doc.id}
                            extraction={ex}
                            verifyingFieldId={verifyingFieldId}
                            verifyError={verifyError}
                            correctionValues={correctionValues}
                            showCorrectionInput={showCorrectionInput}
                            onVerify={(fieldId, status, corrected) => handleVerify(doc.id, fieldId, status, corrected)}
                            onCorrectionChange={(fieldId, val) => setCorrectionValues(p => ({ ...p, [fieldId]: val }))}
                            onToggleCorrection={(fieldId, show) => setShowCorrectionInput(p => ({ ...p, [fieldId]: show }))}
                            onReprocess={() => handleProcess(doc.id)}
                            isReprocessing={isProcessing}
                          />
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

// ── Extraction detail panel ────────────────────────────────────────────────────

interface ExtractionPanelProps {
  docId: string;
  extraction: ExtractionWithFields;
  verifyingFieldId: string | null;
  verifyError: string | null;
  correctionValues: Record<string, string>;
  showCorrectionInput: Record<string, boolean>;
  onVerify: (fieldId: string, status: VerificationStatus, corrected?: string) => void;
  onCorrectionChange: (fieldId: string, val: string) => void;
  onToggleCorrection: (fieldId: string, show: boolean) => void;
  onReprocess: () => void;
  isReprocessing: boolean;
}

function ExtractionPanel({
  extraction,
  verifyingFieldId,
  verifyError,
  correctionValues,
  showCorrectionInput,
  onVerify,
  onCorrectionChange,
  onToggleCorrection,
  onReprocess,
  isReprocessing,
}: ExtractionPanelProps) {
  const ex = extraction;
  const panelStyle: React.CSSProperties = {
    padding: '16px 20px',
    borderTop: '2px solid #e0eaff',
    borderBottom: '1px solid #e6e8ed',
  };

  return (
    <div style={panelStyle}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
        <div style={{ fontSize: 11, fontWeight: 700, color: '#1a1f36', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
          Extraction Result
        </div>
        <span style={S.pill(extractionLabelStyle(extractionLabel(ex)))}>
          {extractionLabel(ex)}
        </span>
        <span style={{ fontSize: 10, color: '#8090a8' }}>
          v{ex.version} · {ex.extractor_name}
          {ex.page_count != null ? ` · ${ex.page_count} pages` : ''}
          {ex.character_count != null ? ` · ${ex.character_count.toLocaleString()} chars` : ''}
        </span>
        <button
          onClick={onReprocess}
          disabled={isReprocessing}
          style={{ ...S.btnSmall(isReprocessing), marginLeft: 'auto', fontSize: 10 }}
          title="Create a new extraction version from the current storage object"
        >
          {isReprocessing ? 'Processing…' : '↺ Reprocess'}
        </button>
      </div>

      {/* OCR Required */}
      {ex.extraction_status === 'OCR_REQUIRED' && (
        <div style={{ background: '#fffbea', border: '1px solid #e6c440', borderRadius: 6, padding: '10px 14px', fontSize: 11, color: '#7a5c00' }}>
          <strong>OCR REQUIRED</strong> — This document appears to be a scanned image or image-only PDF.
          Text extraction requires OCR, which is scheduled for a future phase.
          No text has been extracted or fabricated. A compliance officer must review the original document manually.
        </div>
      )}

      {/* Failed */}
      {ex.extraction_status === 'FAILED' && (
        <div style={{ background: '#fff5f5', border: '1px solid #f5aaaa', borderRadius: 6, padding: '10px 14px', fontSize: 11, color: '#b32626' }}>
          <strong>EXTRACTION FAILED</strong>
          {ex.failure_message_safe && <span> — {ex.failure_message_safe}</span>}
          {ex.failure_code && <span style={{ marginLeft: 8, fontSize: 10, color: '#8090a8' }}>({ex.failure_code})</span>}
        </div>
      )}

      {/* Fields table */}
      {ex.extraction_status === 'EXTRACTED' && (
        <>
          <div style={{ fontSize: 10, color: '#8090a8', marginBottom: 10, background: '#f0f5ff', border: '1px solid #c3d3f5', borderRadius: 5, padding: '6px 10px' }}>
            ⚠ <strong>Machine-extracted candidates — human verification required.</strong> These values have been extracted automatically using rule-based patterns and may be incorrect. No field is trusted until confirmed by an authorised user.
          </div>

          {verifyError && (
            <div style={{ ...S.errText, marginBottom: 8 }}>⚠ {verifyError}</div>
          )}

          {ex.fields.length === 0 ? (
            <div style={{ fontSize: 11, color: '#8090a8', padding: '8px 0' }}>
              No structured candidate fields were extracted for this document type. A compliance officer should review the original document.
            </div>
          ) : (
            <table style={{ ...S.table, fontSize: 10 }}>
              <thead>
                <tr>
                  <th style={S.th}>Field</th>
                  <th style={S.th}>Candidate Value</th>
                  <th style={S.th}>Source</th>
                  <th style={S.th}>Confidence</th>
                  <th style={S.th}>Status</th>
                  <th style={S.th}>Action</th>
                </tr>
              </thead>
              <tbody>
                {ex.fields.map(field => (
                  <FieldRow
                    key={field.id}
                    field={field}
                    isVerifying={verifyingFieldId === field.id}
                    correctionValue={correctionValues[field.id] ?? ''}
                    showCorrection={showCorrectionInput[field.id] ?? false}
                    onVerify={(status, corrected) => onVerify(field.id, status, corrected)}
                    onCorrectionChange={val => onCorrectionChange(field.id, val)}
                    onToggleCorrection={show => onToggleCorrection(field.id, show)}
                  />
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </div>
  );
}

// ── Field row ──────────────────────────────────────────────────────────────────

interface FieldRowProps {
  field: DocumentExtractedField;
  isVerifying: boolean;
  correctionValue: string;
  showCorrection: boolean;
  onVerify: (status: VerificationStatus, corrected?: string) => void;
  onCorrectionChange: (val: string) => void;
  onToggleCorrection: (show: boolean) => void;
}

function FieldRow({
  field, isVerifying, correctionValue, showCorrection,
  onVerify, onCorrectionChange, onToggleCorrection,
}: FieldRowProps) {
  const isPending   = field.verification_status === 'PENDING';
  const displayValue = field.normalized_value ?? field.candidate_value ?? '—';
  const confidence   = field.confidence != null ? `${Math.round(field.confidence * 100)}%` : '—';

  return (
    <>
      <tr>
        <td style={S.td}><span style={{ fontWeight: 600 }}>{formatFieldName(field.field_name)}</span></td>
        <td style={S.td}>
          <span style={{ fontFamily: 'monospace', fontSize: 11 }}>{displayValue}</span>
          {field.verified_value && field.verification_status === 'CORRECTED' && (
            <div style={{ fontSize: 10, color: '#0e6f8e', marginTop: 2 }}>
              ✎ Corrected: <span style={{ fontFamily: 'monospace' }}>{field.verified_value}</span>
            </div>
          )}
        </td>
        <td style={{ ...S.td, maxWidth: 180 }}>
          {field.source_snippet
            ? <span style={{ fontSize: 10, color: '#6b7a99', fontStyle: 'italic' }}>…{field.source_snippet.slice(0, 80)}…</span>
            : <span style={{ fontSize: 10, color: '#c0c8d8' }}>—</span>}
          {field.source_page != null && <div style={{ fontSize: 9, color: '#8090a8' }}>p.{field.source_page}</div>}
        </td>
        <td style={{ ...S.td, textAlign: 'center' as const }}>
          <span style={{ fontSize: 10, color: '#4b5870' }}>{confidence}</span>
        </td>
        <td style={S.td}>
          <span style={S.pill(verificationStatusStyle(field.verification_status))}>
            {field.verification_status.replace('_', ' ')}
          </span>
        </td>
        <td style={S.td}>
          {isPending ? (
            <div style={S.actionCell}>
              <button onClick={() => onVerify('CONFIRMED')} disabled={isVerifying} style={S.btnTiny('confirm', isVerifying)} title="Accept this candidate value as correct">
                {isVerifying ? '…' : 'Confirm'}
              </button>
              <button onClick={() => onToggleCorrection(!showCorrection)} disabled={isVerifying} style={S.btnTiny('correct', isVerifying)} title="Enter a corrected value">
                Correct
              </button>
              <button onClick={() => onVerify('REJECTED')} disabled={isVerifying} style={S.btnTiny('reject', isVerifying)} title="Reject — value is incorrect or unverifiable">
                {isVerifying ? '…' : 'Reject'}
              </button>
              <button onClick={() => onVerify('NOT_APPLICABLE')} disabled={isVerifying} style={S.btnTiny('na', isVerifying)} title="Not applicable for this document">
                N/A
              </button>
            </div>
          ) : (
            <span style={{ fontSize: 10, color: '#8090a8' }}>
              {field.verified_at ? formatDate(field.verified_at) : '—'}
            </span>
          )}
        </td>
      </tr>

      {/* Correction input row */}
      {showCorrection && isPending && (
        <tr>
          <td colSpan={6} style={{ ...S.td, background: '#f0f9ff', paddingTop: 6, paddingBottom: 10 }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <span style={{ fontSize: 10, color: '#0e6f8e', fontWeight: 600 }}>Corrected value:</span>
              <input
                value={correctionValue}
                onChange={e => onCorrectionChange(e.target.value)}
                placeholder="Enter corrected value…"
                style={{ flex: 1, border: '1px solid #9dd4e8', borderRadius: 4, padding: '4px 8px', fontSize: 11 }}
              />
              <button
                onClick={() => {
                  if (correctionValue.trim()) onVerify('CORRECTED', correctionValue.trim());
                }}
                disabled={isVerifying || !correctionValue.trim()}
                style={S.btnTiny('correct', isVerifying || !correctionValue.trim())}
              >
                {isVerifying ? '…' : 'Save'}
              </button>
              <button onClick={() => onToggleCorrection(false)} disabled={isVerifying} style={S.btnTiny('neutral', isVerifying)}>
                Cancel
              </button>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
