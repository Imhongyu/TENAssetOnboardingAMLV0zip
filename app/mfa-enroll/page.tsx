import React from 'react';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { MFAEnrollForm } from './MFAEnrollForm';

export const metadata = {
  title: 'Set Up MFA — TEN Asset Management',
};

export default async function MFAEnrollPage() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  // Already fully authenticated?
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.currentLevel === 'aal2') redirect('/dashboard');

  // Enroll a new TOTP factor
  const { data: enrollData, error } = await supabase.auth.mfa.enroll({
    factorType: 'totp',
    issuer: 'TEN Asset Management',
    friendlyName: 'TEN Asset Authenticator',
  });

  if (error || !enrollData) {
    return (
      <AuthPageShell title="MFA Setup Error">
        <div style={{ color: '#b32626', fontSize: 13, textAlign: 'center', padding: 20 }}>
          Unable to initialise MFA setup. Please{' '}
          <a href="/login" style={{ color: '#1268e6' }}>
            sign in again
          </a>
          .
        </div>
      </AuthPageShell>
    );
  }

  return (
    <AuthPageShell title="Set Up Multi-Factor Authentication">
      <MFAEnrollForm
        factorId={enrollData.id}
        qrCode={enrollData.totp.qr_code}
        secret={enrollData.totp.secret}
      />
    </AuthPageShell>
  );
}

function AuthPageShell({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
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
      <div style={{ width: '100%', maxWidth: 460, position: 'relative', zIndex: 1 }}>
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
          <div style={{ fontSize: 17, fontWeight: 700, color: '#0a1f3d', marginBottom: 20 }}>
            {title}
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}
