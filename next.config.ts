import type { NextConfig } from "next";

// ============================================================
// দুই মোড:
//  • স্বাভাবিক (dev/Vercel): server + API routes (/api/sync, /api/upload)
//  • NEXT_EXPORT=1 (Capacitor APK): output: 'export' → static out/
//    তখন API রুট বাদ দিয়ে বিল্ড হয় (GitHub Actions দেখুন)
// Vercel-এ standalone লাগে না — Vercel নিজেই আউটপুট সামলায়।
// ============================================================
const isExport = process.env.NEXT_EXPORT === "1";

const nextConfig: NextConfig = {
  output: isExport ? "export" : process.env.VERCEL ? undefined : "standalone",
  images: { unoptimized: true }, // অফলাইন APK-তে next/image অপ্টিমাইজার লাগে না
  devIndicators: false, // dev-overlay ক্লিক ব্লক করে — অফ
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
};

export default nextConfig;
