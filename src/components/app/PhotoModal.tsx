'use client';

// পণ্যের ছবি জুম মোডাল
import { useEffect, useState } from 'react';
import Modal from './Modal';
import { useUIStore } from '@/lib/uiStore';
import { getPendingImageUrl, PENDING_PREFIX } from '@/lib/imageStore';

export default function PhotoModal() {
  const { openModal, photoItem, setOpenModal, lang } = useUIStore();
  const open = openModal === 'photo';
  const [pendingUrl, setPendingUrl] = useState<string | null>(null);
  useEffect(() => {
    let u: string | null = null;
    if (photoItem && photoItem.imagePath.startsWith(PENDING_PREFIX)) {
      getPendingImageUrl(photoItem.imagePath).then((v) => { u = v; setPendingUrl(v); });
    }
    return () => { if (u) URL.revokeObjectURL(u); };
  }, [photoItem]);
  const src = photoItem?.imagePath.startsWith(PENDING_PREFIX) ? pendingUrl : photoItem?.imagePath;

  if (!photoItem) return null;
  const hasImg = !!photoItem.imagePath;

  return (
    <Modal
      open={open}
      onClose={() => { setOpenModal(null); useUIStore.getState().setPhotoItem(null); }}
      title={`পণ্যের ছবি — ${lang === 'bn' ? photoItem.nameBn : photoItem.nameEn}`}
    >
      {hasImg && src ? (
         
        <img src={src} alt={photoItem.nameEn || photoItem.nameBn} style={{ width: '100%', borderRadius: 10 }} />
      ) : (
        <div className="empty-state">
          <div className="big">📷</div>
          এই আইটেমের কোনো ছবি আপলোড করা হয়নি।
        </div>
      )}
      {photoItem.imagePath.startsWith(PENDING_PREFIX) && (
        <div style={{ marginTop: 8, fontSize: 12, color: '#92400e', background: '#fffbeb', padding: '6px 10px', borderRadius: 8, fontWeight: 600 }}>
          ⇅ ছবিটি এখনো ফোনে জমা আছে — ইন্টারনেট এলে ImgBB-তে অটো আপলোড হবে।
        </div>
      )}
    </Modal>
  );
}
