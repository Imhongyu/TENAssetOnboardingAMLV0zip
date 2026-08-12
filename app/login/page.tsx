import React from 'react';
import { LoginForm } from './LoginForm';

export const metadata = {
  title: 'Sign In — TEN Asset Management',
};

export default function LoginPage() {
  return (
    <div
      style={{
        minHeight: '100vh',
        background: 'linear-gradient(135deg, #071d42 0%, #0a2f5e 60%, #0d3a72 100%)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
      }}
    >
      {/* Decorative background pattern */}
      <div
        style={{
          position: 'fixed',
          inset: 0,
          background:
            'radial-gradient(ellipse at 20% 50%, rgba(18,104,230,0.15) 0%, transparent 60%), radial-gradient(ellipse at 80% 20%, rgba(241,196,106,0.08) 0%, transparent 50%)',
          pointerEvents: 'none',
        }}
      />

      <div style={{ width: '100%', maxWidth: 420, position: 'relative', zIndex: 1 }}>
        {/* Brand */}
        <div style={{ textAlign: 'center', marginBottom: 36 }}>
          <div
            style={{
              fontSize: 44,
              letterSpacing: 6,
              fontWeight: 800,
              color: '#f1c46a',
              lineHeight: 1,
              marginBottom: 8,
            }}
          >
            TEN
          </div>
          <div
            style={{
              fontSize: 11,
              letterSpacing: 3,
              color: 'rgba(255,255,255,0.6)',
              textTransform: 'uppercase',
            }}
          >
            Asset Management Limited
          </div>
          <div
            style={{
              marginTop: 14,
              fontSize: 12,
              color: 'rgba(255,255,255,0.45)',
              letterSpacing: 1,
              textTransform: 'uppercase',
            }}
          >
            Account Opening / AML Workbench
          </div>
        </div>

        {/* Card */}
        <div
          style={{
            background: 'rgba(255,255,255,0.97)',
            borderRadius: 14,
            padding: '32px 36px',
            boxShadow: '0 24px 64px rgba(0,0,0,0.35)',
          }}
        >
          <div style={{ marginBottom: 24 }}>
            <div style={{ fontSize: 18, fontWeight: 700, color: '#0a1f3d', marginBottom: 4 }}>
              Sign in to your account
            </div>
            <div style={{ fontSize: 12, color: '#657086' }}>
              Authorised personnel only. All access is monitored and logged.
            </div>
          </div>

          <LoginForm />

          <div
            style={{
              marginTop: 24,
              paddingTop: 16,
              borderTop: '1px solid #eef1f5',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <span style={{ fontSize: 11, color: '#9aabb8' }}>🔒</span>
            <span style={{ fontSize: 10, color: '#9aabb8', lineHeight: 1.4 }}>
              MFA required · Session encrypted · All actions audited
            </span>
          </div>
        </div>

        <div style={{ textAlign: 'center', marginTop: 20, fontSize: 10, color: 'rgba(255,255,255,0.3)' }}>
          DEMO / DEVELOPMENT ENVIRONMENT — Dummy data only
        </div>
      </div>
    </div>
  );
}
