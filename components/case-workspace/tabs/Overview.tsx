'use client';
import React, { useState, useEffect, useCallback } from 'react';
import type { Case } from '@/types/database';
import { LiveHoldPanel } from './LiveHoldPanel';

// ── Shared types & styles ─────────────────────────────────────────────────────

type AssessmentType = 'Evidence' | 'Calculation' | 'Firm Rule' | 'Compliance Judgment';
type JudgmentStatus = 'Pending Review' | 'Accepted' | 'Rejected' | 'Escalated';

const typeStyle: Record<AssessmentType, { bg: string; color: string }> = {
  'Evidence':             { bg: '#daeeff', color: '#0a4da6' },
  'Calculation':          { bg: '#e0f4fa', color: '#0e6f8e' },
  'Firm Rule':            { bg: '#fff0d5', color: '#a76300' },
  'Compliance Judgment':  { bg: '#e9e4ff', color: '#5b44bd' },
};

const judgmentStatusStyle: Record<JudgmentStatus, React.CSSProperties> = {
  'Pending Review': { background: '#fff0d5', color: '#a76300' },
  'Accepted':       { background: '#dff4e8', color: '#167641' },
  'Rejected':       { background: '#fde2e2', color: '#b32626' },
  'Escalated':      { background: '#e9e4ff', color: '#5b44bd' },
};

function TypeBadge({ type }: { type: AssessmentType }) {
  const s = typeStyle[type];
  return (
    <span style={{ background: s.bg, color: s.color, borderRadius: 4, padding: '2px 7px', fontSize: 9, fontWeight: 700, whiteSpace: 'nowrap' }}>
      {type}
    </span>
  );
}

// ── Role helpers (R3-7 / R3-8) ────────────────────────────────────────────────

/**
 * Permitted workflow destinations by effective role (R3-7).
 * On Hold / Approved / Rejected never appear in the generic selector.
 * Matches fn_transition_case_workflow_status precedence exactly.
 */
const ALL_WORKFLOW_STATUSES = ['Draft', 'In Progress', 'Compliance Review', 'Ready for Approval'] as const;
const RM_WORKFLOW_STATUSES  = ['Draft', 'In Progress', 'Compliance Review'] as const;

/** CO > ADMIN > RM precedence (matches Migration 023 fn_transition_case_workflow_status). */
const WORKFLOW_PRECEDENCE = ['COMPLIANCE_OFFICER', 'ADMIN', 'RELATIONSHIP_MANAGER'] as const;

function deriveActingRole(roles: string[], precedence: readonly string[]): string | null {
  for (const r of precedence) {
    if (roles.includes(r)) return r;
  }
  return null;
}

function fmtRole(role: string): string {
  return role.replace(/_/g, ' ');
}

// ── Live DB overview ──────────────────────────────────────────────────────────

interface LiveOverviewProps {
  dbCase: Case;
  onCaseUpdated: (updated: Case) => void;
}

function LiveOverview({ dbCase, onCaseUpdated }: LiveOverviewProps) {
  const [editOpen, setEditOpen] = useState(false);
  const [editForm, setEditForm] = useState({
    client_name: dbCase.client_name,
    internal_note: dbCase.internal_note ?? '',
  });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [saved, setSaved] = useState(false);

  // ── Effective-role state (R3-7 / R3-8) ────────────────────────────────────
  const [effectiveRoles, setEffectiveRoles] = useState<string[]>([]);
  useEffect(() => {
    fetch('/api/auth/me')
      .then(r => r.ok ? r.json() : null)
      .then(d => { if (d?.effectiveRoles) setEffectiveRoles(d.effectiveRoles); })
      .catch(() => {});
  }, []);

  /**
   * R3-7: Who can trigger workflow transitions.
   *   ADMIN / CO / RM → may transition (different allowed destinations per role).
   *   RO / VIEWER     → workflow selector hidden.
   */
  const canTransitionWorkflow = effectiveRoles.some(
    r => r === 'ADMIN' || r === 'COMPLIANCE_OFFICER' || r === 'RELATIONSHIP_MANAGER'
  );

  /**
   * R3-7: Allowed workflow destinations filtered by effective role.
   *   ADMIN / CO: all four statuses.
   *   RM: Draft, In Progress, Compliance Review (NOT Ready for Approval).
   *   Matches fn_transition_case_workflow_status exact semantics.
   */
  const isRM = effectiveRoles.includes('RELATIONSHIP_MANAGER') &&
    !effectiveRoles.includes('ADMIN') &&
    !effectiveRoles.includes('COMPLIANCE_OFFICER');
  const allowedStatuses: readonly string[] = isRM ? RM_WORKFLOW_STATUSES : ALL_WORKFLOW_STATUSES;

  /** R3-8: Prospective acting role for workflow transitions. CO > ADMIN > RM. */
  const actingRoleForWorkflow = deriveActingRole(effectiveRoles, WORKFLOW_PRECEDENCE);

  /**
   * R4: Called by LiveHoldPanel after hold placement or release.
   * Re-fetches the authoritative case record so parent state and workflow
   * controls reflect the new status (e.g. "On Hold" ↔ previous status).
   * setShowWorkflow(false) fires via the isTerminalOrHold useEffect below.
   */
  const handleHoldStateChange = useCallback(async () => {
    try {
      const res = await fetch(`/api/cases/${dbCase.id}`);
      if (!res.ok) return;
      const payload = await res.json();
      if (payload.case) onCaseUpdated({ ...dbCase, ...payload.case });
    } catch { /* parent state will self-correct on next render */ }
  }, [dbCase, onCaseUpdated]);

  // Workflow-status section
  const [showWorkflow, setShowWorkflow] = useState(false);

  /**
   * R4: Terminal / hold statuses — generic workflow mutation is hidden.
   *   On Hold:  managed by the hold workflow (LiveHoldPanel).
   *   Approved / Rejected: terminal — no further generic transitions permitted.
   */
  const TERMINAL_STATUSES = ['On Hold', 'Approved', 'Rejected'] as const;
  const isTerminalOrHold = (TERMINAL_STATUSES as readonly string[]).includes(dbCase.status);

  // Close a stale workflow panel when the case moves to a terminal/hold state.
  useEffect(() => {
    if (isTerminalOrHold && showWorkflow) setShowWorkflow(false);
  }, [isTerminalOrHold, showWorkflow]);
  const [newStatus, setNewStatus] = useState<string>(dbCase.status);
  const [transitioning, setTransitioning] = useState(false);
  const [transitionError, setTransitionError] = useState('');
  const [transitioned, setTransitioned] = useState(false);

  const fund = (dbCase.funds as any);
  const assignee = (dbCase.assignee as any);
  const creator = (dbCase.creator as any);

  const subDisplay = dbCase.subscription_amount
    ? new Intl.NumberFormat('en-US').format(dbCase.subscription_amount) + ' ' + dbCase.subscription_currency
    : '—';

  // Detail edit (no status field)
  const handleSave = async () => {
    setSaving(true);
    setSaveError('');
    try {
      const res = await fetch(`/api/cases/${dbCase.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_name:  editForm.client_name,
          internal_note: editForm.internal_note || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSaveError(data.error ?? 'Unable to save changes. Please try again.');
        return;
      }
      const updatedCase: Case = { ...dbCase, ...data.case };
      onCaseUpdated(updatedCase);
      setEditForm({
        client_name:  updatedCase.client_name,
        internal_note: updatedCase.internal_note ?? '',
      });
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
      setEditOpen(false);
    } catch {
      setSaveError('Network error. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const handleTransition = async () => {
    if (!newStatus || newStatus === dbCase.status) {
      setTransitionError('Please select a different status');
      return;
    }
    setTransitioning(true);
    setTransitionError('');
    try {
      const res = await fetch(`/api/cases/${dbCase.id}/workflow-status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus }),
      });
      const data = await res.json();
      if (!res.ok) {
        setTransitionError(data.error ?? 'Unable to update status. Please try again.');
        return;
      }
      const updatedCase: Case = { ...dbCase, ...data.case };
      onCaseUpdated(updatedCase);
      setTransitioned(true);
      setTimeout(() => setTransitioned(false), 3000);
      setShowWorkflow(false);
    } catch {
      setTransitionError('Network error. Please try again.');
    } finally {
      setTransitioning(false);
    }
  };

  const inputStyle: React.CSSProperties = {
    display: 'block', width: '100%', marginTop: 4, border: '1px solid #d8dfeb',
    borderRadius: 6, padding: '8px 10px', fontSize: 12, color: '#162238',
    outline: 'none', boxSizing: 'border-box',
  };

  return (
    <div style={{ padding: 16 }}>
      {saved && (
        <div style={{ background: '#dff4e8', border: '1px solid #9de2be', borderRadius: 7, padding: '8px 12px', marginBottom: 12, fontSize: 12, color: '#167641' }}>
          ✓ Changes saved successfully
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 14 }}>
        {/* Onboarding Progress */}
        <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, padding: 14 }}>
          <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#657086', fontWeight: 600, marginBottom: 12 }}>
            Onboarding Progress
          </div>
          {[
            { label: 'Client Type', value: dbCase.client_type, style: { color: '#1e9f61' } },
            { label: 'Case Created', value: '✓ Completed', style: { color: '#1e9f61' } },
            { label: 'Documents', value: 'Not Started', style: { color: '#9aabb8' } },
            { label: 'Identity / KYC', value: 'Not Assessed', style: { color: '#9aabb8' } },
            { label: 'PI Assessment', value: 'Not Assessed', style: { color: '#9aabb8' } },
            { label: 'AML Assessment', value: 'Not Assessed', style: { color: '#9aabb8' } },
            { label: 'Form Completion', value: 'Not Started', style: { color: '#9aabb8' } },
          ].map((row) => (
            <div key={row.label} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px dashed #eef1f5' }}>
              <span style={{ color: '#657086', fontSize: 11 }}>{row.label}</span>
              <strong style={{ fontSize: 11, ...row.style }}>{row.value}</strong>
            </div>
          ))}
        </div>

        {/* Case Information */}
        <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, padding: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#657086', fontWeight: 600 }}>
              Case Information
            </div>
            <button
              onClick={() => setEditOpen(!editOpen)}
              style={{ border: 'none', background: editOpen ? '#eef2f7' : 'transparent', color: '#1268e6', borderRadius: 5, padding: '3px 8px', fontSize: 10, cursor: 'pointer', fontWeight: 600 }}
            >
              {editOpen ? 'Cancel' : '✎ Edit'}
            </button>
          </div>

          {editOpen ? (
            <div>
              {saveError && (
                <div style={{ background: '#fdf2f2', border: '1px solid #f5c6c6', borderRadius: 6, padding: '8px 10px', marginBottom: 10, fontSize: 11, color: '#b32626' }}>
                  ⚠ {saveError}
                </div>
              )}
              <label style={{ display: 'block', fontSize: 10, fontWeight: 600, color: '#4c5870', marginBottom: 10 }}>
                Client Name
                <input value={editForm.client_name} onChange={e => setEditForm(f => ({ ...f, client_name: e.target.value }))} style={inputStyle} />
              </label>
              <label style={{ display: 'block', fontSize: 10, fontWeight: 600, color: '#4c5870', marginBottom: 10 }}>
                Internal Note
                <textarea value={editForm.internal_note} onChange={e => setEditForm(f => ({ ...f, internal_note: e.target.value }))} rows={3} style={{ ...inputStyle, resize: 'vertical' }} />
              </label>
              <div style={{ fontSize: 10, color: '#9aabb8', marginBottom: 10, fontStyle: 'italic' }}>
                Status changes use the Workflow Status panel below.
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                <button onClick={handleSave} disabled={saving} style={{ border: 'none', background: saving ? '#b3cff7' : '#1268e6', color: '#fff', borderRadius: 6, padding: '7px 14px', fontSize: 11, fontWeight: 600, cursor: saving ? 'default' : 'pointer' }}>
                  {saving ? 'Saving…' : 'Save Changes'}
                </button>
              </div>
            </div>
          ) : (
            [
              { label: 'Case Number', value: dbCase.case_number },
              { label: 'Client Name', value: dbCase.client_name },
              { label: 'Client Type', value: dbCase.client_type },
              { label: 'Fund', value: fund?.name ?? '—' },
              { label: 'Subscription', value: subDisplay },
              { label: 'Status', value: dbCase.status },
              { label: 'Assigned To', value: assignee?.full_name ?? 'Unassigned' },
              { label: 'Created By', value: creator?.full_name ?? '—' },
              { label: 'Created', value: new Date(dbCase.created_at).toLocaleDateString('en-HK') },
              { label: 'Updated', value: new Date(dbCase.updated_at).toLocaleDateString('en-HK') },
            ].map((row) => (
              <div key={row.label} style={{ display: 'flex', justifyContent: 'space-between', padding: '5px 0', borderBottom: '1px dashed #eef1f5' }}>
                <span style={{ color: '#657086', fontSize: 11 }}>{row.label}</span>
                <strong style={{ fontSize: 11, color: '#162238' }}>{row.value}</strong>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Internal note display */}
      {dbCase.internal_note && !editOpen && (
        <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, padding: 14, marginBottom: 14 }}>
          <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#657086', fontWeight: 600, marginBottom: 8 }}>
            Internal Note
          </div>
          <div style={{ fontSize: 12, color: '#162238', lineHeight: 1.5 }}>{dbCase.internal_note}</div>
        </div>
      )}

      {/* Workflow Status panel (R3-7: role-filtered destinations, R3-8: prospective role) */}
      {transitioned && (
        <div style={{ background: '#dff4e8', border: '1px solid #9de2be', borderRadius: 7, padding: '8px 12px', marginBottom: 12, fontSize: 12, color: '#167641' }}>
          ✓ Status updated successfully
        </div>
      )}
      <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, padding: 14, marginBottom: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: showWorkflow ? 12 : 0 }}>
          <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#657086', fontWeight: 600 }}>
            Workflow Status
          </div>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <span style={{ fontSize: 11, color: '#162238', fontWeight: 600 }}>{dbCase.status}</span>
            {/* R3-7: Change button only for ADMIN / CO / RM */}
            {/* R4: Hidden when current status is On Hold / Approved / Rejected */}
            {canTransitionWorkflow && !isTerminalOrHold && (
              <button
                onClick={() => { setShowWorkflow(v => !v); setNewStatus(dbCase.status); setTransitionError(''); }}
                style={{ border: 'none', background: showWorkflow ? '#eef2f7' : 'transparent', color: '#1268e6', borderRadius: 5, padding: '3px 8px', fontSize: 10, cursor: 'pointer', fontWeight: 600 }}
              >
                {showWorkflow ? 'Cancel' : '⇄ Change'}
              </button>
            )}
            {/* R4: Explanatory note when status is terminal or on hold */}
            {isTerminalOrHold && (
              <span style={{ fontSize: 10, color: '#9aabb8', fontStyle: 'italic' }}>
                {dbCase.status === 'On Hold' ? 'Release hold to transition' : 'Terminal — no further transitions'}
              </span>
            )}
          </div>
        </div>
        {showWorkflow && (
          <div>
            <div style={{ fontSize: 10, color: '#9aabb8', marginBottom: 8, lineHeight: 1.5 }}>
              Select a new workflow status. On Hold is managed by the hold workflow below. Approved and Rejected require the RO decision workflow.
            </div>
            {/* R3-8: Prospective acting role */}
            {actingRoleForWorkflow && (
              <div style={{ background: '#f0f7ff', border: '1px solid #b3d4f7', borderRadius: 6, padding: '6px 10px', marginBottom: 8, fontSize: 11, color: '#1268e6' }}>
                This action will be recorded as <strong>{fmtRole(actingRoleForWorkflow)}</strong>.
              </div>
            )}
            {/* R3-7: allowedStatuses filtered by effective role */}
            <select
              value={newStatus}
              onChange={e => setNewStatus(e.target.value)}
              style={{ display: 'block', width: '100%', marginBottom: 8, border: '1px solid #d8dfeb', borderRadius: 6, padding: '8px 10px', fontSize: 12, color: '#162238' }}
            >
              {allowedStatuses.map(s => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
            {isRM && (
              <div style={{ fontSize: 10, color: '#9aabb8', marginBottom: 8, fontStyle: 'italic' }}>
                Ready for Approval is not available in the Relationship Manager role.
              </div>
            )}
            {transitionError && (
              <div style={{ background: '#fdf2f2', border: '1px solid #f5c6c6', borderRadius: 6, padding: '6px 10px', marginBottom: 8, fontSize: 11, color: '#b32626' }}>
                ⚠ {transitionError}
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                onClick={handleTransition}
                disabled={transitioning || newStatus === dbCase.status}
                style={{ border: 'none', background: transitioning ? '#b3cff7' : '#1268e6', color: '#fff', borderRadius: 6, padding: '7px 14px', fontSize: 11, fontWeight: 600, cursor: transitioning ? 'default' : 'pointer', opacity: newStatus === dbCase.status ? 0.5 : 1 }}
              >
                {transitioning ? 'Updating…' : 'Apply Status Change'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Hold Status — passes effectiveRoles to avoid double-fetch.
          R4: onHoldStateChange re-fetches the authoritative case and updates parent state. */}
      <LiveHoldPanel
        caseId={dbCase.id}
        effectiveRoles={effectiveRoles}
        onHoldStateChange={handleHoldStateChange}
      />

      {/* Assessment placeholder */}
      <div style={{ border: '1px dashed #d8dfeb', borderRadius: 8, padding: 16, textAlign: 'center', background: '#f9fbff' }}>
        <div style={{ fontSize: 12, fontWeight: 600, color: '#162238', marginBottom: 6 }}>
          Assessment Summary
        </div>
        <div style={{ fontSize: 11, color: '#9aabb8', lineHeight: 1.5 }}>
          Full assessment summary will be available once documents have been submitted and<br />
          PI, AML, and Risk assessments have been completed for this case.
        </div>
      </div>
    </div>
  );
}

// ── V0 demo overview (unchanged) ──────────────────────────────────────────────

interface JudgmentItem {
  id: string; label: string; aiSuggestion: string; status: JudgmentStatus;
}

function V0Overview() {
  const [sowStatus, setSowStatus] = useState<JudgmentStatus>('Pending Review');
  const [showComment, setShowComment] = useState(false);
  const [comment, setComment] = useState('');

  return (
    <div style={{ padding: 16 }}>
      {/* Top 3-column grid */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1.2fr', gap: 12, marginBottom: 14 }}>
        {/* Onboarding Progress */}
        <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, padding: 14 }}>
          <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#657086', fontWeight: 600, marginBottom: 12 }}>Onboarding Progress</div>
          {[
            { label: 'Client Type', value: 'Corporate', style: {} },
            { label: 'Documents', value: '✓ 14 / 14', style: { color: '#1e9f61' } },
            { label: 'Identity / KYC', value: 'Passed', style: { color: '#1e9f61' } },
            { label: 'Address Proof', value: 'Valid · 34 days', style: { color: '#1e9f61' } },
            { label: 'PI Assessment', value: 'Passed', style: { color: '#1e9f61' } },
            { label: 'Risk Profile', value: 'N/A', style: { color: '#657086' } },
            { label: 'AML Assessment', value: 'Medium · 2 items', style: { color: '#e49a15' } },
            { label: 'Form Completion', value: '96%', style: { color: '#e49a15' } },
          ].map((row) => (
            <div key={row.label} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px dashed #eef1f5' }}>
              <span style={{ color: '#657086', fontSize: 11 }}>{row.label}</span>
              <strong style={{ fontSize: 11, ...row.style }}>{row.value}</strong>
            </div>
          ))}
        </div>

        {/* Key Information */}
        <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, padding: 14 }}>
          <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#657086', fontWeight: 600, marginBottom: 12 }}>Key Information</div>
          {[
            { label: 'Entity Type', value: 'Private Limited Company' },
            { label: 'Incorporation', value: 'Hong Kong' },
            { label: 'Business Nature', value: 'Investment Holding' },
            { label: 'UBOs', value: '2 Individuals' },
            { label: 'Decision Maker', value: 'Mr. David Chan' },
            { label: 'Source of Funds', value: 'Internal Cash / Dividends' },
            { label: 'Relationship Manager', value: 'Rachel Ng' },
            { label: 'Fund', value: 'Silicon Alpha Global Fund' },
            { label: 'Subscription', value: 'USD 5,000,000' },
          ].map((row) => (
            <div key={row.label} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px dashed #eef1f5' }}>
              <span style={{ color: '#657086', fontSize: 11 }}>{row.label}</span>
              <strong style={{ fontSize: 11, color: '#162238' }}>{row.value}</strong>
            </div>
          ))}
        </div>

        {/* Assessment Summary */}
        <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, padding: 14 }}>
          <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#657086', fontWeight: 600, marginBottom: 12 }}>Assessment Summary</div>
          {[
            { label: 'Client Identification', result: 'Passed', type: 'Evidence' as AssessmentType },
            { label: 'Address Verification', result: 'Passed · 34 days', type: 'Evidence' as AssessmentType },
            { label: 'PI Route', result: 'Route A — HKD 8M+', type: 'Calculation' as AssessmentType },
            { label: 'AML Score', result: '23 — MEDIUM', type: 'Calculation' as AssessmentType },
            { label: 'Sanctions / PEP', result: 'Clear', type: 'Firm Rule' as AssessmentType },
            { label: 'AML Section F Q16', result: 'NO (Firm Rule)', type: 'Firm Rule' as AssessmentType },
            { label: 'Source of Wealth', result: 'Pending Evidence', type: 'Compliance Judgment' as AssessmentType },
          ].map((row) => (
            <div key={row.label} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 0', borderBottom: '1px dashed #eef1f5', gap: 4 }}>
              <span style={{ color: '#657086', fontSize: 11, flex: 1 }}>{row.label}</span>
              <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                <TypeBadge type={row.type} />
                <strong style={{ fontSize: 11, color: '#162238' }}>{row.result}</strong>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Compliance Judgment — SOW */}
      <div style={{ border: '1px solid #d4c9f8', borderRadius: 8, padding: 14, background: '#faf9ff', marginBottom: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, color: '#162238' }}>Compliance Judgment — Source of Wealth</div>
            <div style={{ fontSize: 11, color: '#657086', marginTop: 2 }}>AI Suggestion: Accept — Internal cash & dividends consistent with business profile</div>
          </div>
          <span style={{ ...judgmentStatusStyle[sowStatus], borderRadius: 6, padding: '4px 10px', fontSize: 11, fontWeight: 700 }}>
            {sowStatus}
          </span>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          {(['Accepted', 'Rejected', 'Escalated'] as JudgmentStatus[]).map((s) => (
            <button
              key={s}
              onClick={() => { setSowStatus(s); setShowComment(true); }}
              style={{
                border: `1px solid ${sowStatus === s ? '#1268e6' : '#d8dfeb'}`,
                background: sowStatus === s ? '#1268e6' : '#fff',
                color: sowStatus === s ? '#fff' : '#162238',
                borderRadius: 6, padding: '6px 14px', fontSize: 11, fontWeight: 600, cursor: 'pointer',
              }}
            >
              {s}
            </button>
          ))}
          <button
            onClick={() => setShowComment(!showComment)}
            style={{ border: '1px solid #d8dfeb', background: '#fff', color: '#657086', borderRadius: 6, padding: '6px 14px', fontSize: 11, cursor: 'pointer' }}
          >
            Add Comment
          </button>
        </div>
        {showComment && (
          <textarea
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Add compliance judgment rationale…"
            rows={3}
            style={{ display: 'block', width: '100%', marginTop: 10, border: '1px solid #d8dfeb', borderRadius: 6, padding: '8px 10px', fontSize: 12, color: '#162238', outline: 'none', resize: 'vertical', boxSizing: 'border-box' }}
          />
        )}
      </div>
    </div>
  );
}

// ── Public export ─────────────────────────────────────────────────────────────

interface OverviewTabProps {
  dbCase?: Case;
  onCaseUpdated?: (updated: Case) => void;
}

export function OverviewTab({ dbCase, onCaseUpdated }: OverviewTabProps = {}) {
  if (dbCase && onCaseUpdated) return <LiveOverview dbCase={dbCase} onCaseUpdated={onCaseUpdated} />;
  return <V0Overview />;
}
