'use client';
/**
 * LiveExceptionsTab — Phase 3E-2
 *
 * Live case exceptions from case_exceptions + case_exception_events.
 * Exceptions are created via POST /api/cases/[id]/exceptions with
 * explicit human confirmation (confirmed: true).
 * Resolution and reopen via dedicated sub-routes.
 *
 * SECURITY
 * ────────
 * • subject and detail fields are SENSITIVE. They are displayed in the UI
 *   but are NOT sent to any logging endpoints.
 * • resolution_rationale is SENSITIVE — user input but never echoed to the
 *   console or generic log.
 * • Exception creation requires a two-step UI (details → confirm) to satisfy
 *   the "human must confirm" requirement.
 */

import React, { useState, useEffect, useCallback } from 'react';

interface ExceptionEvent {
  id: string;
  event_type: string;
  created_at: string;
  actor?: { id: string; full_name: string; role: string } | null;
}

interface Exception {
  id: string;
  exception_type: string;
  source: string;
  status: 'OPEN' | 'RESOLVED' | 'REOPENED' | string;
  created_at: string;
  updated_at: string;
  resolved_at?: string | null;
  raised_by?: { id: string; full_name: string; role: string } | null;
  resolved_by?: { id: string; full_name: string; role: string } | null;
  events: ExceptionEvent[];
  // subject/detail are SENSITIVE display-only fields
  subject?: string;
  detail?: string | null;
}

interface Props {
  caseId: string;
}

const statusStyle: Record<string, React.CSSProperties> = {
  OPEN:     { background: '#fff0d5', color: '#a76300' },
  RESOLVED: { background: '#dff4e8', color: '#167641' },
  REOPENED: { background: '#ffe8d5', color: '#a05000' },
};

export function LiveExceptionsTab({ caseId }: Props) {
  const [exceptions, setExceptions]     = useState<Exception[]>([]);
  const [loading, setLoading]           = useState(true);
  const [error, setError]               = useState('');
  const [expanded, setExpanded]         = useState<string | null>(null);
  const [showCreate, setShowCreate]     = useState(false);
  // Phase 1 of 2-step create flow: fill in details
  const [createStep, setCreateStep]     = useState<'form' | 'confirm'>('form');
  const [createForm, setCreateForm]     = useState({
    exception_type: 'KYC_GAP',
    source: '',
    subject: '',
    detail: '',
  });
  const [creating, setCreating]         = useState(false);
  const [createError, setCreateError]   = useState('');
  // Resolve modal
  const [resolvingId, setResolvingId]   = useState<string | null>(null);
  const [rationale, setRationale]       = useState('');
  const [resolving, setResolving]       = useState(false);
  const [resolveError, setResolveError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/cases/${caseId}/exceptions`);
      if (!res.ok) throw new Error();
      const data = await res.json();
      setExceptions(data.exceptions ?? []);
    } catch {
      setError('Unable to load exceptions. Please refresh.');
    } finally {
      setLoading(false);
    }
  }, [caseId]);

  useEffect(() => { load(); }, [load]);

  const openCount = exceptions.filter(e => e.status === 'OPEN').length;

  // ── Create ─────────────────────────────────────────────────────────────────
  const handleCreate = async () => {
    if (!createForm.source.trim() || !createForm.subject.trim()) {
      setCreateError('Source and subject are required');
      return;
    }
    setCreating(true);
    setCreateError('');
    try {
      const res = await fetch(`/api/cases/${caseId}/exceptions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...createForm,
          // Human-confirmation flag: only sent after the user explicitly confirms
          confirmed: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setCreateError(data.error ?? 'Unable to create exception');
        return;
      }
      setShowCreate(false);
      setCreateStep('form');
      setCreateForm({ exception_type: 'KYC_GAP', source: '', subject: '', detail: '' });
      await load();
    } catch {
      setCreateError('Network error. Please try again.');
    } finally {
      setCreating(false);
    }
  };

  // ── Resolve ────────────────────────────────────────────────────────────────
  const handleResolve = async () => {
    if (!rationale.trim()) { setResolveError('Resolution rationale is required'); return; }
    if (!resolvingId) return;
    setResolving(true);
    setResolveError('');
    try {
      const res = await fetch(`/api/cases/${caseId}/exceptions/${resolvingId}/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resolution_rationale: rationale }),
      });
      const data = await res.json();
      if (!res.ok) {
        setResolveError(data.error ?? 'Unable to resolve exception');
        return;
      }
      setResolvingId(null);
      setRationale('');
      await load();
    } catch {
      setResolveError('Network error. Please try again.');
    } finally {
      setResolving(false);
    }
  };

  // ── Reopen ─────────────────────────────────────────────────────────────────
  const handleReopen = async (exceptionId: string) => {
    try {
      await fetch(`/api/cases/${caseId}/exceptions/${exceptionId}/reopen`, { method: 'POST' });
      await load();
    } catch { /* ignore */ }
  };

  const card: React.CSSProperties = {
    border: '1px solid #e1e6ef', borderRadius: 10, padding: 14, marginBottom: 10, background: '#fff',
  };
  const input: React.CSSProperties = {
    display: 'block', width: '100%', marginTop: 4, border: '1px solid #d8dfeb',
    borderRadius: 6, padding: '8px 10px', fontSize: 12, color: '#162238', boxSizing: 'border-box',
  };

  if (loading) {
    return (
      <div style={{ padding: 20, color: '#657086', fontSize: 12 }}>Loading exceptions…</div>
    );
  }

  return (
    <div style={{ padding: 16 }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
        <div>
          <div style={{ fontSize: 14, fontWeight: 700, color: '#162238' }}>Exceptions</div>
          <div style={{ fontSize: 11, color: '#657086', marginTop: 2 }}>
            {openCount > 0
              ? `${openCount} open exception${openCount !== 1 ? 's' : ''} · ${exceptions.length} total`
              : `${exceptions.length} exception${exceptions.length !== 1 ? 's' : ''} · none open`}
          </div>
        </div>
        <button
          onClick={() => { setShowCreate(v => !v); setCreateStep('form'); setCreateError(''); }}
          style={{ border: 'none', background: '#1268e6', color: '#fff', borderRadius: 7, padding: '7px 14px', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}
        >
          + New Exception
        </button>
      </div>

      {error && (
        <div style={{ background: '#fdf2f2', border: '1px solid #f5c6c6', borderRadius: 7, padding: '8px 12px', marginBottom: 12, fontSize: 12, color: '#b32626' }}>
          {error}
        </div>
      )}

      {/* Create panel — two-step: form → confirm */}
      {showCreate && (
        <div style={{ border: '1px solid #b3d1f7', borderRadius: 10, padding: 14, marginBottom: 14, background: '#f0f6ff' }}>
          {createStep === 'form' ? (
            <>
              <div style={{ fontSize: 12, fontWeight: 700, color: '#162238', marginBottom: 10 }}>New Exception</div>
              {createError && (
                <div style={{ background: '#fdf2f2', border: '1px solid #f5c6c6', borderRadius: 6, padding: '6px 10px', marginBottom: 8, fontSize: 11, color: '#b32626' }}>
                  {createError}
                </div>
              )}
              <label style={{ display: 'block', fontSize: 10, fontWeight: 600, color: '#4c5870', marginBottom: 8 }}>
                Exception Type
                <select
                  value={createForm.exception_type}
                  onChange={e => setCreateForm(f => ({ ...f, exception_type: e.target.value }))}
                  style={input}
                >
                  <option value="KYC_GAP">KYC Gap</option>
                  <option value="DOCUMENT_MISSING">Document Missing</option>
                  <option value="DOCUMENT_EXPIRED">Document Expired</option>
                  <option value="AML_FLAG">AML Flag</option>
                  <option value="SUITABILITY_GAP">Suitability Gap</option>
                  <option value="OTHER">Other</option>
                </select>
              </label>
              <label style={{ display: 'block', fontSize: 10, fontWeight: 600, color: '#4c5870', marginBottom: 8 }}>
                Source *
                <input
                  value={createForm.source}
                  onChange={e => setCreateForm(f => ({ ...f, source: e.target.value }))}
                  placeholder="e.g. KYC Assessment – Section B"
                  style={input}
                />
              </label>
              <label style={{ display: 'block', fontSize: 10, fontWeight: 600, color: '#4c5870', marginBottom: 8 }}>
                Subject *
                <input
                  value={createForm.subject}
                  onChange={e => setCreateForm(f => ({ ...f, subject: e.target.value }))}
                  placeholder="Brief description of the exception"
                  style={input}
                />
              </label>
              <label style={{ display: 'block', fontSize: 10, fontWeight: 600, color: '#4c5870', marginBottom: 10 }}>
                Detail (optional)
                <textarea
                  value={createForm.detail}
                  onChange={e => setCreateForm(f => ({ ...f, detail: e.target.value }))}
                  rows={2}
                  placeholder="Additional context or required actions"
                  style={{ ...input, resize: 'vertical' }}
                />
              </label>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  onClick={() => {
                    if (!createForm.source.trim() || !createForm.subject.trim()) {
                      setCreateError('Source and subject are required');
                      return;
                    }
                    setCreateError('');
                    setCreateStep('confirm');
                  }}
                  style={{ border: 'none', background: '#1268e6', color: '#fff', borderRadius: 7, padding: '7px 14px', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}
                >
                  Review & Confirm →
                </button>
                <button
                  onClick={() => setShowCreate(false)}
                  style={{ border: 'none', background: '#eef2f7', color: '#4c5870', borderRadius: 7, padding: '7px 14px', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}
                >
                  Cancel
                </button>
              </div>
            </>
          ) : (
            <>
              <div style={{ fontSize: 12, fontWeight: 700, color: '#a76300', marginBottom: 6 }}>⚠ Please confirm exception creation</div>
              <div style={{ fontSize: 11, color: '#657086', marginBottom: 12, lineHeight: 1.5 }}>
                You are about to raise the following exception. This action is attributed to your account and recorded in the audit trail. Exceptions cannot be silently deleted.
              </div>
              <div style={{ background: '#fff', border: '1px solid #d8dfeb', borderRadius: 8, padding: 12, marginBottom: 12 }}>
                <div style={{ fontSize: 10, color: '#657086' }}>Type</div>
                <div style={{ fontSize: 12, fontWeight: 600, color: '#162238', marginBottom: 6 }}>{createForm.exception_type.replace(/_/g, ' ')}</div>
                <div style={{ fontSize: 10, color: '#657086' }}>Source</div>
                <div style={{ fontSize: 12, color: '#162238', marginBottom: 6 }}>{createForm.source}</div>
                <div style={{ fontSize: 10, color: '#657086' }}>Subject</div>
                <div style={{ fontSize: 12, color: '#162238' }}>{createForm.subject}</div>
              </div>
              {createError && (
                <div style={{ background: '#fdf2f2', border: '1px solid #f5c6c6', borderRadius: 6, padding: '6px 10px', marginBottom: 8, fontSize: 11, color: '#b32626' }}>
                  {createError}
                </div>
              )}
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  onClick={handleCreate}
                  disabled={creating}
                  style={{ border: 'none', background: creating ? '#b3cff7' : '#1268e6', color: '#fff', borderRadius: 7, padding: '7px 14px', fontSize: 11, fontWeight: 600, cursor: creating ? 'default' : 'pointer' }}
                >
                  {creating ? 'Creating…' : 'Confirm — Raise Exception'}
                </button>
                <button
                  onClick={() => setCreateStep('form')}
                  style={{ border: 'none', background: '#eef2f7', color: '#4c5870', borderRadius: 7, padding: '7px 14px', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}
                >
                  ← Back
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* Exception list */}
      {exceptions.length === 0 ? (
        <div style={{ ...card, textAlign: 'center', color: '#9aabb8', fontSize: 12, padding: 24 }}>
          No exceptions on this case.
        </div>
      ) : (
        exceptions.map(ex => (
          <div key={ex.id} style={{ ...card, borderLeft: `4px solid ${ex.status === 'OPEN' ? '#e6a800' : ex.status === 'RESOLVED' ? '#1e9f61' : '#e67a00'}` }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 6 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <span style={{
                  ...(statusStyle[ex.status] ?? { background: '#eef2f7', color: '#4c5870' }),
                  borderRadius: 4, padding: '2px 7px', fontSize: 9, fontWeight: 700,
                }}>
                  {ex.status}
                </span>
                <span style={{ fontSize: 10, color: '#657086', fontFamily: 'monospace' }}>
                  {ex.exception_type.replace(/_/g, ' ')}
                </span>
              </div>
              <span style={{ fontSize: 10, color: '#9aabb8' }}>
                {new Date(ex.created_at).toLocaleDateString('en-HK')}
              </span>
            </div>
            <div style={{ fontSize: 12, fontWeight: 600, color: '#162238', marginBottom: 4 }}>
              {ex.source}
            </div>
            {ex.raised_by && (
              <div style={{ fontSize: 10, color: '#657086', marginBottom: 8 }}>
                Raised by {ex.raised_by.full_name}
                {ex.resolved_by ? ` · Resolved by ${ex.resolved_by.full_name}` : ''}
              </div>
            )}

            {/* Event count toggle */}
            <button
              onClick={() => setExpanded(expanded === ex.id ? null : ex.id)}
              style={{ border: 'none', background: 'none', color: '#1268e6', fontSize: 10, cursor: 'pointer', padding: 0, marginBottom: 8 }}
            >
              {expanded === ex.id ? '▲ Hide history' : `▼ Show history (${ex.events?.length ?? 0})`}
            </button>

            {expanded === ex.id && ex.events?.length > 0 && (
              <div style={{ borderTop: '1px solid #eef1f5', paddingTop: 8, marginBottom: 8 }}>
                {ex.events.map(ev => (
                  <div key={ev.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0', fontSize: 10, color: '#657086', borderBottom: '1px dashed #f0f2f6' }}>
                    <span>{ev.event_type} {ev.actor ? `by ${ev.actor.full_name}` : ''}</span>
                    <span>{new Date(ev.created_at).toLocaleDateString('en-HK')}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Actions */}
            <div style={{ display: 'flex', gap: 6 }}>
              {ex.status === 'OPEN' && (
                <button
                  onClick={() => { setResolvingId(ex.id); setRationale(''); setResolveError(''); }}
                  style={{ border: 'none', background: '#1e9f61', color: '#fff', borderRadius: 6, padding: '5px 12px', fontSize: 10, fontWeight: 600, cursor: 'pointer' }}
                >
                  Resolve
                </button>
              )}
              {ex.status === 'RESOLVED' && (
                <button
                  onClick={() => handleReopen(ex.id)}
                  style={{ border: 'none', background: '#eef2f7', color: '#4c5870', borderRadius: 6, padding: '5px 12px', fontSize: 10, fontWeight: 600, cursor: 'pointer' }}
                >
                  Reopen
                </button>
              )}
            </div>
          </div>
        ))
      )}

      {/* Resolve modal */}
      {resolvingId && (
        <div style={{
          position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex',
          alignItems: 'center', justifyContent: 'center', zIndex: 999
        }}>
          <div style={{ background: '#fff', borderRadius: 12, padding: 24, width: 400, maxWidth: '90vw', boxShadow: '0 8px 40px rgba(0,0,0,0.2)' }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: '#162238', marginBottom: 12 }}>Resolve Exception</div>
            <div style={{ fontSize: 11, color: '#657086', marginBottom: 10, lineHeight: 1.5 }}>
              Provide the resolution rationale. This is recorded in the audit trail.
            </div>
            <label style={{ display: 'block', fontSize: 10, fontWeight: 600, color: '#4c5870', marginBottom: 8 }}>
              Resolution Rationale *
              <textarea
                value={rationale}
                onChange={e => setRationale(e.target.value)}
                rows={4}
                placeholder="Explain how this exception was addressed…"
                style={{ ...input, resize: 'vertical', marginTop: 4 }}
              />
            </label>
            {resolveError && (
              <div style={{ background: '#fdf2f2', border: '1px solid #f5c6c6', borderRadius: 6, padding: '6px 10px', marginBottom: 8, fontSize: 11, color: '#b32626' }}>
                {resolveError}
              </div>
            )}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button
                onClick={() => { setResolvingId(null); setRationale(''); }}
                style={{ border: 'none', background: '#eef2f7', color: '#4c5870', borderRadius: 7, padding: '8px 14px', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}
              >
                Cancel
              </button>
              <button
                onClick={handleResolve}
                disabled={resolving}
                style={{ border: 'none', background: resolving ? '#b3cff7' : '#1268e6', color: '#fff', borderRadius: 7, padding: '8px 14px', fontSize: 11, fontWeight: 600, cursor: resolving ? 'default' : 'pointer' }}
              >
                {resolving ? 'Saving…' : 'Confirm Resolution'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
