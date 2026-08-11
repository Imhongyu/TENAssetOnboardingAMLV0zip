'use client';
import React, { useState } from 'react';
import { RULES } from '@/lib/data/rules';
import { StatusPill } from '@/components/shared/StatusPill';

export function RulesView() {
  const [selected, setSelected] = useState<string | null>('TAML-AML-F16-001');
  const rule = RULES.find(r => r.id === selected);

  return (
    <div style={{ padding: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
        <div>
          <div style={{ fontSize: 16, fontWeight: 700 }}>Templates & Rules</div>
          <div style={{ fontSize: 11, color: '#657086', marginTop: 2 }}>Deterministic compliance rules — version controlled</div>
        </div>
        <button style={{ background: '#1268e6', color: '#fff', border: 'none', borderRadius: 7, padding: '9px 16px', fontWeight: 600, fontSize: 12, cursor: 'pointer' }}>
          + New Rule
        </button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 380px', gap: 14, alignItems: 'start' }}>
        <div style={{ background: '#fff', border: '1px solid #e1e6ef', borderRadius: 10, overflow: 'hidden', boxShadow: '0 1px 3px rgba(20,35,60,0.04)' }}>
          <table>
            <thead>
              <tr>
                {['Rule ID', 'Category', 'Rule', 'Value', 'Version', 'Effective', 'Status', 'Locked'].map(h => <th key={h}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {RULES.map(r => (
                <tr
                  key={r.id}
                  onClick={() => setSelected(r.id)}
                  style={{ cursor: 'pointer', background: selected === r.id ? '#eaf3ff' : undefined }}
                >
                  <td style={{ fontFamily: 'monospace', fontSize: 10, color: '#075fd5', fontWeight: 600 }}>{r.id}</td>
                  <td><StatusPill label={r.category} variant="blue" /></td>
                  <td style={{ fontWeight: 500 }}>{r.rule}</td>
                  <td style={{ fontFamily: 'monospace', fontSize: 11 }}>{r.value}</td>
                  <td style={{ color: '#657086' }}>v{r.version}</td>
                  <td style={{ color: '#657086' }}>{r.effectiveDate}</td>
                  <td><StatusPill label={r.status} /></td>
                  <td style={{ textAlign: 'center' }}>{r.locked ? '🔒' : <span style={{ color: '#9ca3af' }}>—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {rule && (
          <div style={{ background: rule.locked ? '#fff8e8' : '#fff', border: `1px solid ${rule.locked ? '#f3cf82' : '#e1e6ef'}`, borderRadius: 10, padding: 16, boxShadow: '0 1px 3px rgba(20,35,60,0.04)' }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12 }}>
              {rule.locked && <span style={{ fontSize: 14 }}>🔒</span>}
              <div style={{ fontFamily: 'monospace', fontSize: 10, color: '#657086' }}>{rule.id}</div>
              <StatusPill label={rule.status} />
            </div>
            <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 6 }}>{rule.rule}</div>
            <div style={{ marginBottom: 12 }}>
              <span style={{ fontSize: 11, color: '#657086', marginRight: 6 }}>Value:</span>
              <strong style={{ fontSize: 13, color: rule.locked ? '#996000' : '#162238' }}>{rule.value}</strong>
            </div>
            <p style={{ fontSize: 12, color: '#4a3000', lineHeight: 1.6, marginBottom: 14 }}>{rule.description}</p>
            <div style={{ display: 'flex', gap: 16, fontSize: 10, color: '#657086', marginBottom: 14 }}>
              <span>Category: <strong style={{ color: '#162238' }}>{rule.category}</strong></span>
              <span>Version: <strong style={{ color: '#162238' }}>v{rule.version}</strong></span>
              <span>Effective: <strong style={{ color: '#162238' }}>{rule.effectiveDate}</strong></span>
            </div>
            {rule.locked ? (
              <div style={{ background: '#fde2e2', color: '#b32626', borderRadius: 6, padding: '8px 12px', fontSize: 11, fontWeight: 600 }}>
                🔒 This rule is locked. AI override is disabled. Only a Compliance Administrator can modify this rule.
              </div>
            ) : (
              <div style={{ display: 'flex', gap: 8 }}>
                <button style={{ border: 'none', background: '#1268e6', color: '#fff', borderRadius: 6, padding: '8px 12px', fontWeight: 600, fontSize: 11, cursor: 'pointer' }}>
                  Edit Rule
                </button>
                <button style={{ border: 'none', background: '#eef2f7', color: '#22324e', borderRadius: 6, padding: '8px 12px', fontWeight: 600, fontSize: 11, cursor: 'pointer' }}>
                  View History
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
