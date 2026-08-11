'use client';
import React, { useState } from 'react';

type AssessmentType = 'Evidence' | 'Calculation' | 'Firm Rule' | 'Compliance Judgment';
type JudgmentStatus = 'Pending Review' | 'Accepted' | 'Rejected' | 'Escalated';

const typeStyle: Record<AssessmentType, { bg: string; color: string }> = {
  'Evidence': { bg: '#daeeff', color: '#0a4da6' },
  'Calculation': { bg: '#e0f4fa', color: '#0e6f8e' },
  'Firm Rule': { bg: '#fff0d5', color: '#a76300' },
  'Compliance Judgment': { bg: '#e9e4ff', color: '#5b44bd' },
};

const judgmentStatusStyle: Record<JudgmentStatus, React.CSSProperties> = {
  'Pending Review': { background: '#fff0d5', color: '#a76300' },
  'Accepted': { background: '#dff4e8', color: '#167641' },
  'Rejected': { background: '#fde2e2', color: '#b32626' },
  'Escalated': { background: '#e9e4ff', color: '#5b44bd' },
};

function TypeBadge({ type }: { type: AssessmentType }) {
  const s = typeStyle[type];
  return (
    <span style={{ background: s.bg, color: s.color, borderRadius: 4, padding: '2px 7px', fontSize: 9, fontWeight: 700, whiteSpace: 'nowrap' }}>
      {type}
    </span>
  );
}

interface JudgmentItem {
  id: string;
  label: string;
  aiSuggestion: string;
  status: JudgmentStatus;
}

export function OverviewTab() {
  const [sowStatus, setSowStatus] = useState<JudgmentStatus>('Pending Review');
  const [showComment, setShowComment] = useState(false);
  const [comment, setComment] = useState('');

  return (
    <div style={{ padding: 16 }}>
      {/* Top 3-column grid */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1.2fr', gap: 12, marginBottom: 14 }}>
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
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#657086', fontWeight: 600 }}>
              AI Case Summary
            </div>
            <span style={{ background: '#daeeff', color: '#0a4da6', borderRadius: 4, padding: '2px 6px', fontSize: 9, fontWeight: 700 }}>AI Prepared</span>
          </div>
          <p style={{ fontSize: 12, lineHeight: 1.6, color: '#2d3f56', marginBottom: 10 }}>
            ABC Holdings Limited is a Hong Kong incorporated private company. Professional Investor qualification is
            supported by confirmed qualifying portfolio evidence of approximately <strong>HKD 52.4m</strong>,
            exceeding the HKD 8m corporate threshold.
          </p>
          <p style={{ fontSize: 12, lineHeight: 1.6, color: '#2d3f56', marginBottom: 10 }}>
            AML risk is assessed as <strong style={{ color: '#e49a15' }}>Medium</strong> (score: 23). An additional
            cash deposit of HKD 10.75m is pending eligibility review for PI qualification purposes.
          </p>
          <div style={{ background: '#fff9ef', border: '1px solid #f1d8a5', borderRadius: 7, padding: 10, marginBottom: 8 }}>
            <div style={{ fontWeight: 700, fontSize: 11, color: '#996000', marginBottom: 6 }}>Open Exceptions</div>
            <div style={{ fontSize: 11, color: '#4a3000', lineHeight: 1.7 }}>
              1. Source of Wealth explanation requires review.<br />
              2. AML ownership structure question requires review.
            </div>
          </div>
          <div style={{ fontSize: 10, color: '#657086' }}>
            ⚠ AI summary requires human review. All evidence must be independently verified.
          </div>
        </div>
      </div>

      {/* Assessment Summary */}
      <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, overflow: 'hidden', marginBottom: 14 }}>
        <div style={{ padding: '11px 14px', borderBottom: '1px solid #e1e6ef', background: '#fafbfc', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ fontSize: 11, fontWeight: 700 }}>Assessment Summary</div>
          <div style={{ display: 'flex', gap: 6 }}>
            {(['Evidence', 'Calculation', 'Firm Rule', 'Compliance Judgment'] as AssessmentType[]).map(t => (
              <TypeBadge key={t} type={t} />
            ))}
          </div>
        </div>
        <table>
          <thead>
            <tr>
              {['Control', 'Assessment Type', 'Result', 'Source / Evidence', 'Status'].map(h => <th key={h}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {[
              { control: 'Identity Verification', type: 'Evidence' as AssessmentType, result: 'Passed', source: 'Certificate of Incorporation · Bank Statement', status: '✓', statusColor: '#1e9f61' },
              { control: 'Address Proof Age', type: 'Calculation' as AssessmentType, result: '34 days — Valid', source: 'HSBC Bank Statement (24 Jul 2026) · Rule KYC-ADDR-001', status: '✓', statusColor: '#1e9f61' },
              { control: 'Professional Investor', type: 'Calculation' as AssessmentType, result: 'Pass — Route B (Total Assets HKD 248m)', source: 'Audited Financial Statements · HSBC Securities Account', status: '✓', statusColor: '#1e9f61' },
              { control: 'PI Cash Deposit Eligibility', type: 'Compliance Judgment' as AssessmentType, result: 'Pending Review — HKD 10.75m', source: 'HSBC Bank Statement', status: '⏳', statusColor: '#e49a15' },
              { control: 'AML Section F Q16', type: 'Firm Rule' as AssessmentType, result: 'NO — TAML-AML-F16-001', source: 'Firm Rule (Locked)', status: '🔒', statusColor: '#996000' },
              { control: 'Source of Wealth Assessment', type: 'Compliance Judgment' as AssessmentType, result: sowStatus === 'Pending Review' ? 'Pending Review' : sowStatus, source: 'AML Assessment — Section D', status: sowStatus === 'Accepted' ? '✓' : sowStatus === 'Rejected' ? '✗' : '⏳', statusColor: sowStatus === 'Accepted' ? '#1e9f61' : sowStatus === 'Rejected' ? '#d94141' : '#e49a15' },
              { control: 'Ownership Structure', type: 'Compliance Judgment' as AssessmentType, result: 'Pending Review', source: 'AML Assessment — Section A, Q3', status: '⏳', statusColor: '#e49a15' },
            ].map(row => (
              <tr key={row.control}>
                <td style={{ fontWeight: 500 }}>{row.control}</td>
                <td><TypeBadge type={row.type} /></td>
                <td style={{ color: '#162238' }}>{row.result}</td>
                <td style={{ color: '#657086', fontSize: 10 }}>{row.source}</td>
                <td style={{ fontWeight: 700, color: row.statusColor }}>{row.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Compliance Judgment — Source of Wealth */}
      <div style={{ border: '1px solid #c8b8f5', background: '#faf8ff', borderRadius: 8, padding: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 10 }}>
          <div>
            <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#657086', fontWeight: 600, marginBottom: 4 }}>
              Compliance Judgment Required
            </div>
            <div style={{ fontSize: 13, fontWeight: 700 }}>Source of Wealth Assessment</div>
          </div>
          <TypeBadge type="Compliance Judgment" />
        </div>

        <div style={{ padding: '10px 12px', background: '#f0ecff', border: '1px solid #c8b8f5', borderRadius: 6, marginBottom: 10 }}>
          <div style={{ fontSize: 10, color: '#657086', fontWeight: 600, marginBottom: 4 }}>AI Suggestion (Advisory)</div>
          <p style={{ fontSize: 11, color: '#2d3f56', lineHeight: 1.6, margin: 0 }}>
            "Source of wealth appears broadly consistent with long-term investment income and business profits from
            an established investment holding structure. However, additional documentary evidence is required to
            substantiate the specific income streams before this assessment can be finalised."
          </p>
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10 }}>
          <span style={{ fontSize: 11, color: '#657086' }}>Human Status:</span>
          <span style={{ borderRadius: 4, padding: '2px 8px', fontSize: 10, fontWeight: 700, ...judgmentStatusStyle[sowStatus] }}>
            {sowStatus}
          </span>
        </div>

        {showComment && (
          <div style={{ marginBottom: 10 }}>
            <textarea
              value={comment}
              onChange={e => setComment(e.target.value)}
              placeholder="Add compliance rationale or note..."
              rows={3}
              style={{ width: '100%', border: '1px solid #c8b8f5', borderRadius: 6, padding: '8px 10px', fontSize: 11, resize: 'vertical', outline: 'none', background: '#fff' }}
            />
          </div>
        )}

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button onClick={() => setSowStatus('Accepted')} style={{ border: 'none', background: '#dff4e8', color: '#167641', borderRadius: 6, padding: '7px 12px', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>
            Accept
          </button>
          <button onClick={() => setSowStatus('Rejected')} style={{ border: 'none', background: '#fde2e2', color: '#b32626', borderRadius: 6, padding: '7px 12px', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>
            Reject
          </button>
          <button onClick={() => setSowStatus('Escalated')} style={{ border: 'none', background: '#e9e4ff', color: '#5b44bd', borderRadius: 6, padding: '7px 12px', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>
            Escalate
          </button>
          <button onClick={() => setShowComment(s => !s)} style={{ border: 'none', background: '#f5f7fb', color: '#657086', borderRadius: 6, padding: '7px 12px', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}>
            + Add Comment
          </button>
        </div>
        <div style={{ marginTop: 8, fontSize: 10, color: '#657086' }}>
          ⚠ This is a Compliance Judgment. The AI suggestion is advisory only. The compliance officer's decision is binding and will be recorded in the audit trail.
        </div>
      </div>
    </div>
  );
}
