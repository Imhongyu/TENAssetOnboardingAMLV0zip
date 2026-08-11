import React from 'react';

type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';

interface ButtonProps {
  children: React.ReactNode;
  variant?: ButtonVariant;
  onClick?: () => void;
  size?: 'sm' | 'md';
  disabled?: boolean;
  style?: React.CSSProperties;
}

const variantStyles: Record<ButtonVariant, React.CSSProperties> = {
  primary: { background: '#1268e6', color: '#fff', border: 'none' },
  secondary: { background: '#eef2f7', color: '#22324e', border: 'none' },
  danger: { background: '#fde2e2', color: '#b32626', border: 'none' },
  ghost: { background: 'transparent', color: '#1268e6', border: '1px solid #cfe0fb' },
};

export function Button({ children, variant = 'secondary', onClick, size = 'md', disabled, style }: ButtonProps) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      style={{
        borderRadius: 7,
        padding: size === 'sm' ? '7px 12px' : '9px 14px',
        fontWeight: 600,
        fontSize: size === 'sm' ? 11 : 12,
        cursor: disabled ? 'default' : 'pointer',
        opacity: disabled ? 0.55 : 1,
        transition: 'opacity 0.15s',
        whiteSpace: 'nowrap',
        ...variantStyles[variant],
        ...style,
      }}
    >
      {children}
    </button>
  );
}
