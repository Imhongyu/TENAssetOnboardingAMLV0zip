'use client';
import React, { useState } from 'react';
import { CASES, type OnboardingCase } from '@/lib/data/cases';
import { StatusPill } from '@/components/shared/StatusPill';

export function CasesTable() {
  const [fundFilter, setFundFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');

  const filtered = CASES.filter((c) => {
    const fundOk = fundFilter === 'all' || c.fund === fundFilter;
    const statusOk = statusFilter === 'all' || c.status === statusFilter;
    return fundOk && statusOk;
  });

  const funds = [...new Set(CASES.map((c) => c.fund))];
  const statuses = [...new Set(CASES.map((c) => c.status))];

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
          <div style={{ fontSize: 11, color: '#657086', marginTop: 2 }}>Live working queue</div>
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

      {/* Table */}
      <div style={{ overflowX: 'auto' }}>
        <table style={{ minWidth: 820 }}>
          <thead>
            <tr>
              {['Client / Entity', 'Type', 'Fund', 'Subscription', 'PI', 'Risk Profile', 'AML Risk', 'Exceptions', 'Status'].map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filtered.map((c) => (
              <CaseRow key={c.id} c={c} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function CaseRow({ c }: { c: OnboardingCase }) {
  return (
    <tr style={{ cursor: 'pointer' }} className="hover-row">
      <td>
        <span style={{ color: '#075fd5', fontWeight: 600, fontSize: 11 }}>{c.name}</span>
      </td>
      <td>{c.type}</td>
      <td style={{ color: '#657086', maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.fund}</td>
      <td style={{ fontFamily: 'monospace', fontSize: 11 }}>{c.subscription}</td>
      <td><StatusPill label={c.pi} /></td>
      <td>{c.riskProfile === 'N/A' ? <span style={{ color: '#9ca3af' }}>N/A</span> : <StatusPill label={c.riskProfile} variant="purple" />}</td>
      <td><StatusPill label={c.amlRisk} /></td>
      <td style={{ color: c.exceptions > 0 ? '#e49a15' : '#657086', fontWeight: c.exceptions > 0 ? 700 : 400 }}>
        {c.exceptions > 0 ? `⚠ ${c.exceptions}` : '—'}
      </td>
      <td><StatusPill label={c.status} /></td>
    </tr>
  );
}
