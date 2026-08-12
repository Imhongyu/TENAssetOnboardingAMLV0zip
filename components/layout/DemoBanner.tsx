import React from 'react';

export function DemoBanner() {
  return (
    <div
      style={{
        background: '#fffbeb',
        borderBottom: '1px solid #f7c948',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        padding: '6px 20px',
        fontSize: 11,
        color: '#7a5a00',
        letterSpacing: '0.04em',
        flexShrink: 0,
      }}
    >
      <span
        style={{
          display: 'inline-block',
          width: 6,
          height: 6,
          borderRadius: '50%',
          background: '#d97706',
          flexShrink: 0,
        }}
      />
      <span style={{ fontWeight: 600, textTransform: 'uppercase', fontSize: 10 }}>
        DEMO / DEVELOPMENT ENVIRONMENT
      </span>
      <span style={{ color: '#b07a10', fontSize: 10 }}>—</span>
      <span style={{ fontSize: 10 }}>
        DO NOT UPLOAD REAL CLIENT PERSONAL DATA. All data on this system is synthetic / dummy only.
      </span>
    </div>
  );
}
