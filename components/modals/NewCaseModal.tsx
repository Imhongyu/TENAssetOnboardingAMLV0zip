'use client';
import React, { useState, useEffect } from 'react';
import { Modal } from '@/components/shared/Modal';
import { useRouter } from 'next/navigation';

interface NewCaseModalProps {
  open: boolean;
  onClose: () => void;
}

interface FundOption { id: string; name: string; base_currency: string; }
interface ProfileOption { id: string; full_name: string; role: string; }

export function NewCaseModal({ open, onClose }: NewCaseModalProps) {
  const router = useRouter();
  const [form, setForm] = useState({
    client_name: '',
    client_type: 'Corporate / Institutional',
    fund_id: '',
    subscription_amount: '',
    subscription_currency: 'USD',
    assigned_to: '',
    internal_note: '',
  });
  const [funds, setFunds] = useState<FundOption[]>([]);
  const [profiles, setProfiles] = useState<ProfileOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState<{ caseNumber: string; id: string } | null>(null);

  // Load funds and profiles when modal opens
  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setError('');
    Promise.all([
      fetch('/api/funds').then((r) => r.json()),
      fetch('/api/profiles').then((r) => r.json()),
    ])
      .then(([fundsData, profilesData]) => {
        setFunds(fundsData.funds ?? []);
        setProfiles(profilesData.profiles ?? []);
        if (fundsData.funds?.length > 0) {
          setForm((f) => ({ ...f, fund_id: fundsData.funds[0].id }));
        }
      })
      .catch(() => setError('Unable to load form data. Please try again.'))
      .finally(() => setLoading(false));
  }, [open]);

  const handleClose = () => {
    setCreated(null);
    setError('');
    setForm({
      client_name: '',
      client_type: 'Corporate / Institutional',
      fund_id: '',
      subscription_amount: '',
      subscription_currency: 'USD',
      assigned_to: '',
      internal_note: '',
    });
    onClose();
  };

  const handleSubmit = async () => {
    if (!form.client_name.trim() || !form.subscription_amount || !form.fund_id) return;
    setSubmitting(true);
    setError('');
    try {
      const res = await fetch('/api/cases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...form,
          subscription_amount: parseFloat(form.subscription_amount.replace(/,/g, '')),
          assigned_to: form.assigned_to || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? 'Unable to create case. Please try again.');
        return;
      }
      setCreated({ caseNumber: data.case.case_number, id: data.case.id });
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoToCase = () => {
    if (created) {
      router.push(`/cases/${created.id}`);
      handleClose();
    }
  };

  const labelStyle: React.CSSProperties = {
    display: 'block', fontSize: 11, fontWeight: 600, color: '#4c5870', marginBottom: 14,
  };
  const inputStyle: React.CSSProperties = {
    display: 'block', width: '100%', marginTop: 5, border: '1px solid #d8dfeb',
    borderRadius: 6, padding: '9px 10px', fontSize: 12, color: '#162238', outline: 'none',
    boxSizing: 'border-box',
  };

  return (
    <Modal open={open} onClose={handleClose} title="Create New Onboarding Case">
      {created ? (
        <div style={{ textAlign: 'center', padding: '20px 0' }}>
          <div style={{ fontSize: 28, marginBottom: 10 }}>✓</div>
          <div style={{ fontSize: 15, fontWeight: 700, color: '#15653a', marginBottom: 6 }}>
            Case Created
          </div>
          <div style={{ fontSize: 13, fontWeight: 600, color: '#162238', marginBottom: 4 }}>
            {created.caseNumber}
          </div>
          <div style={{ fontSize: 12, color: '#657086', marginBottom: 24 }}>
            {form.client_name} has been added to the onboarding queue.
          </div>
          <div style={{ display: 'flex', justifyContent: 'center', gap: 8 }}>
            <button
              onClick={handleClose}
              style={{ border: 'none', background: '#eef2f7', color: '#22324e', borderRadius: 7, padding: '10px 18px', fontWeight: 600, fontSize: 12, cursor: 'pointer' }}
            >
              Back to Dashboard
            </button>
            <button
              onClick={handleGoToCase}
              style={{ border: 'none', background: '#1268e6', color: '#fff', borderRadius: 7, padding: '10px 18px', fontWeight: 600, fontSize: 12, cursor: 'pointer' }}
            >
              Open Case Workspace →
            </button>
          </div>
        </div>
      ) : (
        <>
          {error && (
            <div style={{ background: '#fdf2f2', border: '1px solid #f5c6c6', borderRadius: 7, padding: '10px 12px', marginBottom: 14, fontSize: 12, color: '#b32626' }}>
              ⚠ {error}
            </div>
          )}
          {loading ? (
            <div style={{ textAlign: 'center', padding: 24, color: '#657086', fontSize: 12 }}>
              Loading form…
            </div>
          ) : (
            <>
              <label style={labelStyle}>
                Client / Entity Name *
                <input
                  value={form.client_name}
                  onChange={(e) => setForm((f) => ({ ...f, client_name: e.target.value }))}
                  placeholder="e.g. New Client Limited"
                  style={inputStyle}
                />
              </label>

              <label style={labelStyle}>
                Client Type *
                <select
                  value={form.client_type}
                  onChange={(e) => setForm((f) => ({ ...f, client_type: e.target.value }))}
                  style={inputStyle}
                >
                  <option value="Individual">Individual</option>
                  <option value="Corporate / Institutional">Corporate / Institutional</option>
                </select>
              </label>

              <label style={labelStyle}>
                Fund *
                <select
                  value={form.fund_id}
                  onChange={(e) => setForm((f) => ({ ...f, fund_id: e.target.value }))}
                  style={inputStyle}
                >
                  <option value="">Select a fund…</option>
                  {funds.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name} ({f.base_currency})
                    </option>
                  ))}
                </select>
              </label>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 8, marginBottom: 14 }}>
                <label style={{ ...labelStyle, marginBottom: 0 }}>
                  Subscription Amount *
                  <input
                    value={form.subscription_amount}
                    onChange={(e) => setForm((f) => ({ ...f, subscription_amount: e.target.value }))}
                    placeholder="e.g. 5000000"
                    type="number"
                    min="0"
                    step="1"
                    style={{ ...inputStyle, marginBottom: 0 }}
                  />
                </label>
                <label style={{ ...labelStyle, marginBottom: 0 }}>
                  Currency
                  <select
                    value={form.subscription_currency}
                    onChange={(e) => setForm((f) => ({ ...f, subscription_currency: e.target.value }))}
                    style={{ ...inputStyle, marginBottom: 0 }}
                  >
                    <option>USD</option>
                    <option>HKD</option>
                    <option>EUR</option>
                    <option>GBP</option>
                  </select>
                </label>
              </div>

              <label style={labelStyle}>
                Assigned Owner
                <select
                  value={form.assigned_to}
                  onChange={(e) => setForm((f) => ({ ...f, assigned_to: e.target.value }))}
                  style={inputStyle}
                >
                  <option value="">Unassigned</option>
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.full_name} ({p.role.replace(/_/g, ' ')})
                    </option>
                  ))}
                </select>
              </label>

              <label style={labelStyle}>
                Internal Note
                <textarea
                  value={form.internal_note}
                  onChange={(e) => setForm((f) => ({ ...f, internal_note: e.target.value }))}
                  placeholder="Optional — internal note for this case"
                  rows={3}
                  style={{ ...inputStyle, resize: 'vertical' }}
                />
              </label>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
                <button
                  onClick={handleClose}
                  style={{ border: 'none', background: '#eef2f7', color: '#22324e', borderRadius: 7, padding: '9px 16px', fontWeight: 600, fontSize: 12, cursor: 'pointer' }}
                >
                  Cancel
                </button>
                <button
                  onClick={handleSubmit}
                  disabled={submitting || !form.client_name.trim() || !form.subscription_amount || !form.fund_id}
                  style={{
                    border: 'none',
                    background: (submitting || !form.client_name.trim() || !form.subscription_amount || !form.fund_id) ? '#b3cff7' : '#1268e6',
                    color: '#fff',
                    borderRadius: 7,
                    padding: '9px 18px',
                    fontWeight: 600,
                    fontSize: 12,
                    cursor: (submitting || !form.client_name.trim() || !form.subscription_amount || !form.fund_id) ? 'default' : 'pointer',
                    minWidth: 110,
                  }}
                >
                  {submitting ? 'Creating…' : 'Create Case'}
                </button>
              </div>
            </>
          )}
        </>
      )}
    </Modal>
  );
}
