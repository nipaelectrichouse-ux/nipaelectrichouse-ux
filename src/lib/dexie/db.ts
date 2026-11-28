// ============================================================
// Dexie (IndexedDB) — Offline-First লোকাল ডাটাবেস
// প্রতিটি রেকর্ডে synced/updatedAt/deleted ফিল্ড থাকে —
// নতুন/এডিট/ডিলিট প্রথমে এখানেই সেভ হয় (ইন্টারনেট ছাড়াই ১০০% কাজ করে)
// v2 (ফেজ ১): users + auditLogs টেবিল — upgrade শুধু additive, পুরনো ডাটা অক্ষত।
// v3 (ফেজ ২): স্টক টেবিল — shops, warehouses, stockLevels, stockMovements
//             (append-only লেজার), stockTransfers, stockAdjusts।
// ============================================================
import Dexie, { type Table } from 'dexie';
import type {
  CategoryRec, ItemRec, CustomerRec, DueRec, ReturnRec, PendingImageRec, UserRec, AuditRec,
  ShopRec, WarehouseRec, StockLevelRec, StockMovementRec, StockTransferRec, StockAdjustRec,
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
  users!: Table<UserRec, string>;
  auditLogs!: Table<AuditRec, string>;
  // ফেজ ২
  shops!: Table<ShopRec, string>;
  warehouses!: Table<WarehouseRec, string>;
  stockLevels!: Table<StockLevelRec, string>;
  stockMovements!: Table<StockMovementRec, string>;
  stockTransfers!: Table<StockTransferRec, string>;
  stockAdjusts!: Table<StockAdjustRec, string>;

  constructor() {
    super('electric_shop_offline_db');
    // v1 — মূল ৫ টেবিল (ব্যাকওয়ার্ড-কম্প্যাট রাখা হয়েছে)
    this.version(1).stores({
      categories: 'id, parentId, nameBn, synced, updatedAt, deleted',
      items: 'id, categoryId, nameBn, nameEn, itemSystem, isShortage, synced, updatedAt, deleted',
      customers: 'id, name, phone, synced, updatedAt, deleted',
      dues: 'id, customerId, customerName, dueAmount, synced, updatedAt, deleted',
      returns: 'id, customerId, returnCondition, synced, updatedAt, deleted',
      pendingImages: 'id, itemId, imageSynced, createdAt',
      syncMeta: 'key',
    });
    // v2 (ফেজ ১) — users (রোল + অফলাইন লগইন) + auditLogs (append-only পুশ)
    this.version(2).stores({
      categories: 'id, parentId, nameBn, synced, updatedAt, deleted',
      items: 'id, categoryId, nameBn, nameEn, itemSystem, isShortage, synced, updatedAt, deleted',
      customers: 'id, name, phone, synced, updatedAt, deleted',
      dues: 'id, customerId, customerName, dueAmount, synced, updatedAt, deleted',
      returns: 'id, customerId, returnCondition, synced, updatedAt, deleted',
      pendingImages: 'id, itemId, imageSynced, createdAt',
      syncMeta: 'key',
      users: 'id, username, role, isActive, synced, updatedAt, deleted',
      auditLogs: 'id, action, entity, at, synced',
    });
    // v3 (ফেজ ২) — স্টক ইঞ্জিনের টেবিল (additive — পুরনো ডাটা অক্ষত)
    this.version(3).stores({
      categories: 'id, parentId, nameBn, synced, updatedAt, deleted',
      items: 'id, categoryId, nameBn, nameEn, itemSystem, isShortage, synced, updatedAt, deleted',
      customers: 'id, name, phone, synced, updatedAt, deleted',
      dues: 'id, customerId, customerName, dueAmount, synced, updatedAt, deleted',
      returns: 'id, customerId, returnCondition, synced, updatedAt, deleted',
      pendingImages: 'id, itemId, imageSynced, createdAt',
      syncMeta: 'key',
      users: 'id, username, role, isActive, synced, updatedAt, deleted',
      auditLogs: 'id, action, entity, at, synced',
      shops: 'id, code, isActive, synced, updatedAt, deleted',
      warehouses: 'id, isActive, synced, updatedAt, deleted',
      stockLevels: 'id, itemId, locationType, locationId, synced, updatedAt, deleted',
      stockMovements: 'id, itemId, locationType, locationId, kind, at, refType, synced, updatedAt, deleted',
      stockTransfers: 'id, status, fromType, fromId, toType, toId, synced, updatedAt, deleted',
      stockAdjusts: 'id, status, itemId, locationType, locationId, synced, updatedAt, deleted',
    });
    // v4 (ফেজ ২ — review-1 ফিক্স) — কম্পাউন্ড ইনডেক্স যোগ:
    // getQty/recompute যেসব কোয়েরি করে সেগুলোর জন্য [itemId+locationType+locationId]
    this.version(4).stores({
      categories: 'id, parentId, nameBn, synced, updatedAt, deleted',
      items: 'id, categoryId, nameBn, nameEn, itemSystem, isShortage, synced, updatedAt, deleted',
      customers: 'id, name, phone, synced, updatedAt, deleted',
      dues: 'id, customerId, customerName, dueAmount, synced, updatedAt, deleted',
      returns: 'id, customerId, returnCondition, synced, updatedAt, deleted',
      pendingImages: 'id, itemId, imageSynced, createdAt',
      syncMeta: 'key',
      users: 'id, username, role, isActive, synced, updatedAt, deleted',
      auditLogs: 'id, action, entity, at, synced',
      shops: 'id, code, isActive, synced, updatedAt, deleted',
      warehouses: 'id, isActive, synced, updatedAt, deleted',
      stockLevels: 'id, itemId, locationType, locationId, [itemId+locationType+locationId], synced, updatedAt, deleted',
      stockMovements: 'id, itemId, locationType, locationId, kind, at, refType, [itemId+locationType+locationId], synced, updatedAt, deleted',
      stockTransfers: 'id, status, fromType, fromId, toType, toId, synced, updatedAt, deleted',
      stockAdjusts: 'id, status, itemId, locationType, locationId, synced, updatedAt, deleted',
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
