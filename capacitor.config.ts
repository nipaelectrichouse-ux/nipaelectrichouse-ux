import type { CapacitorConfig } from '@capacitor/cli';

// ============================================================
// Capacitor কনফিগ — নেটিভ Android APK
// ------------------------------------------------------------
// আর্কিটেকচার:
//   • APK-র ভেতরে offline-first ফ্রন্টএন্ড (out/ static export)
//     বান্ডেল থাকে — IndexedDB-তেই সব ডাটা, অফলাইনে ১০০% চলে।
//   • লাইভ ব্যাকএন্ড API (Vercel) থেকে sync হয় — ঠিকানা দুইভাবে:
//       ১. বিল্ড-টাইম: NEXT_PUBLIC_API_BASE_URL (GitHub Actions)
//       ২. রানটাইম: Tools → "সার্ভার URL" (localStorage override)
//     → /api/sync ও /api/upload CORS (Access-Control-Allow-Origin: *) সাপোর্ট করে।
//   • @capacitor/network: নেটিভ নেটওয়ার্ক স্ট্যাটাস → অটো-সিঙ্ক ট্রিগার।
// ============================================================

const config: CapacitorConfig = {
  appId: 'com.nipaelectrichouse.ratekhata',
  appName: 'ইলেকট্রিক্যাল শপ',
  webDir: 'out', // next build (NEXT_EXPORT=1) → static out/
  android: {
    allowMixedContent: false,
    webContentsDebuggingEnabled: false,
  },
  plugins: {
    Network: {
      // Network status change → sync engine ট্রিগার করে (src/lib/dexie/sync.ts)
    },
  },
};

export default config;
