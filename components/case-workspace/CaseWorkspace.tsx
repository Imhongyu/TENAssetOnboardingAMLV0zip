'use client';
import React, { useState } from 'react';
import { OverviewTab } from './tabs/Overview';
import { DocumentsTab } from './tabs/Documents';
import { KYCTab } from './tabs/KYC';
import { PIAssessmentTab } from './tabs/PIAssessment';
import { RiskProfileTab } from './tabs/RiskProfile';
import { AMLAssessmentTab } from './tabs/AMLAssessment';
import { FormsTab } from './tabs/Forms';
import { ExceptionsTab } from './tabs/Exceptions';
import { CaseAuditTrailTab } from './tabs/CaseAuditTrail';

type TabId = 'overview' | 'docs' | 'kyc' | 'pi' | 'risk' | 'aml' | 'forms' | 'exceptions' | 'caseaudit';

const TABS: { id: TabId; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'docs', label: 'Documents' },
  { id: 'kyc', label: 'KYC' },
  { id: 'pi', label: 'PI Assessment' },
  { id: 'risk', label: 'Risk Profile' },
  { id: 'aml', label: 'AML Assessment' },
  { id: 'forms', label: 'Forms' },
  { id: 'exceptions', label: 'Exceptions' },
  { id: 'caseaudit', label: 'Audit Trail' },
];

export function CaseWorkspace() {
  const [activeTab, setActiveTab] = useState<TabId>('overview');

  const renderTab = () => {
    switch (activeTab) {
      case 'overview': return <OverviewTab />;
      case 'docs': return <DocumentsTab />;
      case 'kyc': return <KYCTab />;
      case 'pi': return <PIAssessmentTab />;
      case 'risk': return <RiskProfileTab />;
      case 'aml': return <AMLAssessmentTab />;
      case 'forms': return <FormsTab />;
      case 'exceptions': return <ExceptionsTab />;
      case 'caseaudit': return <CaseAuditTrailTab />;
      default: return <OverviewTab />;
    }
  };

  return (
    <div
      style={{
        background: '#fff',
        border: '1px solid #e1e6ef',
        borderRadius: 10,
        boxShadow: '0 1px 3px rgba(20,35,60,0.04)',
        marginBottom: 14,
      }}
    >
      {/* Case header */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          padding: '14px 16px',
          borderBottom: '1px solid #e1e6ef',
        }}
      >
        <div>
          <div style={{ fontSize: 10, color: '#657086', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
            Case TAML-2026-0087
          </div>
          <div style={{ fontSize: 16, fontWeight: 700, margin: '2px 0' }}>ABC HOLDINGS LIMITED</div>
          <div style={{ fontSize: 11, color: '#657086' }}>
            Corporate / Institutional Client · Silicon Alpha Global Fund · USD 5,000,000
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span
            style={{
              background: '#fff0d5',
              color: '#a76300',
              borderRadius: 5,
              padding: '5px 10px',
              fontSize: 10,
              fontWeight: 700,
              letterSpacing: '0.04em',
            }}
          >
            COMPLIANCE REVIEW REQUIRED
          </span>
        </div>
      </div>

      {/* Tabs */}
      <div
        style={{
          display: 'flex',
          gap: 0,
          borderBottom: '1px solid #e1e6ef',
          padding: '0 8px',
          overflowX: 'auto',
        }}
      >
        {TABS.map((tab) => {
          const active = activeTab === tab.id;
          const hasBadge = tab.id === 'exceptions';
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              style={{
                border: 'none',
                background: 'transparent',
                padding: '11px 12px',
                fontSize: 11,
                color: active ? '#1268e6' : '#4b5870',
                cursor: 'pointer',
                whiteSpace: 'nowrap',
                fontWeight: active ? 600 : 400,
                borderBottom: active ? '2px solid #1268e6' : '2px solid transparent',
                marginBottom: -1,
                display: 'flex',
                alignItems: 'center',
                gap: 5,
              }}
            >
              {tab.label}
              {hasBadge && (
                <span
                  style={{
                    background: '#fde2e2',
                    color: '#b32626',
                    borderRadius: 8,
                    fontSize: 9,
                    padding: '1px 5px',
                    fontWeight: 700,
                  }}
                >
                  2
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Tab content */}
      <div>{renderTab()}</div>
    </div>
  );
}
