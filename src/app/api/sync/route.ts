// ============================================================
// POST /api/sync — অটো-সিঙ্ক হার্ট (v5 — ফেজ ০/১/২)
// ১. প্রতি রিকোয়েস্টে ডিভাইস+ইউজার টোকেন যাচাই (ফেজ ০)
// ২. বাল্ক SQL আপসার্ট (LWW) — ১৩টা টেবিল: ৫টা পুরনো + users + auditLogs
//    + ফেজ ২: shops, warehouses, stockLevels, stockMovements (append-only),
//    stockTransfers, stockAdjusts
// ৩. ডেল্টা পুল (`since`) — সব টেবিল; auditLogs কখনো pull হয় না
// ৪. ফেজ ২: স্টক-পুশ লোকেশন-স্কোপিং গার্ড (ম্যানেজার+ ছাড়া শুধু নিজের
//    দোকান/গুদামের রো পাঠানো যায়)
// ============================================================
import { db as prisma } from '@/lib/db';
import { AuthError, guard, json, preflight } from '@/lib/server/auth';
import { can } from '@/lib/permissions';
import { transferSyncAllowed } from '@/lib/transferStates';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

type Rec = Record<string, unknown> & { id: string; deleted?: boolean };

interface SyncBody {
  deviceId?: string;
  since?: number;
  changes?: {
    categories?: Rec[];
    items?: Rec[];
    customers?: Rec[];
    dues?: Rec[];
    returns?: Rec[];
    users?: Rec[];
    auditLogs?: Rec[];
    // ফেজ ২ — স্টক
    shops?: Rec[];
    warehouses?: Rec[];
    stockLevels?: Rec[];
    stockMovements?: Rec[];
    stockTransfers?: Rec[];
    stockAdjusts?: Rec[];
  };
}

/**
 * সুরক্ষা-গার্ড (ফেজ ১): `users` push করা ক্লায়েন্ট-রেকর্ড বিপজ্জনক —
 * নাহলে যেকোনো লগইন-কৃত ডিভাইস নিজের রোল super_admin বানিয়ে push করতে পারত!
 * নিয়ম:
 *  • pusher-এর 'users.manage' (super_admin) থাকলে সব user-push বৈধ
 *  • না হলে শুধু নিজের (pusher-এর id-ম্যাচ) রেকর্ড — এবং তাতে
 *    role/username/isActive/userToken অপরিবর্তিত থাকতে হবে (শুধু
 *    নাম/ফোন/পাসওয়ার্ড-হ্যাশ/পিন বদলাতে পারবে)
 */
async function guardUsersPush(pushUsers: Rec[], ctx: { user: { id: string; role: string } | null }): Promise<void> {
  if (!pushUsers || pushUsers.length === 0) return;
  if (ctx.user && can(ctx.user.role, 'users.manage')) return; // মালিক/সুপার-অ্যাডমিন — সব ঠিক

  if (!ctx.user) {
    // বুটস্ট্র্যাপ-জানালায় (কোনো ইউজার-রো-ই নেই — সফট-ডিলিটেডসহ) আগত
    // user-push হলো প্রথম সেটআপ — অনুমোদিত
    const total = await prisma.user.count();
    if (total === 0) return;
    throw new AuthError('ইউজার ডাটা পাঠানোর অনুমতি নেই / Not allowed to push users', 403, 'USER_PUSH');
  }

  // স্টাফ — শুধু নিজের রেকর্ড, নিরাপদ ফিল্ডগুলোই
  for (const r of pushUsers) {
    if (r.id !== ctx.user.id) {
      throw new AuthError('অন্য ইউজারের রেকর্ড পাঠানো যায় না / Cannot push other users', 403, 'USER_PUSH');
    }
    const existing = await prisma.user.findUnique({ where: { id: r.id } });
    if (!existing) {
      throw new AuthError('নতুন ইউজার তৈরির অনুমতি নেই / Cannot create users', 403, 'USER_PUSH');
    }
    const same = (a: unknown, b: unknown) => String(a ?? '') === String(b ?? '');
    if (
      !same(r.role, existing.role) ||
      !same(r.username, existing.username) ||
      !same(r.userToken, existing.userToken) ||
      !same(r.isActive ?? true, existing.isActive) ||
      !same(r.deleted ?? false, existing.deletedAt !== null) // নিজের অ্যাকাউন্ট সেলফ-ডিলিট নয়
    ) {
      throw new AuthError('নিজের রোল/অ্যাকাউন্ট-স্ট্যাটাস বদলানো যায় না / Cannot self-escalate', 403, 'USER_PUSH');
    }
  }
}

/**
 * ফেজ ২: স্টক-পুশ স্যানিটাইজার — অ-অনুমোদিত রো বাদ দিয়ে রিপোর্ট করে (403 থ্রো নয়)।
 * কেন বাদ-দেওয়া (থ্রো নয়): শেয়ার্ড ডিভাইসে ম্যানেজারের পেন্ডিং রো বা লোকেশন-ভুল থাকলে
 * পুরো রিকোয়েস্ট (১৩ টেবিলের সব!) ফেল হতো — বিক্রির ডাটাও আটকে যেত। বাদ-দেওয়া রো-গুলো
 * ক্লায়েন্টে পেন্ডিং থাকে — অ্যাডমিন অ্যাসাইনমেন্ট ঠিক করলেই পরের সাইকেলে চলে যায়।
 * নিয়মগুলো (সার্ভার-সাইড এনফোর্সড):
 *  • দোকান/গুদাম সংজ্ঞা বদলাতে পারে শুধু মালিক (settings.manage)
 *  • মুভমেন্ট-কাইন্ড: স্টাফ শুধু sale_out/return_in/transfer_out/transfer_in;
 *    purchase_in/adjust_in/adjust_out/damage_out = ম্যানেজার+ (stock.adjust.approve)
 *  • গণনা-নিষ্পত্তি (status != pending) = ম্যানেজার+
 *  • লোকেশন-স্কোপ: স্টাফ নিজের দোকান/গুদাম (বা লোকেশন-বিহীন হলে ডিফল্ট শপ-মেইন/হোয়্যার-মেইন);
 *    ম্যানেজার+ যে-কোনো লোকেশন
 *  • ট্রান্সফার-স্ট্যাটাস রিগ্রেশন রো বাদ (state-machine সঠিক ট্রানজিশন ছাড়া)
 *  • বাতিল ট্রান্সফারের মুভমেন্ট বাদ (ভাঙা চালান লেজারে ঢুকতে দেওয়া নয়)
 */
const STAFF_MOVEMENT_KINDS = new Set(['sale_out', 'return_in', 'transfer_out', 'transfer_in']);

interface StockSanitized {
  movements: Rec[];
  levels: Rec[];
  transfers: Rec[];
  adjusts: Rec[];
  shops: Rec[];
  warehouses: Rec[];
  rejected: { movements: number; levels: number; transfers: number; adjusts: number; locations: number };
}

async function sanitizeStockPush(
  body: SyncBody,
  ctx: { user: { id: string; role: string; shopId: string | null; warehouseId: string | null } | null }
): Promise<StockSanitized> {
  const ch = body.changes || {};
  const user = ctx.user;
  const isManagerPlus = user ? can(user.role, 'stock.adjust.approve') : false;
  const myLocs: string[] = [];
  if (user?.shopId) myLocs.push(`shop:${user.shopId}`);
  if (user?.warehouseId) myLocs.push(`warehouse:${user.warehouseId}`);
  // লোকেশন-বিহীন ইউজার → ক্লায়েন্ট-ফলব্যাক ডিফল্ট লোকেশনে সীমাবদ্ধ (সিঙ্ক যেন পুরো ব্লক না হয়)
  const scopeLocs = myLocs.length > 0 ? myLocs : ['shop:shop_main', 'warehouse:wh_main'];

  const locOf = (t: unknown, i: unknown): string => `${String(t || '')}:${String(i || '')}`;

  const movements = (ch.stockMovements || []) as Rec[];
  const levels = (ch.stockLevels || []) as Rec[];
  const transfersIn = (ch.stockTransfers || []) as Rec[];
  const adjusts = (ch.stockAdjusts || []) as Rec[];
  const shopsIn = (ch.shops || []) as Rec[];
  const warehousesIn = (ch.warehouses || []) as Rec[];

  const rejected = { movements: 0, levels: 0, transfers: 0, adjusts: 0, locations: 0 };

  // ---- ১) দোকান/গুদাম: শুধু মালিক ----
  const canManageLocations = !!(user && can(user.role, 'settings.manage'));
  const shops = shopsIn.filter(() => canManageLocations);
  const warehouses = warehousesIn.filter(() => canManageLocations);
  rejected.locations += (shopsIn.length - shops.length) + (warehousesIn.length - warehouses.length);

  // ---- ২) ট্রান্সফার: স্টেট-মেশিন-সঠিক ট্রানজিশন + স্কোপ (ম্যাপ: lib/transferStates.ts) ----
  let transfers = transfersIn;
  {
    const ids = transfers.map(t => String(t.id)).filter(Boolean);
    const serverRows = ids.length > 0
      ? await prisma.stockTransfer.findMany({ where: { id: { in: ids } }, select: { id: true, status: true } })
      : [];
    const serverStatus = new Map(serverRows.map(r => [r.id, r.status]));
    transfers = transfers.filter(t => {
      const cur = serverStatus.get(String(t.id));
      if (!isManagerPlus) {
        const from = locOf(t.fromType, t.fromId);
        const to = locOf(t.toType, t.toId);
        if (!scopeLocs.includes(from) && !scopeLocs.includes(to)) { rejected.transfers++; return false; }
        // ⚠ রো+পায়া একসাথে যাবে নয় সেন্টিনেল: ডিসপ্যাচ (in_transit) শুধু উৎস-স্কোপধারীই ঠেলতে পারবে,
        // গ্রহণ (received) শুধু গন্তব্য-স্কোপধারী — নাহলে রো এগিয়ে যেতো আর মুভমেন্ট-পায়া বাদ-পড়ে
        // সোর্স/গন্তব্যের স্টক চিরকাল ভুল থাকত।
        const target0 = String(t.status || (cur ?? 'requested'));
        if (target0 === 'in_transit' && !scopeLocs.includes(from)) { rejected.transfers++; return false; }
        if (target0 === 'received' && !scopeLocs.includes(to)) { rejected.transfers++; return false; }
      }
      if (cur === undefined) return true; // সার্ভারে নেই — নতুন রো (⚠️ আসল ক্লায়েন্ট এটাকে received বানিয়ে পাঠাতে পারে — accepted-risk, ফেজ ৩-এ সোর্স-লেগ চেক)
      const target = String(t.status || cur);
      // রিচেবিলিটি-চেক (এক-ধাপ নয়): অফলাইনে একাধিক ধাপ একনাগাড়ে হয় (requested→in_transit)
      const ok = transferSyncAllowed(cur, target);
      if (!ok) rejected.transfers++;
      return ok;
    });
  }

  // এই পুশেই in_transit/received-এ যাওয়া ট্রান্সফার — তাদের মুভমেন্ট এ রাউন্ডেই বৈধ
  const advancingTransfers = new Set(
    transfers.filter(t => ['in_transit', 'received'].includes(String(t.status))).map(t => String(t.id))
  );

  // ---- ৩) মুভমেন্ট: কাইন্ড + স্কোপ + বাতিল-ট্রান্সফারের লেজার রো বাদ ----
  let movementTransfers: Map<string, string> | null = null;
  const transferRefIds = [...new Set(
    movements.filter(m => String(m.refType) === 'transfer' && m.refId).map(m => String(m.refId))
  )];
  if (transferRefIds.length > 0) {
    const rows = await prisma.stockTransfer.findMany({
      where: { id: { in: transferRefIds } },
      select: { id: true, status: true },
    });
    movementTransfers = new Map(rows.map(r => [r.id, r.status]));
  }
  const keptMovements: Rec[] = [];
  for (const m of movements) {
    if (user && !isManagerPlus && !STAFF_MOVEMENT_KINDS.has(String(m.kind || ''))) {
      rejected.movements++; continue;
    }
    if (!isManagerPlus) {
      const loc = locOf(m.locationType, m.locationId);
      if (!scopeLocs.includes(loc)) { rejected.movements++; continue; }
    }
    // ট্রান্সফার-লেগ মুভমেন্ট: চালান সার্ভারে বাতিল হয়ে গেলে (বা এখনো ডিসপ্যাচ-অবস্থায়
    // আছে এবং এই পুশেও অগ্রসর হচ্ছে না) — লেজারে বসতে দেওয়া নয়
    if (movementTransfers && String(m.refType) === 'transfer' && m.refId) {
      const tid = String(m.refId);
      if (advancingTransfers.has(tid)) { keptMovements.push(m); continue; }
      const st = movementTransfers.get(tid);
      if (st === 'cancelled' || st === undefined) { rejected.movements++; continue; }
      if (st === 'requested' || st === 'approved') { rejected.movements++; continue; }
    }
    keptMovements.push(m);
  }
  // ---- ৪) লেভেল: স্কোপ ----
  const keptLevels: Rec[] = [];
  for (const r of levels) {
    if (!isManagerPlus) {
      const loc = locOf(r.locationType, r.locationId);
      if (!scopeLocs.includes(loc)) { rejected.levels++; continue; }
    }
    keptLevels.push(r);
  }

  // ---- ৫) গণনা: স্কোপ + নিষ্পত্তি-অনুমোদন ----
  const keptAdjusts: Rec[] = [];
  for (const a of adjusts) {
    const st = String(a.status || 'pending');
    if (!isManagerPlus) {
      if (st !== 'pending') { rejected.adjusts++; continue; }
      const loc = locOf(a.locationType, a.locationId);
      if (!scopeLocs.includes(loc)) { rejected.adjusts++; continue; }
    }
    keptAdjusts.push(a);
  }

  return {
    movements: keptMovements,
    levels: keptLevels,
    transfers,
    adjusts: keptAdjusts,
    shops,
    warehouses,
    rejected,
  };
}

function num(v: unknown, d = 0): number {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''));
  return isNaN(n) ? d : n;
}
function str(v: unknown, d = ''): string { return v === null || v === undefined ? d : String(v); }
function nullableStr(v: unknown): string | null { return v === null || v === undefined || v === '' ? null : String(v); }

function epochMs(v: unknown): number | null {
  if (v === null || v === undefined || v === '' || v === 'null') return null;
  if (typeof v === 'number') return v > 0 ? v : null;
  const s = String(v).trim();
  if (/^\d{10,}$/.test(s)) { const n = parseInt(s, 10); return n > 0 ? n : null; }
  const t = Date.parse(s);
  return isNaN(t) ? null : t;
}
function sqlDate(v: unknown): string {
  const n = epochMs(v);
  if (n === null) return 'NULL';
  // DATETIME(3): ms প্রিসিশন রাখে — LWW একই-সেকেন্ড টাই কমায়
  return `'${new Date(n).toISOString().slice(0, 23).replace('T', ' ')}'`;
}

function sqlStr(v: unknown): string {
  const s = str(v);
  return `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r/g, '\\r').replace(/\n/g, '\\n')}'`;
}
function sqlNum(v: unknown, d = 0): string {
  const n = num(v, d);
  return Number.isFinite(n) ? n.toFixed(4) : String(d);
}
function sqlNullableStr(v: unknown): string {
  const s = nullableStr(v);
  return s === null ? 'NULL' : sqlStr(s);
}
function sqlBool(v: unknown): string { return v ? '1' : '0'; }

interface TableSpec {
  table: string;
  cols: string[];
  row: (r: Rec) => string;
  /** auditLogs-এর মতো append-only টেবিল — আপসার্ট নয়, ডুপ্লিকেট স্কিপ */
  insertIgnore?: boolean;
  /** সংবেদনশীল কলাম: '[hidden]'/খালি ভ্যালু ফেরত এলে সার্ভারের আসল মান রক্ষা করে */
  colGuards?: Record<string, boolean>;
}
async function bulkUpsert(recs: Rec[], spec: TableSpec): Promise<number> {
  if (recs.length === 0) return 0;
  const values = recs.map(spec.row);
  const CH = 50;
  for (let i = 0; i < values.length; i += CH) {
    const chunk = values.slice(i, i + CH);
    let sql: string;
    if (spec.insertIgnore) {
      sql = `INSERT IGNORE INTO \`${spec.table}\` (\`${spec.cols.join('`, `')}\`) VALUES ${chunk.join(', ')}`;
    } else {
      const upd = spec.cols.map(c => {
        if (c === 'updatedAt') return `\`updatedAt\` = IF(VALUES(\`updatedAt\`) >= \`updatedAt\`, VALUES(\`updatedAt\`), \`updatedAt\`)`;
        if (spec.colGuards?.[c]) {
          // '[hidden]'/খালি মান ফেরত এলে সার্ভারের আসল মান-ই থাকবে (কখনো ওভাররাইট নয়)
          return `\`${c}\` = IF(VALUES(\`${c}\`) IN ('[hidden]', ''), \`${c}\`, IF(VALUES(\`updatedAt\`) >= \`updatedAt\`, VALUES(\`${c}\`), \`${c}\`))`;
        }
        return `\`${c}\` = IF(VALUES(\`updatedAt\`) >= \`updatedAt\`, VALUES(\`${c}\`), \`${c}\`)`;
      }).join(', ');
      sql = `INSERT INTO \`${spec.table}\` (\`${spec.cols.join('`, `')}\`) VALUES ${chunk.join(', ')} ON DUPLICATE KEY UPDATE ${upd}`;
    }
    try {
      await prisma.$executeRawUnsafe(sql);
    } catch (e) {
      // username UNIQUE সংঘর্ষ → স্পষ্ট 409
      const msg = e instanceof Error ? e.message : String(e);
      if (spec.table === 'User' && /Duplicate entry|UNIQUE KEY|ER_DUP_ENTRY/i.test(msg)) {
        throw new AuthError('একই ইউজারনেম আগেই আছে — অন্য নাম দিন / Duplicate username', 409, 'DUP_USERNAME');
      }
      throw e;
    }
  }
  return recs.length;
}

export async function POST(req: Request): Promise<Response> {
  let body: SyncBody;
  try { body = await req.json(); } catch {
    return json(req, { ok: false, error: 'Invalid JSON' }, { status: 400 });
  }
  const ch = body.changes || {};
  const applied = {
    categories: 0, items: 0, customers: 0, dues: 0, returns: 0, users: 0, auditLogs: 0,
    shops: 0, warehouses: 0, stockLevels: 0, stockMovements: 0, stockTransfers: 0, stockAdjusts: 0,
  };

  try {
    // ---------- ফেজ ০: যাচাই (বৈধ ইউজার-টোকেন বাধ্যতামূলক — প্রথম সেটআপের পর) ----------
    const ctx = await guard(req, { allowBootstrap: true, requireUser: true });

    // ---------- ফেজ ১: user-push সুরক্ষা-গার্ড (সবকিছুর আগে) ----------
    await guardUsersPush((ch.users || []) as Rec[], ctx);

    // ---------- ফেজ ২: স্টক-পুশ স্যানিটাইজার (সব আপসার্টের আগেই; বাদ-রো রিপোর্টসহ) ----------
    const stock = await sanitizeStockPush(body, ctx);

    // ---------- categories ----------
    applied.categories = await bulkUpsert((ch.categories || []) as Rec[], {
      table: 'Category',
      cols: ['id', 'parentId', 'nameBn', 'nameEn', 'colorCode', 'createdAt', 'updatedAt', 'deletedAt'],
      row: r => `(${sqlStr(r.id)}, ${sqlNullableStr(r.parentId)}, ${sqlStr(r.nameBn)}, ${sqlStr(r.nameEn)}, ${sqlStr(str(r.colorCode, '#0f766e'))}, ${sqlDate(r.createdAt ?? r.updatedAt)}, ${sqlDate(r.updatedAt)}, ${r.deleted ? sqlDate(r.updatedAt) : 'NULL'})`,
    });

    // ---------- items ----------
    applied.items = await bulkUpsert((ch.items || []) as Rec[], {
      table: 'Item',
      cols: ['id', 'categoryId', 'nameBn', 'nameEn', 'brand', 'rackLocation', 'itemSystem', 'wholesaleRate', 'electricianMargin', 'retailMargin', 'unitCapacity', 'capacityUnit', 'isShortage', 'notes', 'imagePath', 'barcode', 'sku', 'minQty', 'createdAt', 'updatedAt', 'deletedAt'],
      row: r => `(${sqlStr(r.id)}, ${sqlNullableStr(r.categoryId)}, ${sqlStr(r.nameBn)}, ${sqlStr(r.nameEn)}, ${sqlStr(r.brand)}, ${sqlStr(r.rackLocation)}, ${sqlStr(str(r.itemSystem, 'piece'))}, ${sqlNum(r.wholesaleRate)}, ${sqlNum(r.electricianMargin, 8)}, ${sqlNum(r.retailMargin, 15)}, ${sqlNum(r.unitCapacity, 1)}, ${sqlStr(str(r.capacityUnit, 'gaj'))}, ${sqlBool(r.isShortage)}, ${sqlStr(r.notes)}, ${sqlStr(r.imagePath)}, ${sqlNullableStr(r.barcode)}, ${sqlNullableStr(r.sku)}, ${r.minQty === undefined || r.minQty === null || r.minQty === '' ? 'NULL' : sqlNum(r.minQty)}, ${sqlDate(r.createdAt ?? r.updatedAt)}, ${sqlDate(r.updatedAt)}, ${r.deleted ? sqlDate(r.updatedAt) : 'NULL'})`,
    });

    // ---------- customers ----------
    applied.customers = await bulkUpsert((ch.customers || []) as Rec[], {
      table: 'Customer',
      cols: ['id', 'name', 'phone', 'address', 'customerType', 'notes', 'createdAt', 'updatedAt', 'deletedAt'],
      row: r => `(${sqlStr(r.id)}, ${sqlStr(r.name)}, ${sqlStr(r.phone)}, ${sqlStr(r.address)}, ${sqlStr(str(r.customerType, 'Customer'))}, ${sqlStr(r.notes)}, ${sqlDate(r.createdAt ?? r.updatedAt)}, ${sqlDate(r.updatedAt)}, ${r.deleted ? sqlDate(r.updatedAt) : 'NULL'})`,
    });

    // ---------- dues (বাকি খাতা / মেমো) ----------
    applied.dues = await bulkUpsert((ch.dues || []) as Rec[], {
      table: 'DueLedger',
      cols: ['id', 'customerId', 'customerName', 'customerPhone', 'customerType', 'memoDetails', 'memoJson', 'totalAmount', 'paidAmount', 'dueAmount', 'entryDate', 'createdAt', 'updatedAt', 'deletedAt'],
      row: r => `(${sqlStr(r.id)}, ${sqlNullableStr(r.customerId)}, ${sqlStr(r.customerName)}, ${sqlStr(r.customerPhone)}, ${sqlStr(str(r.customerType, 'Customer'))}, ${sqlStr(r.memoDetails)}, ${sqlNullableStr(r.memoJson)}, ${sqlNum(r.totalAmount)}, ${sqlNum(r.paidAmount)}, ${sqlNum(r.dueAmount)}, ${sqlDate(r.entryDate)}, ${sqlDate(r.createdAt ?? r.updatedAt)}, ${sqlDate(r.updatedAt)}, ${r.deleted ? sqlDate(r.updatedAt) : 'NULL'})`,
    });

    // ---------- returns (রিটার্ন/এক্সচেঞ্জ) ----------
    applied.returns = await bulkUpsert((ch.returns || []) as Rec[], {
      table: 'ReturnsLog',
      cols: ['id', 'customerId', 'customerName', 'customerPhone', 'returnCondition', 'returnedItems', 'returnedTotal', 'exchangedItems', 'exchangedTotal', 'netBalance', 'settledCash', 'settlementStatus', 'notes', 'createdAt', 'updatedAt', 'deletedAt'],
      row: r => `(${sqlStr(r.id)}, ${sqlNullableStr(r.customerId)}, ${sqlStr(r.customerName)}, ${sqlStr(r.customerPhone)}, ${sqlStr(str(r.returnCondition, 'good'))}, ${sqlStr(r.returnedItems)}, ${sqlNum(r.returnedTotal)}, ${sqlStr(r.exchangedItems)}, ${sqlNum(r.exchangedTotal)}, ${sqlNum(r.netBalance)}, ${sqlNum(r.settledCash)}, ${sqlStr(str(r.settlementStatus, 'Settled'))}, ${sqlStr(r.notes)}, ${sqlDate(r.createdAt ?? r.updatedAt)}, ${sqlDate(r.updatedAt)}, ${r.deleted ? sqlDate(r.updatedAt) : 'NULL'})`,
    });

    // ---------- users (ফেজ ১) ----------
    // নোট: username UNIQUE — ভিন্ন id-তে একই username এলে 409 (নিচে catch)
    applied.users = await bulkUpsert((ch.users || []) as Rec[], {
      table: 'User',
      cols: ['id', 'name', 'phone', 'username', 'passwordHash', 'pinHash', 'role', 'userToken', 'shopId', 'warehouseId', 'isActive', 'lastLoginAt', 'createdAt', 'updatedAt', 'deletedAt'],
      row: r => `(${sqlStr(r.id)}, ${sqlStr(r.name)}, ${sqlStr(r.phone)}, ${sqlStr(str(r.username).toLowerCase())}, ${sqlStr(r.passwordHash)}, ${sqlStr(r.pinHash)}, ${sqlStr(str(r.role, 'staff_sales'))}, ${sqlStr(r.userToken)}, ${sqlNullableStr(r.shopId)}, ${sqlNullableStr(r.warehouseId)}, ${sqlBool(r.isActive ?? true)}, ${sqlDate(r.lastLoginAt)}, ${sqlDate(r.createdAt ?? r.updatedAt)}, ${sqlDate(r.updatedAt)}, ${r.deleted ? sqlDate(r.updatedAt) : 'NULL'})`,
      /** সংবেদনশীল কলাম-গার্ড: পুল করা রেকর্ডে '[hidden]'/খালি হ্যাশ/টোকেন ফেরত push হলে
       * সার্ভারের আসল মান রক্ষিত থাকে (ওভাররাইট হয় না) */
      colGuards: {
        passwordHash: true,
        pinHash: true,
        userToken: true,
      },
    });

    // ---------- auditLogs (ফেজ ১ — append-only, কখনো ওভাররাইট নয়) ----------
    applied.auditLogs = await bulkUpsert((ch.auditLogs || []) as Rec[], {
      table: 'AuditLog',
      cols: ['id', 'userId', 'userName', 'action', 'entity', 'entityId', 'beforeJson', 'afterJson', 'shopId', 'deviceId', 'at'],
      row: r => `(${sqlStr(r.id)}, ${sqlNullableStr(r.userId)}, ${sqlStr(str(r.userName, ''))}, ${sqlStr(str(r.action, 'update'))}, ${sqlStr(str(r.entity, ''))}, ${sqlNullableStr(r.entityId)}, ${sqlNullableStr(r.beforeJson)}, ${sqlNullableStr(r.afterJson)}, ${sqlNullableStr(r.shopId)}, ${sqlStr(str(r.deviceId, ''))}, ${sqlDate(r.at ?? r.updatedAt)})`,
      insertIgnore: true,
    });

    // ---------- shops (ফেজ ২ — স্যানিটাইজড: শুধু মালিকের রো ঢুকেছে) ----------
    applied.shops = await bulkUpsert(stock.shops, {
      table: 'Shop',
      cols: ['id', 'code', 'name', 'address', 'phone', 'isActive', 'createdAt', 'updatedAt', 'deletedAt'],
      row: r => `(${sqlStr(r.id)}, ${sqlStr(str(r.code, ''))}, ${sqlStr(r.name)}, ${sqlStr(r.address)}, ${sqlStr(r.phone)}, ${sqlBool(r.isActive ?? true)}, ${sqlDate(r.createdAt ?? r.updatedAt)}, ${sqlDate(r.updatedAt)}, ${r.deleted ? sqlDate(r.updatedAt) : 'NULL'})`,
    });

    // ---------- warehouses (ফেজ ২ — স্যানিটাইজড) ----------
    applied.warehouses = await bulkUpsert(stock.warehouses, {
      table: 'Warehouse',
      cols: ['id', 'name', 'address', 'phone', 'isActive', 'createdAt', 'updatedAt', 'deletedAt'],
      row: r => `(${sqlStr(r.id)}, ${sqlStr(r.name)}, ${sqlStr(r.address)}, ${sqlStr(r.phone)}, ${sqlBool(r.isActive ?? true)}, ${sqlDate(r.createdAt ?? r.updatedAt)}, ${sqlDate(r.updatedAt)}, ${r.deleted ? sqlDate(r.updatedAt) : 'NULL'})`,
    });

    // ---------- stockLevels (ফেজ ২ — স্যানিটাইজড) ----------
    applied.stockLevels = await bulkUpsert(stock.levels, {
      table: 'StockLevel',
      cols: ['id', 'itemId', 'locationType', 'locationId', 'qty', 'minQty', 'updatedAt', 'deletedAt'],
      row: r => `(${sqlStr(r.id)}, ${sqlStr(r.itemId)}, ${sqlStr(str(r.locationType, 'shop'))}, ${sqlStr(r.locationId)}, ${sqlNum(r.qty)}, ${sqlNum(r.minQty)}, ${sqlDate(r.updatedAt)}, ${r.deleted ? sqlDate(r.updatedAt) : 'NULL'})`,
    });

    // ---------- stockMovements (ফেজ ২ — append-only, INSERT IGNORE; স্যানিটাইজড) ----------
    applied.stockMovements = await bulkUpsert(stock.movements, {
      table: 'StockMovement',
      cols: ['id', 'itemId', 'locationType', 'locationId', 'kind', 'qty', 'unit', 'baseQty', 'balanceAfter', 'refType', 'refId', 'userId', 'userName', 'note', 'at', 'updatedAt', 'deletedAt'],
      row: r => `(${sqlStr(r.id)}, ${sqlStr(r.itemId)}, ${sqlStr(str(r.locationType, 'shop'))}, ${sqlStr(r.locationId)}, ${sqlStr(str(r.kind, 'adjust_in'))}, ${sqlNum(r.qty)}, ${sqlStr(str(r.unit, ''))}, ${sqlNum(r.baseQty)}, ${sqlNum(r.balanceAfter)}, ${sqlStr(str(r.refType, ''))}, ${sqlNullableStr(r.refId)}, ${sqlNullableStr(r.userId)}, ${sqlStr(str(r.userName, ''))}, ${sqlStr(str(r.note, ''))}, ${sqlDate(r.at ?? r.updatedAt)}, ${sqlDate(r.updatedAt)}, ${r.deleted ? sqlDate(r.updatedAt) : 'NULL'})`,
      insertIgnore: true,
    });

    // ---------- stockTransfers (ফেজ ২ — স্যানিটাইজড: স্টেট-মেশিন-বৈধ রো-ই ঢুকেছে) ----------
    applied.stockTransfers = await bulkUpsert(stock.transfers, {
      table: 'StockTransfer',
      cols: ['id', 'fromType', 'fromId', 'toType', 'toId', 'status', 'items', 'chalanNo', 'note', 'requestedById', 'requestedByName', 'approvedById', 'approvedByName', 'receivedById', 'receivedByName', 'createdAt', 'updatedAt', 'deletedAt'],
      row: r => `(${sqlStr(r.id)}, ${sqlStr(str(r.fromType, 'shop'))}, ${sqlStr(r.fromId)}, ${sqlStr(str(r.toType, 'warehouse'))}, ${sqlStr(r.toId)}, ${sqlStr(str(r.status, 'requested'))}, ${sqlStr(str(r.items, '[]'))}, ${sqlStr(str(r.chalanNo, ''))}, ${sqlStr(str(r.note, ''))}, ${sqlNullableStr(r.requestedById)}, ${sqlStr(str(r.requestedByName, ''))}, ${sqlNullableStr(r.approvedById)}, ${sqlStr(str(r.approvedByName, ''))}, ${sqlNullableStr(r.receivedById)}, ${sqlStr(str(r.receivedByName, ''))}, ${sqlDate(r.createdAt ?? r.updatedAt)}, ${sqlDate(r.updatedAt)}, ${r.deleted ? sqlDate(r.updatedAt) : 'NULL'})`,
    });

    // ---------- stockAdjusts (ফেজ ২ — স্যানিটাইজড) ----------
    applied.stockAdjusts = await bulkUpsert(stock.adjusts, {
      table: 'StockAdjust',
      cols: ['id', 'itemId', 'itemName', 'locationType', 'locationId', 'countedQty', 'systemQty', 'diffQty', 'note', 'status', 'requestedById', 'requestedByName', 'approvedById', 'approvedByName', 'createdAt', 'updatedAt', 'deletedAt'],
      row: r => `(${sqlStr(r.id)}, ${sqlStr(r.itemId)}, ${sqlStr(str(r.itemName, ''))}, ${sqlStr(str(r.locationType, 'shop'))}, ${sqlStr(r.locationId)}, ${sqlNum(r.countedQty)}, ${sqlNum(r.systemQty)}, ${sqlNum(r.diffQty)}, ${sqlStr(str(r.note, ''))}, ${sqlStr(str(r.status, 'pending'))}, ${sqlNullableStr(r.requestedById)}, ${sqlStr(str(r.requestedByName, ''))}, ${sqlNullableStr(r.approvedById)}, ${sqlStr(str(r.approvedByName, ''))}, ${sqlDate(r.createdAt ?? r.updatedAt)}, ${sqlDate(r.updatedAt)}, ${r.deleted ? sqlDate(r.updatedAt) : 'NULL'})`,
    });

    // ---------- পুল (ডেল্টা) — auditLogs বাদ (push-only) ----------
    const since = num(body.since);
    const where = since > 0 ? { updatedAt: { gt: new Date(since - 5 * 60_000) } } : undefined;

    const [categories, items, customers, dues, returns, users, shops, warehouses, stockLevels, stockMovements, stockTransfers, stockAdjusts] = await Promise.all([
      where ? prisma.category.findMany({ where }) : prisma.category.findMany(),
      where ? prisma.item.findMany({ where }) : prisma.item.findMany(),
      where ? prisma.customer.findMany({ where }) : prisma.customer.findMany(),
      where ? prisma.dueLedger.findMany({ where }) : prisma.dueLedger.findMany(),
      where ? prisma.returnsLog.findMany({ where }) : prisma.returnsLog.findMany(),
      where ? prisma.user.findMany({ where }) : prisma.user.findMany(),
      where ? prisma.shop.findMany({ where }) : prisma.shop.findMany(),
      where ? prisma.warehouse.findMany({ where }) : prisma.warehouse.findMany(),
      where ? prisma.stockLevel.findMany({ where }) : prisma.stockLevel.findMany(),
      where ? prisma.stockMovement.findMany({ where }) : prisma.stockMovement.findMany(),
      where ? prisma.stockTransfer.findMany({ where }) : prisma.stockTransfer.findMany(),
      where ? prisma.stockAdjust.findMany({ where }) : prisma.stockAdjust.findMany(),
    ]);

    const stamp = (u: Date | null): number => (u ? u.getTime() : 0);

    return json(req, {
      ok: true,
      serverTime: Date.now(),
      delta: since > 0,
      applied,
      // ফেজ ২: স্যানিটাইজারে বাদ-পড়া রো-সংখ্যা — ক্লায়েন্ট সেগুলো পেন্ডিং রাখে (মার্ক-সিঙ্কড নয়)
      rejected: stock.rejected,
      // ডিভাইস-ব্যাজ/ডিবাগের জন্য হালকা কনটেক্সট
      auth: ctx.user ? { role: ctx.user.role, name: ctx.user.name } : 'bootstrap',
      data: {
        categories: categories.map(c => ({ ...c, updatedAt: stamp(c.updatedAt), deleted: c.deletedAt !== null })),
        items: items.map(i => ({ ...i, updatedAt: stamp(i.updatedAt), deleted: i.deletedAt !== null })),
        customers: customers.map(c => ({ ...c, updatedAt: stamp(c.updatedAt), deleted: c.deletedAt !== null })),
        dues: dues.map(d => ({ ...d, updatedAt: stamp(d.updatedAt), deleted: d.deletedAt !== null })),
        returns: returns.map(r => ({ ...r, updatedAt: stamp(r.updatedAt), deleted: r.deletedAt !== null })),
        users: users.map(u => ({
          ...u,
          updatedAt: stamp(u.updatedAt),
          deleted: u.deletedAt !== null,
          lastLoginAt: stamp(u.lastLoginAt),
          // সুরক্ষা: অন্য ইউজারের API টোকেন ও পাসওয়ার্ড/পিন হ্যাশ কখনো অন্য ডিভাইসে যায় না —
          // (নিজের হ্যাশ থাকে অফলাইন লগইন/আনলকের জন্য; পুশ-ব্যাক হলে colGuards '[hidden]' রক্ষা করে)
          userToken: ctx.user && ctx.user.id === u.id ? u.userToken : '[hidden]',
          passwordHash: ctx.user && ctx.user.id === u.id ? u.passwordHash : '[hidden]',
          pinHash: ctx.user && ctx.user.id === u.id ? u.pinHash : '[hidden]',
        })),
        // ---------- ফেজ ২: স্টক ----------
        shops: shops.map(s => ({ ...s, updatedAt: stamp(s.updatedAt), deleted: s.deletedAt !== null })),
        warehouses: warehouses.map(w => ({ ...w, updatedAt: stamp(w.updatedAt), deleted: w.deletedAt !== null })),
        stockLevels: stockLevels.map(l => ({ ...l, updatedAt: stamp(l.updatedAt), deleted: l.deletedAt !== null })),
        stockMovements: stockMovements.map(m => ({
          ...m,
          updatedAt: stamp(m.updatedAt),
          deleted: m.deletedAt !== null,
          at: stamp(m.at),
        })),
        stockTransfers: stockTransfers.map(t => ({ ...t, updatedAt: stamp(t.updatedAt), deleted: t.deletedAt !== null })),
        stockAdjusts: stockAdjusts.map(a => ({ ...a, updatedAt: stamp(a.updatedAt), deleted: a.deletedAt !== null })),
      },
    });
  } catch (e) {
    if (e instanceof AuthError) {
      return json(req, { ok: false, error: e.message, code: e.code }, { status: e.status });
    }
    return json(req, { ok: false, error: e instanceof Error ? e.message : 'Sync failed' }, { status: 500 });
  }
}

export async function OPTIONS(req: Request): Promise<Response> {
  return preflight(req);
}

export async function GET(req: Request): Promise<Response> {
  return json(req, { ok: true, info: 'POST your offline changes here to sync with TiDB (auth headers required)' });
}
