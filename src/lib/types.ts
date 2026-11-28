// ============================================================
// ইলেকট্রিক্যাল শপ — কমন টাইপস (Offline-First)
// ============================================================

export type ItemSystem = 'coil' | 'pipe' | 'packet' | 'piece';
export type SyncFlag = 0 | 1;

/** সব রেকর্ডের কমন offline-sync ফিল্ড */
export interface BaseRec {
  id: string; // ক্লায়েন্ট-জেনারেটেড sync-safe id
  synced: SyncFlag; // false = এখনো সার্ভারে পাঠানো হয়নি
  updatedAt: number; // epoch ms
  deleted: SyncFlag; // 1 = soft delete (tombstone)
}

export interface CategoryRec extends BaseRec {
  parentId: string | null;
  nameBn: string;
  nameEn: string;
  colorCode: string;
  createdAt: string;
}

export interface ItemRec extends BaseRec {
  categoryId: string | null;
  nameBn: string;
  nameEn: string;
  brand: string;
  rackLocation: string;
  itemSystem: ItemSystem;
  wholesaleRate: number;
  electricianMargin: number;
  retailMargin: number;
  unitCapacity: number;
  capacityUnit: string; // 'gaj' | 'meter'
  isShortage: boolean;
  notes: string;
  imagePath: string; // URL (ImgBB / local /shop_uploads/..) অথবা 'pending-img:<imageId>'
  createdAt: string;
}

export interface CustomerRec extends BaseRec {
  name: string;
  phone: string;
  address: string;
  customerType: string; // Customer | Electrician | Contractor | প্রতিষ্ঠান
  notes: string;
  createdAt: string;
}

export interface DueRec extends BaseRec {
  customerId: string | null;
  customerName: string;
  customerPhone: string;
  customerType: string; // 'Exchange Due' মার্কারও এখানে
  memoDetails: string;
  memoJson: string | null;
  totalAmount: number;
  paidAmount: number;
  dueAmount: number;
  entryDate: string;
  createdAt: string;
}

export interface ReturnRec extends BaseRec {
  customerId: string | null;
  customerName: string;
  customerPhone: string;
  returnCondition: 'good' | 'defective';
  returnedItems: string;
  returnedTotal: number;
  exchangedItems: string;
  exchangedTotal: number;
  netBalance: number;
  settledCash: number;
  settlementStatus: string;
  notes: string;
  createdAt: string;
}

/** অফলাইনে জমা থাকা ছবি (Blob) — অনলাইন হলে ImgBB-তে যাবে */
export interface PendingImageRec {
  id: string; // imageId
  itemId: string;
  blob: Blob;
  imageSynced: SyncFlag;
  createdAt: string;
}

/** মেমো ড্রাফট (localStorage: shop_memo_drafts_v2) */
export interface MemoItem {
  /** আইটেমের আসল id — একই নামের কিন্তু ভিন্ন ক্যাটাগরির আইটেম যেন এক সারিতে মিশে না যায় */
  itemId?: string;
  categoryId?: string | null;
  name: string;
  qty: number;
  unit: string;
  rate: number;
  total: number;
}

export interface MemoDraft {
  id: string;
  label: string;
  custId: string | null;
  custName: string;
  custPhone: string;
  custType: string;
  date: string;
  paid: number;
  items: MemoItem[];
}

/** রিটার্ন/এক্সচেঞ্জ মোডালের লিস্ট আইটেম */
export interface ExchangeItem {
  /** আইটেমের আসল id — একই নামের ভিন্ন আইটেম (যেমন ১/২ সাদা বনাম ১/২ কালো) যেন এক সারিতে না মিশে */
  itemId?: string;
  categoryId?: string | null;
  name: string;
  qty: number;
  unit: string;
  rate: number;
  total: number;
}

/** সার্ভার sync রেসপন্স */
export interface SyncPayload {
  categories: CategoryRec[];
  items: ItemRec[];
  customers: CustomerRec[];
  dues: DueRec[];
  returns: ReturnRec[];
}

/** ক্লায়েন্ট → সার্ভার push বডি */
export interface SyncPushBody {
  deviceId: string;
  changes: SyncPayload;
}

// ---------- SEED (phpMyAdmin dump) ----------
export interface SeedCategory {
  id: string;
  parentId: string | null;
  nameBn: string;
  nameEn: string;
  colorCode: string;
  createdAt: string;
}
export interface SeedItem {
  id: string;
  categoryId: string | null;
  nameBn: string;
  nameEn: string;
  brand: string;
  rackLocation: string;
  itemSystem: ItemSystem;
  wholesaleRate: number;
  electricianMargin: number;
  retailMargin: number;
  unitCapacity: number;
  capacityUnit: string;
  isShortage: boolean;
  notes: string;
  imagePath: string;
  createdAt: string;
}
export interface SeedCustomer {
  id: string;
  name: string;
  phone: string;
  address: string;
  customerType: string;
  notes: string;
  createdAt: string;
}
export interface SeedDue {
  id: string;
  customerId: string | null;
  customerName: string;
  customerPhone: string;
  customerType: string;
  memoDetails: string;
  memoJson: string | null;
  totalAmount: number;
  paidAmount: number;
  dueAmount: number;
  entryDate: string;
}
export interface SeedReturn {
  id: string;
  customerId: string | null;
  customerName: string;
  customerPhone: string;
  returnCondition: 'good' | 'defective';
  returnedItems: string;
  returnedTotal: number;
  exchangedItems: string;
  exchangedTotal: number;
  netBalance: number;
  settledCash: number;
  settlementStatus: string;
  notes: string;
  createdAt: string;
}
