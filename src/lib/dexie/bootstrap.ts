// ============================================================
// প্রথমবার চালু: phpMyAdmin dump-এর ডাটা IndexedDB-তে সিড
// synced: false → প্রথম অনলাইন সিঙ্কেই TiDB-তে পাঠিয়ে দেওয়া হয়
// ফেজ ২: প্রথমবার + পুরনো ইনস্টলে ensureStockLocations() —
//   কোনো দোকান না থাকলে ডিফল্ট "প্রধান দোকান" ও "প্রধান গুদাম" তৈরি
// ============================================================
import { db, dirty } from './db';
import { seedCategories, seedCustomers, seedItems, seedDues, seedReturns } from './seed-data';
import type { CategoryRec, ItemRec, CustomerRec, DueRec, ReturnRec, ShopRec, WarehouseRec } from '@/lib/types';

const now = Date.now();

export async function ensureSeeded(): Promise<void> {
  const meta = await db.syncMeta.get('seeded');
  if (meta) return await ensureStockLocations();

  const ts = (s: string): number => {
    const t = new Date(s.replace(' ', 'T')).getTime();
    return isNaN(t) ? now : t;
  };

  const categories: CategoryRec[] = seedCategories.map(c => ({
    id: c.id, parentId: c.parentId, nameBn: c.nameBn, nameEn: c.nameEn, colorCode: c.colorCode,
    createdAt: c.createdAt, synced: 0, updatedAt: ts(c.createdAt), deleted: 0,
  }));

  const items: ItemRec[] = seedItems.map(i => ({
    id: i.id, categoryId: i.categoryId, nameBn: i.nameBn, nameEn: i.nameEn, brand: i.brand,
    rackLocation: i.rackLocation, itemSystem: i.itemSystem, wholesaleRate: Number(i.wholesaleRate),
    electricianMargin: Number(i.electricianMargin), retailMargin: Number(i.retailMargin),
    unitCapacity: Number(i.unitCapacity), capacityUnit: i.capacityUnit, isShortage: !!i.isShortage,
    notes: i.notes || '', imagePath: i.imagePath || '', createdAt: i.createdAt,
    synced: 0, updatedAt: now, deleted: 0,
  }));

  const customers: CustomerRec[] = seedCustomers.map(c => ({
    id: c.id, name: c.name, phone: c.phone, address: c.address,
    customerType: c.customerType, notes: c.notes || '', createdAt: c.createdAt,
    synced: 0, updatedAt: ts(c.createdAt), deleted: 0,
  }));

  const dues: DueRec[] = seedDues.map(d => ({
    id: d.id, customerId: d.customerId, customerName: d.customerName, customerPhone: d.customerPhone,
    customerType: d.customerType, memoDetails: d.memoDetails, memoJson: d.memoJson,
    totalAmount: Number(d.totalAmount), paidAmount: Number(d.paidAmount), dueAmount: Number(d.dueAmount),
    entryDate: d.entryDate, createdAt: d.entryDate,
    synced: 0, updatedAt: ts(d.entryDate), deleted: 0,
  }));

  const returns: ReturnRec[] = seedReturns.map(r => ({
    id: r.id, customerId: r.customerId, customerName: r.customerName, customerPhone: r.customerPhone,
    returnCondition: r.returnCondition, returnedItems: r.returnedItems,
    returnedTotal: Number(r.returnedTotal), exchangedItems: r.exchangedItems,
    exchangedTotal: Number(r.exchangedTotal), netBalance: Number(r.netBalance),
    settledCash: Number(r.settledCash), settlementStatus: r.settlementStatus,
    notes: r.notes || '', createdAt: r.createdAt,
    synced: 0, updatedAt: ts(r.createdAt), deleted: 0,
  }));

  await db.transaction('rw', [db.categories, db.items, db.customers, db.dues, db.returns, db.syncMeta], async () => {
    await db.categories.bulkPut(categories);
    await db.items.bulkPut(items);
    await db.customers.bulkPut(customers);
    await db.dues.bulkPut(dues);
    await db.returns.bulkPut(returns);
    await db.syncMeta.put({ key: 'seeded', value: 1 });
    await db.syncMeta.put({ key: 'deviceId', value: genDeviceId() });
  });
  await ensureStockLocations();
}

/** ফেজ ২: কোনো লোকেশন না থাকলে ডিফল্ট দোকান+গুদাম — পুরনো ইনস্টলেও চলে (idempotent)।
 *  ⚠️ synced:1 + updatedAt:0 — এই রো-গুলো কখনো পুশ হয় না (শুধু মালিক দোকান এডিট করলে সেটাই যায়);
 *  সার্ভারে আসল রো এলে পুল-মার্জ লোকাল ডিফল্টকে নতুন সংস্করণে বদলে দেয়।
 *  এতে নন-মালিক ডিভাইসের সিঙ্ক 403 (settings.manage লেকে পুশ-ব্লক) হওয়া থেকে বাঁচে। */
export async function ensureStockLocations(): Promise<void> {
  try {
    const shopCount = await db.shops.filter(s => !s.deleted).count();
    const whCount = await db.warehouses.filter(w => !w.deleted).count();
    const ts = new Date().toISOString();
    if (shopCount === 0 && whCount === 0) {
      const shop: ShopRec = {
        id: 'shop_main', code: 'NPH', name: 'প্রধান দোকান', address: '', phone: '',
        isActive: true, createdAt: ts,
        synced: 1, updatedAt: 0, deleted: 0,
      };
      const warehouse: WarehouseRec = {
        id: 'wh_main', name: 'প্রধান গুদাম', address: '', phone: '',
        isActive: true, createdAt: ts,
        synced: 1, updatedAt: 0, deleted: 0,
      };
      await db.transaction('rw', db.shops, db.warehouses, async () => {
        await db.shops.put(shop);
        await db.warehouses.put(warehouse);
      });
    }
  } catch { /* প্রথম-বুটে স্টক-টেবিল যদি এখনো না খুলে থাকে — Dexie v3 খুলবে */ }
}

function genDeviceId(): string {
  return 'dev_' + Math.random().toString(36).slice(2, 12);
}

export async function getDeviceId(): Promise<string> {
  let d = await db.syncMeta.get('deviceId');
  if (!d) {
    d = { key: 'deviceId', value: genDeviceId() };
    await db.syncMeta.put(d);
  }
  return String(d.value);
}
