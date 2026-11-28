// ============================================================
// স্টক গণিত — unitCapacity-সচেতন ইউনিট রূপান্তর (ফেজ ২)
// Golden Rule 6: rateMath-এর coil/pipe/packet/piece সিস্টেমের হুবহু
// সমান অনুপাত ব্যবহার করে — বেকারি ইউনিট নয়, বিক্রির ইউনিট থেকে
// বেস-ইউনিটে (কয়েল / পাইপ / বক্স / পিস) পরিমাণ বের করে।
// ============================================================
import type { ItemSystem, LocationType, MovementKind, TransferStatus } from './types';
import { TRANSFER_OK } from './transferStates';

/** বিক্রয়-ইউনিট স্ট্রিং (যেমন 'গজ (খুচরা)') থেকে ইউনিট-কীওয়ার্ড বের করে */
export type UnitKeyword = 'gaj' | 'meter' | 'feet' | 'coil' | 'piece' | 'box' | 'unknown';

export function parseUnitKeyword(unit: string): UnitKeyword {
  const u = (unit || '').trim();
  if (!u) return 'unknown';
  if (u.includes('কয়েল') || /coil/i.test(u)) return 'coil';
  if (u.includes('গজ') || /gaj|yard/i.test(u)) return 'gaj';
  if (u.includes('মিটার') || /met(e|)r/i.test(u)) return 'meter';
  if (u.includes('ফিট') || /feet|ft\b/i.test(u)) return 'feet';
  if (u.includes('বক্স') || /box/i.test(u)) return 'box';
  if (u.includes('পিস') || /piece|pcs/i.test(u)) return 'piece';
  return 'unknown';
}

/** বেস ইউনিটের বাংলা নাম — স্টক প্রদর্শনের জন্য */
export function baseUnitLabel(sys: ItemSystem): string {
  switch (sys) {
    case 'coil': return 'কয়েল';
    case 'pipe': return 'পাইপ';
    case 'packet': return 'বক্স';
    default: return 'পিস';
  }
}

export interface StockItemShape {
  itemSystem: ItemSystem;
  unitCapacity: number;
  capacityUnit: string; // 'gaj' | 'meter'
}

const r4 = (n: number): number => Math.round(n * 10000) / 10000;

/**
 * বিক্রির ইউনিটে পরিমাণ → বেস-ইউনিটে পরিমাণ।
 * rateMath.computeRates-এর অনুপাতের হুবহু আয়না:
 *   coil: 1 কয়েল = cap (gaj হলে) | cap*1.09361 (meter হলে); 1 গজ = 3 ফিট; 1 গজ = 0.9144 মিটার
 *   pipe: 1 পাইপ = cap ফিট; 1 গজ = 3 ফিট
 *   packet: 1 বক্স = cap পিস
 *   piece: পিস-ই বেস
 * অজানা ইউনিট → পরিমাণকে বেস-ইউনিট ধরে নেওয়া হয় (নিরাপদ ফলব্যাক — ডেটা হারায় না)।
 */
export function qtyToBase(item: StockItemShape, unit: string, qty: number): number {
  const cap = Math.max(0.01, Number(item.unitCapacity) || 1);
  const q = Number(qty) || 0;
  const kw = parseUnitKeyword(unit);
  switch (item.itemSystem) {
    case 'coil': {
      const totalGaj = item.capacityUnit === 'meter' ? cap * 1.09361 : cap;
      const totalMeter = item.capacityUnit === 'meter' ? cap : cap * 0.9144;
      const totalFeet = totalGaj * 3;
      if (kw === 'gaj') return r4(q / totalGaj);
      if (kw === 'meter') return r4(q / totalMeter);
      if (kw === 'feet') return r4(q / totalFeet);
      return r4(q); // কয়েল / unknown — বেস ধরে নাও
    }
    case 'pipe': {
      // 1 পাইপ = cap ফিট; 1 গজ = 3 ফিট
      if (kw === 'feet') return r4(q / cap);
      if (kw === 'gaj') return r4((q * 3) / cap);
      return r4(q); // পিস (পাইপ-ই) / unknown
    }
    case 'packet': {
      if (kw === 'piece') return r4(q / cap);
      if (kw === 'box') return r4(q);
      return r4(q); // unknown — বেস (বক্স) ধরে নাও
    }
    default: // piece
      return r4(q);
  }
}

// ---------- মুভমেন্টের দিক ----------

/** ইন-কাইন্ড (স্টক বাড়ায়) কি না */
export const IN_KINDS: ReadonlySet<MovementKind> = new Set([
  'purchase_in', 'transfer_in', 'return_in', 'adjust_in',
]);

/** মুভমেন্টের সাইন-ডেল্টা: in = +baseQty, out = −baseQty */
export function movementDelta(kind: MovementKind, baseQty: number): number {
  const b = Math.abs(Number(baseQty) || 0);
  return IN_KINDS.has(kind) ? r4(b) : -r4(b);
}

/** মুভমেন্ট-কাইন্ডের বাংলা লেবেল */
export const MOVEMENT_KIND_LABELS: Record<MovementKind, { icon: string; bn: string }> = {
  purchase_in: { icon: '⬇️', bn: 'কেনা ঢুকেছে' },
  sale_out: { icon: '🛒', bn: 'বিক্রি হয়েছে' },
  transfer_out: { icon: '🚚', bn: 'ট্রান্সফার-বাহির' },
  transfer_in: { icon: '📥', bn: 'ট্রান্সফার-ভিতর' },
  return_in: { icon: '↩️', bn: 'ফেরত এসেছে' },
  adjust_in: { icon: '➕', bn: 'সমন্বয়-বৃদ্ধি' },
  adjust_out: { icon: '➖', bn: 'সমন্বয়-হ্রাস' },
  damage_out: { icon: '💥', bn: 'নষ্ট/ক্ষতি' },
};

// ---------- ট্রান্সফার স্টেট-মেশিন ----------
// ম্যাপটি src/lib/transferStates.ts-এ — সার্ভার/সিঙ্ক/UI সবাই ওখান থেকে নেয় (ড্রিফ্ট-প্রুফ)
export const TRANSFER_TRANSITIONS: Record<TransferStatus, TransferStatus[]> = TRANSFER_OK;

export function transferCanGo(from: TransferStatus, to: TransferStatus): boolean {
  return (TRANSFER_TRANSITIONS[from] || []).includes(to);
}

// ---------- সাধারণ হেল্পার ----------

/** লোকেশন-জোড়ার কম্পোজিট স্ট্রিং (StockLevel-আইডি ও গ্রুপিং কী) */
export function levelKey(itemId: string, loc: { type: LocationType; id: string }): string {
  return `${itemId}::${loc.type}:${loc.id}`;
}

/** স্টক কম কি না — minQty > 0 হলেই অ্যালার্ট */
export function isLowStock(qty: number, minQty: number): boolean {
  return Number(minQty) > 0 && Number(qty) <= Number(minQty);
}

/** মুভমেন্ট-তালিকা থেকে ব্যালেন্স বের করা (সত্যের উৎস — recompute এটা ব্যবহার করে) */
export function sumMovements(
  movements: { kind: MovementKind; baseQty: number }[]
): number {
  return r4(movements.reduce((s, m) => s + movementDelta(m.kind, m.baseQty), 0));
}
