// ============================================================
// POST /api/upload — ছবি সার্ভার থেকে ImgBB-তে আপলোড
// https://api.imgbb.com/1/upload?key=${process.env.IMGBB_API_KEY}
// রিটার্ন: { ok, url } — ক্লায়েন্ট শুধু URL টেক্সট TiDB-তে সেভ করে
// ফেজ ০: ডিভাইস+ইউজার টোকেন আবশ্যক (User টেবিল খালি থাকলে ট্রানজিশন-অনুমতি)
// ============================================================
import { AuthError, guard, json, preflight, logAudit } from '@/lib/server/auth';

export const dynamic = 'force-dynamic';

const MAX_BYTES = 10 * 1024 * 1024; // 10MB (ImgBB লিমিট)

export async function POST(req: Request): Promise<Response> {
  const key = process.env.IMGBB_API_KEY;
  if (!key) {
    return json(req, { ok: false, error: 'IMGBB_API_KEY কনফিগার করা হয়নি (.env)' }, { status: 500 });
  }

  try {
    const ctx = await guard(req, { allowBootstrap: true, requireUser: true });

    const form = await req.formData();
    const image = form.get('image');
    if (!(image instanceof Blob) || image.size === 0) {
      return json(req, { ok: false, error: 'image ফাইল পাওয়া যায়নি' }, { status: 400 });
    }
    if (image.size > MAX_BYTES) {
      return json(req, { ok: false, error: 'ছবিটি খুব বড় (সর্বোচ্চ ১০MB)' }, { status: 400 });
    }

    // ImgBB-তে ফরওয়ার্ড
    const fd = new FormData();
    fd.append('image', image, 'item.jpg');
    const res = await fetch(`https://api.imgbb.com/1/upload?key=${key}`, {
      method: 'POST',
      body: fd,
    });
    const j = (await res.json()) as {
      success?: boolean;
      data?: { url?: string; display_url?: string; delete_url?: string };
      error?: { message?: string };
    };
    if (!res.ok || !j?.data?.url) {
      return json(req, { ok: false, error: j?.error?.message || 'ImgBB আপলোড ব্যর্থ' }, { status: 502 });
    }

    if (ctx.user) {
      await logAudit({
        userId: ctx.user.id, userName: ctx.user.name, action: 'upload',
        entity: 'Image', entityId: String(form.get('itemId') || ''),
        deviceId: ctx.deviceId,
        after: { size: image.size },
      });
    }

    return json(req, {
      ok: true,
      url: j.data.url,
      displayUrl: j.data.display_url ?? j.data.url,
      deleteUrl: j.data.delete_url ?? null,
    });
  } catch (e) {
    if (e instanceof AuthError) {
      return json(req, { ok: false, error: e.message, code: e.code }, { status: e.status });
    }
    return json(req, { ok: false, error: e instanceof Error ? e.message : 'Upload failed' }, { status: 500 });
  }
}

export async function OPTIONS(req: Request): Promise<Response> {
  return preflight(req);
}
