// ক্যাটাগরি ট্রি হেল্পার — nested path, descendants, ancestor chain
import type { CategoryRec } from '@/lib/types';

export type CatMap = Map<string, CategoryRec>;

export function buildCatMap(categories: CategoryRec[]): CatMap {
  return new Map(categories.map(c => [c.id, c]));
}

export function getFullPath(id: string, map: CatMap, lang: 'bn' | 'en'): string {
  const parts: string[] = [];
  let cur = map.get(id);
  let guard = 0;
  while (cur && guard++ < 20) {
    parts.unshift(lang === 'bn' ? cur.nameBn : cur.nameEn);
    cur = cur.parentId ? map.get(cur.parentId) : undefined;
  }
  return parts.join(' > ');
}

export function getAllDescendantIds(id: string, map: CatMap): string[] {
  const ids = [id];
  const children = [...map.values()].filter(c => c.parentId === id);
  for (const ch of children) ids.push(...getAllDescendantIds(ch.id, map));
  return ids;
}

export function getDirectChildren(id: string, map: CatMap): CategoryRec[] {
  return [...map.values()].filter(c => c.parentId === id);
}

/** root → ...→ self চেইন (লেভেলসহ) — UI রিস্টোরের জন্য */
export function getAncestorChain(id: string, map: CatMap): { level: number; catId: string }[] {
  const chain: { level: number; catId: string }[] = [];
  let cur = map.get(id);
  let guard = 0;
  while (cur && guard++ < 20) {
    chain.unshift({ level: 0, catId: cur.id });
    cur = cur.parentId ? map.get(cur.parentId) : undefined;
  }
  chain.forEach((c, i) => { c.level = i + 1; });
  return chain;
}

export function catName(c: CategoryRec, lang: 'bn' | 'en'): string {
  return lang === 'bn' ? c.nameBn : c.nameEn;
}
