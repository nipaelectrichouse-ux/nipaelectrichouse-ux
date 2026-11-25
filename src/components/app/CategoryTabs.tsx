'use client';

// ক্যাটাগরি ফিল্টার — রুট ট্যাব + ডায়নামিক সাব-চিপ রো (PHP onSelectCategoryLevel-এর পোর্ট)
import { useMemo } from 'react';
import { useUIStore } from '@/lib/uiStore';
import { catName, getDirectChildren, getFullPath, buildCatMap } from '@/lib/categoryUtils';
import type { CategoryRec } from '@/lib/types';

export default function CategoryTabs({ categories }: { categories: CategoryRec[] }) {
  const { lang, activeCategoryId, selectCategory } = useUIStore();
  const map = useMemo(() => buildCatMap(categories), [categories]);

  const roots = useMemo(() => categories.filter(c => !c.parentId), [categories]);
  const active = map.get(activeCategoryId);

  // সাব-রোগুলো: অ্যাক্টিভ ক্যাটাগরির প্রতিটি পূর্বপুরুষের সন্তানদের রো
  const subRows = useMemo(() => {
    if (activeCategoryId === 'all') return [];
    const rows: { parentId: string; parentColor: string; children: CategoryRec[]; isSelfRow: boolean }[] = [];
    // চেইন: root → ... → active
    const chain: string[] = [];
    let cur = map.get(activeCategoryId);
    let guard = 0;
    while (cur && guard++ < 20) { chain.unshift(cur.id); cur = cur.parentId ? map.get(cur.parentId) : undefined; }
    chain.forEach((cid) => {
      const children = getDirectChildren(cid, map);
      if (children.length > 0) {
        rows.push({
          parentId: cid,
          parentColor: map.get(cid)?.colorCode || '#0f766e',
          children,
          isSelfRow: cid === activeCategoryId,
        });
      }
    });
    return rows;
  }, [activeCategoryId, map]);

  const allBtn = (
    <button
      type="button"
      className={`tab-btn ${activeCategoryId === 'all' ? 'active' : ''}`}
      style={activeCategoryId === 'all' ? { background: '#0f172a', borderColor: '#0f172a' } : undefined}
      onClick={() => selectCategory('all')}
    >
      {lang === 'bn' ? 'সব' : 'All'}
    </button>
  );

  return (
    <div className="filter-section">
      <div className="cat-tabs">
        {allBtn}
        {roots.map(c => (
          <button
            key={c.id}
            type="button"
            className={`tab-btn ${activeCategoryId === c.id ? 'active' : ''}`}
            style={activeCategoryId === c.id ? { background: c.colorCode, borderColor: c.colorCode } : { color: c.colorCode, borderColor: c.colorCode }}
            onClick={() => selectCategory(c.id)}
          >
            {catName(c, lang)}
          </button>
        ))}
      </div>

      {subRows.map((row) => (
        <div className="dynamic-sub-row" key={row.parentId}>
          <button
            type="button"
            className={`sub-chip ${activeCategoryId === row.parentId ? 'active' : ''}`}
            style={
              activeCategoryId === row.parentId
                ? { background: row.parentColor, borderColor: row.parentColor }
                : { color: row.parentColor, borderColor: row.parentColor }
            }
            onClick={() => selectCategory(row.parentId)}
          >
            {lang === 'bn' ? 'সবগুলো' : 'All'}
          </button>
          {row.children.map(ch => {
            const subColor = ch.colorCode || row.parentColor;
            const isActive = activeCategoryId === ch.id;
            return (
              <button
                key={ch.id}
                type="button"
                className={`sub-chip ${isActive ? 'active' : ''}`}
                style={isActive ? { background: subColor, borderColor: subColor } : { color: subColor, borderColor: subColor }}
                onClick={() => selectCategory(ch.id)}
              >
                ↳ {catName(ch, lang)}
              </button>
            );
          })}
        </div>
      ))}

      {active && (
        <div style={{ marginTop: 6, fontSize: 11, color: '#64748b', fontWeight: 600 }}>
          📁 {getFullPath(active.id, map, lang)} &nbsp;
          {active.colorCode && <span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: '50%', background: active.colorCode }} />}
        </div>
      )}
    </div>
  );
}
