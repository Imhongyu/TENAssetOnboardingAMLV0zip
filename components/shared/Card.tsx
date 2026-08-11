import React from 'react';

interface CardProps {
  children: React.ReactNode;
  style?: React.CSSProperties;
  className?: string;
}

export function Card({ children, style, className }: CardProps) {
  return (
    <div
      className={className}
      style={{
        background: '#fff',
        border: '1px solid #e1e6ef',
        borderRadius: 10,
        boxShadow: '0 1px 3px rgba(20,35,60,0.04)',
        ...style,
      }}
    >
      {children}
    </div>
  );
}

interface CardHeaderProps {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
}

export function CardHeader({ title, subtitle, action }: CardHeaderProps) {
  return (
    <div
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        padding: '14px 16px',
        borderBottom: '1px solid #e1e6ef',
      }}
    >
      <div>
        <div style={{ fontSize: 14, fontWeight: 600, color: '#162238' }}>{title}</div>
        {subtitle && <div style={{ fontSize: 11, color: '#657086', marginTop: 2 }}>{subtitle}</div>}
      </div>
      {action && <div>{action}</div>}
    </div>
  );
}
