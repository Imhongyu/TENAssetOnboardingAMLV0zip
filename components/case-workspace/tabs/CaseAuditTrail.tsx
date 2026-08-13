'use client';
import React, { useEffect, useState } from 'react';
import type { AuditEvent } from '@/types/database';

// ── V0 dummy events (preserved exactly) ──────────────────────────────────────

type EventType = 'Human Review' | 'AI Extraction' | 'Calculation Engine' | 'Rules Engine' | 'System';

const V0_EVENTS: {
  event: string; detail: string; timestamp: string;
  type: EventType; actor: string; assessmentType?: string;
}[] = [
  { event: 'Compliance Judgment — Source of Wealth accepted', detail: 'SOW assessment accepted pending additional documentary evidence. Exception EX-001 remains open until evidence received.', timestamp: '10 Aug 2026  10:35', type: 'Human Review', actor: 'Loretta Cheung', assessmentType: 'Compliance Judgment' },
  { event: 'Exception EX-001 raised — Source of Wealth insufficient', detail: 'Medium severity · Assigned to Loretta Cheung · Status: Awaiting Client', timestamp: '10 Aug 2026  10:32', type: 'Human Review', actor: 'Loretta Cheung' },
  { event: 'AI completed AML Assessment — total score 23 — MEDIUM', detail: 'Sections A–F evaluated. Section F Q16 answered NO under Firm Rule TAML-AML-F16-001.', timestamp: '10 Aug 2026  10:28', type: 'AI Extraction', actor: 'System', assessmentType: 'Calculation' },
  { event: 'Compliance officer reviewed Source of Wealth exception', detail: 'Exception EX-001 reviewed. Additional documentary evidence requested from client.', timestamp: '10 Aug 2026  10:25', type: 'Human Review', actor: 'Loretta Cheung', assessmentType: 'Compliance Judgment' },
  { event: 'Firm Rule applied — TAML-AML-F16-001 · Section F Q16 = NO', detail: 'Version 1.0 · Effective 10 Aug 2026 · AI override disabled · Score contribution: 1', timestamp: '10 Aug 2026  10:18', type: 'Rules Engine', actor: 'Rules Engine', assessmentType: 'Firm Rule' },
  { event: 'AML questionnaire answers confirmed by AI — Sections A–E', detail: 'Sections A–E auto-completed from evidence. Compliance Judgment items flagged for human review.', timestamp: '10 Aug 2026  10:17', type: 'AI Extraction', actor: 'System', assessmentType: 'Evidence' },
  { event: 'PI Assessment passed — Route A (Professional Investor)', detail: 'Net assets > HKD 8M confirmed via HSBC cash deposit statement. Evidence date: 2 Aug 2026 · Validity: 90 days.', timestamp: '10 Aug 2026  10:14', type: 'AI Extraction', actor: 'System', assessmentType: 'Evidence' },
  { event: 'KYC / Identity verification completed', detail: '2 UBOs verified. Certificate of Incorporation authenticated. Beneficial ownership ≥ 25% confirmed.', timestamp: '10 Aug 2026  10:09', type: 'Human Review', actor: 'System', assessmentType: 'Evidence' },
  { event: 'All 14 documents verified — no conflicts detected', detail: 'Document integrity checks passed. AI confidence ≥ 92% for all documents.', timestamp: '10 Aug 2026  10:02', type: 'AI Extraction', actor: 'System', assessmentType: 'Evidence' },
  { event: 'AI document processing initiated', detail: '14 documents queued for AI extraction and integrity verification.', timestamp: '10 Aug 2026  09:55', type: 'AI Extraction', actor: 'System' },
  { event: 'Case assigned to Loretta Cheung', detail: 'Compliance Officer assigned as primary reviewer.', timestamp: '10 Aug 2026  09:48', type: 'Human Review', actor: 'Rachel Ng' },
  { event: 'Case TAML-2026-0087 created — ABC Holdings Limited', detail: 'Corporate / Institutional · Silicon Alpha Global Fund · USD 5,000,000. Created by Rachel Ng (Relationship Manager).', timestamp: '10 Aug 2026  09:44', type: 'System', actor: 'System' },
];

const TYPE_COLORS: Record<EventType, { bg: string; color: string }> = {
  'Human Review':        { bg: '#e9e4ff', color: '#5b44bd' },
  'AI Extraction':       { bg: '#daeeff', color: '#0a4da6' },
  'Calculation Engine':  { bg: '#e0f4fa', color: '#0e6f8e' },
  'Rules Engine':        { bg: '#fff0d5', color: '#a76300' },
  'System':              { bg: '#f5f7fb', color: '#4c5870' },
};

const ASSESSMENT_COLORS: Record<string, { bg: string; color: string }> = {
  'Evidence':             { bg: '#daeeff', color: '#0a4da6' },
  'Calculation':          { bg: '#e0f4fa', color: '#0e6f8e' },
  'Firm Rule':            { bg: '#fff0d5', color: '#a76300' },
  'Compliance Judgment':  { bg: '#e9e4ff', color: '#5b44bd' },
};

// ── Live event type colours ───────────────────────────────────────────────────
const LIVE_EVENT_COLORS: Record<string, { bg: string; color: string }> = {
  CASE_CREATED:        { bg: '#dff4e8', color: '#167641' },
  CASE_UPDATED:        { bg: '#e0f4fa', color: '#0e6f8e' },
  CASE_STATUS_CHANGED: { bg: '#fff0d5', color: '#a76300' },
  CASE_ASSIGNED:       { bg: '#e9e4ff', color: '#5b44bd' },
};

function getEventColor(eventType: string) {
  return LIVE_EVENT_COLORS[eventType] ?? { bg: '#f5f7fb', color: '#4c5870' };
}

function formatTs(iso: string) {
  try {
    return new Date(iso).toLocaleString('en-HK', {
      day: '2-digit', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit', hour12: false,
    });
  } catch {
    return iso;
  }
}

// ── Props ─────────────────────────────────────────────────────────────────────

interface CaseAuditTrailTabProps {
  caseId?: string;
  isLive?: boolean;
}

// ── Component ─────────────────────────────────────────────────────────────────

export function CaseAuditTrailTab({ caseId, isLive = false }: CaseAuditTrailTabProps) {
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isLive || !caseId) return;
    setLoading(true);
    fetch(`/api/cases/${caseId}/audit`)
      .then((r) => r.json())
      .then((d) => setEvents(d.events ?? []))
      .catch(() => setError('Unable to load audit trail.'))
      .finally(() => setLoading(false));
  }, [caseId, isLive]);

  if (!isLive) {
    // V0 demo mode
    return (
      <div style={{ padding: 16 }}>
        <div style={{ fontSize: 10, color: '#657086', textTransform: 'uppercase', letterSpacing: '0.06em', fontWeight: 600, marginBottom: 14 }}>
          Case Audit Trail — {V0_EVENTS.length} events — Immutable record
        </div>
        {V0_EVENTS.map((ev, i) => {
          const tc = TYPE_COLORS[ev.type] ?? TYPE_COLORS['System'];
          const ac = ev.assessmentType ? (ASSESSMENT_COLORS[ev.assessmentType] ?? null) : null;
          return (
            <div key={i} style={{ display: 'flex', gap: 12, paddingBottom: 14, marginBottom: 14, borderBottom: i < V0_EVENTS.length - 1 ? '1px dashed #eef1f5' : 'none' }}>
              <div style={{ width: 6, height: 6, borderRadius: '50%', background: tc.color, marginTop: 5, flexShrink: 0 }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, flexWrap: 'wrap' }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: '#162238', flex: 1 }}>{ev.event}</div>
                  <div style={{ display: 'flex', gap: 5, flexShrink: 0, flexWrap: 'wrap' }}>
                    {ac && <span style={{ ...ac, borderRadius: 4, padding: '2px 6px', fontSize: 9, fontWeight: 700 }}>{ev.assessmentType}</span>}
                    <span style={{ ...tc, borderRadius: 4, padding: '2px 6px', fontSize: 9, fontWeight: 700 }}>{ev.type}</span>
                  </div>
                </div>
                <div style={{ fontSize: 11, color: '#657086', marginTop: 3 }}>{ev.detail}</div>
                <div style={{ display: 'flex', gap: 16, marginTop: 4 }}>
                  <span style={{ fontSize: 10, color: '#9aabb8' }}>🕐 {ev.timestamp}</span>
                  <span style={{ fontSize: 10, color: '#9aabb8' }}>👤 {ev.actor}</span>
                </div>
              </div>
            </div>
          );
        })}
        <div style={{ textAlign: 'center', padding: '10px 0', fontSize: 10, color: '#9aabb8', borderTop: '1px solid #eef1f5' }}>
          Audit trail is immutable — no modifications permitted
        </div>
      </div>
    );
  }

  // Live DB mode
  return (
    <div style={{ padding: 16 }}>
      <div style={{ fontSize: 10, color: '#657086', textTransform: 'uppercase', letterSpacing: '0.06em', fontWeight: 600, marginBottom: 14 }}>
        Case Audit Trail — Live Database Record — Immutable
      </div>

      {loading && (
        <div style={{ textAlign: 'center', padding: 24, color: '#657086', fontSize: 12 }}>
          Loading audit trail…
        </div>
      )}

      {error && (
        <div style={{ background: '#fdf2f2', border: '1px solid #f5c6c6', borderRadius: 7, padding: '10px 12px', fontSize: 12, color: '#b32626' }}>
          ⚠ {error}
        </div>
      )}

      {!loading && !error && events.length === 0 && (
        <div style={{ textAlign: 'center', padding: 24, color: '#9aabb8', fontSize: 12 }}>
          No audit events recorded yet.
        </div>
      )}

      {events.map((ev, i) => {
        const ec = getEventColor(ev.event_type);
        const actor = (ev.profiles as any)?.full_name ?? 'System';

        // For CASE_STATUS_CHANGED, pull old and new status labels from the JSONB values
        const oldStatus = ev.event_type === 'CASE_STATUS_CHANGED'
          ? (ev.old_value as any)?.status as string | undefined
          : undefined;
        const newStatus = ev.event_type === 'CASE_STATUS_CHANGED'
          ? (ev.new_value as any)?.status as string | undefined
          : undefined;

        return (
          <div key={ev.id} style={{ display: 'flex', gap: 12, paddingBottom: 14, marginBottom: 14, borderBottom: i < events.length - 1 ? '1px dashed #eef1f5' : 'none' }}>
            <div style={{ width: 6, height: 6, borderRadius: '50%', background: ec.color, marginTop: 5, flexShrink: 0 }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                <div style={{ fontSize: 12, fontWeight: 600, color: '#162238', flex: 1 }}>{ev.description}</div>
                <span style={{ ...ec, borderRadius: 4, padding: '2px 6px', fontSize: 9, fontWeight: 700, flexShrink: 0 }}>
                  {ev.event_type.replace(/_/g, ' ')}
                </span>
              </div>
              {/* Status transition pill — shown only for CASE_STATUS_CHANGED */}
              {oldStatus && newStatus && (
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginTop: 5,
                              background: '#f5f7fb', border: '1px solid #e5e9f0', borderRadius: 5,
                              padding: '3px 8px', fontSize: 10, fontWeight: 600, color: '#4c5870' }}>
                  <span style={{ color: '#657086' }}>{oldStatus.toUpperCase()}</span>
                  <span style={{ color: '#9aabb8' }}>→</span>
                  <span style={{ color: '#162238' }}>{newStatus.toUpperCase()}</span>
                </div>
              )}
              <div style={{ display: 'flex', gap: 16, marginTop: 5 }}>
                <span style={{ fontSize: 10, color: '#9aabb8' }}>🕐 {formatTs(ev.created_at)}</span>
                <span style={{ fontSize: 10, color: '#9aabb8' }}>👤 {actor}</span>
              </div>
            </div>
          </div>
        );
      })}

      <div style={{ textAlign: 'center', padding: '10px 0', fontSize: 10, color: '#9aabb8', borderTop: '1px solid #eef1f5' }}>
        Audit trail is immutable — no modifications permitted
      </div>
    </div>
  );
}
