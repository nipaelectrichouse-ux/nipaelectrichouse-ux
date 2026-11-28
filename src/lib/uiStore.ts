// UI স্টেট ম্যানেজমেন্ট (zustand) — ভাষা, প্রাইভেসি, মোডাল, ক্যাটাগরি ফিল্টার
import { create } from 'zustand';
import type { ItemRec } from '@/lib/types';

export type ModalName = 'customer' | 'return' | 'due' | 'category' | 'tools' | 'itemForm' | 'photo' | 'order' | 'audit' | 'users' | 'stock';

export interface ToastMsg { msg: string; type: 'success' | 'error' }

interface UIStore {
  lang: 'bn' | 'en';
  privacy: boolean; // true = পাইকারি রেট লুকাও
  activeCategoryId: string; // 'all' বা ক্যাটাগরি id
  searchQuery: string;
  shortageOnly: boolean;
  openModal: ModalName | null;
  memoOpen: boolean;
  exchangePickMode: boolean;
  editingItem: ItemRec | null;
  photoItem: ItemRec | null;
  toast: ToastMsg | null;
  hydrated: boolean;

  setLang: (l: 'bn' | 'en') => void;
  togglePrivacy: () => void;
  setPrivacy: (v: boolean) => void;
  selectCategory: (id: string) => void;
  setSearchQuery: (q: string) => void;
  setShortageOnly: (v: boolean) => void;
  setOpenModal: (m: ModalName | null) => void;
  setMemoOpen: (v: boolean) => void;
  setExchangePickMode: (v: boolean) => void;
  setEditingItem: (i: ItemRec | null) => void;
  setPhotoItem: (i: ItemRec | null) => void;
  showToast: (msg: string, type?: 'success' | 'error') => void;
  clearToast: () => void;
  hydrate: () => void;
}

export const useUIStore = create<UIStore>((set, get) => ({
  lang: 'bn',
  privacy: true,
  activeCategoryId: 'all',
  searchQuery: '',
  shortageOnly: false,
  openModal: null,
  memoOpen: false,
  exchangePickMode: false,
  editingItem: null,
  photoItem: null,
  toast: null,
  hydrated: false,

  setLang: (l) => set({ lang: l }),
  togglePrivacy: () => set((s) => ({ privacy: !s.privacy })),
  setPrivacy: (v) => set({ privacy: v }),
  selectCategory: (id) => set({ activeCategoryId: id, shortageOnly: false }),
  setSearchQuery: (q) => set({ searchQuery: q }),
  setShortageOnly: (v) => set({ shortageOnly: v }),
  setOpenModal: (m) => set({ openModal: m }),
  setMemoOpen: (v) => set({ memoOpen: v }),
  setExchangePickMode: (v) => set({ exchangePickMode: v }),
  setEditingItem: (i) => set({ editingItem: i }),
  setPhotoItem: (i) => set({ photoItem: i }),
  showToast: (msg, type = 'success') => {
    set({ toast: { msg, type } });
    if (typeof window !== 'undefined') {
      window.setTimeout(() => { if (get().toast?.msg === msg) set({ toast: null }); }, 2600);
    }
  },
  clearToast: () => set({ toast: null }),
  hydrate: () => {
    // sessionStorage থেকে পূর্বের অবস্থা রিস্টোর
    if (typeof window === 'undefined' || get().hydrated) return;
    try {
      const raw = sessionStorage.getItem('shop_ui_state');
      if (raw) {
        const st = JSON.parse(raw) as Partial<{
          activeCategoryId: string; searchQuery: string; shortageOnly: boolean; showWholesale: boolean;
        }>;
        set({
          activeCategoryId: st.activeCategoryId || 'all',
          searchQuery: st.searchQuery || '',
          shortageOnly: !!st.shortageOnly,
          privacy: st.showWholesale === undefined ? true : !st.showWholesale,
        });
      }
    } catch { /* ignore */ }
    set({ hydrated: true });
  },
}));

/** দ্বিভাষিক টেক্সট হেল্পার */
export function useT(): (bn: string, en: string) => string {
  const lang = useUIStore((s) => s.lang);
  return (bn, en) => (lang === 'bn' ? bn : en);
}
