'use client';

// আইটেম ফর্ম মোডাল — যোগ/এডিট (PHP-র হুবহু পোর্ট)
// প্রাইসিং মোড: ১) পাইকারি+লাভ%  ২) খুচরা-ডিসকাউন্ট%
// ছবি: ক্লায়েন্ট কম্প্রেশন → অনলাইনে সাথে সাথে ImgBB / অফলাইনে Blob IndexedDB
import { useEffect, useMemo, useRef, useState } from 'react';
import Modal from './Modal';
import { db, dirty } from '@/lib/dexie/db';
import { attachItemImage, getPendingImageUrl, PENDING_PREFIX } from '@/lib/imageStore';
import { useUIStore } from '@/lib/uiStore';
import { genId } from '@/lib/format';
import { audit, useCan } from '@/lib/authClient';
import { catName } from '@/lib/categoryUtils';
import { useStockStore, activeLocationOr } from '@/lib/stockStore';
import { getQty, setOpeningStock, locationLabel } from '@/lib/stock';
import { baseUnitLabel } from '@/lib/stockMath';
import type { ItemRec, CategoryRec, ItemSystem } from '@/lib/types';

type PricingMode = 'ws_to_ret' | 'ret_to_ws';

interface FormState {
  nameBn: string; nameEn: string; categoryId: string; brand: string; rackLocation: string;
  itemSystem: ItemSystem; pricingMode: PricingMode;
  wholesaleRate: string; retailMargin: string;
  retailDirectRate: string; discountPercent: string;
  unitCapacity: string; capacityUnit: string;
  electricianMargin: string;
  notes: string; imagePath: string; isShortage: boolean;
  // ফেজ ২
  barcode: string; sku: string; minQty: string;
  // ফর্ম থেকে সরাসরি স্টক সেট/বদল (সেভ-এ অ্যাডজাস্টমেন্ট-মুভমেন্ট হয়)
  stockQty: string;
}

function initialForm(item: ItemRec | null): FormState {
  if (item) {
    const retail = item.wholesaleRate * (1 + item.retailMargin / 100);
    return {
      nameBn: item.nameBn, nameEn: item.nameEn,
      categoryId: item.categoryId || '', brand: item.brand, rackLocation: item.rackLocation,
      itemSystem: item.itemSystem, pricingMode: 'ws_to_ret',
      wholesaleRate: String(item.wholesaleRate || ''), retailMargin: String(item.retailMargin || 15),
      retailDirectRate: String(Math.round(retail * 100) / 100), discountPercent: '20',
      unitCapacity: String(item.unitCapacity || ''),
      capacityUnit: item.capacityUnit || 'gaj',
      electricianMargin: String(item.electricianMargin ?? 8),
      notes: item.notes || '', imagePath: item.imagePath || '',
      isShortage: item.isShortage,
      barcode: item.barcode || '', sku: item.sku || '',
      minQty: item.minQty !== undefined && item.minQty !== null ? String(item.minQty) : '',
      stockQty: '',
    };
  }
  return {
    nameBn: '', nameEn: '', categoryId: '', brand: '', rackLocation: '',
    itemSystem: 'piece', pricingMode: 'ws_to_ret',
    wholesaleRate: '', retailMargin: '15', retailDirectRate: '', discountPercent: '20',
    unitCapacity: '', capacityUnit: 'gaj', electricianMargin: '8',
    notes: '', imagePath: '', isShortage: false,
    barcode: '', sku: '', minQty: '',
    stockQty: '',
  };
}

export default function ItemFormModal({ categories }: { categories: CategoryRec[] }) {
  const { openModal, editingItem, setOpenModal } = useUIStore();
  const open = openModal === 'itemForm';
  return (
    <Modal
      open={open}
      onClose={() => { setOpenModal(null); useUIStore.getState().setEditingItem(null); }}
      title={editingItem ? 'আইটেম সম্পূর্ণ এডিট করুন' : 'নতুন আইটেম যোগ করুন'}
    >
      {open && <ItemFormInner key={editingItem?.id || 'new'} item={editingItem} categories={categories} />}
    </Modal>
  );
}

function ItemFormInner({ item: editingItem, categories }: { item: ItemRec | null; categories: CategoryRec[] }) {
  const { setOpenModal, showToast, lang } = useUIStore();
  const fileRef = useRef<HTMLInputElement>(null);
  const [saving, setSaving] = useState(false);
  const [f, setF] = useState<FormState>(() => initialForm(editingItem));
  const set = (patch: Partial<FormState>) => setF((prev) => ({ ...prev, ...patch }));
  // ফর্ম থেকে সরাসরি স্টক — লোকেশন-লেবেল + (এডিটে) বর্তমান স্টক
  const canStockEdit = useCan('stock.adjust.approve');
  const [locLabel, setLocLabel] = useState('');
  const [currentStock, setCurrentStock] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const loc = activeLocationOr(useStockStore.getState().active);
      const [shops, warehouses] = await Promise.all([db.shops.toArray(), db.warehouses.toArray()]);
      if (!alive) return;
      setLocLabel(locationLabel(loc, shops.filter(s => !s.deleted), warehouses.filter(w => !w.deleted)));
      if (editingItem) {
        const q = await getQty(editingItem.id, loc);
        if (!alive) return;
        const rounded = Math.round(q * 100) / 100;
        setCurrentStock(rounded);
        setF((prev) => ({ ...prev, stockQty: String(rounded) }));
      }
    })().catch(() => { /* স্টক-পাঠ ফেল ফর্ম ফ্লো ভাঙবে না */ });
    return () => { alive = false; };
  }, [editingItem?.id]);

  /** বারকোড অটো-জেনারেট — 'N' + ৯-ডিজিট; লোকাল আইটেমদের সাথে সংঘর্ষ-যাচাই */
  async function genBarcode(): Promise<void> {
    let code = '';
    for (let i = 0; i < 8; i++) {
      code = 'N' + String(Math.floor(Math.random() * 1_000_000_000)).padStart(9, '0');
      const clash = await db.items.filter(x => x.barcode === code && x.id !== editingItem?.id).first();
      if (!clash) break;
    }
    set({ barcode: code });
    showToast(`🎲 বারকোড: ${code}`);
  }

  // প্রাইসিং লাইভ প্রিভিউ (PHP updateLiveRatePreview)
  const preview = useMemo(() => {
    if (f.pricingMode === 'ws_to_ret') {
      const ws = parseFloat(f.wholesaleRate) || 0;
      const m = parseFloat(f.retailMargin) || 0;
      const ret = ws * (1 + m / 100);
      return { ws: `৳${ws.toFixed(2)}`, ret: `৳${ret.toFixed(2)}`, sub: `${m}% লাভ` };
    }
    const ret = parseFloat(f.retailDirectRate) || 0;
    const disc = parseFloat(f.discountPercent) || 0;
    const ws = Math.round(ret * (1 - disc / 100) * 100) / 100;
    const m = ws > 0 ? Math.round(((ret - ws) / ws) * 1000) / 10 : 0;
    return { ws: `৳${ws.toFixed(2)}`, ret: `৳${ret.toFixed(2)}`, sub: `${disc}% ছাড়` };
  }, [f.pricingMode, f.wholesaleRate, f.retailMargin, f.retailDirectRate, f.discountPercent]);

  // ফর্ম লেবেল — item_system অনুযায়ী ডায়নামিক (PHP updateFormLabels)
  const labels = useMemo(() => {
    switch (f.itemSystem) {
      case 'coil': return {
        ws: 'পাইকারি কয়েল (৳) *', cap: '১ কয়েলে কত গজ/মিটার?', capDef: '100', showCap: true, capUnitOptions: true,
      };
      case 'pipe': return {
        ws: 'পাইকারি পাইপ (৳) *', cap: 'পাইপের দৈর্ঘ্য (ফিট)', capDef: '20', showCap: true, capUnitOptions: false,
      };
      case 'packet': return {
        ws: 'পাইকারি বক্স (৳) *', cap: '১ প্যাকেটে কয় পিস?', capDef: '10', showCap: true, capUnitOptions: false,
      };
      default: return {
        ws: 'পাইকারি পিস (৳) *', cap: '', capDef: '', showCap: false, capUnitOptions: false,
      };
    }
  }, [f.itemSystem]);

  async function onPickImage(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!/^image\/(jpe?g|png|webp)$/i.test(file.type)) { showToast('শুধু JPG/PNG/WEBP ছবি অনুমোদিত', 'error'); return; }
    // কম্প্রেস → অনলাইনে হলে সাথে সাথে ImgBB, অফলাইনে Blob জমা
    const itemId = editingItem?.id || 'new_' + genId();
    const path = await attachItemImage(file, itemId);
    set({ imagePath: path });
    showToast(path.startsWith(PENDING_PREFIX) ? 'ছবি সেভ হলো — অনলাইনে গেলে অটো-আপলোড হবে' : 'ছবি আপলোড হয়েছে');
    if (fileRef.current) fileRef.current.value = '';
  }

  async function save() {
    if (!f.nameBn.trim() && !f.nameEn.trim()) { showToast('নাম দিন!', 'error'); return; }
    const nameBn = f.nameBn.trim() || f.nameEn.trim();
    const nameEn = f.nameEn.trim() || nameBn; // PHP-র auto-copy লজিক

    // ফেজ ২ — বারকোড-সংঘর্ষ যাচাই (লোকাল)
    const barcode = f.barcode.trim();
    if (barcode) {
      const clash = await db.items.filter(x => x.barcode === barcode && x.id !== editingItem?.id && !x.deleted).first();
      if (clash) { showToast('এই বারকোড অন্য আইটেমে আছে — বদলান', 'error'); return; }
    }
    const minQtyNum = f.minQty.trim() === '' ? undefined : Math.max(0, parseFloat(f.minQty) || 0);

    let ws: number, margin: number;
    if (f.pricingMode === 'ws_to_ret') {
      ws = parseFloat(f.wholesaleRate) || 0;
      margin = parseFloat(f.retailMargin) || 0;
    } else {
      const ret = parseFloat(f.retailDirectRate) || 0;
      const disc = Math.min(99.9, parseFloat(f.discountPercent) || 0);
      ws = Math.round(ret * (1 - disc / 100) * 100) / 100;
      margin = ws > 0 ? Math.round(((ret - ws) / ws) * 1000) / 1000 : 0;
    }

    const capDefault = labels.capDef ? parseFloat(labels.capDef) : 1;
    const capNum = parseFloat(f.unitCapacity) || capDefault || 1;

    setSaving(true);
    try {
      let savedRec: ItemRec;
      let stockMsg = '';
      if (editingItem) {
        const rec = dirty({
          ...editingItem,
          nameBn, nameEn, categoryId: f.categoryId || null, brand: f.brand, rackLocation: f.rackLocation,
          itemSystem: f.itemSystem, wholesaleRate: ws, retailMargin: margin,
          unitCapacity: capNum, capacityUnit: f.capacityUnit || 'gaj',
          electricianMargin: parseFloat(f.electricianMargin) || 8,
          notes: f.notes, imagePath: f.imagePath, isShortage: f.isShortage,
          barcode: barcode || undefined, sku: f.sku.trim() || undefined,
          minQty: minQtyNum,
        });
        await db.items.put(rec);
        await audit('update', 'Item', rec.id, { before: { nameBn: editingItem.nameBn, wholesaleRate: editingItem.wholesaleRate }, after: { nameBn, wholesaleRate: ws } });
        savedRec = rec;
      } else {
        const now = new Date().toISOString();
        const rec: ItemRec = {
          id: genId(), categoryId: f.categoryId || null, nameBn, nameEn, brand: f.brand, rackLocation: f.rackLocation,
          itemSystem: f.itemSystem, wholesaleRate: ws, electricianMargin: parseFloat(f.electricianMargin) || 8,
          retailMargin: margin, unitCapacity: capNum, capacityUnit: f.capacityUnit || 'gaj',
          isShortage: f.isShortage, notes: f.notes, imagePath: f.imagePath,
          barcode: barcode || undefined, sku: f.sku.trim() || undefined,
          minQty: minQtyNum,
          createdAt: now, synced: 0, updatedAt: Date.now(), deleted: 0,
        };
        await db.items.put(dirty(rec));
        await audit('create', 'Item', rec.id, { after: { nameBn, wholesaleRate: ws } });
        savedRec = rec;
      }

      // ---------- ফর্ম থেকে সরাসরি স্টক সেট/বদল (লেজার-সুরক্ষিত) ----------
      //  • নতুন আইটেম: প্রারম্ভিক স্টক (opening) — adjust_in মুভমেন্ট
      //  • এডিট: সংখ্যা বদলালে পার্থক্যটুকু অ্যাডজাস্টমেন্ট-মুভমেন্ট
      //    (কিছু না ছুঁলে আগের স্টক অক্ষত থাকে — অ্যাডজাস্টমেন্ট-ইতিহাস হারায় না)
      if (canStockEdit) {
        const nStock = f.stockQty.trim() === '' ? NaN : parseFloat(f.stockQty);
        const baseline = editingItem ? (currentStock ?? 0) : 0;
        const changed = !Number.isNaN(nStock) && Math.abs(nStock - baseline) > 0.00005
          && (!editingItem || baseline > 0 || nStock > 0 || nStock < 0);
        if (changed) {
          try {
            const loc = activeLocationOr(useStockStore.getState().active);
            await setOpeningStock(savedRec, loc, Math.round(nStock * 10000) / 10000);
            stockMsg = editingItem
              ? `স্টক বদলানো হলো: ${Math.round(nStock * 100) / 100} ${baseUnitLabel(f.itemSystem)}`
              : `প্রারম্ভিক স্টক: ${Math.round(nStock * 100) / 100} ${baseUnitLabel(f.itemSystem)}`;
          } catch {
            showToast('স্টক লেখা যায়নি — অন্যান্য তথ্য সেভ হয়েছে', 'error');
          }
        }
      }

      if (!editingItem) showToast('নতুন আইটেম যুক্ত হয়েছে / New item added!');
      if (stockMsg) showToast(editingItem ? `তথ্য আপডেট + ${stockMsg}` : `নতুন আইটেম যুক্ত হয়েছে — ${stockMsg}`);
      setOpenModal(null);
      useUIStore.getState().setEditingItem(null);
    } finally { setSaving(false); }
  }

  async function removeImage() {
    if (f.imagePath.startsWith(PENDING_PREFIX)) {
      await db.pendingImages.delete(f.imagePath.slice(PENDING_PREFIX.length));
    }
    set({ imagePath: '' });
  }

  // ক্যাটাগরি অপশন (nested, indent সহ)
  const catOptions = useMemo(() => {
    const out: { id: string; label: string; depth: number }[] = [];
    const walk = (parentId: string | null, depth: number) => {
      categories.filter(c => c.parentId === parentId).forEach((c) => {
        out.push({ id: c.id, label: catName(c, 'bn'), depth });
        walk(c.id, depth + 1);
      });
    };
    walk(null, 0);
    return out;
  }, [categories]);

  return (
    <>
      <div className="form-group">
        <label>ক্যাটাগরি</label>
        <select className="form-control" value={f.categoryId} onChange={(e) => set({ categoryId: e.target.value })}>
          <option value="">— ক্যাটাগরি ছাড়া —</option>
          {catOptions.map((o) => (
            <option key={o.id} value={o.id}>{'— '.repeat(o.depth)}{o.label}</option>
          ))}
        </select>
      </div>

      <div className="form-row-2">
        <div className="form-group">
          <label>নাম (বাংলা) *</label>
          <input className="form-control" value={f.nameBn} onChange={(e) => set({ nameBn: e.target.value })} placeholder="যেমন: ২ গ্যাং সুইচ" />
        </div>
        <div className="form-group">
          <label>নাম (English)</label>
          <input className="form-control" value={f.nameEn} onChange={(e) => set({ nameEn: e.target.value })} placeholder="auto-fill" />
        </div>
      </div>

      <div className="form-row-2">
        <div className="form-group">
          <label>ব্র্যান্ড</label>
          <input className="form-control" value={f.brand} onChange={(e) => set({ brand: e.target.value })} />
        </div>
        <div className="form-group">
          <label>র‍্যাক / বক্স লোকেশন</label>
          <input className="form-control" value={f.rackLocation} onChange={(e) => set({ rackLocation: e.target.value })} placeholder="যেমন: Rack-2" />
        </div>
      </div>

      {/* ফেজ ২ — বারকোড / SKU / ন্যূনতম স্টক */}
      <div className="form-row-2">
        <div className="form-group">
          <label>বারকোড (ঐচ্ছিক)</label>
          <div style={{ display: 'flex', gap: 6 }}>
            <input className="form-control" value={f.barcode} onChange={(e) => set({ barcode: e.target.value.trim() })} placeholder="স্ক্যান/টাইপ করুন" />
            <button type="button" className="unit-add-btn" style={{ flexShrink: 0 }} title="অটো-তৈরি" onClick={() => void genBarcode()}>🎲</button>
          </div>
        </div>
        <div className="form-group">
          <label>SKU (ঐচ্ছিক)</label>
          <input className="form-control" value={f.sku} onChange={(e) => set({ sku: e.target.value })} placeholder="যেমন: RM15-BLK" />
        </div>
      </div>
      <div className="form-group">
        <label>ন্যূনতম স্টক (কম হলে অ্যালার্ট+অর্ডারলিস্ট) — বেস ইউনিটে</label>
        <input type="number" step="any" min="0" className="form-control" value={f.minQty} onChange={(e) => set({ minQty: e.target.value })} placeholder="খালি = অ্যালার্ট নেই" />
      </div>

      {/* ফর্ম থেকেই স্টক সেট/বদল — অ্যাকটিভ লোকেশনে, লেজার-সুরক্ষিত */}
      <div className="stock-quick-box">
        <div className="sq-head">📦 স্টক — {locLabel || 'লোকেশন'}</div>
        {canStockEdit ? (
          <>
            <div className="form-row-2" style={{ marginBottom: 0 }}>
              <div className="form-group">
                <label>{editingItem ? 'বর্তমান স্টক বদলান' : 'প্রারম্ভিক স্টক'} ({baseUnitLabel(f.itemSystem)})</label>
                <input
                  type="number" step="any" min="0" className="form-control" value={f.stockQty}
                  onChange={(e) => set({ stockQty: e.target.value })}
                  placeholder={editingItem ? 'বর্তমান সংখ্যা' : 'খালি = ০'}
                />
              </div>
              <div className="form-group sq-side">
                <label>&nbsp;</label>
                <div className="sq-balance">
                  {currentStock !== null ? `${Math.round(currentStock * 100) / 100} ${baseUnitLabel(f.itemSystem)}` : '…'}
                </div>
                <div className="sq-side-note">এখন আছে</div>
              </div>
            </div>
            <div className="sq-hint">
              {editingItem
                ? 'সংখ্যা বদলালে পার্থক্যটুকু অ্যাডজাস্টমেন্ট হিসেবে স্টক-লেজারে জমা হবে — আগের হিসাব হারে না।'
                : `নতুন আইটেমে শুরুতে যত ${baseUnitLabel(f.itemSystem)} আছে তা লিখুন — খালি রাখলে ০।`}
            </div>
          </>
        ) : (
          <div className="sq-hint">
            {currentStock !== null
              ? `বর্তমান স্টক: ${Math.round(currentStock * 100) / 100} ${baseUnitLabel(f.itemSystem)} — বদলানোর অনুমতি নেই`
              : 'স্টক দেখার অনুমতি নেই'}
          </div>
        )}
      </div>

      <div className="form-row-2">
        <div className="form-group">
          <label>সিস্টেম *</label>
          <select className="form-control" value={f.itemSystem}
            onChange={(e) => {
              const sys = e.target.value as ItemSystem;
              set({
                itemSystem: sys,
                unitCapacity: sys === 'coil' ? '100' : sys === 'pipe' ? '20' : sys === 'packet' ? '10' : '',
              });
            }}>
            <option value="coil">কয়েল (তার/কেবল)</option>
            <option value="pipe">পাইপ</option>
            <option value="packet">প্যাকেট / বক্স</option>
            <option value="piece">পিস</option>
          </select>
        </div>
        <div className="form-group">
          <label>অর্ডার লিস্টে রাখবেন?</label>
          <select className="form-control" value={f.isShortage ? '1' : '0'} onChange={(e) => set({ isShortage: e.target.value === '1' })}>
            <option value="0">না</option>
            <option value="1">হ্যাঁ (ঘাটতি)</option>
          </select>
        </div>
      </div>

      <div className="pricing-tabs">
        <button type="button" className={f.pricingMode === 'ws_to_ret' ? 'active' : ''} onClick={() => set({ pricingMode: 'ws_to_ret' })}>পাইকারি + লাভ %</button>
        <button type="button" className={f.pricingMode === 'ret_to_ws' ? 'active' : ''} onClick={() => set({ pricingMode: 'ret_to_ws' })}>খুচরা - ডিসকাউন্ট %</button>
      </div>

      {f.pricingMode === 'ws_to_ret' ? (
        <div className="form-row-2">
          <div className="form-group">
            <label>{labels.ws}</label>
            <input type="number" step="any" className="form-control" value={f.wholesaleRate} onChange={(e) => set({ wholesaleRate: e.target.value })} placeholder="0.00" />
          </div>
          <div className="form-group">
            <label>খুচরা লাভ (%)</label>
            <input type="number" step="any" className="form-control" value={f.retailMargin} onChange={(e) => set({ retailMargin: e.target.value })} placeholder="15" />
          </div>
        </div>
      ) : (
        <div className="form-row-2">
          <div className="form-group">
            <label>খুচরা রেট সরাসরি (৳) *</label>
            <input type="number" step="any" className="form-control" value={f.retailDirectRate} onChange={(e) => set({ retailDirectRate: e.target.value })} placeholder="0.00" />
          </div>
          <div className="form-group">
            <label>পাইকারি ডিসকাউন্ট (%)</label>
            <input type="number" step="any" className="form-control" value={f.discountPercent} onChange={(e) => set({ discountPercent: e.target.value })} placeholder="20" />
          </div>
        </div>
      )}

      <div className="live-preview">
        🏷️ পাইকারি: {preview.ws} ({preview.sub}) &nbsp;|&nbsp; 🛒 খুচরা: {preview.ret}
      </div>

      {labels.showCap && (
        <div className="form-row-2">
          <div className="form-group">
            <label>{labels.cap}</label>
            <input type="number" step="any" className="form-control" value={f.unitCapacity} onChange={(e) => set({ unitCapacity: e.target.value })} placeholder={labels.capDef} />
          </div>
          {labels.capUnitOptions && (
            <div className="form-group">
              <label>একক</label>
              <select className="form-control" value={f.capacityUnit} onChange={(e) => set({ capacityUnit: e.target.value })}>
                <option value="gaj">গজ (Gaj/Yard)</option>
                <option value="meter">মিটার (Meter)</option>
              </select>
            </div>
          )}
        </div>
      )}

      <div className="form-group">
        <label>ইলেকট্রিশিয়ান মার্জিন (%)</label>
        <input type="number" step="any" className="form-control" value={f.electricianMargin} onChange={(e) => set({ electricianMargin: e.target.value })} placeholder="8" />
      </div>

      <div className="form-group">
        <label>নোট</label>
        <textarea className="form-control" rows={2} value={f.notes} onChange={(e) => set({ notes: e.target.value })} />
      </div>

      <div className="form-group">
        <label>পণ্যের ছবি (JPG/PNG/WEBP)</label>
        <div
          className={`img-pick-area ${f.imagePath ? 'has-img' : ''}`}
          onClick={() => fileRef.current?.click()}
          role="button"
        >
          <PendingPreview path={f.imagePath} />
        </div>
        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={onPickImage} />
        {f.imagePath && (
          <button type="button" className="btn-submit" style={{ background: '#dc2626', margin: 0, fontSize: 12, padding: '8px 10px', width: 'auto' }} onClick={removeImage}>ছবি মুছুন</button>
        )}
      </div>

      <button type="button" className="btn-submit" disabled={saving} onClick={save}>
        {saving ? '⏳ সেভ হচ্ছে...' : editingItem ? '💾 আপডেট করুন' : '💾 আইটেম সেভ করুন'}
      </button>
      <div style={{ fontSize: 11, color: '#64748b', textAlign: 'center', marginTop: 8 }}>
        {lang === 'bn' ? 'সেভ হলে আগে ফোনে (IndexedDB) জমা হবে — ইন্টারনেট এলে TiDB-তে অটো সিঙ্ক' : 'Saves locally first — auto-syncs to TiDB when online'}
      </div>
    </>
  );
}

/** pending blob প্রিভিউ — আলাদা কম্পোনেন্টে (blob URL লাইফসাইকেল) */
function PendingPreview({ path }: { path: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let u: string | null = null;
    if (path.startsWith(PENDING_PREFIX)) {
      getPendingImageUrl(path).then((v) => { u = v; setUrl(v); }).catch(() => setUrl(null));
    }
    return () => { if (u) URL.revokeObjectURL(u); };
  }, [path]);

  if (!path) return <>📷 ছবি সিলেক্ট করুন — অফলাইনে ফোনে জমা থাকবে, অনলাইনে অটো আপলোড</>;
  if (path.startsWith(PENDING_PREFIX)) {
    return url
      ? <img src={url} alt="লোকাল প্রিভিউ" style={{ maxWidth: '100%', maxHeight: 130, borderRadius: 8 }} />
      : <span>⏳ ছবি লোড হচ্ছে...</span>;
  }
   
  return <img src={path} alt="প্রিভিউ" style={{ maxWidth: '100%', maxHeight: 130, borderRadius: 8 }} />;
}
