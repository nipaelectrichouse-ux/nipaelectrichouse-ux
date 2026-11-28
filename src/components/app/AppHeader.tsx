'use client';

// টপ হেডার — টাইটেল রো + বাটন রো + সার্চ রো (PHP-র হুবহু ডিজাইন)
// + নতুন: সিঙ্ক স্ট্যাটাস ব্যাজ (Online • Synced / Syncing... / Offline Mode)
import { useEffect, useRef, useState } from 'react';
import { useUIStore } from '@/lib/uiStore';
import { useSyncStore, syncNow } from '@/lib/dexie/sync';
import { StatusPill } from './LoginScreen';

export default function AppHeader({ itemCount }: { itemCount: number }) {
  const { lang, setLang, privacy, togglePrivacy, searchQuery, setSearchQuery, setOpenModal } = useUIStore();
  const sync = useSyncStore();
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
          <button type="button" className="btn-top btn-cat-top" onClick={() => setOpenModal('category')}>📁 ক্যাটাগরি</button>
          <button type="button" className="btn-top btn-add-top" onClick={() => { useUIStore.getState().setEditingItem(null); useUIStore.getState().setOpenModal('itemForm'); }}>+ নতুন</button>
          <button type="button" className="btn-top" onClick={() => setLang(lang === 'bn' ? 'en' : 'bn')}>
            {lang === 'bn' ? 'EN' : 'বাংলা'}
          </button>
          <a className="btn-top" href="#" onClick={(e) => { e.preventDefault(); if (confirm('অ্যাপ লক করতে চান?')) { sessionStorage.clear(); localStorage.removeItem('shop_pin_ok'); location.reload(); } }}>🔒</a>
        </div>
      </div>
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
