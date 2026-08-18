'use client';
import React, { useState, useEffect } from 'react';
import { Sidebar, type NavView } from '@/components/layout/Sidebar';
import { Topbar } from '@/components/layout/Topbar';
import { DemoBanner } from '@/components/layout/DemoBanner';
import { Dashboard } from '@/components/dashboard/Dashboard';
import { CasesView } from '@/components/views/CasesView';
import { DocumentsView } from '@/components/views/DocumentsView';
import { ComplianceReviewView } from '@/components/views/ComplianceReviewView';
import { ApprovalsView } from '@/components/views/ApprovalsView';
import { RulesView } from '@/components/views/RulesView';
import { ReportsView } from '@/components/views/ReportsView';
import { AuditView } from '@/components/views/AuditView';
import { SecurityAuditView } from '@/components/views/SecurityAuditView';
import { SecurityPrivacyView } from '@/components/views/SecurityPrivacyView';
import { RoleAdminView } from '@/components/views/RoleAdminView';
import { NewCaseModal } from '@/components/modals/NewCaseModal';
import type { Profile } from '@/types/database';

interface AppShellProps {
  profile: Profile | null;
  initialView?: string;
}

export function AppShell({ profile, initialView = 'dashboard' }: AppShellProps) {
  const [activeView, setActiveView] = useState<NavView>(initialView as NavView);
  const [newCaseOpen, setNewCaseOpen] = useState(false);
  // R2-7: fetch effective roles to determine admin nav visibility
  const [effectiveIsAdmin, setEffectiveIsAdmin] = useState<boolean>(
    profile?.role === 'ADMIN' // optimistic from primary role
  );

  useEffect(() => {
    fetch('/api/auth/me')
      .then(r => r.ok ? r.json() : null)
      .then(d => {
        if (d?.effectiveRoles) {
          setEffectiveIsAdmin((d.effectiveRoles as string[]).includes('ADMIN'));
        }
      })
      .catch(() => { /* keep optimistic value */ });
  }, []);

  const renderView = () => {
    switch (activeView) {
      case 'dashboard':        return <Dashboard profile={profile} />;
      case 'cases':            return <CasesView />;
      case 'documents':        return <DocumentsView />;
      case 'review':           return <ComplianceReviewView />;
      case 'approvals':        return <ApprovalsView />;
      case 'rules':            return <RulesView />;
      case 'reports':          return <ReportsView />;
      case 'audit':            return <AuditView />;
      case 'security-audit':   return <SecurityAuditView />;
      case 'security-privacy': return <SecurityPrivacyView profile={profile} />;
      case 'role-admin':       return <RoleAdminView />;
      default:                 return <Dashboard profile={profile} />;
    }
  };

  return (
    <div style={{ display: 'flex', minHeight: '100vh', background: '#f5f7fb' }}>
      <Sidebar activeView={activeView} onNavigate={setActiveView} profile={profile} effectiveIsAdmin={effectiveIsAdmin} />

      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
        <DemoBanner />
        <Topbar onNewCase={() => setNewCaseOpen(true)} onNavigate={setActiveView} profile={profile} />
        <main style={{ flex: 1, overflowY: 'auto' }}>
          {renderView()}
        </main>
      </div>

      <NewCaseModal open={newCaseOpen} onClose={() => setNewCaseOpen(false)} />
    </div>
  );
}
