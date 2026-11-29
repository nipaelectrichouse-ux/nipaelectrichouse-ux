'use client';

// ============================================================
// ক্লায়েন্ট-সাইড অথেনটিকেশন (ফেজ ০/১)
//  • ডিভাইস-টোকেন: প্রতি ইনস্টলে একবার তৈরি — সব API কলের হেডারে যায়
//  • ইউজার-টোকেন: লগইনের পর সব API কলের হেডারে যায়
//  • অফলাইন লগইন: Dexie-র users টেবিলে bcrypt যাচাই (ইন্টারনেট ছাড়াই)
//  • PIN আনলক: pinHash লোকালে যাচাই
//  • audit(): গুরুত্বপূর্ণ mutation অডিট-লগ রেকর্ড লোকালে জমায় → পরে পুশ
// ============================================================
import { create } from 'zustand';
import bcrypt from 'bcryptjs';
import { db, dirty } from './dexie/db';
import { getDeviceId } from './dexie/bootstrap';
import { apiUrl, fetchTimeout } from './api';
import { can } from './permissions';
import { genId } from './format';
import type { UserRec } from './types';
import type { Role, Permission } from './permissions';

const DEVICE_TOKEN_KEY = 'shop_device_token';
const SESSION_KEY = 'shop_session_v2'; // { userId, userToken, name, role, username, pinHash }
const LOCK_KEY = 'shop_lock_v2'; // '1' = লক করা (PIN দিয়ে খুলবে)

/** রোল-ভিত্তিক UI-গেট: যার পারমিশন নেই এমন বাটন দেখাবেই না */
export function useCan(permission: Permission): boolean {
  const role = useAuthStore((s) => s.user?.role);
  return can(role, permission);
}

export interface SessionUser {
  userId: string;
  userToken: string;
  name: string;
  username: string;
  role: Role;
  pinHash: string;
  // ফেজ ২ — স্টাফের নিজের লোকেশন (স্টক-স্কোপিং)
  shopId?: string | null;
  warehouseId?: string | null;
}

// ---------- ডিভাইস টোকেন ----------
function randomToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
}

export function getDeviceToken(): string {
  try {
    let t = localStorage.getItem(DEVICE_TOKEN_KEY);
    if (!t) { t = 'dt_' + randomToken(); localStorage.setItem(DEVICE_TOKEN_KEY, t); }
    return t;
  } catch {
    return 'dt_fallback_' + Date.now();
  }
}

export function deviceName(): string {
  // ⚠️ HTTP-হেডারে অ-ASCII (বাংলা) মান Chrome-এ fetch-ই ভেঙে দেয় —
  // হেডারে সবসময় ASCII; বাংলা লেবেল দরকার হলে UI-তে আলাদা দেখানো যায়।
  try {
    const ua = navigator.userAgent || '';
    if (/android/i.test(ua)) return 'Android Device';
    if (/iphone|ipad/i.test(ua)) return 'iOS Device';
    return 'Web Browser';
  } catch { return 'Unknown'; }
}

/** সব API কলে যাওয়া অথ-হেডার (ডিভাইস + লগইন-কৃত হলে ইউজার) */
export function authHeaders(includeUser = true): Record<string, string> {
  const h: Record<string, string> = {
    'X-Device-Id': '',
    'X-Device-Token': '',
    'X-Device-Name': deviceName().slice(0, 60),
    'X-Device-Platform': typeof window !== 'undefined' && /android/i.test(navigator.userAgent || '') ? 'android' : 'web',
  };
  // deviceId (bootstrap-জেনারেটেড) localStorage ক্যাশ থেকে sync-ভাবে
  try {
    const cached = localStorage.getItem('shop_device_id_cache');
    if (cached) h['X-Device-Id'] = cached;
  } catch { /* ignore */ }
  h['X-Device-Token'] = getDeviceToken();
  if (includeUser) {
    const s = loadSession();
    if (s) {
      h['X-User-Id'] = s.userId;
      h['X-User-Token'] = s.userToken;
    }
  }
  return h;
}

// ---------- সেশন ----------
function loadSession(): SessionUser | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as SessionUser;
  } catch { return null; }
}

function saveSession(s: SessionUser | null): void {
  try {
    if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
    else localStorage.removeItem(SESSION_KEY);
  } catch { /* quota */ }
}

export function isLocked(): boolean {
  try { return sessionStorage.getItem(LOCK_KEY) === '1'; } catch { return false; }
}
export function setLocked(v: boolean): void {
  try {
    if (v) sessionStorage.setItem(LOCK_KEY, '1');
    else sessionStorage.removeItem(LOCK_KEY);
  } catch { /* ignore */ }
}

// ---------- অথ স্টোর ----------
type AuthPhase = 'boot' | 'setup' | 'login' | 'pin' | 'ready' | 'offline-first-login';

interface AuthStore {
  phase: AuthPhase;
  user: SessionUser | null;
  booting: boolean;
  serverUsersExist: boolean | null; // null = অজানা (অফলাইন)
  bootError: string | null;
  set: (p: Partial<Omit<AuthStore, 'set' | 'init' | 'recheck' | 'login' | 'setupAccount' | 'unlockPin' | 'logout' | 'lock'>>) => void;
  init: () => Promise<void>;
  /** অফলাইন bootError-তে ইউজার যেন নিজেই সার্ভার-স্টেট আবার চেক করতে পারে (ফ্ল্যাকি নেটওয়ার্ক) */
  recheck: () => Promise<void>;
  login: (username: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  setupAccount: (name: string, username: string, password: string, phone: string, pin: string) => Promise<{ ok: boolean; error?: string }>;
  unlockPin: (pin: string) => Promise<{ ok: boolean; error?: string }>;
  logout: () => Promise<void>;
  lock: () => void;
}

export const useAuthStore = create<AuthStore>((set, get) => ({
  phase: 'boot',
  user: null,
  booting: true,
  serverUsersExist: null,
  bootError: null,
  set: (p) => set(p),

  // ---------- অ্যাপ চালু: সার্ভার স্টেট + লোকাল সেশন ----------
  init: async () => {
    if (!get().booting && get().phase !== 'boot') return;
    // deviceId ক্যাশ করি (authHeaders-এ সিঙ্ক ব্যবহারের জন্য)
    try {
      const did = await getDeviceId();
      localStorage.setItem('shop_device_id_cache', did);
    } catch { /* ignore */ }

    let usersExist: boolean | null = null;
    try {
      const res = await fetchTimeout(apiUrl('/api/auth'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders(false) },
        body: JSON.stringify({ action: 'status' }),
      }, 8_000);
      if (res.ok) {
        const j = (await res.json()) as { ok?: boolean; usersExist?: boolean };
        if (j.ok) usersExist = !!j.usersExist;
      }
    } catch { /* অফলাইন */ }
    set({ serverUsersExist: usersExist });

    const local = loadSession();
    if (local) {
      set({ user: local, phase: isLocked() && local.pinHash ? 'pin' : 'ready', booting: false });
      return;
    }
    // লোকাল সেশন নেই → লগইন/সেটআপ
    if (usersExist === true) {
      set({ phase: 'login', booting: false });
    } else if (usersExist === false) {
      // সার্ভারে এখনো কোনো ইউজার নেই — অফলাইন হলে লোকাল ইউজার আছে কি না দেখি
      const localCount = await db.users.filter(u => !u.deleted).count();
      if (localCount > 0) set({ phase: 'offline-first-login', booting: false });
      else set({ phase: 'setup', booting: false });
    } else {
      // সার্ভার অজানা/অফলাইন — লোকাল ইউজার থাকলে অফলাইন লগইন
      const localCount = await db.users.filter(u => !u.deleted).count();
      if (localCount > 0) set({ phase: 'offline-first-login', booting: false });
      else set({ phase: 'login', bootError: 'সার্ভারে পৌঁছানো যায়নি — ইন্টারনেট দেখুন, নিচের 🌐 সার্ভার-প্যানেলে টেস্ট করুন', booting: false });
    }
  },

  // ---------- সার্ভার-স্টেট আবার চেক (নেটওয়ার্ক ফিরলে ইউজার ট্যাপ করবে) ----------
  recheck: async () => {
    set({ booting: true, phase: 'boot', bootError: null });
    await get().init();
  },

  // ---------- লগইন (অনলাইন প্রথম; না হলে অফলাইন যাচাই) ----------
  login: async (username, password) => {
    const key = username.trim().toLowerCase();
    if (!key || !password) return { ok: false, error: 'ইউজারনেম ও পাসওয়ার্ড দিন' };

    // ১) অনলাইন চেষ্টা
    try {
      const res = await fetchTimeout(apiUrl('/api/auth'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders(false) },
        body: JSON.stringify({ action: 'login', username: key, password }),
      }, 12_000);
      const j = (await res.json()) as {
        ok?: boolean; error?: string;
        user?: { id: string; name: string; username: string; phone?: string; role: Role; userToken: string; pinHash?: string; passwordHash?: string; lastLoginAt?: number | null; shopId?: string | null; warehouseId?: string | null };
      };
      if (res.ok && j.ok && j.user) {
        const s: SessionUser = {
          userId: j.user.id, userToken: j.user.userToken, name: j.user.name,
          username: j.user.username, role: j.user.role, pinHash: j.user.pinHash || '',
          shopId: j.user.shopId ?? null, warehouseId: j.user.warehouseId ?? null,
        };
        saveSession(s); setLocked(false);
        set({ user: s, phase: 'ready', serverUsersExist: true });
        // লগইন-রেসপন্সেই পাসওয়ার্ড/পিন-হ্যাশ আছে → সরাসরি Dexie-তে ক্যাশ
        // (আলাদা /api/sync কলের ওপর নির্ভরতা দূর — খারাপ নেটওয়ার্কেও
        // অফলাইন লগইনের সুবিধা নিশ্চিতভাবে জমে থাকে)
        await cacheLoginUser(j.user);
        await syncUserIntoDexie(j.user.id);
        await audit('login', 'User', j.user.id);
        return { ok: true };
      }
      if (res.status >= 400 && res.status < 500 && j.error) {
        return { ok: false, error: j.error }; // সার্ভার বলল: ভুল ক্রেডেনশিয়াল
      }
      // ৫xx/নেটওয়ার্ক — অফলাইন ফলব্যাকে যাই
    } catch { /* অফলাইন */ }

    // ২) অফলাইন: Dexie-র ইউজারদের bcrypt যাচাই
    try {
      const users = await db.users.filter(u => !u.deleted && u.isActive).toArray();
      const u = users.find(x => x.username.toLowerCase() === key || x.phone === key);
      if (!u) return { ok: false, error: 'ইউজার পাওয়া যায়নি — সার্ভারে পৌঁছানো যায়নি (নিচে 🌐 সার্ভার-টেস্ট করুন)' };
      // অন্য ডিভাইসের ইউজারের হ্যাশ সার্ভার '[hidden]' করে পাঠায় — এই ডিভাইসে অফলাইন লগইন সম্ভব নয়
      if (u.passwordHash === '[hidden]' || !u.passwordHash) {
        return { ok: false, error: 'এই ইউজার এই ডিভাইসে অনলাইনে একবার লগইন করেনি — ইন্টারনেট লাগবে' };
      }
      const ok = await bcrypt.compare(password, u.passwordHash);
      if (!ok) return { ok: false, error: 'পাসওয়ার্ড ভুল (অফলাইন যাচাই)' };
      if (!u.userToken || u.userToken === '[hidden]') {
        return { ok: false, error: 'এই ডিভাইসে এই ইউজারের টোকেন নেই — অনলাইনে একবার লগইন করুন' };
      }
      const s: SessionUser = {
        userId: u.id, userToken: u.userToken, name: u.name,
        username: u.username, role: u.role, pinHash: u.pinHash || '',
        shopId: u.shopId ?? null, warehouseId: u.warehouseId ?? null,
      };
      saveSession(s); setLocked(false);
      set({ user: s, phase: 'ready' });
      await audit('login_offline', 'User', u.id);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : 'লগইন ব্যর্থ' };
    }
  },

  // ---------- প্রথমবার সেটআপ (মালিক-অ্যাকাউন্ট) ----------
  setupAccount: async (name, username, password, phone, pin) => {
    try {
      const res = await fetchTimeout(apiUrl('/api/auth'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders(false) },
        body: JSON.stringify({ action: 'setup', name, username, password, phone, pin }),
      }, 20_000);
      const j = (await res.json()) as {
        ok?: boolean; error?: string;
        user?: { id: string; name: string; username: string; phone?: string; role: Role; userToken: string; pinHash?: string; passwordHash?: string; lastLoginAt?: number | null; shopId?: string | null; warehouseId?: string | null };
      };
      // ৪০৯ = অ্যাকাউন্ট আগেই তৈরি (সেটআপ-রেসপন্স নেটওয়ার্কে হারিয়ে গিয়েছিল) —
      // লগইন স্ক্রিনে নিয়ে যাই + স্পষ্ট নির্দেশ দিই, যাতে ইউজার সেটআপ-স্ক্রিনে আটকে না থাকে
      if (res.status === 409) {
        set({ phase: 'login', serverUsersExist: true, booting: false });
        return { ok: false, error: 'অ্যাকাউন্ট আগেই তৈরি হয়ে গেছে! এখন ইউজারনেম ও পাসওয়ার্ড দিয়ে লগইন করুন' };
      }
      if (!res.ok || !j.ok || !j.user) return { ok: false, error: j.error || 'সেটআপ ব্যর্থ' };

      const u = j.user;
      const s: SessionUser = {
        userId: u.id, userToken: u.userToken, name: u.name,
        username: u.username, role: u.role, pinHash: u.pinHash || '',
        shopId: u.shopId ?? null, warehouseId: u.warehouseId ?? null,
      };
      saveSession(s); setLocked(false);
      set({ user: s, phase: 'ready', serverUsersExist: true });
      await cacheLoginUser(u);
      await syncUserIntoDexie(u.id);
      await audit('setup', 'User', u.id);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : 'নেটওয়ার্ক ত্রুটি — ইন্টারনেট লাগবে সেটআপে (নিচে 🌐 সার্ভার-টেস্ট করুন)' };
    }
  },

  // ---------- PIN আনলক ----------
  unlockPin: async (pin) => {
    const s = get().user || loadSession();
    if (!s) return { ok: false, error: 'সেশন নেই — আবার লগইন করুন' };
    if (!s.pinHash) return { ok: false, error: 'পিন সেট করা নেই — পাসওয়ার্ড দিয়ে লগইন করুন' };
    const ok = await bcrypt.compare(pin, s.pinHash);
    if (!ok) return { ok: false, error: 'ভুল পিন!' };
    setLocked(false);
    set({ phase: 'ready' });
    return { ok: true };
  },

  // ---------- লগআউট / লক ----------
  logout: async () => {
    const s = get().user;
    if (s) {
      await audit('logout', 'User', s.userId);
      try {
        await fetch(apiUrl('/api/auth'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders(true) },
          body: JSON.stringify({ action: 'logout' }),
        });
      } catch { /* অফলাইন — ঠিক আছে */ }
    }
    saveSession(null); setLocked(false);
    set({ user: null, phase: 'login' });
  },

  lock: () => {
    if (!get().user) return;
    setLocked(true);
    set({ phase: 'pin' });
  },
}));

/** লগইন/সেটআপ-রেসপন্স থেকে সরাসরি ইউজার-রেকর্ড Dexie-তে লেখা
 *  (অফলাইন লগইনের ভিত্তি — রেসপন্সেই passwordHash/pinHash/userToken থাকে,
 *  আর আলাদা /api/sync কল ব্যর্থ হলেও এ ক্যাশ নিশ্চিত)।
 *  নিয়ম (syncUserIntoDexie-র মতো LWW): লোকালে ডার্টি (synced:0) রেকর্ড
 *  থাকলে ওভাররাইট নয়; synced:1 দিয়ে রাখা হয় — pending-push বাগ এড়াতে। */
async function cacheLoginUser(u: {
  id: string; name: string; username: string; phone?: string; role: Role;
  userToken: string; passwordHash?: string; pinHash?: string;
  shopId?: string | null; warehouseId?: string | null; lastLoginAt?: number | null;
}): Promise<void> {
  try {
    const local = await db.users.get(u.id);
    if (local && local.synced === 0) return; // লোকাল পরিবর্তন এখনো push হয়নি — রেখে দাও
    await db.users.put({
      id: u.id,
      name: u.name,
      username: u.username,
      phone: u.phone || local?.phone || '',
      passwordHash: u.passwordHash || local?.passwordHash || '',
      pinHash: u.pinHash || local?.pinHash || '',
      role: u.role,
      userToken: u.userToken,
      shopId: u.shopId ?? null,
      warehouseId: u.warehouseId ?? null,
      isActive: true,
      lastLoginAt: u.lastLoginAt ?? Date.now(),
      createdAt: local?.createdAt || new Date().toISOString(),
      synced: 1, updatedAt: Date.now(), deleted: 0,
    });
  } catch { /* ক্যাশ-ফেল লগইন ফ্লো ভাঙবে না */ }
}

/** লগইনের পর ইউজার-রেকর্ড Dexie-তে আনা নিশ্চিত (পরের অফলাইন লগইনের জন্য)
 *  নিয়ম (mergeServer-এর মতো LWW): লোকালে ডার্টি (synced:0) রেকর্ড থাকলে
 *  সেটি ওভাররাইট হয় না — নইলে অফলাইন পাসওয়ার্ড-রিসেট চুপচাপ হারাত।
 *  synced:1 দিয়ে রাখা হয় — চিরকাল "pending push" বাগ এড়াতে। */
async function syncUserIntoDexie(userId: string): Promise<void> {
  try {
    const res = await fetchTimeout(apiUrl('/api/sync'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders(true) },
      body: JSON.stringify({ deviceId: await getDeviceId(), since: 0 }),
    }, 15_000);
    const j = (await res.json()) as { ok?: boolean; data?: { users?: UserRec[] } };
    if (j.ok && j.data?.users) {
      const users = j.data.users.filter(u => !u.deleted);
      for (const u of users) {
        const local = await db.users.get(u.id);
        if (local && local.synced === 0) continue; // লোকাল পরিবর্তন এখনো push হয়নি — রেখে দাও
        await db.users.put({ ...u, synced: 1, deleted: 0 });
      }
      const me = users.find(u => u.id === userId);
      const s = loadSession();
      if (s && me?.userToken && me.userToken !== '[hidden]') { s.userToken = me.userToken; saveSession(s); }
    }
  } catch { /* অফলাইন — পরের সিঙ্কে আসবে */ }
}

// ---------- ক্লায়েন্ট অডিট হেল্পার ----------
/** গুরুত্বপূর্ণ mutation-এ কল করুন — লোকাল Dexie-তে জমে, পরে সার্ভারে append-only পুশ হয় */
export async function audit(
  action: string,
  entity: string,
  entityId?: string | null,
  extra?: { before?: unknown; after?: unknown; shopId?: string | null }
): Promise<void> {
  try {
    const s = useAuthStore.getState().user;
    const deviceId = await getDeviceId().catch(() => 'unknown');
    const rec: import('./types').AuditRec = dirty({
      id: genId(),
      userId: s?.userId ?? null,
      userName: s?.name ?? 'অজানা ইউজার',
      action: action.slice(0, 40),
      entity: entity.slice(0, 40),
      entityId: entityId ?? null,
      beforeJson: extra?.before === undefined ? null : JSON.stringify(extra.before).slice(0, 4000),
      afterJson: extra?.after === undefined ? null : JSON.stringify(extra.after).slice(0, 4000),
      shopId: extra?.shopId ?? null,
      deviceId,
      at: Date.now(),
      synced: 0, updatedAt: Date.now(), deleted: 0,
    });
    await db.auditLogs.put(rec);
  } catch { /* অডিট-ফেল মূল ফ্লো ভাঙবে না */ }
}
