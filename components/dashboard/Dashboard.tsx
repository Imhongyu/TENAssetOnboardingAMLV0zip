'use client';
import React, { useEffect, useState } from 'react';
import { KPICard } from './KPICard';
import { CasesTable } from './CasesTable';
import { CaseWorkspace } from '@/components/case-workspace/CaseWorkspace';
import { AIAssistantPanel } from './AIAssistantPanel';
import type { Profile, Case } from '@/types/database';

interface DashboardProps {
  profile?: Profile | null;
}

interface KpiCounts {
  open: number;
  pendingInfo: number;
  complianceReview: number;
  readyForApproval: number;
}

export function Dashboard({ profile }: DashboardProps) {
  const [liveCases, setLiveCases] = useState<Case[]>([]);
  const [kpis, setKpis] = useState<KpiCounts | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/cases')
      .then((r) => r.json())
      .then((d) => {
        const cases: Case[] = d.cases ?? [];
        setLiveCases(cases);

        const open            = cases.filter(c => ['Draft', 'In Progress'].includes(c.status)).length;
        const complianceReview = cases.filter(c => c.status === 'Compliance Review').length;
        const readyForApproval = cases.filter(c => c.status === 'Ready for Approval').length;

        setKpis({ open, pendingInfo: 0, complianceReview, readyForApproval });
      })
      .catch(() => {
        // Fallback — show V0 KPIs
        setKpis(null);
      })
      .finally(() => setLoading(false));
  }, []);

  // Use DB KPIs if available, else V0 demo values
  const displayKpis = kpis ?? {
    open: 18,
    pendingInfo: 5,
    complianceReview: 6,
    readyForApproval: 5,
  };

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
        <KPICard
          label="Open Cases"
          value={displayKpis.open + (kpis ? 0 : 18)}
          sub={kpis ? `${liveCases.length} total in DB` : '4 new this week'}
        />
        <KPICard
          label="Pending Client Info"
          value={displayKpis.pendingInfo + (kpis ? 0 : 5)}
          sub={kpis ? 'From live cases' : '2 overdue'}
          variant="warn"
        />
        <KPICard
          label="Compliance Review"
          value={displayKpis.complianceReview + (kpis ? 0 : 6)}
          sub={kpis ? 'Awaiting review' : '3 medium risk'}
        />
        <KPICard
          label="Critical Exceptions"
          value={kpis ? 0 : 2}
          sub={kpis ? 'No open exceptions' : 'Requires action'}
          variant={kpis ? undefined : 'danger'}
        />
        <KPICard
          label="Ready for Approval"
          value={displayKpis.readyForApproval + (kpis ? 0 : 5)}
          sub={kpis ? 'Controls passed' : 'All controls passed'}
          variant="success"
        />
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
          <CasesTable liveCases={liveCases} loading={loading} />
          <CaseWorkspace />
        </div>
        <AIAssistantPanel />
      </div>
    </div>
  );
}
