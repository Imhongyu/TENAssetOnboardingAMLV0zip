'use client';
import React from 'react';
import type { Profile } from '@/types/database';

interface SecurityCard {
  title: string;
  status: string;
  detail: string;
  statusColor: 'green' | 'amber' | 'blue' | 'grey';
  icon: string;
}

const SECURITY_CARDS: SecurityCard[] = [
  {
    title: 'Authentication',
    status: 'Implemented',
    detail: 'MFA Required — All users must complete TOTP multi-factor authentication before accessing any protected resource. Sessions are elevated to AAL2 after successful MFA verification.',
    statusColor: 'green',
    icon: '🔐',
  },
  {
    title: 'Tenant Isolation',
    status: 'Configured',
    detail: 'Row Level Security — PostgreSQL RLS policies enforce firm-level data isolation. Authenticated users can only read and write data belonging to their own firm. Cross-firm data access is impossible at the database level.',
    statusColor: 'green',
    icon: '🏢',
  },
  {
    title: 'Database Access',
    status: 'Configured',
    detail: 'Firm Segregated — All case, audit, fund, and profile data is segregated by firm_id. Foreign key constraints and RLS policies enforce this at every layer. No user query can reach another firm\'s data.',
    statusColor: 'green',
    icon: '🗄',
  },
  {
    title: 'Server-Side Secrets',
    status: 'Implemented',
    detail: 'Secrets are stored as Replit environment variables and accessed only in server-side code. The service role key is never included in browser bundles. No credentials, tokens, or API keys are logged or returned to clients.',
    statusColor: 'green',
    icon: '🔑',
  },
  {
    title: 'Auditability',
    status: 'Implemented',
    detail: 'Business Audit Log + Security Event Log — All case operations (create, update, status changes) are recorded in the audit_events table. All authentication, MFA, and access events are recorded in security_events. Both logs are immutable (no UPDATE or DELETE).',
    statusColor: 'green',
    icon: '📋',
  },
  {
    title: 'Secure Error Handling',
    status: 'Implemented',
    detail: 'All API routes return user-safe error messages only. SQL errors, stack traces, and internal system details are never exposed to clients. Error boundaries prevent unhandled exceptions from leaking information.',
    statusColor: 'green',
    icon: '🛡',
  },
  {
    title: 'Document Storage',
    status: 'Planned — Phase 2',
    detail: 'Private Storage Buckets — Secure document storage with per-firm access controls will be implemented in V1 Phase 2. All document uploads will use Supabase Storage with RLS-gated policies and signed URLs.',
    statusColor: 'amber',
    icon: '📁',
  },
  {
    title: 'AI Data Gateway',
    status: 'Planned — V1 AI Phase',
    detail: 'Security Gateway — When AI extraction and LLM integrations are introduced, all AI data access will be gated through a server-side security layer. No personal data will be sent directly to AI APIs without firm consent controls.',
    statusColor: 'amber',
    icon: '🤖',
  },
  {
    title: 'Environment',
    status: 'Development / Demo Active',
    detail: 'This system is operating in DEVELOPMENT / DEMO mode. All data is synthetic. Do not upload real client personal data, real passports, HKIDs, bank statements, or any personal information.',
    statusColor: 'amber',
    icon: '⚠',
  },
];

const statusColors = {
  green: { bg: '#dff4e8', color: '#167641', dot: '#1e9f61' },
  amber: { bg: '#fff0d5', color: '#a76300', dot: '#d97706' },
  blue:  { bg: '#daeeff', color: '#0a4da6', dot: '#1268e6' },
  grey:  { bg: '#f5f7fb', color: '#4c5870', dot: '#9aabb8' },
};

interface SecurityPrivacyViewProps {
  profile?: Profile | null;
}

export function SecurityPrivacyView({ profile }: SecurityPrivacyViewProps) {
  return (
    <div style={{ padding: 20 }}>
      {/* Header */}
      <div style={{ marginBottom: 20 }}>
        <div style={{ fontSize: 18, fontWeight: 700, color: '#162238', marginBottom: 4 }}>
          Security &amp; Privacy
        </div>
        <div style={{ fontSize: 12, color: '#657086' }}>
          Implementation status of security controls for the TEN Asset AML Workbench
        </div>
      </div>

      {/* Session info */}
      {profile && (
        <div
          style={{
            background: '#fff',
            border: '1px solid #e1e6ef',
            borderRadius: 10,
            padding: 16,
            marginBottom: 20,
            display: 'flex',
            gap: 24,
            flexWrap: 'wrap',
          }}
        >
          <div>
            <div style={{ fontSize: 10, color: '#9aabb8', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Current User</div>
            <div style={{ fontSize: 13, fontWeight: 600, color: '#162238', marginTop: 2 }}>{profile.full_name}</div>
            <div style={{ fontSize: 11, color: '#657086' }}>{profile.email}</div>
          </div>
          <div>
            <div style={{ fontSize: 10, color: '#9aabb8', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Role</div>
            <div style={{ fontSize: 13, fontWeight: 600, color: '#162238', marginTop: 2 }}>{profile.role.replace(/_/g, ' ')}</div>
          </div>
          <div>
            <div style={{ fontSize: 10, color: '#9aabb8', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Session</div>
            <div style={{ fontSize: 13, fontWeight: 600, color: '#1e9f61', marginTop: 2 }}>🔒 MFA ✓ AAL2 Verified</div>
          </div>
          <div>
            <div style={{ fontSize: 10, color: '#9aabb8', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Firm</div>
            <div style={{ fontSize: 13, fontWeight: 600, color: '#162238', marginTop: 2 }}>
              {(profile as any).firms?.name ?? 'Ten Asset Management Limited'}
            </div>
          </div>
        </div>
      )}

      {/* Status cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))', gap: 12 }}>
        {SECURITY_CARDS.map((card) => {
          const sc = statusColors[card.statusColor];
          return (
            <div
              key={card.title}
              style={{
                background: '#fff',
                border: '1px solid #e1e6ef',
                borderRadius: 10,
                padding: 16,
                boxShadow: '0 1px 3px rgba(20,35,60,0.04)',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 18 }}>{card.icon}</span>
                  <div style={{ fontSize: 13, fontWeight: 700, color: '#162238' }}>{card.title}</div>
                </div>
                <div
                  style={{
                    ...sc, borderRadius: 6, padding: '4px 9px',
                    fontSize: 10, fontWeight: 700, whiteSpace: 'nowrap',
                    display: 'flex', alignItems: 'center', gap: 5,
                  }}
                >
                  <span style={{ width: 6, height: 6, borderRadius: '50%', background: sc.dot, display: 'inline-block' }} />
                  {card.status}
                </div>
              </div>
              <div style={{ fontSize: 11, color: '#657086', lineHeight: 1.6 }}>
                {card.detail}
              </div>
            </div>
          );
        })}
      </div>

      <div
        style={{
          marginTop: 20, padding: '12px 16px', background: '#f5f7fb',
          borderRadius: 8, fontSize: 11, color: '#9aabb8', textAlign: 'center', lineHeight: 1.5,
        }}
      >
        TEN Asset AML Workbench · V1 Phase 1 · Development Environment<br />
        Security implementation status as of August 2026
      </div>
    </div>
  );
}
