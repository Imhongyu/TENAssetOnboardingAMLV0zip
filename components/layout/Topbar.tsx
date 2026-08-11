'use client';
import React, { useState } from 'react';

interface TopbarProps {
  onNewCase: () => void;
}

const PAGE_TITLES: Record<string, string> = {
  dashboard: 'Account Opening / AML Assessment Workbench',
  cases: 'All Onboarding Cases',
  documents: 'Document Processing Queue',
  review: 'Compliance Review Queue',
  approvals: 'Approval Workbench',
  rules: 'Templates & Rules',
  reports: 'Management Reports',
  audit: 'System Audit Trail',
};

export function Topbar({ onNewCase }: TopbarProps) {
  const [search, setSearch] = useState('');

  return (
    <header
      style={{
        height: 72,
        background: '#fff',
        borderBottom: '1px solid #e1e6ef',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '0 24px',
        position: 'sticky',
        top: 0,
        zIndex: 50,
      }}
    >
      <div>
        <div className="eyebrow">TEN Asset Management Limited</div>
        <div style={{ fontSize: 17, fontWeight: 700, color: '#162238', marginTop: 2 }}>
          Account Opening / AML Assessment Workbench
        </div>
      </div>

      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search cases, clients, documents…"
          style={{
            width: 290,
            border: '1px solid #d8dfeb',
            borderRadius: 6,
            padding: '9px 12px',
            fontSize: 12,
            color: '#162238',
            outline: 'none',
          }}
        />

        <button
          style={{
            border: 'none',
            background: '#eef2f7',
            borderRadius: 7,
            padding: '9px 12px',
            position: 'relative',
            cursor: 'pointer',
            fontSize: 14,
          }}
        >
          🔔
          <span
            style={{
              position: 'absolute',
              right: 4,
              top: 2,
              background: '#d94141',
              color: '#fff',
              borderRadius: 10,
              fontSize: 9,
              padding: '1px 4px',
              fontWeight: 700,
            }}
          >
            3
          </span>
        </button>

        <button
          onClick={onNewCase}
          style={{
            background: '#1268e6',
            color: '#fff',
            border: 'none',
            borderRadius: 7,
            padding: '9px 16px',
            fontWeight: 600,
            fontSize: 12,
            cursor: 'pointer',
            whiteSpace: 'nowrap',
          }}
        >
          + New Case
        </button>
      </div>
    </header>
  );
}
