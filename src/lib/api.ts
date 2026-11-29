// API বেজ রেজল্যুশন:
// - সাধারণ ওয়েব (Vercel): same-origin রিলেটিভ পাথ ("")
// - Capacitor APK: NEXT_PUBLIC_API_BASE_URL (বেক-টাইম) অথবা
//   localStorage('shop_api_base') রানটাইম ওভাররাইড (Tools → সার্ভার URL)
// নিয়ম: স্যান্ডবক্সে কখনো পোর্ট/absolute URL লেখা হয় না — শুধু রিলেটিভ।
// সেভ করা URL যদি ভালো URL না হয় (স্পেস/= আছে, http নয়) — বাতিল ও রিসেট।
const API_BASE_KEY = 'shop_api_base';

function sanitizeBase(raw: string): string | null {
  const v = (raw || '').trim();
  if (!v) return null;
  // অবশ্যই http/https দিয়ে শুরু হতে হবে, স্পেস/= থাকতে পারবে না
  if (!/^https?:\/\//i.test(v)) return null;
  if (/[\s=]/.test(v)) return null;
  return v.replace(/\/+$/, '');
}

export function getApiBase(): string {
  if (typeof window !== 'undefined') {
    try {
      const raw = localStorage.getItem(API_BASE_KEY);
      if (raw && raw.trim()) {
        const clean = sanitizeBase(raw);
        if (clean) return clean;
        // ভুল/আবর্জনা URL সেভ করা আছে — মুছে দিও, ডিফল্টে ফিরে যাও
        localStorage.removeItem(API_BASE_KEY);
      }
    } catch { /* ignore */ }
  }
  const env = process.env.NEXT_PUBLIC_API_BASE_URL || '';
  return sanitizeBase(env) || env.replace(/\/+$/, '');
}

export function apiUrl(path: string): string {
  return `${getApiBase()}${path}`;
}

// ---------- টাইমআউটসহ fetch (ফ্ল্যাকি নেটওয়ার্ক-হার্ডেনিং) ----------
/** অ্যাবর্ট-সিগন্যাল-সাপোর্ট না-থাকা পুরনো WebView-তেও নিরাপদ:
 *  signal পাঠানোর আগে অস্তিত্ব যাচাই করি; না থাকলে টাইমার দিয়ে রেস করি। */
export async function fetchTimeout(
  url: string, init: RequestInit = {}, ms = 10_000
): Promise<Response> {
  let ctrl: AbortController | null = null;
  try {
    ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  } catch { ctrl = null; }

  if (ctrl) {
    const timer = setTimeout(() => { try { ctrl!.abort(); } catch { /* ignore */ } }, ms);
    try {
      return await fetch(url, { ...init, signal: ctrl.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  // AbortController নেই (খুব পুরনো WebView) — টাইমার-রেস ফলব্যাক
  return await Promise.race([
    fetch(url, init),
    new Promise<Response>((_, reject) =>
      setTimeout(() => reject(new Error(`নেটওয়ার্ক টাইমআউট (${ms / 1000}s) — সার্ভার পৌঁছায়নি`)), ms)
    ),
  ]) as Response;
}
