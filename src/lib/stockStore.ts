'use client';

// ============================================================
// অ্যাকটিভ লোকেশন স্টোর (ফেজ ২) — এখন ইউজার কোন দোকান/গুদামে কাজ করছে
//  • স্টাফ: নিজের বাঁধা লোকেশন (UserRec.shopId / warehouseId)
//  • মালিক/ম্যানেজার (লোকেশন না থাকলে): প্রথম দোকান — হেডার-সিলেক্টরে বদলানো যায়
//  • পছন্দ localStorage-এ থাকে — অ্যাপ খুললে আগের লোকেশনেই ফিরবে
// ============================================================
import { create } from 'zustand';
import type { StockLocation } from './types';

const ACTIVE_LOC_KEY = 'shop_active_location_v1';

interface Stored { type: 'shop' | 'warehouse'; id: string }

function loadStored(): Stored | null {
  try {
    const raw = localStorage.getItem(ACTIVE_LOC_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Stored;
    if ((v.type === 'shop' || v.type === 'warehouse') && typeof v.id === 'string' && v.id) return v;
  } catch { /* ignore */ }
  return null;
}

function persist(loc: StockLocation | null): void {
  try {
    if (loc) localStorage.setItem(ACTIVE_LOC_KEY, JSON.stringify({ type: loc.type, id: loc.id }));
    else localStorage.removeItem(ACTIVE_LOC_KEY);
  } catch { /* quota */ }
}

interface StockStore {
  active: StockLocation | null;
  /** লগইন/শপ-লিস্ট বদলালে কল করুন — বৈধ ডিফল্ট বেছে নেয় */
  resolve: (user: { shopId: string | null; warehouseId: string | null; role?: string | null } | null,
            shopIds: string[], warehouseIds: string[]) => void;
  setActive: (loc: StockLocation) => void;
  clear: () => void;
}

export const useStockStore = create<StockStore>((set, get) => ({
  active: null,

  resolve: (user, shopIds, warehouseIds) => {
    // ১) নিজের বাঁধা লোকেশন সর্বোচ্চ প্রাধান্য — নিষ্ক্রিয়-ই হোক (সার্ভার-স্কোপ ইউজারের
    //    বরাদ্দ অনুযায়ীই থাকে; ক্লায়েন্টও সেখানেই লিখবে — স্কোপ-অমিলনে রো-বাদ-পড়া এড়াতে)
    if (user?.shopId) {
      const loc: StockLocation = { type: 'shop', id: user.shopId };
      set({ active: loc });
      persist(loc);
      return;
    }
    if (user?.warehouseId) {
      const loc: StockLocation = { type: 'warehouse', id: user.warehouseId };
      set({ active: loc });
      persist(loc);
      return;
    }
    // ২) লোকেশন-বিহীন স্টাফ (ম্যানেজার+ নয়): সার্ভার-স্কোপের ডিফল্টেই সীমাবদ্ধ —
    //    শপ-মেইন/হোয়্যার-মেইন (স্টোর্ড প্রেফারেন্স মানা হয় না — স্কোপ-অমিলন এড়াতে)
    const isManagerPlus = user?.role
      ? ['super_admin', 'admin', 'manager'].includes(user.role)
      : true;
    if (!isManagerPlus) {
      const def: StockLocation = shopIds.includes('shop_main')
        ? { type: 'shop', id: 'shop_main' }
        : warehouseIds.includes('wh_main')
          ? { type: 'warehouse', id: 'wh_main' }
          : { type: 'shop', id: 'shop_main' };
      set({ active: def });
      persist(def);
      return;
    }
    // ৩) মালিক/ম্যানেজার+: আগের সেশনের পছন্দ → প্রথম দোকান → প্রথম গুদাম
    const stored = loadStored();
    if (stored) {
      const ok = stored.type === 'shop' ? shopIds.includes(stored.id) : warehouseIds.includes(stored.id);
      if (ok) {
        const loc: StockLocation = { type: stored.type, id: stored.id };
        if (get().active?.id !== loc.id || get().active?.type !== loc.type) set({ active: loc });
        return;
      }
    }
    if (shopIds.length > 0) {
      const loc: StockLocation = { type: 'shop', id: shopIds[0] };
      set({ active: loc });
      persist(loc);
    } else if (warehouseIds.length > 0) {
      const loc: StockLocation = { type: 'warehouse', id: warehouseIds[0] };
      set({ active: loc });
      persist(loc);
    } else if (get().active !== null) {
      set({ active: null });
      persist(null);
    }
  },

  setActive: (loc) => {
    set({ active: loc });
    persist(loc);
  },

  clear: () => {
    set({ active: null });
    persist(null);
  },
}));

/** অ্যাকটিভ লোকেশন — null হলে নিরাপদ ফলব্যাক: 'shop:shop_main' */
export function activeLocationOr(loc: StockLocation | null): StockLocation {
  return loc ?? { type: 'shop', id: 'shop_main' };
}
