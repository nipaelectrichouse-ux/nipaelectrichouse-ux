// ============================================================
// 🔄 অটোমেটিক ব্যাকগ্রাউন্ড সিঙ্ক ইঞ্জিন (Auto-Sync Manager) v4
// ============================================================
// ট্রিগার: window 'online' ইভেন্ট + প্রতি ৩০ সেকেন্ড পোলিং + ম্যানুয়াল
// ফ্লো (অনলাইন হলে):
//   ১. pendingImages (ছবি Blob) → /api/upload → ImgBB URL
//   ২. synced:false রেকর্ড → POST /api/sync → TiDB MySQL আপডেট
//      — এখন ১৩টা টেবিল: ৫টি পুরনো + users + auditLogs (append-only)
//        + ফেজ ২: shops, warehouses, stockLevels, stockMovements,
//        stockTransfers, stockAdjusts
//   ৩. সার্ভারের নতুন ডাটা পুল করে IndexedDB-তে মার্জ (LWW)
//      — users সহ (অফলাইন লগইনের জন্য); auditLogs কখনো pull হয় না
//      — মুভমেন্ট-পুলের পরে StockLevel.qty মুভমেন্ট-লেজার থেকে
//        পুনর্গণনা (recomputeLevelsFor) — সত্যের উৎস লেজার
// v4 (ফেজ ২):
//   • স্টক-টেবিল পুশ/পুল + পুনর্গণনা-হুক
// v3 (ফেজ ০/১):
//   • প্রতিটি কলে ডিভাইস+ইউজার অথ-হেডার — 401/429 স্পষ্ট বার্তা
//   • auditLogs পুশ সফল হলে লোকাল রো মুছে ফেলে (সার্ভারে append-only থাকে)
//   • ডেল্টা-পুল: `since` = শেষ সার্ভার-টাইম → শুধু নতুন পরিবর্তন আসে
// ============================================================
import { create } from 'zustand';
import { db } from './db';
import { getDeviceId } from './bootstrap';
import { apiUrl } from '@/lib/api';
import { authHeaders, useAuthStore } from '@/lib/authClient';
import { recomputeLevelsFor } from '@/lib/stock';
import { transferSyncAllowed } from '@/lib/transferStates';
import type { SyncResponse } from '@/lib/types';

export type SyncState = 'offline' | 'idle' | 'syncing' | 'synced' | 'error';

const SERVER_TIME_KEY = 'shop_sync_server_time';

function loadServerTime(): number {
  try { return Number(localStorage.getItem(SERVER_TIME_KEY) || 0) || 0; } catch { return 0; }
}
function saveServerTime(t: number): void {
  try { localStorage.setItem(SERVER_TIME_KEY, String(t)); } catch { /* quota */ }
}

interface SyncStore {
  state: SyncState;
  online: boolean;
  pendingCount: number;
  pendingByTable: Record<string, number>;
  lastSyncAt: number | null;
  lastError: string | null;
  authRequired: boolean;
  set: (partial: Partial<Omit<SyncStore, 'set' | 'refreshPending'>>) => void;
  refreshPending: () => Promise<void>;
}

export const useSyncStore = create<SyncStore>((set) => ({
  state: 'idle',
  online: true,
  pendingCount: 0,
  pendingByTable: {},
  lastSyncAt: null,
  lastError: null,
  authRequired: false,
  set: (partial) => set(partial),
  refreshPending: async () => {
    try {
      const [c1, c2, c3, c4, c5, c6, c7, img, s1, s2, s3, s4, s5, s6] = await Promise.all([
        db.categories.filter(r => !r.synced).count(),
        db.items.filter(r => !r.synced).count(),
        db.customers.filter(r => !r.synced).count(),
        db.dues.filter(r => !r.synced).count(),
        db.returns.filter(r => !r.synced).count(),
        db.users.filter(r => !r.synced).count(),
        db.auditLogs.filter(r => !r.synced).count(),
        db.pendingImages.filter(r => !r.imageSynced).count(),
        db.shops.filter(r => !r.synced).count(),
        db.warehouses.filter(r => !r.synced).count(),
        db.stockLevels.filter(r => !r.synced).count(),
        db.stockMovements.filter(r => !r.synced).count(),
        db.stockTransfers.filter(r => !r.synced).count(),
        db.stockAdjusts.filter(r => !r.synced).count(),
      ]);
      set({
        pendingCount: c1 + c2 + c3 + c4 + c5 + c6 + c7 + img + s1 + s2 + s3 + s4 + s5 + s6,
        pendingByTable: {
          categories: c1, items: c2, customers: c3, dues: c4, returns: c5, users: c6,
          auditLogs: c7, images: img,
          shops: s1, warehouses: s2, stockLevels: s3, stockMovements: s4, stockTransfers: s5, stockAdjusts: s6,
        },
      });
    } catch { /* ignore */ }
  },
}));

let started = false;
let busy = false;

function isOnline(): boolean {
  return typeof navigator !== 'undefined' ? navigator.onLine !== false : true;
}

export function startSyncEngine(): () => void {
  if (started || typeof window === 'undefined') return () => {};
  started = true;

  const onOnline = () => { useSyncStore.getState().set({ online: true }); syncNow('online'); };
  const onOffline = () => { useSyncStore.getState().set({ online: false, state: 'offline' }); };

  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);

  const interval = window.setInterval(() => { if (isOnline()) syncNow('interval'); }, 30_000);
  const onVisible = () => { if (document.visibilityState === 'visible' && isOnline()) syncNow('visible'); };
  document.addEventListener('visibilitychange', onVisible);

  // Capacitor Network plugin (Android APK-তে নেটিভ নেটওয়ার্ক স্ট্যাটাস)
  let capCleanup: (() => void) | undefined;
  (async () => {
    try {
      const Capacitor = (await import('@capacitor/core' as string)).Capacitor as { isNativePlatform?: () => boolean };
      if (Capacitor?.isNativePlatform?.()) {
        const { Network } = await import('@capacitor/network' as string) as unknown as {
          Network: {
            addListener: (ev: string, cb: (s: { connected: boolean }) => void) => Promise<{ remove: () => void }>;
            getStatus: () => Promise<{ connected: boolean }>;
          };
        };
        const st = await Network.getStatus();
        useSyncStore.getState().set({ online: st.connected });
        const sub = await Network.addListener('networkStatusChange', (s) => {
          useSyncStore.getState().set({ online: s.connected });
          if (s.connected) syncNow('capacitor-network');
        });
        capCleanup = () => { sub.remove(); };
      }
    } catch { /* ওয়েব ব্রাউজার — কিছু করার নেই */ }
  })();

  // শুরুতেই একবার সিঙ্ক + pending গণনা
  useSyncStore.getState().set({ online: isOnline(), state: isOnline() ? 'idle' : 'offline' });
  useSyncStore.getState().refreshPending();
  if (isOnline()) syncNow('startup');

  return () => {
    started = false;
    window.removeEventListener('online', onOnline);
    window.removeEventListener('offline', onOffline);
    document.removeEventListener('visibilitychange', onVisible);
    window.clearInterval(interval);
    capCleanup?.();
  };
}

// ---------- মূল সিঙ্ক ফাংশন ----------
export async function syncNow(reason: string = 'manual'): Promise<void> {
  if (busy) return;
  // লগইন-স্ক্রিনে (সেশন নেই) সিঙ্ক-চেষ্টা বন্ধ — নাইলে সার্ভার-এ ৪০১ আসে আর
  // লগইন-স্ক্রিনেই ভুয়া "Sync Error" ব্যাজ দেখায় (নেটওয়ার্ক ঠিক থাকলেও)।
  // লগইন সফল হলে ইঞ্জিন নিজেই পরের সাইকেলে সব পুশ-পুল করে।
  if (!useAuthStore.getState().user) {
    useSyncStore.getState().set({ state: isOnline() ? 'idle' : 'offline' });
    return;
  }
  if (!isOnline()) {
    useSyncStore.getState().set({ state: 'offline' });
    return;
  }
  busy = true;
  const store = useSyncStore.getState();
  store.set({ state: 'syncing', lastError: null });
  try {
    // ১) অফলাইনে জমা থাকা ছবিগুলো আগে ImgBB-তে আপলোড
    await pushPendingImages();

    // ২) synced:false রেকর্ড TiDB-তে push + সার্ভার স্টেট pull
    const ok = await pushAndPull();

    if (ok) {
      useSyncStore.getState().set({ state: 'synced', lastSyncAt: Date.now(), authRequired: false });
    } else {
      const cur = useSyncStore.getState();
      if (!cur.lastError) cur.set({ lastError: 'সার্ভার সিঙ্ক ব্যর্থ — নেটওয়ার্ক/সার্ভার চেক করুন' });
      cur.set({ state: 'error' });
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    useSyncStore.getState().set({ state: 'error', lastError: msg });
  } finally {
    busy = false;
    void useSyncStore.getState().refreshPending();
    void reason;
  }
}

// ---------- ছবি আপলোড (ImgBB) — অথ-হেডারসহ ----------
async function pushPendingImages(): Promise<void> {
  const pendings = await db.pendingImages.filter(p => !p.imageSynced).toArray();
  for (const p of pendings) {
    try {
      const fd = new FormData();
      fd.append('image', p.blob, `item_${p.id}.jpg`);
      fd.append('itemId', p.itemId);
      const res = await fetch(apiUrl('/api/upload'), { method: 'POST', body: fd, headers: authHeaders() });
      if (!res.ok) continue; // পরের সাইকেলে আবার চেষ্টা হবে
      const json = (await res.json()) as { ok?: boolean; url?: string };
      if (!json.ok || !json.url) continue;

      // আইটেমে হোস্টেড URL বসাও + ডার্টি মার্ক
      await db.transaction('rw', db.items, db.pendingImages, async () => {
        const item = await db.items.get(p.itemId);
        if (item && item.imagePath === `pending-img:${p.id}`) {
          item.imagePath = json.url as string;
          item.synced = 0;
          item.updatedAt = Date.now();
          await db.items.put(item);
        }
        await db.pendingImages.delete(p.id); // লোকাল Blob মুছে ফেলা হলো
      });
    } catch { /* অফলাইন থাকলে পরে আবার */ }
  }
}

// ---------- Push + Pull (users + auditLogs + ফেজ ২ স্টক-টেবিল সহ) ----------
async function pushAndPull(): Promise<boolean> {
  const deviceId = await getDeviceId();
  const [categories, items, customers, dues, returns, users, auditLogs,
         shops, warehouses, stockLevels, stockMovements, stockTransfers, stockAdjusts] = await Promise.all([
    db.categories.filter(r => !r.synced).toArray(),
    db.items.filter(r => !r.synced).toArray(),
    db.customers.filter(r => !r.synced).toArray(),
    db.dues.filter(r => !r.synced).toArray(),
    db.returns.filter(r => !r.synced).toArray(),
    db.users.filter(r => !r.synced).toArray(),
    db.auditLogs.filter(r => !r.synced).toArray(),
    db.shops.filter(r => !r.synced).toArray(),
    db.warehouses.filter(r => !r.synced).toArray(),
    db.stockLevels.filter(r => !r.synced).toArray(),
    db.stockMovements.filter(r => !r.synced).toArray(),
    db.stockTransfers.filter(r => !r.synced).toArray(),
    db.stockAdjusts.filter(r => !r.synced).toArray(),
  ]);

  const headers: Record<string, string> = { 'Content-Type': 'application/json', ...authHeaders() };
  headers['X-Device-Id'] = deviceId; // syncMeta-র আসল id-ই প্রাধান্য পায় (ক্যাশ হলেও)

  const res = await fetch(apiUrl('/api/sync'), {
    method: 'POST',
    headers,
    body: JSON.stringify({
      deviceId,
      since: loadServerTime(),
      changes: { categories, items, customers, dues, returns, users, auditLogs,
                 shops, warehouses, stockLevels, stockMovements, stockTransfers, stockAdjusts },
    }),
  });
  if (!res.ok) {
    let msg = `সার্ভার উত্তর ${res.status} (HTTP ${res.status})`;
    if (res.status === 401) {
      msg = 'অনুমোদন প্রয়োজন — বেরিয়ে গিয়ে আবার লগইন করুন / Auth required';
      useSyncStore.getState().set({ authRequired: true });
    } else if (res.status === 429) {
      msg = 'অনেক বেশি রিকোয়েস্ট — এক মিনিট পরে আবার / Too many requests';
    }
    useSyncStore.getState().set({ lastError: msg });
    return false;
  }
  const json = (await res.json()) as SyncResponse;
  if (!json.ok) {
    useSyncStore.getState().set({ lastError: json.error || 'সার্ভার এরর' });
    if (json.code === 'AUTH') useSyncStore.getState().set({ authRequired: true });
    return false;
  }
  if (json.serverTime) saveServerTime(json.serverTime);

  // পুশ সফল → লোকাল রেকর্ড synced:true
  // ফেজ ২-নিয়ম ১: টেবিলে বাদ-পড়া রো থাকলে (applied < pushed) সেই টেবিলের কিছুইই মার্ক হয় না —
  // INSERT IGNORE আইডেম্পোটেন্ট বলে পরের সাইকেলে পুরো সেট নিরাপদে আবার যাবে।
  // ⚠️ applied[key]=0 মানে "সব রো বাদ-পড়া" — সত্যিকার শূন্য-গণনা, falsy-চেক নয়!
  const applied = json.applied as Record<string, number> | undefined;
  const allApplied = (key: string, pushed: unknown[]): boolean => {
    const n = applied?.[key];
    if (n === undefined) return true; // সার্ভার গণনা জানায়নি → পুরনো ফরম্যাট; বিশ্যাস করুন
    return n >= (Array.isArray(pushed) ? pushed.length : 0);
  };
  await Promise.all([
    markSynced(db.categories, categories),
    markSynced(db.items, items),
    markSynced(db.customers, customers),
    markSynced(db.dues, dues),
    markSynced(db.returns, returns),
    markSynced(db.users, users),
    allApplied('shops', shops) ? markSynced(db.shops, shops) : null,
    allApplied('warehouses', warehouses) ? markSynced(db.warehouses, warehouses) : null,
    allApplied('stockLevels', stockLevels) ? markSynced(db.stockLevels, stockLevels) : null,
    allApplied('stockMovements', stockMovements) ? markSynced(db.stockMovements, stockMovements) : null,
    allApplied('stockTransfers', stockTransfers) ? markSynced(db.stockTransfers, stockTransfers) : null,
    allApplied('stockAdjusts', stockAdjusts) ? markSynced(db.stockAdjusts, stockAdjusts) : null,
  ]);

  // auditLogs: append-only — সার্ভারে গেলে লোকাল থেকে সরে যায় (ফোনে জমে বাড়ে না)
  const pushedAuditIds = auditLogs.map(r => r.id);
  if (pushedAuditIds.length > 0) {
    await db.auditLogs.bulkDelete(pushedAuditIds);
  }

  // পুল মার্জ — সার্ভারের নতুন আপডেট ফোনে আনা
  if (json.data) {
    await mergeServer('categories', json.data.categories as unknown as ServerRec[]);
    await mergeServer('items', json.data.items as unknown as ServerRec[]);
    await mergeServer('customers', json.data.customers as unknown as ServerRec[]);
    await mergeServer('dues', json.data.dues as unknown as ServerRec[]);
    await mergeServer('returns', json.data.returns as unknown as ServerRec[]);
    await mergeServer('users', json.data.users as unknown as ServerRec[]);
    // ফেজ ২ — স্টক
    const touched = await mergeMovements(json.data.stockMovements as unknown as ServerRec[]);
    await mergeServer('shops', json.data.shops as unknown as ServerRec[]);
    await mergeServer('warehouses', json.data.warehouses as unknown as ServerRec[]);
    await mergeServer('stockLevels', json.data.stockLevels as unknown as ServerRec[]);
    await mergeServer('stockTransfers', json.data.stockTransfers as unknown as ServerRec[]);
    await mergeServer('stockAdjusts', json.data.stockAdjusts as unknown as ServerRec[]);
    // মুভমেন্ট-লেজারই সত্য — স্পর্শিত আইটেম×লোকেশনের qty পুনর্গণনা
    await recomputeLevelsFor(touched);
  }

  return true;
}

type ServerRec = { id: string; updatedAt: number; deleted: boolean } & Record<string, unknown>;

async function markSynced<T extends { id: string; synced: 0 | 1; deleted: 0 | 1; updatedAt: number }>(
  table: { get: (id: string) => Promise<T | undefined>; put: (rec: T) => Promise<unknown>; delete: (id: string) => Promise<unknown> },
  pushed: T[]
): Promise<void> {
  for (const rec of pushed) {
    const cur = await table.get(rec.id);
    if (!cur) continue;
    if (cur.deleted) { await table.delete(rec.id); continue; } // tombstone → হার্ড ডিলিট
    // ইন-ফ্লাইট-এডিট রক্ষা: পুশ-চলাকালীন নতুন এডিট এসেছে (updatedAt বদলেছে) —
    // সেটি synced হিসেবে মার্ক নয় — পরের সাইকেলে আসল সংস্করণ যাবে
    if (!cur.synced && cur.updatedAt === rec.updatedAt) { cur.synced = 1; await table.put(cur); }
  }
}

/** সার্ভার স্টেট মার্জ: LWW — লোকাল ডার্টি না হলে সার্ভারের নতুন ভার্সন নেওয়া হয়।
 *  ট্রান্সফার-টেবিলে অতিরিক্ত স্টেট-মেশিন রক্ষা: সার্ভারের স্ট্যাটাস লোকালের চেয়ে
 *  পিছিয়ে থাকলে (অবৈধ রিগ্রেশন, যেমন received ← in_transit) সেই রো নেওয়া হয় না। */
async function mergeServer(tableKey: 'categories' | 'items' | 'customers' | 'dues' | 'returns' | 'users' | 'shops' | 'warehouses' | 'stockLevels' | 'stockTransfers' | 'stockAdjusts', serverRecs: ServerRec[]): Promise<void> {
  const table = db[tableKey] as unknown as {
    get: (id: string) => Promise<(Record<string, unknown> & { synced?: number; updatedAt?: number; deleted?: number }) | undefined>;
    put: (rec: unknown) => Promise<unknown>;
    delete: (id: string) => Promise<unknown>;
  };
  for (const sr of serverRecs) {
    const local = await table.get(sr.id);
    if (!local) {
      if (!sr.deleted) await table.put({ ...sr, synced: 1, deleted: 0, updatedAt: sr.updatedAt });
      continue;
    }
    if (sr.deleted) { await table.delete(sr.id); continue; }
    if ((local.synced ?? 1) === 0) continue; // লোকাল পরিবর্তন এখনো push হয়নি — রেখে দাও
    // ট্রান্সফার স্টেট-রিগ্রেশন রক্ষা: সার্ভারের স্ট্যাটাস লোকাল থেকে বৈধভাবে এগোনো
    // (কম্প্যাক্টেড একাধিক-ধাপও মঞ্জুর) না হলে সেই রো নেওয়া নয় (ম্যাপ: lib/transferStates.ts)
    if (tableKey === 'stockTransfers' && local.status !== undefined && sr.status !== undefined) {
      const ls = String(local.status);
      const ss = String(sr.status);
      if (!transferSyncAllowed(ls, ss)) continue;
    }
    if ((local.updatedAt ?? 0) < sr.updatedAt) {
      await table.put({ ...sr, synced: 1, deleted: 0, updatedAt: sr.updatedAt });
    }
  }
}

/** মুভমেন্ট-মার্জ — লেজার append-only: লোকালে নেই এমন রো বসে; আছে তো অক্ষত।
 *  রিটার্ন = যেসব আইটেম×লোকেশন স্পর্শ হলো (পুনর্গণনার জন্য)। */
async function mergeMovements(serverRecs: ServerRec[]): Promise<{ itemId: string; loc: { type: 'shop' | 'warehouse'; id: string } }[]> {
  const table = db.stockMovements as unknown as {
    get: (id: string) => Promise<(Record<string, unknown> & { synced?: number; updatedAt?: number }) | undefined>;
    put: (rec: unknown) => Promise<unknown>;
    delete: (id: string) => Promise<unknown>;
  };
  const touched: { itemId: string; loc: { type: 'shop' | 'warehouse'; id: string } }[] = [];
  for (const sr of serverRecs) {
    const local = await table.get(sr.id);
    if (!local) {
      if (!sr.deleted) {
        await table.put({ ...sr, synced: 1, deleted: 0, updatedAt: sr.updatedAt });
        const locType = String(sr.locationType || 'shop') as 'shop' | 'warehouse';
        touched.push({ itemId: String(sr.itemId || ''), loc: { type: locType, id: String(sr.locationId || '') } });
      }
      continue;
    }
    // লোকালে আছে — একই রো-এর সার্ভার-ইকো; লেজার-রো অপরিবর্তিত থাকে
    if (!sr.deleted && (local.synced ?? 1) === 1 && (local.updatedAt ?? 0) < sr.updatedAt) {
      await table.put({ ...sr, synced: 1, deleted: 0, updatedAt: sr.updatedAt });
    }
  }
  // নিজের-ই পুশ-ইকোতেও কী-টাচ হতে পারে — নিরাপদ: ইউনিক কী-র সেট
  return touched.filter((t, i, arr) =>
    i === arr.findIndex(x => x.itemId === t.itemId && x.loc.type === t.loc.type && x.loc.id === t.loc.id));
}

// ---------- মেরামত: ফুল রি-সিঙ্ক ----------
// সব লোকাল রেকর্ড ডার্টি করে (updatedAt = এখন) সার্ভারে আবার পাঠায় —
// সার্ভারের ভাঙা/পুরনো ডাটা (যেমন ১৯৭০-এর তারিখ) ঠিক হয়ে যায়।
// নোট: users টেবিল রি-সিঙ্কে যায় না (টোকেন/পাসওয়ার্ড-হ্যাশ ওভাররাইট ঝুঁকি এড়াতে)
export async function forceFullResync(): Promise<void> {
  const now = Date.now();
  const bump = (rows: { synced: 0 | 1 }[]) => rows.map(r => ({ ...r, synced: 0 as const, updatedAt: now }));
  const tables = [db.categories, db.items, db.customers, db.dues, db.returns] as unknown as {
    filter: (p: (r: { deleted: 0 | 1 }) => boolean) => { toArray: () => Promise<{ synced: 0 | 1 }[]> };
    bulkPut: (rows: unknown[]) => Promise<unknown>;
  }[];
  await db.transaction('rw', [db.categories, db.items, db.customers, db.dues, db.returns], async () => {
    for (const t of tables) {
      const rows = await t.filter(r => !r.deleted).toArray();
      await t.bulkPut(bump(rows));
    }
  });
  saveServerTime(0); // পরের পুল ফুল হবে — নতুন (ঠিক) ডাটাই সার্ভারে থাকবে
  await useSyncStore.getState().refreshPending();
  await syncNow('full-resync');
}
