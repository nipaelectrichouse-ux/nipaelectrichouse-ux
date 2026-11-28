// ============================================================
// GET /api/admin/audit — অডিট-লগ ভিউয়ার ডাটা (admin/super_admin স্টাফ)
// ফিল্টার: userId, entity, action, from, to, limit (ডিফল্ট ১০০, সর্বোচ্চ ৫০০)
// ============================================================
import { db as prisma } from '@/lib/db';
import { AuthError, guard, json, preflight } from '@/lib/server/auth';
import { can } from '@/lib/permissions';

export const dynamic = 'force-dynamic';

export async function GET(req: Request): Promise<Response> {
  try {
    const ctx = await guard(req);
    if (!ctx.user || !can(ctx.user.role, 'audit.view')) {
      return json(req, { ok: false, error: 'অডিট লগ দেখার অনুমতি নেই / Not permitted' }, { status: 403 });
    }

    const url = new URL(req.url);
    const userId = url.searchParams.get('userId') || undefined;
    const entity = url.searchParams.get('entity') || undefined;
    const action = url.searchParams.get('action') || undefined;
    const from = url.searchParams.get('from');
    const to = url.searchParams.get('to');
    const limit = Math.min(500, Math.max(1, parseInt(url.searchParams.get('limit') || '100', 10)));

    const where: Record<string, unknown> = {};
    if (userId) where.userId = userId;
    if (entity) where.entity = entity;
    if (action) where.action = action;
    if (from || to) {
      where.at = {};
      if (from) (where.at as Record<string, unknown>).gte = new Date(from);
      if (to) (where.at as Record<string, unknown>).lte = new Date(to + (to.length === 10 ? 'T23:59:59' : ''));
    }

    const [logs, total] = await Promise.all([
      prisma.auditLog.findMany({ where, orderBy: { at: 'desc' }, take: limit }),
      prisma.auditLog.count({ where }),
    ]);

    return json(req, {
      ok: true,
      total,
      logs: logs.map(l => ({ ...l, at: l.at.getTime() })),
    });
  } catch (e) {
    if (e instanceof AuthError) {
      return json(req, { ok: false, error: e.message, code: e.code }, { status: e.status });
    }
    return json(req, { ok: false, error: e instanceof Error ? e.message : 'Audit fetch failed' }, { status: 500 });
  }
}

export async function OPTIONS(req: Request): Promise<Response> {
  return preflight(req);
}
