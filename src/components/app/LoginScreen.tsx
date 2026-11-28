'use client';

// PIN লক স্ক্রিন — PHP লগইনের হুবহু ডিজাইন (ডিফল্ট পিন: 1234)
import { useState } from 'react';
import { setUnlocked } from '@/lib/localStore';
import { useSyncStore } from '@/lib/dexie/sync';
import { apiUrl } from '@/lib/api';

const APP_PIN = '1234';

export default function LoginScreen({ onUnlock }: { onUnlock: () => void }) {
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const sync = useSyncStore();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (pin === APP_PIN) {
      setUnlocked(true);
      onUnlock();
    } else {
      setErr('ভুল পিন কোড! / Invalid PIN!');
      setPin('');
    }
  }

  return (
    <div className="login-screen">
      <form className="login-box" onSubmit={submit}>
        <div className="shop-ico">⚡</div>
        <h1>ইলেকট্রিক্যাল শপ</h1>
        <div className="sub">স্মার্ট রেট খাতা ও মাল্টি-ড্রাফট POS</div>
        {err && <div className="login-err">{err}</div>}
        <input
          type="password"
          className="login-input"
          value={pin}
          onChange={(e) => { setPin(e.target.value.replace(/\D/g, '').slice(0, 6)); setErr(''); }}
          placeholder="••••"
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={6}
          autoFocus
          aria-label="সিকিউরিটি পিন"
        />
        <button type="submit" className="login-btn">প্রবেশ করুন / Unlock</button>
        <div className="login-hint">সিকিউরিটি পিন দিন (Default: 1234)</div>
        <div className="login-syncrow">
          <StatusPill state={sync.state} online={sync.online} pending={sync.pendingCount} onClick={() => void fetch(apiUrl('/api/health'))} />
        </div>
      </form>
    </div>
  );
}

export function StatusPill({ state, online, pending, lastError, onClick }: {
  state: string; online: boolean; pending: number; lastError?: string | null; onClick?: () => void;
}) {
  let cls = 's-offline', label = 'Offline Mode';
  if (!online || state === 'offline') { cls = 's-offline'; label = 'Offline Mode'; }
  else if (state === 'syncing') { cls = 's-syncing'; label = 'Syncing...'; }
  else if (state === 'error') { cls = 's-error'; label = 'Sync Error'; }
  else if (pending > 0) { cls = 's-pending'; label = `${pending} Pending`; }
  else if (state === 'synced') { cls = 's-synced'; label = 'Online • Synced'; }
  else { cls = 's-synced'; label = 'Online'; }
  return (
    <button type="button" className={`sync-badge ${cls}`} onClick={onClick} title={lastError ? `সিঙ্ক এরর: ${lastError}` : 'সিঙ্ক স্ট্যাটাস'}>
      <span className="dot" />
      {label}
    </button>
  );
}
