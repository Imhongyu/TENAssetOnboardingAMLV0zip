import React from 'react';

type PillVariant = 'green' | 'amber' | 'red' | 'purple' | 'blue' | 'gray';

interface StatusPillProps {
  label: string;
  variant?: PillVariant;
  size?: 'sm' | 'md';
}

function getVariant(label: string): PillVariant {
  const l = label.toLowerCase();
  if (l.includes('pass') || l.includes('ready') || l.includes('low') || l.includes('complete') || l.includes('active')) return 'green';
  if (l.includes('review') || l.includes('medium') || l.includes('pending') || l.includes('draft') || l.includes('progress')) return 'amber';
  if (l.includes('fail') || l.includes('critical') || l.includes('high') || l.includes('suspend') || l.includes('reject')) return 'red';
  if (l.includes('aggressive') || l.includes('growth') || l.includes('balanced')) return 'purple';
  return 'gray';
}

const variantStyles: Record<PillVariant, React.CSSProperties> = {
  green: { background: '#dff4e8', color: '#167641' },
  amber: { background: '#fff0d5', color: '#a76300' },
  red: { background: '#fde2e2', color: '#b32626' },
  purple: { background: '#e9e4ff', color: '#5b44bd' },
  blue: { background: '#daeeff', color: '#0a4da6' },
  gray: { background: '#f0f2f5', color: '#4b5870' },
};

export function StatusPill({ label, variant, size = 'sm' }: StatusPillProps) {
  const v = variant ?? getVariant(label);
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        borderRadius: 5,
        padding: size === 'sm' ? '3px 7px' : '5px 10px',
        fontSize: size === 'sm' ? 10 : 11,
        fontWeight: 600,
        letterSpacing: '0.02em',
        whiteSpace: 'nowrap',
        ...variantStyles[v],
      }}
    >
      {label}
    </span>
  );
}
