'use client';

// মডাল বেস কম্পোনেন্ট — PHP অ্যাপের .modal-overlay/.modal-window ডিজাইন
import { useEffect, type ReactNode } from 'react';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
}

export default function Modal({ open, onClose, title, children }: ModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="modal-overlay" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="modal-window" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div className="title">{title}</div>
          <button type="button" className="btn-close-x" onClick={onClose} aria-label="বন্ধ করুন">✕</button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}
