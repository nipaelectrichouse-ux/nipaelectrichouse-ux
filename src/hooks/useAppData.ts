'use client';

// Dexie live-query হুক — সব ডাটা IndexedDB থেকে রিয়েল-টাইমে
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/lib/dexie/db';
import type { CategoryRec, ItemRec, CustomerRec, DueRec, ReturnRec } from '@/lib/types';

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
