// ============================================================
// POST /api/sync — অটো-সিঙ্ক হার্ট
// ১. ক্লায়েন্টের synced:false রেকর্ড (পরিবর্তন) TiDB MySQL-এ upsert
//    — সমান্তরাল (প্যারালেল) ব্যাচে, তাই ১২৭ রেকর্ডেও কয়েক সেকেন্ড
// ২. পুরো সার্ভার স্টেট রিটার্ন করে (ক্লায়েন্ট মার্জ করে)
// ============================================================
import { db as prisma } from '@/lib/db';
import { corsJson, CORS_HEADERS } from '@/lib/cors';

export const dynamic = 'force-dynamic';

type Rec = Record<string, unknown> & { id: string; deleted?: boolean };

interface SyncBody {
  deviceId?: string;
  changes?: {
    categories?: Rec[];
    items?: Rec[];
    customers?: Rec[];
    dues?: Rec[];
    returns?: Rec[];
  };
}

/** সমান্তরাল ব্যাচ রানার — প্রতি ব্যাচে LIMIT-টা করে একসাথে চালায় */
async function runBatched<T>(recs: T[], limit: number, fn: (r: T) => Promise<unknown>): Promise<void> {
  for (let i = 0; i < recs.length; i += limit) {
    await Promise.all(recs.slice(i, i + limit).map(fn));
  }
}

function num(v: unknown, d = 0): number {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''));
  return isNaN(n) ? d : n;
}
function str(v: unknown, d = ''): string { return v === null || v === undefined ? d : String(v); }
function nullableStr(v: unknown): string | null { return v === null || v === undefined || v === '' ? null : String(v); }
function dateOf(v: unknown): Date { const n = num(v); return new Date(n > 0 ? n : Date.now()); }
function dateOrNull(v: unknown): Date | null {
  if (v === null || v === undefined || v === '' || v === 'null') return null;
  const n = num(v, NaN);
  if (!isNaN(n) && n > 0) return new Date(n);
  const t = new Date(String(v)).getTime();
  return isNaN(t) ? null : new Date(t);
}

// প্রতি টেবিলে একসাথে কতটা upsert — TiDB সার্ভারলেস সহজেই সামলায়
const BATCH = 12;

export async function POST(req: Request): Promise<Response> {
  let body: SyncBody;
  try { body = await req.json(); } catch {
    return corsJson({ ok: false, error: 'Invalid JSON' }, { status: 400 });
  }
  const ch = body.changes || {};
  const applied = { categories: 0, items: 0, customers: 0, dues: 0, returns: 0 };

  try {
    // ---------- categories ----------
    await runBatched(ch.categories || [], BATCH, async (r) => {
      const deleted = !!r.deleted;
      const data = {
        parentId: nullableStr(r.parentId), nameBn: str(r.nameBn), nameEn: str(r.nameEn),
        colorCode: str(r.colorCode, '#0f766e'),
        deletedAt: deleted ? dateOf(r.updatedAt) : null,
        updatedAt: dateOf(r.updatedAt),
      };
      await prisma.category.upsert({ where: { id: r.id }, create: { id: r.id, createdAt: dateOf(r.createdAt ?? r.updatedAt), ...data }, update: data });
      applied.categories++;
    });

    // ---------- items ----------
    await runBatched(ch.items || [], BATCH, async (r) => {
      const deleted = !!r.deleted;
      const data = {
        categoryId: nullableStr(r.categoryId), nameBn: str(r.nameBn), nameEn: str(r.nameEn),
        brand: str(r.brand), rackLocation: str(r.rackLocation), itemSystem: str(r.itemSystem, 'piece'),
        wholesaleRate: num(r.wholesaleRate), electricianMargin: num(r.electricianMargin, 8),
        retailMargin: num(r.retailMargin, 15), unitCapacity: num(r.unitCapacity, 1),
        capacityUnit: str(r.capacityUnit, 'gaj'), isShortage: !!r.isShortage,
        notes: str(r.notes), imagePath: str(r.imagePath),
        deletedAt: deleted ? dateOf(r.updatedAt) : null,
        updatedAt: dateOf(r.updatedAt),
      };
      await prisma.item.upsert({ where: { id: r.id }, create: { id: r.id, createdAt: dateOf(r.createdAt ?? r.updatedAt), ...data }, update: data });
      applied.items++;
    });

    // ---------- customers ----------
    await runBatched(ch.customers || [], BATCH, async (r) => {
      const deleted = !!r.deleted;
      const data = {
        name: str(r.name), phone: str(r.phone), address: str(r.address),
        customerType: str(r.customerType, 'Customer'), notes: str(r.notes),
        deletedAt: deleted ? dateOf(r.updatedAt) : null,
        updatedAt: dateOf(r.updatedAt),
      };
      await prisma.customer.upsert({ where: { id: r.id }, create: { id: r.id, createdAt: dateOf(r.createdAt ?? r.updatedAt), ...data }, update: data });
      applied.customers++;
    });

    // ---------- dues (বাকি খাতা / মেমো) ----------
    await runBatched(ch.dues || [], BATCH, async (r) => {
      const deleted = !!r.deleted;
      const data = {
        customerId: nullableStr(r.customerId), customerName: str(r.customerName),
        customerPhone: str(r.customerPhone), customerType: str(r.customerType, 'Customer'),
        memoDetails: str(r.memoDetails), memoJson: nullableStr(r.memoJson),
        totalAmount: num(r.totalAmount), paidAmount: num(r.paidAmount), dueAmount: num(r.dueAmount),
        entryDate: dateOrNull(r.entryDate),
        deletedAt: deleted ? dateOf(r.updatedAt) : null,
        updatedAt: dateOf(r.updatedAt),
      };
      await prisma.dueLedger.upsert({ where: { id: r.id }, create: { id: r.id, createdAt: dateOf(r.createdAt ?? r.updatedAt), ...data }, update: data });
      applied.dues++;
    });

    // ---------- returns (রিটার্ন/এক্সচেঞ্জ) ----------
    await runBatched(ch.returns || [], BATCH, async (r) => {
      const deleted = !!r.deleted;
      const data = {
        customerId: nullableStr(r.customerId), customerName: str(r.customerName),
        customerPhone: str(r.customerPhone), returnCondition: str(r.returnCondition, 'good'),
        returnedItems: str(r.returnedItems), returnedTotal: num(r.returnedTotal),
        exchangedItems: str(r.exchangedItems), exchangedTotal: num(r.exchangedTotal),
        netBalance: num(r.netBalance), settledCash: num(r.settledCash),
        settlementStatus: str(r.settlementStatus, 'Settled'), notes: str(r.notes),
        deletedAt: deleted ? dateOf(r.updatedAt) : null,
        updatedAt: dateOf(r.updatedAt),
      };
      await prisma.returnsLog.upsert({ where: { id: r.id }, create: { id: r.id, createdAt: dateOf(r.createdAt ?? r.updatedAt), ...data }, update: data });
      applied.returns++;
    });

    // ---------- সার্ভার স্টেট (pull) ----------
    const [categories, items, customers, dues, returns] = await Promise.all([
      prisma.category.findMany(),
      prisma.item.findMany(),
      prisma.customer.findMany(),
      prisma.dueLedger.findMany(),
      prisma.returnsLog.findMany(),
    ]);

    const stamp = (u: Date | null): number => (u ? u.getTime() : 0);

    return corsJson({
      ok: true,
      serverTime: Date.now(),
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
