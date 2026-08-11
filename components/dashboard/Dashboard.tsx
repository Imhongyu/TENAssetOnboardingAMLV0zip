import React from 'react';
import { KPICard } from './KPICard';
import { CasesTable } from './CasesTable';
import { CaseWorkspace } from '@/components/case-workspace/CaseWorkspace';
import { AIAssistantPanel } from './AIAssistantPanel';

export function Dashboard() {
  return (
    <div style={{ padding: 20 }}>
      {/* KPI row */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(5, 1fr)',
          gap: 12,
          marginBottom: 16,
        }}
      >
        <KPICard label="Open Cases" value={18} sub="4 new this week" />
        <KPICard label="Pending Client Info" value={5} sub="2 overdue" variant="warn" />
        <KPICard label="Compliance Review" value={6} sub="3 medium risk" />
        <KPICard label="Critical Exceptions" value={2} sub="Requires action" variant="danger" />
        <KPICard label="Ready for Approval" value={5} sub="All controls passed" variant="success" />
      </div>

      {/* Main + assistant */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1fr) 310px',
          gap: 14,
          alignItems: 'start',
        }}
      >
        <div>
          <CasesTable />
          <CaseWorkspace />
        </div>
        <AIAssistantPanel />
      </div>
    </div>
  );
}
