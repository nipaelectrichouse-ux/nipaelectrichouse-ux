'use client';

// আইটেম কার্ড — হার-স্প্লিট বক্স + ইনলাইন ক্যালকুলেটর (PHP-র হুবহু পোর্ট)
// + অফলাইন ছবি প্রিভিউ (pending-img Blob) + সিঙ্ক-বাকি ট্যাগ
import { useEffect, useMemo, useState } from 'react';
import { db, dirty } from '@/lib/dexie/db';
import { computeRates, unitOptions, cardRateLines } from '@/lib/rateMath';
import { getFullPath, type CatMap } from '@/lib/categoryUtils';
import { useUIStore } from '@/lib/uiStore';
import { useActionsStore } from '@/lib/actionsStore';
import { audit, useCan } from '@/lib/authClient';
import { getPendingImageUrl } from '@/lib/imageStore';
import { fmtDateShort, money } from '@/lib/format';
import { useStockLevels } from '@/hooks/useAppData';
import { useStockStore } from '@/lib/stockStore';
import { levelKey, isLowStock, baseUnitLabel } from '@/lib/stockMath';
import type { ItemRec } from '@/lib/types';

const SYS_LABELS: Record<string, { bn: string; en: string }> = {
  coil: { bn: 'কয়েল', en: 'Coil' },
  pipe: { bn: 'পাইপ', en: 'Pipe' },
  packet: { bn: 'প্যাকেট', en: 'Packet' },
  piece: { bn: 'পিস', en: 'Piece' },
};

export default function ItemCard({ item, map }: { item: ItemRec; map: CatMap }) {
  const { lang, setPhotoItem, setEditingItem, setOpenModal, showToast, exchangePickMode } = useUIStore();
  const actions = useActionsStore();
  // রোল-ভিত্তিক মিনি-অ্যাকশন (ফেজ ১) — যার পারমিশন নেই বাটনই দেখে না
  const canEditPrice = useCan('price.edit');
  const canEditMaster = useCan('masterdata.edit');
  const canEdit = canEditPrice || canEditMaster;
  const canCreate = useCan('masterdata.create');
  const canDelete = useCan('masterdata.delete');
  const canStock = useCan('stock.view');
  const [qty, setQty] = useState('');
  const [unitIdx, setUnitIdx] = useState(0);

  // ফেজ ২ — অ্যাকটিভ লোকেশনে এই আইটেমের স্টক-চিপ
  const levels = useStockLevels();
  const activeLoc = useStockStore((s) => s.active);
  const myLevel = activeLoc
    ? levels.find(l => l.id === levelKey(item.id, activeLoc) && !l.deleted)
    : undefined;
  const stockQty = myLevel ? myLevel.qty : null;
  const lowStock = myLevel ? isLowStock(myLevel.qty, myLevel.minQty) : false;

  const rates = useMemo(
    () => computeRates(item.itemSystem, item.wholesaleRate, item.retailMargin, item.unitCapacity, item.capacityUnit),
    [item.itemSystem, item.wholesaleRate, item.retailMargin, item.unitCapacity, item.capacityUnit]
  );
  const options = useMemo(() => unitOptions(rates), [rates]);
  const lines = useMemo(() => cardRateLines(rates), [rates]);
  const name = lang === 'bn' ? item.nameBn : item.nameEn;
  const cat = item.categoryId ? map.get(item.categoryId) : null;
  const catColor = cat?.colorCode || '#64748b';
  const catPath = item.categoryId ? getFullPath(item.categoryId, map, lang) : '';
  const sysLabel = SYS_LABELS[item.itemSystem] ? SYS_LABELS[item.itemSystem][lang] : item.itemSystem;

  // অফলাইনে জমা থাকা ছবির প্রিভিউ (blob URL)
  const isPendingImg = item.imagePath.startsWith('pending-img:');
  const [pendingUrl, setPendingUrl] = useState<string | null>(null);
  useEffect(() => {
    let u: string | null = null;
    if (isPendingImg) {
      getPendingImageUrl(item.imagePath).then((v) => { u = v; setPendingUrl(v); });
    }
    return () => { if (u) URL.revokeObjectURL(u); };
  }, [item.imagePath, isPendingImg]);
  const displaySrc = isPendingImg ? pendingUrl : item.imagePath;

  const searchBlob = `${item.nameBn} ${item.nameEn} ${catPath} ${getFullPath(item.categoryId || '', map, lang === 'bn' ? 'en' : 'bn')} ${item.brand} ${item.rackLocation} ${item.notes}`.toLowerCase();

  async function toggleShortage() {
    const cur = await db.items.get(item.id);
    if (!cur || cur.deleted) return;
    const rec = dirty({ ...cur, isShortage: !cur.isShortage });
    await db.items.put(rec);
    await audit('adjust', 'Item', item.id, { before: { isShortage: cur.isShortage }, after: { isShortage: rec.isShortage } });
    showToast(rec.isShortage ? `🛒 অর্ডার লিস্টে যুক্ত: ${item.nameBn}` : `অর্ডার লিস্ট থেকে বাদ: ${item.nameBn}`);
  }

  async function cloneItem() {
    const cur = await db.items.get(item.id);
    if (!cur || cur.deleted) return;
    const copy = dirty({ ...cur, id: 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7) });
    copy.nameBn = cur.nameBn + ' (কপি)';
    copy.nameEn = cur.nameEn + ' (Copy)';
    copy.createdAt = new Date().toISOString();
    copy.isShortage = false;
    await db.items.put(copy);
    await audit('create', 'Item', copy.id, { after: { nameBn: copy.nameBn, from: cur.id } });
    showToast('আইটেম ক্লোন করা হয়েছে!');
  }

  async function deleteItem() {
    if (!confirm('ডিলিট করতে চান?')) return;
    const cur = await db.items.get(item.id);
    if (!cur) return;
    const rec = dirty({ ...cur, deleted: 1 });
    await db.items.put(rec);
    await audit('delete', 'Item', item.id, { before: { nameBn: cur.nameBn, nameEn: cur.nameEn } });
    showToast('আইটেম মুছে ফেলা হয়েছে / Item deleted.');
  }

  const opt = options[Math.min(unitIdx, options.length - 1)];
  const result = (parseFloat(qty) || 0) * (opt ? opt.rate : 0);

  function addToMemo() {
    if (!opt) return;
    // পরিমাণ খালি থাকলে ডিফল্ট ১ — ছাড়া ক্লিক করলেও কার্টে যাবে
    const q = qty.trim() === '' ? 1 : (parseFloat(qty) || 0);
    if (q <= 0) {
      showToast('পরিমাণ সঠিক নয় — ০-এর বেশি দিন', 'error');
      return;
    }
    // রেট সেট নেই → ৳০ দিয়েই মেমোতে যাবে (মেমো টেবিলেই দর এডিট করা যায়) —
    // আগের ভার্সনে এখানে ব্লক হয়ে এডিট-ফর্ম খুলত, তাই "কিছুই অ্যাড হচ্ছে না" লাগত।
    if (opt.rate <= 0) {
      showToast(`⚠️ ${name} — রেট সেট নেই, মেমোতে দর ঠিক করে নিন`, 'error');
    }
    actions.addToActiveDraft({
      itemId: item.id, categoryId: item.categoryId,
      name, qty: q, unit: opt.unit, rate: opt.rate,
      total: Math.round(q * opt.rate * 100) / 100,
    });
    setQty('');
  }
  function quickReturn() {
    const q = qty.trim() === '' ? 1 : (parseFloat(qty) || 0);
    const o = opt;
    if (!o) return;
    actions.addReturnItem({
      itemId: item.id, categoryId: item.categoryId,
      name, qty: q > 0 ? q : 1, unit: o.unit, rate: o.rate,
      total: Math.round((q > 0 ? q : 1) * o.rate * 100) / 100,
    });
    setQty('');
  }
  function pickExchange() {
    const q = qty.trim() === '' ? 1 : (parseFloat(qty) || 0);
    const o = opt;
    if (!o) return;
    actions.addExchangeItem({
      itemId: item.id, categoryId: item.categoryId,
      name, qty: q > 0 ? q : 1, unit: o.unit, rate: o.rate,
      total: Math.round((q > 0 ? q : 1) * o.rate * 100) / 100,
    });
    setQty('');
  }

  const lastDate = item.updatedAt
    ? fmtDateShort(new Date(item.updatedAt))
    : fmtDateShort(item.createdAt);

  return (
    <div className="item-card" style={{ ['--cat-color' as string]: catColor }} data-search={searchBlob}>
      <div className="card-top">
        <div className="item-thumb" onClick={() => { setPhotoItem(item); setOpenModal('photo'); }}>
          <span className="badge-sys">{sysLabel}</span>
          {displaySrc ? (
            <>
              { }
              <img src={displaySrc} alt={item.nameEn || item.nameBn} loading="lazy" />
              <span className="zoom-hint">🔍</span>
            </>
          ) : (
            <div style={{ color: '#64748b', fontSize: 11, textAlign: 'center' }}>📷<br /><span>ছবি নেই</span></div>
          )}
        </div>

        <div className="item-info">
          <div className="item-title-row">
            <div className="item-name">{name}</div>
            <div className="mini-actions">
              <button type="button" className={`btn-mini ${item.isShortage ? 'shortage-on' : ''}`} title="Order List" onClick={toggleShortage}>🛒</button>
              {canEdit && <button type="button" className="btn-mini" title="Edit" onClick={() => { setEditingItem(item); setOpenModal('itemForm'); }}>✏️</button>}
              {canCreate && <button type="button" className="btn-mini" title="Clone" onClick={cloneItem}>📋</button>}
              {canDelete && <button type="button" className="btn-mini" title="Delete" onClick={deleteItem}>🗑️</button>}
            </div>
          </div>

          {catPath && <div className="cat-breadcrumb">📁 {catPath}</div>}

          {/* ফেজ ২ — অ্যাকটিভ লোকেশনের স্টক-চিপ (স্টক দেখার অনুমতি থাকলে) */}
          {canStock && activeLoc && stockQty !== null && (
            <span
              style={{
                display: 'inline-block', marginTop: 3, borderRadius: 6, padding: '2px 7px', fontSize: 10.5, fontWeight: 700,
                background: lowStock ? '#fef2f2' : '#f0fdf4',
                color: lowStock ? '#b91c1c' : '#166534',
                border: `1px solid ${lowStock ? '#fecdd3' : '#bbf7d0'}`,
              }}
              title={lowStock ? `ন্যূনতম স্টক ${myLevel?.minQty} — অর্ডার দিন` : 'বর্তমান স্টক'}
            >
              📦 {Math.round(stockQty * 100) / 100} {baseUnitLabel(item.itemSystem)}
              {lowStock ? ' ⚠️ কম' : ''}
            </span>
          )}

          <div className="item-meta">
            {item.brand && <span>🏷️ {item.brand}</span>}
            {item.rackLocation && <span>📍 {item.rackLocation}</span>}
            {lastDate && <span className="date-tag">🕒 {lastDate}</span>}
            <span className="disc-badge-tag ws-secret">🏷️ পাইকারি ডিসকাউন্ট: {rates.discountPct}%</span>
            {!item.synced && <span className="sync-tag" title="ইন্টারনেট এলে অটো সিঙ্ক হবে">⇅ সিঙ্ক বাকি</span>}
          </div>

          {item.notes && <div className="item-note-inline">📝 {item.notes}</div>}
          {item.wholesaleRate <= 0 && (
            <div style={{ marginTop: 4, display: 'inline-block', background: '#fef2f2', color: '#b91c1c', border: '1px solid #fecdd3', borderRadius: 6, padding: '2px 7px', fontSize: 10.5, fontWeight: 700 }}>
              ⚠️ রেট সেট করা হয়নি — ✏️ দিয়ে দাম দিন
            </div>
          )}
        </div>
      </div>

      <div className="rates-split-wrapper">
        <div className="rate-col-box ws-col-box ws-secret">
          <div className="col-header-badge">🏷️ পাইকারি ({rates.discountPct}% ছাড়)</div>
          {lines.wsLines.map(([l, v]) => (
            <div className="rate-line" key={l}><span className="lbl">{l}</span><span className="val">{v}</span></div>
          ))}
        </div>
        <div className="rate-col-box ret-col-box">
          <div className="col-header-badge">🛒 খুচরা রেট (Retail)</div>
          {lines.retLines.map(([l, v]) => (
            <div className="rate-line" key={l}><span className="lbl">{l}</span><span className="val">{v}</span></div>
          ))}
        </div>
      </div>

      <div className="inline-calc">
        <input
          type="number" step="any" placeholder="পরিমাণ"
          value={qty}
          onChange={(e) => setQty(e.target.value)}
          aria-label="পরিমাণ"
        />
        <select
          value={unitIdx}
          onChange={(e) => setUnitIdx(Number(e.target.value))}
          aria-label="ইউনিট"
        >
          {options.map((o, i) => (
            <option key={o.unit} value={i} className={o.wsSecret ? 'ws-secret' : undefined}>
              {o.unit} {o.rate > 0 ? `(৳${money(o.rate)})` : ''}
            </option>
          ))}
        </select>
        <div className="inline-calc-res">৳{result.toFixed(2)}</div>
        <button type="button" className="btn-add-memo" onClick={addToMemo}>+মেমো</button>
        <button type="button" className="btn-ret-quick" onClick={quickReturn}>🔄ফেরত</button>
        {exchangePickMode && (
          <button type="button" className="btn-pick-exchange" onClick={pickExchange}>+বদলে নিন</button>
        )}
      </div>
    </div>
  );
}
