// ============================================================
// POST /api/admin/migrate — জরুরি স্কিমা নিশ্চিতকরণ (APP_SECRET দিয়ে)
// শুধু x-admin-secret হেডার মিললে চলে; বাকি সব সময় /api রুটগুলো
// নিজেরাই ensureSchema() চালায়।
// ============================================================
import { json, preflight } from '@/lib/server/auth';
import { ensureSchema, LATEST_SCHEMA_VERSION, MIGRATIONS } from '@/lib/server/migrations';

export const dynamic = 'force-dynamic';

export async function POST(req: Request): Promise<Response> {
  const secret = process.env.APP_SECRET;
  if (!secret) {
    return json(req, { ok: false, error: 'APP_SECRET সেট করা হয়নি (.env)' }, { status: 500 });
  }
  if ((req.headers.get('x-admin-secret') || '') !== secret) {
    return json(req, { ok: false, error: 'ভুল অ্যাডমিন সিক্রেট' }, { status: 401 });
  }
  try {
    const applied = await ensureSchema(true); // force re-check
    return json(req, { ok: true, applied: applied, latest: LATEST_SCHEMA_VERSION, migrations: MIGRATIONS.map(m => m.version) });
  } catch (e) {
    return json(req, { ok: false, error: e instanceof Error ? e.message : 'Migration failed' }, { status: 500 });
  }
}

export async function OPTIONS(req: Request): Promise<Response> {
  return preflight(req);
}

export async function GET(req: Request): Promise<Response> {
  return json(req, { ok: true, info: 'POST with x-admin-secret header to force schema migration check' });
}
