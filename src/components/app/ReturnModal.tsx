'use client';

// মাল ফেরত, বদল ও নষ্ট/ওয়ারেন্টি মোডাল — PHP-র হুবহু পোর্ট
// এক্সচেঞ্জ-পিক-মোড: রেট খাতায় "+বদলে নিন" বাটন চালু করে বদলের মাল বাছাই
// v2: প্রতিটি আইটেমের ক্যাটাগরি-পাথ দেখায় (১/২ সাদা বনাম ১/২ কালো পাইপ আলাদা বোঝা যায়)
import { useMemo, useState } from 'react';
import Modal from './Modal';
import { db, dirty } from '@/lib/dexie/db';
import { useCategories, useCustomers, useDues, useReturns } from '@/hooks/useAppData';
import { useUIStore } from '@/lib/uiStore';
import { useActionsStore } from '@/lib/actionsStore';
import { buildCatMap, getFullPath } from '@/lib/categoryUtils';
import { genId, fmtDateSafe } from '@/lib/format';
import { audit } from '@/lib/authClient';
import { applyMovement } from '@/lib/stock';
import { useStockStore } from '@/lib/stockStore';
import { useItems } from '@/hooks/useAppData';
import type { CustomerRec, ExchangeItem, ItemRec } from '@/lib/types';

export default function ReturnModal() {
  const { openModal, setOpenModal, showToast } = useUIStore();
  const open = openModal === 'return';
  const customers = useCustomers();
  const dues = useDues();
  const returns = useReturns();
  const categories = useCategories();
  const items = useItems();
  const activeLoc = useStockStore((s) => s.active);
  const catMap = useMemo(() => buildCatMap(categories), [categories]);

  const actions = useActionsStore();
  const { returnItems, exchangeItems, returnCustId, returnCustName, returnCustPhone } = actions;

  const [custQuery, setCustQuery] = useState('');
  const [pickedCustId, setPickedCustId] = useState<string | null>(null);
  const [retDate, setRetDate] = useState(() => {
    const n = new Date();
    return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
  });
  const [condition, setCondition] = useState<'good' | 'defective'>('good');
  const [retNotes, setRetNotes] = useState('');
  const [settled, setSettled] = useState('');

  // কাস্টমার সার্চ (মেমোতে যেমন)
  const custMatches = useMemo(() => {
    const q = custQuery.toLowerCase().trim();
    if (!q) return [];
    return customers.filter(c => c.name.toLowerCase().includes(q) || c.phone.includes(q) || c.id.includes(q)).slice(0, 5);
  }, [custQuery, customers]);

  const pickedCust: CustomerRec | undefined = pickedCustId ? customers.find(c => c.id === pickedCustId) : undefined;
  const custMemos = useMemo(() => {
    if (!pickedCust) return [];
    return dues.filter(m => m.customerId === pickedCust.id || (m.customerName === pickedCust.name && m.customerPhone === pickedCust.phone));
  }, [dues, pickedCust]);

  const returnedTotal = returnItems.reduce((s, i) => s + i.total, 0);
  const exchangedTotal = exchangeItems.reduce((s, i) => s + i.total, 0);
  const net = Math.round((exchangedTotal - returnedTotal) * 100) / 100;

  /** ক্যাটাগরি-পাথ ব্যাজ (একই নামের আলাদা আইটেম আলাদা করে দেখাতে) */
  const catBadge = (it: { categoryId?: string | null }): string => {
    if (!it.categoryId) return '';
    return getFullPath(it.categoryId, catMap, 'bn');
  };
  /** একই নামের একাধিক সারি আছে কি না — থাকলে ক্যাটাগরি দেখানো জরুরি */
  const hasDupNames = (list: { name: string }[]) => list.some((x, i) => list.findIndex(y => y.name === x.name) !== i);

  function pickCustomer(c: CustomerRec) {
    setPickedCustId(c.id);
    actions.setReturnCustomer(c.id, c.name, c.phone);
    setCustQuery('');
  }

  function returnMemoItem(it: ExchangeItem) {
    actions.addReturnItem(it);
  }

  async function saveReturnExchange() {
    if (returnItems.length === 0 && exchangeItems.length === 0) { showToast('ফেরত বা বদলের তালিকা খালি!', 'error'); return; }
    if (!retDate) { showToast('ফেরতের তারিখ দিন!', 'error'); return; }

    const custName = returnCustName || pickedCust?.name || '';
    const fmtList = (items: ExchangeItem[]) =>
      items.map(x => {
        const cat = x.categoryId ? getFullPath(x.categoryId, catMap, 'bn') : '';
        return `${x.name}${cat ? ` [${cat}]` : ''} (${x.unit}) (${x.qty}×৳${x.rate})`;
      }).join(', ');

    let settledCash = 0;
    let settlementStatus = '';
    const settledNum = parseFloat(settled) || 0;

    if (net > 0) {
      settledCash = Math.min(settledNum, net);
      const remainder = Math.round((net - settledCash) * 100) / 100;
      settlementStatus = settledCash >= net
        ? `পূর্ণ নগদ আদায় (Paid ৳${settledCash.toFixed(2)})`
        : `জমা: ৳${settledCash.toFixed(2)} | বাকি: ৳${remainder.toFixed(2)}`;
    } else if (net < 0) {
      settledCash = Math.min(settledNum, Math.abs(net));
      settlementStatus = settledCash > 0
        ? `কাস্টমারকে ক্যাশ ফেরত: ৳${settledCash.toFixed(2)} (প্রাপ্য ছিল ৳${Math.abs(net).toFixed(2)})`
        : 'সমান বদল (Even Exchange)';
    } else {
      settlementStatus = 'সমান বদল (Even Exchange)';
    }

    const rec = dirty({
      id: genId(),
      customerId: returnCustId || pickedCust?.id || null,
      customerName: custName,
      customerPhone: returnCustPhone || pickedCust?.phone || '',
      returnCondition: condition,
      returnedItems: fmtList(returnItems),
      returnedTotal: Math.round(returnedTotal * 100) / 100,
      exchangedItems: fmtList(exchangeItems),
      exchangedTotal: Math.round(exchangedTotal * 100) / 100,
      netBalance: net,
      settledCash: Math.round(settledCash * 100) / 100,
      settlementStatus,
      notes: retNotes,
      createdAt: new Date().toISOString(),
      synced: 0, updatedAt: Date.now(), deleted: 0,
    });

    // net > 0 এবং কম জমা হলে বাকিটা অটো বাকি খাতায়
    if (net > 0 && settledNum < net) {
      const dueRec = dirty({
        id: genId(),
        customerId: rec.customerId,
        customerName: custName,
        customerPhone: rec.customerPhone,
        customerType: 'Exchange Due',
        memoDetails: `🔄 এক্সচেঞ্জ বাকি (${retDate}):\nফেরত: ${fmtList(returnItems)} (৳${returnedTotal.toFixed(2)})\nনিয়েছে: ${fmtList(exchangeItems)} (৳${exchangedTotal.toFixed(2)})`,
        memoJson: null,
        totalAmount: net, paidAmount: settledNum,
        dueAmount: Math.round((net - settledNum) * 100) / 100,
        entryDate: retDate,
        createdAt: new Date().toISOString(),
        synced: 0, updatedAt: Date.now(), deleted: 0,
      });
      await db.transaction('rw', db.returns, db.dues, async () => {
        await db.returns.put(rec);
        await db.dues.put(dueRec);
      });
    } else {
      await db.returns.put(rec);
    }
    await audit('create', 'Return', rec.id, { after: { customerName: custName, returnedTotal: rec.returnedTotal, exchangedTotal: rec.exchangedTotal, netBalance: rec.netBalance } });

    // ---------- ফেজ ২: রিটার্ন-স্টক — ভালো ফেরত স্টকে ঢোকে (return_in), বদলের মাল যায় (sale_out) ----------
    // নষ্ট/ওয়ারেন্টি ফেরত বিক্রয়-স্টকে ঢোকে না (নোট-সহ লেজারে রেকর্ড থাকে)
    const loc = activeLoc ?? { type: 'shop' as const, id: 'shop_main' };
    const findItem = (it: ExchangeItem): ItemRec | undefined =>
      it.itemId ? items.find(x => x.id === it.itemId) : undefined;
    if (condition === 'good') {
      for (const it of returnItems) {
        const item = findItem(it);
        if (!item) continue;
        await applyMovement({
          item, loc, kind: 'return_in',
          qty: it.qty, unit: it.unit,
          refType: 'return', refId: rec.id,
          note: 'ভালো ফেরত (বিক্রয়যোগ্য)',
        });
      }
    }
    for (const it of exchangeItems) {
      const item = findItem(it);
      if (!item) continue;
      await applyMovement({
        item, loc, kind: 'sale_out',
        qty: it.qty, unit: it.unit,
        refType: 'return', refId: rec.id,
        note: 'বদলে নেওয়া মাল',
      });
    }

    actions.resetExchangeLists();
    setSettled(''); setRetNotes(''); setPickedCustId(null);
    showToast('রিটার্ন / এক্সচেঞ্জ হিসাব সেভ হয়েছে!');
  }

  async function deleteReturn(id: string) {
    if (!confirm('রিটার্ন রেকর্ড ডিলিট করতে চান?')) return;
    const cur = await db.returns.get(id);
    if (!cur) return;
    // নোট: লেজার append-only — এই রিটার্নের স্টক-মুভমেন্ট থেকেই যায় (রিভার্স লাগলে ম্যানুয়াল গণনা/সমন্বয়ে করুন)
    const rec = dirty({ ...cur, deleted: 1 });
    await db.returns.put(rec);
    await audit('delete', 'Return', rec.id, { before: { customerName: cur.customerName, returnedTotal: cur.returnedTotal } });
    showToast('রিটার্ন রেকর্ড মুছে ফেলা হয়েছে।');
  }

  function startExchangePick() {
    if (!returnCustName && !pickedCust) { showToast('আগে কাস্টমার সিলেক্ট করুন!', 'error'); return; }
    useUIStore.getState().setExchangePickMode(true);
    setOpenModal(null);
  }

  return (
    <Modal open={open} onClose={() => setOpenModal(null)} title="🔄 মাল ফেরত, বদল ও নষ্ট/ওয়ারেন্টি">
      {/* কাস্টমার সার্চ */}
      <div className="form-group">
        <label>🔍 কাস্টমার খুঁজুন (তার কেনা মেমো থেকে ফেরত নেওয়ার জন্য)</label>
        <input className="form-control" placeholder="নাম, ফোন বা ID লিখুন..." value={custQuery} onChange={(e) => setCustQuery(e.target.value)} />
        {custMatches.map(c => (
          <button key={c.id} type="button" className="cust-match-btn" onClick={() => pickCustomer(c)}>
            ✅ ID #{c.id} — {c.name} ({c.phone || 'No Phone'})
          </button>
        ))}
      </div>

      {/* কাস্টমারের মেমো → প্রতি আইটেমে "🔄 ফেরত নিন" */}
      {pickedCust && (
        <div style={{ marginBottom: 10 }}>
          <div style={{ fontSize: 12.5, fontWeight: 800, marginBottom: 4 }}>📋 {pickedCust.name}-এর মেমো লিস্ট:</div>
          {custMemos.length === 0 && <div style={{ color: '#64748b', fontSize: 12 }}>কোনো মেমো পাওয়া যায়নি।</div>}
          {custMemos.map(m => {
            const items: ExchangeItem[] = m.memoJson ? JSON.parse(m.memoJson) : [];
            const dupNames = hasDupNames(items);
            return (
              <div key={m.id} className="cust-card" style={{ marginBottom: 6 }}>
                <div style={{ fontSize: 11.5, color: '#64748b', marginBottom: 3 }}>🧾 মেমো #{m.id} — {fmtDateSafe(m.entryDate || m.createdAt)}</div>
                {items.length === 0 && <div style={{ fontSize: 11.5, color: '#94a3b8' }}>(মেমোতে আইটেম বিস্তারিত নেই)</div>}
                {items.map((it, i) => {
                  const cat = catBadge(it);
                  return (
                    <div key={`${it.itemId || it.name}-${i}`} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4, fontSize: 12.5, padding: '2px 0' }}>
                      <span style={{ minWidth: 0 }}>
                        {it.name} ({it.qty} {it.unit} × ৳{it.rate})
                        {(dupNames || cat) && cat && (
                          <small style={{ display: 'block', color: '#0f766e', fontWeight: 700, fontSize: 10.5 }}>📁 {cat}</small>
                        )}
                        {it.rate <= 0 && (
                          <small style={{ display: 'block', color: '#b91c1c', fontWeight: 700, fontSize: 10.5 }}>⚠️ রেট সেট নেই — ৳০</small>
                        )}
                      </span>
                      <button type="button" className="unit-add-btn" style={{ background: '#fff1f2', borderColor: '#fecdd3', color: '#9f1239', flexShrink: 0 }} onClick={() => returnMemoItem(it)}>🔄 ফেরত নিন</button>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}

      {/* ১. ফেরত লিস্ট */}
      <div className="ret-box">
        <div className="box-title">⬇️ ১. কাস্টমার যা ফেরত দিচ্ছে (Returned Items)</div>
        {returnItems.length === 0 && <div style={{ fontSize: 12, color: '#9f1239' }}>খালি — উপরে মেমো থেকে বা রেট খাতার &quot;🔄ফেরত&quot; বাটন থেকে যোগ করুন।</div>}
        {returnItems.map((it, row) => {
          const dup = hasDupNames(returnItems);
          const cat = catBadge(it);
          return (
            <div className="ret-item-row" key={`${it.itemId || it.name}-${it.unit}-${row}`}>
              <span style={{ minWidth: 0 }}>
                {it.name} <small>({it.unit})</small>
                {dup && cat && <small style={{ display: 'block', color: '#0f766e', fontWeight: 700, fontSize: 10.5 }}>📁 {cat}</small>}
              </span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                <button type="button" className="qty-ctrl-btn" onClick={() => actions.updateReturnItemQty(row, it.qty - 1)}>−</button>
                <b>{it.qty}</b>
                <button type="button" className="qty-ctrl-btn" onClick={() => actions.updateReturnItemQty(row, it.qty + 1)}>+</button>
                <b style={{ marginLeft: 4 }}>৳{it.total.toFixed(2)}</b>
              </span>
            </div>
          );
        })}
        {returnItems.length > 0 && (
          <div style={{ textAlign: 'right', fontWeight: 800, fontSize: 13, color: '#9f1239', marginTop: 4 }}>
            মোট ফেরত: ৳{returnedTotal.toFixed(2)}
          </div>
        )}
      </div>

      {/* ২. বদলে নেওয়া লিস্ট */}
      <div className="exc-box">
        <div className="box-title">⬆️ ২. বদলে যা নতুন নিচ্ছে</div>
        {exchangeItems.length === 0 && <div style={{ fontSize: 12, color: '#166534' }}>খালি — নিচের বাটন চেপে রেট খাতা থেকে &quot;+বদলে নিন&quot; দিয়ে বাছাই করুন।</div>}
        {exchangeItems.map((it, row) => {
          const dup = hasDupNames(exchangeItems);
          const cat = catBadge(it);
          return (
            <div className="ret-item-row" key={`${it.itemId || it.name}-${it.unit}-${row}`}>
              <span style={{ minWidth: 0 }}>
                {it.name} <small>({it.unit})</small>
                {dup && cat && <small style={{ display: 'block', color: '#0f766e', fontWeight: 700, fontSize: 10.5 }}>📁 {cat}</small>}
              </span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                <button type="button" className="qty-ctrl-btn" onClick={() => actions.updateExchangeItemQty(row, it.qty - 1)}>−</button>
                <b>{it.qty}</b>
                <button type="button" className="qty-ctrl-btn" onClick={() => actions.updateExchangeItemQty(row, it.qty + 1)}>+</button>
                <b style={{ marginLeft: 4 }}>৳{it.total.toFixed(2)}</b>
              </span>
            </div>
          );
        })}
        {exchangeItems.length > 0 && (
          <div style={{ textAlign: 'right', fontWeight: 800, fontSize: 13, color: '#166534', marginTop: 4 }}>
            মোট নেওয়া: ৳{exchangedTotal.toFixed(2)}
          </div>
        )}
        <button type="button" className="btn-submit" style={{ background: '#16a34a', margin: '8px 0 0' }} onClick={startExchangePick}>+ রেট খাতা থেকে নিন</button>
      </div>

      {/* ব্যালেন্স ব্যানার */}
      {net > 0 && <div className="bal-banner bal-shop-gets">✅ দোকান পাবে (Customer Will Pay): ৳ {net.toFixed(2)}</div>}
      {net < 0 && <div className="bal-banner bal-cust-gets">💸 কাস্টমার ফেরত পাবে (Refund): ৳ {Math.abs(net).toFixed(2)}</div>}
      {net === 0 && (returnItems.length > 0 || exchangeItems.length > 0) && <div className="bal-banner bal-even">⚖️ হিসাব সমান (Even Exchange): ৳ 0.00</div>}

      {/* সেটেলমেন্ট */}
      {net > 0 && (
        <div className="settle-box settle-shop">
          <label style={{ fontSize: 12.5, fontWeight: 800, color: '#166534' }}>
            💵 কাস্টমার এখন নগদ জমা দিল কত? (কম দিলে বাকি খাতায় অটো যোগ হবে):
          </label>
          <input type="number" step="any" placeholder={net.toFixed(2)} value={settled} onChange={(e) => setSettled(e.target.value)} />
          <div style={{ fontSize: 11.5, marginTop: 5, fontWeight: 600, color: '#166534' }}>
            {(parseFloat(settled) || 0) >= net ? '✅ কোনো বাকি থাকছে না (পূর্ণ পরিশোধিত)' : `📌 অটোমেটিক বাকি খাতায় যোগ হবে: ৳${(net - (parseFloat(settled) || 0)).toFixed(2)}`}
          </div>
        </div>
      )}
      {net < 0 && (
        <div className="settle-box settle-cust">
          <label style={{ fontSize: 12.5, fontWeight: 800, color: '#9f1239' }}>💸 কাস্টমারকে নগদ ফেরত দেওয়া হলো কত? (৳):</label>
          <input type="number" step="any" placeholder={Math.abs(net).toFixed(2)} value={settled} onChange={(e) => setSettled(e.target.value)} />
          <div style={{ fontSize: 11.5, marginTop: 5, fontWeight: 600, color: '#9f1239' }}>
            📌 কাস্টমারের প্রাপ্য ৳{Math.abs(net).toFixed(2)} থেকে নগদ ফেরত: ৳{(parseFloat(settled) || 0).toFixed(2)}
          </div>
        </div>
      )}

      {/* ফর্ম */}
      <div className="form-row-2">
        <div className="form-group"><label>ফেরতের তারিখ *</label>
          <input type="date" className="form-control" value={retDate} onChange={(e) => setRetDate(e.target.value)} />
        </div>
        <div className="form-group"><label>ফেরত মালের অবস্থা *</label>
          <select className="form-control" value={condition} onChange={(e) => setCondition(e.target.value as 'good' | 'defective')}>
            <option value="good">✅ ভালো মাল (বিক্রয়যোগ্য)</option>
            <option value="defective">⚠️ নষ্ট / কাজ করে না (ওয়ারেন্টি)</option>
          </select>
        </div>
      </div>
      <div className="form-row-2">
        <div className="form-group"><label>কাস্টমারের নাম</label>
          <input className="form-control" value={returnCustName} onChange={(e) => actions.setReturnCustomer(returnCustId, e.target.value, returnCustPhone)} />
        </div>
        <div className="form-group"><label>মোবাইল</label>
          <input className="form-control" value={returnCustPhone} onChange={(e) => actions.setReturnCustomer(returnCustId, returnCustName, e.target.value)} />
        </div>
      </div>
      <div className="form-group">
        <label>নোট / সমস্যার বিবরণ (ঐচ্ছিক)</label>
        <textarea className="form-control" rows={2} placeholder="যেমন: সুইচ কাজ করে না..." value={retNotes} onChange={(e) => setRetNotes(e.target.value)} />
      </div>

      <button type="button" className="btn-submit" onClick={saveReturnExchange}>💾 তারিখসহ রিটার্ন / এক্সচেঞ্জ সেভ করুন</button>

      {/* সাম্প্রতিক রিটার্ন লিস্ট */}
      <div style={{ marginTop: 14, borderTop: '1px dashed #cbd5e1', paddingTop: 10 }}>
        <div style={{ fontWeight: 800, fontSize: 13, marginBottom: 6 }}>🕘 সাম্প্রতিক রিটার্ন/এক্সচেঞ্জ ({returns.length})</div>
        {returns.length === 0 && <div className="empty-state" style={{ padding: 16 }}>এখনো কোনো রিটার্ন বা এক্সচেঞ্জ রেকর্ড নেই।</div>}
        {[...returns].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, 100).map(r => (
          <div key={r.id} className={`return-log-card cond-${r.returnCondition}`}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 4 }}>
              <b>{r.customerName}</b>
              <span>{r.returnCondition === 'defective' ? '⚠️ নষ্ট/ওয়ারেন্টি' : '✅ ভালো ফেরত'}</span>
            </div>
            <div style={{ fontSize: 11.5, color: '#64748b', margin: '3px 0' }}>
              📅 {fmtDateSafe(r.createdAt)}
            </div>
            <div>⬇️ ফেরত: {r.returnedItems} <b>(৳{r.returnedTotal.toFixed(2)})</b></div>
            {r.exchangedItems && <div>⬆️ নিয়েছে: {r.exchangedItems} <b>(৳{r.exchangedTotal.toFixed(2)})</b></div>}
            <div>
              {r.netBalance > 0 && <>দোকান পাবে: <b>৳{r.netBalance.toFixed(2)}</b></>}
              {r.netBalance < 0 && <>কাস্টমার ফেরত পাবে: <b>৳{Math.abs(r.netBalance).toFixed(2)}</b></>}
              {r.netBalance === 0 && <>সমান বদল (৳0.00)</>}
              {' — '}{r.settlementStatus}
            </div>
            {r.notes && <div style={{ color: '#64748b', fontSize: 11.5 }}>📝 {r.notes}</div>}
            <div style={{ textAlign: 'right', marginTop: 3 }}>
              <button type="button" className="btn-mini" onClick={() => deleteReturn(r.id)}>🗑️</button>
            </div>
          </div>
        ))}
      </div>
    </Modal>
  );
}
