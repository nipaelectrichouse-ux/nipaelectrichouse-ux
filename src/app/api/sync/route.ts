// ============================================================
// POST /api/sync — অটো-সিঙ্ক হার্ট (v2 — দ্রুত + নির্ভুল)
// ১. ক্লায়েন্টের synced:false রেকর্ড TiDB MySQL-এ সেভ:
//    • নতুন রেকর্ড → createMany (১ কোয়েরিতে বাল্ক ইনসার্ট — খুব দ্রুত)
//    • পুরনো রেকর্ড → আপডেট (সাধারণত কম সংখ্যক)
// ২. সার্ভার স্টেট রিটার্ন — `since` দিলে শুধু নতুন পরিবর্তন (ডেল্টা পুল)
// ৩. তারিখ পার্সিং ঠিক করা হয়েছে (আগে "2026-11-28..." → 1970 হয়ে যেত!)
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
function dateOf(v: unknown): Date { const n = epochMs(v); return new Date(n ?? Date.now()); }
function dateOrNull(v: unknown): Date | null { const n = epochMs(v); return n === null ? null : new Date(n); }

/** টেবিল-জেনেরিক বাল্ক-আপসার্ট: নতুন → createMany, পুরনো → update */
interface SyncTableModel {
  findMany: (a: { where: { id: { in: string[] } }; select: { id: boolean } }) => Promise<{ id: string }[]>;
  createMany: (a: { data: Record<string, unknown>[] }) => Promise<unknown>;
  update: (a: { where: { id: string }; data: Record<string, unknown> }) => Promise<unknown>;
}
const asTableModel = (m: unknown): SyncTableModel => m as SyncTableModel;
async function applyTable(recs: Rec[], model: SyncTableModel, build: (r: Rec, isNew: boolean) => Record<string, unknown>): Promise<number> {
  if (recs.length === 0) return 0;
  const ids = recs.map(r => r.id);
  const existingRows = await model.findMany({ where: { id: { in: ids } }, select: { id: true } });
  const existingIds = new Set(existingRows.map(e => e.id));

  // নতুন + non-deleted → বাল্ক ইনসার্ট (১ কোয়েরি)
  // (সার্ভারে নেই-এমন টম্বস্টোন তৈরি করা অর্থহীন — স্কিপ)
  const inserts = recs.filter(r => !existingIds.has(r.id) && !r.deleted);
  if (inserts.length > 0) {
    await model.createMany({ data: inserts.map(r => build(r, true)) });
  }
  // সার্ভারে আছে → আপডেট (টম্বস্টোনসহ)
  for (const r of recs) {
    if (!existingIds.has(r.id)) continue;
    await model.update({ where: { id: r.id }, data: build(r, false) });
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
    applied.categories = await applyTable(
      (ch.categories || []) as Rec[],
      asTableModel(prisma.category),
      (r, isNew) => ({
        ...(isNew ? { id: r.id, createdAt: dateOf(r.createdAt ?? r.updatedAt) } : {}),
        parentId: nullableStr(r.parentId), nameBn: str(r.nameBn), nameEn: str(r.nameEn),
        colorCode: str(r.colorCode, '#0f766e'),
        deletedAt: r.deleted ? dateOf(r.updatedAt) : null,
        updatedAt: dateOf(r.updatedAt),
      }),
    );

    // ---------- items ----------
    applied.items = await applyTable(
      (ch.items || []) as Rec[],
      asTableModel(prisma.item),
      (r, isNew) => ({
        ...(isNew ? { id: r.id, createdAt: dateOf(r.createdAt ?? r.updatedAt) } : {}),
        categoryId: nullableStr(r.categoryId), nameBn: str(r.nameBn), nameEn: str(r.nameEn),
        brand: str(r.brand), rackLocation: str(r.rackLocation), itemSystem: str(r.itemSystem, 'piece'),
        wholesaleRate: num(r.wholesaleRate), electricianMargin: num(r.electricianMargin, 8),
        retailMargin: num(r.retailMargin, 15), unitCapacity: num(r.unitCapacity, 1),
        capacityUnit: str(r.capacityUnit, 'gaj'), isShortage: !!r.isShortage,
        notes: str(r.notes), imagePath: str(r.imagePath),
        deletedAt: r.deleted ? dateOf(r.updatedAt) : null,
        updatedAt: dateOf(r.updatedAt),
      }),
    );

    // ---------- customers ----------
    applied.customers = await applyTable(
      (ch.customers || []) as Rec[],
      asTableModel(prisma.customer),
      (r, isNew) => ({
        ...(isNew ? { id: r.id, createdAt: dateOf(r.createdAt ?? r.updatedAt) } : {}),
        name: str(r.name), phone: str(r.phone), address: str(r.address),
        customerType: str(r.customerType, 'Customer'), notes: str(r.notes),
        deletedAt: r.deleted ? dateOf(r.updatedAt) : null,
        updatedAt: dateOf(r.updatedAt),
      }),
    );

    // ---------- dues (বাকি খাতা / মেমো) ----------
    applied.dues = await applyTable(
      (ch.dues || []) as Rec[],
      asTableModel(prisma.dueLedger),
      (r, isNew) => ({
        ...(isNew ? { id: r.id, createdAt: dateOf(r.createdAt ?? r.updatedAt) } : {}),
        customerId: nullableStr(r.customerId), customerName: str(r.customerName),
        customerPhone: str(r.customerPhone), customerType: str(r.customerType, 'Customer'),
        memoDetails: str(r.memoDetails), memoJson: nullableStr(r.memoJson),
        totalAmount: num(r.totalAmount), paidAmount: num(r.paidAmount), dueAmount: num(r.dueAmount),
        entryDate: dateOrNull(r.entryDate),
        deletedAt: r.deleted ? dateOf(r.updatedAt) : null,
        updatedAt: dateOf(r.updatedAt),
      }),
    );

    // ---------- returns (রিটার্ন/এক্সচেঞ্জ) ----------
    applied.returns = await applyTable(
      (ch.returns || []) as Rec[],
      asTableModel(prisma.returnsLog),
      (r, isNew) => ({
        ...(isNew ? { id: r.id, createdAt: dateOf(r.createdAt ?? r.updatedAt) } : {}),
        customerId: nullableStr(r.customerId), customerName: str(r.customerName),
        customerPhone: str(r.customerPhone), returnCondition: str(r.returnCondition, 'good'),
        returnedItems: str(r.returnedItems), returnedTotal: num(r.returnedTotal),
        exchangedItems: str(r.exchangedItems), exchangedTotal: num(r.exchangedTotal),
        netBalance: num(r.netBalance), settledCash: num(r.settledCash),
        settlementStatus: str(r.settlementStatus, 'Settled'), notes: str(r.notes),
        deletedAt: r.deleted ? dateOf(r.updatedAt) : null,
        updatedAt: dateOf(r.updatedAt),
      }),
    );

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
