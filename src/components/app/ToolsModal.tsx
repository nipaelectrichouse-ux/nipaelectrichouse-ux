'use client';

// স্মার্ট টুলস ও ব্যাকআপ মডাল — ব্যাচ অপারেশন, QR, ব্যাকআপ/রিস্টোর
// + নতুন: ম্যানুয়াল সিঙ্ক + সার্ভার URL কনফিগ (Capacitor APK থেকে লাইভ ব্যাকএন্ড)
import { useState } from 'react';
import Modal from './Modal';
import { db, dirty } from '@/lib/dexie/db';
import { useCategories, useItems } from '@/hooks/useAppData';
import { useUIStore } from '@/lib/uiStore';
import { useSyncStore, syncNow, forceFullResync } from '@/lib/dexie/sync';
import { getAllDescendantIds, buildCatMap } from '@/lib/categoryUtils';
import { getApiBaseOverride, setApiBaseOverride } from '@/lib/localStore';
import { getApiBase } from '@/lib/api';
import { audit } from '@/lib/authClient';

const DEFAULT_COLORS = ['#0f766e', '#0284c7', '#7c3aed', '#db2777', '#ea580c', '#16a34a', '#4f46e5', '#b45309', '#0d9488', '#dc2626'];

export default function ToolsModal() {
  const { openModal, setOpenModal, showToast } = useUIStore();
  const open = openModal === 'tools';
  const categories = useCategories();
  const items = useItems();
  const sync = useSyncStore();

  // ব্যাচ খুচরা ডিসকাউন্ট
  const [batchCat, setBatchCat] = useState('');
  const [batchDisc, setBatchDisc] = useState('10');
  // বাল্ক প্রাইস
  const [bulkCat, setBulkCat] = useState('');
  const [bulkDir, setBulkDir] = useState('+');
  const [bulkType, setBulkType] = useState('percent');
  const [bulkVal, setBulkVal] = useState('5');
  // QR
  const [rack, setRack] = useState('');
  const [qrUrl, setQrUrl] = useState('');
  // সার্ভার URL
  const [apiBase, setApiBase] = useState('');

  const catMap = buildCatMap(categories);
  const catOptions = [{ id: '', label: '— সব আইটেম (All) —' }].concat(
    categories.map(c => ({ id: c.id, label: c.nameBn }))
  );

  async function applyBatchDiscount() {
    const disc = Math.min(99.9, parseFloat(batchDisc) || 0);
    if (disc <= 0) { showToast('ডিসকাউন্ট % দিন!', 'error'); return; }
    let targets = items;
    if (batchCat) {
      const ids = getAllDescendantIds(batchCat, catMap);
      targets = items.filter(i => i.categoryId && ids.includes(i.categoryId));
    }
    let n = 0;
    await db.transaction('rw', db.items, async () => {
      for (const it of targets) {
        const retail = it.wholesaleRate * (1 + it.retailMargin / 100); // বর্তমান খুচরা (ভিত্তি)
        const newWs = Math.round(retail * (1 - disc / 100) * 100) / 100;
        const newMargin = newWs > 0 ? Math.round(((retail - newWs) / newWs) * 1000) / 1000 : 0;
        const rec = dirty({ ...it, wholesaleRate: newWs, retailMargin: newMargin });
        await db.items.put(rec);
        n++;
      }
    });
    showToast(`নির্বাচিত ব্যাচের খুচরা রেট থেকে ${disc}% ডিসকাউন্টে পাইকারি রেট সেট হয়েছে! (${n} আইটেম)`);
    await audit('adjust', 'Item', null, { after: { batchDiscount: disc + '%', affected: n } });
  }

  async function applyBulkPrice() {
    const val = parseFloat(bulkVal) || 0;
    if (val <= 0) { showToast('মান দিন!', 'error'); return; }
    let targets = items;
    if (bulkCat) {
      const ids = getAllDescendantIds(bulkCat, catMap);
      targets = items.filter(i => i.categoryId && ids.includes(i.categoryId));
    }
    let n = 0;
    await db.transaction('rw', db.items, async () => {
      for (const it of targets) {
        let ws = it.wholesaleRate;
        if (bulkType === 'percent') {
          const factor = bulkDir === '+' ? (1 + val / 100) : (1 - val / 100);
          ws = Math.round(Math.max(0, ws * factor) * 100) / 100;
        } else {
          ws = Math.round(Math.max(0, bulkDir === '+' ? ws + val : ws - val) * 100) / 100;
        }
        const rec = dirty({ ...it, wholesaleRate: ws });
        await db.items.put(rec);
        n++;
      }
    });
    showToast(`বাল্ক দাম ${bulkDir === '+' ? 'বাড়ানো' : 'কমানো'} হয়েছে! (${n} আইটেম)`);
    await audit('adjust', 'Item', null, { after: { bulkPrice: `${bulkDir}${val}${bulkType === 'percent' ? '%' : '৳'}`, affected: n } });
  }

  async function generateQR() {
    if (!rack.trim()) { showToast('র‍্যাক নম্বর লিখুন!', 'error'); return; }
    try {
      const QRCode = (await import('qrcode' as string)).default as { toDataURL: (s: string, o?: object) => Promise<string> };
      const origin = typeof window !== 'undefined' ? window.location.origin : 'https://localhost';
      const url = `${origin}/?rack=${encodeURIComponent(rack.trim())}`;
      const dataUrl = await QRCode.toDataURL(url, { width: 180, margin: 1 });
      setQrUrl(dataUrl);
      showToast(`📍 Rack: ${rack} — QR তৈরি হয়েছে (অফলাইনেই বানায়)`);
    } catch {
      showToast('QR তৈরি ব্যর্থ', 'error');
    }
  }

  async function exportBackup() {
    const [cats, its, custs, dues, returns] = await Promise.all([
      db.categories.filter(r => !r.deleted).toArray(),
      db.items.filter(r => !r.deleted).toArray(),
      db.customers.filter(r => !r.deleted).toArray(),
      db.dues.filter(r => !r.deleted).toArray(),
      db.returns.filter(r => !r.deleted).toArray(),
    ]);
    const backup = {
      exported_at: new Date().toISOString(),
      categories: cats, items: its, customers: custs, due_ledger: dues, returns_log: returns,
    };
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    a.download = `electric_shop_backup_${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    await audit('export', 'Backup', null, { after: { items: its.length, dues: dues.length } });
    showToast('ব্যাকআপ ডাউনলোড হচ্ছে (JSON)...');
  }

  async function restoreBackup(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!confirm('রিস্টোর করলে বর্তমান IndexedDB-র সাথে মার্জ হবে (existing ID স্কিপ হবে)। চালিয়ে যাবেন?')) return;
    try {
      const json = JSON.parse(await file.text()) as Record<string, unknown[]>;
      let added = 0;
      await db.transaction('rw', db.categories, db.items, db.customers, db.dues, db.returns, async () => {
        // customers/categories: INSERT IGNORE সেমান্টিক্স (আইডি থাকলে স্কিপ)
        for (const c of (json.categories || []) as { id: string }[]) {
          if (await db.categories.get(c.id)) continue;
          await db.categories.put(dirty({ ...(c as object) } as never));
          added++;
        }
        for (const c of (json.customers || []) as { id: string }[]) {
          if (await db.customers.get(c.id)) continue;
          await db.customers.put(dirty({ ...(c as object) } as never));
          added++;
        }
        // items/due/returns: upsert (PHP-র plain INSERT)
        for (const it of (json.items || []) as { id: string }[]) {
          await db.items.put(dirty({ ...(it as object) } as never));
          added++;
        }
        for (const d of (json.due_ledger || json.dues || []) as { id: string }[]) {
          await db.dues.put(dirty({ ...(d as object) } as never));
          added++;
        }
        for (const r of (json.returns_log || json.returns || []) as { id: string }[]) {
          await db.returns.put(dirty({ ...(r as object) } as never));
          added++;
        }
      });
      showToast(`ব্যাকআপ রিস্টোর সফল হয়েছে! (~${added} রেকর্ড)`);
      await audit('update', 'Backup', null, { after: { restored: added, file: file.name } });
    } catch (err) {
      showToast('রিস্টোর ব্যর্থ: ' + (err instanceof Error ? err.message : 'JSON ভুল ফরম্যাট'), 'error');
    }
    if (e.target) e.target.value = '';
  }

  function saveApiBase() {
    const v = (apiBase || '').trim();
    // শুধু বৈধ http(s) URL নেবে — অন্য কিছু লিখলে রিজেক্ট
    if (v && !/^https?:\/\//i.test(v)) {
      showToast('ভুল! শুধু ওয়েব ঠিকানা দিন — যেমন: https://nipaelectrichouse-ux.vercel.app', 'error');
      return;
    }
    setApiBaseOverride(v || null);
    showToast(v ? `সার্ভার URL সেট হলো: ${v}` : 'সার্ভার URL রিসেট (ডিফল্ট)');
    setTimeout(() => location.reload(), 700);
  }

  return (
    <Modal open={open} onClose={() => setOpenModal(null)} title="⚙️ স্মার্ট টুলস ও ব্যাকআপ">
      {/* সিঙ্ক প্যানেল */}
      <div style={{ background: '#f0fdfa', border: '1px solid #99f6e4', borderRadius: 10, padding: 10, marginBottom: 10 }}>
        <div style={{ fontSize: 12.5, fontWeight: 800, color: '#115e59', marginBottom: 4 }}>⇅ ক্লাউড সিঙ্ক (TiDB MySQL)</div>
        <div style={{ fontSize: 12, color: '#334155', marginBottom: 6 }}>
          স্টেট: <b>{sync.state === 'error' ? '❌ এরর' : sync.state}</b> | পেন্ডিং: <b>{sync.pendingCount}</b>
          {sync.lastSyncAt ? <> | সর্বশেষ সিঙ্ক: <b>{new Date(sync.lastSyncAt).toLocaleTimeString('en-GB')}</b></> : null}
        </div>
        {sync.lastError && (
          <div style={{ background: '#fef2f2', border: '1px solid #fecdd3', color: '#991b1b', borderRadius: 8, padding: '6px 9px', fontSize: 11.5, fontWeight: 600, marginBottom: 6, wordBreak: 'break-word' }}>
            ⚠️ কারণ: {sync.lastError}
          </div>
        )}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
          <button type="button" className="btn-submit" style={{ margin: 0, background: '#0f766e' }} onClick={() => syncNow('tools')}>
            🔄 এখনই সিঙ্ক করুন
          </button>
          <button
            type="button"
            className="btn-submit"
            style={{ margin: 0, background: '#b45309' }}
            onClick={() => {
              if (!confirm('ফুল রি-সিঙ্ক: এই ফোনের সব ডাটা সার্ভারে আবার পাঠিয়ে সার্ভারের ভাঙা ডাটা ঠিক হবে। চালিয়ে যাবেন?')) return;
              forceFullResync().then(() => {
                showToast('✅ ফুল রি-সিঙ্ক সম্পন্ন — সার্ভারের ডাটা মেরামত হয়েছে');
                void audit('adjust', 'Sync', null, { after: { fullResync: true } });
              }).catch(() => showToast('ফুল রি-সিঙ্ক ব্যর্থ — আবার চেষ্টা করুন', 'error'));
            }}
          >
            🛠️ ফুল রি-সিঙ্ক (মেরামত)
          </button>
        </div>
        <div style={{ fontSize: 10.5, color: '#64748b', marginTop: 6 }}>
          ℹ️ সিঙ্ক এরর থাকলে “ফুল রি-সিঙ্ক” চালান — তারিখ/ডাটা ঠিক হয়ে যাবে।
        </div>
      </div>

      {/* ব্যাচ খুচরা ডিসকাউন্ট */}
      <div style={{ border: '1px dashed #cbd5e1', borderRadius: 10, padding: 10, marginBottom: 10 }}>
        <div style={{ fontSize: 12.5, fontWeight: 800, marginBottom: 6 }}>🏷️ ব্যাচ অনুযায়ী খুচরা রেট থেকে ডিসকাউন্ট দিয়ে পাইকারি রেট সেট</div>
        <div className="form-group"><label>ক্যাটাগরি</label>
          <select className="form-control" value={batchCat} onChange={(e) => setBatchCat(e.target.value)}>
            {catOptions.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
        </div>
        <div className="form-group"><label>ডিসকাউন্ট (%)</label>
          <input type="number" step="any" className="form-control" value={batchDisc} onChange={(e) => setBatchDisc(e.target.value)} />
        </div>
        <button type="button" className="btn-submit" style={{ background: '#b45309' }} onClick={applyBatchDiscount}>💾 প্রয়োগ করুন</button>
      </div>

      {/* বাল্ক প্রাইস */}
      <div style={{ border: '1px dashed #cbd5e1', borderRadius: 10, padding: 10, marginBottom: 10 }}>
        <div style={{ fontSize: 12.5, fontWeight: 800, marginBottom: 6 }}>📈📉 এক ক্লিকে বাল্ক দাম বাড়ানো / কমানো</div>
        <div className="form-group"><label>ক্যাটাগরি</label>
          <select className="form-control" value={bulkCat} onChange={(e) => setBulkCat(e.target.value)}>
            {catOptions.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
        </div>
        <div className="form-row-3">
          <div className="form-group"><label>দিক</label>
            <select className="form-control" value={bulkDir} onChange={(e) => setBulkDir(e.target.value)}>
              <option value="+">বাড়ান (+)</option>
              <option value="-">কমান (-)</option>
            </select>
          </div>
          <div className="form-group"><label>ধরন</label>
            <select className="form-control" value={bulkType} onChange={(e) => setBulkType(e.target.value)}>
              <option value="percent">শতাংশ (%)</option>
              <option value="fixed">টাকা (৳)</option>
            </select>
          </div>
          <div className="form-group"><label>মান</label>
            <input type="number" step="any" className="form-control" value={bulkVal} onChange={(e) => setBulkVal(e.target.value)} />
          </div>
        </div>
        <button type="button" className="btn-submit" style={{ background: '#0f766e' }} onClick={applyBulkPrice}>💾 প্রয়োগ করুন</button>
      </div>

      {/* QR জেনারেটর */}
      <div style={{ border: '1px dashed #cbd5e1', borderRadius: 10, padding: 10, marginBottom: 10 }}>
        <div style={{ fontSize: 12.5, fontWeight: 800, marginBottom: 6 }}>📱 র‍্যাক / বক্স QR কোড তৈরি</div>
        <div className="form-group"><label>র‍্যাক নম্বর লিখুন (যেমন: Rack-2)</label>
          <input className="form-control" value={rack} onChange={(e) => setRack(e.target.value)} placeholder="Rack-2" />
        </div>
        <button type="button" className="btn-submit" style={{ background: '#0284c7' }} onClick={generateQR}>🔗 QR বানান</button>
        {qrUrl && (
          <div style={{ textAlign: 'center', marginTop: 8 }}>
            { }
            <img src={qrUrl} alt={`Rack ${rack} QR`} width={180} height={180} style={{ borderRadius: 8, border: '1px solid #e2e8f0' }} />
            <div style={{ fontSize: 12, fontWeight: 700, marginTop: 4 }}>📍 Rack: {rack}</div>
          </div>
        )}
      </div>

      {/* ব্যাকআপ/রিস্টোর */}
      <div style={{ border: '1px dashed #cbd5e1', borderRadius: 10, padding: 10, marginBottom: 10 }}>
        <div style={{ fontSize: 12.5, fontWeight: 800, marginBottom: 6 }}>💾 ডাটাবেস ব্যাকআপ ও রিস্টোর (JSON)</div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button type="button" className="btn-submit" style={{ margin: 0, background: '#16a34a' }} onClick={exportBackup}>⬇️ ব্যাকআপ ডাউনলোড</button>
        </div>
        <div style={{ marginTop: 8 }}>
          <label className="btn-submit" style={{ background: '#0f172a', display: 'block', textAlign: 'center', cursor: 'pointer' }}>
            ⬆️ ব্যাকআপ রিস্টোর করুন
            <input type="file" accept=".json,application/json" hidden onChange={restoreBackup} />
          </label>
        </div>
      </div>

      {/* সার্ভার URL (APK) */}
      <div style={{ border: '1px dashed #cbd5e1', borderRadius: 10, padding: 10 }}>
        <div style={{ fontSize: 12.5, fontWeight: 800, marginBottom: 6 }}>🌐 লাইভ ব্যাকএন্ড সার্ভার URL (APK)</div>
        <div style={{ fontSize: 11.5, color: '#64748b', marginBottom: 6 }}>
          বর্তমান: <code style={{ wordBreak: 'break-all' }}>{getApiBase() || '(same-origin — ওয়েব সংস্করণ)'}</code>
        </div>
        <div className="form-group">
          <input
            className="form-control"
            placeholder="https://nipaelectrichouse-ux.vercel.app"
            defaultValue={getApiBaseOverride() || ''}
            onChange={(e) => setApiBase(e.target.value)}
          />
        </div>
        <div style={{ fontSize: 11, color: '#64748b', marginBottom: 6 }}>
          ℹ️ শুধু সম্পূর্ণ ঠিকানা লিখুন — কিছু যোগ করতে হবে না। APK-তে সাধারণত এটি আগেই সেট করা থাকে।
        </div>
        <button type="button" className="btn-submit" style={{ background: '#0284c7' }} onClick={saveApiBase}>💾 সার্ভার URL সেট করুন</button>
      </div>
    </Modal>
  );
}
