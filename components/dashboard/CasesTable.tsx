'use client';
import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { CASES, type OnboardingCase } from '@/lib/data/cases';
import { StatusPill } from '@/components/shared/StatusPill';
import type { Case } from '@/types/database';

interface CasesTableProps {
  /** Live DB cases — shown above V0 demo cases */
  liveCases?: Case[];
  loading?: boolean;
}

export function CasesTable({ liveCases = [], loading = false }: CasesTableProps) {
  const router = useRouter();
  const [fundFilter, setFundFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');

  // V0 demo cases (always shown)
  const filteredV0 = CASES.filter((c) => {
    const fundOk = fundFilter === 'all' || c.fund === fundFilter;
    const statusOk = statusFilter === 'all' || c.status === statusFilter;
    return fundOk && statusOk;
  });

  const funds = [...new Set(CASES.map((c) => c.fund))];
  const statuses = [...new Set(CASES.map((c) => c.status))];

  const thStyle: React.CSSProperties = {
    fontSize: 10, fontWeight: 600, color: '#9aabb8', textTransform: 'uppercase',
    letterSpacing: '0.05em', padding: '8px 10px', textAlign: 'left', whiteSpace: 'nowrap',
  };

  const tdStyle: React.CSSProperties = {
    fontSize: 11, color: '#162238', padding: '9px 10px', borderBottom: '1px solid #f5f7fb',
    verticalAlign: 'middle',
  };

  return (
    <div
      style={{
        background: '#fff',
        border: '1px solid #e1e6ef',
        borderRadius: 10,
        boxShadow: '0 1px 3px rgba(20,35,60,0.04)',
        marginBottom: 14,
      }}
    >
      {/* Header */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          padding: '12px 16px',
          borderBottom: '1px solid #e1e6ef',
        }}
      >
        <div>
          <div style={{ fontSize: 13, fontWeight: 600 }}>Onboarding Cases</div>
          <div style={{ fontSize: 11, color: '#657086', marginTop: 2 }}>
            {liveCases.length > 0
              ? `${liveCases.length} live case${liveCases.length !== 1 ? 's' : ''} + V0 demo cases`
              : 'Live working queue · V0 demo cases shown below'}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <select
            value={fundFilter}
            onChange={(e) => setFundFilter(e.target.value)}
            style={{ border: '1px solid #d8dfeb', borderRadius: 6, padding: '7px 10px', fontSize: 11, background: '#fff', color: '#162238', cursor: 'pointer' }}
          >
            <option value="all">All Funds</option>
            {funds.map((f) => <option key={f} value={f}>{f}</option>)}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            style={{ border: '1px solid #d8dfeb', borderRadius: 6, padding: '7px 10px', fontSize: 11, background: '#fff', color: '#162238', cursor: 'pointer' }}
          >
            <option value="all">All Status</option>
            {statuses.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
      </div>

      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ background: '#fafbfd' }}>
              <th style={thStyle}>Case #</th>
              <th style={thStyle}>Client / Entity</th>
              <th style={thStyle}>Type</th>
              <th style={thStyle}>Fund</th>
              <th style={thStyle}>Subscription</th>
              <th style={thStyle}>Status</th>
              <th style={thStyle}>Owner</th>
              <th style={thStyle}>Updated</th>
            </tr>
          </thead>
          <tbody>
            {/* Live DB cases */}
            {loading && (
              <tr>
                <td colSpan={8} style={{ ...tdStyle, textAlign: 'center', color: '#9aabb8', padding: 16 }}>
                  Loading live cases…
                </td>
              </tr>
            )}

            {!loading && liveCases.length > 0 && liveCases.map((c) => {
              const fund = (c.funds as any);
              const assignee = (c.assignee as any);
              const subDisplay = c.subscription_amount
                ? new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(c.subscription_amount) +
                  ' ' + c.subscription_currency
                : '—';

              return (
                <tr
                  key={c.id}
                  onClick={() => router.push(`/cases/${c.id}`)}
                  style={{ cursor: 'pointer', transition: 'background 0.1s' }}
                  onMouseEnter={e => (e.currentTarget.style.background = '#f5f7fb')}
                  onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                >
                  <td style={tdStyle}>
                    <span style={{ fontWeight: 700, color: '#1268e6', fontFamily: 'monospace', fontSize: 10 }}>
                      {c.case_number}
                    </span>
                    <span style={{ marginLeft: 4, background: '#f0f5ff', color: '#3b5dbd', borderRadius: 3, padding: '1px 5px', fontSize: 8, fontWeight: 700 }}>
                      LIVE
                    </span>
                  </td>
                  <td style={{ ...tdStyle, fontWeight: 600 }}>{c.client_name}</td>
                  <td style={tdStyle}>
                    <span style={{ fontSize: 10, color: '#657086' }}>
                      {c.client_type === 'Corporate / Institutional' ? 'Corporate' : 'Individual'}
                    </span>
                  </td>
                  <td style={tdStyle}>{fund?.name ?? '—'}</td>
                  <td style={tdStyle}>{subDisplay}</td>
                  <td style={tdStyle}>
                    <StatusPill label={c.status} />
                  </td>
                  <td style={tdStyle}>{assignee?.full_name ?? 'Unassigned'}</td>
                  <td style={tdStyle}>
                    {new Date(c.updated_at).toLocaleDateString('en-HK', { day: '2-digit', month: 'short' })}
                  </td>
                </tr>
              );
            })}

            {/* V0 demo divider */}
            {liveCases.length > 0 && (
              <tr>
                <td
                  colSpan={8}
                  style={{
                    padding: '8px 10px',
                    background: '#f9fbff',
                    borderTop: '1px solid #e1e6ef',
                    borderBottom: '1px solid #e1e6ef',
                    fontSize: 9,
                    color: '#9aabb8',
                    textTransform: 'uppercase',
                    letterSpacing: '0.06em',
                    fontWeight: 600,
                  }}
                >
                  ▼ V0 Demo Cases (read-only prototype data)
                </td>
              </tr>
            )}

            {/* V0 demo cases */}
            {filteredV0.map((c: OnboardingCase) => (
              <tr key={c.id} style={{ opacity: liveCases.length > 0 ? 0.75 : 1 }}>
                <td style={tdStyle}>
                  <span style={{ fontWeight: 700, color: '#657086', fontFamily: 'monospace', fontSize: 10 }}>
                    {c.id}
                  </span>
                </td>
                <td style={{ ...tdStyle, fontWeight: 600 }}>{c.name}</td>
                <td style={tdStyle}>
                  <span style={{ fontSize: 10, color: '#657086' }}>
                    {c.type}
                  </span>
                </td>
                <td style={tdStyle}>{c.fund}</td>
                <td style={tdStyle}>{c.subscription}</td>
                <td style={tdStyle}>
                  <StatusPill label={c.status} />
                </td>
                <td style={tdStyle}>{c.owner}</td>
                <td style={tdStyle}>{c.createdAt}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div
        style={{
          padding: '8px 16px',
          borderTop: '1px solid #eef1f5',
          fontSize: 10,
          color: '#9aabb8',
          display: 'flex',
          justifyContent: 'space-between',
        }}
      >
        <span>
          {liveCases.length} live case{liveCases.length !== 1 ? 's' : ''} · {filteredV0.length} demo cases
        </span>
        <span>Click a live case row to open the case workspace</span>
      </div>
    </div>
  );
}
