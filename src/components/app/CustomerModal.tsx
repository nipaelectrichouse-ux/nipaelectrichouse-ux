'use client';

// কাস্টমার মডাল — তালিকা, যোগ/এডিট/ডিলিট, হিস্ট্রি প্রোফাইল (PHP-র পোর্ট)
import { useMemo, useState } from 'react';
import Modal from './Modal';
import { db, dirty } from '@/lib/dexie/db';
import { useCustomers, useDues } from '@/hooks/useAppData';
import { useUIStore } from '@/lib/uiStore';
import { buildMemoPrintHtml, triggerPrintHtml } from '@/lib/print';
import { fmtDate, fmtDateSafe, genId } from '@/lib/format';
import { audit } from '@/lib/authClient';
import type { CustomerRec } from '@/lib/types';

const TYPES = [
  { v: 'Customer', bn: 'সাধারণ কাস্টমার' },
  { v: 'Electrician', bn: 'ইলেকট্রিশিয়ান' },
  { v: 'Contractor', bn: 'কন্ট্রাক্টর' },
  { v: 'প্রতিষ্ঠান', bn: 'প্রতিষ্ঠান' },
];

export default function CustomerModal() {
  const { openModal, setOpenModal, showToast } = useUIStore();
  const open = openModal === 'customer';
  const customers = useCustomers();
  const dues = useDues();
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<CustomerRec | null>(null);
  const [historyId, setHistoryId] = useState<string | null>(null);

  // ফর্ম স্টেট
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [type, setType] = useState('Customer');
  const [notes, setNotes] = useState('');

  function beginEdit(c: CustomerRec) {
    setEditing(c);
    setName(c.name); setPhone(c.phone); setAddress(c.address);
    setType(c.customerType || 'Customer'); setNotes(c.notes || '');
  }

  function resetForm() {
    setEditing(null);
    setName(''); setPhone(''); setAddress(''); setType('Customer'); setNotes('');
  }

  const filtered = useMemo(() => {
    const query = q.toLowerCase().trim();
    if (!query) return customers;
    return customers.filter(c =>
      c.name.toLowerCase().includes(query) || c.phone.includes(query) || c.id.includes(query)
    );
  }, [q, customers]);

  const historyCustomer = customers.find(c => c.id === historyId);
  const historyMemos = useMemo(() => {
    if (!historyCustomer) return [];
    return dues.filter(m =>
      m.customerId === historyCustomer.id ||
      (m.customerName === historyCustomer.name && m.customerPhone === historyCustomer.phone)
    );
  }, [dues, historyCustomer]);

  async function save() {
    if (!name.trim()) { showToast('নাম লিখুন!', 'error'); return; }
    if (editing) {
      const rec = dirty({ ...editing });
      Object.assign(rec, { name: name.trim(), phone, address, customerType: type, notes });
      // PHP-র মতো: due_ledger-এর denormalized নামও আপডেট
      await db.transaction('rw', db.customers, db.dues, async () => {
        await db.customers.put(rec);
        const related = await db.dues.filter(x => x.customerId === rec.id).toArray();
        for (const dueRec of related) {
          dueRec.customerName = rec.name;
          dueRec.customerPhone = rec.phone;
          dueRec.customerType = rec.customerType;
          dirty(dueRec);
          await db.dues.put(dueRec);
        }
      });
      showToast('কাস্টমার আপডেট হয়েছে!');
      await audit('update', 'Customer', rec.id, { before: { name: editing.name, phone: editing.phone }, after: { name: rec.name, phone: rec.phone } });
      resetForm();
    } else {
      const rec = dirty({
        id: genId(), name: name.trim(), phone, address, customerType: type, notes,
        createdAt: new Date().toISOString(), synced: 0, updatedAt: Date.now(), deleted: 0,
      });
      await db.customers.put(rec);
      await audit('create', 'Customer', rec.id, { after: { name: rec.name, phone: rec.phone } });
      showToast(`নতুন কাস্টমার যুক্ত হয়েছে! (ID #${rec.id})`);
    }
    resetForm();
  }

  async function remove(c: CustomerRec) {
    if (!confirm(`${c.name} — ডিলিট করতে চান?`)) return;
    const rec = dirty({ ...c, deleted: 1 });
    await db.customers.put(rec);
    await audit('delete', 'Customer', rec.id, { before: { name: c.name, phone: c.phone } });
    showToast('কাস্টমার মুছে ফেলা হয়েছে।');
  }

  function printMemo(memoId: string) {
    const m = dues.find(x => x.id === memoId);
    if (!m) return;
    const items = m.memoJson ? (JSON.parse(m.memoJson) as { name: string; qty: number; unit: string; rate: number; total: number }[]) : [];
    triggerPrintHtml(buildMemoPrintHtml({
      shopName: 'ইলেকট্রিক্যাল শপ',
      date: m.entryDate || m.createdAt,
      customer: m.customerName, phone: m.customerPhone,
      items, paid: m.paidAmount, memoNo: m.id,
    }));
  }

  const histStats = useMemo(() => {
    const bought = historyMemos.reduce((s, m) => s + m.totalAmount, 0);
    const paidTotal = historyMemos.reduce((s, m) => s + m.paidAmount, 0);
    const dueTotal = historyMemos.reduce((s, m) => s + m.dueAmount, 0);
    return { bought, paidTotal, dueTotal };
  }, [historyMemos]);

  return (
    <Modal open={open} onClose={() => { setOpenModal(null); setHistoryId(null); setEditing(null); }} title="👤 কাস্টমার তালিকা">
      {historyCustomer && (
        <div style={{ marginBottom: 10 }}>
          <button type="button" className="btn-submit" style={{ background: '#0f172a', margin: 0, marginBottom: 8, fontSize: 12, padding: '8px 10px' }} onClick={() => setHistoryId(null)}>← তালিকায় ফিরুন</button>
          <div className="cust-card" style={{ borderLeftColor: '#0f766e' }}>
            <div className="cname">{historyCustomer.name} <small style={{ color: '#64748b' }}>(ID #{historyCustomer.id})</small></div>
            <div style={{ fontSize: 12, color: '#475569' }}>
              📞 {historyCustomer.phone || '—'} &nbsp;|&nbsp; {historyCustomer.customerType}
            </div>
          </div>
          <div className="stat-grid">
            <div className="stat-box"><div className="v">৳{histStats.bought.toFixed(0)}</div><div className="l">মোট কেনা</div></div>
            <div className="stat-box"><div className="v">৳{histStats.paidTotal.toFixed(0)}</div><div className="l">মোট জমা</div></div>
            <div className="stat-box"><div className="v" style={{ color: '#dc2626' }}>৳{histStats.dueTotal.toFixed(0)}</div><div className="l">মোট বাকি</div></div>
          </div>
          {historyMemos.length === 0 && <div className="empty-state" style={{ padding: 16 }}>কোনো মেমো নেই।</div>}
          {historyMemos.map(m => (
            <div key={m.id} className="cust-card" style={{ borderLeftColor: m.dueAmount > 0 ? '#dc2626' : '#16a34a' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontWeight: 700, fontSize: 12.5 }}>মেমো #{m.id} — {fmtDateSafe(m.entryDate || m.createdAt)}</span>
                {m.dueAmount > 0 ? <span className="badge-due">বাকি ৳{m.dueAmount.toFixed(0)}</span> : <span className="badge-paid">Paid</span>}
              </div>
              <div className="memo-pre" style={{ marginTop: 5, fontSize: 11.5 }}>{m.memoDetails}</div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 5, fontSize: 12, color: '#475569' }}>
                <span>মোট: ৳{m.totalAmount.toFixed(2)} | জমা: ৳{m.paidAmount.toFixed(2)}</span>
                <button type="button" onClick={() => printMemo(m.id)} style={{ background: '#0284c7', color: '#fff', border: 'none', borderRadius: 5, padding: '3px 7px', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>🖨️ প্রিন্ট</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {!historyCustomer && (
        <>
          <div className="form-group">
            <input
              type="text" className="form-control"
              placeholder="🔍 নাম, মোবাইল বা ID নম্বর দিয়ে কাস্টমার খুঁজুন..."
              value={q} onChange={(e) => setQ(e.target.value)}
            />
          </div>

          <div style={{ margin: '6px 0 10px', border: '1px dashed #cbd5e1', borderRadius: 10, padding: 10 }}>
            <div style={{ fontSize: 12.5, fontWeight: 800, marginBottom: 6 }}>{editing ? `✏️ এডিট: ${editing.name}` : '➕ নতুন কাস্টমার যোগ করুন'}</div>
            <div className="form-row-2">
              <div className="form-group"><label>নাম *</label><input className="form-control" value={name} onChange={(e) => setName(e.target.value)} /></div>
              <div className="form-group"><label>মোবাইল</label><input className="form-control" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="017xxxxxxxx" /></div>
            </div>
            <div className="form-group"><label>ঠিকানা</label><input className="form-control" value={address} onChange={(e) => setAddress(e.target.value)} /></div>
            <div className="form-group"><label>ধরন</label>
              <select className="form-control" value={type} onChange={(e) => setType(e.target.value)}>
                {TYPES.map(t => <option key={t.v} value={t.v}>{t.bn}</option>)}
              </select>
            </div>
            <div className="form-group"><label>নোট</label><textarea className="form-control" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button type="button" className="btn-submit" style={{ margin: 0 }} onClick={save}>{editing ? '💾 আপডেট করুন' : '💾 সেভ করুন'}</button>
              {editing && <button type="button" className="btn-submit btn-danger" style={{ margin: 0 }} onClick={resetForm}>বাতিল</button>}
            </div>
          </div>

          {filtered.length === 0 && (
            <div className="empty-state">এখনো কোনো কাস্টমার সেভ করা হয়নি।</div>
          )}
          {filtered.map(c => (
            <div key={c.id} className="cust-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 6 }}>
                <div style={{ minWidth: 0 }}>
                  <div className="cname">{c.name} <small style={{ color: '#64748b' }}>(ID #{c.id})</small></div>
                  <div style={{ fontSize: 12, color: '#475569', marginTop: 2 }}>
                    📞 {c.phone || '—'} &nbsp;|&nbsp; {c.customerType}
                    {c.address && <> &nbsp;|&nbsp; 🏠 {c.address}</>}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                  <button type="button" className="btn-mini" title="হিস্ট্রি" onClick={() => setHistoryId(c.id)}>📋</button>
                  <button type="button" className="btn-mini" title="এডিট" onClick={() => beginEdit(c)}>✏️</button>
                  <button type="button" className="btn-mini" title="ডিলিট" onClick={() => remove(c)}>🗑️</button>
                </div>
              </div>
            </div>
          ))}
        </>
      )}
    </Modal>
  );
}
