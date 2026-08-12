'use client';
import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { logoutAction } from '@/app/login/actions';
import type { NavView } from '@/components/layout/Sidebar';
import type { Profile } from '@/types/database';

interface TopbarProps {
  onNewCase: () => void;
  onNavigate?: (view: NavView) => void;
  profile?: Profile | null;
}

export function Topbar({ onNewCase, onNavigate, profile }: TopbarProps) {
  const [search, setSearch] = useState('');
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const router = useRouter();

  const displayName = profile?.full_name ?? 'User';

  return (
    <header
      style={{
        background: '#fff',
        borderBottom: '1px solid #e1e6ef',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '0 24px',
        position: 'sticky',
        top: 0,
        zIndex: 50,
        flexShrink: 0,
        height: 64,
      }}
    >
      <div>
        <div className="eyebrow">TEN Asset Management Limited</div>
        <div style={{ fontSize: 16, fontWeight: 700, color: '#162238', marginTop: 1 }}>
          Account Opening / AML Assessment Workbench
        </div>
      </div>

      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search cases, clients…"
          style={{
            width: 250,
            border: '1px solid #d8dfeb',
            borderRadius: 6,
            padding: '8px 12px',
            fontSize: 12,
            color: '#162238',
            outline: 'none',
          }}
        />

        {/* MFA / Security indicator */}
        <button
          onClick={() => onNavigate?.('security-privacy')}
          title="Security & Privacy"
          style={{
            border: 'none',
            background: '#f0fdf4',
            borderRadius: 7,
            padding: '7px 10px',
            cursor: 'pointer',
            fontSize: 11,
            color: '#15803d',
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            gap: 4,
          }}
        >
          <span>🔒</span>
          <span style={{ fontSize: 10 }}>MFA ✓</span>
        </button>

        <button
          style={{
            border: 'none',
            background: '#eef2f7',
            borderRadius: 7,
            padding: '8px 12px',
            position: 'relative',
            cursor: 'pointer',
            fontSize: 14,
          }}
        >
          🔔
          <span
            style={{
              position: 'absolute',
              right: 4,
              top: 2,
              background: '#d94141',
              color: '#fff',
              borderRadius: 10,
              fontSize: 9,
              padding: '1px 4px',
              fontWeight: 700,
            }}
          >
            3
          </span>
        </button>

        <button
          onClick={onNewCase}
          style={{
            background: '#1268e6',
            color: '#fff',
            border: 'none',
            borderRadius: 7,
            padding: '8px 16px',
            fontWeight: 600,
            fontSize: 12,
            cursor: 'pointer',
            whiteSpace: 'nowrap',
          }}
        >
          + New Case
        </button>

        {/* User menu */}
        <div style={{ position: 'relative' }}>
          <button
            onClick={() => setUserMenuOpen((v) => !v)}
            style={{
              background: '#e7eef8',
              border: 'none',
              borderRadius: '50%',
              width: 34,
              height: 34,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: 700,
              fontSize: 12,
              color: '#0a2a57',
            }}
          >
            {displayName
              .split(' ')
              .map((n) => n[0])
              .join('')
              .toUpperCase()
              .slice(0, 2)}
          </button>

          {userMenuOpen && (
            <div
              style={{
                position: 'absolute',
                right: 0,
                top: 40,
                background: '#fff',
                border: '1px solid #e1e6ef',
                borderRadius: 9,
                boxShadow: '0 8px 24px rgba(0,0,0,0.1)',
                minWidth: 200,
                zIndex: 100,
                overflow: 'hidden',
              }}
            >
              <div style={{ padding: '12px 14px', borderBottom: '1px solid #eef1f5' }}>
                <div style={{ fontSize: 12, fontWeight: 600, color: '#162238' }}>{displayName}</div>
                <div style={{ fontSize: 10, color: '#657086', marginTop: 2 }}>
                  {profile?.email ?? ''}
                </div>
                <div style={{ fontSize: 10, color: '#657086' }}>
                  {profile?.role ?? ''} · MFA ✓ Secure Session
                </div>
              </div>
              <button
                onClick={() => { setUserMenuOpen(false); onNavigate?.('security-privacy'); }}
                style={{ display: 'block', width: '100%', padding: '10px 14px', border: 'none', background: 'transparent', textAlign: 'left', fontSize: 12, color: '#162238', cursor: 'pointer' }}
              >
                🔒 Security &amp; Privacy
              </button>
              <form action={logoutAction}>
                <button
                  type="submit"
                  style={{ display: 'block', width: '100%', padding: '10px 14px', border: 'none', background: 'transparent', textAlign: 'left', fontSize: 12, color: '#b32626', cursor: 'pointer', borderTop: '1px solid #eef1f5' }}
                >
                  Sign Out
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
