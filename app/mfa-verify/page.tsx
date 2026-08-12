import React from 'react';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { MFAVerifyForm } from './MFAVerifyForm';

export const metadata = {
  title: 'Verify Identity — TEN Asset Management',
};

export default async function MFAVerifyPage() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.currentLevel === 'aal2') redirect('/dashboard');

  // Get enrolled factors
  const { data: factors } = await supabase.auth.mfa.listFactors();
  const totpFactors = factors?.totp?.filter((f) => f.status === 'verified') ?? [];

  if (totpFactors.length === 0) {
    redirect('/mfa-enroll');
  }

  const factorId = totpFactors[0].id;
  const factorName = totpFactors[0].friendly_name ?? 'Authenticator App';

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
      <div style={{ width: '100%', maxWidth: 420, position: 'relative', zIndex: 1 }}>
        <div style={{ textAlign: 'center', marginBottom: 30 }}>
          <div style={{ fontSize: 36, letterSpacing: 5, fontWeight: 800, color: '#f1c46a' }}>
            TEN
          </div>
          <div style={{ fontSize: 10, letterSpacing: 3, color: 'rgba(255,255,255,0.5)', textTransform: 'uppercase' }}>
            Asset Management Limited
          </div>
        </div>

        <div
          style={{
            background: 'rgba(255,255,255,0.97)',
            borderRadius: 14,
            padding: '32px 36px',
            boxShadow: '0 24px 64px rgba(0,0,0,0.35)',
          }}
        >
          <div style={{ textAlign: 'center', marginBottom: 24 }}>
            <div
              style={{
                width: 52,
                height: 52,
                background: '#f0f5ff',
                borderRadius: '50%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                margin: '0 auto 16px',
                fontSize: 22,
              }}
            >
              🔐
            </div>
            <div style={{ fontSize: 17, fontWeight: 700, color: '#0a1f3d', marginBottom: 6 }}>
              Two-Factor Authentication
            </div>
            <div style={{ fontSize: 12, color: '#657086', lineHeight: 1.5 }}>
              Enter the 6-digit code from{' '}
              <strong style={{ color: '#162238' }}>{factorName}</strong>
            </div>
          </div>

          <MFAVerifyForm factorId={factorId} />

          <div style={{ textAlign: 'center', marginTop: 16 }}>
            <a
              href="/login"
              style={{ fontSize: 11, color: '#9aabb8', textDecoration: 'none' }}
            >
              ← Sign in with a different account
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
