'use client';

// ৬-বাটন বটম নেভিগেশন — PHP-র হুবহু (ব্যাজসহ)
import { useUIStore } from '@/lib/uiStore';
import { useActionsStore } from '@/lib/actionsStore';

export default function BottomNav({
  customerCount, defectiveCount, totalDue, shortageCount,
}: { customerCount: number; defectiveCount: number; totalDue: number; shortageCount: number }) {
  const { openModal, setOpenModal, memoOpen, setMemoOpen, shortageOnly } = useUIStore();
  const drafts = useActionsStore((s) => s.drafts);
  const activeDraft = useActionsStore((s) => s.drafts[s.activeDraftIndex]);
  const memoItems = activeDraft?.items.length ?? 0;

  return (
    <nav className="bottom-nav" aria-label="প্রধান নেভিগেশন">
      <button
        type="button"
        className={`nav-item ${memoOpen ? 'nav-active' : ''}`}
        onClick={() => setMemoOpen(true)}
      >
        <span className="ico">🧾</span>
        <span>মেমো কার্ট</span>
        {memoItems > 0 && <span className="nav-badge">{memoItems}</span>}
      </button>

      <button
        type="button"
        className={`nav-item ${openModal === 'customer' ? 'nav-active' : ''}`}
        onClick={() => setOpenModal('customer')}
      >
        <span className="ico">👤</span>
        <span>কাস্টমার</span>
        {customerCount > 0 && <span className="nav-badge" style={{ background: '#0284c7' }}>{customerCount}</span>}
      </button>

      <button
        type="button"
        className={`nav-item ${openModal === 'return' ? 'nav-active' : ''}`}
        onClick={() => setOpenModal('return')}
      >
        <span className="ico">🔄</span>
        <span>ফেরত/বদল</span>
        {defectiveCount > 0 && <span className="nav-badge" style={{ background: '#e11d48' }}>{defectiveCount}</span>}
      </button>

      <button
        type="button"
        className={`nav-item ${openModal === 'due' ? 'nav-active' : ''}`}
        onClick={() => setOpenModal('due')}
      >
        <span className="ico">📒</span>
        <span>বাকি খাতা</span>
        {totalDue > 0 && <span className="nav-badge">৳{Math.round(totalDue)}</span>}
      </button>

      <button
        type="button"
        className={`nav-item ${shortageOnly ? 'nav-active' : ''}`}
        style={{ color: shortageOnly ? '#f59e0b' : undefined }}
        onClick={() => setShortageOnly(!shortageOnly)}
      >
        <span className="ico">🛒</span>
        <span>অর্ডার লিস্ট</span>
        {shortageCount > 0 && <span className="nav-badge">{shortageCount}</span>}
      </button>

      <button
        type="button"
        className={`nav-item ${openModal === 'tools' ? 'nav-active' : ''}`}
        onClick={() => setOpenModal('tools')}
      >
        <span className="ico">⚙️</span>
        <span>টুলস</span>
        {drafts.length > 1 && <span className="nav-badge" style={{ background: '#0284c7' }}>D{drafts.length}</span>}
      </button>
    </nav>
  );
}
