'use client';

// ============================================================
// লগইন স্ক্রিন (ফেজ ১) — হার্ডকোড "1234" PIN সম্পূর্ণ বাদ
// ৩-মোড:
//  • setup — প্রথমবার: মালিক-অ্যাকাউন্ট তৈরি (username+password+optional PIN)
//  • login — username/ফোন + পাসওয়ার্ড (অফলাইনে লোকাল যাচাই হয়)
//  • pin   — দ্রুত আনলক (PIN সেট থাকলে; লক-করা সেশন)
// ============================================================
import { useState } from 'react';
import { useSyncStore } from '@/lib/dexie/sync';
import { apiUrl, getApiBase, fetchTimeout } from '@/lib/api';
import { getApiBaseOverride, setApiBaseOverride } from '@/lib/localStore';
import { useAuthStore, authHeaders } from '@/lib/authClient';

export default function LoginScreen() {
  const auth = useAuthStore();
  const sync = useSyncStore();

  // ---------- setup ফর্ম ----------
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  // ---------- login ফর্ম ----------
  const [luser, setLuser] = useState('');
  const [lpass, setLpass] = useState('');

  // ---------- pin আনলক ----------
  const [upin, setUpin] = useState('');

  function clearErr() { setErr(''); }

  async function submitSetup(e: React.FormEvent) {
    e.preventDefault();
    clearErr();
    if (password !== confirm) { setErr('দুই পাসওয়ার্ড মিলছে না!'); return; }
    setBusy(true);
    const r = await auth.setupAccount(name, username, password, phone, pin);
    setBusy(false);
    if (!r.ok) setErr(r.error || 'সেটআপ ব্যর্থ');
  }

  async function submitLogin(e: React.FormEvent) {
    e.preventDefault();
    clearErr();
    if (!luser.trim() || !lpass) { setErr('ইউজারনেম ও পাসওয়ার্ড দিন'); return; }
    setBusy(true);
    const r = await auth.login(luser, lpass);
    setBusy(false);
    if (!r.ok) setErr(r.error || 'লগইন ব্যর্থ');
    else { setLpass(''); }
  }

  async function submitPin(e: React.FormEvent) {
    e.preventDefault();
    clearErr();
    if (!upin) return;
    setBusy(true);
    const r = await auth.unlockPin(upin);
    setBusy(false);
    if (!r.ok) { setErr(r.error || 'ভুল পিন'); setUpin(''); }
  }

  // ---------- রেন্ডার ----------
  let body: React.ReactNode;
  if (auth.phase === 'boot') {
    body = (
      <div className="login-box">
        <div className="shop-ico">⚡</div>
        <h1>ইলেকট্রিক্যাল শপ</h1>
        <div className="sub">লোড হচ্ছে… (সেটআপ/লগইন স্টেট যাচাই হচ্ছে)</div>
        <div className="login-hint">অফলাইন হলে একটু সময় লাগতে পারে…</div>
        <SyncRow state={sync.state} online={sync.online} pending={sync.pendingCount} />
      </div>
    );
  } else if (auth.phase === 'setup') {
    body = (
      <form className="login-box" onSubmit={submitSetup}>
        <div className="shop-ico">⚡</div>
        <h1>ইলেকট্রিক্যাল শপ</h1>
        <div className="sub">প্রথমবার সেটআপ — মালিক অ্যাকাউন্ট</div>
        {err && <div className="login-err">{err}</div>}
        <input className="login-input" type="text" placeholder="আপনার নাম (যেমন: মালিক)" value={name} onChange={(e) => { setName(e.target.value); clearErr(); }} aria-label="নাম" autoFocus />
        <input className="login-input" type="text" placeholder="ইউজারনেম (ছোট হরফে, যেমন: owner)" value={username} onChange={(e) => { setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_\.]/g, '')); clearErr(); }} aria-label="ইউজারনেম" inputMode="text" autoComplete="username" />
        <input className="login-input" type="tel" placeholder="মোবাইল (ঐচ্ছিক)" value={phone} onChange={(e) => { setPhone(e.target.value.replace(/[^\d+]/g, '')); clearErr(); }} aria-label="ফোন" />
        <input className="login-input" type="password" placeholder="পাসওয়ার্ড (৪+ অক্ষর)" value={password} onChange={(e) => { setPassword(e.target.value); clearErr(); }} aria-label="পাসওয়ার্ড" autoComplete="new-password" />
        <input className="login-input" type="password" placeholder="পাসওয়ার্ড আবার লিখুন" value={confirm} onChange={(e) => { setConfirm(e.target.value); clearErr(); }} aria-label="পাসওয়ার্ড নিশ্চিত" autoComplete="new-password" />
        <input className="login-input" type="password" placeholder="দ্রুত আনলক পিন (ঐচ্ছিক, ৪-৬ সংখ্যা)" value={pin} onChange={(e) => { setPin(e.target.value.replace(/\D/g, '').slice(0, 6)); clearErr(); }} aria-label="পিন" inputMode="numeric" />
        <button type="submit" className="login-btn" disabled={busy}>{busy ? 'তৈরি হচ্ছে...' : 'অ্যাকাউন্ট তৈরি করুন'}</button>
        <div className="login-hint">এই অ্যাকাউন্টটিই দোকানের মালিক (সুপার অ্যাডমিন) হবে — নিরাপদ রাখুন।</div>
        <ServerPanel />
        <SyncRow state={sync.state} online={sync.online} pending={sync.pendingCount} />
      </form>
    );
  } else if (auth.phase === 'pin') {
    body = (
      <form className="login-box" onSubmit={submitPin}>
        <div className="shop-ico">⚡</div>
        <h1>ইলেকট্রিক্যাল শপ</h1>
        <div className="sub">🔒 {auth.user?.name || 'লক করা'} — পিন দিয়ে খুলুন</div>
        {err && <div className="login-err">{err}</div>}
        <input
          type="password" className="login-input" value={upin}
          onChange={(e) => { setUpin(e.target.value.replace(/\D/g, '').slice(0, 6)); clearErr(); }}
          placeholder="••••" inputMode="numeric" pattern="[0-9]*" maxLength={6}
          autoFocus aria-label="পিন কোড"
        />
        <button type="submit" className="login-btn" disabled={busy}>আনলক করুন</button>
        <button type="button" className="login-btn" style={{ background: '#64748b' }} onClick={() => void auth.logout()}>অন্য অ্যাকাউন্টে যান</button>
        <SyncRow state={sync.state} online={sync.online} pending={sync.pendingCount} />
      </form>
    );
  } else {
    // login / offline-first-login
    const hint = auth.phase === 'offline-first-login'
      ? 'সার্ভারে পৌঁছানো যাচ্ছে না — সেভ-করা ইউজারে অফলাইন লগইন'
      : 'ইউজারনেম ও পাসওয়ার্ড দিয়ে প্রবেশ করুন';
    // নেটওয়ার্ক ফিরলে সার্ভার-স্টেট আবার চেক করার বাটন (ফ্ল্যাকি নেটওয়ার্কের জন্য)
    const showRecheck = !!auth.bootError || auth.phase === 'offline-first-login';
    body = (
      <form className="login-box" onSubmit={submitLogin}>
        <div className="shop-ico">⚡</div>
        <h1>ইলেকট্রিক্যাল শপ</h1>
        <div className="sub">স্মার্ট রেট খাতা ও মাল্টি-ড্রাফট POS</div>
        {auth.bootError && <div className="login-err">{auth.bootError}</div>}
        {err && <div className="login-err">{err}</div>}
        <input
          type="text" className="login-input" value={luser}
          onChange={(e) => { setLuser(e.target.value); clearErr(); }}
          placeholder="ইউজারনেম বা মোবাইল" autoFocus autoComplete="username" aria-label="ইউজারনেম"
        />
        <input
          type="password" className="login-input" value={lpass}
          onChange={(e) => { setLpass(e.target.value); clearErr(); }}
          placeholder="পাসওয়ার্ড" autoComplete="current-password" aria-label="পাসওয়ার্ড"
        />
        <button type="submit" className="login-btn" disabled={busy}>{busy ? 'চেক হচ্ছে...' : 'প্রবেশ করুন / Login'}</button>
        {showRecheck && (
          <button type="button" className="login-btn" style={{ background: '#64748b' }} disabled={auth.booting} onClick={() => { void auth.recheck(); }}>
            {auth.booting ? 'চেক হচ্ছে...' : '🔄 ইন্টারনেট চালু হলে আবার চেষ্টা করুন'}
          </button>
        )}
        <div className="login-hint">{hint}</div>
        <ServerPanel />
        <SyncRow state={sync.state} online={sync.online} pending={sync.pendingCount} />
      </form>
    );
  }

  return <div className="login-screen">{body}</div>;
}

function SyncRow({ state, online, pending }: { state: string; online: boolean; pending: number }) {
  return (
    <div className="login-syncrow">
      <StatusPill state={state} online={online} pending={pending} onClick={() => { void fetch(apiUrl('/api/health')).catch(() => {}); }} />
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

// ============================================================
// 🌐 সার্ভার-প্যানেল (লগইন-স্ক্রিন ডায়াগনস্টিক)
// লগইন না-হলে Tools-মোডালে পৌঁছানো যায় না — তাই সার্ভার-ঠিকানা
// দেখা/টেস্ট/বদলানোর সুবিধা এখানেই:
//   • বর্তমান API-ঠিকানা (বিল্ট-ইন বা ম্যানুয়াল ওভাররাইড)
//   • টেস্ট-বাটন → সঠিক কারণ দেখায় (লেটেন্সি/HTTP-এরর/নেটওয়ার্ক-এরর)
//   • ঠিকানা বদলাও/রিসেট → পুরনো APK-তে সার্ভার-URL না-থাকলে বা
//     ভুল URL সেভ-থাকলে লগইন-স্ক্রিন থেকেই ঠিক করা যায়
// ============================================================
function ServerPanel() {
  const [open, setOpen] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState('');
  const [note, setNote] = useState('');
  const [url, setUrl] = useState('');

  const override = getApiBaseOverride();
  const base = getApiBase();

  async function testServer() {
    setTesting(true); setResult(''); setNote('');
    const t0 = Date.now();
    try {
      const res = await fetchTimeout(apiUrl('/api/auth'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders(false) },
        body: JSON.stringify({ action: 'status' }),
      }, 8_000);
      const ms = Date.now() - t0;
      try {
        const j = (await res.json()) as { ok?: boolean; usersExist?: boolean; error?: string };
        if (res.ok && j.ok) {
          setResult(`✓ সার্ভার ঠিক আছে (${ms}ms) — অ্যাকাউন্ট তৈরি হয়েছে: ${j.usersExist ? 'হ্যাঁ' : 'না (প্রথমবার সেটআপ দরকার)'}`);
        } else {
          setResult(`✗ সার্ভার উত্তর ${res.status} (${ms}ms): ${j.error || 'অজানা এরর'}`);
        }
      } catch {
        setResult(`✗ সার্ভার উত্তর ${res.status} (${ms}ms) — রেসপন্স পড়া যায়নি`);
      }
    } catch (e) {
      setResult(`✗ সার্ভারে পৌঁছানো যায়নি: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setTesting(false);
    }
  }

  function saveUrl() {
    const v = (url || '').trim();
    if (v && !/^https?:\/\//i.test(v)) {
      setNote('শুধু ওয়েব ঠিকানা দিন — যেমন: https://nipaelectrichouse-ux.vercel.app');
      return;
    }
    setApiBaseOverride(v || null);
    setTimeout(() => location.reload(), 600);
  }

  function resetUrl() {
    setApiBaseOverride(null);
    setTimeout(() => location.reload(), 600);
  }

  const boxStyle: React.CSSProperties = {
    background: '#0f172a', border: '1px solid #334155', borderRadius: 10,
    padding: 10, marginTop: 6,
  };
  const okBox: React.CSSProperties = {
    background: '#052e16', border: '1px solid #34d399', color: '#34d399',
    borderRadius: 8, padding: '6px 9px', fontSize: 11.5, fontWeight: 600, marginTop: 8, wordBreak: 'break-word',
  };
  const badBox: React.CSSProperties = {
    ...okBox, background: '#450a0a', borderColor: '#f87171', color: '#f87171',
  };
  const miniBtn: React.CSSProperties = {
    background: '#334155', border: 'none', color: '#fff', borderRadius: 8,
    padding: '9px 12px', fontSize: 12.5, fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap',
  };
  const urlInput: React.CSSProperties = {
    flex: 1, minWidth: 0, background: '#0f172a', color: '#fff', border: '1px solid #334155',
    borderRadius: 8, padding: '9px 10px', fontSize: 12.5, outline: 'none', textOverflow: 'ellipsis',
  };

  return (
    <div style={{ marginTop: 14 }}>
      <button type="button" aria-expanded={open}
        onClick={() => setOpen(!open)}
        style={{
          width: '100%', background: '#0f172a', border: '1px solid #334155', color: '#94a3b8',
          borderRadius: 10, padding: '9px 10px', fontSize: 12.5, fontWeight: 800, cursor: 'pointer',
        }}>
        🌐 সার্ভার / Server {open ? '▴' : '▾'}
      </button>
      {open && (
        <div style={boxStyle}>
          <div style={{ fontSize: 11, color: '#94a3b8', wordBreak: 'break-all', lineHeight: 1.5 }}>
            ঠিকানা: <code style={{ color: '#34d399' }}>{base || '(same-origin — ওয়েব)'}</code>
            {override && <span style={{ color: '#f59e0b' }}> (ম্যানুয়াল-সেট)</span>}
          </div>
          <button type="button" onClick={() => void testServer()} disabled={testing}
            style={{ ...miniBtn, width: '100%', marginTop: 8, background: '#0f766e' }}>
            {testing ? 'টেস্ট হচ্ছে…' : '🔌 সার্ভার টেস্ট করুন'}
          </button>
          {result && <div style={result.startsWith('✓') ? okBox : badBox}>{result}</div>}
          <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
            <input type="url" style={urlInput} value={url} inputMode="url" autoComplete="off"
              onChange={(e) => { setUrl(e.target.value); setNote(''); }}
              placeholder="https://nipaelectrichouse-ux.vercel.app" aria-label="সার্ভার ঠিকানা" />
            <button type="button" style={miniBtn} onClick={saveUrl}>💾 সেট</button>
            {override && <button type="button" style={miniBtn} onClick={resetUrl}>↺</button>}
          </div>
          {note && <div style={badBox}>{note}</div>}
          <div style={{ fontSize: 10.5, color: '#64748b', marginTop: 6, lineHeight: 1.5 }}>
            লগইন না-হলে এখানে সার্ভার-ঠিকানা ঠিক করে দিন। অ্যাপ-এ নেটওয়ার্ক থাকলেও সার্ভার পৌঁছানো যেতে পারে না — টেস্ট-বাটনে কারণ দেখুন।
          </div>
        </div>
      )}
    </div>
  );
}
