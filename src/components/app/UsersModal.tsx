'use client';

// ============================================================
// 👥 ইউজার ম্যানেজমেন্ট (ফেজ ১) — শুধু super_admin
// • নতুন স্টাফ/ম্যানেজার তৈরি (রোলসহ)
// • সক্রিয়/নিষ্ক্রিয়, পাসওয়ার্ড/পিন রিসেট, সফট-ডিলিট
// সব লেখা Dexie-তে (অফলাইন-ফার্স্ট) → সিঙ্কে সার্ভারে যায়;
// সার্ভার users-push গার্ড: শুধু users.manage-ধারী push করতে পারে।
// ============================================================
import { useMemo, useState } from 'react';
import Modal from './Modal';
import { db, dirty } from '@/lib/dexie/db';
import { useUIStore } from '@/lib/uiStore';
import { audit, useCan, useAuthStore } from '@/lib/authClient';
import { ROLES, ROLE_LABELS, type Role } from '@/lib/permissions';
import { fmtDateSafe, genId } from '@/lib/format';
import { useLiveQuery } from 'dexie-react-hooks';
import bcrypt from 'bcryptjs';
import { useShops, useWarehouses } from '@/hooks/useAppData';
import type { UserRec } from '@/lib/types';

function newToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return 'tk_' + Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
}

export default function UsersModal() {
  const { openModal, setOpenModal, showToast } = useUIStore();
  const open = openModal === 'users';
  const permitted = useCan('users.manage');

  const users = useLiveQuery(() => db.users.filter(u => !u.deleted).toArray(), [], []) ?? [];
  // ফেজ ২ — লোকেশন-অ্যাসাইনমেন্টের জন্য শপ/গুদাম লিস্ট
  const shops = useShops();
  const warehouses = useWarehouses();

  // নতুন-ইউজার ফর্ম
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [pin, setPin] = useState('');
  const [role, setRole] = useState<Role>('staff_sales');
  const [shopId, setShopId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  // পাসওয়ার্ড রিসেট স্টেট
  const [resetFor, setResetFor] = useState<UserRec | null>(null);
  const [newPass, setNewPass] = useState('');

  const sorted = useMemo(() => [...users].sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || '')), [users]);
  const activeCount = sorted.filter(u => u.isActive).length;

  async function createUser(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    if (!name.trim() || !username.trim() || !password) { setErr('নাম, ইউজারনেম ও পাসওয়ার্ড দিন'); return; }
    const uname = username.trim().toLowerCase();
    if (!/^[a-z0-9_\.]{3,32}$/.test(uname)) { setErr('ইউজারনেম: ৩-৩২ অক্ষর ছোট হরফ/সংখ্যা/_'); return; }
    if (password.length < 4) { setErr('পাসওয়ার্ড কমপক্ষে ৪ অক্ষর'); return; }
    if (pin && !/^\d{4,6}$/.test(pin)) { setErr('পিন ৪-৬ সংখ্যা'); return; }
    if (sorted.some(u => u.username.toLowerCase() === uname)) { setErr('এই ইউজারনেম আগেই আছে!'); return; }

    setBusy(true);
    try {
      const rec: UserRec = dirty({
        id: genId(),
        name: name.trim().slice(0, 100),
        phone: phone.trim().slice(0, 20),
        username: uname,
        passwordHash: await bcrypt.hash(password, 10),
        pinHash: pin ? await bcrypt.hash(pin, 8) : '',
        role,
        userToken: newToken(),
        // ফেজ ২: staff_warehouse-এর লোকেশন = warehouseId-তে; shopId খালি রাখতে হবে —
        // (দুইটাতেই একই id বসালে stockStore ভুল করে shop: হিসেবে ধরে নিত!)
        shopId: role === 'staff_warehouse' ? null : (shopId || null),
        warehouseId: role === 'staff_warehouse' ? (warehouseId || null) : null,
        isActive: true,
        lastLoginAt: null,
        createdAt: new Date().toISOString(),
        synced: 0, updatedAt: Date.now(), deleted: 0,
      } as UserRec);
      await db.users.put(rec);
      await audit('create', 'User', rec.id, { after: { name: rec.name, username: rec.username, role: rec.role, shopId: rec.shopId, warehouseId: rec.warehouseId } });
      showToast(`✓ নতুন ইউজার: ${rec.name} (${rec.role})`);
      setName(''); setUsername(''); setPhone(''); setPassword(''); setPin(''); setRole('staff_sales'); setShopId(''); setWarehouseId('');
    } finally { setBusy(false); }
  }

  /** ফেজ ২ — ইউজারের লোকেশন-অ্যাসাইনমেন্ট বদল (মালিক)।
 *  ⚠️ রি-রিড + শুধু-প্যাচ: রেন্ডারের পুরনো স্ন্যাপশট পুট করলে সার্ভারের নতুন
 *  পাসওয়ার্ড-হ্যাশ/টোকেন পুরনো মানে ওভাররাইট হতো পারত (LWW-ক্লোবার)। */
  async function assignLocation(u: UserRec, patch: { shopId?: string | null; warehouseId?: string | null }) {
    const cur = await db.users.get(u.id);
    if (!cur || cur.deleted) { showToast('ইউজার পাওয়া যায়নি', 'error'); return; }
    await db.users.put(dirty({ ...cur, ...patch }));
    await audit('update', 'User', u.id, { before: { shopId: cur.shopId, warehouseId: cur.warehouseId }, after: patch });
    showToast(`✓ ${u.name}-এর লোকেশন সেট হয়েছে — পরের লগইনে কার্যকর`);
  }

  async function toggleActive(u: UserRec) {
    if (u.id === useAuthStore.getState().user?.userId) {
      showToast('নিজের অ্যাকাউন্ট নিষ্ক্রিয় করা যায় না!', 'error');
      return;
    }
    const cur = await db.users.get(u.id);
    if (!cur || cur.deleted) return;
    const rec = dirty({ ...cur, isActive: !cur.isActive });
    await db.users.put(rec);
    await audit('update', 'User', u.id, { before: { isActive: cur.isActive }, after: { isActive: rec.isActive } });
    showToast(rec.isActive ? `${u.name} সক্রিয় করা হলো` : `${u.name} নিষ্ক্রিয় করা হলো — আর লগইন পারবে না`);
  }

  async function saveNewPass(e: React.FormEvent) {
    e.preventDefault();
    if (!resetFor || !newPass) return;
    if (newPass.length < 4) { showToast('পাসওয়ার্ড কমপক্ষে ৪ অক্ষর', 'error'); return; }
    const cur = await db.users.get(resetFor.id);
    if (!cur || cur.deleted) { setResetFor(null); return; }
    const rec = dirty({ ...cur, passwordHash: await bcrypt.hash(newPass, 10) });
    await db.users.put(rec);
    await audit('update', 'User', resetFor.id, { after: { passwordReset: true } });
    showToast(`✓ ${resetFor.name}-এর পাসওয়ার্ড রিসেট হয়েছে`);
    setResetFor(null); setNewPass('');
  }

  async function removeUser(u: UserRec) {
    if (u.id === useAuthStore.getState().user?.userId) {
      showToast('নিজের অ্যাকাউন্ট ডিলিট করা যায় না!', 'error');
      return;
    }
    if (!confirm(`${u.name} (${u.username}) — ডিলিট করতে চান? হিস্ট্রি থাকবে, লগইন বন্ধ হবে।`)) return;
    const cur = await db.users.get(u.id);
    if (!cur) return;
    const rec = dirty({ ...cur, deleted: 1, isActive: false });
    await db.users.put(rec);
    await audit('delete', 'User', u.id, { before: { name: u.name, role: u.role } });
    showToast('ইউজার মুছে ফেলা হয়েছে (সফট-ডিলিট)');
  }

  return (
    <Modal open={open && permitted} onClose={() => setOpenModal(null)} title={`👥 ইউজার ও রোল (${activeCount} সক্রিয় / ${sorted.length})`}>
      {!permitted ? (
        <div className="empty-state"><div className="big">🔒</div>শুধু মালিক (সুপার অ্যাডমিন) ইউজার ম্যানেজ করতে পারেন।</div>
      ) : (
        <>
          {/* নতুন ইউজার */}
          <form className="memo-card-panel" style={{ marginBottom: 10 }} onSubmit={createUser}>
            <div style={{ fontSize: 12, fontWeight: 800, color: '#0f766e', marginBottom: 6 }}>➕ নতুন ইউজার তৈরি করুন</div>
            {err && <div className="login-err" style={{ marginBottom: 6 }}>{err}</div>}
            <div className="form-row-2">
              <input className="form-control" placeholder="পুরো নাম" value={name} onChange={(e) => { setName(e.target.value); setErr(''); }} aria-label="নাম" />
              <input className="form-control" placeholder="ইউজারনেম (ছোট হরফে)" value={username} onChange={(e) => { setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_\.]/g, '')); setErr(''); }} aria-label="ইউজারনেম" />
            </div>
            <div className="form-row-2" style={{ marginTop: 6 }}>
              <input className="form-control" placeholder="মোবাইল (ঐচ্ছিক)" value={phone} onChange={(e) => { setPhone(e.target.value.replace(/[^\d+]/g, '')); setErr(''); }} aria-label="ফোন" inputMode="tel" />
              <select className="form-control" value={role} onChange={(e) => setRole(e.target.value as Role)} aria-label="রোল">
                {ROLES.map(r => <option key={r} value={r}>{ROLE_LABELS[r].bn} ({r})</option>)}
              </select>
            </div>
            <div className="form-row-2" style={{ marginTop: 6 }}>
              <input className="form-control" type="password" placeholder="পাসওয়ার্ড (৪+ অক্ষর)" value={password} onChange={(e) => { setPassword(e.target.value); setErr(''); }} aria-label="পাসওয়ার্ড" autoComplete="new-password" />
              <input className="form-control" type="password" placeholder="দ্রুত আনলক পিন (৪-৬ সংখ্যা, ঐচ্ছিক)" value={pin} onChange={(e) => { setPin(e.target.value.replace(/\D/g, '').slice(0, 6)); setErr(''); }} aria-label="পিন" inputMode="numeric" />
            </div>
            {/* ফেজ ২ — লোকেশন-অ্যাসাইনমেন্ট */}
            <div className="form-row-2" style={{ marginTop: 6 }}>
              <select className="form-control" value={shopId} onChange={(e) => { setShopId(e.target.value); if (e.target.value) setWarehouseId(''); }} aria-label="দোকান">
                <option value="">🏪 দোকান: সব/অ্যাডমিন-লেভেল</option>
                {shops.map(s => <option key={s.id} value={s.id}>🏪 {s.name}</option>)}
              </select>
              <select className="form-control" value={warehouseId} onChange={(e) => { setWarehouseId(e.target.value); if (e.target.value) setShopId(''); }} aria-label="গুদাম">
                <option value="">🏭 গুদাম: নেই</option>
                {warehouses.map(w => <option key={w.id} value={w.id}>🏭 {w.name}</option>)}
              </select>
            </div>
            <div style={{ fontSize: 10.5, color: '#64748b', marginTop: 2 }}>স্টাফকে দোকান বা গুদাম দিন — সে শুধু নিজের লোকেশনের স্টক-ডাটা পাঠাতে পারবে।</div>
            <button type="submit" className="btn-submit" style={{ marginTop: 8 }} disabled={busy}>{busy ? 'তৈরি হচ্ছে (হ্যাশ)...' : '✓ ইউজার তৈরি করুন'}</button>
            <div style={{ fontSize: 10.5, color: '#64748b', marginTop: 4 }}>নতুন ইউজার প্রথম লগইনে নিজের ডিভাইসে অনলাইন লগইন করবে — এরপর অফলাইনেও ঢুকতে পারবে।</div>
          </form>

          {/* পাসওয়ার্ড রিসেট */}
          {resetFor && (
            <form className="memo-card-panel" style={{ background: '#fef2f2', borderColor: '#fecdd3', marginBottom: 10 }} onSubmit={saveNewPass}>
              <div style={{ fontSize: 12, fontWeight: 800, color: '#b91c1c', marginBottom: 6 }}>🔑 {resetFor.name} ({resetFor.username}) — নতুন পাসওয়ার্ড</div>
              <div className="form-row-2">
                <input className="form-control" type="password" placeholder="নতুন পাসওয়ার্ড (৪+)" value={newPass} onChange={(e) => setNewPass(e.target.value)} aria-label="নতুন পাসওয়ার্ড" autoFocus />
                <button type="submit" className="btn-submit" style={{ background: '#b91c1c', margin: 0 }}>রিসেট করুন</button>
              </div>
              <button type="button" className="btn-submit btn-danger" style={{ marginTop: 6, fontSize: 12 }} onClick={() => { setResetFor(null); setNewPass(''); }}>বাতিল</button>
            </form>
          )}

          {/* লিস্ট */}
          {sorted.length === 0 ? (
            <div className="empty-state">এখনো কোনো ইউজার নেই (আপনি ছাড়া — সার্ভার সিঙ্ক হলে সব এখানে দেখা যাবে)।</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {sorted.map(u => (
                <div key={u.id} className="cust-card" style={{ borderLeftColor: u.isActive ? '#0f766e' : '#f59e0b' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, alignItems: 'center' }}>
                    <div style={{ minWidth: 0 }}>
                      <div className="cname" style={{ fontWeight: 800 }}>{u.name} {!u.isActive && <small style={{ color: '#b45309' }}>(নিষ্ক্রিয়)</small>}</div>
                      <div style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>
                        @{u.username} · {ROLE_LABELS[u.role as Role]?.bn || u.role}
                        {u.phone ? <> · {u.phone}</> : null}
                        {u.lastLoginAt ? <> · শেষ লগইন: {fmtDateSafe(u.lastLoginAt)}</> : <> · এখনো লগইন করেনি</>}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 5, flexShrink: 0, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                      <select
                        aria-label="দোকান"
                        value={u.shopId || ''}
                        onChange={(e) => void assignLocation(u, { shopId: e.target.value || null, warehouseId: e.target.value ? null : u.warehouseId })}
                        style={{ fontSize: 10.5, borderRadius: 6, padding: '3px 6px', border: '1px solid #cbd5e1', background: '#f8fafc' }}
                        title="এই ইউজারের দোকান"
                      >
                        <option value="">🏪 সব</option>
                        {shops.map(s => <option key={s.id} value={s.id}>🏪 {s.name}</option>)}
                      </select>
                      <select
                        aria-label="গুদাম"
                        value={u.warehouseId || ''}
                        onChange={(e) => void assignLocation(u, { warehouseId: e.target.value || null, shopId: e.target.value ? null : u.shopId })}
                        style={{ fontSize: 10.5, borderRadius: 6, padding: '3px 6px', border: '1px solid #cbd5e1', background: '#f8fafc' }}
                        title="এই ইউজারের গুদাম"
                      >
                        <option value="">🏭 নেই</option>
                        {warehouses.map(w => <option key={w.id} value={w.id}>🏭 {w.name}</option>)}
                      </select>
                      <button type="button" className="btn-mini" title={u.isActive ? 'নিষ্ক্রিয় করুন' : 'সক্রিয় করুন'} onClick={() => void toggleActive(u)}>{u.isActive ? '⏸️' : '▶️'}</button>
                      <button type="button" className="btn-mini" title="পাসওয়ার্ড রিসেট" onClick={() => { setResetFor(u); setNewPass(''); }}>🔑</button>
                      <button type="button" className="btn-mini" title="ডিলিট" onClick={() => void removeUser(u)}>🗑️</button>
                    </div>
                  </div>
                </div>
              ))}
              <div style={{ fontSize: 11, color: '#64748b', textAlign: 'center', marginTop: 6 }}>
                রোল পারমিশন সার্ভারেও enforce হয় — শুধু UI-তে লুকানো নয়।
              </div>
            </div>
          )}
        </>
      )}
    </Modal>
  );
}
