'use client';

// বাকি খাতা মডাল — জমা ফর্ম, প্রিন্ট, ডিলিট (PHP-র পোর্ট)
import { useMemo, useState } from 'react';
import Modal from './Modal';
import { db, dirty } from '@/lib/dexie/db';
import { useDues } from '@/hooks/useAppData';
import { useUIStore } from '@/lib/uiStore';
import { buildMemoPrintHtml, triggerPrintHtml } from '@/lib/print';
import { fmtDate, fmtDateSafe } from '@/lib/format';
import { audit } from '@/lib/authClient';

export default function DueModal() {
  const { openModal, setOpenModal, showToast } = useUIStore();
  const open = openModal === 'due';
  const dues = useDues();
  const [payValues, setPayValues] = useState<Record<string, string>>({});

  const sorted = useMemo(() => [...dues].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)), [dues]);
  const dueOnly = sorted.filter(d => d.dueAmount > 0);
  const totalDueSum = dues.reduce((s, m) => s + m.dueAmount, 0);

  async function payDue(recId: string) {
    const m = dues.find(x => x.id === recId);
    if (!m) return;
    const pay = parseFloat(payValues[recId] || '') || 0;
    if (pay <= 0) return;
    const rec = dirty({ ...m });
    rec.paidAmount = Math.round((rec.paidAmount + pay) * 100) / 100;
    rec.dueAmount = Math.round(Math.max(0, rec.dueAmount - pay) * 100) / 100;
    await db.dues.put(rec);
    await audit('update', 'Due', rec.id, { before: { paidAmount: m.paidAmount, dueAmount: m.dueAmount }, after: { paid: pay, paidAmount: rec.paidAmount, dueAmount: rec.dueAmount } });
    setPayValues((p) => ({ ...p, [recId]: '' }));
    showToast('বকেয়া টাকা জমা নেওয়া হয়েছে!');
  }

  async function deleteDue(recId: string) {
    if (!confirm('এই বাকি এন্ট্রি ডিলিট করতে চান?')) return;
    const m = dues.find(x => x.id === recId);
    if (!m) return;
    const rec = dirty({ ...m, deleted: 1 });
    await db.dues.put(rec);
    await audit('delete', 'Due', rec.id, { before: { customerName: m.customerName, dueAmount: m.dueAmount } });
    showToast('এন্ট্রি মুছে ফেলা হয়েছে।');
  }

  function printMemo(recId: string) {
    const m = dues.find(x => x.id === recId);
    if (!m) return;
    void audit('print', 'Due', m.id);
    const items = m.memoJson ? (JSON.parse(m.memoJson) as { name: string; qty: number; unit: string; rate: number; total: number }[]) : [];
    triggerPrintHtml(buildMemoPrintHtml({
      shopName: 'ইলেকট্রিক্যাল শপ',
      date: m.entryDate || m.createdAt,
      customer: m.customerName, phone: m.customerPhone,
      items, paid: m.paidAmount, memoNo: m.id,
    }));
  }

  return (
    <Modal open={open} onClose={() => setOpenModal(null)} title={`📒 বাকি খাতা (মোট বাকি: ৳${totalDueSum.toFixed(2)})`}>
      {dueOnly.length === 0 && <div className="empty-state">বর্তমানে কারো কাছে কোনো বকেয়া নেই।</div>}

      {dueOnly.map(m => (
        <div key={m.id} className="due-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontWeight: 800, fontSize: 14 }}>
              {m.customerName} <small style={{ color: '#64748b', fontWeight: 600 }}>({m.customerType})</small>
            </span>
            <span style={{ color: '#dc2626', fontWeight: 800, fontSize: 14 }}>বাকি: ৳{m.dueAmount.toFixed(2)}</span>
          </div>
          <div style={{ fontSize: 11.5, color: '#64748b', marginTop: 3 }}>
            📅 বাকির তারিখ: {fmtDateSafe(m.entryDate || m.createdAt)}
            {m.updatedAt > 0 && fmtDate(m.createdAt) !== fmtDate(new Date(m.updatedAt)) && <> &nbsp;|&nbsp; 🕒 সর্বশেষ জমা: {fmtDate(new Date(m.updatedAt))}</>}
          </div>
          <div style={{ fontSize: 12, color: '#475569', marginTop: 2 }}>📞 {m.customerPhone || '—'}</div>
          <div style={{ fontSize: 12, marginTop: 2, fontWeight: 600 }}>মোট: ৳{m.totalAmount.toFixed(2)} | জমা: ৳{m.paidAmount.toFixed(2)}</div>
          <div className="memo-pre" style={{ marginTop: 5 }}>{m.memoDetails}</div>

          <div className="pay-row">
            <input
              className="form-control" type="number" step="any" placeholder="জমা টাকা..."
              value={payValues[m.id] || ''} onChange={(e) => setPayValues((p) => ({ ...p, [m.id]: e.target.value }))}
            />
            <button type="button" className="btn-submit" style={{ width: 'auto', margin: 0, background: '#16a34a', padding: '9px 14px' }} onClick={() => payDue(m.id)}>জমা</button>
            <button type="button" style={{ background: '#0284c7', color: '#fff', border: 'none', borderRadius: 8, padding: '9px 12px', cursor: 'pointer', fontWeight: 700 }} onClick={() => printMemo(m.id)}>🖨️</button>
            <button type="button" style={{ background: '#dc2626', color: '#fff', border: 'none', borderRadius: 8, padding: '9px 12px', cursor: 'pointer', fontWeight: 700 }} onClick={() => deleteDue(m.id)}>🗑️</button>
          </div>
        </div>
      ))}
    </Modal>
  );
}
