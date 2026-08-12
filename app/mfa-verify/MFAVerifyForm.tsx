'use client';
import React, { useActionState } from 'react';
import { verifyMFAAction } from './actions';

export function MFAVerifyForm({ factorId }: { factorId: string }) {
  const [state, action, pending] = useActionState(verifyMFAAction, null);

  return (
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
            textAlign: 'center',
          }}
        >
          ⚠ {state.error}
        </div>
      )}

      <input
        name="code"
        type="text"
        inputMode="numeric"
        pattern="[0-9]{6}"
        maxLength={6}
        required
        placeholder="000000"
        autoComplete="one-time-code"
        autoFocus
        style={{
          display: 'block',
          width: '100%',
          border: '1px solid #d8dfeb',
          borderRadius: 7,
          padding: '14px 12px',
          fontSize: 28,
          letterSpacing: 12,
          textAlign: 'center',
          color: '#0a1f3d',
          outline: 'none',
          marginBottom: 16,
          boxSizing: 'border-box',
          fontWeight: 700,
        }}
      />

      <button
        type="submit"
        disabled={pending}
        style={{
          width: '100%',
          background: pending ? '#7fb3f7' : '#1268e6',
          color: '#fff',
          border: 'none',
          borderRadius: 7,
          padding: '13px 16px',
          fontWeight: 700,
          fontSize: 14,
          cursor: pending ? 'not-allowed' : 'pointer',
          transition: 'background 0.15s',
        }}
      >
        {pending ? 'Verifying…' : 'Verify & Continue'}
      </button>
    </form>
  );
}
