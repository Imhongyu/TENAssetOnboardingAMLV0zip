import React from 'react';

interface KPICardProps {
  label: string;
  value: string | number;
  sub?: string;
  variant?: 'default' | 'danger' | 'success' | 'warn';
}

const variantColor: Record<string, string> = {
  default: '#162238',
  danger: '#d94141',
  success: '#1e9f61',
  warn: '#e49a15',
};

export function KPICard({ label, value, sub, variant = 'default' }: KPICardProps) {
  return (
    <div
      style={{
        background: '#fff',
        border: '1px solid #e1e6ef',
        borderRadius: 10,
        padding: '14px 16px',
        boxShadow: '0 1px 2px rgba(20,35,60,0.03)',
      }}
    >
      <div style={{ fontSize: 11, color: '#657086', fontWeight: 500, marginBottom: 6 }}>{label}</div>
      <div
        style={{
          fontSize: 28,
          fontWeight: 700,
          color: variantColor[variant],
          lineHeight: 1,
          marginBottom: 6,
        }}
      >
        {value}
      </div>
      {sub && <div style={{ fontSize: 10, color: '#657086' }}>{sub}</div>}
    </div>
  );
}
