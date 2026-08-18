'use client';
/**
 * LiveAMLReadinessTab — Phase 3E-2 (R1)
 *
 * Read-only minimum AML readiness display for ADMIN, CO, and RO users.
 * Calls GET /api/cases/[id]/aml-readiness which delegates to fn_get_aml_phase3d3_readiness.
 *
 * SECURITY
 * ────────
 * • Read-only: no final-decision submission (RO decision write UI deferred).
 * • Non-sensitive readiness fields only.
 * • Sensitive AML remarks / SOW details are not displayed here.
 */

import React, { useState, useEffect, useCallback } from 'react';

interface AMLReadiness {
  ready?: boolean;
  reason?: string;
  caseId: string;
  assessmentId: string | null;
  caseStatus: string;
  readiness: Record<string, unknown> | null;
}

interface Props { caseId: string; }

function ReadinessField({ label, value, ok }: { label: string; value: string; ok?: boolean | null }) {
  const color = ok === true ? '#167641' : ok === false ? '#b32626' : '#657086';
  const bg    = ok === true ? '#dff4e8' : ok === false ? '#fde2e2' : '#f5f7fb';
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '5px 0', borderBottom: '1px dashed #eef1f5', alignItems: 'center' }}>
      <span style={{ color: '#657086', fontSize: 11 }}>{label}</span>
      <span style={{ background: bg, color, borderRadius: 4, padding: '2px 8px', fontSize: 10, fontWeight: 600 }}>{value}</span>
    </div>
  );
}

export function LiveAMLReadinessTab({ caseId }: Props) {
  const [data, setData]       = useState<AMLReadiness | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError]     = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/cases/${caseId}/aml-readiness`);
      if (res.status === 403) {
        setError('You do not have permission to view AML readiness.');
        return;
      }
      if (!res.ok) throw new Error();
      setData(await res.json());
    } catch {
      setError('Unable to load AML readiness.');
    } finally {
      setLoading(false);
    }
  }, [caseId]);

  useEffect(() => { load(); }, [load]);

  if (loading) return <div style={{ padding: 20, color: '#657086', fontSize: 12 }}>Loading AML readiness…</div>;
  if (error)   return (
    <div style={{ padding: 20 }}>
      <div style={{ background: '#fdf2f2', border: '1px solid #f5c6c6', borderRadius: 8, padding: '12px 14px', fontSize: 12, color: '#b32626' }}>{error}</div>
    </div>
  );
  if (!data) return null;

  const r = data.readiness as any;

  return (
    <div style={{ padding: 16 }}>
      <div style={{ marginBottom: 14 }}>
        <div style={{ fontSize: 14, fontWeight: 700, color: '#162238' }}>AML Readiness</div>
        <div style={{ fontSize: 11, color: '#657086', marginTop: 2 }}>
          Read-only summary · RO final decision deferred to a later phase
        </div>
      </div>

      {!data.assessmentId || !r ? (
        <div style={{ border: '1px dashed #d8dfeb', borderRadius: 8, padding: 20, textAlign: 'center', background: '#f9fbff' }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: '#162238', marginBottom: 6 }}>No Current AML Assessment</div>
          <div style={{ fontSize: 11, color: '#9aabb8', lineHeight: 1.5 }}>
            No current AML assessment exists for this case.<br />
            Complete the AML assessment before the RO can review readiness.
          </div>
        </div>
      ) : (
        <div>
          {/* Overall readiness indicator */}
          <div style={{
            border: `1px solid ${data.ready ? '#9de2be' : '#f5c6c6'}`,
            background: data.ready ? '#dff4e8' : '#fdf2f2',
            borderRadius: 10, padding: '12px 16px', marginBottom: 14,
            display: 'flex', alignItems: 'center', gap: 12,
          }}>
            <div style={{ fontSize: 22 }}>{data.ready ? '✓' : '✗'}</div>
            <div>
              <div style={{ fontSize: 13, fontWeight: 700, color: data.ready ? '#167641' : '#b32626' }}>
                {data.ready ? 'Ready for RO Review' : 'Not Ready for RO Review'}
              </div>
              {data.reason && (
                <div style={{ fontSize: 11, color: '#657086', marginTop: 2 }}>{data.reason}</div>
              )}
            </div>
          </div>

          {/* Readiness detail fields */}
          <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, padding: 14, marginBottom: 14 }}>
            <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#657086', fontWeight: 600, marginBottom: 8 }}>
              Readiness Checklist
            </div>
            {r.has_finalized_questionnaire != null && (
              <ReadinessField label="AML Questionnaire" value={r.has_finalized_questionnaire ? 'Completed' : 'Incomplete'} ok={r.has_finalized_questionnaire} />
            )}
            {r.has_current_screening != null && (
              <ReadinessField label="Screening" value={r.has_current_screening ? 'Done' : 'Pending'} ok={r.has_current_screening} />
            )}
            {r.unresolved_match_count != null && (
              <ReadinessField label="Unresolved Screening Matches" value={String(r.unresolved_match_count)} ok={r.unresolved_match_count === 0} />
            )}
            {r.has_risk_determination != null && (
              <ReadinessField label="Risk Determination" value={r.has_risk_determination ? 'Present' : 'Missing'} ok={r.has_risk_determination} />
            )}
            {r.has_current_approval != null && (
              <ReadinessField label="Prior RO Approval" value={r.has_current_approval ? 'Exists' : 'None'} ok={null} />
            )}
            {r.open_exception_count != null && (
              <ReadinessField label="Open Exceptions" value={String(r.open_exception_count)} ok={r.open_exception_count === 0} />
            )}
          </div>

          {/* Assessment metadata */}
          <div style={{ fontSize: 10, color: '#9aabb8' }}>
            Assessment ID: <span style={{ fontFamily: 'monospace' }}>{data.assessmentId}</span><br />
            Case status: {data.caseStatus}
          </div>

          {/* RO decision placeholder */}
          <div style={{ border: '1px dashed #d8dfeb', borderRadius: 8, padding: 14, marginTop: 14, background: '#f9fbff', textAlign: 'center' }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: '#162238', marginBottom: 4 }}>RO Final Decision</div>
            <div style={{ fontSize: 11, color: '#9aabb8', lineHeight: 1.5 }}>
              RO final-decision submission is deferred to a later phase.<br />
              No approval or rejection can be submitted from this screen.
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
