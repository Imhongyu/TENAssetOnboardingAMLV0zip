'use client';
import React, { useState } from 'react';

type AssessmentType = 'Evidence' | 'Calculation' | 'Firm Rule' | 'Compliance Judgment';
type ReviewStatus = 'Confirmed' | 'Pending Review' | 'Flagged';

interface AMLQuestion {
  id: string;
  question: string;
  description: string;
  answer: string;
  score: number;
  type: AssessmentType;
  evidence: string;
  rationale: string;
  reviewStatus: ReviewStatus;
  locked?: boolean;
  reviewedBy?: string;
  reviewedDate?: string;
  ruleVersion?: string;
}

const AML_SECTIONS: { id: string; label: string; score: number; max: number; questions: AMLQuestion[] }[] = [
  {
    id: 'A', label: 'Client Risk', score: 4, max: 10,
    questions: [
      { id: 'A1', question: 'Client Type', description: 'Nature of client entity', answer: 'Corporate', score: 1, type: 'Evidence', evidence: 'Certificate of Incorporation', rationale: 'Hong Kong private limited company. Standard corporate client type.', reviewStatus: 'Confirmed', reviewedBy: 'Loretta Cheung', reviewedDate: '10 Aug 2026', ruleVersion: 'AML Policy v3.2' },
      { id: 'A2', question: 'PEP Exposure', description: 'Politically exposed person connection', answer: 'No', score: 0, type: 'Evidence', evidence: 'Screening Result — World-Check', rationale: 'No PEP match identified for directors or UBOs.', reviewStatus: 'Confirmed', reviewedBy: 'System (World-Check)', reviewedDate: '10 Aug 2026', ruleVersion: 'AML Policy v3.2' },
      { id: 'A3', question: 'Complex Ownership Structure', description: 'Multiple holding layers or nominee arrangements', answer: 'Yes', score: 2, type: 'Compliance Judgment', evidence: 'Corporate Ownership Chart', rationale: 'Two corporate holding layers above UBOs. Requires enhanced scrutiny.', reviewStatus: 'Pending Review' },
      { id: 'A4', question: 'Adverse Media', description: 'Negative news or regulatory action', answer: 'No', score: 0, type: 'Evidence', evidence: 'Media Screening — 10 Aug 2026', rationale: 'No adverse media identified.', reviewStatus: 'Confirmed', reviewedBy: 'System (Media Scan)', reviewedDate: '10 Aug 2026', ruleVersion: 'AML Policy v3.2' },
      { id: 'A5', question: 'Industry Sector Risk', description: 'High-risk sector classification', answer: 'Investment Holding', score: 1, type: 'Evidence', evidence: 'Business Registration', rationale: 'Investment holding company. Moderate sector risk.', reviewStatus: 'Confirmed', reviewedBy: 'Loretta Cheung', reviewedDate: '10 Aug 2026', ruleVersion: 'AML Policy v3.2' },
    ],
  },
  {
    id: 'B', label: 'Geography Risk', score: 6, max: 10,
    questions: [
      { id: 'B1', question: 'Jurisdiction of Incorporation', description: 'Country/territory of registration', answer: 'Hong Kong', score: 1, type: 'Evidence', evidence: 'Certificate of Incorporation', rationale: 'Hong Kong is a major international financial centre.', reviewStatus: 'Confirmed' },
      { id: 'B2', question: 'UBO Nationality', description: 'Country of nationality of UBOs', answer: 'Hong Kong', score: 1, type: 'Evidence', evidence: 'Passports — David Chan, Emily Wong', rationale: 'Both UBOs are HK permanent residents.', reviewStatus: 'Confirmed' },
      { id: 'B3', question: 'Business Activity Geography', description: 'Countries of primary business operations', answer: 'Hong Kong / China', score: 2, type: 'Compliance Judgment', evidence: 'Audited Financial Statements', rationale: 'Operations span HK and Mainland China. China operations trigger elevated score.', reviewStatus: 'Confirmed' },
      { id: 'B4', question: 'Source of Funds Origin', description: 'Country of origin of investment funds', answer: 'Hong Kong', score: 2, type: 'Compliance Judgment', evidence: 'Bank Statement — HSBC', rationale: 'Funds originate from HK accounts. Source of wealth verification pending.', reviewStatus: 'Pending Review' },
    ],
  },
  {
    id: 'C', label: 'Delivery Channel Risk', score: 2, max: 5,
    questions: [
      { id: 'C1', question: 'Direct Relationship', description: 'Client onboarded directly vs. introduced', answer: 'Direct', score: 1, type: 'Evidence', evidence: 'Client Onboarding Record', rationale: 'Direct relationship with TEN Asset. No introducer involved.', reviewStatus: 'Confirmed' },
      { id: 'C2', question: 'In-Person Meeting', description: 'Face-to-face meeting conducted', answer: 'Yes', score: 0, type: 'Evidence', evidence: 'Meeting Notes — 05 Aug 2026', rationale: 'In-person meeting held with authorised signatory.', reviewStatus: 'Confirmed' },
      { id: 'C3', question: 'Third-Party Instructions', description: 'Instructions received from non-account holder', answer: 'No', score: 1, type: 'Evidence', evidence: 'Board Resolution', rationale: 'Authorised signatories are named directors.', reviewStatus: 'Confirmed' },
    ],
  },
  {
    id: 'D', label: 'Transaction Risk', score: 6, max: 10,
    questions: [
      { id: 'D1', question: 'Subscription Amount', description: 'Size of investment relative to client profile', answer: 'USD 5,000,000', score: 2, type: 'Calculation', evidence: 'Subscription Agreement', rationale: 'USD 5m is consistent with declared investment portfolio of HKD 52.4m.', reviewStatus: 'Confirmed' },
      { id: 'D2', question: 'Source of Funds', description: 'Origin and legitimacy of subscription funds', answer: 'Internal cash / dividends', score: 2, type: 'Compliance Judgment', evidence: 'Bank Statement — HSBC', rationale: 'SOW explanation provided. Supporting evidence requested. Pending compliance review.', reviewStatus: 'Pending Review' },
      { id: 'D3', question: 'Transaction Frequency', description: 'Expected number of transactions per year', answer: 'Single subscription', score: 1, type: 'Evidence', evidence: 'Subscription Agreement', rationale: 'Single initial investment. No redemption activity expected near-term.', reviewStatus: 'Confirmed' },
      { id: 'D4', question: 'Fund Risk Rating', description: 'Risk classification of target fund', answer: 'Aggressive 4', score: 1, type: 'Firm Rule', evidence: 'Silicon Alpha Global Fund Prospectus', rationale: 'Fund is classified Aggressive 4. Client is corporate — risk questionnaire N/A.', reviewStatus: 'Confirmed' },
    ],
  },
  {
    id: 'E', label: 'Other Risk', score: 2, max: 5,
    questions: [
      { id: 'E1', question: 'Relationship Duration', description: 'Length of existing client relationship', answer: 'New Client', score: 1, type: 'Evidence', evidence: 'Onboarding Record', rationale: 'No prior relationship with TEN Asset. First onboarding.', reviewStatus: 'Confirmed' },
      { id: 'E2', question: 'Previous Compliance Issues', description: 'Prior SFC or regulatory concerns', answer: 'None identified', score: 0, type: 'Evidence', evidence: 'Internal Records Check', rationale: 'No prior compliance issues on record.', reviewStatus: 'Confirmed' },
      { id: 'E3', question: 'Other Considerations', description: 'Compliance officer discretionary assessment', answer: 'None', score: 1, type: 'Compliance Judgment', evidence: '—', rationale: 'No additional risk factors identified by compliance officer.', reviewStatus: 'Confirmed' },
    ],
  },
  {
    id: 'F', label: 'Product / Service / Transactions Risk', score: 3, max: 10,
    questions: [
      { id: 'F14', question: 'Cash-Intensive Business', description: 'Does the fund operate in cash-intensive sectors?', answer: 'No', score: 0, type: 'Evidence', evidence: 'Fund Prospectus', rationale: 'Silicon Alpha Global Fund is a securities fund. Not cash-intensive.', reviewStatus: 'Confirmed' },
      { id: 'F15', question: 'Offshore Structures', description: 'Use of offshore holding structures for fund assets', answer: 'Yes — Cayman Islands', score: 2, type: 'Evidence', evidence: 'Fund Offering Documents', rationale: 'Fund is domiciled in Cayman Islands. Standard for HK-distributed funds.', reviewStatus: 'Confirmed' },
      { id: 'F16', question: 'Holding Cash or Assets', description: 'Does Ten Asset Management Limited hold client money or client assets?', answer: 'NO', score: 1, type: 'Firm Rule', evidence: 'TAML-AML-F16-001', rationale: 'This question refers to TAML the licensed corporation, not the fund. TAML does not hold client money or assets. Fund assets held by custodians/brokers/banks.', reviewStatus: 'Confirmed', locked: true },
    ],
  },
];

const typeStyle: Record<AssessmentType, { bg: string; color: string }> = {
  'Evidence': { bg: '#daeeff', color: '#0a4da6' },
  'Calculation': { bg: '#e0f4fa', color: '#0e6f8e' },
  'Firm Rule': { bg: '#fff0d5', color: '#a76300' },
  'Compliance Judgment': { bg: '#e9e4ff', color: '#5b44bd' },
};

const reviewStatusStyle: Record<ReviewStatus, React.CSSProperties> = {
  'Confirmed': { background: '#dff4e8', color: '#167641' },
  'Pending Review': { background: '#fff0d5', color: '#a76300' },
  'Flagged': { background: '#fde2e2', color: '#b32626' },
};

export function AMLAssessmentTab() {
  const [expandedSection, setExpandedSection] = useState<string | null>(null);
  const [flagged, setFlagged] = useState<Set<string>>(new Set());

  return (
    <div style={{ padding: 16 }}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 12 }}>
        {/* Scorecard */}
        <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, padding: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#657086', fontWeight: 600 }}>
              AML Risk Assessment — Sections A–F
            </div>
            <span style={{ background: '#e0f4fa', color: '#0e6f8e', borderRadius: 4, padding: '2px 6px', fontSize: 9, fontWeight: 700 }}>Calculation Engine</span>
          </div>
          {AML_SECTIONS.map((s) => {
            const isExpanded = expandedSection === s.id;
            return (
              <div key={s.id}>
                <div
                  onClick={() => setExpandedSection(isExpanded ? null : s.id)}
                  style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 6px', borderBottom: '1px dashed #eef1f5', cursor: 'pointer', borderRadius: 5, transition: 'background 0.1s', background: isExpanded ? '#f0f7ff' : 'transparent' }}
                >
                  <span style={{ fontSize: 11, color: '#657086' }}>
                    <span style={{ marginRight: 6, fontSize: 10, color: '#9ca3af' }}>{isExpanded ? '▾' : '▸'}</span>
                    {s.id}. {s.label}
                  </span>
                  <strong style={{ fontSize: 11, color: s.id === 'F' ? '#e49a15' : '#1e9f61' }}>
                    {s.id !== 'F' ? '✓ ' : ''}{s.score}
                  </strong>
                </div>
                {isExpanded && (
                  <div style={{ margin: '0 0 6px 0', border: '1px solid #cfe0fb', borderRadius: 6, overflow: 'hidden' }}>
                    <table style={{ minWidth: 720 }}>
                      <thead>
                        <tr style={{ background: '#f0f7ff' }}>
                          {['Q', 'Question', 'Answer', 'Score', 'Type', 'Evidence', 'Status', 'Actions'].map(h => (
                            <th key={h} style={{ padding: '7px 10px', fontSize: 9, textAlign: 'left', fontWeight: 700, color: '#4b5870', textTransform: 'uppercase', letterSpacing: '0.04em', borderBottom: '1px solid #d8e8f8' }}>{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {s.questions.map((q) => {
                          const isFlagged = flagged.has(q.id);
                          const rs: ReviewStatus = isFlagged ? 'Flagged' : q.reviewStatus;
                          const ts = typeStyle[q.type];
                          return (
                            <tr key={q.id} style={{ background: q.locked ? '#fff8e8' : isFlagged ? '#fff5f5' : undefined }}>
                              <td style={{ fontFamily: 'monospace', fontSize: 10, fontWeight: 700, color: '#657086', padding: '8px 10px' }}>{q.id}</td>
                              <td style={{ padding: '8px 10px' }}>
                                <div style={{ fontSize: 11, fontWeight: 600 }}>{q.question}</div>
                                <div style={{ fontSize: 9, color: '#657086' }}>{q.description}</div>
                              </td>
                              <td style={{ padding: '8px 10px' }}>
                                <div style={{ fontSize: 11, fontWeight: q.locked ? 700 : 500, color: q.locked ? '#996000' : '#162238' }}>
                                  {q.locked && '🔒 '}{q.answer}
                                </div>
                              </td>
                              <td style={{ padding: '8px 10px', fontWeight: 700, textAlign: 'center' }}>{q.score}</td>
                              <td style={{ padding: '8px 10px' }}>
                                <span style={{ background: ts.bg, color: ts.color, borderRadius: 4, padding: '2px 6px', fontSize: 9, fontWeight: 700 }}>{q.type}</span>
                              </td>
                              <td style={{ padding: '8px 10px', fontSize: 10, color: '#657086', maxWidth: 140 }}>
                                <div>{q.evidence}</div>
                                {q.reviewedBy && <div style={{ fontSize: 9, color: '#9ca3af', marginTop: 2 }}>By: {q.reviewedBy}</div>}
                                {q.reviewedDate && <div style={{ fontSize: 9, color: '#9ca3af' }}>Date: {q.reviewedDate}</div>}
                                {q.ruleVersion && <div style={{ fontSize: 9, color: '#9ca3af' }}>Ver: {q.ruleVersion}</div>}
                              </td>
                              <td style={{ padding: '8px 10px' }}>
                                <span style={{ borderRadius: 4, padding: '2px 6px', fontSize: 9, fontWeight: 700, ...reviewStatusStyle[rs] }}>{rs}</span>
                              </td>
                              <td style={{ padding: '8px 10px' }}>
                                {q.locked ? (
                                  <span style={{ fontSize: 10, color: '#996000', fontWeight: 600 }}>🔒 Locked</span>
                                ) : (
                                  <div style={{ display: 'flex', gap: 4 }}>
                                    <button style={{ border: 'none', background: '#eef2f7', borderRadius: 4, padding: '3px 6px', fontSize: 9, fontWeight: 600, cursor: 'pointer', color: '#22324e' }}>Evidence</button>
                                    <button style={{ border: 'none', background: '#eef2f7', borderRadius: 4, padding: '3px 6px', fontSize: 9, fontWeight: 600, cursor: 'pointer', color: '#22324e' }}>Review</button>
                                    <button
                                      onClick={() => setFlagged(f => { const n = new Set(f); isFlagged ? n.delete(q.id) : n.add(q.id); return n; })}
                                      style={{ border: 'none', background: isFlagged ? '#fde2e2' : '#eef2f7', borderRadius: 4, padding: '3px 6px', fontSize: 9, fontWeight: 600, cursor: 'pointer', color: isFlagged ? '#b32626' : '#22324e' }}
                                    >
                                      {isFlagged ? 'Unflag' : 'Flag'}
                                    </button>
                                  </div>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 6px', borderTop: '2px solid #e1e6ef', marginTop: 4 }}>
            <span style={{ fontSize: 12, fontWeight: 700 }}>Total Score</span>
            <div>
              <span style={{ fontSize: 14, fontWeight: 700 }}>23</span>
              <span style={{ marginLeft: 8, background: '#fff0d5', color: '#a76300', borderRadius: 5, padding: '3px 8px', fontSize: 10, fontWeight: 700 }}>MEDIUM</span>
            </div>
          </div>
          <div style={{ padding: '8px 6px', fontSize: 10, color: '#657086' }}>
            Click any section to expand question-level detail. Low: 0–15 · Medium: 16–25 · High: 26+
          </div>
        </div>

        {/* Right column: Firm Rule + Legend */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {/* Firm Rule */}
          <div style={{ border: '1px solid #f3cf82', background: '#fff8e8', borderRadius: 8, padding: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <span style={{ fontSize: 14 }}>🔒</span>
              <span style={{ fontWeight: 700, color: '#996000', fontSize: 11 }}>FIRM RULE · TAML-AML-F16-001</span>
            </div>
            <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>Section F · Q16 — Holding cash or assets</div>
            <div style={{ marginBottom: 10, display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 12, fontWeight: 700 }}>Answer:</span>
              <span style={{ background: '#dff4e8', color: '#167641', borderRadius: 5, padding: '3px 9px', fontSize: 11, fontWeight: 700 }}>NO</span>
              <span style={{ background: '#fde2e2', color: '#b32626', borderRadius: 4, padding: '2px 6px', fontSize: 9, fontWeight: 700 }}>AI Override: Disabled</span>
            </div>
            <p style={{ fontSize: 11, color: '#4a3000', lineHeight: 1.6, marginBottom: 8 }}>
              This question refers to Ten Asset Management Limited, not the underlying fund. TAML does not hold client money or client assets. Fund assets are held by custodians, brokers, banks or administrators.
            </p>
            <div style={{ fontSize: 10, color: '#996000' }}>Version 1.0 · Effective 10 Aug 2026 · Cannot be overridden by AI</div>
          </div>

          {/* Legend */}
          <div style={{ border: '1px solid #e1e6ef', borderRadius: 8, padding: 12, flex: 1 }}>
            <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#657086', fontWeight: 600, marginBottom: 10 }}>
              Assessment Type Legend
            </div>
            {([
              { type: 'Evidence' as AssessmentType, desc: 'Fact drawn directly from a verified document' },
              { type: 'Calculation' as AssessmentType, desc: 'Result derived deterministically from evidence and rules' },
              { type: 'Firm Rule' as AssessmentType, desc: 'Locked policy rule — AI override disabled' },
              { type: 'Compliance Judgment' as AssessmentType, desc: 'Conclusion requiring human interpretation or approval' },
            ]).map(r => (
              <div key={r.type} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 0', borderBottom: '1px solid #eef1f5' }}>
                <span style={{ background: typeStyle[r.type].bg, color: typeStyle[r.type].color, borderRadius: 4, padding: '2px 7px', fontSize: 9, fontWeight: 700, whiteSpace: 'nowrap', minWidth: 120, textAlign: 'center' }}>{r.type}</span>
                <span style={{ fontSize: 10, color: '#657086' }}>{r.desc}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
