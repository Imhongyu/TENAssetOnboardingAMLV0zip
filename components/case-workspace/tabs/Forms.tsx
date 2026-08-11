import React from 'react';

type FormStatus = 'Draft' | 'AI Prepared' | 'Pending Compliance Review' | 'Ready for Execution' | 'Completed';

interface FormEntry {
  name: string;
  completion: string;
  missingFields: string[];
  exceptions: number;
  status: FormStatus;
  lastUpdated: string;
  reviewer?: string;
}

const FORMS: FormEntry[] = [
  {
    name: 'Subscription Agreement',
    completion: '98%',
    missingFields: ['Section 4.2 — Authorised signatory countersignature'],
    exceptions: 1,
    status: 'Pending Compliance Review',
    lastUpdated: '10 Aug 2026  10:30',
    reviewer: 'Loretta Cheung',
  },
  {
    name: 'Assessment Form for Corporate Professional Investor',
    completion: '100%',
    missingFields: [],
    exceptions: 0,
    status: 'Ready for Execution',
    lastUpdated: '10 Aug 2026  10:20',
    reviewer: 'Loretta Cheung',
  },
  {
    name: 'Investment Risk Profiling Questionnaire',
    completion: '100%',
    missingFields: [],
    exceptions: 0,
    status: 'Completed',
    lastUpdated: '10 Aug 2026  10:15',
    reviewer: 'Loretta Cheung',
  },
  {
    name: 'AML Risk Assessment Questionnaire',
    completion: '100%',
    missingFields: [],
    exceptions: 2,
    status: 'Pending Compliance Review',
    lastUpdated: '10 Aug 2026  10:28',
    reviewer: 'Loretta Cheung',
  },
  {
    name: 'Draft AML Report',
    completion: '95%',
    missingFields: ['Compliance officer sign-off', 'Final AML risk conclusion'],
    exceptions: 0,
    status: 'AI Prepared',
    lastUpdated: '10 Aug 2026  10:28',
  },
];

const statusStyle: Record<FormStatus, React.CSSProperties> = {
  'Draft': { background: '#f0f2f5', color: '#4b5870' },
  'AI Prepared': { background: '#daeeff', color: '#0a4da6' },
  'Pending Compliance Review': { background: '#fff0d5', color: '#a76300' },
  'Ready for Execution': { background: '#dff4e8', color: '#167641' },
  'Completed': { background: '#dff4e8', color: '#167641' },
};

export function FormsTab() {
  return (
    <div style={{ padding: 16 }}>
      {/* Summary bar */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10, marginBottom: 14 }}>
        {[
          { label: 'Total Forms', value: FORMS.length, color: '#162238' },
          { label: 'Ready / Complete', value: FORMS.filter(f => f.status === 'Ready for Execution' || f.status === 'Completed').length, color: '#1e9f61' },
          { label: 'Pending Review', value: FORMS.filter(f => f.status === 'Pending Compliance Review').length, color: '#e49a15' },
          { label: 'Total Exceptions', value: FORMS.reduce((s, f) => s + f.exceptions, 0), color: '#d94141' },
        ].map(s => (
          <div key={s.label} style={{ border: '1px solid #e1e6ef', borderRadius: 7, padding: '10px 12px', textAlign: 'center', background: '#fff' }}>
            <div style={{ fontSize: 20, fontWeight: 700, color: s.color }}>{s.value}</div>
            <div style={{ fontSize: 10, color: '#657086', marginTop: 2 }}>{s.label}</div>
          </div>
        ))}
      </div>

      {/* Table */}
      <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, overflow: 'hidden', marginBottom: 14 }}>
        <div style={{ padding: '11px 14px', borderBottom: '1px solid #e1e6ef', display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#fafbfc' }}>
          <div style={{ fontSize: 11, fontWeight: 700 }}>Form Completion Status</div>
          <button style={{ border: 'none', background: '#eef2f7', borderRadius: 6, padding: '6px 10px', fontSize: 11, fontWeight: 600, cursor: 'pointer', color: '#22324e' }}>
            Generate All Forms
          </button>
        </div>
        <table>
          <thead>
            <tr>
              {['Form', 'Completion', 'Missing Fields', 'Exceptions', 'Status', 'Last Updated', 'Reviewer', 'Action'].map(h => <th key={h}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {FORMS.map(f => (
              <tr key={f.name}>
                <td style={{ fontWeight: 500, maxWidth: 220 }}>{f.name}</td>
                <td>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <div style={{ width: 48, height: 5, background: '#e1e6ef', borderRadius: 3, overflow: 'hidden' }}>
                      <div style={{ height: '100%', width: f.completion, background: f.completion === '100%' ? '#1e9f61' : '#1268e6', borderRadius: 3 }} />
                    </div>
                    <span style={{ fontSize: 11, fontWeight: 600, color: f.completion === '100%' ? '#1e9f61' : '#162238' }}>{f.completion}</span>
                  </div>
                </td>
                <td>
                  {f.missingFields.length === 0
                    ? <span style={{ color: '#1e9f61', fontSize: 10 }}>None</span>
                    : <div>
                        {f.missingFields.map((m, i) => (
                          <div key={i} style={{ fontSize: 10, color: '#996000' }}>• {m}</div>
                        ))}
                      </div>
                  }
                </td>
                <td style={{ color: f.exceptions > 0 ? '#e49a15' : '#657086', fontWeight: f.exceptions > 0 ? 700 : 400 }}>
                  {f.exceptions > 0 ? `⚠ ${f.exceptions}` : '—'}
                </td>
                <td>
                  <span style={{ borderRadius: 4, padding: '3px 7px', fontSize: 9, fontWeight: 700, ...statusStyle[f.status] }}>
                    {f.status}
                  </span>
                </td>
                <td style={{ color: '#657086', fontSize: 10, fontFamily: 'monospace' }}>{f.lastUpdated}</td>
                <td style={{ color: '#657086', fontSize: 11 }}>{f.reviewer ?? '—'}</td>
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

      {/* Overall progress */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, padding: 12 }}>
          <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#657086', fontWeight: 600, marginBottom: 8 }}>
            Overall Completion
          </div>
          <div style={{ fontSize: 28, fontWeight: 700, color: '#e49a15', marginBottom: 4 }}>96%</div>
          <div style={{ height: 6, background: '#e1e6ef', borderRadius: 3, overflow: 'hidden' }}>
            <div style={{ height: '100%', width: '96%', background: '#1268e6', borderRadius: 3 }} />
          </div>
          <div style={{ fontSize: 10, color: '#657086', marginTop: 6 }}>2 forms pending compliance review · 1 missing field</div>
        </div>
        <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, padding: 12 }}>
          <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#657086', fontWeight: 600, marginBottom: 8 }}>
            Next Actions
          </div>
          {[
            'Obtain countersignature on Subscription Agreement',
            'Compliance officer to sign AML Report',
            'Complete AML Risk Assessment review',
            'Archive all completed forms post-approval',
          ].map(a => (
            <div key={a} style={{ fontSize: 11, color: '#162238', padding: '5px 0', borderBottom: '1px dashed #eef1f5', display: 'flex', gap: 6 }}>
              <span style={{ color: '#1268e6', fontWeight: 700 }}>→</span> {a}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
