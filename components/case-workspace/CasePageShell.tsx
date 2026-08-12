'use client';
import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Sidebar } from '@/components/layout/Sidebar';
import { Topbar } from '@/components/layout/Topbar';
import { DemoBanner } from '@/components/layout/DemoBanner';
import { CaseWorkspace } from '@/components/case-workspace/CaseWorkspace';
import { NewCaseModal } from '@/components/modals/NewCaseModal';
import type { Profile, Case } from '@/types/database';

interface CasePageShellProps {
  profile: Profile;
  dbCase: Case;
}

export function CasePageShell({ profile, dbCase }: CasePageShellProps) {
  const router = useRouter();
  const [newCaseOpen, setNewCaseOpen] = useState(false);

  return (
    <div style={{ display: 'flex', minHeight: '100vh', background: '#f5f7fb' }}>
      <Sidebar
        activeView="cases"
        onNavigate={(view) => {
          if (view === 'cases') router.push('/dashboard?view=cases');
          else router.push(`/dashboard?view=${view}`);
        }}
        profile={profile}
      />

      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
        <DemoBanner />
        <Topbar
          onNewCase={() => setNewCaseOpen(true)}
          onNavigate={(view) => router.push(`/dashboard?view=${view}`)}
          profile={profile}
        />

        <main style={{ flex: 1, overflowY: 'auto', padding: 20 }}>
          {/* Back navigation */}
          <div style={{ marginBottom: 14 }}>
            <button
              onClick={() => router.push('/dashboard?view=cases')}
              style={{
                background: 'transparent',
                border: 'none',
                color: '#1268e6',
                fontSize: 12,
                cursor: 'pointer',
                padding: 0,
                display: 'flex',
                alignItems: 'center',
                gap: 5,
              }}
            >
              ← Back to Cases
            </button>
          </div>

          <CaseWorkspace dbCase={dbCase} />
        </main>
      </div>

      <NewCaseModal open={newCaseOpen} onClose={() => setNewCaseOpen(false)} />
    </div>
  );
}
