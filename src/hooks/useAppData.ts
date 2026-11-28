'use client';

// Dexie live-query হুক — সব ডাটা IndexedDB থেকে রিয়েল-টাইমে
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/lib/dexie/db';
import type {
  CategoryRec, ItemRec, CustomerRec, DueRec, ReturnRec,
  ShopRec, WarehouseRec, StockLevelRec, StockMovementRec, StockTransferRec, StockAdjustRec,
} from '@/lib/types';

export function useCategories(): CategoryRec[] {
  return useLiveQuery(() => db.categories.filter(r => !r.deleted).toArray(), [], []) ?? [];
}
export function useItems(): ItemRec[] {
  return useLiveQuery(() => db.items.filter(r => !r.deleted).toArray(), [], []) ?? [];
}
export function useCustomers(): CustomerRec[] {
  return useLiveQuery(() => db.customers.filter(r => !r.deleted).toArray(), [], []) ?? [];
}
export function useDues(): DueRec[] {
  return useLiveQuery(() => db.dues.filter(r => !r.deleted).toArray(), [], []) ?? [];
}
export function useReturns(): ReturnRec[] {
  return useLiveQuery(() => db.returns.filter(r => !r.deleted).toArray(), [], []) ?? [];
}

// ---------- ফেজ ২: স্টক ----------
export function useShops(): ShopRec[] {
  return useLiveQuery(() => db.shops.filter(r => !r.deleted).toArray(), [], []) ?? [];
}
export function useWarehouses(): WarehouseRec[] {
  return useLiveQuery(() => db.warehouses.filter(r => !r.deleted).toArray(), [], []) ?? [];
}
export function useStockLevels(): StockLevelRec[] {
  return useLiveQuery(() => db.stockLevels.filter(r => !r.deleted).toArray(), [], []) ?? [];
}
export function useStockMovements(): StockMovementRec[] {
  return useLiveQuery(() => db.stockMovements.filter(r => !r.deleted).toArray(), [], []) ?? [];
}
export function useStockTransfers(): StockTransferRec[] {
  return useLiveQuery(() => db.stockTransfers.filter(r => !r.deleted).toArray(), [], []) ?? [];
}
export function useStockAdjusts(): StockAdjustRec[] {
  return useLiveQuery(() => db.stockAdjusts.filter(r => !r.deleted).toArray(), [], []) ?? [];
}
