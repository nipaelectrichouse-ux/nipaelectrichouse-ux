// ============================================================
// রেট ক্যালকুলেশন ইঞ্জিন — PHP অ্যাপের হুবহু লজিক
// ws = wholesale_rate, multRet = 1 + retail_margin/100
// cap = max(0.01, unit_capacity)
// ============================================================
import type { ItemSystem } from './types';

export interface ItemRates {
  sys: ItemSystem;
  ws: number;
  cap: number;
  multRet: number;
  discountPct: number;
  // coil
  wsCoil: number; wsGaj: number; wsMeter: number; wsFeet: number;
  retCoil: number; retGaj: number; retMeter: number; retFeet: number;
  // pipe
  wsPipe: number; wsPipeFeet: number; wsPipeGaj: number;
  retPipe: number; retPipeFeet: number; retPipeGaj: number;
  // packet
  wsBox: number; wsPiece: number;
  retBox: number; retPiece: number;
}

export interface UnitOption {
  unit: string;
  rate: number;
  wsSecret: boolean; // প্রাইভেসি মোডে লুকানো পাইকারি অপশন
}

export function computeRates(
  itemSystem: ItemSystem,
  wholesaleRate: number,
  retailMargin: number,
  unitCapacity: number,
  capacityUnit: string
): ItemRates {
  const ws = wholesaleRate || 0;
  const multRet = 1 + (retailMargin || 0) / 100;
  const cap = Math.max(0.01, unitCapacity || 1);
  const retBase = ws * multRet;
  const discountPct = retBase > 0 ? Math.round(((retBase - ws) / retBase) * 1000) / 10 : 0;

  // coil (তার/কেবল) — গজ ⇄ মিটার ⇄ ফিট
  const totalGaj = capacityUnit === 'meter' ? cap * 1.09361 : cap;
  const totalMeter = capacityUnit === 'meter' ? cap : cap * 0.9144;
  const totalFeet = totalGaj * 3;

  const wsCoil = ws;
  const wsGaj = ws / totalGaj;
  const wsMeter = ws / totalMeter;
  const wsFeet = ws / totalFeet;
  const retCoil = ws * multRet;
  const retGaj = wsGaj * multRet;
  const retMeter = wsMeter * multRet;
  const retFeet = wsFeet * multRet;

  // pipe (পাইপ)
  const wsPipe = ws;
  const wsPipeFeet = wsPipe / cap;
  const wsPipeGaj = wsPipeFeet * 3;
  const retPipe = ws * multRet;
  const retPipeFeet = retPipe / cap;
  const retPipeGaj = retPipeFeet * 3;

  // packet (প্যাকেট/বক্স)
  const wsBox = ws;
  const wsPiece = ws / cap;
  const retBox = ws * multRet;
  const retPiece = wsPiece * multRet;

  return {
    sys: itemSystem, ws, cap, multRet, discountPct,
    wsCoil, wsGaj, wsMeter, wsFeet, retCoil, retGaj, retMeter, retFeet,
    wsPipe, wsPipeFeet, wsPipeGaj, retPipe, retPipeFeet, retPipeGaj,
    wsBox, wsPiece, retBox, retPiece,
  };
}

/** ইনলাইন ক্যালকুলেটরের unit ড্রপডাউন অপশন (PHP-র হুবহু ক্রম) */
export function unitOptions(r: ItemRates): UnitOption[] {
  const o = (unit: string, rate: number, wsSecret = false): UnitOption => ({
    unit, rate: Math.round(rate * 10000) / 10000, wsSecret,
  });
  switch (r.sys) {
    case 'coil':
      return [
        o('গজ (খুচরা)', r.retGaj), o('মিটার (খুচরা)', r.retMeter),
        o('ফিট (খুচরা)', r.retFeet), o('কয়েল (খুচরা)', r.retCoil),
        o('কয়েল (পাইকারি)', r.wsCoil, true), o('গজ (পাইকারি)', r.wsGaj, true),
      ];
    case 'pipe':
      return [
        o('পিস (খুচরা)', r.retPipe), o('ফিট (খুচরা)', r.retPipeFeet),
        o('গজ (খুচরা)', r.retPipeGaj),
        o('পিস (পাইকারি)', r.wsPipe, true), o('ফিট (পাইকারি)', r.wsPipeFeet, true),
      ];
    case 'packet':
      return [
        o('পিস (খুচরা)', r.retPiece), o('বক্স (খুচরা)', r.retBox),
        o('বক্স (পাইকারি)', r.wsBox, true), o('পিস (পাইকারি)', r.wsPiece, true),
      ];
    default: // piece
      return [o('পিস (খুচরা)', r.retPiece), o('পিস (পাইকারি)', r.wsPiece, true)];
  }
}

/** কার্ডে দেখানো রেট লাইনসমূহ [label, value] */
export function cardRateLines(r: ItemRates): { wsLines: [string, string][]; retLines: [string, string][] } {
  const f = (n: number) => '৳' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  switch (r.sys) {
    case 'coil':
      return {
        wsLines: [
          [`পাইকারি কয়েল (${r.cap}):`, f(r.wsCoil)], [`পাইকারি গজ রেট:`, f(r.wsGaj)],
          [`পাইকারি মিটার রেট:`, f(r.wsMeter)], [`পাইকারি ফিট রেট:`, f(r.wsFeet)],
        ],
        retLines: [
          [`খুচরা কয়েল (${r.cap}):`, f(r.retCoil)], [`খুচরা গজ রেট:`, f(r.retGaj)],
          [`খুচরা মিটার রেট:`, f(r.retMeter)], [`খুচরা ফিট রেট:`, f(r.retFeet)],
        ],
      };
    case 'pipe':
      return {
        wsLines: [
          [`পাইকারি পাইপ (${r.cap} ft):`, f(r.wsPipe)], [`পাইকারি ফিট রেট:`, f(r.wsPipeFeet)],
          [`পাইকারি গজ রেট:`, f(r.wsPipeGaj)],
        ],
        retLines: [
          [`খুচরা পাইপ (${r.cap} ft):`, f(r.retPipe)], [`খুচরা ফিট রেট:`, f(r.retPipeFeet)],
          [`খুচরা গজ রেট:`, f(r.retPipeGaj)],
        ],
      };
    case 'packet':
      return {
        wsLines: [[`পাইকারি বক্স (${r.cap}):`, f(r.wsBox)], ['পাইকারি পিস রেট:', f(r.wsPiece)]],
        retLines: [[`খুচরা বক্স (${r.cap}):`, f(r.retBox)], ['খুচরা পিস রেট:', f(r.retPiece)]],
      };
    default:
      return {
        wsLines: [['পাইকারি পিস রেট:', f(r.ws)]],
        retLines: [['খুচরা পিস রেট:', f(r.ws * r.multRet)]],
      };
  }
}
