'use client';

// ক্যাটাগরি ও ইউনিক কালার মডাল — nested ট্রি + রি-প্যারেন্টিং ডিলিট লজিক
import { useMemo, useState } from 'react';
import Modal from './Modal';
import { db, dirty } from '@/lib/dexie/db';
import { useCategories } from '@/hooks/useAppData';
import { useUIStore } from '@/lib/uiStore';
import { genId } from '@/lib/format';
import { getDirectChildren } from '@/lib/categoryUtils';
import type { CategoryRec } from '@/lib/types';

const DEFAULT_COLORS = ['#0f766e', '#0284c7', '#7c3aed', '#db2777', '#ea580c', '#16a34a', '#4f46e5', '#b45309', '#0d9488', '#dc2626'];

export default function CategoryModal() {
  const { openModal, setOpenModal, showToast } = useUIStore();
  const open = openModal === 'category';
  const categories = useCategories();

  const [editing, setEditing] = useState<CategoryRec | null>(null);
  const [nameBn, setNameBn] = useState('');
  const [nameEn, setNameEn] = useState('');
  const [parentId, setParentId] = useState('');
  const [color, setColor] = useState(() => DEFAULT_COLORS[Math.floor(Math.random() * DEFAULT_COLORS.length)]);

  function beginEdit(c: CategoryRec) {
    setEditing(c);
    setNameBn(c.nameBn); setNameEn(c.nameEn);
    setParentId(c.parentId || ''); setColor(c.colorCode || '#0f766e');
  }

  function resetForm() {
    setEditing(null);
    setNameBn(''); setNameEn(''); setParentId('');
    setColor(DEFAULT_COLORS[Math.floor(Math.random() * DEFAULT_COLORS.length)]);
  }

  // নেস্টেড ট্রি রেন্ডার লিস্ট (depth সহ)
  const tree = useMemo(() => {
    const out: { c: CategoryRec; depth: number }[] = [];
    const walk = (pid: string | null, depth: number) => {
      categories.filter(c => c.parentId === pid).forEach((c) => {
        out.push({ c, depth });
        walk(c.id, depth + 1);
      });
    };
    walk(null, 0);
    return out;
  }, [categories]);

  async function save() {
    if (!nameBn.trim() && !nameEn.trim()) { showToast('নাম দিন!', 'error'); return; }
    const bn = nameBn.trim() || nameEn.trim();
    const en = nameEn.trim() || bn;
    const validColor = /^#[0-9a-fA-F]{3,8}$/.test(color) ? color : DEFAULT_COLORS[Math.floor(Math.random() * DEFAULT_COLORS.length)];

    if (editing) {
      // নিজের সন্তানকে প্যারেন্ট বানানো যাবে না
      if (parentId === editing.id) { showToast('নিজের ভেতরে সন্তান হতে পারবে না!', 'error'); return; }
      const rec = dirty({ ...editing });
      Object.assign(rec, { nameBn: bn, nameEn: en, parentId: parentId || null, colorCode: validColor });
      await db.categories.put(rec);
      showToast('ক্যাটাগরি আপডেট হয়েছে!');
    } else {
      const rec = dirty({
        id: genId(), parentId: parentId || null, nameBn: bn, nameEn: en, colorCode: validColor,
        createdAt: new Date().toISOString(), synced: 0, updatedAt: Date.now(), deleted: 0,
      });
      await db.categories.put(rec);
      showToast('নতুন ক্যাটাগরি যুক্ত হয়েছে!');
    }
    resetForm();
  }

  async function remove(c: CategoryRec) {
    if (!confirm(`"${c.nameBn}" ক্যাটাগরি ডিলিট হবে — সন্তানরা এক লেভেল উপরে উঠে যাবে ও আইটেমগুলো ক্যাটাগরি-ছাড়া হবে। আপনি নিশ্চিত?`)) return;
    const children = categories.filter(x => x.parentId === c.id);
    const items = await db.items.filter(i => !i.deleted && i.categoryId === c.id).toArray();
    await db.transaction('rw', db.categories, db.items, async () => {
      // PHP-র রি-প্যারেন্টিং: সন্তানদের parentId = নিচের প্যারেন্ট
      for (const ch of children) {
        const r = dirty({ ...ch, parentId: c.parentId || null });
        await db.categories.put(r);
      }
      // আইটেমগুলোর categoryId খালি
      for (const it of items) {
        const r = dirty({ ...it, categoryId: null });
        await db.items.put(r);
      }
      const rec = dirty({ ...c, deleted: 1 });
      await db.categories.put(rec);
    });
    showToast('ক্যাটাগরি ডিলিট হয়েছে (সন্তানরা সরে গেছে)।');
  }

  return (
    <Modal open={open} onClose={() => { setOpenModal(null); setEditing(null); }} title="📁 ক্যাটাগরি ও ইউনিক কালার">
      <div style={{ border: '1px dashed #cbd5e1', borderRadius: 10, padding: 10, marginBottom: 10 }}>
        <div style={{ fontSize: 12.5, fontWeight: 800, marginBottom: 6 }}>{editing ? `✏️ এডিট: ${editing.nameBn}` : '➕ নতুন ক্যাটাগরি'}</div>
        <div className="form-row-2">
          <div className="form-group"><label>নাম (বাংলা) *</label>
            <input className="form-control" value={nameBn} onChange={(e) => setNameBn(e.target.value)} />
          </div>
          <div className="form-group"><label>নাম (English)</label>
            <input className="form-control" value={nameEn} onChange={(e) => setNameEn(e.target.value)} placeholder="auto-fill" />
          </div>
        </div>
        <div className="form-group"><label>প্যারেন্ট ক্যাটাগরি (ছোট রাখতে)</label>
          <select className="form-control" value={parentId} onChange={(e) => setParentId(e.target.value)}>
            <option value="">— রুট (টপ লেভেল) —</option>
            {tree.map(({ c, depth }) => (
              <option key={c.id} value={c.id}>{'— '.repeat(depth)}{c.nameBn}</option>
            ))}
          </select>
        </div>
        <div className="form-group"><label>কালার কোড</label>
          <input type="color" className="form-control" style={{ height: 40, padding: 4 }} value={color} onChange={(e) => setColor(e.target.value)} />
          <div className="color-swatches">
            {DEFAULT_COLORS.map(col => (
              <button key={col} type="button" className={`swatch ${color === col ? 'active' : ''}`} style={{ background: col }} onClick={() => setColor(col)} aria-label={col} />
            ))}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <button type="button" className="btn-submit" style={{ margin: 0 }} onClick={save}>{editing ? '💾 আপডেট' : '💾 সেভ করুন'}</button>
          {editing && <button type="button" className="btn-submit btn-danger" style={{ margin: 0 }} onClick={resetForm}>বাতিল</button>}
        </div>
      </div>

      <div style={{ maxHeight: 260, overflowY: 'auto' }}>
        {tree.map(({ c, depth }) => (
          <div className="cat-tree-item" key={c.id} style={{ marginLeft: depth * 12, borderLeft: `3px solid ${c.colorCode}` }}>
            <span>{depth > 0 ? '↳ ' : ''}{c.nameBn} <small style={{ color: '#94a3b8' }}>#{c.id}</small></span>
            <span style={{ display: 'flex', gap: 4 }}>
              <span style={{ width: 12, height: 12, borderRadius: '50%', background: c.colorCode, display: 'inline-block' }} />
              <button type="button" className="btn-mini" title="এডিট" onClick={() => beginEdit(c)}>✏️</button>
              <button type="button" className="btn-mini" title="ডিলিট" onClick={() => remove(c)}>🗑️</button>
            </span>
          </div>
        ))}
      </div>
    </Modal>
  );
}
