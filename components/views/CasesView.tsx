import React from 'react';
import { CASES } from '@/lib/data/cases';
import { StatusPill } from '@/components/shared/StatusPill';

export function CasesView() {
  return (
    <div style={{ padding: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
        <div>
          <div style={{ fontSize: 16, fontWeight: 700 }}>All Onboarding Cases</div>
          <div style={{ fontSize: 11, color: '#657086', marginTop: 2 }}>All active and historical onboarding cases</div>
        </div>
        <button style={{ background: '#1268e6', color: '#fff', border: 'none', borderRadius: 7, padding: '9px 16px', fontWeight: 600, fontSize: 12, cursor: 'pointer' }}>
          + New Case
        </button>
      </div>

      <div style={{ background: '#fff', border: '1px solid #e1e6ef', borderRadius: 10, overflow: 'hidden', boxShadow: '0 1px 3px rgba(20,35,60,0.04)' }}>
        <div style={{ overflowX: 'auto' }}>
          <table>
            <thead>
              <tr>
                {['Case ID', 'Client / Entity', 'Type', 'Fund', 'Subscription', 'PI', 'AML Risk', 'Exceptions', 'Status', 'Owner', 'Created'].map(h => <th key={h}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {CASES.map(c => (
                <tr key={c.id} style={{ cursor: 'pointer' }}>
                  <td style={{ fontFamily: 'monospace', fontSize: 10, color: '#657086' }}>{c.id}</td>
                  <td style={{ fontWeight: 600, color: '#075fd5' }}>{c.name}</td>
                  <td>{c.type}</td>
                  <td style={{ color: '#657086', maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.fund}</td>
                  <td style={{ fontFamily: 'monospace', fontSize: 11 }}>{c.subscription}</td>
                  <td><StatusPill label={c.pi} /></td>
                  <td><StatusPill label={c.amlRisk} /></td>
                  <td style={{ color: c.exceptions > 0 ? '#e49a15' : '#657086', fontWeight: c.exceptions > 0 ? 700 : 400 }}>
                    {c.exceptions > 0 ? `⚠ ${c.exceptions}` : '—'}
                  </td>
                  <td><StatusPill label={c.status} /></td>
                  <td style={{ color: '#657086' }}>{c.owner}</td>
                  <td style={{ color: '#657086' }}>{c.createdAt}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
