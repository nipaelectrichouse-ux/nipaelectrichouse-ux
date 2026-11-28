// ============================================================
// রোল ও পারমিশন ম্যাট্রিক্স — সার্ভারে enforce + UI-তে hide
// (শুধু UI-তে লুকানো নয় — /api-তেও চেক হয়)
// ============================================================

export const ROLES = ['super_admin', 'admin', 'manager', 'staff_sales', 'staff_warehouse'] as const;
export type Role = typeof ROLES[number];

export const ROLE_LABELS: Record<Role, { bn: string; en: string }> = {
  super_admin: { bn: 'মালিক (সুপার অ্যাডমিন)', en: 'Super Admin' },
  admin: { bn: 'অ্যাডমিন', en: 'Admin' },
  manager: { bn: 'ম্যানেজার', en: 'Manager' },
  staff_sales: { bn: 'সেলস স্টাফ', en: 'Sales Staff' },
  staff_warehouse: { bn: 'ওয়্যারহাউস স্টাফ', en: 'Warehouse Staff' },
};

export type Permission =
  // ইউজার/সেটিংস
  | 'users.manage'        // ইউজার তৈরি/এডিট/ডিলিট/রোল — শুধু super_admin
  | 'settings.manage'     // গ্লোবাল সেটিংস — শুধু super_admin
  | 'backup.manage'       // ব্যাকআপ/রিস্টোর/ফুল-রি-সিঙ্ক — super_admin (+admin রিস্টোর নয়)
  // মাস্টার ডাটা
  | 'masterdata.create'   // আইটেম/ক্যাট/কাস্টমার তৈরি
  | 'masterdata.edit'     // আইটেম/ক্যাট এডিট
  | 'masterdata.delete'   // কোর মাস্টার ডাটা ডিলিট — admin/manager পারবে না (super_admin পারবে)
  | 'price.edit'          // দাম এডিট/বাল্ক প্রাইস
  // সেলস/POS
  | 'sales.create'        // POS-এ বিল দেওয়া
  | 'sales.view.all'      // সব হিস্ট্রি দেখা (নিজের নয়, সবার)
  | 'customers.manage'    // কাস্টমার দেখা/তৈরি/এডিট
  | 'dues.view'           // বাকি খাতা দেখা
  | 'dues.collect'        // বাকির জমা নেওয়া
  | 'memo.print'          // মেমো/রসিদ প্রিন্ট
  // রিটার্ন
  | 'returns.create'      // ফেরত/বদল এন্ট্রি
  | 'returns.approve'     // রিটার্ন নিষ্পত্তি অনুমোদন
  // স্টক
  | 'stock.view'          // স্টক দেখা
  | 'stock.receive'       // গুডস রিসিভ (ওয়্যারহাউস)
  | 'stock.transfer'       // ট্রান্সফার প্রসেস
  | 'stock.adjust.approve'// স্টক অ্যাডজাস্টমেন্ট অনুমোদন
  // পারচেজ
  | 'purchase.manage'
  | 'purchase.approve'
  // রিপোর্ট/অডিট
  | 'reports.view'        // নিজের দোকানের রিপোর্ট
  | 'reports.view.all'    // সব দোকানের রিপোর্ট
  | 'audit.view'          // অডিট লগ ভিউয়ার
  | 'attendance.view'
  // সিঙ্ক
  | 'sync.push'           // অফলাইন ডাটা পাঠানো (সব লগইন-কৃত ইউজার)
  ;

const STAFF_SALES: Permission[] = [
  'sales.create', 'stock.view', 'customers.manage', 'dues.view', 'dues.collect',
  'returns.create', 'memo.print', 'sync.push',
];

const STAFF_WAREHOUSE: Permission[] = [
  'stock.view', 'stock.receive', 'stock.transfer', 'sync.push',
];

const MANAGER: Permission[] = [
  ...STAFF_SALES, ...STAFF_WAREHOUSE,
  'masterdata.create',
  'sales.view.all', 'reports.view', 'attendance.view',
  'purchase.approve', 'purchase.manage', 'returns.approve', 'stock.adjust.approve',
  'backup.manage',
];

const ADMIN: Permission[] = [
  ...MANAGER, 'reports.view.all', 'price.edit', 'masterdata.edit', 'audit.view',
];

const SUPER_ADMIN: Permission[] = [...ADMIN, 'users.manage', 'settings.manage', 'masterdata.delete'];

export const PERMISSION_MATRIX: Record<Role, Permission[]> = {
  super_admin: SUPER_ADMIN,
  admin: ADMIN,
  manager: MANAGER,
  staff_sales: STAFF_SALES,
  staff_warehouse: STAFF_WAREHOUSE,
};

/** রোল-এ পারমিশন আছে কি না — অজানা রোল = কিছুই না (fail-closed)
 *  ⚠️ সার্ভার-এনফোর্সমেন্টের সীমা (২০২৬-১১ পর্যন্ত): স্টক-টেবিল
 * (movements/levels/transfers/adjusts/shops/warehouses) ও users-পুশ সার্ভারে
 * স্যানিটাইজ হয়; items/categories/customers/dues/returns-এর জন্য সার্ভার-গার্ড
 * ফেজ ৩-এ আসবে — এখন ক্লায়েন্ট-গেট + অডিট রোগাচার্ম। */
export function can(role: string | null | undefined, permission: Permission): boolean {
  if (!role || !(ROLES as readonly string[]).includes(role)) return false;
  return PERMISSION_MATRIX[role as Role].includes(permission);
}

export function isRole(v: unknown): v is Role {
  return typeof v === 'string' && (ROLES as readonly string[]).includes(v);
}
