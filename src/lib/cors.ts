// CORS হেল্পার — Capacitor APK (https://localhost origin) থেকে Vercel ব্যাকএন্ডে রিকোয়েস্টের জন্য
export const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

export function corsJson(data: unknown, init?: ResponseInit): Response {
  return Response.json(data, {
    ...init,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json', ...(init?.headers || {}) },
  });
}
