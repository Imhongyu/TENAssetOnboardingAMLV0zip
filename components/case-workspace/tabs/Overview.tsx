import React from 'react';

export function OverviewTab() {
  return (
    <div style={{ padding: 16, display: 'grid', gridTemplateColumns: '1fr 1fr 1.2fr', gap: 12 }}>
      {/* Onboarding Progress */}
      <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, padding: 14 }}>
        <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#657086', fontWeight: 600, marginBottom: 12 }}>
          Onboarding Progress
        </div>
        {[
          { label: 'Client Type', value: 'Corporate', style: {} },
          { label: 'Documents', value: '✓ 14 / 14', style: { color: '#1e9f61' } },
          { label: 'Identity / KYC', value: 'Passed', style: { color: '#1e9f61' } },
          { label: 'Address Proof', value: 'Valid · 34 days', style: { color: '#1e9f61' } },
          { label: 'PI Assessment', value: 'Passed', style: { color: '#1e9f61' } },
          { label: 'Risk Profile', value: 'N/A', style: { color: '#657086' } },
          { label: 'AML Assessment', value: 'Medium · 2 items', style: { color: '#e49a15' } },
          { label: 'Form Completion', value: '96%', style: { color: '#e49a15' } },
        ].map((row) => (
          <div key={row.label} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px dashed #eef1f5' }}>
            <span style={{ color: '#657086', fontSize: 11 }}>{row.label}</span>
            <strong style={{ fontSize: 11, ...row.style }}>{row.value}</strong>
          </div>
        ))}
      </div>

      {/* Key Information */}
      <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, padding: 14 }}>
        <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#657086', fontWeight: 600, marginBottom: 12 }}>
          Key Information
        </div>
        {[
          { label: 'Entity Type', value: 'Private Limited Company' },
          { label: 'Incorporation', value: 'Hong Kong' },
          { label: 'Business Nature', value: 'Investment Holding' },
          { label: 'UBOs', value: '2 Individuals' },
          { label: 'Decision Maker', value: 'Mr. David Chan' },
          { label: 'Source of Funds', value: 'Internal Cash / Dividends' },
          { label: 'Relationship Manager', value: 'Rachel Ng' },
          { label: 'Case Created', value: '10 Aug 2026' },
        ].map((row) => (
          <div key={row.label} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px dashed #eef1f5' }}>
            <span style={{ color: '#657086', fontSize: 11 }}>{row.label}</span>
            <strong style={{ fontSize: 11 }}>{row.value}</strong>
          </div>
        ))}
      </div>

      {/* AI Case Summary */}
      <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, padding: 14 }}>
        <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#657086', fontWeight: 600, marginBottom: 12 }}>
          AI Case Summary
          <span style={{ marginLeft: 8, background: '#daeeff', color: '#0a4da6', borderRadius: 4, padding: '1px 6px', fontSize: 9 }}>AI Prepared</span>
        </div>
        <p style={{ fontSize: 12, lineHeight: 1.6, color: '#2d3f56', marginBottom: 10 }}>
          ABC Holdings Limited is a Hong Kong incorporated private company. Professional Investor qualification is
          supported by qualifying portfolio evidence of approximately <strong>HKD 52.4m</strong>, exceeding the
          HKD 8m corporate threshold.
        </p>
        <p style={{ fontSize: 12, lineHeight: 1.6, color: '#2d3f56', marginBottom: 12 }}>
          AML risk is assessed as <strong style={{ color: '#e49a15' }}>Medium</strong> based on client profile
          and ownership structure. Two items require compliance review.
        </p>
        <div style={{ background: '#fff9ef', border: '1px solid #f1d8a5', borderRadius: 7, padding: 10 }}>
          <div style={{ fontWeight: 700, fontSize: 11, color: '#996000', marginBottom: 6 }}>Open Exceptions</div>
          <div style={{ fontSize: 11, color: '#4a3000', lineHeight: 1.7 }}>
            1. Source of Wealth explanation requires review.<br />
            2. AML ownership structure question requires review.
          </div>
        </div>
        <div style={{ marginTop: 10, fontSize: 10, color: '#657086' }}>
          ⚠ AI summary requires human review before approval. All evidence must be independently verified.
        </div>
      </div>
    </div>
  );
}
