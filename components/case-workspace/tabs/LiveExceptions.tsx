'use client';
/**
 * LiveExceptionsTab — Phase 3E-2 (R2)
 *
 * Live case exceptions from case_exceptions + case_exception_events.
 * Uses fn_raise_case_exception via POST /api/cases/[id]/exceptions.
 * Uses fn_add_case_exception_note via POST /api/cases/[id]/exceptions/[id]/events
 * (event_type: NOTE_ADDED | FOLLOW_UP_RECORDED).
 * Uses fn_reopen_case_exception via POST /api/cases/[id]/exceptions/[id]/reopen
 * (requires p_reopening_reason — non-blank, SENSITIVE).
 *
 * SCHEMA REFERENCE (Migration 022)
 * ─────────────────────────────────
 * case_exceptions: category, source_type, source_reference_code, subject (SENSITIVE),
 *   details (SENSITIVE), status ('OPEN'|'RESOLVED'), raised_as_role, raised_at
 * case_exception_events: seq_no (canonical order), event_type, event_text (SENSITIVE),
 *   acted_as_role, event_at, actor (profile)
 *
 * SECURITY
 * ────────
 * • subject, details, event_text: displayed in UI only; never sent to logs.
 * • resolution_rationale, reopening_reason: collected in UI; never echoed in logs.
 * • Exception creation requires two-step human confirm → confirmed:true.
 *
 * ROLE-AWARE GATING (R2-9)
 * ────────────────────────
 * ADMIN / CO:  create, resolve, reopen + note / follow-up
 * RM:          note / follow-up only (no raise / resolve / reopen)
 * RO / VIEWER: read-only
 */

import React, { useState, useEffect, useCallback } from 'react';

/** R2-2: event_text now included — SENSITIVE, display only */
interface EventRow {
  id: string;
  seq_no: number;
  event_type: 'RAISED' | 'NOTE_ADDED' | 'FOLLOW_UP_RECORDED' | 'RESOLVED' | 'REOPENED';
  event_text: string | null;  // SENSITIVE — display only, never log
  acted_as_role: string;
  event_at: string;
  actor?: { id: string; full_name: string; role: string } | null;
}

/** R2-2: subject / details added per API contract */
interface ExceptionRow {
  id: string;
  category: string;
  source_type: string;
  source_reference_code: string | null;
  subject: string;             // SENSITIVE — display only
  details: string | null;      // SENSITIVE — display only
  status: 'OPEN' | 'RESOLVED' | string;
  raised_as_role: string;
  raised_at: string;
  resolved_as_role?: string | null;
  resolved_at?: string | null;
  raised_by?: { id: string; full_name: string; role: string } | null;
  resolved_by?: { id: string; full_name: string; role: string } | null;
  events: EventRow[];
}

/** R2-9: effective-role information for UI gating */
interface ActorInfo {
  effectiveRoles: string[];
  primaryRole: string;
  fullName: string;
}

interface Props { caseId: string; }

const statusStyle: Record<string, React.CSSProperties> = {
  OPEN:     { background: '#fff0d5', color: '#a76300' },
  RESOLVED: { background: '#dff4e8', color: '#167641' },
};

const eventTypeLabel: Record<string, string> = {
  RAISED:             'Exception raised',
  NOTE_ADDED:         'Note added',
  FOLLOW_UP_RECORDED: 'Follow-up recorded',
  RESOLVED:           'Resolved',
  REOPENED:           'Reopened',
};

const eventTypeDot: Record<string, string> = {
  RAISED:             '#1268e6',
  NOTE_ADDED:         '#657086',
  FOLLOW_UP_RECORDED: '#a76300',
  RESOLVED:           '#1e9f61',
  REOPENED:           '#a05000',
};

export function LiveExceptionsTab({ caseId }: Props) {
  const [exceptions, setExceptions]     = useState<ExceptionRow[]>([]);
  const [loading, setLoading]           = useState(true);
  const [error, setError]               = useState('');
  const [expanded, setExpanded]         = useState<string | null>(null);

  // R2-9 / R3-8: actor effective-role gating + prospective role derivation
  const [actor, setActor]               = useState<ActorInfo | null>(null);
  const canWriteException = actor?.effectiveRoles.some(r => ['ADMIN','COMPLIANCE_OFFICER'].includes(r)) ?? false;
  const canAddNote        = actor?.effectiveRoles.some(r => ['ADMIN','COMPLIANCE_OFFICER','RELATIONSHIP_MANAGER'].includes(r)) ?? false;

  // R3-8: Prospective acting-role display — CO > ADMIN precedence for write actions;
  // CO > ADMIN > RM for note/follow-up actions. Derived server-side, never browser-supplied.
  const effectiveRoles = actor?.effectiveRoles ?? [];
  function deriveFirstRole(precedence: string[]): string | null {
    for (const r of precedence) { if (effectiveRoles.includes(r)) return r; }
    return null;
  }
  const actingRoleForWrite = deriveFirstRole(['COMPLIANCE_OFFICER', 'ADMIN']);
  const actingRoleForNote  = deriveFirstRole(['COMPLIANCE_OFFICER', 'ADMIN', 'RELATIONSHIP_MANAGER']);

  // — Create flow (2-step) —
  const [showCreate, setShowCreate]     = useState(false);
  const [createStep, setCreateStep]     = useState<'form' | 'confirm'>('form');
  const [createForm, setCreateForm]     = useState({
    category: 'COMPLIANCE_CONCERN',
    source_type: 'MANUAL',
    source_reference_code: '',
    subject: '',
    details: '',
  });
  const [creating, setCreating]         = useState(false);
  const [createError, setCreateError]   = useState('');

  // — Note / follow-up flow —
  const [noteTarget, setNoteTarget]     = useState<{ id: string; type: 'NOTE_ADDED' | 'FOLLOW_UP_RECORDED' } | null>(null);
  const [noteText, setNoteText]         = useState('');
  const [addingNote, setAddingNote]     = useState(false);
  const [noteError, setNoteError]       = useState('');

  // — Resolve flow —
  const [resolvingId, setResolvingId]   = useState<string | null>(null);
  const [rationale, setRationale]       = useState('');
  const [resolving, setResolving]       = useState(false);
  const [resolveError, setResolveError] = useState('');

  // — Reopen flow (R2-1: modal + required reason) —
  const [reopeningId, setReopeningId]   = useState<string | null>(null);
  const [reopenReason, setReopenReason] = useState('');
  const [reopenError, setReopenError]   = useState('');
  const [reopening, setReopening]       = useState(false);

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

  // ── Create ────────────────────────────────────────────────────────────────

  const handleCreate = async () => {
    // R5: fail-closed guard — effective role may have changed since the button rendered.
    if (!canWriteException) return;
    setCreating(true);
    setCreateError('');
    try {
      const res = await fetch(`/api/cases/${caseId}/exceptions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category:              createForm.category,
          source_type:           createForm.source_type,
          source_reference_code: createForm.source_reference_code.trim() || null,
          subject:               createForm.subject,
          details:               createForm.details || null,
          confirmed:             true, // human-confirmed after step 2
        }),
      });
      const data = await res.json();
      if (!res.ok) { setCreateError(data.error ?? 'Unable to create exception'); return; }
      setShowCreate(false);
      setCreateStep('form');
      setCreateForm({ category: 'COMPLIANCE_CONCERN', source_type: 'MANUAL', source_reference_code: '', subject: '', details: '' });
      await load();
    } catch { setCreateError('Network error. Please try again.'); }
    finally { setCreating(false); }
  };

  // ── Note / Follow-up ──────────────────────────────────────────────────────

  const handleAddNote = async () => {
    if (!noteTarget || !noteText.trim()) { setNoteError('Note text is required'); return; }
    setAddingNote(true);
    setNoteError('');
    try {
      const res = await fetch(`/api/cases/${caseId}/exceptions/${noteTarget.id}/events`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event_type: noteTarget.type, event_text: noteText }),
      });
      const data = await res.json();
      if (!res.ok) { setNoteError(data.error ?? 'Unable to add note'); return; }
      setNoteTarget(null);
      setNoteText('');
      await load();
    } catch { setNoteError('Network error. Please try again.'); }
    finally { setAddingNote(false); }
  };

  // ── Resolve ───────────────────────────────────────────────────────────────

  const handleResolve = async () => {
    if (!resolvingId || !rationale.trim()) { setResolveError('Resolution rationale is required'); return; }
    setResolving(true);
    setResolveError('');
    try {
      const res = await fetch(`/api/cases/${caseId}/exceptions/${resolvingId}/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resolution_rationale: rationale }),
      });
      const data = await res.json();
      if (!res.ok) { setResolveError(data.error ?? 'Unable to resolve exception'); return; }
      setResolvingId(null);
      setRationale('');
      await load();
    } catch { setResolveError('Network error. Please try again.'); }
    finally { setResolving(false); }
  };

  // ── Reopen ────────────────────────────────────────────────────────────────

  const handleReopenConfirm = async () => {
    if (!reopeningId) return;
    if (!reopenReason.trim()) { setReopenError('Reopening reason is required'); return; }
    setReopening(true);
    setReopenError('');
    try {
      const res = await fetch(`/api/cases/${caseId}/exceptions/${reopeningId}/reopen`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reopening_reason: reopenReason }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setReopenError(d.error ?? 'Unable to reopen exception');
        return;
      }
      setReopeningId(null);
      setReopenReason('');
      await load();
    } catch { setReopenError('Network error. Please try again.'); }
    finally { setReopening(false); }
  };

  // R2-9: load actor info for role-aware gating
  useEffect(() => {
    fetch('/api/auth/me')
      .then(r => r.ok ? r.json() : null)
      .then(d => { if (d?.effectiveRoles) setActor(d as ActorInfo); })
      .catch(() => { /* stay null — gates remain closed */ });
  }, []);

  const card: React.CSSProperties = {
    border: '1px solid #e1e6ef', borderRadius: 10, padding: 14, marginBottom: 10, background: '#fff',
  };
  const input: React.CSSProperties = {
    display: 'block', width: '100%', marginTop: 4, border: '1px solid #d8dfeb',
    borderRadius: 6, padding: '8px 10px', fontSize: 12, color: '#162238', boxSizing: 'border-box',
  };
  const btn = (bg: string, color = '#fff'): React.CSSProperties => ({
    border: 'none', background: bg, color, borderRadius: 6, padding: '5px 12px',
    fontSize: 10, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap',
  });

  if (loading) return <div style={{ padding: 20, color: '#657086', fontSize: 12 }}>Loading exceptions…</div>;

  return (
    <div style={{ padding: 16 }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
        <div>
          <div style={{ fontSize: 14, fontWeight: 700, color: '#162238' }}>Exceptions</div>
          <div style={{ fontSize: 11, color: '#657086', marginTop: 2 }}>
            {openCount > 0
              ? `${openCount} open · ${exceptions.length} total`
              : `${exceptions.length} total · none open`}
          </div>
        </div>
        {/* R4: New Exception button gated behind effective ADMIN/CO authority */}
        {canWriteException && (
          <button
            onClick={() => { setShowCreate(v => !v); setCreateStep('form'); setCreateError(''); }}
            style={{ border: 'none', background: '#1268e6', color: '#fff', borderRadius: 7, padding: '7px 14px', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}
          >
            + New Exception
          </button>
        )}
      </div>

      {error && (
        <div style={{ background: '#fdf2f2', border: '1px solid #f5c6c6', borderRadius: 7, padding: '8px 12px', marginBottom: 12, fontSize: 12, color: '#b32626' }}>{error}</div>
      )}

      {/* Create panel — two-step form → confirm (R4: gated behind ADMIN/CO) */}
      {canWriteException && showCreate && (
        <div style={{ border: '1px solid #b3d1f7', borderRadius: 10, padding: 14, marginBottom: 14, background: '#f0f6ff' }}>
          {createStep === 'form' ? (
            <>
              <div style={{ fontSize: 12, fontWeight: 700, color: '#162238', marginBottom: 10 }}>New Exception</div>
              {createError && <div style={{ background: '#fdf2f2', border: '1px solid #f5c6c6', borderRadius: 6, padding: '6px 10px', marginBottom: 8, fontSize: 11, color: '#b32626' }}>{createError}</div>}
              <label style={{ display: 'block', fontSize: 10, fontWeight: 600, color: '#4c5870', marginBottom: 8 }}>
                Category
                <select value={createForm.category} onChange={e => setCreateForm(f => ({ ...f, category: e.target.value }))} style={input}>
                  <option value="MISSING_DOCUMENT">Missing Document</option>
                  <option value="MISSING_EVIDENCE">Missing Evidence</option>
                  <option value="INFORMATION_REQUEST">Information Request</option>
                  <option value="COMPLIANCE_CONCERN">Compliance Concern</option>
                  <option value="OTHER">Other</option>
                </select>
              </label>
              <label style={{ display: 'block', fontSize: 10, fontWeight: 600, color: '#4c5870', marginBottom: 8 }}>
                Source Type
                <select value={createForm.source_type} onChange={e => setCreateForm(f => ({ ...f, source_type: e.target.value, source_reference_code: '' }))} style={input}>
                  <option value="MANUAL">Manual</option>
                  <option value="KYC_REQUIREMENT">KYC Requirement</option>
                  <option value="KYC_CONSISTENCY">KYC Consistency</option>
                </select>
              </label>
              {createForm.source_type !== 'MANUAL' && (
                <label style={{ display: 'block', fontSize: 10, fontWeight: 600, color: '#4c5870', marginBottom: 8 }}>
                  Source Reference Code *
                  <input value={createForm.source_reference_code} onChange={e => setCreateForm(f => ({ ...f, source_reference_code: e.target.value }))} placeholder="e.g. KYC_REQ_001" style={input} />
                </label>
              )}
              <label style={{ display: 'block', fontSize: 10, fontWeight: 600, color: '#4c5870', marginBottom: 8 }}>
                Subject *
                <input value={createForm.subject} onChange={e => setCreateForm(f => ({ ...f, subject: e.target.value }))} placeholder="Brief description" style={input} />
              </label>
              <label style={{ display: 'block', fontSize: 10, fontWeight: 600, color: '#4c5870', marginBottom: 10 }}>
                Details (optional)
                <textarea value={createForm.details} onChange={e => setCreateForm(f => ({ ...f, details: e.target.value }))} rows={2} style={{ ...input, resize: 'vertical' }} />
              </label>
              <div style={{ display: 'flex', gap: 8 }}>
                <button onClick={() => {
                  if (!createForm.subject.trim()) { setCreateError('Subject is required'); return; }
                  if (createForm.source_type !== 'MANUAL' && !createForm.source_reference_code.trim()) { setCreateError('Source reference code is required for KYC source types'); return; }
                  setCreateError(''); setCreateStep('confirm');
                }} style={btn('#1268e6')}>Review & Confirm →</button>
                <button onClick={() => setShowCreate(false)} style={btn('#eef2f7', '#4c5870')}>Cancel</button>
              </div>
            </>
          ) : (
            <>
              <div style={{ fontSize: 12, fontWeight: 700, color: '#a76300', marginBottom: 6 }}>⚠ Please confirm exception creation</div>
              {/* R3-8: Prospective acting role — CO > ADMIN precedence */}
              {actingRoleForWrite && (
                <div style={{ background: '#f0f7ff', border: '1px solid #b3d4f7', borderRadius: 6, padding: '6px 10px', marginBottom: 8, fontSize: 11, color: '#1268e6' }}>
                  This action will be recorded as <strong>{actingRoleForWrite.replace(/_/g, ' ')}</strong>.
                </div>
              )}
              <div style={{ fontSize: 11, color: '#657086', marginBottom: 12, lineHeight: 1.5 }}>
                This exception will be raised in your name. The subject and details are stored in the exception record and visible in the event timeline. Review the details below before confirming.
              </div>
              <div style={{ background: '#fff', border: '1px solid #d8dfeb', borderRadius: 8, padding: 12, marginBottom: 12 }}>
                <div style={{ fontSize: 10, color: '#657086' }}>Category</div>
                <div style={{ fontSize: 12, fontWeight: 600, color: '#162238', marginBottom: 6 }}>{createForm.category.replace(/_/g, ' ')}</div>
                <div style={{ fontSize: 10, color: '#657086' }}>Source</div>
                <div style={{ fontSize: 12, color: '#162238', marginBottom: 6 }}>
                  {createForm.source_type.replace(/_/g, ' ')}
                  {createForm.source_reference_code && ` · ${createForm.source_reference_code}`}
                </div>
                <div style={{ fontSize: 10, color: '#657086' }}>Subject</div>
                <div style={{ fontSize: 12, color: '#162238' }}>{createForm.subject}</div>
                {createForm.details && (
                  <>
                    <div style={{ fontSize: 10, color: '#657086', marginTop: 6 }}>Details</div>
                    <div style={{ fontSize: 12, color: '#162238' }}>{createForm.details}</div>
                  </>
                )}
              </div>
              {createError && <div style={{ background: '#fdf2f2', border: '1px solid #f5c6c6', borderRadius: 6, padding: '6px 10px', marginBottom: 8, fontSize: 11, color: '#b32626' }}>{createError}</div>}
              <div style={{ display: 'flex', gap: 8 }}>
                <button onClick={handleCreate} disabled={creating}
                  style={btn(creating ? '#b3cff7' : '#1268e6')}>
                  {creating ? 'Raising…' : 'Confirm — Raise Exception'}
                </button>
                <button onClick={() => setCreateStep('form')} style={btn('#eef2f7', '#4c5870')}>← Back</button>
              </div>
            </>
          )}
        </div>
      )}

      {/* Exception list */}
      {exceptions.length === 0 ? (
        <div style={{ ...card, textAlign: 'center', color: '#9aabb8', fontSize: 12, padding: 24 }}>No exceptions on this case.</div>
      ) : (
        exceptions.map(ex => (
          <div key={ex.id} style={{ ...card, borderLeft: `4px solid ${ex.status === 'OPEN' ? '#e6a800' : '#1e9f61'}` }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 6 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <span style={{ ...(statusStyle[ex.status] ?? { background: '#eef2f7', color: '#4c5870' }), borderRadius: 4, padding: '2px 7px', fontSize: 9, fontWeight: 700 }}>
                  {ex.status}
                </span>
                <span style={{ fontSize: 10, color: '#657086' }}>{ex.category.replace(/_/g, ' ')}</span>
                <span style={{ fontSize: 10, color: '#9aabb8' }}>· {ex.source_type.replace(/_/g, ' ')}{ex.source_reference_code ? ` · ${ex.source_reference_code}` : ''}</span>
              </div>
              <span style={{ fontSize: 10, color: '#9aabb8', flexShrink: 0 }}>
                {new Date(ex.raised_at).toLocaleDateString('en-HK')}
              </span>
            </div>
            {ex.raised_by && (
              <div style={{ fontSize: 10, color: '#657086', marginBottom: 6 }}>
                Raised by {ex.raised_by.full_name}
                {ex.raised_as_role && ` acting as ${ex.raised_as_role.replace(/_/g, ' ')}`}
                {ex.resolved_by ? ` · Resolved by ${ex.resolved_by.full_name}` : ''}
              </div>
            )}

            {/* Event timeline toggle */}
            <button
              onClick={() => setExpanded(expanded === ex.id ? null : ex.id)}
              style={{ border: 'none', background: 'none', color: '#1268e6', fontSize: 10, cursor: 'pointer', padding: 0, marginBottom: 8 }}
            >
              {expanded === ex.id ? '▲ Hide timeline' : `▼ Timeline (${ex.events?.length ?? 0})`}
            </button>

            {/* Event timeline ordered by seq_no */}
            {expanded === ex.id && (
              <div style={{ borderTop: '1px solid #eef1f5', paddingTop: 8, marginBottom: 8 }}>
                {(ex.events ?? []).length === 0 ? (
                  <div style={{ fontSize: 10, color: '#9aabb8' }}>No events recorded.</div>
                ) : (
                  (ex.events ?? []).map(ev => (
                    <div key={ev.id} style={{ display: 'flex', gap: 8, padding: '5px 0', borderBottom: '1px dashed #f0f2f6', alignItems: 'flex-start' }}>
                      <div style={{ width: 6, height: 6, borderRadius: '50%', background: eventTypeDot[ev.event_type] ?? '#657086', marginTop: 4, flexShrink: 0 }} />
                      <div style={{ flex: 1 }}>
                        <div style={{ fontSize: 10, fontWeight: 600, color: '#162238' }}>
                          {eventTypeLabel[ev.event_type] ?? ev.event_type}
                          {ev.acted_as_role && <span style={{ color: '#657086', fontWeight: 400 }}> · {ev.acted_as_role.replace(/_/g, ' ')}</span>}
                        </div>
                        {ev.actor && (
                          <div style={{ fontSize: 10, color: '#657086' }}>
                            {ev.actor.full_name} · {new Date(ev.event_at).toLocaleString('en-HK')}
                          </div>
                        )}
                        {/* R2-12: display event_text */}
                        {ev.event_text && (
                          <div style={{ fontSize: 11, color: '#4c5870', marginTop: 3, lineHeight: 1.4, borderLeft: '2px solid #e1e6ef', paddingLeft: 6, fontStyle: 'italic' }}>
                            {ev.event_text}
                          </div>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {/* Actions (R2-9: role-gated) */}
            {ex.status === 'OPEN' && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {canAddNote && (
                  <button onClick={() => { setNoteTarget({ id: ex.id, type: 'NOTE_ADDED' }); setNoteText(''); setNoteError(''); }} style={btn('#eef2f7', '#4c5870')}>
                    Add Note
                  </button>
                )}
                {canAddNote && (
                  <button onClick={() => { setNoteTarget({ id: ex.id, type: 'FOLLOW_UP_RECORDED' }); setNoteText(''); setNoteError(''); }} style={btn('#fff0d5', '#a76300')}>
                    Record Follow-Up
                  </button>
                )}
                {canWriteException && (
                  <button onClick={() => { setResolvingId(ex.id); setRationale(''); setResolveError(''); }} style={btn('#1e9f61')}>
                  Resolve
                </button>
                )}
              </div>
            )}
            {ex.status === 'RESOLVED' && (
              <div style={{ display: 'flex', gap: 6 }}>
                {canWriteException && (
                  <button onClick={() => { setReopeningId(ex.id); setReopenReason(''); setReopenError(''); }} style={btn('#eef2f7', '#4c5870')}>Reopen</button>
                )}
              </div>
            )}
          </div>
        ))
      )}

      {/* Note / Follow-up modal */}
      {noteTarget && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 999 }}>
          <div style={{ background: '#fff', borderRadius: 12, padding: 24, width: 420, maxWidth: '90vw', boxShadow: '0 8px 40px rgba(0,0,0,0.2)' }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: '#162238', marginBottom: 12 }}>
              {noteTarget.type === 'NOTE_ADDED' ? 'Add Note' : 'Record Follow-Up'}
            </div>
            {/* R3-8: Prospective acting role — CO > ADMIN > RM precedence */}
            {actingRoleForNote && (
              <div style={{ background: '#f0f7ff', border: '1px solid #b3d4f7', borderRadius: 6, padding: '6px 10px', marginBottom: 8, fontSize: 11, color: '#1268e6' }}>
                This action will be recorded as <strong>{actingRoleForNote.replace(/_/g, ' ')}</strong>.
              </div>
            )}
            <div style={{ fontSize: 11, color: '#657086', marginBottom: 10, lineHeight: 1.5 }}>
              {noteTarget.type === 'NOTE_ADDED'
                ? 'Add an internal compliance note. The text is recorded in the event timeline.'
                : 'Record a follow-up action. The text is recorded in the event timeline.'}
            </div>
            <label style={{ display: 'block', fontSize: 10, fontWeight: 600, color: '#4c5870', marginBottom: 8 }}>
              {noteTarget.type === 'NOTE_ADDED' ? 'Note *' : 'Follow-Up Description *'}
              <textarea
                value={noteText}
                onChange={e => setNoteText(e.target.value)}
                rows={4}
                placeholder={noteTarget.type === 'NOTE_ADDED' ? 'Enter compliance note…' : 'Describe follow-up action taken…'}
                style={{ ...input, resize: 'vertical', marginTop: 4 }}
              />
            </label>
            {noteError && <div style={{ background: '#fdf2f2', border: '1px solid #f5c6c6', borderRadius: 6, padding: '6px 10px', marginBottom: 8, fontSize: 11, color: '#b32626' }}>{noteError}</div>}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button onClick={() => { setNoteTarget(null); setNoteText(''); }} style={btn('#eef2f7', '#4c5870')}>Cancel</button>
              <button onClick={handleAddNote} disabled={addingNote} style={btn(addingNote ? '#b3cff7' : '#1268e6')}>
                {addingNote ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}


      {/* Reopen modal (R2-1: requires reopening_reason, SENSITIVE) */}
      {reopeningId && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 999 }}>
          <div style={{ background: '#fff', borderRadius: 12, padding: 24, width: 420, maxWidth: '90vw', boxShadow: '0 8px 40px rgba(0,0,0,0.2)' }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: '#162238', marginBottom: 12 }}>Reopen Exception</div>
            {/* R3-8: Prospective acting role — CO > ADMIN precedence */}
            {actingRoleForWrite && (
              <div style={{ background: '#f0f7ff', border: '1px solid #b3d4f7', borderRadius: 6, padding: '6px 10px', marginBottom: 8, fontSize: 11, color: '#1268e6' }}>
                This action will be recorded as <strong>{actingRoleForWrite.replace(/_/g, ' ')}</strong>.
              </div>
            )}
            <div style={{ fontSize: 11, color: '#657086', marginBottom: 10, lineHeight: 1.5 }}>
              Provide the reason for reopening. This is stored in the exception record and visible in the event timeline.
            </div>
            <label style={{ display: 'block', fontSize: 10, fontWeight: 600, color: '#4c5870', marginBottom: 8 }}>
              Reopening Reason *
              <textarea
                value={reopenReason}
                onChange={e => setReopenReason(e.target.value)}
                rows={4}
                placeholder="Explain why this exception is being reopened…"
                style={{ display: 'block', width: '100%', marginTop: 4, border: '1px solid #d8dfeb', borderRadius: 6, padding: '8px 10px', fontSize: 12, color: '#162238', boxSizing: 'border-box', resize: 'vertical' }}
              />
            </label>
            {reopenError && (
              <div style={{ background: '#fdf2f2', border: '1px solid #f5c6c6', borderRadius: 6, padding: '6px 10px', marginBottom: 8, fontSize: 11, color: '#b32626' }}>
                {reopenError}
              </div>
            )}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button onClick={() => { setReopeningId(null); setReopenReason(''); setReopenError(''); }} style={{ border: 'none', background: '#eef2f7', color: '#4c5870', borderRadius: 6, padding: '5px 12px', fontSize: 11, cursor: 'pointer', fontWeight: 500 }}>Cancel</button>
              <button onClick={handleReopenConfirm} disabled={reopening} style={{ border: 'none', background: reopening ? '#b3cff7' : '#e67a00', color: '#fff', borderRadius: 6, padding: '5px 12px', fontSize: 11, cursor: 'pointer', fontWeight: 700 }}>
                {reopening ? 'Saving…' : 'Confirm Reopen'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Resolve modal */}
      {resolvingId && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 999 }}>
          <div style={{ background: '#fff', borderRadius: 12, padding: 24, width: 420, maxWidth: '90vw', boxShadow: '0 8px 40px rgba(0,0,0,0.2)' }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: '#162238', marginBottom: 12 }}>Resolve Exception</div>
            {/* R3-8: Prospective acting role — CO > ADMIN precedence */}
            {actingRoleForWrite && (
              <div style={{ background: '#f0f7ff', border: '1px solid #b3d4f7', borderRadius: 6, padding: '6px 10px', marginBottom: 8, fontSize: 11, color: '#1268e6' }}>
                This action will be recorded as <strong>{actingRoleForWrite.replace(/_/g, ' ')}</strong>.
              </div>
            )}
            <div style={{ fontSize: 11, color: '#657086', marginBottom: 10, lineHeight: 1.5 }}>Provide the resolution rationale. This is stored in the exception record and visible in the event timeline.</div>
            <label style={{ display: 'block', fontSize: 10, fontWeight: 600, color: '#4c5870', marginBottom: 8 }}>
              Resolution Rationale *
              <textarea value={rationale} onChange={e => setRationale(e.target.value)} rows={4} placeholder="Explain how this exception was addressed…" style={{ ...input, resize: 'vertical', marginTop: 4 }} />
            </label>
            {resolveError && <div style={{ background: '#fdf2f2', border: '1px solid #f5c6c6', borderRadius: 6, padding: '6px 10px', marginBottom: 8, fontSize: 11, color: '#b32626' }}>{resolveError}</div>}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button onClick={() => { setResolvingId(null); setRationale(''); }} style={btn('#eef2f7', '#4c5870')}>Cancel</button>
              <button onClick={handleResolve} disabled={resolving} style={btn(resolving ? '#b3cff7' : '#1268e6')}>
                {resolving ? 'Saving…' : 'Confirm Resolution'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
