// GET /api/health — সার্ভার + TiDB কানেকশন স্ট্যাটাস
import { db as prisma } from '@/lib/db';
import { corsJson, CORS_HEADERS } from '@/lib/cors';

export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  let dbOk = false;
  let dbError: string | null = null;
  try {
    await prisma.$queryRaw`SELECT 1`;
    dbOk = true;
  } catch (e) {
    dbError = e instanceof Error ? e.message : String(e);
  }
  return corsJson({ ok: true, db: dbOk, dbError, time: Date.now() });
}

export async function OPTIONS(): Promise<Response> {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}
