// ============================================================
// POST /api/sync — অটো-সিঙ্ক হার্ট (v3 — বাল্ক SQL, অতি দ্রুত)
// ১. ক্লায়েন্টের রেকর্ড → TiDB-তে এক কোয়েরিতে বাল্ক আপসার্ট:
//    INSERT INTO … VALUES (…),(…)… ON DUPLICATE KEY UPDATE col=VALUES(col)
//    (আগের রেকর্ড-প্রতি আপসার্ট ১.৩ সে/টা → ১২৭ রেকর্ডে ৬০-১৫০ সেকেন্ড = টাইমআউট!)
// ২. সার্ভার স্টেট রিটার্ন — `since` দিলে শুধু নতুন পরিবর্তন (ডেল্টা পুল)
// ৩. তারিখ পার্সিং ঠিক (আগে "2026-11-28…" → 1970-01-01 হয়ে যেত!)
// ============================================================
import { db as prisma } from '@/lib/db';
import { corsJson, CORS_HEADERS } from '@/lib/cors';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

type Rec = Record<string, unknown> & { id: string; deleted?: boolean };

interface SyncBody {
  deviceId?: string;
  since?: number; // ক্লায়েন্টের শেষ সফল sync-এর serverTime (epoch ms)
  changes?: {
    categories?: Rec[];
    items?: Rec[];
    customers?: Rec[];
    dues?: Rec[];
    returns?: Rec[];
  };
}

function num(v: unknown, d = 0): number {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''));
  return isNaN(n) ? d : n;
}
function str(v: unknown, d = ''): string { return v === null || v === undefined ? d : String(v); }
function nullableStr(v: unknown): string | null { return v === null || v === undefined || v === '' ? null : String(v); }

/** epoch-ms পার্স — ISO স্ট্রিং/নাম্বার দুটোই ঠিকমতো হ্যান্ডেল করে (আগের ভুল: parseFloat("2026-…") = 2026ms → 1970!) */
function epochMs(v: unknown): number | null {
  if (v === null || v === undefined || v === '' || v === 'null') return null;
  if (typeof v === 'number') return v > 0 ? v : null;
  const s = String(v).trim();
  if (/^\d{10,}$/.test(s)) { const n = parseInt(s, 10); return n > 0 ? n : null; } // শুধু সংখ্যা
  const t = Date.parse(s); // ISO তারিখ স্ট্রিং
  return isNaN(t) ? null : t;
}
/** MySQL DATETIME literal-এর ভেতরের মান: 'YYYY-MM-DD HH:MM:SS' (UTC) */
function sqlDate(v: unknown): string {
  const n = epochMs(v);
  if (n === null) return 'NULL';
  return `'${new Date(n).toISOString().slice(0, 19).replace('T', ' ')}'`;
}

// ---------- SQL নিরাপদ মান বিল্ডার ----------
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

/** এক টেবিলের বাল্ক আপসার্ট — মাল্টি-রো INSERT … ON DUPLICATE KEY UPDATE (৫০-রো চাংকে)
 * LWW: সার্ভারে থাকা রেকর্ডের updatedAt-এর চেয়ে পুরনো push এলে সেটি প্রত্যাখ্যাত হয় —
 * (নতুন ডিভাইসের সিড-পুশ ইউজারের ডিলিট/এডিট আর মুছে ফেলে না) */
interface TableSpec {
  table: string;
  cols: string[];
  row: (r: Rec) => string; // এক রো-র VALUES অংশ
}
async function bulkUpsert(recs: Rec[], spec: TableSpec): Promise<number> {
  if (recs.length === 0) return 0;
  const values = recs.map(spec.row);
  // শুধু নতুন/সমান-সংস্করণ push-ই কলাম আপডেট করবে (LWW)
  const upd = spec.cols.map(c => {
    if (c === 'updatedAt') return `\`updatedAt\` = IF(VALUES(\`updatedAt\`) >= \`updatedAt\`, VALUES(\`updatedAt\`), \`updatedAt\`)`;
    return `\`${c}\` = IF(VALUES(\`updatedAt\`) >= \`updatedAt\`, VALUES(\`${c}\`), \`${c}\`)`;
  }).join(', ');
  const CH = 50; // প্রতি কোয়েরিতে সর্বোচ্চ রো
  for (let i = 0; i < values.length; i += CH) {
    const chunk = values.slice(i, i + CH);
    const sql = `INSERT INTO \`${spec.table}\` (\`${spec.cols.join('`, `')}\`) VALUES ${chunk.join(', ')} ON DUPLICATE KEY UPDATE ${upd}`;
    await prisma.$executeRawUnsafe(sql);
  }
  return recs.length;
}

export async function POST(req: Request): Promise<Response> {
  let body: SyncBody;
  try { body = await req.json(); } catch {
    return corsJson({ ok: false, error: 'Invalid JSON' }, { status: 400 });
  }
  const ch = body.changes || {};
  const applied = { categories: 0, items: 0, customers: 0, dues: 0, returns: 0 };

  try {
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

    // ---------- সার্ভার স্টেট (pull) — ডেল্টা: `since`-এর পরে বদলানো রেকর্ডই ফেরত যায় ----------
    // ৫ মিনিট ওভারল্যাপ রাখা হয় — ক্লক-স্কু থাকলেও কোনো রেকর্ড মিস হবে না (LWW মার্জ ইডেম্পোটেন্ট)
    const since = num(body.since);
    const where = since > 0 ? { updatedAt: { gt: new Date(since - 5 * 60_000) } } : undefined;

    const [categories, items, customers, dues, returns] = await Promise.all([
      where ? prisma.category.findMany({ where }) : prisma.category.findMany(),
      where ? prisma.item.findMany({ where }) : prisma.item.findMany(),
      where ? prisma.customer.findMany({ where }) : prisma.customer.findMany(),
      where ? prisma.dueLedger.findMany({ where }) : prisma.dueLedger.findMany(),
      where ? prisma.returnsLog.findMany({ where }) : prisma.returnsLog.findMany(),
    ]);

    const stamp = (u: Date | null): number => (u ? u.getTime() : 0);

    return corsJson({
      ok: true,
      serverTime: Date.now(),
      delta: since > 0,
      applied,
      data: {
        categories: categories.map(c => ({ ...c, updatedAt: stamp(c.updatedAt), deleted: c.deletedAt !== null })),
        items: items.map(i => ({ ...i, updatedAt: stamp(i.updatedAt), deleted: i.deletedAt !== null })),
        customers: customers.map(c => ({ ...c, updatedAt: stamp(c.updatedAt), deleted: c.deletedAt !== null })),
        dues: dues.map(d => ({ ...d, updatedAt: stamp(d.updatedAt), deleted: d.deletedAt !== null })),
        returns: returns.map(r => ({ ...r, updatedAt: stamp(r.updatedAt), deleted: r.deletedAt !== null })),
      },
    });
  } catch (e) {
    return corsJson({ ok: false, error: e instanceof Error ? e.message : 'Sync failed' }, { status: 500 });
  }
}

export async function OPTIONS(): Promise<Response> {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function GET(): Promise<Response> {
  return corsJson({ ok: true, info: 'POST your offline changes here to sync with TiDB' });
}
