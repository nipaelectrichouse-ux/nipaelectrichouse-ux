// API বেজ রেজলিউশন:
// - সাধারণ ওয়েব (Vercel): same-origin রিলেটিভ পাথ ("")
// - Capacitor APK: NEXT_PUBLIC_API_BASE_URL (বেক-টাইম) অথবা
//   localStorage('shop_api_base') রানটাইম ওভাররাইড (Tools → সার্ভার URL)
// নিয়ম: স্যান্ডবক্সে কখনো পোর্ট/absolute URL লেখা হয় না — শুধু রিলেটিভ।
export function getApiBase(): string {
  if (typeof window !== 'undefined') {
    try {
      const ov = localStorage.getItem('shop_api_base');
      if (ov && ov.trim()) return ov.trim().replace(/\/+$/, '');
    } catch { /* ignore */ }
  }
  const env = process.env.NEXT_PUBLIC_API_BASE_URL || '';
  return env.replace(/\/+$/, '');
}

export function apiUrl(path: string): string {
  return `${getApiBase()}${path}`;
}
