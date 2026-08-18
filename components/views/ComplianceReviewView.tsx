'use client';
/**
 * ComplianceReviewView — Phase 3E-2 (R2-3)
 *
 * Live compliance queue from /api/compliance-review.
 * Shows cases with OPEN exceptions and active holds.
 *
 * R2-3: Interface aligned exactly with API response fields:
 *   category, source_type, source_reference_code, raised_at
 *   (exception_type, source, created_at removed — do not exist on API response)
 *
 * SECURITY
 * ────────
 * No sensitive narrative content (exception subjects, hold reasons,
 * resolution rationale) is written to any log or displayed in error messages.
 */

import React, { useState, useEffect } from 'react';

interface CaseStub {
  id: string;
  case_number: string;
  client_name: string;
  client_type: string;
  status: string;
  assignee?: { id: string; full_name: string } | null;
}

/** Aligned with API response fields from GET /api/compliance-review */
interface OpenException {
  id: string;
  /** exception_type does not exist — use category */
  category: string;
  source_type: string;
  source_reference_code: string | null;
  status: string;
  raised_at: string;
  raised_as_role: string;
  case_id: string;
  cases: CaseStub;
}

interface ActiveHold {
  id: string;
  previous_status: string | null;
  placed_at: string;
  placed_as_role: string;
  case_id: string;
  placed_by?: { id: string; full_name: string; role: string } | null;
  cases: CaseStub;
}

interface ComplianceData {
  openExceptions: OpenException[];
  activeHolds: ActiveHold[];
  summary: {
    casesRequiringAttention: number;
    openExceptionCount: number;
    activeHoldCount: number;
  };
  actorRole: {
    primaryRole: string;
    effectiveRoles: string[];
    isRestrictedToAssigned: boolean;
  };
}

const caseStatusStyle: Record<string, { bg: string; color: string }> = {
  'Draft':              { bg: '#eef2f7',  color: '#4c5870' },
  'In Progress':        { bg: '#daeeff',  color: '#0a4da6' },
  'Compliance Review':  { bg: '#fff0d5',  color: '#a76300' },
  'Ready for Approval': { bg: '#e0f4fa',  color: '#0e6f8e' },
  'On Hold':            { bg: '#ffe8d5',  color: '#a05000' },
  'Approved':           { bg: '#dff4e8',  color: '#167641' },
  'Rejected':           { bg: '#fde2e2',  color: '#b32626' },
};

function StatusBadge({ status }: { status: string }) {
  const s = caseStatusStyle[status] ?? { bg: '#eef2f7', color: '#4c5870' };
  return (
    <span style={{ background: s.bg, color: s.color, borderRadius: 4, padding: '2px 7px', fontSize: 9, fontWeight: 700, whiteSpace: 'nowrap' }}>
      {status}
    </span>
  );
}

/** R2-3: API response contract test (runtime validation in development) */
function assertExceptionContract(ex: unknown): void {
  if (process.env.NODE_ENV !== 'production') {
    const e = ex as Record<string, unknown>;
    const required = ['id', 'category', 'source_type', 'raised_at', 'case_id', 'cases'];
    const missing = required.filter(k => !(k in e));
    const illegal = ['exception_type', 'source', 'created_at'].filter(k => k in e);
    if (missing.length > 0) console.warn('[ComplianceReviewView] exception missing fields:', missing);
    if (illegal.length > 0) console.warn('[ComplianceReviewView] exception has unexpected legacy fields:', illegal);
  }
}

export function ComplianceReviewView() {
  const [data, setData]       = useState<ComplianceData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError]     = useState('');
  const [tab, setTab]         = useState<'exceptions' | 'holds'>('exceptions');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/compliance-review');
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setError(d.error ?? 'Unable to load compliance queue');
        return;
      }
      const json = await res.json();
      // R2-3: validate API response contract
      (json.openExceptions ?? []).forEach(assertExceptionContract);
      setData(json);
    } catch {
      setError('Network error. Please refresh.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const card: React.CSSProperties = {
    border: '1px solid #e1e6ef', borderRadius: 10, padding: 14, marginBottom: 10, background: '#fff',
  };

  if (loading) {
    return <div style={{ padding: 20, color: '#657086', fontSize: 12 }}>Loading compliance queue…</div>;
  }
  if (error) {
    return (
      <div style={{ padding: 20 }}>
        <div style={{ background: '#fdf2f2', border: '1px solid #f5c6c6', borderRadius: 8, padding: '12px 14px', fontSize: 12, color: '#b32626', marginBottom: 12 }}>
          {error}
        </div>
        <button onClick={load} style={{ border: 'none', background: '#eef2f7', borderRadius: 6, padding: '7px 14px', fontSize: 11, cursor: 'pointer' }}>
          Retry
        </button>
      </div>
    );
  }
  if (!data) return null;

  const { openExceptions, activeHolds, summary, actorRole } = data;

  return (
    <div style={{ padding: 20 }}>
      {/* Header */}
      <div style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <div>
            <div style={{ fontSize: 16, fontWeight: 700, color: '#162238' }}>Compliance Review Queue</div>
            <div style={{ fontSize: 11, color: '#657086', marginTop: 2 }}>
              {summary.casesRequiringAttention} case{summary.casesRequiringAttention !== 1 ? 's' : ''} requiring attention
              {actorRole.isRestrictedToAssigned && ' · your assigned cases only'}
            </div>
          </div>
          <button onClick={load} style={{ border: '1px solid #d8dfeb', background: '#fff', borderRadius: 6, padding: '5px 10px', fontSize: 10, cursor: 'pointer', color: '#657086' }}>
            ↺ Refresh
          </button>
        </div>

        {/* Summary chips */}
        <div style={{ display: 'flex', gap: 10, marginTop: 12 }}>
          <div style={{ background: '#fff0d5', borderRadius: 8, padding: '8px 14px' }}>
            <div style={{ fontSize: 20, fontWeight: 700, color: '#a76300' }}>{summary.openExceptionCount}</div>
            <div style={{ fontSize: 10, color: '#a76300', fontWeight: 600 }}>Open Exceptions</div>
          </div>
          <div style={{ background: '#ffe8d5', borderRadius: 8, padding: '8px 14px' }}>
            <div style={{ fontSize: 20, fontWeight: 700, color: '#a05000' }}>{summary.activeHoldCount}</div>
            <div style={{ fontSize: 10, color: '#a05000', fontWeight: 600 }}>Active Holds</div>
          </div>
        </div>
      </div>

      {/* Tab bar */}
      <div style={{ display: 'flex', borderBottom: '1px solid #e1e6ef', marginBottom: 14, gap: 0 }}>
        {([
          { id: 'exceptions', label: `Exceptions (${summary.openExceptionCount})` },
          { id: 'holds',      label: `Holds (${summary.activeHoldCount})` },
        ] as const).map(t => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            style={{
              border: 'none', background: 'none', padding: '8px 14px', fontSize: 11, cursor: 'pointer',
              fontWeight: tab === t.id ? 700 : 400,
              color: tab === t.id ? '#1268e6' : '#657086',
              borderBottom: tab === t.id ? '2px solid #1268e6' : '2px solid transparent',
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Exceptions tab */}
      {tab === 'exceptions' && (
        <>
          {openExceptions.length === 0 ? (
            <div style={{ ...card, textAlign: 'center', color: '#9aabb8', fontSize: 12, padding: 24 }}>
              No open exceptions.
            </div>
          ) : (
            openExceptions.map(ex => {
              const caseData = ex.cases;
              return (
                <div key={ex.id} style={{ ...card, borderLeft: '4px solid #e6a800' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 8 }}>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <span style={{ background: '#fff0d5', color: '#a76300', borderRadius: 4, padding: '2px 7px', fontSize: 9, fontWeight: 700 }}>
                        EXCEPTION
                      </span>
                      {/* R2-3: use category (not exception_type) */}
                      <span style={{ fontSize: 10, color: '#657086', fontFamily: 'monospace' }}>
                        {ex.category.replace(/_/g, ' ')}
                      </span>
                      {ex.source_type && (
                        <span style={{ fontSize: 10, color: '#9aabb8' }}>
                          · {ex.source_type.replace(/_/g, ' ')}
                          {ex.source_reference_code ? ` · ${ex.source_reference_code}` : ''}
                        </span>
                      )}
                    </div>
                    {/* R2-3: use raised_at (not created_at) */}
                    <span style={{ fontSize: 10, color: '#9aabb8' }}>
                      {new Date(ex.raised_at).toLocaleDateString('en-HK')}
                    </span>
                  </div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: '#162238', marginBottom: 4 }}>
                    {caseData?.client_name ?? 'Unknown client'}
                  </div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
                    <span style={{ fontSize: 10, color: '#657086', fontFamily: 'monospace' }}>
                      {caseData?.case_number}
                    </span>
                    <StatusBadge status={caseData?.status ?? ''} />
                    {caseData?.assignee && (
                      <span style={{ fontSize: 10, color: '#657086' }}>
                        · {caseData.assignee.full_name}
                      </span>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <a
                      href={`/cases/${ex.case_id}`}
                      style={{ textDecoration: 'none', border: 'none', background: '#1268e6', color: '#fff', borderRadius: 7, padding: '7px 14px', fontWeight: 600, fontSize: 11, cursor: 'pointer', display: 'inline-block' }}
                    >
                      Open Case
                    </a>
                  </div>
                </div>
              );
            })
          )}
        </>
      )}

      {/* Holds tab */}
      {tab === 'holds' && (
        <>
          {activeHolds.length === 0 ? (
            <div style={{ ...card, textAlign: 'center', color: '#9aabb8', fontSize: 12, padding: 24 }}>
              No active holds.
            </div>
          ) : (
            activeHolds.map(hold => {
              const caseData = hold.cases;
              return (
                <div key={hold.id} style={{ ...card, borderLeft: '4px solid #e67a00' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 8 }}>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                      <span style={{ background: '#ffe8d5', color: '#a05000', borderRadius: 4, padding: '2px 7px', fontSize: 9, fontWeight: 700 }}>
                        ON HOLD
                      </span>
                      {hold.previous_status && (
                        <span style={{ fontSize: 10, color: '#9aabb8' }}>was: {hold.previous_status}</span>
                      )}
                    </div>
                    <span style={{ fontSize: 10, color: '#9aabb8' }}>
                      Placed {new Date(hold.placed_at).toLocaleDateString('en-HK')}
                    </span>
                  </div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: '#162238', marginBottom: 4 }}>
                    {caseData?.client_name ?? 'Unknown client'}
                  </div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
                    <span style={{ fontSize: 10, color: '#657086', fontFamily: 'monospace' }}>
                      {caseData?.case_number}
                    </span>
                    {caseData?.assignee && (
                      <span style={{ fontSize: 10, color: '#657086' }}>
                        · {caseData.assignee.full_name}
                      </span>
                    )}
                    {hold.placed_by && (
                      <span style={{ fontSize: 10, color: '#657086' }}>
                        · hold by {hold.placed_by.full_name} ({hold.placed_as_role.replace(/_/g, ' ')})
                      </span>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <a
                      href={`/cases/${hold.case_id}`}
                      style={{ textDecoration: 'none', border: 'none', background: '#1268e6', color: '#fff', borderRadius: 7, padding: '7px 14px', fontWeight: 600, fontSize: 11, cursor: 'pointer', display: 'inline-block' }}
                    >
                      Open Case
                    </a>
                  </div>
                </div>
              );
            })
          )}
        </>
      )}
    </div>
  );
}
