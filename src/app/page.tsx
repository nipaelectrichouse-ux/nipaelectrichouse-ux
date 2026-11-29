'use client';

// ============================================================
// ইলেকট্রিক্যাল শপ — স্মার্ট রেট খাতা ও মাল্টি-ড্রাফট POS
// Offline-First Full-Stack (IndexedDB/Dexie ⇄ /api/sync ⇄ TiDB MySQL)
// ============================================================
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import LoginScreen from '@/components/app/LoginScreen';
import AppHeader from '@/components/app/AppHeader';
import CategoryTabs from '@/components/app/CategoryTabs';
import ItemCard from '@/components/app/ItemCard';
import BottomNav from '@/components/app/BottomNav';
import MemoWorkspace from '@/components/app/MemoWorkspace';
import CustomerModal from '@/components/app/CustomerModal';
import DueModal from '@/components/app/DueModal';
import ReturnModal from '@/components/app/ReturnModal';
import CategoryModal from '@/components/app/CategoryModal';
import ToolsModal from '@/components/app/ToolsModal';
import ItemFormModal from '@/components/app/ItemFormModal';
import PhotoModal from '@/components/app/PhotoModal';
import OrderListModal from '@/components/app/OrderListModal';
import { ensureSeeded } from '@/lib/dexie/bootstrap';
import { startSyncEngine, syncNow } from '@/lib/dexie/sync';
import { useUIStore } from '@/lib/uiStore';
import { useActionsStore } from '@/lib/actionsStore';
import { useItems, useCategories, useCustomers, useDues, useReturns, useShops, useWarehouses } from '@/hooks/useAppData';
import { buildCatMap, getAllDescendantIds } from '@/lib/categoryUtils';
import { loadMemoOpen, saveMemoOpen, saveUIState } from '@/lib/localStore';
import { useAuthStore } from '@/lib/authClient';
import { useStockStore } from '@/lib/stockStore';
import AuditModal from '@/components/app/AuditModal';
import UsersModal from '@/components/app/UsersModal';
import StockModal from '@/components/app/StockModal';

export default function Page() {
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false
  );
  const auth = useAuthStore();

  const items = useItems();
  const categories = useCategories();
  const customers = useCustomers();
  const dues = useDues();
  const returns = useReturns();
  const shops = useShops();
  const warehouses = useWarehouses();

  const {
    activeCategoryId, searchQuery, shortageOnly, privacy, memoOpen,
    exchangePickMode, toast, hydrate, setMemoOpen,
  } = useUIStore();

  // ---------- মাউন্ট: seed → auth → sync-engine → স্টেট রিস্টোর ----------
  useEffect(() => {
    (async () => {
      await ensureSeeded(); // প্রথমবার: dump-ডাটা IndexedDB-তে
      await useAuthStore.getState().init(); // ফেজ ১: লগইন/সেটআপ/আনলক-স্টেট
      startSyncEngine();   // অটো-সিঙ্ক: online ইভেন্ট + ৩০ সেকেন্ড পোলিং
      useActionsStore.getState().init(); // মেমো ড্রাফট লোড (localStorage)
      hydrate(); // UI স্টেট রিস্টোর (sessionStorage)
      const memoWas = loadMemoOpen();
      if (memoWas) setMemoOpen(true);
    })();
  }, []);

  // ---------- body ক্লাস ম্যানেজমেন্ট ----------
  useEffect(() => {
    if (!mounted) return;
    const b = document.body;
    b.classList.toggle('hide-wholesale', privacy);
    b.classList.toggle('memo-page-active', memoOpen);
    b.classList.toggle('exchange-pick-mode', exchangePickMode);
    saveMemoOpen(memoOpen);
    saveUIState({
      activeCategoryId, searchQuery, shortageOnly, showWholesale: !privacy,
    });
  }, [mounted, privacy, memoOpen, exchangePickMode, activeCategoryId, searchQuery, shortageOnly]);

  // লগইন-পরবর্তী সিঙ্ক সাথে সাথে চালু (নাইলে ৩০ সেকেন্ড অপেক্ষা)
  useEffect(() => {
    if (auth.phase === 'ready' && mounted) void syncNow('post-login');
  }, [auth.phase, mounted]);

  const map = useMemo(() => buildCatMap(categories), [categories]);

  // ---------- ফেজ ২: অ্যাকটিভ লোকেশন রিজলভ (লগইন/শপ-লিস্ট বদলালে) ----------
  useEffect(() => {
    if (auth.phase !== 'ready') return;
    useStockStore.getState().resolve(
      auth.user
        ? { shopId: auth.user.shopId ?? null, warehouseId: auth.user.warehouseId ?? null, role: auth.user.role }
        : null,
      shops.filter(s => !s.deleted).map(s => s.id),
      warehouses.filter(w => !w.deleted).map(w => w.id),
    );
  }, [auth.phase, auth.user?.shopId, auth.user?.warehouseId, auth.user?.role, shops, warehouses]);

  // ---------- আইটেম ফিল্টারিং (PHP filterItems-এর পোর্ট) ----------
  const allowedCatIds = useMemo(() => {
    if (activeCategoryId === 'all') return null;
    return new Set(getAllDescendantIds(activeCategoryId, map));
  }, [activeCategoryId, map]);

  const visibleItems = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return items
      .filter((it) => {
        const matchesCat = !allowedCatIds || (it.categoryId && allowedCatIds.has(it.categoryId));
        const matchesShort = !shortageOnly || it.isShortage;
        const catPathBn = it.categoryId ? (map.get(it.categoryId)?.nameBn || '') : '';
        const search = `${it.nameBn} ${it.nameEn} ${catPathBn} ${it.brand} ${it.rackLocation} ${it.notes}`.toLowerCase();
        return matchesCat && matchesShort && search.includes(q);
      })
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  }, [items, allowedCatIds, shortageOnly, searchQuery, map]);

  // ---------- ব্যাজ গণনা ----------
  const totalDueSum = useMemo(() => dues.reduce((s, m) => s + m.dueAmount, 0), [dues]);
  const defectiveCount = useMemo(() => returns.filter(r => r.returnCondition === 'defective').length, [returns]);
  const shortageCount = useMemo(() => items.filter(i => i.isShortage).length, [items]);

  if (!mounted) return <div className="login-screen"><div className="login-box">⚡ লোড হচ্ছে...</div></div>;
  if (auth.phase !== 'ready') return <LoginScreen />;

  return (
    <>
      {/* গ্লোবাল টোস্ট — সব পেজ/মোডালের উপরে দেখা যায় */}
      {toast && (
        <div className={`toast-global ${toast.type === 'error' ? 'toast-error' : 'toast-success'}`} role="status">
          {toast.msg}
        </div>
      )}

      <div id="mainRateKhataWrapper">
        <AppHeader itemCount={visibleItems.length} />
        <CategoryTabs categories={categories} />

        <div className="items-list">
          {visibleItems.length === 0 && (
            <div className="empty-state">
              <div className="big">📦</div>
              {items.length === 0 ? (
                <>
                  এখনো কোনো আইটেম যোগ করা হয়নি!
                  <div style={{ marginTop: 6, fontSize: 12 }}>উপরের &quot;+ নতুন&quot; বাটনে ক্লিক করে আপনার দোকানের মাল যোগ করুন।</div>
                </>
              ) : (
                <>
                  এই ফিল্টারে কোনো আইটেম পাওয়া যায়নি।
                  <div style={{ marginTop: 6, fontSize: 12 }}>
                    সার্চ বা ক্যাটাগরি বদলে দেখুন — মোট {items.length} টি আইটেম রেট খাতায় আছে।
                  </div>
                </>
              )}
            </div>
          )}
          {visibleItems.map((it) => <ItemCard key={it.id} item={it} map={map} />)}
        </div>
      </div>

      {/* এক্সচেঞ্জ পিক মোড ব্যানার */}
      {exchangePickMode && (
        <div className="exchange-pick-banner">
          <span>🔄 বদলে যে মাল নেবেন তার &quot;+বদলে নিন&quot; চাপুন</span>
          <button
            type="button"
            style={{ background: 'rgba(0,0,0,0.2)', border: '1px solid rgba(255,255,255,0.4)', color: '#fff', borderRadius: 8, padding: '5px 10px', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}
            onClick={() => { useUIStore.getState().setExchangePickMode(false); useUIStore.getState().setOpenModal('return'); }}
          >ফিরে যান ↩</button>
        </div>
      )}

      <MemoWorkspace />

      <BottomNav
        customerCount={customers.length}
        defectiveCount={defectiveCount}
        totalDue={totalDueSum}
        shortageCount={shortageCount}
      />

      {/* মোডালসমূহ */}
      <ItemFormModal categories={categories} />
      <CustomerModal />
      <DueModal />
      <ReturnModal />
      <CategoryModal />
      <ToolsModal />
      <PhotoModal />
      <OrderListModal />
      <AuditModal />
      <UsersModal />
      <StockModal />

      {/* ইউনিভার্সাল প্রিন্ট এরিয়া */}
      <div id="universalPrintArea" />
    </>
  );
}
