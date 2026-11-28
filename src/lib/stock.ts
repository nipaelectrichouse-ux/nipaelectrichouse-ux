'use client';

// ============================================================
// স্টক ইঞ্জিন (ফেজ ২) — সব স্টক-পরিবর্তন এক দরজা দিয়ে যায়
// ------------------------------------------------------------
// নীতি (Golden Rule 8):
//  • স্টকের সত্য = stockMovements (append-only) — কখনো মুছে বা
//    এডিট করা হয় না; balance = সব মুভমেন্টের যোগফল।
//  • StockLevel.qty শুধু দ্রুত-পড়ার ক্যাশ — লোকাল মিউটেশনে বাড়ে-কমে,
//    সিঙ্ক-পুলের পরে recomputeFromMovements() দিয়ে পুনর্গণনা হয়।
//  • সব লেখা Dexie transaction-এ — মুভমেন্ট + লেভেল একসাথে আসে/যায়।
// ============================================================
import { db, dirty } from './dexie/db';
import { genId } from './format';
import { audit } from './authClient';
import { useAuthStore } from './authClient';
import { qtyToBase, baseUnitLabel, levelKey, movementDelta, isLowStock, transferCanGo } from './stockMath';
import type {
  ItemRec, LocationType, MovementKind, StockLevelRec, StockMovementRec, StockLocation,
  ShopRec, WarehouseRec, StockTransferRec, TransferStatus, StockAdjustRec, TransferItem,
} from './types';

// ---------- প্রসঙ্গ (কে লিখছে) ----------

function currentUserName(): string {
  return useAuthStore.getState().user?.name || 'অজানা ইউজার';
}
function currentUserId(): string | null {
  return useAuthStore.getState().user?.userId ?? null;
}

// ---------- পড়ার হেল্পার ----------

export async function getLevel(itemId: string, loc: StockLocation): Promise<StockLevelRec | undefined> {
  return db.stockLevels.get(levelKey(itemId, loc));
}

/** আইটেম × লোকেশনের বর্তমান স্টক (লেভেল-ক্যাশ; না থাকলে মুভমেন্ট-যোগফল) */
export async function getQty(itemId: string, loc: StockLocation): Promise<number> {
  const lvl = await getLevel(itemId, loc);
  if (lvl) return lvl.qty;
  const movements = await db.stockMovements
    .where('[itemId+locationType+locationId]').equals([itemId, loc.type, loc.id]).toArray();
  return movements.reduce((s, m) => s + movementDelta(m.kind, m.baseQty), 0);
}

// ---------- মূল: মুভমেন্ট প্রয়োগ ----------

export interface MovementInput {
  item: ItemRec;
  loc: StockLocation;
  kind: MovementKind;
  /** বিক্রির ইউনিটে পরিমাণ (যেমন গজ/পিস) — qtyToBase রূপান্তর করবে */
  qty: number;
  unit: string;
  refType: string;
  refId?: string | null;
  note?: string;
  /** নির্দিষ্ট-আইডি (ডিডুপ-গার্ড): ট্রান্সফার/গণনার পায়ায় স্থির আইডি —
   *  দুই ডিভাইস একই কাজ করলেও INSERT IGNORE + লোকাল পুট-ওভাররাইটে ডাবল-হিসাব হয় না */
  movementId?: string;
}

/** একটি স্টক-মুভমেন্ট লিখে লেভেল-ক্যাশ বাড়ায়/কমায়। রিটার্ন = নতুন ব্যালেন্স। */
export async function applyMovement(input: MovementInput): Promise<{ balanceAfter: number; movementId: string }> {
  let out = { balanceAfter: 0, movementId: '' };
  await db.transaction('rw', db.stockMovements, db.stockLevels, async () => {
    out = await applyMovementInTx(input);
  });
  return out;
}

/** ম্যানুয়াল স্টক-এন্ট্রি (ম্যানেজার+): মাল ঢুকানো / নষ্ট লেখা */
export async function applyManualMovement(
  item: ItemRec, loc: StockLocation, kind: MovementKind, baseQty: number, note: string
): Promise<{ balanceAfter: number; movementId: string }> {
  const { balanceAfter, movementId } = await applyMovement({
    item, loc, kind,
    qty: Math.abs(baseQty),
    unit: baseUnitLabel(item.itemSystem), // বেস ইউনিট — রূপান্তর অনুপাত 1:1
    refType: 'manual',
    note,
  });
  await audit(kind === 'damage_out' ? 'damage' : 'adjust', 'StockMovement', movementId, {
    after: { item: item.nameBn, kind, baseQty, balanceAfter, note },
  });
  return { balanceAfter, movementId };
}

/** ওপেনিং স্টক (প্রথমবার মাল বসানো) — adjust_in মুভমেন্ট, refType 'opening' */
export async function setOpeningStock(item: ItemRec, loc: StockLocation, baseQty: number): Promise<number> {
  const existing = await getLevel(item.id, loc);
  const current = existing?.qty ?? 0;
  if (Math.abs(baseQty - current) < 0.00005) return current;
  const kind: MovementKind = baseQty > current ? 'adjust_in' : 'adjust_out';
  const diff = Math.abs(baseQty - current);
  const { balanceAfter } = await applyMovement({
    item, loc, kind,
    qty: diff, unit: baseUnitLabel(item.itemSystem),
    refType: 'opening',
    note: 'প্রারম্ভিক স্টক সেট',
  });
  await audit('adjust', 'StockMovement', null, { after: { item: item.nameBn, opening: baseQty, at: loc } });
  return balanceAfter;
}

/** minQty বদলানো (লোকেশন-স্পেসিফিক) */
export async function setMinQty(itemId: string, loc: StockLocation, minQty: number): Promise<void> {
  const key = levelKey(itemId, loc);
  const now = Date.now();
  // ⚠ tx-স্কোপে যেসব টেবিল পড়া হয় সেগুলোও রাখতে হয় (Dexie নিয়ম) — নাহলে NotFoundError
  await db.transaction('rw', db.stockLevels, db.stockMovements, async () => {
    const lvl = await db.stockLevels.get(key);
    if (lvl && !lvl.deleted) {
      await db.stockLevels.put(dirty({ ...lvl, minQty: Math.max(0, Number(minQty) || 0) }));
    } else {
      const movements = await db.stockMovements
        .where('[itemId+locationType+locationId]').equals([itemId, loc.type, loc.id]).toArray();
      const qty = movements.reduce((s, m) => s + movementDelta(m.kind, m.baseQty), 0);
      await db.stockLevels.put(dirty({
        id: key, itemId, locationType: loc.type, locationId: loc.id,
        qty, minQty: Math.max(0, Number(minQty) || 0),
        synced: 0, updatedAt: now, deleted: 0,
      }));
    }
  });
}

// ---------- সিঙ্কের পরের পুনর্গণনা ----------

/**
 * পুল করা মুভমেন্টগুলো লোকালে ঢুকেছে — যেসব আইটেম×লোকেশন ছোঁয়া হয়েছে
 * তাদের StockLevel.qty আবার মুভমেন্ট-লেজার থেকে গণনা করা হয় (সত্যের উৎস)।
 * লোকাল ডার্টি লেভেল-রো-ও পুনর্গণিত মান পায় (লোকাল মুভমেন্টও যোগফলে আছে)।
 */
export async function recomputeLevelsFor(touched: { itemId: string; loc: StockLocation }[]): Promise<void> {
  if (touched.length === 0) return;
  const now = Date.now();
  // ⚠ db.items পড়া হয় নিচে (minQty ডিফল্ট) — tx-স্কোপে রাখতেই হবে (Dexie নিয়ম)
  await db.transaction('rw', db.stockLevels, db.stockMovements, db.items, async () => {
    for (const { itemId, loc } of touched) {
      const movements = await db.stockMovements
        .where('[itemId+locationType+locationId]').equals([itemId, loc.type, loc.id])
        .filter(m => !m.deleted).toArray();
      const qty = Math.round(movements.reduce((s, m) => s + movementDelta(m.kind, m.baseQty), 0) * 10000) / 10000;
      const key = levelKey(itemId, loc);
      const lvl = await db.stockLevels.get(key);
      if (lvl && !lvl.deleted) {
        if (Math.abs(lvl.qty - qty) > 0.00005) {
          await db.stockLevels.put(dirty({ ...lvl, qty }));
        }
      } else if (movements.length > 0) {
        const item = await db.items.get(itemId);
        await db.stockLevels.put(dirty({
          id: key, itemId, locationType: loc.type, locationId: loc.id,
          qty, minQty: Number(item?.minQty) || 0,
          synced: 0, updatedAt: now, deleted: 0,
        }));
      }
    }
  });
}

// ---------- ট্রান্সফার ফ্লো ----------

function chalanNo(): string {
  const d = new Date();
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const rnd = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `TRF-${ymd}-${rnd}`;
}

export interface NewTransferInput {
  from: StockLocation;
  to: StockLocation;
  items: TransferItem[];
  note: string;
}

/** নতুন ট্রান্সফার-রিকোয়েস্ট (status: requested) */
export async function createTransfer(input: NewTransferInput): Promise<StockTransferRec> {
  if (input.from.type === input.to.type && input.from.id === input.to.id) {
    throw new Error('উৎস ও গন্তব্য একই হতে পারে না / Source and destination cannot be same');
  }
  if (input.items.length === 0) throw new Error('অন্তত একটি আইটেম দিন / Add at least one item');
  for (const it of input.items) {
    if (!it.itemId || !(it.qty > 0)) throw new Error('প্রতিটি আইটেমের পরিমাণ ০-এর বেশি দিন');
  }
  const now = Date.now();
  const rec: StockTransferRec = dirty({
    id: genId(),
    fromType: input.from.type, fromId: input.from.id,
    toType: input.to.type, toId: input.to.id,
    status: 'requested',
    items: JSON.stringify(input.items),
    chalanNo: chalanNo(),
    note: (input.note || '').slice(0, 200),
    requestedById: currentUserId(),
    requestedByName: currentUserName(),
    approvedById: null, approvedByName: '',
    receivedById: null, receivedByName: '',
    createdAt: new Date().toISOString(),
    synced: 0, updatedAt: now, deleted: 0,
  });
  await db.stockTransfers.put(rec);
  await audit('create', 'StockTransfer', rec.id, {
    after: { chalanNo: rec.chalanNo, items: input.items.length, from: input.from, to: input.to },
  });
  return rec;
}

async function itemsOfTransfer(t: StockTransferRec): Promise<{ rec: StockTransferRec; list: TransferItem[]; itemMap: Map<string, ItemRec> }> {
  const list = JSON.parse(t.items || '[]') as TransferItem[];
  const ids = list.map(x => x.itemId).filter(Boolean);
  const itemRows = ids.length ? await db.items.bulkGet(ids) : [];
  const itemMap = new Map<string, ItemRec>();
  itemRows.forEach(r => { if (r && !r.deleted) itemMap.set(r.id, r); });
  return { rec: t, list, itemMap };
}

/** ট্রান্সফার স্টেট-ট্রানজিশন — স্টক-মুভমেন্টসহ যথাযথ পর্বে স্বয়ংক্রিয় প্রয়োগ করে */
export async function transitionTransfer(
  id: string, to: TransferStatus
): Promise<{ ok: boolean; error?: string }> {
  const t = await db.stockTransfers.get(id);
  if (!t || t.deleted) return { ok: false, error: 'ট্রান্সফার পাওয়া যায়নি' };
  if (!transferCanGo(t.status, to)) {
    return { ok: false, error: `${t.status} অবস্থা থেকে ${to} যাওয়া যায় না` };
  }
  const { list, itemMap } = await itemsOfTransfer(t);
  const now = Date.now();

  // in_transit = উৎস থেকে মাল বের হলো (transfer_out)
  if (to === 'in_transit') {
    const fromLoc = { type: t.fromType, id: t.fromId } as StockLocation;
    await db.transaction('rw', db.stockMovements, db.stockLevels, async () => {
      for (const it of list) {
        const item = itemMap.get(it.itemId);
        if (!item) continue; // আইটেম মুছে গেলে মুভমেন্ট স্কিপ — হিসাব বাকি রেকর্ডে থাকে
        await applyMovementInTx({
          item, loc: fromLoc, kind: 'transfer_out',
          qty: it.qty, unit: it.baseUnit,
          refType: 'transfer', refId: t.id, note: `চালান ${t.chalanNo}`,
          movementId: `mv_${t.id}_out_${it.itemId}`, // ডিটারমিনিস্টিক — ডাবল-ডিসপ্যাচ প্রতিরোধ
        });
      }
    });
  }

  // received = গন্তব্যে মাল ঢুকল (transfer_in)
  if (to === 'received') {
    const toLoc = { type: t.toType, id: t.toId } as StockLocation;
    await db.transaction('rw', db.stockMovements, db.stockLevels, async () => {
      for (const it of list) {
        const item = itemMap.get(it.itemId);
        if (!item) continue;
        await applyMovementInTx({
          item, loc: toLoc, kind: 'transfer_in',
          qty: it.qty, unit: it.baseUnit,
          refType: 'transfer', refId: t.id, note: `চালান ${t.chalanNo} গৃহীত`,
          movementId: `mv_${t.id}_in_${it.itemId}`, // ডিটারমিনিস্টিক — ডাবল-রিসিভ প্রতিরোধ
        });
      }
    });
  }

  const patch: Partial<StockTransferRec> = { status: to };
  if (to === 'approved') { patch.approvedById = currentUserId(); patch.approvedByName = currentUserName(); }
  if (to === 'received') { patch.receivedById = currentUserId(); patch.receivedByName = currentUserName(); }
  await db.stockTransfers.put(dirty({ ...t, ...patch }));
  await audit(`transfer_${to}`, 'StockTransfer', t.id, { after: { chalanNo: t.chalanNo, status: to } });
  return { ok: true };
}

/** transaction-ভিতরিক মুভমেন্ট-রাইটার — নিজে tx খোলে না; কল-করা tx-এ যুক্ত হয়
 *  (transitionTransfer-এর এক টিক্লোজারে অনেকগুলো মুভমেন্ট একসাথে বসে)।
 *  বেঁকে গেলে পুরো tx রোলব্যাক — মুভমেন্ট+লেভেল কখনো আলাদা হাফ-রাইট হয় না। */
async function applyMovementInTx(input: MovementInput): Promise<{ balanceAfter: number; movementId: string }> {
  const { item, loc, kind } = input;
  const baseQty = qtyToBase(item, input.unit, input.qty);
  const delta = movementDelta(kind, baseQty);
  const now = Date.now();
  const key = levelKey(item.id, loc);
  const lvl = await db.stockLevels.get(key);
  const current = lvl && !lvl.deleted ? lvl.qty : 0;
  const balanceAfter = Math.round((current + delta) * 10000) / 10000;
  const movementId = input.movementId || genId();
  // ডিটারমিনিস্টিক-আইডির ক্ষেত্রে আগের-ই রো থাকলে (দুই ডিভাইস/পুনঃচেষ্টা) সেটি আবার লেখা হয় —
  // ভার্চুয়ালি আইডেম্পোটেন্ট; লেভেল-ক্যাশ তাই ডাবল-বাড়ে না
  const existing = input.movementId ? await db.stockMovements.get(input.movementId) : undefined;
  if (existing) {
    return { balanceAfter: current, movementId: existing.id };
  }

  const mv: StockMovementRec = dirty({
    id: movementId,
    itemId: item.id,
    locationType: loc.type,
    locationId: loc.id,
    kind,
    qty: Math.abs(Number(input.qty)) || 0,
    unit: input.unit,
    baseQty: Math.abs(baseQty),
    balanceAfter,
    refType: input.refType,
    refId: input.refId ?? null,
    userId: currentUserId(),
    userName: currentUserName(),
    note: (input.note || '').slice(0, 200),
    at: now,
    synced: 0, updatedAt: now, deleted: 0,
  });
  await db.stockMovements.put(mv);

  if (lvl && !lvl.deleted) {
    await db.stockLevels.put(dirty({ ...lvl, qty: balanceAfter }));
  } else {
    await db.stockLevels.put(dirty({
      id: key,
      itemId: item.id,
      locationType: loc.type,
      locationId: loc.id,
      qty: balanceAfter,
      minQty: Number(item.minQty) || 0,
      synced: 0, updatedAt: now, deleted: 0,
    }));
  }
  return { balanceAfter, movementId };
}

// ---------- মাল গণনা (Adjust) ----------

export async function requestStockCount(
  item: ItemRec, loc: StockLocation, countedQty: number, note: string
): Promise<StockAdjustRec> {
  const systemQty = await getQty(item.id, loc);
  const rec: StockAdjustRec = dirty({
    id: genId(),
    itemId: item.id, itemName: item.nameBn,
    locationType: loc.type, locationId: loc.id,
    countedQty: Number(countedQty) || 0,
    systemQty,
    diffQty: Math.round(((Number(countedQty) || 0) - systemQty) * 10000) / 10000,
    note: (note || '').slice(0, 200),
    status: 'pending',
    requestedById: currentUserId(), requestedByName: currentUserName(),
    approvedById: null, approvedByName: '',
    createdAt: new Date().toISOString(),
    synced: 0, updatedAt: Date.now(), deleted: 0,
  });
  await db.stockAdjusts.put(rec);
  await audit('create', 'StockAdjust', rec.id, {
    after: { item: item.nameBn, countedQty: rec.countedQty, systemQty: rec.systemQty, diff: rec.diffQty },
  });
  return rec;
}

export async function decideStockCount(
  id: string, decision: 'approved' | 'rejected'
): Promise<{ ok: boolean; error?: string }> {
  const adj = await db.stockAdjusts.get(id);
  if (!adj || adj.deleted) return { ok: false, error: 'গণনা-রিকোয়েস্ট পাওয়া যায়নি' };
  if (adj.status !== 'pending') return { ok: false, error: 'এটি আগেই নিষ্পত্তি হয়েছে' };

  if (decision === 'approved') {
    const item = await db.items.get(adj.itemId);
    if (!item || item.deleted) {
      await db.stockAdjusts.put(dirty({ ...adj, status: 'rejected' }));
      return { ok: false, error: 'আইটেমটি খুঁজে পাওয়া যায়নি — রিজেক্ট করা হলো' };
    }
    const loc = { type: adj.locationType, id: adj.locationId } as StockLocation;
    const diff = adj.diffQty;
    if (Math.abs(diff) > 0.00005) {
      const kind: MovementKind = diff > 0 ? 'adjust_in' : 'adjust_out';
      await applyMovementInTxWrapper({
        item, loc, kind,
        qty: Math.abs(diff), unit: baseUnitLabel(item.itemSystem),
        refType: 'adjust', refId: adj.id,
        note: `গণনা অনুমোদন (${adj.countedQty} বনাম ${adj.systemQty})`,
        movementId: `mv_${adj.id}_adj`, // ডিটারমিনিস্টিক — দুই ম্যানেজার অনুমোদন করলেও একবারই লেখা হবে
      });
    }
    await db.stockAdjusts.put(dirty({
      ...adj, status: 'approved',
      approvedById: currentUserId(), approvedByName: currentUserName(),
    }));
    await audit('approve', 'StockAdjust', adj.id, { after: { diff, countedQty: adj.countedQty } });
  } else {
    await db.stockAdjusts.put(dirty({
      ...adj, status: 'rejected',
      approvedById: currentUserId(), approvedByName: currentUserName(),
    }));
    await audit('reject', 'StockAdjust', adj.id, {});
  }
  return { ok: true };
}

/** applyMovement-কে decide-ফ্লো থেকে ডাকার প্যাকেজ (tx-বিহীন সরল ভার্সন দরকার নেই —
 *  applyMovementInTx-এর মতোই, কিন্তু আলাদা tx-এ) */
async function applyMovementInTxWrapper(input: MovementInput): Promise<void> {
  await db.transaction('rw', db.stockMovements, db.stockLevels, async () => {
    await applyMovementInTx(input);
  });
}

// ---------- কম-স্টক সাহায্যকারী ----------

export interface LowStockRow {
  itemId: string;
  nameBn: string;
  qty: number;
  minQty: number;
  baseUnit: string;
}

/** একটি লোকেশনে কম-স্টক আইটেমগুলো */
export function lowStockAt(
  levels: StockLevelRec[],
  items: ItemRec[],
  loc: StockLocation
): LowStockRow[] {
  const itemMap = new Map(items.map(i => [i.id, i]));
  return levels
    .filter(l => l.locationType === loc.type && l.locationId === loc.id && !l.deleted)
    .map(l => ({ l, item: itemMap.get(l.itemId) }))
    .filter((x): x is { l: StockLevelRec; item: ItemRec } => !!x.item && !x.item.deleted && isLowStock(x.l.qty, x.l.minQty))
    .map(({ l, item }) => ({
      itemId: item.id,
      nameBn: item.nameBn,
      qty: l.qty,
      minQty: l.minQty,
      baseUnit: baseUnitLabel(item.itemSystem),
    }))
    .sort((a, b) => (a.qty / (a.minQty || 1)) - (b.qty / (b.minQty || 1)));
}

/** আইটেমটি এই লোকেশনে কম-স্টক কি না (OrderList-অটো-এন্ট্রির জন্য) */
export function itemLowAt(levels: StockLevelRec[], itemId: string, loc: StockLocation): boolean {
  const l = levels.find(x => x.id === levelKey(itemId, loc) && !x.deleted);
  return !!l && isLowStock(l.qty, l.minQty);
}

/** লোকেশনের নাম (shop/warehouse রেকর্ড থেকে) */
export function locationLabel(
  loc: StockLocation,
  shops: ShopRec[],
  warehouses: WarehouseRec[]
): string {
  if (loc.type === 'shop') {
    const s = shops.find(x => x.id === loc.id);
    return s ? `🏪 ${s.name}` : '🏪 দোকান';
  }
  const w = warehouses.find(x => x.id === loc.id);
  return w ? `🏭 ${w.name}` : '🏭 গুদাম';
}

export type { LocationType, StockLocation, ShopRec, WarehouseRec };
