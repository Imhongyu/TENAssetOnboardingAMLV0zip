'use client';
import React, { useState } from 'react';
import { OverviewTab } from './tabs/Overview';
import { LiveDocumentsTab } from './tabs/LiveDocuments';
import { DocumentsTab } from './tabs/Documents';
import { KYCTab } from './tabs/KYC';
import { PIAssessmentTab } from './tabs/PIAssessment';
import { RiskProfileTab } from './tabs/RiskProfile';
import { AMLAssessmentTab } from './tabs/AMLAssessment';
import { FormsTab } from './tabs/Forms';
import { LiveExceptionsTab } from './tabs/LiveExceptions';
import { DemoExceptionsTab } from './tabs/DemoExceptionsTab';
import { CaseAuditTrailTab } from './tabs/CaseAuditTrail';
import { LiveAMLReadinessTab } from './tabs/LiveAMLReadinessTab';
import { NotYetAssessedTab } from './tabs/NotYetAssessed';
import type { Case } from '@/types/database';

type TabId = 'overview' | 'docs' | 'kyc' | 'pi' | 'risk' | 'aml' | 'forms' | 'exceptions' | 'caseaudit';

const TABS: { id: TabId; label: string }[] = [
  { id: 'overview',    label: 'Overview' },
  { id: 'docs',        label: 'Documents' },
  { id: 'kyc',         label: 'KYC' },
  { id: 'pi',          label: 'PI Assessment' },
  { id: 'risk',        label: 'Risk Profile' },
  { id: 'aml',         label: 'AML Assessment' },
  { id: 'forms',       label: 'Forms' },
  { id: 'exceptions',  label: 'Exceptions' },
  { id: 'caseaudit',   label: 'Audit Trail' },
];

interface CaseWorkspaceProps {
  /** When provided, renders a live DB-backed workspace. When absent, shows the V0 demo workspace. */
  dbCase?: Case;
}

export function CaseWorkspace({ dbCase }: CaseWorkspaceProps = {}) {
  const [activeTab, setActiveTab] = useState<TabId>('overview');

  // Live local copy of the case — updated optimistically from PATCH response so
  // the header and all tabs reflect the save without a full page reload.
  const [liveCase, setLiveCase] = useState<Case | undefined>(dbCase);

  const isLive = !!liveCase;

  // Format subscription amount
  const subDisplay = isLive && liveCase.subscription_amount
    ? new Intl.NumberFormat('en-US').format(liveCase.subscription_amount) +
      ' ' +
      (liveCase.subscription_currency ?? 'USD')
    : null;

  const fundName = isLive
    ? (liveCase.funds as any)?.name ?? '—'
    : 'Silicon Alpha Global Fund';

  const headerTitle     = isLive ? liveCase.client_name.toUpperCase() : 'ABC HOLDINGS LIMITED';
  const headerCaseNum   = isLive ? liveCase.case_number : 'TAML-2026-0087';
  const headerSubtitle  = isLive
    ? `${liveCase.client_type} · ${fundName}${subDisplay ? ' · ' + subDisplay : ''}`
    : 'Corporate / Institutional Client · Silicon Alpha Global Fund · USD 5,000,000';

  const statusLabel = isLive ? liveCase.status.toUpperCase() : 'COMPLIANCE REVIEW REQUIRED';
  const statusStyle: React.CSSProperties = isLive
    ? {
        background: liveCase.status === 'Draft' ? '#f0f5ff' :
                    liveCase.status === 'In Progress' ? '#e0f4fa' :
                    liveCase.status === 'Compliance Review' ? '#fff0d5' :
                    liveCase.status === 'Ready for Approval' ? '#ede9ff' :
                    liveCase.status === 'Approved' ? '#dff4e8' :
                    liveCase.status === 'Rejected' ? '#fde2e2' : '#f5f7fb',
        color: liveCase.status === 'Draft' ? '#3b5dbd' :
               liveCase.status === 'In Progress' ? '#0e6f8e' :
               liveCase.status === 'Compliance Review' ? '#a76300' :
               liveCase.status === 'Ready for Approval' ? '#5b44bd' :
               liveCase.status === 'Approved' ? '#167641' :
               liveCase.status === 'Rejected' ? '#b32626' : '#657086',
        borderRadius: 5, padding: '5px 10px', fontSize: 10, fontWeight: 700, letterSpacing: '0.04em',
      }
    : {
        background: '#fff0d5', color: '#a76300',
        borderRadius: 5, padding: '5px 10px', fontSize: 10, fontWeight: 700, letterSpacing: '0.04em',
      };

  const renderTab = () => {
    if (isLive) {
      // DB-backed case
      switch (activeTab) {
        case 'overview':   return <OverviewTab dbCase={liveCase} onCaseUpdated={setLiveCase} />;
        case 'docs':       return <LiveDocumentsTab caseId={liveCase.id} />;
        case 'kyc':        return <KYCTab caseId={liveCase.id} />;
        case 'pi':         return <PIAssessmentTab caseId={liveCase.id} />;
        case 'aml':        return <LiveAMLReadinessTab caseId={liveCase.id} />;
        case 'exceptions': return <LiveExceptionsTab caseId={liveCase.id} />;
        case 'caseaudit':  return <CaseAuditTrailTab caseId={liveCase.id} isLive={true} />;
        default:           return <NotYetAssessedTab tabLabel={TABS.find(t => t.id === activeTab)?.label ?? activeTab} />;
      }
    }
    // V0 demo workspace
    switch (activeTab) {
      case 'overview':    return <OverviewTab />;
      case 'docs':        return <DocumentsTab />;
      case 'kyc':         return <KYCTab />;
      case 'pi':          return <PIAssessmentTab />;
      case 'risk':        return <RiskProfileTab />;
      case 'aml':         return <AMLAssessmentTab />;
      case 'forms':       return <FormsTab />;
      case 'exceptions':  return <DemoExceptionsTab />;
      case 'caseaudit':   return <CaseAuditTrailTab />;
      default:            return <OverviewTab />;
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
            Case {headerCaseNum}
            {isLive && (
              <span style={{ marginLeft: 8, background: '#f0f5ff', color: '#3b5dbd', borderRadius: 4, padding: '1px 6px', fontSize: 9, fontWeight: 700 }}>
                LIVE
              </span>
            )}
          </div>
          <div style={{ fontSize: 16, fontWeight: 700, margin: '2px 0' }}>{headerTitle}</div>
          <div style={{ fontSize: 11, color: '#657086' }}>{headerSubtitle}</div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={statusStyle}>{statusLabel}</span>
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
          const hasBadge = !isLive && tab.id === 'exceptions';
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
                <span style={{ background: '#fde2e2', color: '#b32626', borderRadius: 8, fontSize: 9, padding: '1px 5px', fontWeight: 700 }}>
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
