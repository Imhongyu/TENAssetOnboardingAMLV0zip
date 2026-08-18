'use client';
/**
 * DemoExceptionsTab — Phase 3E-2 (R2-12)
 *
 * Static placeholder for the V0 demo workspace exceptions tab.
 * This component is shown for the demo workspace ONLY.
 * It does NOT call /api/cases/demo/... — that endpoint does not exist.
 */

import React from 'react';

export function DemoExceptionsTab() {
  const card: React.CSSProperties = {
    border: '1px solid #e1e6ef', borderRadius: 10, padding: 14, marginBottom: 10, background: '#fff',
  };
  return (
    <div style={{ padding: 16 }}>
      <div style={{
        background: '#fff0d5', border: '1px solid #f5d28a', borderRadius: 8,
        padding: '10px 14px', fontSize: 11, color: '#7a4f00', marginBottom: 14,
      }}>
        <strong>Demo mode.</strong>{' '}
        Open a live case to view, raise, resolve, or manage exceptions.
      </div>
      {/* Sample static exception cards */}
      <div style={{ ...card, borderLeft: '4px solid #e6a800' }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6, flexWrap: 'wrap' }}>
          <span style={{ background: '#fff0d5', color: '#a76300', borderRadius: 4, padding: '2px 7px', fontSize: 9, fontWeight: 700 }}>OPEN</span>
          <span style={{ fontSize: 10, color: '#657086' }}>MISSING DOCUMENT</span>
          <span style={{ fontSize: 10, color: '#9aabb8' }}>· KYC REQUIREMENT · KYC-DOC-001</span>
        </div>
        <div style={{ fontSize: 12, color: '#657086' }}>
          Raised by Demo User · acting as COMPLIANCE OFFICER
        </div>
      </div>
      <div style={{ ...card, borderLeft: '4px solid #1e9f61' }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6, flexWrap: 'wrap' }}>
          <span style={{ background: '#dff4e8', color: '#167641', borderRadius: 4, padding: '2px 7px', fontSize: 9, fontWeight: 700 }}>RESOLVED</span>
          <span style={{ fontSize: 10, color: '#657086' }}>COMPLIANCE CONCERN</span>
          <span style={{ fontSize: 10, color: '#9aabb8' }}>· MANUAL</span>
        </div>
        <div style={{ fontSize: 12, color: '#657086' }}>
          Resolved by Demo User · acting as ADMIN
        </div>
      </div>
    </div>
  );
}
