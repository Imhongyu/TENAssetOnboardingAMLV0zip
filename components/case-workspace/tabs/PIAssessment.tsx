import React from 'react';

export function PIAssessmentTab() {
  return (
    <div style={{ padding: 16 }}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 14 }}>
        {/* Investor type */}
        <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, padding: 16 }}>
          <div style={{ fontSize: 10, color: '#657086', textTransform: 'uppercase', letterSpacing: '0.06em', fontWeight: 600, marginBottom: 6 }}>
            Investor Type
          </div>
          <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 4 }}>Corporate / Institutional</div>
          <div style={{ fontSize: 11, color: '#657086', marginBottom: 14 }}>
            Threshold: HKD 8m portfolio <em>or</em> HKD 40m total assets
          </div>
          <div style={{ background: '#eefaf3', border: '1px solid #b7e5ca', borderRadius: 7, padding: 12, fontWeight: 700, color: '#15653a', fontSize: 12 }}>
            ✓ PROFESSIONAL INVESTOR — PASS
          </div>
          <div style={{ marginTop: 10, fontSize: 10, color: '#657086' }}>
            Assessed under Securities and Futures Ordinance (Cap. 571), Schedule 1, para. 15(1)(b)
          </div>
        </div>

        {/* Qualifying portfolio */}
        <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, padding: 16 }}>
          <div style={{ fontSize: 10, color: '#657086', textTransform: 'uppercase', letterSpacing: '0.06em', fontWeight: 600, marginBottom: 6 }}>
            Total Qualifying Portfolio
            <span style={{ marginLeft: 8, background: '#daeeff', color: '#0a4da6', borderRadius: 4, padding: '1px 6px', fontSize: 9, fontWeight: 600 }}>Calculation Engine</span>
          </div>
          <div style={{ fontSize: 32, fontWeight: 700, color: '#1e9f61', margin: '8px 0' }}>HKD 52.4m</div>
          <div style={{ fontSize: 11, color: '#1e9f61', fontWeight: 600, marginBottom: 4 }}>Above HKD 8m threshold</div>
          <div style={{ fontSize: 11, color: '#657086' }}>Portfolio exceeds threshold by 6.55× · Surplus: HKD 44.4m</div>
        </div>
      </div>

      {/* Evidence table */}
      <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, overflow: 'hidden' }}>
        <div style={{ padding: '12px 14px', borderBottom: '1px solid #e1e6ef', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ fontSize: 11, fontWeight: 700 }}>Qualifying Asset Calculation</div>
          <span style={{ background: '#daeeff', color: '#0a4da6', borderRadius: 4, padding: '2px 6px', fontSize: 9, fontWeight: 600 }}>Calculation Engine · Evidence-Supported</span>
        </div>
        <table>
          <thead>
            <tr>
              {['Evidence Document', 'Description', 'Currency', 'Amount', 'FX Rate', 'HKD Equivalent', 'Qualifying'].map(h => <th key={h}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {[
              { doc: 'Audited Financial Statements', desc: 'Investment portfolio FY2025', ccy: 'HKD', amt: '48,000,000', fx: '1.00', hkd: '48,000,000', q: true },
              { doc: 'HSBC Securities Account', desc: 'Brokerage account balance', ccy: 'HKD', amt: '4,400,000', fx: '1.00', hkd: '4,400,000', q: true },
              { doc: 'HSBC Bank Statement', desc: 'Cash deposit (excluded)', ccy: 'HKD', amt: '10,750,860', fx: '1.00', hkd: '—', q: false },
            ].map(r => (
              <tr key={r.doc}>
                <td style={{ fontWeight: 500, color: '#162238' }}>{r.doc}</td>
                <td style={{ color: '#657086' }}>{r.desc}</td>
                <td>{r.ccy}</td>
                <td style={{ textAlign: 'right', fontFamily: 'monospace' }}>{r.amt}</td>
                <td style={{ textAlign: 'right', fontFamily: 'monospace' }}>{r.fx}</td>
                <td style={{ textAlign: 'right', fontFamily: 'monospace', fontWeight: r.q ? 600 : 400, color: r.q ? '#162238' : '#657086' }}>{r.hkd}</td>
                <td style={{ textAlign: 'center', color: r.q ? '#1e9f61' : '#657086', fontWeight: 700 }}>{r.q ? '✓' : '—'}</td>
              </tr>
            ))}
            <tr style={{ background: '#fafbfc' }}>
              <td colSpan={5} style={{ fontWeight: 700, textAlign: 'right', paddingRight: 12 }}>Total Qualifying Portfolio</td>
              <td style={{ fontWeight: 700, textAlign: 'right', fontFamily: 'monospace', color: '#1e9f61' }}>52,400,000</td>
              <td style={{ textAlign: 'center', color: '#1e9f61', fontWeight: 700 }}>✓</td>
            </tr>
          </tbody>
        </table>
        <div style={{ padding: '10px 14px', fontSize: 10, color: '#657086', borderTop: '1px solid #e1e6ef', background: '#fafbfc' }}>
          Cash deposits and current accounts are excluded from qualifying portfolio per SFC guidance. All figures verified against source documents by Calculation Engine.
        </div>
      </div>
    </div>
  );
}
