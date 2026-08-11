'use client';
import React, { useState } from 'react';

const SUGGESTIONS = [
  'Why is this case Medium risk?',
  'Show evidence for PI assessment',
  'What are the open exceptions?',
  'Explain AML Section F Q16',
  'Draft client request for missing SOW',
];

export function AIAssistantPanel() {
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<{ role: 'ai' | 'user'; text: string }[]>([]);

  const handleSend = (text: string) => {
    if (!text.trim()) return;
    setMessages((m) => [
      ...m,
      { role: 'user', text },
      {
        role: 'ai',
        text: `V0 demo: "${text}" — In V1 this will call the case-aware compliance agent with real evidence citations.`,
      },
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
        <div style={{ fontSize: 13, fontWeight: 600 }}>AI Assistant</div>
        <div style={{ fontSize: 11, color: '#657086', marginTop: 2 }}>Context-aware case assistant</div>
      </div>

      {/* Intro */}
      <div
        style={{
          margin: 12,
          padding: '10px 12px',
          background: '#f7f9fc',
          borderRadius: 7,
          fontSize: 12,
          lineHeight: 1.5,
          color: '#2d3f56',
        }}
      >
        Hello Loretta. I'm reviewing{' '}
        <strong>ABC Holdings Limited</strong>. How can I help?
      </div>

      {/* Messages */}
      {messages.length > 0 && (
        <div style={{ margin: '0 12px', maxHeight: 180, overflowY: 'auto' }}>
          {messages.map((m, i) => (
            <div
              key={i}
              style={{
                marginBottom: 8,
                padding: '8px 10px',
                borderRadius: 7,
                fontSize: 11,
                lineHeight: 1.5,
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
              style={{
                display: 'block',
                width: '100%',
                marginBottom: 8,
                padding: '9px 11px',
                border: '1px solid #cfe0fb',
                borderRadius: 7,
                background: '#fff',
                color: '#075fd5',
                textAlign: 'left',
                cursor: 'pointer',
                fontSize: 11,
                fontWeight: 500,
              }}
            >
              {s}
            </button>
          ))}
        </div>
      )}

      {/* Doc stats */}
      <div
        style={{
          display: 'flex',
          gap: 12,
          alignItems: 'center',
          borderTop: '1px solid #e1e6ef',
          borderBottom: '1px solid #e1e6ef',
          padding: '12px 14px',
          margin: '12px 0 0',
        }}
      >
        <div
          style={{
            width: 48,
            height: 48,
            borderRadius: '50%',
            border: '8px solid #27a76c',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontWeight: 700,
            fontSize: 13,
            flexShrink: 0,
          }}
        >
          14
        </div>
        <div>
          <div style={{ fontSize: 12, fontWeight: 600 }}>Documents processed</div>
          <div style={{ fontSize: 10, color: '#657086', marginTop: 2 }}>14 processed · 0 rejected</div>
        </div>
      </div>

      {/* Recent activity */}
      <div style={{ padding: '10px 14px' }}>
        <div style={{ fontSize: 11, fontWeight: 600, marginBottom: 8 }}>Recent Activity</div>
        {[
          { event: 'AI completed AML assessment', time: '10 Aug 2026  10:28' },
          { event: 'Compliance reviewed SOW', time: '10 Aug 2026  10:20' },
          { event: 'Documents uploaded by RM', time: '10 Aug 2026  09:45' },
        ].map((a) => (
          <div
            key={a.event}
            style={{ padding: '8px 0', borderBottom: '1px solid #eef1f5' }}
          >
            <div style={{ fontSize: 11 }}>{a.event}</div>
            <div style={{ fontSize: 10, color: '#657086', marginTop: 2 }}>{a.time}</div>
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
          style={{
            flex: 1,
            border: '1px solid #d8dfeb',
            borderRadius: 6,
            padding: '8px 10px',
            fontSize: 11,
            outline: 'none',
          }}
        />
        <button
          onClick={() => handleSend(input)}
          style={{
            border: 'none',
            background: '#1268e6',
            color: '#fff',
            borderRadius: 6,
            padding: '8px 11px',
            cursor: 'pointer',
            fontSize: 13,
          }}
        >
          ➤
        </button>
      </div>
    </div>
  );
}
