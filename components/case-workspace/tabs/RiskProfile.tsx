import React from 'react';

export function RiskProfileTab() {
  return (
    <div style={{ padding: 16 }}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, padding: 16 }}>
          <div style={{ fontSize: 10, color: '#657086', textTransform: 'uppercase', letterSpacing: '0.06em', fontWeight: 600, marginBottom: 6 }}>
            Corporate Client
          </div>
          <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 8 }}>Risk Profiling Questionnaire</div>
          <div style={{ fontSize: 34, fontWeight: 700, color: '#9ca3af', margin: '14px 0' }}>N/A</div>
          <p style={{ fontSize: 12, color: '#657086', lineHeight: 1.6 }}>
            Individual risk profiling questionnaire is not applicable to this corporate onboarding case. Corporate
            suitability is assessed through the applicable corporate onboarding and product assessment workflow.
          </p>
        </div>

        <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, padding: 16 }}>
          <div style={{ fontSize: 10, color: '#657086', textTransform: 'uppercase', letterSpacing: '0.06em', fontWeight: 600, marginBottom: 10 }}>
            Fund Risk Requirement
          </div>
          <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 6 }}>Silicon Alpha Global Fund</div>
          <div style={{ display: 'inline-block', background: '#e9e4ff', color: '#5b44bd', borderRadius: 5, padding: '3px 8px', fontSize: 11, fontWeight: 600, marginBottom: 12 }}>
            Aggressive 4
          </div>
          <p style={{ fontSize: 12, color: '#657086', lineHeight: 1.6 }}>
            Corporate client suitability for Silicon Alpha Global Fund is assessed through the corporate
            onboarding workflow and applicable product assessment requirements.
          </p>
          <div style={{ marginTop: 12, padding: '10px 12px', background: '#eefaf3', border: '1px solid #b7e5ca', borderRadius: 7, fontSize: 11, color: '#15653a', fontWeight: 600 }}>
            ✓ Corporate suitability requirements met
          </div>
        </div>
      </div>
    </div>
  );
}
