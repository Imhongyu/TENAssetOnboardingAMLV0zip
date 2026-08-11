import React from 'react';
import { StatusPill } from '@/components/shared/StatusPill';

const FORMS = [
  { name: 'Subscription Agreement', completion: '98%', exceptions: 1, status: 'Compliance Review' as const, notes: 'Section 4.2 signature pending' },
  { name: 'Professional Investor Assessment', completion: '100%', exceptions: 0, status: 'Ready for Approval' as const, notes: 'All fields complete' },
  { name: 'AML Risk Assessment Questionnaire', completion: '100%', exceptions: 2, status: 'Compliance Review' as const, notes: 'See AML Assessment tab' },
  { name: 'AML Report (Draft)', completion: 'Draft Ready', exceptions: 0, status: 'Ready for Approval' as const, notes: 'Pending compliance sign-off' },
  { name: 'Corporate Suitability Assessment', completion: '100%', exceptions: 0, status: 'Ready for Approval' as const, notes: 'Complete' },
];

export function FormsTab() {
  return (
    <div style={{ padding: 16 }}>
      <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, overflow: 'hidden', marginBottom: 14 }}>
        <div style={{ padding: '12px 14px', borderBottom: '1px solid #e1e6ef', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ fontSize: 11, fontWeight: 700 }}>Form Completion Status</div>
          <button style={{ border: 'none', background: '#eef2f7', borderRadius: 6, padding: '6px 10px', fontSize: 11, fontWeight: 600, cursor: 'pointer', color: '#22324e' }}>
            Generate All Forms
          </button>
        </div>
        <table>
          <thead>
            <tr>
              {['Form', 'Completion', 'Exceptions', 'Status', 'Notes', 'Action'].map(h => <th key={h}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {FORMS.map(f => (
              <tr key={f.name}>
                <td style={{ fontWeight: 500 }}>{f.name}</td>
                <td style={{ fontWeight: 600, color: f.completion === '100%' || f.completion === 'Draft Ready' ? '#1e9f61' : '#e49a15' }}>{f.completion}</td>
                <td style={{ color: f.exceptions > 0 ? '#e49a15' : '#657086', fontWeight: f.exceptions > 0 ? 600 : 400 }}>{f.exceptions}</td>
                <td><StatusPill label={f.status} /></td>
                <td style={{ color: '#657086' }}>{f.notes}</td>
                <td>
                  <button style={{ border: 'none', background: '#eef2f7', borderRadius: 5, padding: '5px 9px', fontSize: 10, fontWeight: 600, cursor: 'pointer', color: '#22324e' }}>
                    Review
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, padding: 12 }}>
          <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#657086', fontWeight: 600, marginBottom: 8 }}>
            Overall Form Completion
          </div>
          <div style={{ fontSize: 28, fontWeight: 700, color: '#e49a15', marginBottom: 4 }}>96%</div>
          <div style={{ height: 6, background: '#e1e6ef', borderRadius: 3, overflow: 'hidden' }}>
            <div style={{ height: '100%', width: '96%', background: '#1268e6', borderRadius: 3 }} />
          </div>
          <div style={{ fontSize: 10, color: '#657086', marginTop: 6 }}>1 form pending compliance sign-off</div>
        </div>
        <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, padding: 12 }}>
          <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#657086', fontWeight: 600, marginBottom: 8 }}>
            Next Actions
          </div>
          {['Obtain countersignature on Subscription Agreement', 'Compliance officer to sign AML Report', 'Archive all completed forms'].map(a => (
            <div key={a} style={{ fontSize: 11, color: '#162238', padding: '5px 0', borderBottom: '1px dashed #eef1f5', display: 'flex', gap: 6 }}>
              <span style={{ color: '#1268e6', fontWeight: 700 }}>→</span> {a}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
