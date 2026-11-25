// ============================================================
// Dexie (IndexedDB) — Offline-First লোকাল ডাটাবেস
// প্রতিটি রেকর্ডে synced/updatedAt/deleted ফিল্ড থাকে —
// নতুন/এডিট/ডিলিট প্রথমে এখানেই সেভ হয় (ইন্টারনেট ছাড়াই ১০০% কাজ করে)
// ============================================================
import Dexie, { type Table } from 'dexie';
import type {
  CategoryRec, ItemRec, CustomerRec, DueRec, ReturnRec, PendingImageRec,
} from '@/lib/types';

export interface SyncMeta {
  key: string;
  value: string | number;
}

export class ShopDexie extends Dexie {
  categories!: Table<CategoryRec, string>;
  items!: Table<ItemRec, string>;
  customers!: Table<CustomerRec, string>;
  dues!: Table<DueRec, string>;
  returns!: Table<ReturnRec, string>;
  pendingImages!: Table<PendingImageRec, string>;
  syncMeta!: Table<SyncMeta, string>;

  constructor() {
    super('electric_shop_offline_db');
    this.version(1).stores({
      categories: 'id, parentId, nameBn, synced, updatedAt, deleted',
      items: 'id, categoryId, nameBn, nameEn, itemSystem, isShortage, synced, updatedAt, deleted',
      customers: 'id, name, phone, synced, updatedAt, deleted',
      dues: 'id, customerId, customerName, dueAmount, synced, updatedAt, deleted',
      returns: 'id, customerId, returnCondition, synced, updatedAt, deleted',
      pendingImages: 'id, itemId, imageSynced, createdAt',
      syncMeta: 'key',
    });
  }
}

export const db = new ShopDexie();

/** রেকর্ডকে ডার্টি (synced: false) করে updatedAt সেট করে — সব মিউটেশনে ব্যবহার হয় */
export function dirty<T extends { synced: 0 | 1; updatedAt: number; deleted: 0 | 1 }>(rec: T): T {
  rec.synced = 0;
  rec.updatedAt = Date.now();
  return rec;
}
