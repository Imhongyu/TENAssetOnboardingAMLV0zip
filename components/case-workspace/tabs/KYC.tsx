import React from 'react';

export function KYCTab() {
  return (
    <div style={{ padding: 16 }}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 12 }}>
        {/* Golden Client Record */}
        <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, padding: 14 }}>
          <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#657086', fontWeight: 600, marginBottom: 12 }}>
            Golden Client Record
          </div>
          {[
            { label: 'Legal Name', value: 'ABC Holdings Limited ✓', pass: true },
            { label: 'Registration No.', value: '72188415 ✓', pass: true },
            { label: 'Registered Address', value: 'Matched ✓', pass: true },
            { label: 'Business Nature', value: 'Investment Holding', pass: null },
            { label: 'Directors', value: 'David Chan, Emily Wong', pass: null },
            { label: 'UBOs', value: '2 verified', pass: null },
            { label: 'Incorporation Date', value: '12 Mar 2011', pass: null },
            { label: 'Share Capital', value: 'HKD 1,000,000', pass: null },
          ].map((row) => (
            <div key={row.label} style={{ display: 'flex', justifyContent: 'space-between', padding: '7px 0', borderBottom: '1px dashed #eef1f5', alignItems: 'center' }}>
              <span style={{ fontSize: 11, color: '#657086' }}>{row.label}</span>
              <strong style={{ fontSize: 11, color: row.pass === true ? '#1e9f61' : '#162238' }}>{row.value}</strong>
            </div>
          ))}
        </div>

        {/* Evidence Reconciliation */}
        <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, padding: 14 }}>
          <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#657086', fontWeight: 600, marginBottom: 12 }}>
            Evidence Reconciliation
          </div>
          <p style={{ fontSize: 12, color: '#2d3f56', lineHeight: 1.6, marginBottom: 12 }}>
            All identity fields are reconciled across incorporation documents, subscription agreement and bank evidence.
          </p>
          <div style={{ background: '#eefaf3', border: '1px solid #b7e5ca', borderRadius: 7, padding: 12, fontWeight: 700, color: '#15653a', fontSize: 12, marginBottom: 12 }}>
            ✓ No material KYC conflicts identified
          </div>
          <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#657086', fontWeight: 600, marginBottom: 8 }}>
            Document Sources Checked
          </div>
          {[
            { source: 'Certificate of Incorporation', field: 'Legal name, reg. no., address', status: '✓ Match' },
            { source: 'Subscription Agreement', field: 'Legal name, signatories', status: '✓ Match' },
            { source: 'Bank Statement – HSBC', field: 'Address, account holder', status: '✓ Match' },
            { source: 'Audited Financial Statements', field: 'Entity name, FY2025', status: '✓ Match' },
          ].map((r) => (
            <div key={r.source} style={{ display: 'grid', gridTemplateColumns: '1.4fr 1.6fr 70px', gap: 6, padding: '6px 0', borderBottom: '1px solid #eef1f5', alignItems: 'center' }}>
              <span style={{ fontSize: 10, color: '#162238', fontWeight: 500 }}>{r.source}</span>
              <span style={{ fontSize: 10, color: '#657086' }}>{r.field}</span>
              <span style={{ fontSize: 10, color: '#1e9f61', fontWeight: 600 }}>{r.status}</span>
            </div>
          ))}
        </div>
      </div>

      {/* UBO Details */}
      <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, padding: 14 }}>
        <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#657086', fontWeight: 600, marginBottom: 12 }}>
          Ultimate Beneficial Owners (UBO)
        </div>
        <table>
          <thead>
            <tr>
              {['Name', 'Nationality', 'Ownership %', 'ID Verified', 'Address Verified', 'PEP / Sanction Check'].map(h => <th key={h}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {[
              { name: 'David Chan Wai Keung', nat: 'HK', pct: '65%', idv: '✓', adv: '✓', pep: 'Clear' },
              { name: 'Emily Wong Mei Ling', nat: 'HK', pct: '35%', idv: '✓', adv: '✓', pep: 'Clear' },
            ].map(r => (
              <tr key={r.name}>
                <td style={{ fontWeight: 500 }}>{r.name}</td>
                <td>{r.nat}</td>
                <td>{r.pct}</td>
                <td style={{ color: '#1e9f61', fontWeight: 600 }}>{r.idv}</td>
                <td style={{ color: '#1e9f61', fontWeight: 600 }}>{r.adv}</td>
                <td><span style={{ background: '#dff4e8', color: '#167641', borderRadius: 4, padding: '2px 7px', fontSize: 10, fontWeight: 600 }}>{r.pep}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
