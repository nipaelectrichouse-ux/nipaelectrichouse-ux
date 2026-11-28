'use client';

// ============================================================
// 📦 স্টক সেন্টার (ফেজ ২) — এক দরজায় ৪টি ভিউ (ট্যাব):
//   ১) স্টক খাতা — লোকেশন-ভিউ জন্তি, কম-স্টক, মুভমেন্ট হিস্ট্রি,
//      ম্যানুয়াল ইন/আউট (ম্যানেজার+), প্রারম্ভিক স্টক
//   ২) ট্রান্সফার — রিকোয়েস্ট → অনুমোদন → চালান → গ্রহণ
//   ৩) মাল গণনা — কাউন্ট-রিকোয়েস্ট → ম্যানেজার অনুমোদন
//   ৪) দোকান/গুদাম — (শুধু মালিক) লোকেশন তৈরি/এডিট
// মোবাইল-ফার্স্ট; সব টেক্সট বাংলা; অফলাইন-ফার্স্ট (Dexie)।
// ============================================================
import { useMemo, useState } from 'react';
import Modal from './Modal';
import { db, dirty } from '@/lib/dexie/db';
import { useUIStore } from '@/lib/uiStore';
import { useCan, useAuthStore, audit } from '@/lib/authClient';
import {
  useItems, useShops, useWarehouses, useStockLevels, useStockMovements,
  useStockTransfers, useStockAdjusts,
} from '@/hooks/useAppData';
import {
  applyManualMovement, setOpeningStock, setMinQty, lowStockAt,
  locationLabel, createTransfer, transitionTransfer, requestStockCount, decideStockCount,
} from '@/lib/stock';
import { baseUnitLabel, levelKey, MOVEMENT_KIND_LABELS, sumMovements } from '@/lib/stockMath';
import { useStockStore } from '@/lib/stockStore';
import { buildChalanPrintHtml, triggerPrintHtml } from '@/lib/print';
import { genId, fmtDateSafe } from '@/lib/format';
import type {
  ItemRec, StockLocation, ShopRec, WarehouseRec, StockTransferRec, TransferItem,
} from '@/lib/types';

type Tab = 'ledger' | 'transfer' | 'adjust' | 'locations';

export default function StockModal() {
  const { openModal, setOpenModal } = useUIStore();
  const open = openModal === 'stock';
  const [tab, setTab] = useState<Tab>('ledger');
  const canLocations = useCan('settings.manage');

  if (!open) return null;
  return (
    <Modal open={open} onClose={() => setOpenModal(null)} title="📦 স্টক ও গুদাম ব্যবস্থাপনা">
      <div className="pricing-tabs" style={{ marginBottom: 10 }}>
        <button type="button" className={tab === 'ledger' ? 'active' : ''} onClick={() => setTab('ledger')}>📦 স্টক</button>
        <button type="button" className={tab === 'transfer' ? 'active' : ''} onClick={() => setTab('transfer')}>🚚 ট্রান্সফার</button>
        <button type="button" className={tab === 'adjust' ? 'active' : ''} onClick={() => setTab('adjust')}>🧮 গণনা</button>
        {canLocations && (
          <button type="button" className={tab === 'locations' ? 'active' : ''} onClick={() => setTab('locations')}>🏪 দোকান</button>
        )}
      </div>
      {tab === 'ledger' && <LedgerView />}
      {tab === 'transfer' && <TransferView />}
      {tab === 'adjust' && <AdjustView />}
      {tab === 'locations' && <LocationsView />}
    </Modal>
  );
}

// ---------- সাধারণ সাহায্যকারী ----------

function useLocations(): { shops: ShopRec[]; warehouses: WarehouseRec[]; options: StockLocation[] } {
  const shops = useShops();
  const warehouses = useWarehouses();
  const options = useMemo(() => ([
    ...shops.map(s => ({ type: 'shop' as const, id: s.id })),
    ...warehouses.map(w => ({ type: 'warehouse' as const, id: w.id })),
  ]), [shops, warehouses]);
  return { shops, warehouses, options };
}

// ============================================================
// ভিউ ১ — স্টক খাতা (লেজার)
// ============================================================
function LedgerView() {
  const { showToast } = useUIStore();
  const items = useItems();
  const levels = useStockLevels();
  const movements = useStockMovements();
  const { shops, warehouses, options } = useLocations();
  const auth = useAuthStore();
  const canManage = useCan('stock.adjust.approve');
  const canReceive = useCan('stock.receive');
  const activeLoc = useStockStore((s) => s.active);

  const [locIdxManual, setLocIdxManual] = useState<number | null>(null);
  const [q, setQ] = useState('');
  const [openItem, setOpenItem] = useState<string | null>(null);
  const [inQty, setInQty] = useState('');
  const [outQty, setOutQty] = useState('');
  const [openQty, setOpenQty] = useState('');
  const [minQtyVal, setMinQtyVal] = useState('');

  // ডিফল্ট = ইউজারের অ্যাকটিভ লোকেশন; ম্যানুয়াল বাছাই হলে সেটাই জেতে (effect-free ডিরাইভেশন)
  const activeIdx = useMemo(
    () => (activeLoc ? options.findIndex(o => o.type === activeLoc.type && o.id === activeLoc.id) : -1),
    [options, activeLoc]
  );
  const locIdx = locIdxManual ?? Math.max(0, activeIdx);
  const loc: StockLocation = options[locIdx] ?? { type: 'shop', id: 'shop_main' };

  const low = useMemo(() => lowStockAt(levels, items, loc), [levels, items, loc]);

  const matches = useMemo(() => {
    const query = q.toLowerCase().trim();
    if (!query) return [];
    return items
      .filter(i => `${i.nameBn} ${i.nameEn} ${i.brand}`.toLowerCase().includes(query))
      .slice(0, 8);
  }, [q, items]);

  if (options.length === 0) {
    return <div className="empty-state">⏳ দোকান/গুদাম লোড হচ্ছে… (সিঙ্ক হলে আসবে)</div>;
  }

  function levelOf(itemId: string) {
    return levels.find(l => l.id === levelKey(itemId, loc));
  }
  function itemQty(item: ItemRec): number {
    const lvl = levelOf(item.id);
    if (lvl) return lvl.qty;
    const ms = movements.filter(m => m.itemId === item.id && m.locationType === loc.type && m.locationId === loc.id);
    return sumMovements(ms);
  }

  async function doManualIn(item: ItemRec) {
    const n = parseFloat(inQty);
    if (!(n > 0)) return showToast('পরিমাণ ০-এর বেশি দিন', 'error');
    await applyManualMovement(item, loc, 'purchase_in', n, 'ম্যানুয়াল মাল ঢোকানো');
    setInQty('');
    showToast(`⬇️ ${item.nameBn}: ${n} ${baseUnitLabel(item.itemSystem)} ঢুকেছে`);
  }
  async function doManualOut(item: ItemRec) {
    const n = parseFloat(outQty);
    if (!(n > 0)) return showToast('পরিমাণ ০-এর বেশি দিন', 'error');
    await applyManualMovement(item, loc, 'damage_out', n, 'নষ্ট/ক্ষতি লেখা হলো');
    setOutQty('');
    showToast(`💥 ${item.nameBn}: ${n} ${baseUnitLabel(item.itemSystem)} নষ্ট লেখা হলো`);
  }
  async function doOpening(item: ItemRec) {
    const n = parseFloat(openQty);
    if (!(n >= 0)) return showToast('পরিমাণ ০ বা বেশি দিন', 'error');
    await setOpeningStock(item, loc, n);
    setOpenQty('');
    showToast(`✅ ${item.nameBn} প্রারম্ভিক স্টক = ${n} ${baseUnitLabel(item.itemSystem)}`);
  }
  async function doMinQty(item: ItemRec) {
    const n = parseFloat(minQtyVal);
    if (!(n >= 0)) return showToast('ন্যূনতম স্টক ০ বা বেশি দিন', 'error');
    await setMinQty(item.id, loc, n);
    setMinQtyVal('');
    await audit('adjust', 'StockLevel', levelKey(item.id, loc), { after: { item: item.nameBn, minQty: n, loc } });
    showToast(`🎚️ ${item.nameBn} — ন্যূনতম স্টক ${n} ${baseUnitLabel(item.itemSystem)}`);
  }

  return (
    <>
      {/* লোকেশন সিলেক্টর */}
      <div className="form-group">
        <label>📍 লোকেশন বাছুন</label>
        <select className="form-control" value={locIdx} onChange={(e) => { setLocIdxManual(parseInt(e.target.value, 10) || 0); setOpenItem(null); }}>
          {options.map((o, i) => (
            <option key={`${o.type}:${o.id}`} value={i}>{locationLabel(o, shops, warehouses)}</option>
          ))}
        </select>
        {auth.user?.role === 'staff_warehouse' || auth.user?.shopId || auth.user?.warehouseId ? (
          <small style={{ color: '#64748b' }}>আপনার নিজের লোকেশন থেকে শুরু হয়েছে</small>
        ) : (
          <small style={{ color: '#64748b' }}>মালিক: যে-কোনো লোকেশন দেখতে/সম্পাদনাতে পারবেন</small>
        )}
      </div>

      {/* কম-স্টক অ্যালার্ট */}
      <div className="memo-card-panel" style={{ background: low.length > 0 ? '#fef2f2' : '#f0fdf4', borderColor: low.length > 0 ? '#fecdd3' : '#bbf7d0', marginBottom: 10 }}>
        <div style={{ fontSize: 12.5, fontWeight: 800, color: low.length > 0 ? '#b91c1c' : '#166534' }}>
          {low.length > 0 ? `⚠️ কম স্টক — ${low.length} আইটেম (ন্যূনতমের নিচে)` : '✅ সব আইটেমের স্টক ঠিক আছে'}
        </div>
        {low.map((r) => (
          <div key={r.itemId} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, padding: '3px 0', borderBottom: '1px dashed #e2e8f0' }}>
            <span>{r.nameBn}</span>
            <b style={{ color: '#b91c1c' }}>{r.qty} {r.baseUnit} <small>(ন্যূনতম {r.minQty})</small></b>
          </div>
        ))}
      </div>

      {/* আইটেম সার্চ → বিস্তারিত */}
      <div className="form-group">
        <label>🔍 আইটেম খুঁজুন (স্টক দেখতে/বদলাতে)</label>
        <input className="form-control" placeholder="নাম লিখুন (যেমন: 1.5 RM, সুইচ)…" value={q} onChange={(e) => setQ(e.target.value)} />
        {q && matches.length === 0 && <small style={{ color: '#64748b' }}>কোনো আইটেম পাওয়া যায়নি।</small>}
        {matches.map((it) => {
          const qty = itemQty(it);
          const lvl = levelOf(it.id);
          const isLow = (lvl?.minQty ?? 0) > 0 && qty <= (lvl?.minQty ?? 0);
          return (
            <div className="quick-match" key={it.id} style={{ flexWrap: 'wrap', gap: 4 }}>
              <span className="uname">
                {it.nameBn} {it.brand ? <small style={{ color: '#64748b' }}>({it.brand})</small> : null}
                {' '}<b style={{ color: isLow ? '#b91c1c' : '#0f172a' }}>— {Math.round(qty * 100) / 100} {baseUnitLabel(it.itemSystem)}</b>
              </span>
              <span>
                <button type="button" className="unit-add-btn" onClick={() => { setOpenItem(openItem === it.id ? null : it.id); }}>
                  {openItem === it.id ? '✕ বন্ধ' : '📊 বিস্তারিত'}
                </button>
              </span>
              {openItem === it.id && (
                <div style={{ width: '100%', borderTop: '1px dashed #cbd5e1', paddingTop: 6, marginTop: 4 }}>
                  {/* ম্যানুয়াল ইন/আউট — ম্যানেজার+ */}
                  {canManage && (
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 6 }}>
                      <input type="number" step="any" className="form-control" style={{ width: 110 }} placeholder={`মাল (${baseUnitLabel(it.itemSystem)})`} value={inQty} onChange={(e) => setInQty(e.target.value)} />
                      <button type="button" className="unit-add-btn" style={{ background: '#dcfce7', borderColor: '#86efac', color: '#166534' }} onClick={() => doManualIn(it)}>⬇️ মাল ঢোকান</button>
                      <input type="number" step="any" className="form-control" style={{ width: 110 }} placeholder={`নষ্ট (${baseUnitLabel(it.itemSystem)})`} value={outQty} onChange={(e) => setOutQty(e.target.value)} />
                      <button type="button" className="unit-add-btn" style={{ background: '#fee2e2', borderColor: '#fecaca', color: '#991b1b' }} onClick={() => doManualOut(it)}>💥 নষ্ট লেখুন</button>
                      <input type="number" step="any" className="form-control" style={{ width: 110 }} placeholder={`শুরুর স্টক`} value={openQty} onChange={(e) => setOpenQty(e.target.value)} />
                      <button type="button" className="unit-add-btn" style={{ background: '#e0f2fe', borderColor: '#7dd3fc', color: '#0369a1' }} onClick={() => doOpening(it)}>🎯 প্রারম্ভিক</button>
                    </div>
                  )}
                  {/* ন্যূনতম স্টক — stock.receive/adjust পারমিশনধারী (ওয়্যারহাউস স্টাফ/ম্যানেজার+);
                    সেলস-স্টাফ শুধু দেখে — ঘাটতি 🛒 বাটনে চিহ্নিত করে */}
                  {(canManage || canReceive) && (
                    <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
                      <input type="number" step="any" className="form-control" style={{ width: 130 }} placeholder={`ন্যূনতম (${baseUnitLabel(it.itemSystem)})`} value={minQtyVal} onChange={(e) => setMinQtyVal(e.target.value)} />
                      <button type="button" className="unit-add-btn" onClick={() => doMinQty(it)}>🎚️ ন্যূনতম সেট</button>
                      <small style={{ color: '#64748b', alignSelf: 'center' }}>এখন: {lvl?.minQty ?? 0}</small>
                    </div>
                  )}
                  {/* মুভমেন্ট হিস্ট্রি */}
                  <div style={{ fontSize: 11.5, color: '#334155' }}>
                    <b>🕘 শেষ মুভমেন্ট:</b>
                    {movements
                      .filter(m => m.itemId === it.id && m.locationType === loc.type && m.locationId === loc.id)
                      .sort((a, b) => b.at - a.at)
                      .slice(0, 6)
                      .map(m => (
                        <div key={m.id} style={{ padding: '2px 0', borderBottom: '1px dotted #e2e8f0' }}>
                          {MOVEMENT_KIND_LABELS[m.kind].icon} {MOVEMENT_KIND_LABELS[m.kind].bn} — {m.qty} {m.unit}
                          {' → '}<b>{Math.round(m.balanceAfter * 100) / 100}</b> {baseUnitLabel(it.itemSystem)}
                          <div style={{ fontSize: 10.5, color: '#64748b' }}>{fmtDateSafe(new Date(m.at).toISOString())} · {m.userName}{m.note ? ` · ${m.note}` : ''}</div>
                        </div>
                      ))}
                    {movements.filter(m => m.itemId === it.id && m.locationType === loc.type && m.locationId === loc.id).length === 0 && (
                      <div style={{ color: '#94a3b8', padding: '4px 0' }}>এখনো কোনো মুভমেন্ট নেই।</div>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}

// ============================================================
// ভিউ ২ — ট্রান্সফার
// ============================================================
function TransferView() {
  const { showToast } = useUIStore();
  const items = useItems();
  const transfers = useStockTransfers();
  const levels = useStockLevels();
  const { shops, warehouses, options } = useLocations();
  const canApprove = useCan('stock.adjust.approve');
  const canTransfer = useCan('stock.transfer');
  // ডিসপ্যাচ শুধু উৎস-পক্ষ, গ্রহণ শুধু গন্তব্য-পক্ষ (ম্যানেজার+ যে-কোনো পক্ষ) —
  // রো ও তার মুভমেন্ট-পায়া সার্ভারে একসাথে যাওয়ার স্কোপ-সার্ভারের সাথে মিল রাখতে
  const activeLoc = useStockStore((s) => s.active);
  const atFrom = (t: StockTransferRec) =>
    canApprove || (activeLoc && t.fromType === activeLoc.type && t.fromId === activeLoc.id);
  const atTo = (t: StockTransferRec) =>
    canApprove || (activeLoc && t.toType === activeLoc.type && t.toId === activeLoc.id);
  const [fromIdx, setFromIdx] = useState(0);
  const [toIdx, setToIdx] = useState(0);
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<TransferItem[]>([]);
  const [note, setNote] = useState('');

  const matches = useMemo(() => {
    const query = q.toLowerCase().trim();
    if (!query) return [];
    return items.filter(i => `${i.nameBn} ${i.nameEn}`.toLowerCase().includes(query)).slice(0, 8);
  }, [q, items]);

  if (options.length < 2) {
    return <div className="empty-state">ট্রান্সফারের জন্য অন্তত ২টি লোকেশন দরকার (দোকান/গুদাম)।</div>;
  }

  const from = options[fromIdx] ?? options[0];
  // উৎস = গন্তব্য হতে পারে না — পাশের লোকেশনে সরে যায় (render-সাইড মান, state নয়)
  let toIdxEff = toIdx;
  if (options[toIdxEff] === from) {
    toIdxEff = (toIdxEff + 1) % options.length;
  }
  const to = options[toIdxEff] ?? options[1];

  function levelQtyAt(itemId: string, loc: StockLocation): number {
    const l = levels.find(x => x.id === levelKey(itemId, loc));
    return l ? l.qty : 0;
  }

  async function submit() {
    try {
      await createTransfer({ from, to, items: picked, note });
      setPicked([]); setNote(''); setQ('');
      showToast('🚚 ট্রান্সফার-রিকোয়েস্ট তৈরি — অনুমোদনের অপেক্ষায়');
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'ট্রান্সফার তৈরি হয়নি', 'error');
    }
  }

  async function act(t: StockTransferRec, to: StockTransferRec['status']) {
    const r = await transitionTransfer(t.id, to);
    if (r.ok) {
      const labels: Record<string, string> = {
        approved: '✅ অনুমোদিত',
        in_transit: '🚚 চালান বের হলো (উৎস থেকে মাল কমেছে)',
        received: '📥 গৃহীত (গন্তব্যে মাল বাড়ল)',
        cancelled: '❌ বাতিল',
      };
      showToast(labels[to] || to);
    } else {
      showToast(r.error || 'হয়নি', 'error');
    }
  }

  function printChalan(t: StockTransferRec) {
    const list = JSON.parse(t.items || '[]') as TransferItem[];
    void audit('print', 'StockTransfer', t.id, { after: { chalanNo: t.chalanNo } });
    triggerPrintHtml(buildChalanPrintHtml({
      chalanNo: t.chalanNo,
      date: fmtDateSafe(t.createdAt),
      fromLabel: locationLabel({ type: t.fromType, id: t.fromId }, shops, warehouses),
      toLabel: locationLabel({ type: t.toType, id: t.toId }, shops, warehouses),
      items: list.map(x => ({ name: x.name, qty: x.qty, baseUnit: x.baseUnit })),
      note: t.note || undefined,
      requestedBy: t.requestedByName || undefined,
      approvedBy: t.approvedByName || undefined,
    }));
  }

  const statusChip = (s: string): { bg: string; label: string } => ({
    requested: { bg: '#fef3c7', label: '⏳ অনুমোদনের অপেক্ষায়' },
    approved: { bg: '#dbeafe', label: '✅ অনুমোদিত — চালান বাকি' },
    in_transit: { bg: '#ffedd5', label: '🚚 পথে আছে' },
    received: { bg: '#dcfce7', label: '📥 গৃহীত' },
    cancelled: { bg: '#f1f5f9', label: '❌ বাতিল' },
  } as Record<string, { bg: string; label: string }>)[s] ?? { bg: '#f1f5f9', label: s };

  return (
    <>
      {canTransfer && (
        <div className="memo-card-panel" style={{ background: '#eff6ff', borderColor: '#bfdbfe', marginBottom: 10 }}>
          <div style={{ fontSize: 12.5, fontWeight: 800, color: '#1e40af', marginBottom: 5 }}>🚚 নতুন ট্রান্সফার</div>
          <div className="form-row-2">
            <div className="form-group"><label>থেকে (From)</label>
              <select className="form-control" value={fromIdx} onChange={(e) => setFromIdx(parseInt(e.target.value, 10) || 0)}>
                {options.map((o, i) => <option key={`${o.type}:${o.id}`} value={i}>{locationLabel(o, shops, warehouses)}</option>)}
              </select>
            </div>
            <div className="form-group"><label>প্রতি (To)</label>
              <select className="form-control" value={toIdxEff} onChange={(e) => setToIdx(parseInt(e.target.value, 10) || 0)}>
                {options.map((o, i) => <option key={`${o.type}:${o.id}`} value={i}>{locationLabel(o, shops, warehouses)}</option>)}
              </select>
            </div>
          </div>
          <input className="form-control" placeholder="আইটেম খুঁজে যোগ করুন…" value={q} onChange={(e) => setQ(e.target.value)} />
          {q && matches.map((it) => (
            <div className="quick-match" key={it.id}>
              <span className="uname">{it.nameBn} <small>({levelQtyAt(it.id, from)} {baseUnitLabel(it.itemSystem)} আছে)</small></span>
              <button type="button" className="unit-add-btn" onClick={() => {
                setPicked(p => {
                  const ex = p.find(x => x.itemId === it.id);
                  if (ex) return p.map(x => x.itemId === it.id ? { ...x, qty: x.qty + 1 } : x);
                  return [...p, { itemId: it.id, name: it.nameBn, qty: 1, baseUnit: baseUnitLabel(it.itemSystem) }];
                });
                setQ('');
              }}>+ যোগ</button>
            </div>
          ))}
          {picked.length > 0 && (
            <div style={{ marginTop: 6 }}>
              {picked.map((p, i) => (
                <div key={p.itemId} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12.5, padding: '3px 0' }}>
                  <span>{p.name}</span>
                  <span style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                    <button type="button" className="qty-ctrl-btn" onClick={() => setPicked(x => x.map((y, j) => j === i ? { ...y, qty: Math.max(0.01, y.qty - 1) } : y))}>−</button>
                    <input className="qty-direct" style={{ width: 70 }} type="number" step="any" value={p.qty} onChange={(e) => setPicked(x => x.map((y, j) => j === i ? { ...y, qty: parseFloat(e.target.value) || 0 } : y))} aria-label="পরিমাণ" />
                    <b style={{ fontSize: 11 }}>{p.baseUnit}</b>
                    <button type="button" className="qty-ctrl-btn" onClick={() => setPicked(x => x.map((y, j) => j === i ? { ...y, qty: y.qty + 1 } : y))}>+</button>
                    <button type="button" className="memo-item-x" onClick={() => setPicked(x => x.filter((_, j) => j !== i))} aria-label="সরান">✕</button>
                  </span>
                </div>
              ))}
              <input className="form-control" style={{ marginTop: 6 }} placeholder="নোট (ঐচ্ছিক)" value={note} onChange={(e) => setNote(e.target.value)} />
              <button type="button" className="btn-submit" style={{ marginTop: 8, background: '#1d4ed8' }} onClick={submit}>🚚 ট্রান্সফার-রিকোয়েস্ট পাঠান</button>
            </div>
          )}
        </div>
      )}

      {/* লিস্ট */}
      <div style={{ fontWeight: 800, fontSize: 13, marginBottom: 6 }}>🚚 ট্রান্সফার লিস্ট ({transfers.length})</div>
      {transfers.length === 0 && <div className="empty-state" style={{ padding: 16 }}>এখনো কোনো ট্রান্সফার নেই।</div>}
      {[...transfers].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, 50).map((t) => {
        const chip = statusChip(t.status);
        const list = JSON.parse(t.items || '[]') as TransferItem[];
        return (
          <div key={t.id} className="cust-card" style={{ marginBottom: 6, borderLeftColor: t.status === 'in_transit' ? '#f59e0b' : '#94a3b8' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, alignItems: 'center' }}>
              <b style={{ fontSize: 12.5 }}>চালান {t.chalanNo}</b>
              <span style={{ background: chip.bg, borderRadius: 20, padding: '2px 8px', fontSize: 10.5, fontWeight: 700 }}>{chip.label}</span>
            </div>
            <div style={{ fontSize: 11.5, color: '#64748b', margin: '3px 0' }}>
              {locationLabel({ type: t.fromType, id: t.fromId }, shops, warehouses)} ➜ {locationLabel({ type: t.toType, id: t.toId }, shops, warehouses)}
              {' · '}{fmtDateSafe(t.createdAt)}{' · '}চেয়েছে: {t.requestedByName || '—'}
            </div>
            {list.map(x => (
              <div key={x.itemId} style={{ fontSize: 12 }}>• {x.name} — {x.qty} {x.baseUnit}</div>
            ))}
            {t.note && <div style={{ fontSize: 11, color: '#64748b' }}>📝 {t.note}</div>}
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
              {t.status === 'requested' && canApprove && (
                <button type="button" className="btn-mini" style={{ background: '#dcfce7', borderColor: '#86efac', color: '#166534' }} onClick={() => act(t, 'approved')}>✅ অনুমোদন</button>
              )}
              {(t.status === 'requested' || t.status === 'approved') && canApprove && (
                <button type="button" className="btn-mini" onClick={() => act(t, 'cancelled')}>❌ বাতিল</button>
              )}
              {t.status === 'approved' && canTransfer && atFrom(t) && (
                <button type="button" className="btn-mini" style={{ background: '#ffedd5', borderColor: '#fdba74', color: '#9a3412' }} onClick={() => act(t, 'in_transit')}>🚚 চালান বের করুন</button>
              )}
              {t.status === 'in_transit' && canTransfer && atTo(t) && (
                <button type="button" className="btn-mini" style={{ background: '#dcfce7', borderColor: '#86efac', color: '#166534' }} onClick={() => act(t, 'received')}>📥 গ্রহণ নিশ্চিত</button>
              )}
              {(t.status === 'in_transit' || t.status === 'received') && (
                <button type="button" className="btn-mini" onClick={() => printChalan(t)}>🖨️ চালান প্রিন্ট</button>
              )}
            </div>
          </div>
        );
      })}
    </>
  );
}

// ============================================================
// ভিউ ৩ — মাল গণনা
// ============================================================
function AdjustView() {
  const { showToast } = useUIStore();
  const items = useItems();
  const adjusts = useStockAdjusts();
  const levels = useStockLevels();
  const { shops, warehouses, options } = useLocations();
  const canApprove = useCan('stock.adjust.approve');
  const activeLoc = useStockStore((s) => s.active);
  const [locIdxManual, setLocIdxManual] = useState<number | null>(null);
  const [q, setQ] = useState('');
  const [pickedItem, setPickedItem] = useState<ItemRec | null>(null);
  const [counted, setCounted] = useState('');
  const [note, setNote] = useState('');

  // ডিফল্ট = ইউজারের অ্যাকটিভ লোকেশন; ম্যানুয়াল বাছাই হলে সেটাই (effect-free)
  const activeIdx = useMemo(
    () => (activeLoc ? options.findIndex(o => o.type === activeLoc.type && o.id === activeLoc.id) : -1),
    [options, activeLoc]
  );
  const locIdx = locIdxManual ?? Math.max(0, activeIdx);
  const loc: StockLocation = options[locIdx] ?? { type: 'shop', id: 'shop_main' };

  const matches = useMemo(() => {
    const query = q.toLowerCase().trim();
    if (!query) return [];
    return items.filter(i => `${i.nameBn} ${i.nameEn}`.toLowerCase().includes(query)).slice(0, 6);
  }, [q, items]);

  if (options.length === 0) return <div className="empty-state">⏳ লোকেশন লোড হচ্ছে…</div>;

  const pending = adjusts.filter(a => a.status === 'pending');
  const decided = [...adjusts].filter(a => a.status !== 'pending')
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, 20);

  async function submitCount() {
    if (!pickedItem) return showToast('আগে আইটেম বাছুন', 'error');
    const n = parseFloat(counted);
    if (!(n >= 0)) return showToast('গণনার পরিমাণ ০ বা বেশি দিন', 'error');
    await requestStockCount(pickedItem, loc, n, note);
    setPickedItem(null); setCounted(''); setNote(''); setQ('');
    showToast('🧮 গণনা-রিকোয়েস্ট জমা — ম্যানেজার অনুমোদনের অপেক্ষায়');
  }

  async function decide(id: string, d: 'approved' | 'rejected') {
    const r = await decideStockCount(id, d);
    showToast(r.ok ? (d === 'approved' ? '✅ অনুমোদিত — স্টক সমন্বিত হলো' : '❌ বাতিল করা হলো') : (r.error || 'হয়নি'), r.ok ? 'success' : 'error');
  }

  const statusChip = (s: string) => s === 'pending' ? '⏳ অপেক্ষমাণ' : s === 'approved' ? '✅ অনুমোদিত' : '❌ বাতিল';

  return (
    <>
      {/* নতুন গণনা */}
      <div className="memo-card-panel" style={{ background: '#f0fdfa', borderColor: '#99f6e4', marginBottom: 10 }}>
        <div style={{ fontSize: 12.5, fontWeight: 800, color: '#115e59', marginBottom: 5 }}>🧮 মাল গণনা (স্টক কাউন্ট)</div>
        <div className="form-group">
          <label>📍 লোকেশন</label>
          <select className="form-control" value={locIdx} onChange={(e) => setLocIdxManual(parseInt(e.target.value, 10) || 0)}>
            {options.map((o, i) => <option key={`${o.type}:${o.id}`} value={i}>{locationLabel(o, shops, warehouses)}</option>)}
          </select>
        </div>
        <input className="form-control" placeholder="আইটেম খুঁজুন…" value={q} onChange={(e) => setQ(e.target.value)} />
        {q && matches.map((it) => {
          const lvl = levels.find(l => l.id === levelKey(it.id, loc));
          return (
            <div className="quick-match" key={it.id}>
              <span className="uname">{it.nameBn} <small>(সিস্টেমে: {lvl ? lvl.qty : 0} {baseUnitLabel(it.itemSystem)})</small></span>
              <button type="button" className="unit-add-btn" onClick={() => { setPickedItem(it); setQ(''); }}>✅ বাছুন</button>
            </div>
          );
        })}
        {pickedItem && (
          <div style={{ marginTop: 8, background: '#fff', borderRadius: 8, padding: 8, border: '1px solid #99f6e4' }}>
            <b style={{ fontSize: 12.5 }}>{pickedItem.nameBn}</b> — গণনায় কত {baseUnitLabel(pickedItem.itemSystem)} পাওয়া গেল?
            <input type="number" step="any" className="form-control" style={{ marginTop: 6 }} placeholder={`গণনা (${baseUnitLabel(pickedItem.itemSystem)})`} value={counted} onChange={(e) => setCounted(e.target.value)} />
            <input className="form-control" style={{ marginTop: 6 }} placeholder="নোট (ঐচ্ছিক)" value={note} onChange={(e) => setNote(e.target.value)} />
            <button type="button" className="btn-submit" style={{ marginTop: 8, background: '#0f766e' }} onClick={submitCount}>🧮 গণনা জমা দিন</button>
          </div>
        )}
        <div style={{ fontSize: 10.5, color: '#64748b', marginTop: 6 }}>
          গণনার অনুমোদন ম্যানেজার+ করবেন — তারপরই স্টক সমন্বয় মুভমেন্ট লেখা হবে (append-only লেজারে)।
        </div>
      </div>

      {/* অপেক্ষমাণ */}
      <div style={{ fontWeight: 800, fontSize: 13, marginBottom: 6 }}>⏳ অপেক্ষমাণ অনুমোদন ({pending.length})</div>
      {pending.length === 0 && <div className="empty-state" style={{ padding: 14 }}>কোনো গণনা-অনুরোধ বাকি নেই।</div>}
      {pending.map((a) => (
        <div key={a.id} className="cust-card" style={{ marginBottom: 6, borderLeftColor: '#f59e0b' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <b style={{ fontSize: 12.5 }}>{a.itemName}</b>
            <span style={{ background: '#fef3c7', borderRadius: 20, padding: '2px 8px', fontSize: 10.5, fontWeight: 700 }}>{statusChip(a.status)}</span>
          </div>
          <div style={{ fontSize: 11.5, color: '#64748b' }}>
            {locationLabel({ type: a.locationType, id: a.locationId }, shops, warehouses)} · চেয়েছে: {a.requestedByName} · {fmtDateSafe(a.createdAt)}
          </div>
          <div style={{ fontSize: 12.5, marginTop: 3 }}>
            গণনা: <b>{a.countedQty}</b> · সিস্টেমে: <b>{a.systemQty}</b>{' '}
            {a.diffQty !== 0 && <span style={{ color: a.diffQty > 0 ? '#166534' : '#b91c1c', fontWeight: 700 }}>({a.diffQty > 0 ? '+' : ''}{a.diffQty} সমন্বয় লাগবে)</span>}
          </div>
          {a.note && <div style={{ fontSize: 11, color: '#64748b' }}>📝 {a.note}</div>}
          {canApprove && (
            <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
              <button type="button" className="btn-mini" style={{ background: '#dcfce7', borderColor: '#86efac', color: '#166534' }} onClick={() => decide(a.id, 'approved')}>✅ অনুমোদন</button>
              <button type="button" className="btn-mini" onClick={() => decide(a.id, 'rejected')}>❌ বাতিল</button>
            </div>
          )}
        </div>
      ))}

      {/* সম্প্রতি নিষ্পত্তি */}
      {decided.length > 0 && (
        <div style={{ marginTop: 12, borderTop: '1px dashed #cbd5e1', paddingTop: 8 }}>
          <div style={{ fontWeight: 700, fontSize: 12, marginBottom: 4 }}>🕘 সম্প্রতি নিষ্পত্তি</div>
          {decided.map((a) => (
            <div key={a.id} style={{ fontSize: 11.5, color: '#475569', padding: '2px 0', display: 'flex', justifyContent: 'space-between' }}>
              <span>{a.itemName} — {statusChip(a.status)} ({a.diffQty > 0 ? '+' : ''}{a.diffQty})</span>
              <small>{a.approvedByName || ''} · {fmtDateSafe(a.createdAt)}</small>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

// ============================================================
// ভিউ ৪ — দোকান/গুদাম ব্যবস্থাপনা (শুধু মালিক)
// ============================================================
function LocationsView() {
  const { showToast } = useUIStore();
  const shops = useShops();
  const warehouses = useWarehouses();
  const [shopName, setShopName] = useState('');
  const [shopCode, setShopCode] = useState('');
  const [shopPhone, setShopPhone] = useState('');
  const [whName, setWhName] = useState('');
  const [whPhone, setWhPhone] = useState('');
  const [editShop, setEditShop] = useState<ShopRec | null>(null);
  const [editWh, setEditWh] = useState<WarehouseRec | null>(null);

  async function saveShop() {
    const name = (editShop ? editShop.name : shopName).trim();
    const code = (editShop ? editShop.code : shopCode).trim().toUpperCase();
    const phone = (editShop ? editShop.phone : shopPhone).trim();
    if (!name) return showToast('দোকানের নাম দিন', 'error');
    if (!code) return showToast('শপ-কোড দিন (ইনভয়েস প্রিফিক্স — যেমন NPH)', 'error');
    if (shops.some(s => s.id !== (editShop?.id ?? '') && s.code.toUpperCase() === code)) {
      return showToast('এই কোড আগেই আছে — অন্য কোড দিন', 'error');
    }
    if (editShop) {
      const cur = await db.shops.get(editShop.id);
      if (!cur) return;
      await db.shops.put(dirty({ ...cur, name, code, phone }));
      setEditShop(null);
      showToast('🏪 দোকান আপডেট হয়েছে');
    } else {
      await db.shops.put(dirty({
        id: genId(), code, name, address: '', phone,
        isActive: true, createdAt: new Date().toISOString(),
        synced: 0, updatedAt: Date.now(), deleted: 0,
      }));
      setShopName(''); setShopCode(''); setShopPhone('');
      showToast('🏪 নতুন দোকান তৈরি হয়েছে');
    }
    await audit('create', 'Shop', null, { after: { name, code } });
  }

  async function saveWh() {
    const name = (editWh ? editWh.name : whName).trim();
    const phone = (editWh ? editWh.phone : whPhone).trim();
    if (!name) return showToast('গুদামের নাম দিন', 'error');
    if (editWh) {
      const cur = await db.warehouses.get(editWh.id);
      if (!cur) return;
      await db.warehouses.put(dirty({ ...cur, name, phone }));
      setEditWh(null);
      showToast('🏭 গুদাম আপডেট হয়েছে');
    } else {
      await db.warehouses.put(dirty({
        id: genId(), name, address: '', phone,
        isActive: true, createdAt: new Date().toISOString(),
        synced: 0, updatedAt: Date.now(), deleted: 0,
      }));
      setWhName(''); setWhPhone('');
      showToast('🏭 নতুন গুদাম তৈরি হয়েছে');
    }
    await audit('create', 'Warehouse', null, { after: { name } });
  }

  async function toggleShop(s: ShopRec) {
    const cur = await db.shops.get(s.id);
    if (!cur || cur.deleted) return;
    await db.shops.put(dirty({ ...cur, isActive: !cur.isActive }));
    showToast(cur.isActive ? '🏪 দোকান নিষ্ক্রিয় হলো' : '🏪 দোকান চালু হলো');
  }
  async function toggleWh(w: WarehouseRec) {
    const cur = await db.warehouses.get(w.id);
    if (!cur || cur.deleted) return;
    await db.warehouses.put(dirty({ ...cur, isActive: !cur.isActive }));
    showToast(cur.isActive ? '🏭 গুদাম নিষ্ক্রিয় হলো' : '🏭 গুদাম চালু হলো');
  }

  return (
    <>
      <div style={{ fontWeight: 800, fontSize: 13, margin: '6px 0' }}>🏪 দোকান ({shops.length}) — কোড = ইনভয়েস প্রিফিক্স</div>
      {shops.map((s) => (
        <div key={s.id} className="cust-card" style={{ marginBottom: 6, borderLeftColor: s.isActive ? '#0f766e' : '#94a3b8' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
            <div>
              <b style={{ fontSize: 12.5 }}>{s.name}</b>
              <div style={{ fontSize: 11, color: '#64748b' }}>কোড: {s.code || '—'}{s.phone ? ` · ${s.phone}` : ''}{s.isActive ? '' : ' · নিষ্ক্রিয়'}</div>
            </div>
            <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
              <button type="button" className="btn-mini" onClick={() => setEditShop(s)}>✏️</button>
              <button type="button" className="btn-mini" onClick={() => toggleShop(s)}>{s.isActive ? '⏸️' : '▶️'}</button>
            </div>
          </div>
        </div>
      ))}
      <div className="memo-card-panel" style={{ background: '#f0fdf4', borderColor: '#bbf7d0', marginBottom: 12 }}>
        <div style={{ fontSize: 12, fontWeight: 800, color: '#166534', marginBottom: 5 }}>{editShop ? '✏️ দোকান এডিট' : '➕ নতুন দোকান'}</div>
        <div className="form-row-2">
          <div className="form-group"><label>নাম *</label>
            <input className="form-control" value={editShop ? editShop.name : shopName} onChange={(e) => editShop ? setEditShop({ ...editShop, name: e.target.value }) : setShopName(e.target.value)} placeholder="যেমন: শোরুম-২" />
          </div>
          <div className="form-group"><label>কোড *</label>
            <input className="form-control" value={editShop ? editShop.code : shopCode} onChange={(e) => editShop ? setEditShop({ ...editShop, code: e.target.value.toUpperCase() }) : setShopCode(e.target.value.toUpperCase())} placeholder="NPH" />
          </div>
        </div>
        <div className="form-group"><label>ফোন</label>
          <input className="form-control" value={editShop ? editShop.phone : shopPhone} onChange={(e) => editShop ? setEditShop({ ...editShop, phone: e.target.value }) : setShopPhone(e.target.value)} placeholder="01xxxxxxxxx" />
        </div>
        <button type="button" className="btn-submit" style={{ background: '#0f766e' }} onClick={saveShop}>{editShop ? '💾 আপডেট' : '➕ তৈরি করুন'}</button>
        {editShop && <button type="button" className="btn-submit btn-danger" style={{ marginTop: 6 }} onClick={() => setEditShop(null)}>↩ বাতিল</button>}
      </div>

      <div style={{ fontWeight: 800, fontSize: 13, margin: '6px 0' }}>🏭 গুদাম ({warehouses.length})</div>
      {warehouses.map((w) => (
        <div key={w.id} className="cust-card" style={{ marginBottom: 6, borderLeftColor: w.isActive ? '#7c3aed' : '#94a3b8' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
            <div>
              <b style={{ fontSize: 12.5 }}>{w.name}</b>
              <div style={{ fontSize: 11, color: '#64748b' }}>{w.phone ? `ফোন: ${w.phone}` : ''}{w.isActive ? '' : ' · নিষ্ক্রিয়'}</div>
            </div>
            <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
              <button type="button" className="btn-mini" onClick={() => setEditWh(w)}>✏️</button>
              <button type="button" className="btn-mini" onClick={() => toggleWh(w)}>{w.isActive ? '⏸️' : '▶️'}</button>
            </div>
          </div>
        </div>
      ))}
      <div className="memo-card-panel" style={{ background: '#f5f3ff', borderColor: '#ddd6fe' }}>
        <div style={{ fontSize: 12, fontWeight: 800, color: '#5b21b6', marginBottom: 5 }}>{editWh ? '✏️ গুদাম এডিট' : '➕ নতুন গুদাম'}</div>
        <div className="form-group"><label>নাম *</label>
          <input className="form-control" value={editWh ? editWh.name : whName} onChange={(e) => editWh ? setEditWh({ ...editWh, name: e.target.value }) : setWhName(e.target.value)} placeholder="যেমন: গুদাম-১" />
        </div>
        <div className="form-group"><label>ফোন</label>
          <input className="form-control" value={editWh ? editWh.phone : whPhone} onChange={(e) => editWh ? setEditWh({ ...editWh, phone: e.target.value }) : setWhPhone(e.target.value)} placeholder="01xxxxxxxxx" />
        </div>
        <button type="button" className="btn-submit" style={{ background: '#7c3aed' }} onClick={saveWh}>{editWh ? '💾 আপডেট' : '➕ তৈরি করুন'}</button>
        {editWh && <button type="button" className="btn-submit btn-danger" style={{ marginTop: 6 }} onClick={() => setEditWh(null)}>↩ বাতিল</button>}
      </div>
    </>
  );
}
