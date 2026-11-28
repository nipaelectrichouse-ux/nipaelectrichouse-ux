// ============================================================
// স্টক-গণিত টেস্ট (ফেজ ২) — qtyToBase রূপান্তর rateMath-এর
// অনুপাতের সাথে মিলবে (Golden Rule 6: unitCapacity সিস্টেম)
// ============================================================
import { describe, expect, test } from 'bun:test';
import {
  qtyToBase, parseUnitKeyword, movementDelta, isLowStock,
  sumMovements, levelKey, transferCanGo, baseUnitLabel,
} from '../src/lib/stockMath';
import { transferSyncAllowed, transferAllowed } from '../src/lib/transferStates';

const coil100 = { itemSystem: 'coil' as const, unitCapacity: 100, capacityUnit: 'gaj' };
const coil100m = { itemSystem: 'coil' as const, unitCapacity: 100, capacityUnit: 'meter' };
const pipe20 = { itemSystem: 'pipe' as const, unitCapacity: 20, capacityUnit: 'ft' };
const box10 = { itemSystem: 'packet' as const, unitCapacity: 10, capacityUnit: '' };
const piece = { itemSystem: 'piece' as const, unitCapacity: 1, capacityUnit: '' };

describe('parseUnitKeyword — ইউনিট পার্স', () => {
  test('বাংলা কীওয়ার্ডগুলো সঠিকভাবে ধরে', () => {
    expect(parseUnitKeyword('গজ (খুচরা)')).toBe('gaj');
    expect(parseUnitKeyword('মিটার (খুচরা)')).toBe('meter');
    expect(parseUnitKeyword('ফিট (খুচরা)')).toBe('feet');
    expect(parseUnitKeyword('কয়েল (পাইকারি)')).toBe('coil');
    expect(parseUnitKeyword('পিস (খুচরা)')).toBe('piece');
    expect(parseUnitKeyword('বক্স (খুচরা)')).toBe('box');
  });
  test('ইংরেজি কীওয়ার্ডও ধরে (পুরনো ডাটা/স্ক্যানার)', () => {
    expect(parseUnitKeyword('coil')).toBe('coil');
    expect(parseUnitKeyword('gaj')).toBe('gaj');
    expect(parseUnitKeyword('yard')).toBe('gaj');
    expect(parseUnitKeyword('feet')).toBe('feet');
    expect(parseUnitKeyword('ft')).toBe('feet');
    expect(parseUnitKeyword('box')).toBe('box');
    expect(parseUnitKeyword('pcs')).toBe('piece');
  });
  test('খালি/অজানা → unknown', () => {
    expect(parseUnitKeyword('')).toBe('unknown');
    expect(parseUnitKeyword('অদ্ভুত ইউনিট')).toBe('unknown');
  });
});

describe('qtyToBase — coil (১ কয়েল = ১০০ গজ)', () => {
  test('১ কয়েল = ১ কয়েল (বেস)', () => {
    expect(qtyToBase(coil100, 'কয়েল (পাইকারি)', 1)).toBe(1);
  });
  test('১০০ গজ = ১ কয়েল', () => {
    expect(qtyToBase(coil100, 'গজ (খুচরা)', 100)).toBe(1);
  });
  test('৫০ গজ = ০.৫ কয়েল', () => {
    expect(qtyToBase(coil100, 'গজ (খুচরা)', 50)).toBe(0.5);
  });
  test('ঋণাত্মক গজ → ঋণাত্মক বেস (ওভারসোল্ড-সমতা রক্ষা)', () => {
    expect(qtyToBase(coil100, 'গজ (খুচরা)', -50)).toBe(-0.5);
  });
  test('৯১.৪৪ মিটার ≈ ১ কয়েল (১ গজ = ০.৯১৪৪ মিটার)', () => {
    const v = qtyToBase(coil100, 'মিটার (খুচরা)', 91.44);
    expect(Math.abs(v - 1)).toBeLessThan(0.001);
  });
  test('৩০০ ফিট = ১ কয়েল (১ গজ = ৩ ফিট)', () => {
    expect(qtyToBase(coil100, 'ফিট (খুচরা)', 300)).toBe(1);
  });
  test('মিটার-ক্যাপাসিটি কয়েল: ১০০ মিটার = ১ কয়েল', () => {
    expect(qtyToBase(coil100m, 'মিটার (খুচরা)', 100)).toBe(1);
  });
  test('মিটার-ক্যাপাসিটি: ১০৯.৩৬১ গজ ≈ ১ কয়েল', () => {
    const v = qtyToBase(coil100m, 'গজ (খুচরা)', 109.361);
    expect(Math.abs(v - 1)).toBeLessThan(0.001);
  });
});

describe('qtyToBase — pipe (১ পাইপ = ২০ ফিট)', () => {
  test('২০ ফিট = ১ পাইপ', () => {
    expect(qtyToBase(pipe20, 'ফিট (খুচরা)', 20)).toBe(1);
  });
  test('১ গজ = ৩ ফিট → ২০/৩ গজ ≈ ১ পাইপ', () => {
    const v = qtyToBase(pipe20, 'গজ (খুচরা)', 20 / 3);
    expect(Math.abs(v - 1)).toBeLessThan(0.001);
  });
  test('পিস = পাইপ-ই বেস', () => {
    expect(qtyToBase(pipe20, 'পিস (খুচরা)', 3)).toBe(3);
  });
});

describe('qtyToBase — packet (১ বক্স = ১০ পিস)', () => {
  test('১০ পিস = ১ বক্স', () => {
    expect(qtyToBase(box10, 'পিস (খুচরা)', 10)).toBe(1);
  });
  test('১ বক্স = ১ বক্স', () => {
    expect(qtyToBase(box10, 'বক্স (খুচরা)', 1)).toBe(1);
  });
  test('২৫ পিস = ২.৫ বক্স', () => {
    expect(qtyToBase(box10, 'পিস (খুচরা)', 25)).toBe(2.5);
  });
});

describe('qtyToBase — piece', () => {
  test('পিস = পিস (১:১)', () => {
    expect(qtyToBase(piece, 'পিস (খুচরা)', 7)).toBe(7);
  });
});

describe('qtyToBase — সীমা/ফলব্যাক', () => {
  test('unitCapacity ০ হলে ১ ধরা হয় (rateMath-এর মতো) — ১০০ গজ = ১০০ "কয়েল"', () => {
    const weird = { itemSystem: 'coil' as const, unitCapacity: 0, capacityUnit: 'gaj' };
    expect(qtyToBase(weird, 'গজ (খুচরা)', 100)).toBe(100);
  });
  test('অজানা ইউনিট → পরিমাণকে বেস ধরে (ডেটা হারায় না)', () => {
    expect(qtyToBase(piece, 'random-unit', 5)).toBe(5);
  });
  test('ঋণাত্মক/NaN পরিমাণ → ০', () => {
    expect(qtyToBase(piece, 'পিস (খুচরা)', NaN)).toBe(0);
    expect(qtyToBase(piece, 'পিস (খুচরা)', -3)).toBe(-3); // ঋণ অনুমোদিত (ওভারসোল্ড-গণনার সমতা)
  });
});

describe('movementDelta — দিক ও সাইন', () => {
  test('in-কাইন্ড ধনাত্মক, out-কাইন্ড ঋণাত্মক', () => {
    expect(movementDelta('purchase_in', 2)).toBe(2);
    expect(movementDelta('return_in', 0.5)).toBe(0.5);
    expect(movementDelta('transfer_in', 3)).toBe(3);
    expect(movementDelta('adjust_in', 1.25)).toBe(1.25);
    expect(movementDelta('sale_out', 2)).toBe(-2);
    expect(movementDelta('transfer_out', 0.5)).toBe(-0.5);
    expect(movementDelta('adjust_out', 1.25)).toBe(-1.25);
    expect(movementDelta('damage_out', 3)).toBe(-3);
  });
  test('অজানা kind → ঋণাত্মক (fail-closed: ভুল টাইপো স্টক বাড়াতে পারবে না)', () => {
    expect(movementDelta('sale_in' as never, 5)).toBe(-5);
    expect(movementDelta('' as never, 5)).toBe(-5);
  });
  test('ঋণাত্মক baseQty-ও abs হয়ে সঠিক দিকে যায়', () => {
    expect(movementDelta('sale_out', -5)).toBe(-5);
    expect(movementDelta('purchase_in', -5)).toBe(5);
  });
});

describe('sumMovements — লেজার-যোগফল (সত্যের উৎস)', () => {
  test('in + out মিশে ব্যালেন্স', () => {
    const mvs = [
      { kind: 'purchase_in' as const, baseQty: 10 },
      { kind: 'sale_out' as const, baseQty: 3.5 },
      { kind: 'return_in' as const, baseQty: 0.5 },
      { kind: 'damage_out' as const, baseQty: 1 },
    ];
    expect(sumMovements(mvs)).toBe(6);
  });
  test('ক্রম-স্বাধীন (সিঙ্ক-বিভ্রান্তি-নিরপেক্ষ)', () => {
    const a = [
      { kind: 'purchase_in' as const, baseQty: 10 },
      { kind: 'sale_out' as const, baseQty: 2 },
    ];
    const b = [...a].reverse();
    expect(sumMovements(a)).toBe(sumMovements(b));
  });
  test('খালি লিস্ট = ০', () => {
    expect(sumMovements([])).toBe(0);
  });
});

describe('isLowStock — ন্যূনতম সীমা', () => {
  test('minQty ০ = অ্যালার্ট নেই', () => {
    expect(isLowStock(0, 0)).toBe(false);
    expect(isLowStock(-2, 0)).toBe(false);
  });
  test('qty <= minQty হলে অ্যালার্ট', () => {
    expect(isLowStock(5, 5)).toBe(true);
    expect(isLowStock(4.9, 5)).toBe(true);
    expect(isLowStock(5.1, 5)).toBe(false);
  });
});

describe('levelKey — কম্পোজিট আইডি', () => {
  test('ফরম্যাট স্থির (Dexie-রো + সার্ভার-রো মিলবে)', () => {
    expect(levelKey('it1', { type: 'shop', id: 'shop_main' })).toBe('it1::shop:shop_main');
    expect(levelKey('it1', { type: 'warehouse', id: 'wh_main' })).toBe('it1::warehouse:wh_main');
  });
});

describe('transferCanGo — স্টেট-মেশিন', () => {
  test('বৈধ পথ: requested→approved→in_transit→received', () => {
    expect(transferCanGo('requested', 'approved')).toBe(true);
    expect(transferCanGo('approved', 'in_transit')).toBe(true);
    expect(transferCanGo('in_transit', 'received')).toBe(true);
  });
  test('বাতিল শুধু ডিসপ্যাচের আগে', () => {
    expect(transferCanGo('requested', 'cancelled')).toBe(true);
    expect(transferCanGo('approved', 'cancelled')).toBe(true);
    expect(transferCanGo('in_transit', 'cancelled')).toBe(false);
  });
  test('টার্মিনাল অবস্থা থেকে কিছু নয়', () => {
    expect(transferCanGo('received', 'cancelled')).toBe(false);
    expect(transferCanGo('received', 'approved')).toBe(false);
    expect(transferCanGo('cancelled', 'requested')).toBe(false);
  });
  test('স্কিপ নিষিদ্ধ (requested → received সোজা নয়)', () => {
    expect(transferCanGo('requested', 'in_transit')).toBe(false);
    expect(transferCanGo('requested', 'received')).toBe(false);
  });
});

describe('transferSyncAllowed — সিঙ্ক-রিচেবিলিটি (কম্প্যাক্টেড ট্রানজিশন)', () => {
  test('এক-ধাপ ফরওয়ার্ড বৈধ', () => {
    expect(transferSyncAllowed('requested', 'approved')).toBe(true);
    expect(transferSyncAllowed('approved', 'in_transit')).toBe(true);
    expect(transferSyncAllowed('in_transit', 'received')).toBe(true);
  });
  test('কম্প্যাক্টেড মাল্টি-স্টেপ বৈধ — অফলাইনে এক গ্যাপে একাধিক ধাপ', () => {
    expect(transferSyncAllowed('requested', 'in_transit')).toBe(true);
    expect(transferSyncAllowed('requested', 'received')).toBe(true);
    expect(transferSyncAllowed('approved', 'received')).toBe(true);
  });
  test('বাতিল: requested/approved থেকে ঠিক, in_transit/received থেকে নয়', () => {
    expect(transferSyncAllowed('requested', 'cancelled')).toBe(true);
    expect(transferSyncAllowed('approved', 'cancelled')).toBe(true);
    expect(transferSyncAllowed('in_transit', 'cancelled')).toBe(false);
    expect(transferSyncAllowed('received', 'cancelled')).toBe(false);
  });
  test('রিগ্রেশন ও সাইডওয়েজ নিষিদ্ধ', () => {
    expect(transferSyncAllowed('in_transit', 'approved')).toBe(false);
    expect(transferSyncAllowed('received', 'in_transit')).toBe(false);
    expect(transferSyncAllowed('cancelled', 'requested')).toBe(false);
    expect(transferSyncAllowed('received', 'received')).toBe(true); // একই স্ট্যাটাস (এডিট-মেটা)
    expect(transferSyncAllowed('cancelled', 'cancelled')).toBe(true);
  });
  test('এক-ধাপ API-ও একই মেশিন মানে', () => {
    expect(transferAllowed('requested', 'cancelled')).toBe(true);
    expect(transferAllowed('in_transit', 'cancelled')).toBe(false);
    expect(transferAllowed('received', 'received')).toBe(true);
  });
});

describe('baseUnitLabel', () => {
  test('প্রতিটি সিস্টেমের বেস-নাম', () => {
    expect(baseUnitLabel('coil')).toBe('কয়েল');
    expect(baseUnitLabel('pipe')).toBe('পাইপ');
    expect(baseUnitLabel('packet')).toBe('বক্স');
    expect(baseUnitLabel('piece')).toBe('পিস');
  });
});
