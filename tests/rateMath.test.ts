// ============================================================
// টেস্ট: rateMath — coil/pipe/packet/piece রেট-ইঞ্জিন (Golden Rule)
// unitCapacity কনভার্সন নির্ভুল থাকতে হবে (ভবিষ্যত স্টক কাটার ভিত্তি)
// bun test tests/rateMath.test.ts
// ============================================================
import { describe, expect, test } from 'bun:test';
import { computeRates, unitOptions } from '../src/lib/rateMath';

describe('computeRates — কয়েল (তার/কেবল)', () => {
  test('১ কয়েল = ১০০ গজ → গজ-রেট সঠিক', () => {
    // ws=500, margin=10% → খুচরা গজ = 500/100 × 1.1
    const r = computeRates('coil', 500, 10, 100, 'gaj');
    expect(r.wsGaj).toBeCloseTo(5, 6);
    expect(r.retGaj).toBeCloseTo(5.5, 6);
    expect(r.wsCoil).toBe(500);
    expect(r.retCoil).toBeCloseTo(550, 6);
    // ডিসকাউন্ট % = (ret-ws)/ret
    expect(r.discountPct).toBeCloseTo(9.1, 1);
  });

  test('meter-capacity কয়েলে গজ⇄মিটার কনভার্সন', () => {
    // 100 মিটার = 109.361 গজ = 328.083 ফিট
    const r = computeRates('coil', 1000, 0, 100, 'meter');
    expect(r.wsGaj).toBeCloseTo(1000 / 109.361, 4);
    expect(r.wsMeter).toBeCloseTo(10, 6);
    expect(r.wsFeet).toBeCloseTo(1000 / (109.361 * 3), 4);
  });

  test('ফিট = গজ × ৩', () => {
    const r = computeRates('coil', 300, 0, 90, 'gaj'); // ৯০ গজ
    expect(r.wsGaj).toBeCloseTo(300 / 90, 6);
    expect(r.wsFeet).toBeCloseTo(300 / 270, 6);
  });
});

describe('computeRates — পাইপ', () => {
  test('১ পাইপ = cap ফিট → ফিট-রেট', () => {
    const r = computeRates('pipe', 240, 20, 12, 'gaj');
    expect(r.wsPipeFeet).toBeCloseTo(20, 6);
    expect(r.wsPipeGaj).toBeCloseTo(60, 6); // ফিট×৩
    expect(r.retPipeFeet).toBeCloseTo(24, 6);
  });
});

describe('computeRates — প্যাকেট', () => {
  test('বক্স-রেট আর পিস-রেট ভাগ করে', () => {
    const r = computeRates('packet', 450, 25, 50, 'gaj'); // ৫০ পিসের বক্স
    expect(r.wsBox).toBe(450);
    expect(r.wsPiece).toBeCloseTo(9, 6);
    expect(r.retBox).toBeCloseTo(562.5, 6);
    expect(r.retPiece).toBeCloseTo(11.25, 6);
  });
});

describe('computeRates — পিস', () => {
  test('সিঙ্গেল রেট, মার্জিন গুণ', () => {
    const r = computeRates('piece', 100, 15, 1, 'gaj');
    expect(r.ws).toBe(100);
    expect(r.multRet).toBeCloseTo(1.15, 6);
    expect(r.retPiece).toBeCloseTo(115, 6);
  });
});

describe('unitOptions — অপশন ক্রম ও গোপন পাইকারি ফ্ল্যাগ', () => {
  test('coil: ৬ অপশন, শেষ ২টি wsSecret', () => {
    const o = unitOptions(computeRates('coil', 500, 10, 100, 'gaj'));
    expect(o.length).toBe(6);
    expect(o.slice(0, 4).every(x => !x.wsSecret)).toBe(true);
    expect(o.slice(4).every(x => x.wsSecret)).toBe(true);
  });
  test('pipe: ৫ অপশন', () => {
    const o = unitOptions(computeRates('pipe', 240, 20, 12, 'gaj'));
    expect(o.length).toBe(5);
  });
  test('packet: ৪ অপশন', () => {
    expect(unitOptions(computeRates('packet', 450, 25, 50, 'gaj')).length).toBe(4);
  });
  test('piece: ২ অপশন, দ্বিতীয়টি পাইকারি', () => {
    const o = unitOptions(computeRates('piece', 100, 15, 1, 'gaj'));
    expect(o.length).toBe(2);
    expect(o[1].wsSecret).toBe(true);
  });
});

describe('এজ-কেস', () => {
  test('unitCapacity 0/undefined হলে ১-এ ফলব্যাক (ডিভাইড-বাই-জিরো নয়)', () => {
    const r = computeRates('coil', 100, 10, 0, 'gaj');
    expect(Number.isFinite(r.wsGaj)).toBe(true);
    expect(r.cap).toBe(1);
    const r2 = computeRates('coil', 100, 10, 0.001, 'gaj'); // ০<১ হলে ০.০১-এ ক্ল্যাম্প
    expect(r2.cap).toBe(0.01);
    expect(Number.isFinite(r2.wsGaj)).toBe(true);
  });
  test('ws=0 হলে সব রেট ০, discountPct ০', () => {
    const r = computeRates('packet', 0, 25, 10, 'gaj');
    expect(r.wsBox).toBe(0);
    expect(r.retPiece).toBe(0);
    expect(r.discountPct).toBe(0);
  });
});
