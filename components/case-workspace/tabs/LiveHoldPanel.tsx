'use client';
/**
 * LiveHoldPanel — Phase 3E-2 (R3)
 *
 * Displays the current hold state for a live case.
 *
 * Authorization (R3-6):
 *   ADMIN / COMPLIANCE_OFFICER (effective): Place Hold + Release Hold controls.
 *   RELATIONSHIP_MANAGER, RESPONSIBLE_OFFICER, VIEWER: read-only — no mutation buttons.
 *
 * Prospective acting-role display (R3-8):
 *   Before confirmation, shows the capacity the RPC will record (CO > ADMIN precedence).
 *   Role is derived server-side from effectiveRoles — never trust browser-supplied claims.
 *
 * Hold placement: fn_place_case_on_hold (ADMIN/CO effective role)
 *   - Required: hold_reason (SENSITIVE)
 *   - Optional: linked exception_id
 * Hold release: fn_release_case_hold (ADMIN/CO effective role)
 *   - Required: release_reason (SENSITIVE)
 *
 * hold_reason and release_reason are SENSITIVE — never echoed in logs or errors.
 */

import React, { useState, useEffect, useCallback } from 'react';

interface HoldRecord {
  id: string;
  previous_status: string;
  placed_at: string;
  placed_as_role: string;
  released_at: string | null;
  released_as_role: string | null;
  exception_id: string | null;
  placed_by?: { id: string; full_name: string; role: string } | null;
  released_by?: { id: string; full_name: string; role: string } | null;
}

interface HoldData {
  isOnHold: boolean;
  activeHold: HoldRecord | null;
  holds: HoldRecord[];
  caseStatus: string;
}

interface Props {
  caseId: string;
  /** Server-derived effective roles — if provided, avoids a separate /api/auth/me fetch. */
  effectiveRoles?: string[];
  onHoldStateChange?: () => void;
}

/** CO > ADMIN precedence for hold/release actions (matches fn_place_case_on_hold). */
const HOLD_PRECEDENCE = ['COMPLIANCE_OFFICER', 'ADMIN'] as const;

function deriveActingRole(roles: string[], precedence: readonly string[]): string | null {
  for (const r of precedence) {
    if (roles.includes(r)) return r;
  }
  return null;
}

function fmtRole(role: string): string {
  return role.replace(/_/g, ' ');
}

export function LiveHoldPanel({ caseId, effectiveRoles: rolesProp, onHoldStateChange }: Props) {
  const [data, setData]           = useState<HoldData | null>(null);
  const [loading, setLoading]     = useState(true);
  const [error, setError]         = useState('');

  // Role state — use prop if provided, otherwise fetch /api/auth/me
  const [effectiveRoles, setEffectiveRoles] = useState<string[]>(rolesProp ?? []);
  useEffect(() => {
    if (rolesProp !== undefined) { setEffectiveRoles(rolesProp); return; }
    fetch('/api/auth/me')
      .then(r => r.ok ? r.json() : null)
      .then(d => { if (d?.effectiveRoles) setEffectiveRoles(d.effectiveRoles); })
      .catch(() => {});
  }, [rolesProp]);

  // R3-6: Only ADMIN/CO may mutate holds. RM/RO/VIEWER are read-only.
  const canMutateHold = effectiveRoles.some(r => r === 'ADMIN' || r === 'COMPLIANCE_OFFICER');
  // R3-8: Prospective acting role shown before confirmation.
  const actingRole = deriveActingRole(effectiveRoles, HOLD_PRECEDENCE);

  // — Place hold form —
  const [showPlace, setShowPlace] = useState(false);
  const [holdReason, setHoldReason] = useState('');
  const [holdException, setHoldException] = useState('');
  const [placing, setPlacing]     = useState(false);
  const [placeError, setPlaceError] = useState('');

  // — Release hold form —
  const [showRelease, setShowRelease] = useState(false);
  const [releaseReason, setReleaseReason] = useState('');
  const [releasing, setReleasing] = useState(false);
  const [releaseError, setReleaseError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/cases/${caseId}/hold`);
      if (!res.ok) throw new Error();
      setData(await res.json());
    } catch {
      setError('Unable to load hold state.');
    } finally {
      setLoading(false);
    }
  }, [caseId]);

  useEffect(() => { load(); }, [load]);

  const handlePlace = async () => {
    if (!holdReason.trim()) { setPlaceError('Hold reason is required'); return; }
    setPlacing(true);
    setPlaceError('');
    try {
      const res = await fetch(`/api/cases/${caseId}/hold`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hold_reason:  holdReason,   // SENSITIVE
          exception_id: holdException.trim() || null,
        }),
      });
      const d = await res.json();
      if (!res.ok) { setPlaceError(d.error ?? 'Unable to place hold'); return; }
      setShowPlace(false);
      setHoldReason('');
      setHoldException('');
      await load();
      onHoldStateChange?.();
    } catch { setPlaceError('Network error. Please try again.'); }
    finally { setPlacing(false); }
  };

  const handleRelease = async () => {
    if (!releaseReason.trim()) { setReleaseError('Release reason is required'); return; }
    setReleasing(true);
    setReleaseError('');
    try {
      const res = await fetch(`/api/cases/${caseId}/hold/release`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ release_reason: releaseReason }),  // SENSITIVE
      });
      const d = await res.json();
      if (!res.ok) { setReleaseError(d.error ?? 'Unable to release hold'); return; }
      setShowRelease(false);
      setReleaseReason('');
      await load();
      onHoldStateChange?.();
    } catch { setReleaseError('Network error. Please try again.'); }
    finally { setReleasing(false); }
  };

  const input: React.CSSProperties = {
    display: 'block', width: '100%', marginTop: 4, border: '1px solid #d8dfeb',
    borderRadius: 6, padding: '8px 10px', fontSize: 12, color: '#162238', boxSizing: 'border-box',
  };
  const btn = (bg: string, color = '#fff'): React.CSSProperties => ({
    border: 'none', background: bg, color, borderRadius: 6, padding: '6px 12px',
    fontSize: 11, fontWeight: 600, cursor: 'pointer',
  });

  if (loading) return <div style={{ fontSize: 11, color: '#657086', padding: '8px 0' }}>Loading hold state…</div>;
  if (error)   return <div style={{ fontSize: 11, color: '#b32626', padding: '8px 0' }}>{error}</div>;
  if (!data)   return null;

  const { isOnHold, activeHold, holds } = data;
  const historicalHolds = holds.filter(h => h.released_at !== null);

  /** R3-8: Prospective role chip shown inside mutation forms. */
  const ProspectiveRoleBadge = () => actingRole ? (
    <div style={{ background: '#f0f7ff', border: '1px solid #b3d4f7', borderRadius: 6, padding: '6px 10px', marginBottom: 10, fontSize: 11, color: '#1268e6' }}>
      This action will be recorded as <strong>{fmtRole(actingRole)}</strong>.
    </div>
  ) : null;

  return (
    <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, padding: 14, marginBottom: 14, background: isOnHold ? '#fff9ef' : '#fff' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: isOnHold ? 10 : 0 }}>
        <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.06em', color: isOnHold ? '#a05000' : '#657086', fontWeight: 600 }}>
          Hold Status
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          {isOnHold ? (
            <span style={{ background: '#ffe8d5', color: '#a05000', borderRadius: 4, padding: '2px 8px', fontSize: 9, fontWeight: 700 }}>ON HOLD</span>
          ) : (
            <span style={{ fontSize: 11, color: '#657086' }}>Not on hold</span>
          )}
          {/* R3-6: Place on Hold button visible only for ADMIN/CO */}
          {canMutateHold && !isOnHold && !showPlace && (
            <button onClick={() => { setShowPlace(true); setPlaceError(''); }}
              style={{ border: 'none', background: 'transparent', color: '#1268e6', fontSize: 10, cursor: 'pointer', fontWeight: 600 }}>
              + Place on Hold
            </button>
          )}
        </div>
      </div>

      {/* Active hold details — always visible (read mode) */}
      {isOnHold && activeHold && (
        <div style={{ marginBottom: 10 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginBottom: 8 }}>
            <div>
              <div style={{ fontSize: 9, color: '#9aabb8', textTransform: 'uppercase' }}>Placed by</div>
              <div style={{ fontSize: 11, color: '#162238', fontWeight: 600 }}>
                {activeHold.placed_by?.full_name ?? '—'}
                {activeHold.placed_as_role && <span style={{ color: '#657086', fontWeight: 400 }}> · {activeHold.placed_as_role.replace(/_/g, ' ')}</span>}
              </div>
            </div>
            <div>
              <div style={{ fontSize: 9, color: '#9aabb8', textTransform: 'uppercase' }}>Placed at</div>
              <div style={{ fontSize: 11, color: '#162238' }}>{new Date(activeHold.placed_at).toLocaleString('en-HK')}</div>
            </div>
            <div>
              <div style={{ fontSize: 9, color: '#9aabb8', textTransform: 'uppercase' }}>Previous status</div>
              <div style={{ fontSize: 11, color: '#162238' }}>{activeHold.previous_status}</div>
            </div>
            {activeHold.exception_id && (
              <div>
                <div style={{ fontSize: 9, color: '#9aabb8', textTransform: 'uppercase' }}>Linked exception</div>
                <div style={{ fontSize: 11, color: '#162238', fontFamily: 'monospace' }}>{activeHold.exception_id.slice(0, 8)}…</div>
              </div>
            )}
          </div>
          <div style={{ background: '#fff4e5', border: '1px solid #f1d8a5', borderRadius: 7, padding: '8px 12px', marginBottom: 10, fontSize: 11, color: '#7a4900' }}>
            ⚠ Case is On Hold — workflow status transitions are unavailable. Use Release Hold below.
          </div>
          {/* R3-6: Release Hold button and form visible only for ADMIN/CO */}
          {canMutateHold && (
            !showRelease ? (
              <button onClick={() => { setShowRelease(true); setReleaseError(''); }}
                style={{ border: '1px solid #d8dfeb', background: '#fff', color: '#1268e6', borderRadius: 6, padding: '6px 12px', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}>
                Release Hold
              </button>
            ) : (
              <div style={{ background: '#fff', border: '1px solid #d8dfeb', borderRadius: 8, padding: 12, marginTop: 8 }}>
                <div style={{ fontSize: 11, fontWeight: 600, color: '#162238', marginBottom: 6 }}>Release Hold</div>
                {/* R3-8: Prospective acting role */}
                <ProspectiveRoleBadge />
                <label style={{ display: 'block', fontSize: 10, fontWeight: 600, color: '#4c5870', marginBottom: 8 }}>
                  Release Reason * (required)
                  <textarea value={releaseReason} onChange={e => setReleaseReason(e.target.value)} rows={3}
                    placeholder="Explain why the hold is being released…"
                    style={{ ...input, resize: 'vertical', marginTop: 4 }} />
                </label>
                {releaseError && <div style={{ fontSize: 11, color: '#b32626', marginBottom: 6 }}>{releaseError}</div>}
                <div style={{ display: 'flex', gap: 8 }}>
                  <button onClick={handleRelease} disabled={releasing} style={btn(releasing ? '#b3cff7' : '#1268e6')}>
                    {releasing ? 'Releasing…' : 'Confirm Release'}
                  </button>
                  <button onClick={() => { setShowRelease(false); setReleaseReason(''); }} style={btn('#eef2f7', '#4c5870')}>Cancel</button>
                </div>
              </div>
            )
          )}
        </div>
      )}

      {/* Place on Hold form — visible only for ADMIN/CO (R3-6) */}
      {canMutateHold && showPlace && !isOnHold && (
        <div style={{ marginTop: 10, background: '#fff4e5', border: '1px solid #f1d8a5', borderRadius: 8, padding: 12 }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: '#162238', marginBottom: 6 }}>Place on Hold</div>
          {/* R3-8: Prospective acting role */}
          <ProspectiveRoleBadge />
          <label style={{ display: 'block', fontSize: 10, fontWeight: 600, color: '#4c5870', marginBottom: 8 }}>
            Hold Reason * (required, not shown in audit trail)
            <textarea value={holdReason} onChange={e => setHoldReason(e.target.value)} rows={3}
              placeholder="State the reason for placing this case on hold…"
              style={{ ...input, resize: 'vertical', marginTop: 4 }} />
          </label>
          <label style={{ display: 'block', fontSize: 10, fontWeight: 600, color: '#4c5870', marginBottom: 10 }}>
            Link to Exception (optional — exception ID)
            <input value={holdException} onChange={e => setHoldException(e.target.value)}
              placeholder="UUID of related exception…" style={input} />
          </label>
          {placeError && <div style={{ fontSize: 11, color: '#b32626', marginBottom: 6 }}>{placeError}</div>}
          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={handlePlace} disabled={placing} style={btn(placing ? '#b3cff7' : '#a05000')}>
              {placing ? 'Placing…' : 'Place on Hold'}
            </button>
            <button onClick={() => { setShowPlace(false); setHoldReason(''); }} style={btn('#eef2f7', '#4c5870')}>Cancel</button>
          </div>
        </div>
      )}

      {/* Read-only notice for non-mutating roles */}
      {!canMutateHold && !isOnHold && (
        <div style={{ fontSize: 10, color: '#9aabb8', marginTop: 4, fontStyle: 'italic' }}>
          Hold management requires Compliance Officer or Admin role.
        </div>
      )}

      {/* Historical holds — always visible */}
      {historicalHolds.length > 0 && (
        <details style={{ marginTop: 10 }}>
          <summary style={{ fontSize: 10, color: '#9aabb8', cursor: 'pointer' }}>
            Hold history ({historicalHolds.length})
          </summary>
          <div style={{ marginTop: 6 }}>
            {historicalHolds.map(h => (
              <div key={h.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0', borderBottom: '1px dashed #f0f2f6', fontSize: 10, color: '#9aabb8' }}>
                <span>Placed {new Date(h.placed_at).toLocaleDateString('en-HK')} by {h.placed_by?.full_name ?? '—'}</span>
                <span>Released {h.released_at ? new Date(h.released_at).toLocaleDateString('en-HK') : '—'}</span>
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
