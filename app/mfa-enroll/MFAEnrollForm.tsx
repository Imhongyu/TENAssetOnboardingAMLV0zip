'use client';
import React, { useActionState } from 'react';
import { verifyEnrollmentAction } from './actions';

interface MFAEnrollFormProps {
  factorId: string;
  qrCode: string;
  secret: string;
}

export function MFAEnrollForm({ factorId, qrCode, secret }: MFAEnrollFormProps) {
  const [state, action, pending] = useActionState(verifyEnrollmentAction, null);
  const [showSecret, setShowSecret] = React.useState(false);

  return (
    <div>
      <p style={{ fontSize: 12, color: '#657086', marginBottom: 20, lineHeight: 1.6 }}>
        TEN Asset requires multi-factor authentication for all accounts. Scan the QR code with an
        authenticator app (e.g. Google Authenticator, Authy), then enter the 6-digit code below to
        confirm setup.
      </p>

      {/* QR Code */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'center',
          marginBottom: 20,
          padding: 16,
          background: '#f9fbff',
          borderRadius: 10,
          border: '1px solid #e1e6ef',
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={qrCode}
          alt="TOTP QR Code"
          style={{ width: 160, height: 160, imageRendering: 'pixelated' }}
        />
      </div>

      {/* Manual entry option */}
      <div style={{ marginBottom: 20 }}>
        <button
          type="button"
          onClick={() => setShowSecret((v) => !v)}
          style={{
            background: 'transparent',
            border: 'none',
            color: '#1268e6',
            fontSize: 11,
            cursor: 'pointer',
            padding: 0,
            textDecoration: 'underline',
          }}
        >
          {showSecret ? 'Hide manual setup key' : "Can't scan? Enter key manually"}
        </button>
        {showSecret && (
          <div
            style={{
              marginTop: 8,
              background: '#f5f7fb',
              borderRadius: 6,
              padding: '10px 12px',
              fontFamily: 'monospace',
              fontSize: 12,
              color: '#162238',
              wordBreak: 'break-all',
              border: '1px solid #e1e6ef',
            }}
          >
            {secret}
          </div>
        )}
      </div>

      {/* Verification form */}
      <form action={action}>
        <input type="hidden" name="factorId" value={factorId} />

        {state?.error && (
          <div
            style={{
              background: '#fdf2f2',
              border: '1px solid #f5c6c6',
              borderRadius: 7,
              padding: '10px 12px',
              marginBottom: 14,
              fontSize: 12,
              color: '#b32626',
            }}
          >
            ⚠ {state.error}
          </div>
        )}

        <label
          style={{
            display: 'block',
            fontSize: 11,
            fontWeight: 600,
            color: '#4c5870',
            marginBottom: 14,
          }}
        >
          6-digit verification code
          <input
            name="code"
            type="text"
            inputMode="numeric"
            pattern="[0-9]{6}"
            maxLength={6}
            required
            placeholder="000000"
            autoComplete="one-time-code"
            style={{
              display: 'block',
              width: '100%',
              border: '1px solid #d8dfeb',
              borderRadius: 7,
              padding: '12px 12px',
              fontSize: 20,
              letterSpacing: 8,
              textAlign: 'center',
              color: '#0a1f3d',
              outline: 'none',
              marginTop: 6,
              boxSizing: 'border-box',
              fontWeight: 600,
            }}
          />
        </label>

        <button
          type="submit"
          disabled={pending}
          style={{
            width: '100%',
            background: pending ? '#7fb3f7' : '#1268e6',
            color: '#fff',
            border: 'none',
            borderRadius: 7,
            padding: '12px 16px',
            fontWeight: 700,
            fontSize: 13,
            cursor: pending ? 'not-allowed' : 'pointer',
          }}
        >
          {pending ? 'Verifying…' : 'Confirm & Activate MFA'}
        </button>
      </form>
    </div>
  );
}
