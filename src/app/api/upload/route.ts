// ============================================================
// POST /api/upload — ছবি সার্ভার থেকে ImgBB-তে আপলোড
// https://api.imgbb.com/1/upload?key=${process.env.IMGBB_API_KEY}
// রিটার্ন: { ok, url } — ক্লায়েন্ট শুধু URL টেক্সট TiDB-তে সেভ করে
// ============================================================
import { corsJson, CORS_HEADERS } from '@/lib/cors';

export const dynamic = 'force-dynamic';

const MAX_BYTES = 10 * 1024 * 1024; // 10MB (ImgBB লিমিট)

export async function POST(req: Request): Promise<Response> {
  const key = process.env.IMGBB_API_KEY;
  if (!key) {
    return corsJson({ ok: false, error: 'IMGBB_API_KEY কনফিগার করা হয়নি (.env)' }, { status: 500 });
  }

  try {
    const form = await req.formData();
    const image = form.get('image');
    if (!(image instanceof Blob) || image.size === 0) {
      return corsJson({ ok: false, error: 'image ফাইল পাওয়া যায়নি' }, { status: 400 });
    }
    if (image.size > MAX_BYTES) {
      return corsJson({ ok: false, error: 'ছবিটি খুব বড় (সর্বোচ্চ ১০MB)' }, { status: 400 });
    }

    // ImgBB-তে ফরওয়ার্ড
    const fd = new FormData();
    fd.append('image', image, 'item.jpg');
    const res = await fetch(`https://api.imgbb.com/1/upload?key=${key}`, {
      method: 'POST',
      body: fd,
    });
    const json = (await res.json()) as {
      success?: boolean;
      data?: { url?: string; display_url?: string; delete_url?: string };
      error?: { message?: string };
    };
    if (!res.ok || !json?.data?.url) {
      return corsJson({ ok: false, error: json?.error?.message || 'ImgBB আপলোড ব্যর্থ' }, { status: 502 });
    }

    return corsJson({
      ok: true,
      url: json.data.url,
      displayUrl: json.data.display_url ?? json.data.url,
      deleteUrl: json.data.delete_url ?? null,
    });
  } catch (e) {
    return corsJson({ ok: false, error: e instanceof Error ? e.message : 'Upload failed' }, { status: 500 });
  }
}

export async function OPTIONS(): Promise<Response> {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}
