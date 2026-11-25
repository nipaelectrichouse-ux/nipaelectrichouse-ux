// ============================================================
// localStorage / sessionStorage পার্সিসটেন্স —
// PHP অ্যাপের হুবহু কি-নেম (shop_memo_drafts_v2 ইত্যাদি)
// ============================================================
import type { MemoDraft } from '@/lib/types';

const DRAFT_KEY = 'shop_memo_drafts_v2';
const LEGACY_DRAFT_KEY = 'shop_memo_cart';
const UI_STATE_KEY = 'shop_ui_state';
const ACTIVE_MODAL_KEY = 'shop_active_modal';
const MEMO_OPEN_KEY = 'shop_full_memo_open';
const PIN_KEY = 'shop_pin_ok';
const API_BASE_KEY = 'shop_api_base';

export function makeBlankDraft(n: number): MemoDraft {
  return {
    id: 'draft_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    label: `ড্রাফট #${n}`,
    custId: null,
    custName: '',
    custPhone: '',
    custType: 'Customer',
    date: todayDate(),
    paid: 0,
    items: [],
  };
}

function todayDate(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

// ---------- মেমো ড্রাফট (localStorage) ----------
export function loadDrafts(): MemoDraft[] {
  if (typeof window === 'undefined') return [makeBlankDraft(1)];
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (raw) {
      const drafts = JSON.parse(raw) as MemoDraft[];
      if (Array.isArray(drafts) && drafts.length > 0) return drafts;
    }
    // পুরনো PHP অ্যাপের legacy কার্ট মাইগ্রেশন
    const legacy = localStorage.getItem(LEGACY_DRAFT_KEY);
    if (legacy) {
      try {
        const cart = JSON.parse(legacy);
        if (cart && Array.isArray(cart.items)) {
          const d = makeBlankDraft(1);
          d.items = cart.items;
          d.custName = cart.custName || '';
          d.custPhone = cart.custPhone || '';
          d.paid = cart.paid || 0;
          return [d];
        }
      } catch { /* ignore */ }
    }
  } catch { /* ignore */ }
  return [makeBlankDraft(1)];
}

export function saveDrafts(drafts: MemoDraft[]): void {
  if (typeof window === 'undefined') return;
  try { localStorage.setItem(DRAFT_KEY, JSON.stringify(drafts)); } catch { /* quota */ }
}

// ---------- UI স্টেট (sessionStorage) ----------
export interface SavedUIState {
  activeCategoryId?: string;
  searchQuery?: string;
  shortageOnly?: boolean;
  showWholesale?: boolean;
  scrollY?: number;
}

export function loadUIState(): SavedUIState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(UI_STATE_KEY);
    return raw ? (JSON.parse(raw) as SavedUIState) : null;
  } catch { return null; }
}

export function saveUIState(st: SavedUIState): void {
  if (typeof window === 'undefined') return;
  try { sessionStorage.setItem(UI_STATE_KEY, JSON.stringify(st)); } catch { /* ignore */ }
}

export function loadActiveModal(): string | null {
  if (typeof window === 'undefined') return null;
  return sessionStorage.getItem(ACTIVE_MODAL_KEY);
}
export function saveActiveModal(m: string | null): void {
  if (typeof window === 'undefined') return;
  if (m) sessionStorage.setItem(ACTIVE_MODAL_KEY, m); else sessionStorage.removeItem(ACTIVE_MODAL_KEY);
}

export function loadMemoOpen(): boolean {
  if (typeof window === 'undefined') return false;
  return sessionStorage.getItem(MEMO_OPEN_KEY) === '1';
}
export function saveMemoOpen(open: boolean): void {
  if (typeof window === 'undefined') return;
  if (open) sessionStorage.setItem(MEMO_OPEN_KEY, '1'); else sessionStorage.removeItem(MEMO_OPEN_KEY);
}

// ---------- PIN লক ----------
export function isUnlocked(): boolean {
  if (typeof window === 'undefined') return false;
  return sessionStorage.getItem(PIN_KEY) === '1' || localStorage.getItem(PIN_KEY) === '1';
}
export function setUnlocked(v: boolean): void {
  if (typeof window === 'undefined') return;
  if (v) { localStorage.setItem(PIN_KEY, '1'); sessionStorage.setItem(PIN_KEY, '1'); }
  else { localStorage.removeItem(PIN_KEY); sessionStorage.removeItem(PIN_KEY); }
}

// ---------- সার্ভার URL ওভাররাইড (Tools) ----------
export function getApiBaseOverride(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(API_BASE_KEY);
}
export function setApiBaseOverride(url: string | null): void {
  if (typeof window === 'undefined') return;
  if (url && url.trim()) localStorage.setItem(API_BASE_KEY, url.trim().replace(/\/+$/, ''));
  else localStorage.removeItem(API_BASE_KEY);
}
