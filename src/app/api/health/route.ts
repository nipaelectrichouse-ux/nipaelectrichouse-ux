// GET /api/health — সার্ভার + TiDB কানেকশন স্ট্যাটাস + স্কিমা নিশ্চিতকরণ
import { db as prisma } from '@/lib/db';
import { json, preflight } from '@/lib/server/auth';
import { ensureSchema, LATEST_SCHEMA_VERSION } from '@/lib/server/migrations';

export const dynamic = 'force-dynamic';

export async function GET(req: Request): Promise<Response> {
  let dbOk = false;
  let dbError: string | null = null;
  let schemaVersion: number | null = null;
  try {
    await prisma.$queryRaw`SELECT 1`;
    dbOk = true;
    schemaVersion = await ensureSchema();
  } catch (e) {
    dbError = e instanceof Error ? e.message : String(e);
  }
  return json(req, {
    ok: true,
    db: dbOk,
    dbError,
    schemaVersion,
    latestSchema: LATEST_SCHEMA_VERSION,
    time: Date.now(),
  });
}

export async function OPTIONS(req: Request): Promise<Response> {
  return preflight(req);
}
