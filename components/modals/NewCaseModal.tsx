'use client';
import React, { useState } from 'react';
import { Modal } from '@/components/shared/Modal';

interface NewCaseModalProps {
  open: boolean;
  onClose: () => void;
}

export function NewCaseModal({ open, onClose }: NewCaseModalProps) {
  const [form, setForm] = useState({
    name: '',
    type: 'Corporate / Institutional',
    fund: 'Silicon Alpha Global Fund',
    subscription: '',
    rm: 'Rachel Ng',
  });
  const [submitted, setSubmitted] = useState(false);

  const handleSubmit = () => {
    if (!form.name || !form.subscription) return;
    setSubmitted(true);
  };

  const handleClose = () => {
    setSubmitted(false);
    setForm({ name: '', type: 'Corporate / Institutional', fund: 'Silicon Alpha Global Fund', subscription: '', rm: 'Rachel Ng' });
    onClose();
  };

  const labelStyle: React.CSSProperties = { display: 'block', fontSize: 11, fontWeight: 600, color: '#4c5870', marginBottom: 14 };
  const inputStyle: React.CSSProperties = { display: 'block', width: '100%', marginTop: 5, border: '1px solid #d8dfeb', borderRadius: 6, padding: '9px 10px', fontSize: 12, color: '#162238', outline: 'none' };

  return (
    <Modal open={open} onClose={handleClose} title="Create New Onboarding Case">
      {submitted ? (
        <div style={{ textAlign: 'center', padding: '20px 0' }}>
          <div style={{ fontSize: 28, marginBottom: 10 }}>✓</div>
          <div style={{ fontSize: 15, fontWeight: 700, color: '#15653a', marginBottom: 6 }}>Case Created</div>
          <div style={{ fontSize: 12, color: '#657086', marginBottom: 20 }}>
            {form.name} has been added to the onboarding queue and assigned to {form.rm}.
          </div>
          <button
            onClick={handleClose}
            style={{ border: 'none', background: '#1268e6', color: '#fff', borderRadius: 7, padding: '10px 20px', fontWeight: 600, fontSize: 12, cursor: 'pointer' }}
          >
            Done
          </button>
        </div>
      ) : (
        <>
          <label style={labelStyle}>
            Client / Entity Name *
            <input
              value={form.name}
              onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
              placeholder="e.g. New Client Limited"
              style={inputStyle}
            />
          </label>
          <label style={labelStyle}>
            Client Type
            <select value={form.type} onChange={e => setForm(f => ({ ...f, type: e.target.value }))} style={inputStyle}>
              <option>Individual</option>
              <option>Corporate / Institutional</option>
            </select>
          </label>
          <label style={labelStyle}>
            Fund
            <select value={form.fund} onChange={e => setForm(f => ({ ...f, fund: e.target.value }))} style={inputStyle}>
              <option>Ten Fund Global</option>
              <option>Silicon Alpha Global Fund</option>
              <option>Spring River Greater China Fund</option>
            </select>
          </label>
          <label style={labelStyle}>
            Subscription Amount *
            <input
              value={form.subscription}
              onChange={e => setForm(f => ({ ...f, subscription: e.target.value }))}
              placeholder="e.g. 5,000,000 USD"
              style={inputStyle}
            />
          </label>
          <label style={labelStyle}>
            Relationship Manager
            <select value={form.rm} onChange={e => setForm(f => ({ ...f, rm: e.target.value }))} style={inputStyle}>
              <option>Rachel Ng</option>
              <option>Loretta Cheung</option>
            </select>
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
              disabled={!form.name || !form.subscription}
              style={{ border: 'none', background: (!form.name || !form.subscription) ? '#b3cff7' : '#1268e6', color: '#fff', borderRadius: 7, padding: '9px 16px', fontWeight: 600, fontSize: 12, cursor: (!form.name || !form.subscription) ? 'default' : 'pointer' }}
            >
              Create Case
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
