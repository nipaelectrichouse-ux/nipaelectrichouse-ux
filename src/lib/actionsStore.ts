'use client';

// মেমো ড্রাফট + রিটার্ন/এক্সচেঞ্জ লিস্টের গ্লোবাল স্টোর
// (PHP-র memoDrafts + returnItemsList স্টেটের React পোর্ট)
import { create } from 'zustand';
import type { MemoDraft, MemoItem, ExchangeItem } from '@/lib/types';
import { loadDrafts, saveDrafts, makeBlankDraft } from '@/lib/localStore';
import { useUIStore } from '@/lib/uiStore';

interface ActionsStore {
  ready: boolean;
  drafts: MemoDraft[];
  activeDraftIndex: number;
  returnItems: ExchangeItem[];
  exchangeItems: ExchangeItem[];
  returnCustId: string | null;
  returnCustName: string;
  returnCustPhone: string;

  init: () => void;
  persist: () => void;

  getActiveDraft: () => MemoDraft | undefined;
  createNewDraft: () => void;
  closeDraft: (index: number) => void;
  setActiveDraft: (index: number) => void;
  syncDraftMeta: (patch: Partial<MemoDraft>) => void;
  addToActiveDraft: (item: MemoItem) => void;
  updateDraftItemQty: (row: number, qty: number) => void;
  updateDraftItemRate: (row: number, rate: number) => void;
  removeDraftItem: (row: number) => void;
  clearActiveDraftCart: () => void;
  removeActiveDraftAfterSave: () => void;

  setReturnCustomer: (id: string | null, name: string, phone: string) => void;
  addReturnItem: (it: ExchangeItem) => void;
  updateReturnItemQty: (row: number, qty: number) => void;
  removeReturnItem: (row: number) => void;
  addExchangeItem: (it: ExchangeItem) => void;
  updateExchangeItemQty: (row: number, qty: number) => void;
  removeExchangeItem: (row: number) => void;
  resetExchangeLists: () => void;
}

function touch(drafts: MemoDraft[], i: number, fn: (d: MemoDraft) => void): MemoDraft[] {
  const copy = drafts.map(d => ({ ...d, items: d.items.map(x => ({ ...x })) }));
  fn(copy[i]);
  return copy;
}

export const useActionsStore = create<ActionsStore>((set, get) => ({
  ready: false,
  drafts: [makeBlankDraft(1)],
  activeDraftIndex: 0,
  returnItems: [],
  exchangeItems: [],
  returnCustId: null,
  returnCustName: '',
  returnCustPhone: '',

  init: () => {
    if (get().ready) return;
    const drafts = loadDrafts();
    set({ drafts, activeDraftIndex: 0, ready: true });
  },
  persist: () => saveDrafts(get().drafts),

  getActiveDraft: () => get().drafts[get().activeDraftIndex],

  createNewDraft: () => {
    const { drafts } = get();
    set({ drafts: [...drafts, makeBlankDraft(drafts.length + 1)], activeDraftIndex: drafts.length });
    get().persist();
  },

  closeDraft: (index) => {
    const { drafts, activeDraftIndex } = get();
    const d = drafts[index];
    if (d.items.length > 0 && !confirm('এই ড্রাফটে আইটেম যুক্ত আছে। ড্রাফটটি মুছে ফেলতে চান?')) return;
    const next = drafts.filter((_, i) => i !== index);
    const finalDrafts = next.length > 0 ? next : [makeBlankDraft(1)];
    set({
      drafts: finalDrafts,
      activeDraftIndex: Math.max(0, activeDraftIndex >= index ? activeDraftIndex - 1 : activeDraftIndex),
    });
    get().persist();
  },

  setActiveDraft: (index) => set({ activeDraftIndex: index }),

  syncDraftMeta: (patch) => {
    const { drafts, activeDraftIndex } = get();
    set({ drafts: touch(drafts, activeDraftIndex, (d) => Object.assign(d, patch)) });
    get().persist();
  },

  addToActiveDraft: (item) => {
    const { drafts, activeDraftIndex } = get();
    set({
      drafts: touch(drafts, activeDraftIndex, (d) => {
        // মার্জ-কী: একই আইটেম(id) + একই ইউনিট + একই রেট হলে মাত্রা বাড়ে —
        // ভিন্ন আইটেম (একই নাম, ভিন্ন ক্যাটাগরি) আলাদা সারিতে থাকে।
        // পুরনো সেভ-ড্রাফটে itemId না থাকলে নাম+রেট দিয়ে ফলব্যাক।
        const key = (x: MemoItem) => `${x.itemId ?? ('legacy:' + x.name)}|${x.unit}|${x.rate}`;
        const incoming = `${item.itemId ?? ('legacy:' + item.name)}|${item.unit}|${item.rate}`;
        const existing = d.items.find(x => key(x) === incoming);
        if (existing) {
          existing.qty = Math.round((existing.qty + item.qty) * 100) / 100;
          existing.total = Math.round(existing.qty * existing.rate * 100) / 100;
        } else {
          d.items.push({ ...item });
        }
      }),
    });
    get().persist();
    const d = get().drafts[get().activeDraftIndex];
    useUIStore.getState().showToast(`✓ ${d.label} — ${item.name} ×${item.qty} (${item.unit})`);
  },

  updateDraftItemQty: (row, qty) => {
    const { drafts, activeDraftIndex } = get();
    set({
      drafts: touch(drafts, activeDraftIndex, (d) => {
        if (qty <= 0) { d.items.splice(row, 1); return; }
        const it = d.items[row];
        if (!it) return;
        it.qty = qty;
        it.total = Math.round(qty * it.rate * 100) / 100;
      }),
    });
    get().persist();
  },

  updateDraftItemRate: (row, rate) => {
    const { drafts, activeDraftIndex } = get();
    set({
      drafts: touch(drafts, activeDraftIndex, (d) => {
        const it = d.items[row];
        if (!it) return;
        const r = rate >= 0 ? rate : 0;
        it.rate = Math.round(r * 100) / 100;
        it.total = Math.round(it.qty * it.rate * 100) / 100;
      }),
    });
    get().persist();
  },

  removeDraftItem: (row) => {
    const { drafts, activeDraftIndex } = get();
    set({ drafts: touch(drafts, activeDraftIndex, (d) => { d.items.splice(row, 1); }) });
    get().persist();
  },

  clearActiveDraftCart: () => {
    const { drafts, activeDraftIndex } = get();
    set({ drafts: touch(drafts, activeDraftIndex, (d) => { d.items = []; }) });
    get().persist();
  },

  removeActiveDraftAfterSave: () => {
    const { drafts, activeDraftIndex } = get();
    const next = drafts.filter((_, i) => i !== activeDraftIndex);
    set({
      drafts: next.length > 0 ? next : [makeBlankDraft(1)],
      activeDraftIndex: Math.max(0, activeDraftIndex - 1),
    });
    get().persist();
  },

  setReturnCustomer: (id, name, phone) => set({ returnCustId: id, returnCustName: name, returnCustPhone: phone }),

  addReturnItem: (it) => {
    const { returnItems } = get();
    // মার্জ-কী: itemId-ভিত্তিক — একই নামের ভিন্ন আইটেম (১/২ সাদা / ১/২ কালো) আলাদা সারিতে থাকবে
    const key = (x: ExchangeItem) => `${x.itemId ?? ('legacy:' + x.name)}|${x.unit}|${x.rate}`;
    const incoming = `${it.itemId ?? ('legacy:' + it.name)}|${it.unit}|${it.rate}`;
    const existing = returnItems.find(x => key(x) === incoming);
    if (existing) {
      existing.qty = Math.round((existing.qty + it.qty) * 100) / 100;
      existing.total = Math.round(existing.qty * existing.rate * 100) / 100;
      set({ returnItems: [...returnItems] });
    } else {
      set({ returnItems: [...returnItems, it] });
    }
    useUIStore.getState().showToast(`🔄 ফেরত লিস্টে: ${it.name} ×${it.qty}`);
  },

  updateReturnItemQty: (row, qty) => {
    const items = get().returnItems;
    if (qty <= 0) { items.splice(row, 1); set({ returnItems: [...items] }); return; }
    const it = items[row];
    if (!it) return;
    it.qty = qty; it.total = Math.round(qty * it.rate * 100) / 100;
    set({ returnItems: [...items] });
  },

  removeReturnItem: (row) => {
    const items = get().returnItems;
    items.splice(row, 1);
    set({ returnItems: [...items] });
  },

  addExchangeItem: (it) => {
    const { exchangeItems } = get();
    // মার্জ-কী: itemId-ভিত্তিক — একই নামের ভিন্ন আইটেম আলাদা সারিতে থাকবে
    const key = (x: ExchangeItem) => `${x.itemId ?? ('legacy:' + x.name)}|${x.unit}|${x.rate}`;
    const incoming = `${it.itemId ?? ('legacy:' + it.name)}|${it.unit}|${it.rate}`;
    const existing = exchangeItems.find(x => key(x) === incoming);
    if (existing) {
      existing.qty = Math.round((existing.qty + it.qty) * 100) / 100;
      existing.total = Math.round(existing.qty * existing.rate * 100) / 100;
      set({ exchangeItems: [...exchangeItems] });
    } else {
      set({ exchangeItems: [...exchangeItems, it] });
    }
    useUIStore.getState().showToast(`⬆️ বদলে নেওয়া: ${it.name} (${it.unit}) ×${it.qty}`);
  },

  updateExchangeItemQty: (row, qty) => {
    const items = get().exchangeItems;
    if (qty <= 0) { items.splice(row, 1); set({ exchangeItems: [...items] }); return; }
    const it = items[row];
    if (!it) return;
    it.qty = qty; it.total = Math.round(qty * it.rate * 100) / 100;
    set({ exchangeItems: [...items] });
  },

  removeExchangeItem: (row) => {
    const items = get().exchangeItems;
    items.splice(row, 1);
    set({ exchangeItems: [...items] });
  },

  resetExchangeLists: () => set({ returnItems: [], exchangeItems: [], returnCustId: null, returnCustName: '', returnCustPhone: '' }),
}));
