// ============================================================
// ইলেকট্রিক্যাল শপ — কমন টাইপস (Offline-First)
// ============================================================

import type { Role } from './permissions';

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
  // ---- ফেজ ২ (ঐচ্ছিক — পুরনো রেকর্ডে না-থাকা স্বাভাবিক) ----
  barcode?: string; // স্ক্যান-কোড (Phase 6-এ ব্যবহার; এখন সংরক্ষণ + ইউনিক-চেক)
  sku?: string;
  minQty?: number; // এই আইটেমের ডিফল্ট ন্যূনতম স্টক (বেস ইউনিটে) — নতুন StockLevel-এ বসে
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

// (সিঙ্ক-পেলোড টাইপগুলো নিচে ফেজ-২ অংশে সংজ্ঞায়িত — এক জায়গায়, ডুপ্লিকেট ছাড়া)

// ---------- ফেজ ১: ইউজার / অডিট ----------

/** ইউজার রেকর্ড (Dexie + TiDB উভয়ে BaseRec প্যাটার্ন) */
export interface UserRec extends BaseRec {
  name: string;
  phone: string;
  username: string; // ইউনিক (ছোট হরফ)
  passwordHash: string; // bcrypt — অফলাইন লগইনে লোকালে যাচাই হয়
  pinHash: string; // দ্রুত আনলক (bcrypt) — খালি হলে পিন সেট নেই
  role: Role;
  userToken: string; // প্রতি-ইউজার API টোকেন
  shopId: string | null;
  warehouseId: string | null;
  isActive: boolean;
  lastLoginAt: number | null; // epoch ms
  createdAt: string;
}

/** ক্লায়েন্ট-সাইড অডিট লগ রেকর্ড (push-only — সার্ভারে INSERT IGNORE, pull নয়) */
export interface AuditRec extends BaseRec {
  userId: string | null;
  userName: string;
  action: string; // create | update | delete | login | logout | print | export | adjust | approve ...
  entity: string; // Item | Category | Customer | Due | Return | User | Sale ...
  entityId: string | null;
  beforeJson: string | null;
  afterJson: string | null;
  shopId: string | null;
  deviceId: string;
  at: number; // epoch ms
}

// ============================================================
// ফেজ ২ — মাল্টি-শপ / ওয়্যারহাউস / স্টক
// ============================================================

export type LocationType = 'shop' | 'warehouse';

/** দোকান (Shop) — কোড = ভবিষ্যৎ ইনভয়েস প্রিফিক্স (ফেজ ৩) */
export interface ShopRec extends BaseRec {
  code: string; // যেমন 'NPH' — ইউনিক রাখতে হবে (ক্লায়েন্ট-যাচাই)
  name: string;
  address: string;
  phone: string;
  isActive: boolean;
  createdAt: string;
}

/** গুদাম (Warehouse) */
export interface WarehouseRec extends BaseRec {
  name: string;
  address: string;
  phone: string;
  isActive: boolean;
  createdAt: string;
}

/** স্টকের লোকেশন (দোকান বা গুদাম) — সর্বত্র এই জোড়া ব্যবহার হয় */
export interface StockLocation {
  type: LocationType;
  id: string;
}

/** স্টক লেভেল — প্রতি আইটেম × লোকেশন। qty বেস-ইউনিটে (কয়েল/পাইপ/বক্স/পিস)।
 *  ⚠️ qty ক্যাশ-মাত্র — আসল সত্য = স্টকমুভমেন্টের যোগফল (recompute চলে সিঙ্কের পরেও) */
export interface StockLevelRec extends BaseRec {
  /** কম্পোজিট আইডি: `${itemId}::${locationType}:${locationId}` */
  id: string;
  itemId: string;
  locationType: LocationType;
  locationId: string;
  qty: number; // বেস-ইউনিটে বর্তমান স্টক (ঋণাত্মক = ওভারসোল্ড, গণনা দরকার)
  minQty: number; // এই লোকেশনে ন্যূনতম স্টক (বেস ইউনিট)
}

export type MovementKind =
  | 'purchase_in' | 'sale_out' | 'transfer_out' | 'transfer_in'
  | 'return_in' | 'adjust_in' | 'adjust_out' | 'damage_out';

/** স্টক মুভমেন্ট — append-only লেজার (একবার লিখলে আর বদলায় না) */
export interface StockMovementRec extends BaseRec {
  id: string;
  itemId: string;
  locationType: LocationType;
  locationId: string;
  kind: MovementKind;
  qty: number; // যে ইউনিটে লেনদেন হয়েছে সেই পরিমাণ (ধনাত্মক)
  unit: string; // যেমন 'গজ (খুচরা)'
  baseQty: number; // বেস-ইউনিটে পরিমাণ (ধনাত্মক; দিক kind থেকে নির্ধারিত)
  balanceAfter: number; // এই মুভমেন্টের পরে বেস-ইউনিট ব্যালেন্স (লেখার মুহূর্তে)
  refType: string; // 'due' | 'return' | 'transfer' | 'adjust' | 'manual' | 'opening'
  refId: string | null;
  userId: string | null;
  userName: string;
  note: string;
  at: number; // epoch ms
}

export type TransferStatus = 'requested' | 'approved' | 'in_transit' | 'received' | 'cancelled';

/** ট্রান্সফারের আইটেম (JSON-এ রাখা হয়) */
export interface TransferItem {
  itemId: string;
  name: string;
  qty: number; // বেস ইউনিটে
  baseUnit: string; // 'কয়েল' | 'পাইপ' | 'বক্স' | 'পিস'
}

/** স্টক ট্রান্সফার — রিকোয়েস্ট → অনুমোদন → চালান (transfer_out) → গ্রহণ (transfer_in) */
export interface StockTransferRec extends BaseRec {
  id: string;
  fromType: LocationType;
  fromId: string;
  toType: LocationType;
  toId: string;
  status: TransferStatus;
  items: string; // TransferItem[] JSON
  chalanNo: string; // যেমন 'TRF-20261128-012'
  note: string;
  requestedById: string | null;
  requestedByName: string;
  approvedById: string | null;
  approvedByName: string;
  receivedById: string | null;
  receivedByName: string;
  createdAt: string;
}

export type AdjustStatus = 'pending' | 'approved' | 'rejected';

/** মাল গণনা (স্টক কাউন্ট) — অনুরোধ → ম্যানেজার অনুমোদন → adjust মুভমেন্ট */
export interface StockAdjustRec extends BaseRec {
  id: string;
  itemId: string;
  itemName: string;
  locationType: LocationType;
  locationId: string;
  countedQty: number; // গণনায় পাওয়া পরিমাণ (বেস ইউনিট)
  systemQty: number; // অনুরোধের সময়ের সিস্টেম-স্টক
  diffQty: number; // counted - system
  note: string;
  status: AdjustStatus;
  requestedById: string | null;
  requestedByName: string;
  approvedById: string | null;
  approvedByName: string;
  createdAt: string;
}

/** সার্ভার sync রেসপন্স */
export interface SyncPayload {
  categories: CategoryRec[];
  items: ItemRec[];
  customers: CustomerRec[];
  dues: DueRec[];
  returns: ReturnRec[];
  users: UserRec[];
  // ফেজ ২
  shops: ShopRec[];
  warehouses: WarehouseRec[];
  stockLevels: StockLevelRec[];
  stockMovements: StockMovementRec[];
  stockTransfers: StockTransferRec[];
  stockAdjusts: StockAdjustRec[];
}

/** ক্লায়েন্ট → সার্ভার push বডি */
export interface SyncPushBody {
  deviceId: string;
  changes: SyncPayload & { auditLogs: AuditRec[] };
}

/** সার্ভার /api/sync রেসপন্স (v2) */
export interface SyncResponse {
  ok: boolean;
  serverTime?: number;
  delta?: boolean;
  applied?: Record<string, number>;
  /** ফেজ ২: স্যানিটাইজারে বাদ-পড়া রো-সংখ্যা (স্কোপ/পারমিশন-ভুল) —
   *  ক্লায়েন্ট সেই টেবিলের রো পেন্ডিং রাখে; অ্যাডমিন অ্যাসাইনমেন্ট ঠিক হলে যাবে */
  rejected?: { movements: number; levels: number; transfers: number; adjusts: number; locations: number };
  error?: string;
  code?: string;
  data?: SyncPayload;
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
