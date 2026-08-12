import React from 'react';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { MFAEnrollForm } from './MFAEnrollForm';

export const metadata = {
  title: 'Set Up MFA — TEN Asset Management',
};

type GoTrueFactor = {
  id: string;
  factor_type: string;
  status: string;
  friendly_name?: string;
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

  // ── Factor cleanup ──────────────────────────────────────────────────────────
  // Use the GoTrue admin REST API (service-role key) to get an authoritative list
  // of this user's MFA factors. This avoids AAL2 restrictions that the user-level
  // mfa.unenroll() can impose on certain factor states.
  const supabaseUrl = process.env.SUPABASE_URL!;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  const adminHeaders: Record<string, string> = {
    Authorization: `Bearer ${serviceRoleKey}`,
    apikey: serviceRoleKey,
  };

  let userFactors: GoTrueFactor[] = [];
  try {
    const resp = await fetch(`${supabaseUrl}/auth/v1/admin/users/${user.id}`, {
      headers: adminHeaders,
      cache: 'no-store',
    });
    if (resp.ok) {
      const data = await resp.json();
      userFactors = (data.factors ?? []) as GoTrueFactor[];
    } else {
      console.error('[mfa-enroll] admin user fetch failed:', resp.status);
    }
  } catch (e) {
    console.error('[mfa-enroll] admin user fetch error:', e);
  }

  // Server-side diagnostic log — does not expose tokens or secrets
  console.log(
    '[mfa-enroll] factors:',
    userFactors.map((f) => ({
      id: f.id.slice(0, 8),
      type: f.factor_type,
      status: f.status,
      name: f.friendly_name,
    }))
  );

  // If the user already has a VERIFIED TOTP factor, send them to mfa-verify
  // (they don't need to enroll again — they just need to enter their code)
  const verifiedTotp = userFactors.filter(
    (f) => f.factor_type === 'totp' && f.status === 'verified'
  );
  if (verifiedTotp.length > 0) {
    console.log('[mfa-enroll] verified TOTP factor exists — redirecting to /mfa-verify');
    redirect('/mfa-verify');
  }

  // Delete every unverified TOTP factor via admin API to clear the name-uniqueness
  // constraint before we call mfa.enroll() below.
  const unverifiedTotp = userFactors.filter(
    (f) => f.factor_type === 'totp' && f.status === 'unverified'
  );
  for (const factor of unverifiedTotp) {
    try {
      const delResp = await fetch(
        `${supabaseUrl}/auth/v1/admin/users/${user.id}/factors/${factor.id}`,
        { method: 'DELETE', headers: adminHeaders }
      );
      console.log(
        '[mfa-enroll] deleted unverified factor',
        factor.id.slice(0, 8),
        'http status:',
        delResp.status
      );
    } catch (e) {
      console.error('[mfa-enroll] failed to delete factor', factor.id.slice(0, 8), e);
    }
  }

  // ── Enroll a fresh TOTP factor ──────────────────────────────────────────────
  const { data: enrollData, error } = await supabase.auth.mfa.enroll({
    factorType: 'totp',
    issuer: 'TEN Asset Management',
    friendlyName: 'TEN Asset Authenticator',
  });

  if (error || !enrollData) {
    // Log the actual Supabase error server-side — not shown in the UI
    console.error(
      '[mfa-enroll] mfa.enroll() failed — status:',
      error?.status,
      'message:',
      error?.message
    );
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
          <div
            style={{
              fontSize: 10,
              letterSpacing: 3,
              color: 'rgba(255,255,255,0.5)',
              textTransform: 'uppercase',
            }}
          >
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
