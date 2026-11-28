'use client';

// ফুল-পেজ মেমো ও মাল্টি-কাস্টমার ড্রাফট ওয়ার্কস্পেস (POS)
// — PHP-র হুবহু পোর্ট + অফলাইন-ফার্স্ট সেভ (IndexedDB → sync)
import { useMemo, useState } from 'react';
import { db, dirty } from '@/lib/dexie/db';
import { useUIStore } from '@/lib/uiStore';
import { useActionsStore } from '@/lib/actionsStore';
import { useItems, useCustomers, useCategories } from '@/hooks/useAppData';
import { computeRates, unitOptions } from '@/lib/rateMath';
import { buildCatMap, getFullPath } from '@/lib/categoryUtils';
import { buildMemoPrintHtml, triggerPrintHtml } from '@/lib/print';
import { genId, money, todayStr } from '@/lib/format';
import { audit } from '@/lib/authClient';
import { applyMovement } from '@/lib/stock';
import { useStockStore } from '@/lib/stockStore';
import { baseUnitLabel } from '@/lib/stockMath';
import type { ItemRec } from '@/lib/types';

export default function MemoWorkspace() {
  const { memoOpen, setMemoOpen, showToast, lang } = useUIStore();
  const actions = useActionsStore();
  const items = useItems();
  const customers = useCustomers();
  const categories = useCategories();
  const activeLoc = useStockStore((s) => s.active);
  const catMap = useMemo(() => buildCatMap(categories), [categories]);

  const [quickQuery, setQuickQuery] = useState('');
  const [custQuery, setcustQuery] = useState('');

  const drafts = actions.drafts;
  const idx = Math.min(actions.activeDraftIndex, drafts.length - 1);
  const d = drafts[idx];

  const total = d?.items.reduce((s, m) => s + m.total, 0) ?? 0;
  const paid = d?.paid || 0;
  const due = Math.max(0, total - paid);

  // দ্রুত আইটেম সার্চ (top 6)
  const quickMatches = useMemo(() => {
    const q = quickQuery.toLowerCase().trim();
    if (!q) return [];
    return items
      .filter(i => `${i.nameBn} ${i.nameEn} ${i.brand}`.toLowerCase().includes(q))
      .slice(0, 6);
  }, [quickQuery, items]);

  // কাস্টমার সার্চ (top 5)
  const custMatches = useMemo(() => {
    const q = custQuery.toLowerCase().trim();
    if (!q) return [];
    return customers
      .filter(c => c.name.toLowerCase().includes(q) || c.phone.includes(q) || c.id.includes(q.replace(/^#?(\d+).*$/, '$1')))
      .slice(0, 5);
  }, [custQuery, customers]);

  if (!memoOpen || !d) return null;

  function pickCustomer(custId: string) {
    const c = customers.find(x => x.id === custId);
    if (!c) return;
    actions.syncDraftMeta({ custId: c.id, custName: c.name, custPhone: c.phone, custType: c.customerType || 'Customer' });
    setcustQuery('');
  }

  function addToDraft(item: ItemRec, unit: string, rate: number) {
    // রেট ০ হলেও যাবে — মেমো টেবিলে সরাসরি দর এডিট করা যায় (⚠️ ব্যাজসহ)
    if (rate <= 0) showToast(`⚠️ ${item.nameBn} — রেট সেট নেই, মেমোতে দর ঠিক করে নিন`, 'error');
    actions.addToActiveDraft({
      itemId: item.id, categoryId: item.categoryId,
      name: lang === 'bn' ? item.nameBn : item.nameEn, qty: 1, unit, rate,
      total: Math.round(rate * 100) / 100,
    });
  }

  function shareWhatsApp() {
    if (d.items.length === 0) return alert('বর্তমান ড্রাফট কার্ট খালি!');
    const cust = d.custName || 'Customer';
    const mDate = d.date || todayStr();
    let text = `*ইলেকট্রিক্যাল শপ - মেমো*\nতারিখ: ${mDate}\nকাস্টমার: ${cust}\n------------------\n`;
    let t = 0;
    d.items.forEach((m, i) => { t += m.total; text += `${i + 1}. ${m.name} (${m.qty} ${m.unit}) = ৳${m.total.toFixed(2)}\n`; });
    text += `------------------\n*মোট বিল: ৳${t.toFixed(2)}*`;
    window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank');
  }

  function printMemo() {
    if (d.items.length === 0) return alert('বর্তমান ড্রাফট কার্ট খালি!');
    void audit('print', 'Due', d.id, { after: { items: d.items.length, total } });
    triggerPrintHtml(buildMemoPrintHtml({
      shopName: 'ইলেকট্রিক্যাল শপ',
      date: d.date || todayStr(),
      customer: d.custName || 'Walk-in Customer',
      phone: d.custPhone || '',
      items: d.items,
      paid: parseFloat(String(d.paid)) || 0,
    }));
  }

  async function saveMemo() {
    if (d.items.length === 0) return alert('বর্তমান ড্রাফট কার্ট খালি!');
    const cname = (d.custName || '').trim();
    if (!cname) return alert('দয়া করে কাস্টমারের নাম লিখুন!');

    // একই নামের একাধিক আইটেম থাকলে ক্যাটাগরি-লেবেল বসে — যেন ১/২ সাদা বনাম ১/২ কালো আলাদা বোঝা যায়
    const nameCount = new Map<string, number>();
    d.items.forEach(m => nameCount.set(m.name, (nameCount.get(m.name) || 0) + 1));

    let details = '';
    let totalAmount = 0;
    d.items.forEach((m, i) => {
      totalAmount += m.total;
      const catLabel = m.categoryId ? getFullPath(m.categoryId, catMap, 'bn') : '';
      const showCat = catLabel && (nameCount.get(m.name) || 0) > 1;
      details += `${i + 1}. ${m.name}${showCat ? ` [${catLabel}]` : ''} (${m.qty} ${m.unit} × ৳${m.rate}) = ৳${m.total.toFixed(2)}\n`;
    });

    // অটো-কাস্টমার: নাম+ফোন মিললে পুরনো, না হলে নতুন তৈরি
    let customerId = d.custId;
    const phone = (d.custPhone || '').trim();
    if (!customerId) {
      const existing = customers.find(c => c.name === cname && (c.phone || '') === phone);
      if (existing) customerId = existing.id;
    }
    if (!customerId && (cname || phone)) {
      const custRec = dirty({
        id: genId(), name: cname, phone, address: '',
        customerType: d.custType || 'Customer', notes: '',
        createdAt: new Date().toISOString(), synced: 0, updatedAt: Date.now(), deleted: 0,
      });
      await db.customers.put(custRec);
      customerId = custRec.id;
    }

    const paidAmount = parseFloat(String(d.paid)) || 0;
    const now = new Date();
    // সম্পূর্ণ তারিখ-সময় সঠিক instant হিসেবে (সার্ভারে ঠিক থাকবে — আগে টাইমজোন ভেঙে ভুল তারিখ হতো)
    const entryDateIso = new Date(`${d.date || todayStr()}T${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:00`).toISOString();

    const rec = dirty({
      id: genId(),
      customerId: customerId || null,
      customerName: cname,
      customerPhone: phone,
      customerType: d.custType || 'Customer',
      memoDetails: details,
      memoJson: JSON.stringify(d.items),
      totalAmount: Math.round(totalAmount * 100) / 100,
      paidAmount: Math.round(paidAmount * 100) / 100,
      dueAmount: Math.round(Math.max(0, totalAmount - paidAmount) * 100) / 100,
      entryDate: entryDateIso,
      createdAt: new Date().toISOString(),
      synced: 0, updatedAt: Date.now(), deleted: 0,
    });
    await db.dues.put(rec);
    await audit('create', 'Due', rec.id, { after: { customerName: cname, totalAmount: rec.totalAmount, dueAmount: rec.dueAmount } });

    // ---------- ফেজ ২: মেমো-সেভ → স্টক থেকে মাল বাদ (sale_out) ----------
    // অ্যাকটিভ লোকেশন (স্টাফের দোকান/মালিকের বাছাই) থেকে কাটে — unitCapacity রূপান্তরসহ
    const loc = activeLoc ?? { type: 'shop' as const, id: 'shop_main' };
    const lowWarn: string[] = [];
    for (const m of d.items) {
      if (!m.itemId) continue; // পুরনো/ম্যানুয়াল মেমো-লাইন (আইটেম-আইডি নেই) — স্টক-কাট অসম্ভব
      const item = items.find(x => x.id === m.itemId);
      if (!item) continue;
      const { balanceAfter } = await applyMovement({
        item, loc, kind: 'sale_out',
        qty: m.qty, unit: m.unit,
        refType: 'due', refId: rec.id,
        note: `মেমো #${rec.id.slice(0, 8)}`,
      });
      // কম-স্টক হলে অটো-অর্ডারলিস্টে বসাও + সতর্কতা জমাও (রি-রিড — রেন্ডার-স্ন্যাপশট পুট নয়)
      const lvlId = `${item.id}::${loc.type}:${loc.id}`;
      const lvl = (await db.stockLevels.get(lvlId));
      const minQty = lvl?.minQty ?? 0;
      if (minQty > 0 && balanceAfter <= minQty) {
        lowWarn.push(`${item.nameBn} (${balanceAfter} ${baseUnitLabel(item.itemSystem)})`);
        const cur = await db.items.get(item.id);
        if (cur && !cur.deleted && !cur.isShortage) {
          await db.items.put(dirty({ ...cur, isShortage: true }));
        }
      }
    }

    actions.removeActiveDraftAfterSave();
    showToast(`মেমো সেভ হয়েছে! (Customer ID #${customerId || '—'})`);
    if (lowWarn.length > 0) {
      showToast(`⚠️ কম স্টক: ${lowWarn.slice(0, 3).join(', ')}${lowWarn.length > 3 ? ` +${lowWarn.length - 3}` : ''} — অর্ডার লিস্টে যোগ হলো`, 'error');
    }
  }

  function clearDraft() {
    if (!confirm('বর্তমান ড্রাফটের সব আইটেম মুছে ফেলবেন?')) return;
    actions.clearActiveDraftCart();
  }

  return (
    <div id="fullPageMemoWorkspace">
      <div className="memo-top-bar">
        <button type="button" className="btn-back-rate" onClick={() => setMemoOpen(false)}>← রেট খাতা</button>
        <div style={{ fontSize: 14, fontWeight: 800 }}>🧾 মেমো ও অর্ডার ড্রাফট</div>
        <button type="button" className="btn-new-draft" onClick={() => actions.createNewDraft()}>+ নতুন ড্রাফট</button>
      </div>

      <div className="draft-tabs-bar">
        {drafts.map((dr, i) => (
          <button key={dr.id} type="button" className={`draft-tab ${i === idx ? 'active' : ''}`} onClick={() => actions.setActiveDraft(i)} title={`${dr.custName || dr.label} — ${dr.items.length} আইটেম`}>
            <span className="draft-tab-label">{dr.custName || dr.label} ({dr.items.length})</span>
            {drafts.length > 1 && (
              <span className="draft-close-x" role="button" aria-label="ড্রাফট বন্ধ" onClick={(e) => { e.stopPropagation(); actions.closeDraft(i); }}>✕</span>
            )}
          </button>
        ))}
        <button type="button" className="draft-tab draft-add-tab" onClick={() => actions.createNewDraft()} title="নতুন ড্রাফট">+ নতুন</button>
      </div>

      <div className="memo-workspace-body">
        <div className="memo-card-panel" style={{ background: '#f0fdfa', borderColor: '#99f6e4' }}>
          <div style={{ fontSize: 12, fontWeight: 800, color: '#115e59', marginBottom: 5 }}>⚡ দ্রুত আইটেম খুঁজে এই ড্রাফটে যোগ করুন:</div>
          <input
            type="text" className="form-control"
            placeholder="আইটেমের নাম বা ব্র্যান্ড লিখুন (যেমন: 1.5 RM, সুইচ)..."
            value={quickQuery}
            onChange={(e) => setQuickQuery(e.target.value)}
          />
          {quickQuery && quickMatches.length === 0 && (
            <div style={{ color: '#64748b', fontSize: 12, marginTop: 4 }}>কোনো আইটেম পাওয়া যায়নি।</div>
          )}
          {quickMatches.map((it) => (
            <QuickMatch key={it.id} item={it} onAdd={(unit, rate) => addToDraft(it, unit, rate)} />
          ))}
        </div>

        <div className="memo-card-panel">
          <div className="form-group" style={{ marginBottom: 8 }}>
            <label>🔍 পুরোনো কাস্টমার খুঁজুন (নাম, মোবাইল বা ID নম্বর)</label>
            <input type="text" className="form-control" placeholder="নাম, ফোন বা ID লিখুন..." value={custQuery} onChange={(e) => setcustQuery(e.target.value)} />
            {custQuery && custMatches.length === 0 && (
              <small style={{ color: '#64748b' }}>কোনো সেভ করা কাস্টমার পাওয়া যায়নি (নতুন নাম লিখুন)।</small>
            )}
            {custMatches.map((c) => (
              <button key={c.id} type="button" className="cust-match-btn" onClick={() => pickCustomer(c.id)}>
                ✅ ID #{c.id} — {c.name} ({c.phone || 'No Phone'}) [{c.customerType}]
              </button>
            ))}
          </div>

          <div className="form-row-2">
            <div className="form-group" style={{ marginBottom: 8 }}>
              <label>কাস্টমারের নাম *</label>
              <input type="text" className="form-control" placeholder="নাম লিখুন..." value={d.custName} onChange={(e) => actions.syncDraftMeta({ custName: e.target.value })} />
            </div>
            <div className="form-group" style={{ marginBottom: 8 }}>
              <label>মোবাইল নম্বর</label>
              <input type="text" className="form-control" placeholder="017xxxxxxxx" value={d.custPhone} onChange={(e) => actions.syncDraftMeta({ custPhone: e.target.value })} />
            </div>
          </div>

          <div className="form-row-3">
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>তারিখ (Date)</label>
              <input type="date" className="form-control" value={d.date || todayStr()} onChange={(e) => actions.syncDraftMeta({ date: e.target.value })} />
            </div>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>ধরন</label>
              <select className="form-control" value={d.custType || 'Customer'} onChange={(e) => actions.syncDraftMeta({ custType: e.target.value })}>
                <option value="Customer">কাস্টমার</option>
                <option value="Electrician">ইলেকট্রিশিয়ান</option>
              </select>
            </div>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>নগদ জমা (৳)</label>
              <input type="number" step="any" className="form-control" placeholder="0.00" value={d.paid || ''} onChange={(e) => actions.syncDraftMeta({ paid: parseFloat(e.target.value) || 0 })} />
            </div>
          </div>
        </div>

        <div className="memo-card-panel">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px dashed #cbd5e1', paddingBottom: 6, marginBottom: 8 }}>
            <span style={{ fontWeight: 800, fontSize: 14, color: '#0f172a' }}>📋 {d.label} তালিকা</span>
            <button type="button" style={{ background: '#e0f2fe', color: '#0369a1', border: '1px solid #7dd3fc', borderRadius: 6, padding: '4px 8px', fontSize: 11, fontWeight: 700, cursor: 'pointer' }} onClick={() => setMemoOpen(false)}>+ রেট খাতা থেকে নিন</button>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table className="memo-table">
              <thead>
                <tr><th>আইটেম</th><th>পরিমাণ (+/-)</th><th>দর</th><th>মোট</th><th></th></tr>
              </thead>
              <tbody>
                {d.items.length === 0 && (
                  <tr>
                    <td colSpan={5} style={{ textAlign: 'center', color: '#64748b', padding: '14px 4px' }}>
                      এই ড্রাফট কার্ট খালি! উপরে সার্চ করে অথবা রেট খাতা থেকে &quot;+মেমো&quot; চাপুন।
                    </td>
                  </tr>
                )}
                {d.items.map((m, row) => {
                  const catLabel = m.categoryId ? getFullPath(m.categoryId, catMap, 'bn') : '';
                  const sameNameCount = d.items.filter(x => x.name === m.name).length;
                  return (
                    <tr key={`${m.itemId || m.name}-${m.unit}-${m.rate}-${row}`}>
                      <td>
                        {m.name}
                        {catLabel && sameNameCount > 1 && (
                          <div style={{ fontSize: 10.5, color: '#0f766e', fontWeight: 700 }}>📁 {catLabel}</div>
                        )}
                        {m.rate <= 0 && (
                          <div style={{ fontSize: 10.5, color: '#b91c1c', fontWeight: 600 }}>⚠️ রেট সেট নেই — ৳0</div>
                        )}
                      </td>
                    <td>
                      <button type="button" className="qty-ctrl-btn" onClick={() => actions.updateDraftItemQty(row, m.qty - 1)} aria-label="কমান">−</button>
                      {' '}
                      <input
                        className="qty-direct" type="number" step="any" value={m.qty}
                        onChange={(e) => actions.updateDraftItemQty(row, parseFloat(e.target.value) || 0)}
                        aria-label="পরিমাণ"
                      />
                      {' '}
                      <button type="button" className="qty-ctrl-btn" onClick={() => actions.updateDraftItemQty(row, m.qty + 1)} aria-label="বাড়ান">+</button>
                    </td>
                    <td className="rate-cell">
                      <input
                        className="rate-direct"
                        type="number" step="any" min={0}
                        value={m.rate}
                        aria-label="দর"
                        title="দর বদলাতে লিখুন — সাথে সাথে মোট বদলাবে"
                        onChange={(e) => actions.updateDraftItemRate(row, parseFloat(e.target.value) || 0)}
                      />
                    </td>
                    <td>৳{m.total.toFixed(2)}</td>
                    <td><button type="button" className="memo-item-x" onClick={() => actions.removeDraftItem(row)} aria-label="সরান">✕</button></td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div style={{ background: '#f8fafc', borderRadius: 8, padding: 10, marginTop: 8, textAlign: 'right' }}>
            <div style={{ fontSize: 16, fontWeight: 800, color: '#0f172a' }}>মোট বিল: ৳ {total.toFixed(2)}</div>
            {due > 0 ? (
              <div style={{ fontSize: 13, fontWeight: 700, color: '#dc2626', marginTop: 2 }}>বাকি থাকবে: ৳ {due.toFixed(2)}</div>
            ) : (
              <div style={{ fontSize: 13, fontWeight: 700, color: '#16a34a', marginTop: 2 }}>✅ পূর্ণ পরিশোধিত (PAID)</div>
            )}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 12 }}>
            <button type="button" className="btn-submit" style={{ background: '#16a34a', margin: 0 }} onClick={shareWhatsApp}>📲 WhatsApp শেয়ার</button>
            <button type="button" className="btn-submit" style={{ background: '#0284c7', margin: 0 }} onClick={printMemo}>🖨️ প্রিন্ট মেমো</button>
          </div>
          <button type="button" className="btn-submit" style={{ background: '#b45309', marginTop: 8, fontSize: 15 }} onClick={saveMemo}>💾 মেমো সেভ করুন (Paid / Due)</button>
          <button type="button" className="btn-submit btn-danger" style={{ marginTop: 6 }} onClick={clearDraft}>🗑️ বর্তমান ড্রাফট খালি করুন</button>
        </div>
      </div>
    </div>
  );
}

/** দ্রুত সার্চের প্রতিটি ম্যাচ — unit বাটনসহ (PHP quickCatalog) */
function QuickMatch({ item, onAdd }: { item: ItemRec; onAdd: (unit: string, rate: number) => void }) {
  const rates = computeRates(item.itemSystem, item.wholesaleRate, item.retailMargin, item.unitCapacity, item.capacityUnit);
  const options = unitOptions(rates);
  return (
    <div className="quick-match">
      <span className="uname">{item.nameBn} {item.brand ? <small style={{ color: '#64748b' }}>({item.brand})</small> : null}</span>
      <span>
        {options.map((o) => (
          <button key={o.unit} type="button" className={`unit-add-btn ${o.wsSecret ? 'ws-secret' : ''}`} onClick={() => onAdd(o.unit, o.rate)}>
            + {o.unit} (৳{money(o.rate)})
          </button>
        ))}
      </span>
    </div>
  );
}
