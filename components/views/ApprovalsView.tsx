'use client';
import React, { useState } from 'react';

export function ApprovalsView() {
  const [approved, setApproved] = useState(false);

  return (
    <div style={{ padding: 20 }}>
      <div style={{ marginBottom: 16 }}>
        <div style={{ fontSize: 16, fontWeight: 700 }}>Approval Workbench</div>
        <div style={{ fontSize: 11, color: '#657086', marginTop: 2 }}>Human approval only — AI recommendation is advisory</div>
      </div>

      {approved ? (
        <div style={{ background: '#eefaf3', border: '1px solid #b7e5ca', borderRadius: 12, padding: 30, textAlign: 'center' }}>
          <div style={{ fontSize: 28, marginBottom: 8 }}>✓</div>
          <div style={{ fontSize: 18, fontWeight: 700, color: '#15653a', marginBottom: 6 }}>Onboarding Approved</div>
          <div style={{ fontSize: 12, color: '#1e9f61', marginBottom: 16 }}>ABC Holdings Limited · TAML-2026-0087 · Approved by Loretta Cheung · 10 Aug 2026</div>
          <div style={{ fontSize: 11, color: '#657086' }}>Approval recorded in the immutable audit trail. Account opening instructions will be issued.</div>
        </div>
      ) : (
        <div style={{ background: '#fff', border: '1px solid #e1e6ef', borderRadius: 10, overflow: 'hidden', boxShadow: '0 1px 3px rgba(20,35,60,0.04)' }}>
          <div style={{ padding: '14px 18px', borderBottom: '1px solid #e1e6ef', background: '#fafbfc' }}>
            <div style={{ fontSize: 13, fontWeight: 700 }}>ABC Holdings Limited — TAML-2026-0087</div>
            <div style={{ fontSize: 11, color: '#657086', marginTop: 2 }}>Corporate · Silicon Alpha Global Fund · USD 5,000,000 · Compliance Review Completed</div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 0 }}>
            {/* Case summary */}
            <div style={{ padding: '16px 18px', borderRight: '1px solid #e1e6ef' }}>
              <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#657086', fontWeight: 600, marginBottom: 12 }}>Case Summary</div>
              {[
                { label: 'Overall AML Risk', value: 'Medium', color: '#e49a15' },
                { label: 'Open Exceptions', value: '0 (all resolved)', color: '#1e9f61' },
                { label: 'PI Status', value: 'Pass', color: '#1e9f61' },
                { label: 'Documents', value: '14 / 14', color: '#1e9f61' },
                { label: 'Form Completion', value: '96%', color: '#e49a15' },
                { label: 'AML Score', value: '23 — Medium', color: '#e49a15' },
              ].map(r => (
                <div key={r.label} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px dashed #eef1f5' }}>
                  <span style={{ fontSize: 11, color: '#657086' }}>{r.label}</span>
                  <strong style={{ fontSize: 11, color: r.color }}>{r.value}</strong>
                </div>
              ))}
            </div>

            {/* Control summary */}
            <div style={{ padding: '16px 18px', borderRight: '1px solid #e1e6ef' }}>
              <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#657086', fontWeight: 600, marginBottom: 12 }}>Control Summary</div>
              {[
                { label: 'KYC / Identity', value: '✓ Passed', color: '#1e9f61' },
                { label: 'Professional Investor', value: '✓ Passed', color: '#1e9f61' },
                { label: 'AML Assessment', value: '✓ Completed', color: '#1e9f61' },
                { label: 'Document Review', value: '✓ Passed', color: '#1e9f61' },
                { label: 'Exceptions', value: '✓ All Resolved', color: '#1e9f61' },
                { label: 'Firm Rules', value: '✓ Applied', color: '#1e9f61' },
              ].map(r => (
                <div key={r.label} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px dashed #eef1f5' }}>
                  <span style={{ fontSize: 11, color: '#657086' }}>{r.label}</span>
                  <strong style={{ fontSize: 11, color: r.color }}>{r.value}</strong>
                </div>
              ))}
              <div style={{ marginTop: 12, padding: 10, background: '#daeeff', borderRadius: 6, fontSize: 10, color: '#0a4da6' }}>
                <strong>AI Recommendation (Advisory):</strong> Ready for compliance approval. All automated controls have passed. Human decision required.
              </div>
            </div>

            {/* Decision */}
            <div style={{ padding: '16px 18px' }}>
              <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#657086', fontWeight: 600, marginBottom: 12 }}>Decision</div>
              <div style={{ fontSize: 11, color: '#657086', lineHeight: 1.6, marginBottom: 16 }}>
                This approval is a human-only decision. AI recommendation is advisory only. The approving officer
                takes full regulatory responsibility for this onboarding decision.
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <button
                  onClick={() => setApproved(true)}
                  style={{ border: 'none', background: '#1e9f61', color: '#fff', borderRadius: 8, padding: '12px 18px', fontWeight: 700, fontSize: 13, cursor: 'pointer' }}
                >
                  ✓ Approve Onboarding
                </button>
                <button
                  style={{ border: 'none', background: '#eef2f7', color: '#22324e', borderRadius: 8, padding: '11px 18px', fontWeight: 600, fontSize: 12, cursor: 'pointer' }}
                  onClick={() => alert('V0 demo: "Request More Info" — In V1 this will send a structured client information request.')}
                >
                  Request More Info
                </button>
                <button
                  style={{ border: 'none', background: '#fde2e2', color: '#b32626', borderRadius: 8, padding: '11px 18px', fontWeight: 600, fontSize: 12, cursor: 'pointer' }}
                  onClick={() => alert('V0 demo: "Decline Onboarding" — In V1 this will trigger the formal rejection workflow.')}
                >
                  Decline Onboarding
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
