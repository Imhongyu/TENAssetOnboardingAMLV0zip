'use client';
import React, { useState } from 'react';

const SUGGESTIONS = [
  'Why is this client rated Medium AML risk?',
  'Show evidence supporting PI qualification',
  'What are the open exceptions?',
  'Explain AML Section F Q16',
  'Show fields pending human verification',
  'Draft request for missing Source of Wealth evidence',
];

const DUMMY_RESPONSES: Record<string, string> = {
  'Why is this client rated Medium AML risk?': 'ABC Holdings Limited received a total AML score of 23 (Medium: 16–25). Key contributors: Geography risk (score 6) reflects Mainland China operations; Transaction risk (score 6) includes a USD 5m subscription and a pending Source of Wealth review. Section F Q16 is answered NO under locked Firm Rule TAML-AML-F16-001. V1: This will cite the exact evidence used for each section.',
  'Show evidence supporting PI qualification': 'Route B (Total Assets) passed: HKD 248m declared total assets vs. HKD 40m threshold (source: Audited Financial Statements FY2025). Route A (Portfolio): HKD 52.4m confirmed qualifying assets vs. HKD 8m threshold. Note: HKD 10.75m HSBC cash deposit is pending eligibility review and not included in the confirmed qualifying total.',
  'What are the open exceptions?': 'EX-001 (Medium) — Source of Wealth explanation insufficient. Status: Awaiting Client. Required action: Documentary evidence of SOW income streams.\n\nEX-002 (Medium) — AML ownership structure clarification. Status: Under Review. Required action: Complete ownership chart with intermediate entity details.',
  'Explain AML Section F Q16': 'Q16 asks whether the licensed corporation holds client money or client assets. Under Firm Rule TAML-AML-F16-001, the answer for TEN Asset Management Limited is always NO. TAML does not hold client money or assets — fund assets are held by custodians, brokers, banks or administrators. This is a locked Firm Rule; AI override is disabled.',
  'Show fields pending human verification': 'Address (HSBC Bank Statement, Page 1) — AI confidence 98%, Human status: Pending Review.\n\nHSBC Cash Deposit Eligibility — PI eligibility treatment pending Compliance Judgment.\n\nSource of Wealth — Compliance Judgment pending. AML Section D Q2.\n\nOwnership Structure — Compliance Judgment pending. AML Section A Q3.',
  'Draft request for missing Source of Wealth evidence': 'Dear Mr. Chan,\n\nRe: ABC Holdings Limited — Onboarding (TAML-2026-0087)\n\nAs part of our AML assessment, we require additional documentary evidence of source of wealth for the above entity.\n\nPlease provide: (1) Audited financial statements evidencing dividend income or investment returns; (2) Bank statements showing the specific income streams; or (3) Other documentary evidence supporting the declared source of funds.\n\n[V1: This will be a structured, firm-branded client communication.]\n\nTEN Asset Management Limited',
};

export function AIAssistantPanel() {
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<{ role: 'ai' | 'user'; text: string }[]>([]);

  const handleSend = (text: string) => {
    if (!text.trim()) return;
    const response = DUMMY_RESPONSES[text] ??
      `V0 demo: "${text}" — In V1 this will call the case-aware compliance agent with real evidence citations and structured regulatory references.`;
    setMessages((m) => [
      ...m,
      { role: 'user', text },
      { role: 'ai', text: response },
    ]);
    setInput('');
  };

  return (
    <div
      style={{
        background: '#fff',
        border: '1px solid #e1e6ef',
        borderRadius: 10,
        boxShadow: '0 1px 3px rgba(20,35,60,0.04)',
        position: 'sticky',
        top: 88,
        alignSelf: 'start',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {/* Header */}
      <div style={{ padding: '12px 14px', borderBottom: '1px solid #e1e6ef' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ fontSize: 13, fontWeight: 600 }}>AI Assistant</div>
          <span style={{ background: '#f0f2f5', color: '#657086', borderRadius: 4, padding: '2px 6px', fontSize: 9, fontWeight: 700 }}>Secondary Interface</span>
        </div>
        <div style={{ fontSize: 11, color: '#657086', marginTop: 2 }}>Context-aware case assistant · Advisory only</div>
      </div>

      {/* Intro */}
      <div style={{ margin: 12, padding: '10px 12px', background: '#f7f9fc', borderRadius: 7, fontSize: 12, lineHeight: 1.5, color: '#2d3f56' }}>
        Hello Loretta. I'm reviewing <strong>ABC Holdings Limited</strong>. I can help explain assessments, summarise evidence, or draft client communications. All AI output requires human review.
      </div>

      {/* Messages */}
      {messages.length > 0 && (
        <div style={{ margin: '0 12px', maxHeight: 220, overflowY: 'auto' }}>
          {messages.map((m, i) => (
            <div
              key={i}
              style={{
                marginBottom: 8,
                padding: '8px 10px',
                borderRadius: 7,
                fontSize: 11,
                lineHeight: 1.6,
                whiteSpace: 'pre-line',
                background: m.role === 'user' ? '#eaf3ff' : '#f7f9fc',
                color: m.role === 'user' ? '#075fd5' : '#2d3f56',
                textAlign: m.role === 'user' ? 'right' : 'left',
              }}
            >
              {m.text}
            </div>
          ))}
        </div>
      )}

      {/* Suggestions */}
      {messages.length === 0 && (
        <div style={{ padding: '0 12px' }}>
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              onClick={() => handleSend(s)}
              style={{ display: 'block', width: '100%', marginBottom: 7, padding: '8px 11px', border: '1px solid #cfe0fb', borderRadius: 7, background: '#fff', color: '#075fd5', textAlign: 'left', cursor: 'pointer', fontSize: 11, fontWeight: 500, lineHeight: 1.4 }}
            >
              {s}
            </button>
          ))}
        </div>
      )}

      {/* Doc stats */}
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', borderTop: '1px solid #e1e6ef', borderBottom: '1px solid #e1e6ef', padding: '12px 14px', margin: '10px 0 0' }}>
        <div style={{ width: 46, height: 46, borderRadius: '50%', border: '7px solid #27a76c', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: 12, flexShrink: 0 }}>14</div>
        <div>
          <div style={{ fontSize: 12, fontWeight: 600 }}>Documents processed</div>
          <div style={{ fontSize: 10, color: '#657086', marginTop: 1 }}>14 extracted · 1 field pending human verification</div>
        </div>
      </div>

      {/* Recent */}
      <div style={{ padding: '10px 14px' }}>
        <div style={{ fontSize: 11, fontWeight: 600, marginBottom: 8 }}>Recent Activity</div>
        {[
          { event: 'Compliance Judgment — SOW accepted', time: '10 Aug 2026  10:35' },
          { event: 'AI completed AML assessment', time: '10 Aug 2026  10:28' },
          { event: 'Human verified — Account Name', time: '10 Aug 2026  10:14' },
        ].map((a) => (
          <div key={a.event} style={{ padding: '7px 0', borderBottom: '1px solid #eef1f5' }}>
            <div style={{ fontSize: 11 }}>{a.event}</div>
            <div style={{ fontSize: 10, color: '#657086', marginTop: 1 }}>{a.time}</div>
          </div>
        ))}
      </div>

      {/* Input */}
      <div style={{ display: 'flex', gap: 6, padding: 12 }}>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && handleSend(input)}
          placeholder="Ask about this case…"
          style={{ flex: 1, border: '1px solid #d8dfeb', borderRadius: 6, padding: '8px 10px', fontSize: 11, outline: 'none' }}
        />
        <button onClick={() => handleSend(input)} style={{ border: 'none', background: '#1268e6', color: '#fff', borderRadius: 6, padding: '8px 11px', cursor: 'pointer', fontSize: 13 }}>➤</button>
      </div>
    </div>
  );
}
