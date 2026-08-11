import React from 'react';
import { KPICard } from '@/components/dashboard/KPICard';

const TOP_EXCEPTIONS = [
  { exception: 'Missing SOW evidence', cases: 8, pct: 26 },
  { exception: 'Expired address proof', cases: 5, pct: 16 },
  { exception: 'PI evidence insufficient', cases: 3, pct: 10 },
  { exception: 'Risk profile mismatch', cases: 2, pct: 6 },
  { exception: 'Incomplete UBO declaration', cases: 2, pct: 6 },
];

const MONTHLY = [
  { month: 'Mar 2026', new: 28, approved: 24, rejected: 1, avgDays: '1.9d' },
  { month: 'Apr 2026', new: 31, approved: 26, rejected: 2, avgDays: '1.7d' },
  { month: 'May 2026', new: 25, approved: 22, rejected: 1, avgDays: '2.1d' },
  { month: 'Jun 2026', new: 33, approved: 28, rejected: 2, avgDays: '1.6d' },
  { month: 'Jul 2026', new: 29, approved: 25, rejected: 1, avgDays: '1.8d' },
  { month: 'Aug 2026', new: 31, approved: 22, rejected: 2, avgDays: '1.8d' },
];

export function ReportsView() {
  const maxNew = Math.max(...MONTHLY.map(m => m.new));
  return (
    <div style={{ padding: 20 }}>
      <div style={{ marginBottom: 16 }}>
        <div style={{ fontSize: 16, fontWeight: 700 }}>Management Reports</div>
        <div style={{ fontSize: 11, color: '#657086', marginTop: 2 }}>Operational and compliance analytics · MTD: August 2026</div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 12, marginBottom: 16 }}>
        <KPICard label="New Cases MTD" value={31} />
        <KPICard label="Approved" value={22} variant="success" sub="71% approval rate" />
        <KPICard label="Pending" value={7} variant="warn" />
        <KPICard label="Rejected / Withdrawn" value={2} variant="danger" />
        <KPICard label="Avg Turnaround" value="1.8d" variant="success" sub="Target: 2 days" />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, marginBottom: 14 }}>
        {/* Monthly chart */}
        <div style={{ background: '#fff', border: '1px solid #e1e6ef', borderRadius: 10, padding: 16, boxShadow: '0 1px 3px rgba(20,35,60,0.04)' }}>
          <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 14 }}>Monthly Case Volumes</div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', height: 140 }}>
            {MONTHLY.map(m => (
              <div key={m.month} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
                <div style={{ display: 'flex', gap: 2, alignItems: 'flex-end', height: 110 }}>
                  <div style={{ width: 12, background: '#1268e6', borderRadius: '2px 2px 0 0', height: `${(m.new / maxNew) * 100}%` }} title={`New: ${m.new}`} />
                  <div style={{ width: 12, background: '#1e9f61', borderRadius: '2px 2px 0 0', height: `${(m.approved / maxNew) * 100}%` }} title={`Approved: ${m.approved}`} />
                </div>
                <div style={{ fontSize: 9, color: '#657086', textAlign: 'center', whiteSpace: 'nowrap' }}>{m.month.split(' ')[0]}</div>
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 14, marginTop: 10, fontSize: 10, color: '#657086' }}>
            <span style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
              <span style={{ display: 'inline-block', width: 10, height: 10, background: '#1268e6', borderRadius: 2 }} />New Cases
            </span>
            <span style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
              <span style={{ display: 'inline-block', width: 10, height: 10, background: '#1e9f61', borderRadius: 2 }} />Approved
            </span>
          </div>
        </div>

        {/* Top exceptions */}
        <div style={{ background: '#fff', border: '1px solid #e1e6ef', borderRadius: 10, padding: 16, boxShadow: '0 1px 3px rgba(20,35,60,0.04)' }}>
          <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 14 }}>Top Exception Types</div>
          {TOP_EXCEPTIONS.map(e => (
            <div key={e.exception} style={{ marginBottom: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 4 }}>
                <span>{e.exception}</span>
                <strong>{e.cases} cases</strong>
              </div>
              <div style={{ height: 6, background: '#e1e6ef', borderRadius: 3, overflow: 'hidden' }}>
                <div style={{ height: '100%', width: `${e.pct * 3}%`, background: e.cases >= 5 ? '#e49a15' : '#1268e6', borderRadius: 3 }} />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Breakdown table */}
      <div style={{ background: '#fff', border: '1px solid #e1e6ef', borderRadius: 10, overflow: 'hidden', boxShadow: '0 1px 3px rgba(20,35,60,0.04)' }}>
        <div style={{ padding: '12px 16px', borderBottom: '1px solid #e1e6ef', fontSize: 12, fontWeight: 700 }}>Monthly Breakdown</div>
        <table>
          <thead>
            <tr>
              {['Month', 'New Cases', 'Approved', 'Pending', 'Rejected', 'Approval Rate', 'Avg Days'].map(h => <th key={h}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {MONTHLY.map(m => (
              <tr key={m.month}>
                <td style={{ fontWeight: 500 }}>{m.month}</td>
                <td>{m.new}</td>
                <td style={{ color: '#1e9f61', fontWeight: 600 }}>{m.approved}</td>
                <td style={{ color: '#e49a15' }}>{m.new - m.approved - m.rejected}</td>
                <td style={{ color: '#d94141' }}>{m.rejected}</td>
                <td style={{ color: '#1e9f61', fontWeight: 600 }}>{Math.round((m.approved / m.new) * 100)}%</td>
                <td style={{ color: '#657086' }}>{m.avgDays}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
