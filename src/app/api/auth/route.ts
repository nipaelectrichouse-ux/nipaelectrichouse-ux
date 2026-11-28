// ============================================================
// POST /api/auth — ইউজার অথেনটিকেশন (ফেজ ১)
//   action=status : সেটআপ-স্টেট জানা (public — usersExist?)
//   action=setup  : প্রথমবার মালিক-অ্যাকাউন্ট তৈরি (User টেবিল খালি হলে একবারই)
//   action=login  : username/phone + password → userToken
//   action=logout : সেশান বন্ধ (অডিট-লগসহ)
// ============================================================
import { db as prisma } from '@/lib/db';
import { ensureSchema } from '@/lib/server/migrations';
import { AuthError, guard, json, preflight, logAudit, rateLimited } from '@/lib/server/auth';
import bcrypt from 'bcryptjs';

export const dynamic = 'force-dynamic';

interface AuthBody {
  action?: string;
  username?: string;
  phone?: string;
  password?: string;
  name?: string;
  pin?: string;
}

function publicUser(u: {
  id: string; name: string; username: string; phone: string; role: string;
  userToken: string; shopId: string | null; warehouseId: string | null;
  pinHash: string; passwordHash: string; lastLoginAt: Date | null; isActive: boolean;
}) {
  return {
    id: u.id, name: u.name, username: u.username, phone: u.phone, role: u.role,
    userToken: u.userToken, shopId: u.shopId, warehouseId: u.warehouseId,
    // অফলাইন লগইন/আনলকের জন্য hash ক্লায়েন্টে যায় (single-tenant দোকান-অ্যাপের সচেতন সিদ্ধান্ত)
    passwordHash: u.passwordHash, pinHash: u.pinHash,
    lastLoginAt: u.lastLoginAt ? u.lastLoginAt.getTime() : null,
  };
}

export async function POST(req: Request): Promise<Response> {
  let body: AuthBody;
  try { body = await req.json(); } catch {
    return json(req, { ok: false, error: 'Invalid JSON' }, { status: 400 });
  }

  try {
    await ensureSchema();

    // ---------- status: কোনো অথ লাগে না ----------
    if (body.action === 'status') {
      const total = await prisma.user.count({ where: { deletedAt: null } });
      return json(req, { ok: true, usersExist: total > 0, schemaOk: true, time: Date.now() });
    }

    // ---------- setup: প্রথম ইউজার (মালিক) — একবারই; রেট-লিমিটসহ ----------
    if (body.action === 'setup') {
      const ip = (req.headers.get('x-forwarded-for') || 'local').split(',')[0].trim();
      if (rateLimited(`setup:${ip}`, 5)) {
        return json(req, { ok: false, error: 'অনেক বেশি চেষ্টা — এক মিনিট পরে আবার / Too many attempts' }, { status: 429 });
      }
      // ইতিহাসে কোনো ইউজার-রো-ই (সফট-ডিলিটেডসহ) থাকলে সেটআপ বন্ধ —
      // সব ইউজার ডিলিট করে পুনঃসেটআপ takeover আটকায়
      const total = await prisma.user.count();
      if (total > 0) {
        return json(req, { ok: false, error: 'সেটআপ আগেই সম্পন্ন — লগইন করুন / Setup already completed' }, { status: 409 });
      }
      const name = (body.name || '').trim();
      const username = (body.username || '').trim().toLowerCase();
      const phone = (body.phone || '').trim();
      const password = body.password || '';
      const pin = (body.pin || '').trim();

      if (name.length < 2) return json(req, { ok: false, error: 'নাম লিখুন (২+ অক্ষর)' }, { status: 400 });
      if (!/^[a-z0-9_\.]{3,32}$/.test(username)) {
        return json(req, { ok: false, error: 'ইউজারনেম: ৩-৩২ অক্ষর, ছোট হরফ/সংখ্যা/_ মান্য' }, { status: 400 });
      }
      if (password.length < 4) return json(req, { ok: false, error: 'পাসওয়ার্ড কমপক্ষে ৪ অক্ষর' }, { status: 400 });
      if (pin && !/^\d{4,6}$/.test(pin)) return json(req, { ok: false, error: 'পিন ৪-৬ সংখ্যা হতে হবে' }, { status: 400 });

      const id = 'u_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
      const userToken = 'tk_' + cryptoRandom();
      let u;
      try {
        u = await prisma.user.create({
          data: {
            id, name: name.slice(0, 120), phone: phone.slice(0, 30), username,
            passwordHash: await bcrypt.hash(password, 10),
            pinHash: pin ? await bcrypt.hash(pin, 8) : '',
            role: 'super_admin', userToken, isActive: true,
            lastLoginAt: new Date(),
          },
        });
      } catch {
        // খুব কম সম্ভাবনার দুই-সমল সেটআপ রেস — একটাই জিতবে
        return json(req, { ok: false, error: 'সেটআপ একবারই হয় — লগইন করুন / Setup already completed' }, { status: 409 });
      }
      await logAudit({ userId: u.id, userName: u.name, action: 'setup', entity: 'User', entityId: u.id, after: { username: u.username, role: u.role } });
      return json(req, { ok: true, user: publicUser(u) });
    }

    // ---------- login (ব্রুট-ফোর্স রেট লিমিট: ১০ চেষ্টা/মিনিট) ----------
    if (body.action === 'login') {
      const ip = (req.headers.get('x-forwarded-for') || 'local').split(',')[0].trim();
      if (rateLimited(`login:${ip}`, 10)) {
        return json(req, { ok: false, error: 'অনেক বেশি চেষ্টা — এক মিনিট পরে আবার করুন / Too many attempts' }, { status: 429 });
      }
      const key = (body.username || '').trim().toLowerCase();
      const password = body.password || '';
      if (!key || !password) return json(req, { ok: false, error: 'ইউজারনেম ও পাসওয়ার্ড দিন' }, { status: 400 });

      const u = await prisma.user.findFirst({
        where: { OR: [{ username: key }, { phone: key }], deletedAt: null },
      });
      if (!u || !u.isActive) {
        return json(req, { ok: false, error: 'ইউজার পাওয়া যায়নি বা নিষ্ক্রিয়' }, { status: 401 });
      }
      const ok = await bcrypt.compare(password, u.passwordHash);
      if (!ok) {
        await logAudit({ userId: u.id, userName: u.name, action: 'login_failed', entity: 'User', entityId: u.id });
        return json(req, { ok: false, error: 'পাসওয়ার্ড ভুল' }, { status: 401 });
      }
      await prisma.user.update({ where: { id: u.id }, data: { lastLoginAt: new Date() } });
      await logAudit({ userId: u.id, userName: u.name, action: 'login', entity: 'User', entityId: u.id });
      return json(req, { ok: true, user: publicUser(u) });
    }

    // ---------- logout (auth লাগে) ----------
    if (body.action === 'logout') {
      const ctx = await guard(req);
      if (ctx.user) {
        await logAudit({ userId: ctx.user.id, userName: ctx.user.name, action: 'logout', entity: 'User', entityId: ctx.user.id, deviceId: ctx.deviceId });
      }
      return json(req, { ok: true });
    }

    return json(req, { ok: false, error: `অজানা action: ${body.action || '(none)'}` }, { status: 400 });
  } catch (e) {
    if (e instanceof AuthError) {
      return json(req, { ok: false, error: e.message, code: e.code }, { status: e.status });
    }
    return json(req, { ok: false, error: e instanceof Error ? e.message : 'Auth failed' }, { status: 500 });
  }
}

export async function OPTIONS(req: Request): Promise<Response> {
  return preflight(req);
}

export async function GET(req: Request): Promise<Response> {
  return json(req, { ok: true, info: 'POST { action: status|setup|login|logout }' });
}

function cryptoRandom(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
}
