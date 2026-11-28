'use client';

// ============================================================
// 🛒 অর্ডার লিস্ট মোডাল — ঘাটতি মালের অর্ডার বাছাই ও সাপ্লায়ারে পাঠানো
// • রেট খাতার প্রতিটি আইটেমের 🛒 বাটন = অর্ডার লিস্টে যোগ/বাদ
// • এখানে: সার্চ করে দ্রুত যোগ, লিস্ট দেখা, পরিমাণ, হিসাব
// • WhatsApp-এ সাপ্লায়ারকে পাঠানোর জন্য টেক্সট তৈরি
// • সব ডাটা IndexedDB (অফলাইন) — সিঙ্ক হলে TiDB
// ============================================================
import { useMemo, useState } from 'react';
import Modal from './Modal';
import { db, dirty } from '@/lib/dexie/db';
import { useItems, useCategories, useStockLevels } from '@/hooks/useAppData';
import { useUIStore } from '@/lib/uiStore';
import { buildCatMap, getFullPath } from '@/lib/categoryUtils';
import { computeRates, unitOptions } from '@/lib/rateMath';
import { todayStr } from '@/lib/format';
import { useStockStore } from '@/lib/stockStore';
import { itemLowAt } from '@/lib/stock';
import type { ItemRec } from '@/lib/types';

export default function OrderListModal() {
  const { openModal, setOpenModal, showToast, lang } = useUIStore();
  const items = useItems();
  const categories = useCategories();
  const levels = useStockLevels();
  const activeLoc = useStockStore((s) => s.active);
  const map = useMemo(() => buildCatMap(categories), [categories]);
  const open = openModal === 'order';
  const [q, setQ] = useState('');

  // অর্ডার লিস্ট = ঘাটতি-চিহ্নিত (isShortage) + স্টক-ভিত্তিক কম-পড়া আইটেম (ফেজ ২ অটো-এন্ট্রি)
  const orderItems = useMemo(
    () => items
      .filter(i => i.isShortage || (activeLoc && itemLowAt(levels, i.id, activeLoc)))
      .sort((a, b) => (a.nameBn || '').localeCompare(b.nameBn || '')),
    [items, levels, activeLoc]
  );

  // দ্রুত যোগের জন্য সার্চ রেজাল্ট (যারা লিস্টে নেই)
  const orderItemIds = useMemo(() => new Set(orderItems.map(i => i.id)), [orderItems]);
  const matches = useMemo(() => {
    const query = q.toLowerCase().trim();
    if (!query) return [];
    return items
      .filter(i => !orderItemIds.has(i.id))
      .filter(i => `${i.nameBn} ${i.nameEn} ${i.brand}`.toLowerCase().includes(query))
      .slice(0, 8);
  }, [q, items, orderItemIds]);

  // আনুমানিক খরচ (খুচরা রেটে, পিস/বেস ইউনিটে)
  const est = useMemo(() => {
    let t = 0;
    for (const it of orderItems) {
      const rates = computeRates(it.itemSystem, it.wholesaleRate, it.retailMargin, it.unitCapacity, it.capacityUnit);
      const opts = unitOptions(rates);
      t += (opts[0]?.rate || 0);
    }
    return t;
  }, [orderItems]);

  async function toggleOrder(it: ItemRec) {
    const cur = await db.items.get(it.id);
    if (!cur || cur.deleted) return;
    await db.items.put(dirty({ ...cur, isShortage: !cur.isShortage }));
    showToast(cur.isShortage ? `অর্ডার লিস্ট থেকে বাদ: ${it.nameBn}` : `🛒 অর্ডার লিস্টে যুক্ত: ${it.nameBn}`);
  }

  async function clearAll() {
    if (orderItems.length === 0) return;
    if (!confirm(`অর্ডার লিস্টের ${orderItems.length} টি আইটেম সব সরাতে চান?`)) return;
    await db.transaction('rw', db.items, async () => {
      for (const it of orderItems) {
        const cur = await db.items.get(it.id);
        if (cur && cur.isShortage) {
          await db.items.put(dirty({ ...cur, isShortage: false }));
        }
      }
    });
    showToast('অর্ডার লিস্ট খালি করা হয়েছে');
  }

  function shareWhatsApp() {
    if (orderItems.length === 0) return alert('অর্ডার লিস্ট খালি!');
    let text = `📦 *অর্ডার লিস্ট — ইলেকট্রিক্যাল শপ*\nতারিখ: ${todayStr()}\n------------------\n`;
    orderItems.forEach((it, i) => {
      const cat = it.categoryId ? getCatPath(it.categoryId) : '';
      text += `${i + 1}. ${it.nameBn}${it.brand ? ` (${it.brand})` : ''}${cat ? ` [${cat}]` : ''}\n`;
    });
    text += `------------------\nমোট: ${orderItems.length} আইটেম`;
    window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank');
  }

  function getCatPath(catId: string): string {
    return getFullPath(catId, map, 'bn');
  }

  return (
    <Modal open={open} onClose={() => setOpenModal(null)} title={`🛒 অর্ডার লিস্ট (${orderItems.length})`}>
      {/* দ্রুত যোগ */}
      <div className="memo-card-panel" style={{ background: '#fffbeb', borderColor: '#fde68a', marginBottom: 10 }}>
        <div style={{ fontSize: 12, fontWeight: 800, color: '#92400e', marginBottom: 5 }}>
          ⚡ ঘাটতি মাল খুঁজে অর্ডার লিস্টে যোগ করুন:
        </div>
        <input
          type="text" className="form-control"
          placeholder="আইটেমের নাম লিখুন (যেমন: সুইচ, ওয়্যার, ব্রেকার)..."
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        {q && matches.length === 0 && (
          <div style={{ color: '#64748b', fontSize: 12, marginTop: 4 }}>
            {items.length === 0 ? 'রেট খাতায় কোনো আইটেম নেই।' : 'কোনো আইটেম পাওয়া যায়নি — নাম বদলে চেষ্টা করুন।'}
          </div>
        )}
        {matches.map((it) => (
          <div className="quick-match" key={it.id}>
            <span className="uname">
              {lang === 'bn' ? it.nameBn : it.nameEn} {it.brand ? <small style={{ color: '#64748b' }}>({it.brand})</small> : null}
            </span>
            <button type="button" className="unit-add-btn" onClick={() => toggleOrder(it)}>+ যোগ করুন</button>
          </div>
        ))}
      </div>

      {/* লিস্ট */}
      {orderItems.length === 0 ? (
        <div className="empty-state">
          <div className="big">🛒</div>
          অর্ডার লিস্ট এখনো খালি।
          <div style={{ marginTop: 6, fontSize: 12 }}>
            রেট খাতার প্রতিটি আইটেমের <b>🛒 বাটন</b> চাপুন অথবা উপরে সার্চ করে ঘাটতি মাল যোগ করুন।
          </div>
        </div>
      ) : (
        <>
          {orderItems.map((it) => {
            const rates = computeRates(it.itemSystem, it.wholesaleRate, it.retailMargin, it.unitCapacity, it.capacityUnit);
            const opts = unitOptions(rates);
            const base = opts[0];
            const cat = it.categoryId ? map.get(it.categoryId) : null;
            return (
              <div key={it.id} className="cust-card" style={{ borderLeftColor: '#f59e0b' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                  <div style={{ minWidth: 0 }}>
                    <div className="cname">{lang === 'bn' ? it.nameBn : it.nameEn}</div>
                    <div style={{ fontSize: 11.5, color: '#64748b', marginTop: 2 }}>
                      {cat ? `📁 ${getFullPath(it.categoryId || '', map, 'bn')}` : 'ক্যাটাগরি নেই'}
                      {it.brand ? <> &nbsp;|&nbsp; 🏷️ {it.brand}</> : null}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                    {base && base.rate > 0 ? (
                      <span style={{ fontSize: 12, fontWeight: 700, color: '#0f172a' }}>৳{base.rate.toFixed(2)}</span>
                    ) : (
                      <span style={{ fontSize: 11, fontWeight: 700, color: '#dc2626' }}>রেট সেট নেই</span>
                    )}
                    {it.isShortage ? (
                      <button type="button" className="btn-mini" title="অর্ডার থেকে বাদ" onClick={() => toggleOrder(it)}>✕</button>
                    ) : (
                      <span style={{ fontSize: 10.5, fontWeight: 700, color: '#b45309', background: '#fef3c7', borderRadius: 20, padding: '2px 8px' }} title="স্টক কম থাকায় অটো-যোগ">🔋 স্টক কম</span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}

          <div style={{ background: '#f8fafc', borderRadius: 8, padding: 10, marginTop: 8, textAlign: 'right' }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: '#0f172a' }}>
              মোট {orderItems.length} আইটেম {est > 0 ? `| আনুমানিক (খুচরা): ৳${est.toFixed(2)}` : ''}
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 10 }}>
            <button type="button" className="btn-submit" style={{ background: '#16a34a', margin: 0 }} onClick={shareWhatsApp}>
              📲 WhatsApp-এ অর্ডার পাঠান
            </button>
            <button type="button" className="btn-submit btn-danger" style={{ margin: 0 }} onClick={clearAll}>
              🗑️ লিস্ট খালি করুন
            </button>
          </div>
        </>
      )}

      <div style={{ fontSize: 11, color: '#64748b', textAlign: 'center', marginTop: 10 }}>
        রেট খাতায় প্রতিটি আইটেমের 🛒 বাটন দিয়েও ঘাটতি মাল এই লিস্টে যোগ/বাদ করা যায়।
      </div>
    </Modal>
  );
}
