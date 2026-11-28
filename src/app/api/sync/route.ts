// ============================================================
// POST /api/sync — অটো-সিঙ্ক হার্ট (v4 — নিরাপত্তা + ERP টেবিল)
// ১. প্রতি রিকোয়েস্টে ডিভাইস+ইউজার টোকেন যাচাই (ফেজ ০):
//    • ডিভাইস না থাকলে অটো-রেজিস্টার, রিভোক হলে 401
//    • ইউজার টোকেন invalid হলে 401
//    • ট্রানজিশন: User টেবিল খালি থাকলে পুরনো v1 ক্লায়েন্ট (টোকেন-বিহীন) ঢুকতে পারে —
//      প্রথম মালিক-অ্যাকাউন্ট তৈরি হওয়ার পর থেকেই strict।
// ২. বাল্ক SQL আপসার্ট (LWW) — এখন ৭ টেবিল: categories, items, customers,
//    dues, returns + users (ফেজ ১) + auditLogs (append-only পুশ)
// ৩. ডেল্টা পুল (`since`) — users সহ; auditLogs কখনো pull হয় না (ফোনে অপ্রয়োজনীয়)
// ============================================================
import { db as prisma } from '@/lib/db';
import { AuthError, guard, json, preflight, logAudit, rateLimited } from '@/lib/server/auth';
import { can } from '@/lib/permissions';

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
    // বুটস্ট্র্যাপ-জানালায় (কোনো ইউজার নেই) আগত user-push হলো প্রথম সেটআপ — অনুমোদিত
    const total = await prisma.user.count({ where: { deletedAt: null } });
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
          // পুশ করা মান '[hidden]'/খালি কিন্তু সার্ভারে আসল মান আছে → সার্ভারেরটাই থাকবে
          return `\`${c}\` = IF(VALUES(\`${c}\`) IN ('[hidden]', '') AND \`${c}\` <> '', \`${c}\`, IF(VALUES(\`updatedAt\`) >= \`updatedAt\`, VALUES(\`${c}\`), \`${c}\`))`;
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
  const applied = { categories: 0, items: 0, customers: 0, dues: 0, returns: 0, users: 0, auditLogs: 0 };

  try {
    // ---------- ফেজ ০: যাচাই (বৈধ ইউজার-টোকেন বাধ্যতামূলক — প্রথম সেটআপের পর) ----------
    const ctx = await guard(req, { allowBootstrap: true, requireUser: true });

    // ---------- ফেজ ১: user-push সুরক্ষা-গার্ড (সবকিছুর আগে) ----------
    await guardUsersPush((ch.users || []) as Rec[], ctx);

    // ---------- categories ----------
    applied.categories = await bulkUpsert((ch.categories || []) as Rec[], {
      table: 'Category',
      cols: ['id', 'parentId', 'nameBn', 'nameEn', 'colorCode', 'createdAt', 'updatedAt', 'deletedAt'],
      row: r => `(${sqlStr(r.id)}, ${sqlNullableStr(r.parentId)}, ${sqlStr(r.nameBn)}, ${sqlStr(r.nameEn)}, ${sqlStr(str(r.colorCode, '#0f766e'))}, ${sqlDate(r.createdAt ?? r.updatedAt)}, ${sqlDate(r.updatedAt)}, ${r.deleted ? sqlDate(r.updatedAt) : 'NULL'})`,
    });

    // ---------- items ----------
    applied.items = await bulkUpsert((ch.items || []) as Rec[], {
      table: 'Item',
      cols: ['id', 'categoryId', 'nameBn', 'nameEn', 'brand', 'rackLocation', 'itemSystem', 'wholesaleRate', 'electricianMargin', 'retailMargin', 'unitCapacity', 'capacityUnit', 'isShortage', 'notes', 'imagePath', 'createdAt', 'updatedAt', 'deletedAt'],
      row: r => `(${sqlStr(r.id)}, ${sqlNullableStr(r.categoryId)}, ${sqlStr(r.nameBn)}, ${sqlStr(r.nameEn)}, ${sqlStr(r.brand)}, ${sqlStr(r.rackLocation)}, ${sqlStr(str(r.itemSystem, 'piece'))}, ${sqlNum(r.wholesaleRate)}, ${sqlNum(r.electricianMargin, 8)}, ${sqlNum(r.retailMargin, 15)}, ${sqlNum(r.unitCapacity, 1)}, ${sqlStr(str(r.capacityUnit, 'gaj'))}, ${sqlBool(r.isShortage)}, ${sqlStr(r.notes)}, ${sqlStr(r.imagePath)}, ${sqlDate(r.createdAt ?? r.updatedAt)}, ${sqlDate(r.updatedAt)}, ${r.deleted ? sqlDate(r.updatedAt) : 'NULL'})`,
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

    // ---------- পুল (ডেল্টা) — auditLogs বাদ (push-only) ----------
    const since = num(body.since);
    const where = since > 0 ? { updatedAt: { gt: new Date(since - 5 * 60_000) } } : undefined;

    const [categories, items, customers, dues, returns, users] = await Promise.all([
      where ? prisma.category.findMany({ where }) : prisma.category.findMany(),
      where ? prisma.item.findMany({ where }) : prisma.item.findMany(),
      where ? prisma.customer.findMany({ where }) : prisma.customer.findMany(),
      where ? prisma.dueLedger.findMany({ where }) : prisma.dueLedger.findMany(),
      where ? prisma.returnsLog.findMany({ where }) : prisma.returnsLog.findMany(),
      where ? prisma.user.findMany({ where }) : prisma.user.findMany(),
    ]);

    const stamp = (u: Date | null): number => (u ? u.getTime() : 0);

    return json(req, {
      ok: true,
      serverTime: Date.now(),
      delta: since > 0,
      applied,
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
