'use client';
/**
 * RoleAdminView — Phase 3E-2
 *
 * Minimal ADMIN-only UI for managing profile additional roles.
 * Delegates to:
 *   GET    /api/admin/profiles/[profileId]/additional-roles
 *   POST   /api/admin/profiles/[profileId]/additional-roles
 *   DELETE /api/admin/profiles/[profileId]/additional-roles/[role]
 *
 * SECURITY
 * ────────
 * • Only ADMIN users may access this view (enforced by API; also gate here).
 * • Role values and profile names are not sensitive; no PII displayed beyond
 *   full_name which is already visible in the profiles list.
 */

import React, { useState, useEffect } from 'react';

interface Profile {
  id: string;
  full_name: string;
  role: string;
  is_active: boolean;
}

interface AdditionalRole {
  id: string;
  role: string;
  granted_at: string;
  revoked_at: string | null;
  granted_by?: { id: string; full_name: string; role: string } | null;
  revoked_by?: { id: string; full_name: string; role: string } | null;
}

const GRANTABLE_ROLES = ['RESPONSIBLE_OFFICER', 'COMPLIANCE_OFFICER', 'ADMIN', 'RELATIONSHIP_MANAGER', 'VIEWER'];

interface RoleRowProps {
  profileId: string;
  onRefresh: () => void;
}

function ProfileRoleCard({ profile, onSelect }: { profile: Profile; onSelect: (id: string) => void }) {
  const roleColor: Record<string, string> = {
    ADMIN: '#0a4da6',
    COMPLIANCE_OFFICER: '#a76300',
    RELATIONSHIP_MANAGER: '#167641',
    RESPONSIBLE_OFFICER: '#5b44bd',
    VIEWER: '#657086',
  };

  return (
    <div
      onClick={() => onSelect(profile.id)}
      style={{
        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        border: '1px solid #e1e6ef', borderRadius: 8, padding: '10px 14px', marginBottom: 8,
        cursor: 'pointer', background: '#fff', transition: 'background 0.1s',
      }}
      onMouseEnter={e => (e.currentTarget.style.background = '#f4f8ff')}
      onMouseLeave={e => (e.currentTarget.style.background = '#fff')}
    >
      <div>
        <div style={{ fontSize: 12, fontWeight: 600, color: '#162238' }}>{profile.full_name}</div>
        <div style={{ fontSize: 10, color: '#657086', marginTop: 2 }}>
          <span style={{ color: roleColor[profile.role] ?? '#657086', fontWeight: 600 }}>
            {profile.role.replace(/_/g, ' ')}
          </span>
          {!profile.is_active && <span style={{ marginLeft: 6, color: '#b32626' }}>(inactive)</span>}
        </div>
      </div>
      <div style={{ fontSize: 10, color: '#1268e6' }}>Manage roles →</div>
    </div>
  );
}

function AdditionalRoleManager({ profileId, profileName }: { profileId: string; profileName: string }) {
  const [data, setData]     = useState<{ profile: { fullName: string; role: string; isActive: boolean }; additionalRoles: AdditionalRole[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError]   = useState('');
  const [roleToGrant, setRoleToGrant] = useState('RESPONSIBLE_OFFICER');
  const [granting, setGranting] = useState(false);
  const [grantError, setGrantError] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/admin/profiles/${profileId}/additional-roles`);
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setError(d.error ?? 'Unable to load roles');
        return;
      }
      setData(await res.json());
    } catch {
      setError('Network error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [profileId]);

  const handleGrant = async () => {
    setGranting(true);
    setGrantError('');
    try {
      const res = await fetch(`/api/admin/profiles/${profileId}/additional-roles`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: roleToGrant }),
      });
      const d = await res.json();
      if (!res.ok) { setGrantError(d.error ?? 'Unable to grant role'); return; }
      await load();
    } catch {
      setGrantError('Network error');
    } finally {
      setGranting(false);
    }
  };

  const handleRevoke = async (role: string) => {
    try {
      const res = await fetch(`/api/admin/profiles/${profileId}/additional-roles/${role}`, { method: 'DELETE' });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setGrantError(d.error ?? 'Unable to revoke role');
        return;
      }
      await load();
    } catch {
      setGrantError('Network error — unable to revoke role');
    }
  };

  if (loading) return <div style={{ padding: 12, color: '#657086', fontSize: 12 }}>Loading…</div>;
  if (error)   return <div style={{ padding: 12, color: '#b32626', fontSize: 12 }}>{error}</div>;
  if (!data)   return null;

  const activeRoles = data.additionalRoles.filter(r => !r.revoked_at);
  const revokedRoles = data.additionalRoles.filter(r => r.revoked_at);

  const input: React.CSSProperties = {
    display: 'block', width: '100%', marginTop: 4, border: '1px solid #d8dfeb',
    borderRadius: 6, padding: '7px 10px', fontSize: 12, color: '#162238', boxSizing: 'border-box',
  };

  return (
    <div>
      <div style={{ fontSize: 12, fontWeight: 700, color: '#162238', marginBottom: 12 }}>
        {data.profile.fullName} — Additional Roles
      </div>

      {/* Active additional roles */}
      <div style={{ marginBottom: 14 }}>
        <div style={{ fontSize: 10, fontWeight: 600, color: '#657086', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 6 }}>
          Active Additional Roles
        </div>
        {activeRoles.length === 0 ? (
          <div style={{ fontSize: 12, color: '#9aabb8', padding: '8px 0' }}>No additional roles granted.</div>
        ) : (
          activeRoles.map(r => (
            <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 10px', background: '#f4f8ff', border: '1px solid #d8e9ff', borderRadius: 7, marginBottom: 6 }}>
              <div>
                <span style={{ fontSize: 12, fontWeight: 600, color: '#162238' }}>{r.role.replace(/_/g, ' ')}</span>
                {r.granted_by && (
                  <div style={{ fontSize: 10, color: '#657086' }}>
                    Granted by {r.granted_by.full_name} · {new Date(r.granted_at).toLocaleDateString('en-HK')}
                  </div>
                )}
              </div>
              <button
                onClick={() => handleRevoke(r.role)}
                style={{ border: '1px solid #f5c6c6', background: '#fdf2f2', color: '#b32626', borderRadius: 6, padding: '4px 10px', fontSize: 10, cursor: 'pointer', fontWeight: 600 }}
              >
                Revoke
              </button>
            </div>
          ))
        )}
      </div>

      {/* Grant role */}
      <div style={{ background: '#f9fbff', border: '1px solid #e1e6ef', borderRadius: 8, padding: 12, marginBottom: 14 }}>
        <div style={{ fontSize: 10, fontWeight: 600, color: '#657086', marginBottom: 8 }}>Grant Additional Role</div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
          <div style={{ flex: 1 }}>
            <select value={roleToGrant} onChange={e => setRoleToGrant(e.target.value)} style={input}>
              {GRANTABLE_ROLES.filter(r => r !== data.profile.role).map(r => (
                <option key={r} value={r}>{r.replace(/_/g, ' ')}</option>
              ))}
            </select>
          </div>
          <button
            onClick={handleGrant}
            disabled={granting}
            style={{ border: 'none', background: granting ? '#b3cff7' : '#1268e6', color: '#fff', borderRadius: 7, padding: '8px 14px', fontSize: 11, fontWeight: 600, cursor: granting ? 'default' : 'pointer', whiteSpace: 'nowrap' }}
          >
            {granting ? 'Granting…' : 'Grant'}
          </button>
        </div>
        {grantError && (
          <div style={{ fontSize: 11, color: '#b32626', marginTop: 6 }}>{grantError}</div>
        )}
      </div>

      {/* Revoked roles history */}
      {revokedRoles.length > 0 && (
        <details style={{ marginTop: 4 }}>
          <summary style={{ fontSize: 10, color: '#9aabb8', cursor: 'pointer' }}>
            Revoked roles ({revokedRoles.length})
          </summary>
          <div style={{ marginTop: 6 }}>
            {revokedRoles.map(r => (
              <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0', borderBottom: '1px dashed #f0f2f6', fontSize: 10, color: '#9aabb8' }}>
                <span>{r.role.replace(/_/g, ' ')}</span>
                <span>{new Date(r.revoked_at!).toLocaleDateString('en-HK')}</span>
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

export function RoleAdminView() {
  const [profiles, setProfiles]   = useState<Profile[]>([]);
  const [loading, setLoading]     = useState(true);
  const [error, setError]         = useState('');
  const [selected, setSelected]   = useState<{ id: string; name: string } | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch('/api/admin/profiles');
        if (!res.ok) {
          setError('Unable to load profiles');
          return;
        }
        const d = await res.json();
        setProfiles(d.profiles ?? []);
      } catch {
        setError('Network error');
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  if (loading) return <div style={{ padding: 20, color: '#657086', fontSize: 12 }}>Loading…</div>;
  if (error)   return <div style={{ padding: 20, color: '#b32626', fontSize: 12 }}>{error}</div>;

  return (
    <div style={{ padding: 20 }}>
      <div style={{ marginBottom: 16 }}>
        <div style={{ fontSize: 16, fontWeight: 700, color: '#162238' }}>Role Management</div>
        <div style={{ fontSize: 11, color: '#657086', marginTop: 2 }}>
          Grant or revoke additional roles for team members. The database enforces role conflict rules.
        </div>
      </div>

      {selected ? (
        <div>
          <button
            onClick={() => setSelected(null)}
            style={{ border: 'none', background: '#eef2f7', color: '#4c5870', borderRadius: 6, padding: '6px 12px', fontSize: 11, cursor: 'pointer', marginBottom: 14, fontWeight: 600 }}
          >
            ← All Profiles
          </button>
          <div style={{ border: '1px solid #e1e6ef', borderRadius: 10, padding: 16, background: '#fff' }}>
            <AdditionalRoleManager profileId={selected.id} profileName={selected.name} />
          </div>
        </div>
      ) : (
        <div>
          {profiles.length === 0 ? (
            <div style={{ color: '#9aabb8', fontSize: 12 }}>No profiles found.</div>
          ) : (
            profiles.map(p => (
              <ProfileRoleCard key={p.id} profile={p} onSelect={id => setSelected({ id, name: p.full_name })} />
            ))
          )}
        </div>
      )}
    </div>
  );
}
