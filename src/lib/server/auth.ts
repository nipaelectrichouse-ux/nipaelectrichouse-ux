// ============================================================
// সার্ভার-সাইড নিরাপত্তা কেন্দ্র (ফেজ ০)
//  • CORS allowlist — শুধু নিজের ডোমেইন + Capacitor origin
//  • রেট লিমিট — প্রতি ডিভাইস ৬০ req/min (in-memory, best-effort)
//  • ডিভাইস-টোকেন + ইউজার-টোকেন যাচাই — invalid হলে 401
//  • অডিট-লগ হেল্পার
// ============================================================
import { db as prisma } from '@/lib/db';
import { ensureSchema } from './migrations';

// ---------- CORS ----------
/** ডিফল্ট allowlist: Vercel ডোমেইন + Capacitor WebView + লোকাল ডেভ */
const DEFAULT_ORIGINS = [
  'https://nipaelectrichouse-ux.vercel.app',
  'https://localhost',            // Capacitor 8 Android (https স্কিম)
  'capacitor://localhost',        // Capacitor iOS / পুরনো কনফিগ
  'ionic://localhost',
  'http://localhost:3000',
  'http://localhost',
];

function allowedOrigins(): string[] {
  const extra = (process.env.ALLOWED_ORIGINS || '')
    .split(',').map(s => s.trim()).filter(Boolean);
  return [...DEFAULT_ORIGINS, ...extra];
}

/** রিকোয়েস্টের Origin allowlist-এ থাকলে তা-ই echo করে; না হলে CORS হেডার নেই (ব্রাউজার ব্লক করবে) */
export function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('origin') || '';
  if (origin && allowedOrigins().includes(origin)) {
    return {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      // ⚠️ ক্লায়েন্ট যে-সব কাস্টম হেডার পাঠায় সবই এখানে থাকতে হবে —
      // APK (origin https://localhost) থেকে প্রতিটি কল cross-origin, তাই
      // preflight হয়; এখানে না-থাকা হেডার (যেমন X-Device-Name) গোটা
      // রিকোয়েস্টই WebView-এ "Failed to fetch" করে ফেলেছিল।
      'Access-Control-Allow-Headers': 'Content-Type, X-Device-Id, X-Device-Token, X-Device-Name, X-Device-Platform, X-App-Version, X-User-Id, X-User-Token, X-Admin-Secret',
      // preflight ক্যাশ — ফ্ল্যাকি নেটওয়ার্কে OPTIONS-সংখ্যা কমে
      'Access-Control-Max-Age': '600',
      'Vary': 'Origin',
    };
  }
  // নন-ব্রাউজার (Origin নেই) বা অজানা origin → কোনো CORS হেডার নয়
  return {};
}

export function json(req: Request, data: unknown, init?: ResponseInit): Response {
  return Response.json(data, {
    ...init,
    headers: { ...corsHeaders(req), 'Content-Type': 'application/json', ...(init?.headers || {}) },
  });
}

export function preflight(req: Request): Response {
  return new Response(null, { status: 204, headers: corsHeaders(req) });
}

// ---------- রেট লিমিট (in-memory, per-instance best-effort) ----------
const WINDOW_MS = 60_000;
const DEFAULT_MAX = 60; // প্রতি ডিভাইস/মিনিট
const hits = new Map<string, number[]>();
let lastSweep = Date.now();

export function rateLimited(key: string, max = DEFAULT_MAX): boolean {
  const now = Date.now();
  // প্রতি ৩০ সেকেন্ডে পুরনো এন্ট্রি ঝেড়ে ফেলা
  if (now - lastSweep > 30_000) {
    for (const [k, arr] of hits) {
      const fresh = arr.filter(t => now - t < WINDOW_MS);
      if (fresh.length === 0) hits.delete(k); else hits.set(k, fresh);
    }
    lastSweep = now;
  }
  const arr = hits.get(key) || [];
  const fresh = arr.filter(t => now - t < WINDOW_MS);
  if (fresh.length >= max) { hits.set(key, fresh); return true; }
  fresh.push(now);
  hits.set(key, fresh);
  return false;
}

// ---------- টোকেন যাচাই ----------
export interface AuthContext {
  deviceId: string;
  user: {
    id: string; name: string; username: string; role: string;
    shopId: string | null; warehouseId: string | null;
  } | null;
}

export class AuthError extends Error {
  status: number;
  code: string;
  constructor(message: string, status = 401, code = 'AUTH') {
    super(message); this.status = status; this.code = code;
  }
}

function clientIp(req: Request): string {
  return (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'local';
}

export interface VerifyOpts {
  /** ট্রানজিশন: ইউজার টেবিল খালি থাকলে (প্রথমবার সেটআপ হয়নি) anonymous রিকোয়েস্ট ঢুকতে দেয় */
  allowBootstrap?: boolean;
  /** ডাটা-প্লেন (sync/upload): ইউজার তৈরি হয়ে গেলে বৈধ ইউজার-টোকেন বাধ্যতামূলক */
  requireUser?: boolean;
}

/**
 * হেডার থেকে ডিভাইস+ইউজার যাচাই।
 *  • x-user-id + x-user-token → User টেবিলে যাচাই হয় (আগে — ডিভাইস রি-বাইন্ডে লাগে)
 *  • x-device-id + x-device-token → Device টেবিলে।
 *    - নতুন ডিভাইস: অটো-রেজিস্টার (কিন্তু সেটআপ-পরবর্তী পৃথিবীতে বৈধ ইউজার-টোকেন
 *      ছাড়া কিছুই পায় না — নিচের "requireUser" দেখুন)
 *    - টোকেন মিসম্যাচ: বৈধ ইউজার-টোকেন থাকলে re-bind (রি-ইনস্টল), না হলে 401
 *  • requireUser: ডাটা-প্লেন (sync/upload) — একবার ইউজার তৈরি হয়ে গেলে
 *    anonymous রিকোয়েস্ট সম্পূর্ণ বন্ধ (bootstrap ট্রানজিশন শেষ)
 */
export async function verifyAuth(req: Request, opts: VerifyOpts = {}): Promise<AuthContext> {
  await ensureSchema();

  const deviceId = (req.headers.get('x-device-id') || '').trim();
  const deviceToken = (req.headers.get('x-device-token') || '').trim();
  const userId = (req.headers.get('x-user-id') || '').trim();
  const userToken = (req.headers.get('x-user-token') || '').trim();

  // বুটস্ট্র্যাপ-গেট: ইতিহাসে কোনো ইউজার-রো থাকলেই (সফট-ডিলিটেডসহ!) বন্ধ —
  // শেষ ইউজার ডিলিট করে “খালি পৃথিবী” নিয়ে অ্যানোনিমাস takeover আটকায়
  const usersTotal = await prisma.user.count();

  // ---------- ইউজার-টোকেন আগে যাচাই (ডিভাইস রি-বাইন্ডের ভিত্তি) ----------
  let user: AuthContext['user'] = null;
  if (userId || userToken) {
    if (!userId || !userToken) {
      throw new AuthError('অসম্পূর্ণ ইউজার টোকেন / Incomplete user credentials', 401, 'BAD_USER');
    }
    const u = await prisma.user.findFirst({
      where: { id: userId, userToken, deletedAt: null },
    });
    if (!u || !u.isActive || !u.userToken) {
      throw new AuthError('ইউজার অনুমোদিত নয় / Invalid user token', 401, 'USER_INVALID');
    }
    user = {
      id: u.id, name: u.name, username: u.username, role: u.role,
      shopId: u.shopId, warehouseId: u.warehouseId,
    };
  }

  if (!deviceId || !deviceToken) {
    if (usersTotal === 0 && opts.allowBootstrap) {
      // সেটআপ-পূর্ব পৃথিবী: প্রথম ইউজার তৈরির আগ পর্যন্ত পুরনো v1 ক্লায়েন্ট সিঙ্ক করতে পারে
      return { deviceId: 'bootstrap', user };
    }
    throw new AuthError('অনুমোদন প্রয়োজন — অ্যাপ আপডেট করে লগইন করুন / Authentication required', 401, 'NO_DEVICE');
  }

  // ---------- ডাটা-প্লেন বন্ধ (ইউজার তৈরি হয়ে গেলে anonymous/শুধু-ডিভাইস বন্ধ) ----------
  if (!user && opts.requireUser && usersTotal > 0) {
    throw new AuthError('লগইন প্রয়োজন — অ্যাপে ঢুকে লগইন করুন / Login required', 401, 'LOGIN_REQUIRED');
  }

  // ---- ডিভাইস: রেজিস্টার/হার্টবিট/রিভোক-চেক ----
  let dev = await prisma.device.findUnique({ where: { id: deviceId } });
  const now = new Date();
  if (!dev) {
    dev = await prisma.device.create({
      data: {
        id: deviceId, token: deviceToken,
        name: (req.headers.get('x-device-name') || '').slice(0, 100),
        platform: (req.headers.get('x-device-platform') || 'web').slice(0, 50),
        appVersion: (req.headers.get('x-app-version') || '').slice(0, 20),
        isActive: true, firstSeenAt: now, lastSeenAt: now,
      },
    });
  } else {
    await prisma.device.update({
      where: { id: deviceId },
      data: { lastSeenAt: now },
    });
  }
  if (!dev.isActive || dev.revokedAt) {
    throw new AuthError('এই ডিভাইস নিষ্ক্রিয় করা হয়েছে / Device revoked', 401, 'DEVICE_REVOKED');
  }
  if (dev.token && dev.token !== deviceToken) {
    // টোকেন মিসম্যাচ — শুধু বৈধ ইউজার-টোকেনধারী (রি-ইনস্টল করা আসল ইউজার) রি-বাইন্ড পারে
    if (user) {
      await prisma.device.update({ where: { id: deviceId }, data: { token: deviceToken, isActive: true, revokedAt: null } });
    } else {
      throw new AuthError('ডিভাইস টোকেন ভুল / Invalid device token', 401, 'DEVICE_TOKEN');
    }
  }

  return { deviceId: dev.id, user };
}

/** রেট লিমিট + যাচাই একসাথে — প্রতিটি সংবেদনশীল রুটের জন্য
 *  দুই স্তরের কী: প্রতি-IP সিলিং (৩০০/মিনিট — ডিভাইস-আইডি ঘুরিয়ে বাইপাস আটকায়)
 *  + প্রতি IP:ডিভাইস (৬০/মিনিট) */
export async function guard(req: Request, opts: VerifyOpts = {}): Promise<AuthContext> {
  const ip = clientIp(req);
  if (rateLimited(`ip:${ip}`, 300)) {
    throw new AuthError('অনেক বেশি রিকোয়েস্ট — এক মিনিট পরে চেষ্টা করুন / Too many requests', 429, 'RATE');
  }
  const deviceId = (req.headers.get('x-device-id') || '').trim() || 'no-device';
  if (rateLimited(`${ip}:${deviceId}`)) {
    throw new AuthError('অনেক বেশি রিকোয়েস্ট — এক মিনিট পরে চেষ্টা করুন / Too many requests', 429, 'RATE');
  }
  return verifyAuth(req, opts);
}

// ---------- অডিট হেল্পার ----------
export async function logAudit(entry: {
  userId?: string | null; userName?: string; action: string; entity?: string;
  entityId?: string | null; before?: unknown; after?: unknown;
  shopId?: string | null; deviceId?: string;
}): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: {
        id: 'srv_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
        userId: entry.userId ?? null,
        userName: (entry.userName || 'সার্ভার/system').slice(0, 120),
        action: entry.action.slice(0, 60),
        entity: (entry.entity || '').slice(0, 60),
        entityId: entry.entityId ?? null,
        beforeJson: entry.before === undefined || entry.before === null ? null : JSON.stringify(entry.before).slice(0, 4000),
        afterJson: entry.after === undefined || entry.after === null ? null : JSON.stringify(entry.after).slice(0, 4000),
        shopId: entry.shopId ?? null,
        deviceId: (entry.deviceId || '').slice(0, 60),
        at: new Date(),
      },
    });
  } catch {
    // অডিট-ফেল কখনো মূল ফ্লো ভাঙবে না
  }
}
