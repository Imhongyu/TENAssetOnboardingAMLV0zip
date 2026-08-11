'use client';
import React, { useState } from 'react';
import { Sidebar, type NavView } from '@/components/layout/Sidebar';
import { Topbar } from '@/components/layout/Topbar';
import { Dashboard } from '@/components/dashboard/Dashboard';
import { CasesView } from '@/components/views/CasesView';
import { DocumentsView } from '@/components/views/DocumentsView';
import { ComplianceReviewView } from '@/components/views/ComplianceReviewView';
import { ApprovalsView } from '@/components/views/ApprovalsView';
import { RulesView } from '@/components/views/RulesView';
import { ReportsView } from '@/components/views/ReportsView';
import { AuditView } from '@/components/views/AuditView';
import { NewCaseModal } from '@/components/modals/NewCaseModal';

export default function Home() {
  const [activeView, setActiveView] = useState<NavView>('dashboard');
  const [newCaseOpen, setNewCaseOpen] = useState(false);

  const renderView = () => {
    switch (activeView) {
      case 'dashboard':  return <Dashboard />;
      case 'cases':      return <CasesView />;
      case 'documents':  return <DocumentsView />;
      case 'review':     return <ComplianceReviewView />;
      case 'approvals':  return <ApprovalsView />;
      case 'rules':      return <RulesView />;
      case 'reports':    return <ReportsView />;
      case 'audit':      return <AuditView />;
      default:           return <Dashboard />;
    }
  };

  return (
    <div style={{ display: 'flex', minHeight: '100vh', background: '#f5f7fb' }}>
      <Sidebar activeView={activeView} onNavigate={setActiveView} />

      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
        <Topbar onNewCase={() => setNewCaseOpen(true)} />
        <main style={{ flex: 1, overflowY: 'auto' }}>
          {renderView()}
        </main>
      </div>

      <NewCaseModal open={newCaseOpen} onClose={() => setNewCaseOpen(false)} />
    </div>
  );
}
