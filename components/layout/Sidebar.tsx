'use client';
import React from 'react';
import type { Profile } from '@/types/database';

export type NavView =
  | 'dashboard'
  | 'cases'
  | 'documents'
  | 'review'
  | 'approvals'
  | 'rules'
  | 'reports'
  | 'audit'
  | 'security-audit'
  | 'security-privacy'
  | 'role-admin';

interface NavItem {
  id: NavView;
  label: string;
  icon: string;
  badge?: number;
  adminOnly?: boolean;
  dividerBefore?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard',        label: 'Dashboard',         icon: '⌂' },
  { id: 'cases',            label: 'Cases',              icon: '▣' },
  { id: 'documents',        label: 'Documents',          icon: '▤' },
  { id: 'review',           label: 'Compliance Review',  icon: '◉', badge: 2 },
  { id: 'approvals',        label: 'Approvals',          icon: '✓', badge: 5 },
  { id: 'rules',            label: 'Templates & Rules',  icon: '▦' },
  { id: 'reports',          label: 'Reports',            icon: '▥' },
  { id: 'audit',            label: 'Audit Trail',        icon: '◷' },
  { id: 'security-audit',   label: 'Security Audit',     icon: '🔍', adminOnly: true, dividerBefore: true },
  { id: 'security-privacy', label: 'Security & Privacy', icon: '🔒', dividerBefore: false },
  { id: 'role-admin',       label: 'Role Management',    icon: '👤', adminOnly: true, dividerBefore: false },
];

interface SidebarProps {
  activeView: NavView;
  onNavigate: (view: NavView) => void;
  profile?: Profile | null;
  /** R2-7: true if the actor holds ADMIN as a primary OR additional effective role */
  effectiveIsAdmin?: boolean;
}

export function Sidebar({ activeView, onNavigate, profile, effectiveIsAdmin }: SidebarProps) {
  // R2-7: use effectiveIsAdmin (primary ∪ additional) rather than primaryRole === 'ADMIN'
  const isAdmin = effectiveIsAdmin ?? (profile?.role === 'ADMIN');
  const initials = profile?.full_name
    ? profile.full_name
        .split(' ')
        .map((n) => n[0])
        .join('')
        .toUpperCase()
        .slice(0, 2)
    : 'U';

  const displayName = profile?.full_name ?? 'User';
  const displayRole = profile?.job_title ?? profile?.role ?? 'User';
  const firmName = (profile as any)?.firms?.short_name ?? 'TAML';

  return (
    <aside
      style={{
        background: 'linear-gradient(180deg, #071d42 0%, #082753 100%)',
        color: 'white',
        display: 'flex',
        flexDirection: 'column',
        height: '100vh',
        position: 'sticky',
        top: 0,
        width: 220,
        flexShrink: 0,
      }}
    >
      {/* Brand */}
      <div style={{ padding: '24px 22px', borderBottom: '1px solid rgba(255,255,255,0.1)' }}>
        <div style={{ fontSize: 28, letterSpacing: 4, fontWeight: 700, color: '#f1c46a', lineHeight: 1 }}>
          TEN
        </div>
        <div style={{ fontSize: 9, letterSpacing: 2, color: '#9db3d0', marginTop: 4, textTransform: 'uppercase' }}>
          Asset Management
        </div>
      </div>

      {/* Nav */}
      <nav style={{ padding: '12px 8px', flex: 1, overflowY: 'auto' }}>
        {NAV_ITEMS.map((item) => {
          if (item.adminOnly && !isAdmin) return null;

          const active = activeView === item.id;
          return (
            <React.Fragment key={item.id}>
              {item.dividerBefore && (
                <div style={{ margin: '8px 4px', borderTop: '1px solid rgba(255,255,255,0.08)' }} />
              )}
              <button
                onClick={() => onNavigate(item.id)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 11,
                  width: '100%',
                  border: 'none',
                  background: active ? '#1268e6' : 'transparent',
                  color: active ? '#fff' : '#dfe8f5',
                  padding: '10px 12px',
                  borderRadius: 7,
                  textAlign: 'left',
                  margin: '2px 0',
                  cursor: 'pointer',
                  fontSize: 12,
                  fontWeight: active ? 600 : 400,
                  transition: 'background 0.15s',
                  position: 'relative',
                }}
              >
                <span style={{ fontSize: 14, width: 18, textAlign: 'center', flexShrink: 0 }}>
                  {item.icon}
                </span>
                <span style={{ flex: 1 }}>{item.label}</span>
                {item.badge && (
                  <span
                    style={{
                      background: active ? 'rgba(255,255,255,0.25)' : '#1268e6',
                      color: '#fff',
                      borderRadius: 10,
                      fontSize: 9,
                      padding: '1px 5px',
                      fontWeight: 700,
                    }}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            </React.Fragment>
          );
        })}
      </nav>

      {/* Profile */}
      <div style={{ padding: 12 }}>
        <div
          style={{
            display: 'flex',
            gap: 10,
            alignItems: 'center',
            padding: 10,
            background: 'rgba(255,255,255,0.07)',
            borderRadius: 9,
          }}
        >
          <div
            style={{
              width: 34,
              height: 34,
              borderRadius: '50%',
              background: '#e7eef8',
              color: '#0a2a57',
              fontWeight: 700,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 12,
              flexShrink: 0,
            }}
          >
            {initials}
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 600, fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {displayName}
            </div>
            <div style={{ fontSize: 10, color: '#9db3d0', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {displayRole}
            </div>
          </div>
        </div>
        <div style={{ marginTop: 6, textAlign: 'center', fontSize: 9, color: 'rgba(255,255,255,0.3)', letterSpacing: '0.05em' }}>
          {firmName} · MFA ✓
        </div>
      </div>
    </aside>
  );
}
