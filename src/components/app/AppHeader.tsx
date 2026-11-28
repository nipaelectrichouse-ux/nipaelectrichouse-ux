'use client';

// টপ হেডার — টাইটেল রো + বাটন রো + সার্চ রো (PHP-র হুবহু ডিজাইন)
// + সিঙ্ক স্ট্যাটাস ব্যাজ (Online • Synced / Syncing... / Offline Mode)
// ফেজ ১: কে লগইন আছে (নাম+রোল ব্যাজ), লক/লগআউট, রোল-ভিত্তিক বাটন
// ফেজ ২: 📦 স্টক-বাটন (কম-স্টক ব্যাজসহ) + অ্যাকটিভ লোকেশন-স্ট্রিপ
import { useEffect, useMemo, useRef, useState } from 'react';
import { useUIStore } from '@/lib/uiStore';
import { useSyncStore, syncNow } from '@/lib/dexie/sync';
import { useAuthStore, useCan } from '@/lib/authClient';
import { ROLE_LABELS } from '@/lib/permissions';
import { useItems, useShops, useWarehouses, useStockLevels } from '@/hooks/useAppData';
import { lowStockAt, locationLabel } from '@/lib/stock';
import { useStockStore } from '@/lib/stockStore';
import { StatusPill } from './LoginScreen';

export default function AppHeader({ itemCount }: { itemCount: number }) {
  const { lang, setLang, privacy, togglePrivacy, searchQuery, setSearchQuery, setOpenModal } = useUIStore();
  const sync = useSyncStore();
  const auth = useAuthStore();
  const canCreate = useCan('masterdata.create');
  const canAudit = useCan('audit.view');
  const canUsers = useCan('users.manage');
  const canStock = useCan('stock.view');
  const canSwitchLoc = useCan('stock.adjust.approve'); // ম্যানেজার+ যে-কোনো লোকেশনে কাজ করতে পারে — সিলেক্টার তাদেরই

  // ফেজ ২ — স্টক-ব্যাজ + লোকেশন-স্ট্রিপ
  const items = useItems();
  const levels = useStockLevels();
  const shops = useShops();
  const warehouses = useWarehouses();
  const activeLoc = useStockStore((s) => s.active);
  const setActive = useStockStore((s) => s.setActive);

  const locationOptions = useMemo(() => ([
    ...shops.map(s => ({ type: 'shop' as const, id: s.id })),
    ...warehouses.map(w => ({ type: 'warehouse' as const, id: w.id })),
  ]), [shops, warehouses]);

  const lowCount = useMemo(
    () => (activeLoc ? lowStockAt(levels, items, activeLoc).length : 0),
    [levels, items, activeLoc]
  );

  const [listening, setListening] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // ?rack= ডিপ-লিংক (QR স্ক্যান করলে সার্চে র‍্যাক বসে যায়)
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    const rack = url.searchParams.get('rack');
    if (rack) {
      setSearchQuery(rack);
      if (inputRef.current) inputRef.current.value = rack;
    }
  }, []);

  function startVoiceSearch() {
    const SR = (window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown })
      .SpeechRecognition ?? (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition;
    if (!SR) { alert('এই ব্রাউজারে ভয়েস সার্চ সাপোর্ট করে না।'); return; }
    const rec = new (SR as new () => SpeechRecognitionLike)();
    rec.lang = lang === 'bn' ? 'bn-BD' : 'en-US';
    rec.interimResults = false;
    rec.onresult = (ev) => {
      const text = ev.results[0][0].transcript;
      setSearchQuery(text);
      if (inputRef.current) inputRef.current.value = text;
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    setListening(true);
    rec.start();
  }

  const showWholesale = !privacy;
  const roleBn = auth.user ? (ROLE_LABELS[auth.user.role]?.bn || auth.user.role) : '';

  return (
    <header className="top-header">
      <div className="header-top-row">
        <div className="app-title">⚡ রেট খাতা ({itemCount})</div>
        <div className="header-btns">
          <StatusPill
            state={sync.state}
            online={sync.online}
            pending={sync.pendingCount}
            lastError={sync.lastError}
            onClick={() => syncNow('badge')}
          />
          <button type="button" className={`btn-top ${showWholesale ? 'btn-privacy-shown' : ''}`} onClick={togglePrivacy} title="পাইকারি রেট লুকান/দেখান">
            {showWholesale ? '👁️' : '🙈'}
          </button>
          {canCreate && (
            <>
              <button type="button" className="btn-top btn-cat-top" onClick={() => setOpenModal('category')}>📁 ক্যাটাগরি</button>
              <button type="button" className="btn-top btn-add-top" onClick={() => { useUIStore.getState().setEditingItem(null); useUIStore.getState().setOpenModal('itemForm'); }}>+ নতুন</button>
            </>
          )}
          <button type="button" className="btn-top" onClick={() => setLang(lang === 'bn' ? 'en' : 'bn')}>
            {lang === 'bn' ? 'EN' : 'বাংলা'}
          </button>
          {canStock && (
            <button
              type="button"
              className="btn-top" title="স্টক ও গুদাম"
              onClick={() => setOpenModal('stock')}
            >
              📦{lowCount > 0 && <span className="nav-badge" style={{ background: '#e11d48', marginLeft: 3 }}>{lowCount}</span>}
            </button>
          )}
          {canUsers && (
            <button type="button" className="btn-top" title="ইউজার ও রোল" onClick={() => setOpenModal('users')}>👥</button>
          )}
          {canAudit && (
            <button type="button" className="btn-top" title="অডিট লগ" onClick={() => setOpenModal('audit')}>📜</button>
          )}
          <a
            className="btn-top" href="#" role="button"
            title={auth.user ? `${auth.user.name} (${roleBn}) — লক করুন` : 'লক'}
            onClick={(e) => {
              e.preventDefault();
              if (auth.user?.pinHash) {
                if (confirm('অ্যাপ লক করতে চান? আবার খুলতে পিন লাগবে।')) auth.lock();
                else if (confirm('পুরোপুরি লগআউট করতে চান?')) void auth.logout();
              } else if (confirm('পুরোপুরি লগআউট করতে চান?')) {
                void auth.logout();
              }
            }}
          >
            🔒
          </a>
        </div>
      </div>

      {/* কে লগইন আছে — ফেজ ১ */}
      {auth.user && (
        <div className="logged-in-strip">
          <span className="whoami">👤 {auth.user.name}</span>
          <span className="role-badge">{roleBn}</span>
          {/* ফেজ ২ — অ্যাকটিভ লোকেশন: ম্যানেজার+ বাছতে পারে; স্টাফের নিজেরটাই স্থির (সার্ভার-স্কোপের সাথে মিলবে) */}
          {activeLoc && locationOptions.length > 0 && (
            canSwitchLoc ? (
              <select
                aria-label="অ্যাকটিভ লোকেশন"
                value={Math.max(0, locationOptions.findIndex(o => o.type === activeLoc.type && o.id === activeLoc.id))}
                onChange={(e) => {
                  const o = locationOptions[parseInt(e.target.value, 10)];
                  if (o) setActive(o);
                }}
                style={{ fontSize: 11, borderRadius: 20, padding: '2px 8px', border: '1px solid #99f6e4', background: '#f0fdfa', color: '#0f766e', fontWeight: 700 }}
              >
                {locationOptions.map((o, i) => (
                  <option key={`${o.type}:${o.id}`} value={i}>{locationLabel(o, shops, warehouses)}</option>
                ))}
              </select>
            ) : (
              <span className="role-badge" style={{ background: '#f0fdfa', color: '#0f766e', border: '1px solid #99f6e4' }}>
                {locationLabel(activeLoc, shops, warehouses)}
              </span>
            )
          )}
        </div>
      )}

      <div className="search-wrapper">
        <input
          ref={inputRef}
          type="text"
          className="search-input"
          placeholder="নাম, ক্যাটাগরি, ব্র্যান্ড বা র‍্যাক লিখে খুঁজুন..."
          defaultValue={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          aria-label="আইটেম সার্চ"
        />
        <button type="button" className={`voice-btn ${listening ? 'listening' : ''}`} onClick={startVoiceSearch} aria-label="ভয়েস সার্চ">🎤</button>
        <button
          type="button"
          className="clear-search"
          style={{ display: searchQuery ? 'block' : 'none' }}
          onClick={() => { setSearchQuery(''); if (inputRef.current) inputRef.current.value = ''; }}
          aria-label="সার্ক মুছুন"
        >✕</button>
      </div>
    </header>
  );
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  onresult: ((ev: { results: { [k: number]: { [k: number]: { transcript: string } } } }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start: () => void;
}
