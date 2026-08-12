import React from 'react';

interface NotYetAssessedTabProps {
  tabLabel: string;
}

export function NotYetAssessedTab({ tabLabel }: NotYetAssessedTabProps) {
  return (
    <div
      style={{
        padding: 40,
        textAlign: 'center',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 12,
      }}
    >
      <div
        style={{
          width: 52,
          height: 52,
          background: '#f5f7fb',
          borderRadius: '50%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: 22,
        }}
      >
        📋
      </div>
      <div style={{ fontSize: 14, fontWeight: 600, color: '#162238' }}>
        {tabLabel} — Not Yet Assessed
      </div>
      <div style={{ fontSize: 12, color: '#657086', maxWidth: 380, lineHeight: 1.6 }}>
        This assessment has not been started for this case. Full {tabLabel.toLowerCase()} functionality
        will be available in a future V1 phase as documents are submitted and reviewed.
      </div>
      <div
        style={{
          background: '#f5f7fb',
          border: '1px solid #e1e6ef',
          borderRadius: 8,
          padding: '10px 16px',
          fontSize: 11,
          color: '#9aabb8',
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          marginTop: 4,
        }}
      >
        <span>ℹ</span>
        <span>To view the full V0 demo workspace, access the ABC Holdings demo case from the Cases view.</span>
      </div>
    </div>
  );
}
