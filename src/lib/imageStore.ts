// ============================================================
// অফলাইন-ফার্স্ট ইমেজ আপলোড পাইপলাইন:
//   সিলেক্ট → ক্লায়েন্ট কম্প্রেশন → অনলাইন? /api/upload (ImgBB)
//   অফলাইন? → Blob আকারে IndexedDB (imageSynced: false)
//   অনলাইন হলে auto-sync এ আপলোড → URL সেভ → লোকাল Blob ডিলিট
// ============================================================
import { db } from './dexie/db';
import { syncNow, useSyncStore } from './dexie/sync';
import { genId } from '@/lib/format';
import { apiUrl } from '@/lib/api';
import { authHeaders } from '@/lib/authClient';

const MAX_DIM = 900; // px
const QUALITY = 0.82; // JPEG quality

/** ক্লায়েন্ট-সাইডে ছবি কম্প্রেস (canvas) → JPEG Blob */
export async function compressImage(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  let { width, height } = bitmap;
  if (width > MAX_DIM || height > MAX_DIM) {
    const ratio = Math.min(MAX_DIM / width, MAX_DIM / height);
    width = Math.round(width * ratio);
    height = Math.round(height * ratio);
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas not supported');
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close?.();
  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Compression failed'))), 'image/jpeg', QUALITY);
  });
}

export const PENDING_PREFIX = 'pending-img:';

/**
 * আইটেমের ছবি সেট করার এন্ট্রি-পয়েন্ট।
 * অনলাইন → সাথে সাথে ImgBB আপলোড, অফলাইন → IndexedDB-তে Blob জমা।
 * রিটার্ন করে: যে imagePath এখন আইটেমে বসাতে হবে।
 */
export async function attachItemImage(file: File, itemId: string): Promise<string> {
  const blob = await compressImage(file);
  const imageId = genId();

  const online = useSyncStore.getState().online && (typeof navigator !== 'undefined' ? navigator.onLine !== false : true);

  if (online) {
    try {
      const fd = new FormData();
      fd.append('image', blob, `item_${imageId}.jpg`);
      fd.append('itemId', itemId);
      const res = await fetch(apiUrl('/api/upload'), { method: 'POST', body: fd, headers: authHeaders() });
      if (res.ok) {
        const json = (await res.json()) as { ok?: boolean; url?: string };
        if (json.ok && json.url) return json.url; // হোস্টেড URL — সরাসরি বসে গেল
      }
    } catch { /* অফলাইনে পড়ে গেলে নিচের ফ্লো */ }
  }

  // অফলাইন ফ্লো: Blob IndexedDB-তে (imageSynced: false)
  await db.pendingImages.put({
    id: imageId, itemId, blob, imageSynced: 0,
    createdAt: new Date().toISOString(),
  });
  return `${PENDING_PREFIX}${imageId}`;
}

/** imagePath থেকে pending Blob এর objectURL (প্রিভিউ) — না পেলে null */
export async function getPendingImageUrl(imagePath: string): Promise<string | null> {
  if (!imagePath.startsWith(PENDING_PREFIX)) return null;
  const p = await db.pendingImages.get(imagePath.slice(PENDING_PREFIX.length));
  return p ? URL.createObjectURL(p.blob) : null;
}

/** অনলাইন হলে জমা ছবিগুলো তোলার জন্য এক্সপোর্ট (Tools বাটন) */
export { syncNow };
