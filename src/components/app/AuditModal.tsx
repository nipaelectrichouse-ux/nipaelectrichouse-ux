'use client';

// ============================================================
// 📜 অডিট লগ ভিউয়ার (ফেজ ১) — শুধু admin/super_admin দেখতে পারে
// সার্ভারের /api/admin/audit থেকে লোড (অনলাইন লাগে)
// ফিল্টার: ইউজার / entity / action / তারিখ-রেঞ্জ
// ============================================================
import { useCallback, useEffect, useState } from 'react';
import Modal from './Modal';
import { useUIStore } from '@/lib/uiStore';
import { useAuthStore, authHeaders } from '@/lib/authClient';
import { can, ROLE_LABELS, type Role } from '@/lib/permissions';
import { apiUrl } from '@/lib/api';
import { fmtDateSafe } from '@/lib/format';

interface AuditRow {
  id: string;
  userId: string | null;
  userName: string;
  action: string;
  entity: string;
  entityId: string | null;
  at: number;
  deviceId: string;
}

const ACTION_BN: Record<string, string> = {
  create: 'তৈরি', update: 'এডিট', delete: 'ডিলিট',
  login: 'লগইন', login_offline: 'লগইন (অফলাইন)', login_failed: 'লগইন ব্যর্থ', logout: 'লগআউট',
  setup: 'সেটআপ', print: 'প্রিন্ট', export: 'এক্সপোর্ট',
  adjust: 'অ্যাডজাস্ট', approve: 'অনুমোদন', upload: 'আপলোড',
};

const ENTITY_BN: Record<string, string> = {
  User: 'ইউজার', Item: 'আইটেম', Category: 'ক্যাটাগরি', Customer: 'কাস্টমার',
  Due: 'বাকি/মেমো', Return: 'ফেরত', Sale: 'বিক্রি', Image: 'ছবি', Shop: 'দোকান',
};

export default function AuditModal() {
  const { openModal, setOpenModal } = useUIStore();
  const auth = useAuthStore();
  const open = openModal === 'audit';

  const [rows, setRows] = useState<AuditRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fEntity, setFEntity] = useState('');
  const [fAction, setFAction] = useState('');
  const [fFrom, setFFrom] = useState('');
  const [fTo, setFTo] = useState('');

  const permitted = auth.user ? can(auth.user.role, 'audit.view') : false;

  const load = useCallback(async () => {
    if (!open || !permitted) return;
    setLoading(true); setError(null);
    try {
      const qs = new URLSearchParams();
      if (fEntity) qs.set('entity', fEntity);
      if (fAction) qs.set('action', fAction);
      if (fFrom) qs.set('from', fFrom);
      if (fTo) qs.set('to', fTo);
      qs.set('limit', '200');
      const res = await fetch(apiUrl('/api/admin/audit?' + qs.toString()), { headers: authHeaders() });
      const j = (await res.json()) as { ok?: boolean; total?: number; logs?: AuditRow[]; error?: string };
      if (!res.ok || !j.ok) throw new Error(j.error || `HTTP ${res.status}`);
      setRows(j.logs || []);
      setTotal(j.total || 0);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'অডিট লোড ব্যর্থ — ইন্টারনেট লাগবে');
    } finally {
      setLoading(false);
    }
  }, [open, permitted, fEntity, fAction, fFrom, fTo]);

  useEffect(() => { void load(); }, [load]);

  return (
    <Modal open={open} onClose={() => setOpenModal(null)} title="📜 অডিট লগ (কে কী করেছে)">
      {!permitted ? (
        <div className="empty-state">
          <div className="big">🔒</div>
          অডিট লগ দেখার অনুমতি আপনার নেই।
          <div style={{ marginTop: 6, fontSize: 12 }}>শুধু অ্যাডমিন/মালিক দেখতে পারেন।</div>
        </div>
      ) : (
        <>
          {/* ফিল্টার */}
          <div className="memo-card-panel" style={{ marginBottom: 10 }}>
            <div className="form-row-3">
              <div className="form-group" style={{ marginBottom: 6 }}>
                <label>ধরন (Entity)</label>
                <select className="form-control" value={fEntity} onChange={(e) => setFEntity(e.target.value)}>
                  <option value="">— সব —</option>
                  {Object.keys(ENTITY_BN).map(k => <option key={k} value={k}>{ENTITY_BN[k]}</option>)}
                </select>
              </div>
              <div className="form-group" style={{ marginBottom: 6 }}>
                <label>কাজ (Action)</label>
                <select className="form-control" value={fAction} onChange={(e) => setFAction(e.target.value)}>
                  <option value="">— সব —</option>
                  {Object.keys(ACTION_BN).map(k => <option key={k} value={k}>{ACTION_BN[k]}</option>)}
                </select>
              </div>
              <div className="form-group" style={{ marginBottom: 6 }}>
                <label>রিলোড</label>
                <button type="button" className="btn-submit" style={{ margin: 0 }} onClick={() => void load()} disabled={loading}>
                  {loading ? 'লোড হচ্ছে...' : '🔄 খুঁজুন'}
                </button>
              </div>
            </div>
            <div className="form-row-2">
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label>শুরু তারিখ</label>
                <input type="date" className="form-control" value={fFrom} onChange={(e) => setFFrom(e.target.value)} aria-label="শুরু তারিখ" />
              </div>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label>শেষ তারিখ</label>
                <input type="date" className="form-control" value={fTo} onChange={(e) => setFTo(e.target.value)} aria-label="শেষ তারিখ" />
              </div>
            </div>
          </div>

          {error && (
            <div className="login-err" style={{ marginBottom: 8, textAlign: 'center' }}>⚠️ {error}</div>
          )}

          {/* লিস্ট */}
          {loading && rows.length === 0 ? (
            <div className="empty-state">লোড হচ্ছে...</div>
          ) : rows.length === 0 && !error ? (
            <div className="empty-state">
              <div className="big">📜</div>
              কোনো অডিট রেকর্ড পাওয়া যায়নি (ফিল্টার বদলে দেখুন)।
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {rows.map(r => (
                <div key={r.id} className="cust-card" style={{ borderLeftColor: '#7c3aed', padding: '7px 10px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, alignItems: 'baseline' }}>
                    <span style={{ fontWeight: 800, fontSize: 12.5 }}>
                      {r.userName}
                      <span style={{ color: '#64748b', fontWeight: 600 }}> → {ACTION_BN[r.action] || r.action} → {ENTITY_BN[r.entity] || r.entity}</span>
                    </span>
                    <span style={{ fontSize: 10.5, color: '#64748b', whiteSpace: 'nowrap' }}>{fmtDateSafe(r.at)}</span>
                  </div>
                  <div style={{ fontSize: 10.5, color: '#94a3b8', marginTop: 2 }}>
                    {r.entityId ? `আইডি: ${r.entityId.slice(0, 14)} · ` : ''}ডিভাইস: {r.deviceId.slice(0, 10)}
                  </div>
                </div>
              ))}
              <div style={{ fontSize: 11, color: '#64748b', textAlign: 'center', marginTop: 6 }}>
                মোট {total} রেকর্ড — সর্বশেষ {rows.length} টি দেখানো হয়েছে
              </div>
            </div>
          )}
        </>
      )}
    </Modal>
  );
}
