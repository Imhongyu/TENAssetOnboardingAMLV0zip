'use client';
import React, { useActionState, useState } from 'react';
import { loginAction } from './actions';

export function LoginForm() {
  const [state, action, pending] = useActionState(loginAction, null);
  const [showPassword, setShowPassword] = useState(false);

  const inputStyle: React.CSSProperties = {
    display: 'block',
    width: '100%',
    border: '1px solid #d8dfeb',
    borderRadius: 7,
    padding: '11px 12px',
    fontSize: 13,
    color: '#0a1f3d',
    outline: 'none',
    boxSizing: 'border-box',
    background: '#fff',
    marginTop: 6,
    transition: 'border-color 0.15s',
  };

  const labelStyle: React.CSSProperties = {
    display: 'block',
    fontSize: 11,
    fontWeight: 600,
    color: '#4c5870',
    marginBottom: 14,
  };

  return (
    <form action={action}>
      {state?.error && (
        <div
          style={{
            background: '#fdf2f2',
            border: '1px solid #f5c6c6',
            borderRadius: 7,
            padding: '10px 12px',
            marginBottom: 16,
            fontSize: 12,
            color: '#b32626',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <span>⚠</span> {state.error}
        </div>
      )}

      <label style={labelStyle}>
        Email address
        <input
          name="email"
          type="email"
          required
          autoComplete="email"
          placeholder="you@tenasset.com.hk"
          style={inputStyle}
        />
      </label>

      <label style={labelStyle}>
        Password
        <div style={{ position: 'relative', marginTop: 6 }}>
          <input
            name="password"
            type={showPassword ? 'text' : 'password'}
            required
            autoComplete="current-password"
            placeholder="Enter your password"
            style={{ ...inputStyle, marginTop: 0, paddingRight: 40 }}
          />
          <button
            type="button"
            onClick={() => setShowPassword((v) => !v)}
            style={{
              position: 'absolute',
              right: 10,
              top: '50%',
              transform: 'translateY(-50%)',
              border: 'none',
              background: 'transparent',
              cursor: 'pointer',
              color: '#9aabb8',
              fontSize: 13,
              padding: 4,
            }}
          >
            {showPassword ? '🙈' : '👁'}
          </button>
        </div>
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
          transition: 'background 0.15s',
          marginTop: 4,
        }}
      >
        {pending ? 'Signing in…' : 'Sign In'}
      </button>
    </form>
  );
}
