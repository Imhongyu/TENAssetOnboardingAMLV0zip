'use client';
import React, { useEffect, useState } from 'react';
import type { SecurityEvent } from '@/types/database';

function formatTs(iso: string) {
  try {
    return new Date(iso).toLocaleString('en-HK', {
      day: '2-digit', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
    });
  } catch {
    return iso;
  }
}

const EVENT_COLORS: Record<string, { bg: string; color: string }> = {
  LOGIN_SUCCESS:      { bg: '#dff4e8', color: '#167641' },
  LOGIN_FAILURE:      { bg: '#fde2e2', color: '#b32626' },
  LOGOUT:             { bg: '#f5f7fb', color: '#4c5870' },
  MFA_ENROLLED:       { bg: '#dff4e8', color: '#167641' },
  MFA_VERIFIED:       { bg: '#dff4e8', color: '#167641' },
  MFA_FAILURE:        { bg: '#fde2e2', color: '#b32626' },
  CASE_VIEWED:        { bg: '#e0f4fa', color: '#0e6f8e' },
  PERMISSION_DENIED:  { bg: '#fff0d5', color: '#a76300' },
  SESSION_EXPIRED:    { bg: '#fff0d5', color: '#a76300' },
};

function getEventColor(type: string) {
  return EVENT_COLORS[type] ?? { bg: '#f5f7fb', color: '#4c5870' };
}

export function SecurityAuditView() {
  const [events, setEvents] = useState<SecurityEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('all');

  useEffect(() => {
    fetch('/api/admin/security-events')
      .then((r) => r.json())
      .then((d) => {
        if (d.error) {
          setError(d.error);
        } else {
          setEvents(d.events ?? []);
        }
      })
      .catch(() => setError('Unable to load security events.'))
      .finally(() => setLoading(false));
  }, []);

  const filtered = filter === 'all' ? events : events.filter(e => e.event_type === filter);
  const eventTypes = [...new Set(events.map(e => e.event_type))].sort();

  return (
    <div style={{ padding: 20 }}>
      <div style={{ background: '#fff', border: '1px solid #e1e6ef', borderRadius: 10, boxShadow: '0 1px 3px rgba(20,35,60,0.04)' }}>

        {/* Header */}
        <div style={{ padding: '14px 16px', borderBottom: '1px solid #e1e6ef', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div style={{ fontSize: 14, fontWeight: 700, color: '#162238' }}>Security Audit Log</div>
            <div style={{ fontSize: 11, color: '#657086', marginTop: 2 }}>
              Login, MFA, access and security events · ADMIN only · Immutable · {events.length} total
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <select
              value={filter}
              onChange={e => setFilter(e.target.value)}
              style={{ border: '1px solid #d8dfeb', borderRadius: 6, padding: '7px 10px', fontSize: 11, background: '#fff', color: '#162238' }}
            >
              <option value="all">All Events</option>
              {eventTypes.map(t => (
                <option key={t} value={t}>{t.replace(/_/g, ' ')}</option>
              ))}
            </select>
            <div style={{
              background: '#fde2e2', color: '#b32626', borderRadius: 6,
              padding: '5px 10px', fontSize: 10, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 5,
            }}>
              🔒 ADMIN ACCESS ONLY
            </div>
          </div>
        </div>

        {/* Column headings */}
        {!loading && !error && filtered.length > 0 && (
          <div style={{
            display: 'grid',
            gridTemplateColumns: '150px 130px 120px 120px 130px 40px',
            gap: 8,
            padding: '8px 16px 6px',
            borderBottom: '1px solid #f0f3f8',
            fontSize: 9,
            fontWeight: 700,
            color: '#9aabb8',
            textTransform: 'uppercase',
            letterSpacing: '0.06em',
          }}>
            <span>Timestamp</span>
            <span>User</span>
            <span>Event Type</span>
            <span>Resource</span>
            <span>Case</span>
            <span>OK?</span>
          </div>
        )}

        <div style={{ padding: '4px 0' }}>
          {loading && (
            <div style={{ textAlign: 'center', padding: 32, color: '#657086', fontSize: 12 }}>
              Loading security events…
            </div>
          )}

          {error && (
            <div style={{ margin: 16, background: '#fdf2f2', border: '1px solid #f5c6c6', borderRadius: 7, padding: '12px 14px', fontSize: 12, color: '#b32626' }}>
              ⚠ {error}
            </div>
          )}

          {!loading && !error && filtered.length === 0 && (
            <div style={{ textAlign: 'center', padding: 32, color: '#9aabb8', fontSize: 12 }}>
              No security events recorded yet.
            </div>
          )}

          {filtered.map((ev) => {
            const ec = getEventColor(ev.event_type);
            const actor = (ev.profiles as any)?.full_name ?? '—';

            // Case number: prefer the joined cases relation, fall back to metadata
            const caseNumber =
              (ev as any).cases?.case_number ??
              (ev.metadata as any)?.case_number ??
              null;

            const resourceLabel = ev.resource_type
              ? ev.resource_type.toUpperCase()
              : null;

            return (
              <div
                key={ev.id}
                style={{
                  display: 'grid',
                  gridTemplateColumns: '150px 130px 120px 120px 130px 40px',
                  gap: 8,
                  alignItems: 'center',
                  padding: '9px 16px',
                  borderBottom: '1px solid #f5f7fb',
                  fontSize: 11,
                }}
              >
                {/* Timestamp */}
                <div style={{ fontSize: 10, color: '#9aabb8', fontFamily: 'monospace' }}>
                  {formatTs(ev.created_at)}
                </div>

                {/* User */}
                <div style={{ color: '#162238', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {actor}
                </div>

                {/* Event Type badge */}
                <div>
                  <span style={{
                    ...ec,
                    borderRadius: 4, padding: '2px 7px',
                    fontSize: 9, fontWeight: 700, whiteSpace: 'nowrap',
                    display: 'inline-block',
                  }}>
                    {ev.event_type.replace(/_/g, ' ')}
                  </span>
                </div>

                {/* Resource */}
                <div style={{ color: '#657086', fontSize: 10 }}>
                  {resourceLabel ?? '—'}
                </div>

                {/* Case */}
                <div style={{ color: '#162238', fontSize: 10, fontWeight: caseNumber ? 600 : 400 }}>
                  {caseNumber ?? '—'}
                </div>

                {/* Outcome */}
                <div style={{ fontSize: 12, fontWeight: 700, color: ev.success ? '#1e9f61' : '#b32626', textAlign: 'center' }}>
                  {ev.success ? '✓' : '✗'}
                </div>
              </div>
            );
          })}
        </div>

        {!loading && !error && (
          <div style={{ padding: '10px 16px', borderTop: '1px solid #eef1f5', textAlign: 'center', fontSize: 10, color: '#9aabb8' }}>
            Showing {filtered.length} of {events.length} events · Security log is immutable · Append-only
          </div>
        )}
      </div>
    </div>
  );
}
