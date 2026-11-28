// ============================================================
// অটো-মাইগ্রেশন — Vercel/TiDB-তে আলাদা db:push ছাড়াই স্কিমা হালনাগাদ
// ------------------------------------------------------------
// নিয়ম (Golden Rules):
//  • শুধু additive DDL (CREATE TABLE IF NOT EXISTS / guarded ALTER) —
//    কখনো কোনো টেবিল/কলাম DROP বা ডাটা-ধ্বংস করে না।
//  • _SchemaVersion টেবিলে ভার্সন ট্র্যাক করে — idempotent + রেস-সেফ।
//  • প্রতি API ইনস্ট্যান্সে একবারই চেক করে (in-memory ক্যাশ)।
// ============================================================
import { db as prisma } from '@/lib/db';

interface Migration { version: number; statements: string[] }

/** epoch-ms → 'YYYY-MM-DD HH:MM:SS' (UTC) SQL literal */
function sqlNow(): string {
  return `'${new Date().toISOString().slice(0, 19).replace('T', ' ')}'`;
}

// ---------- মাইগ্রেশন লিস্ট (ক্রম অনুযায়ী; নতুন ফিচারে নতুন entry যোগ) ----------
export const MIGRATIONS: Migration[] = [
  {
    // v1 — মূল ৫টি টেবিল (নতুন/খালি ডাটাবেসে ফুল অটো-বিল্ডের জন্য;
    // পুরনো ডিবিতে IF NOT EXISTS → কোনো পরিবর্তন নেই)
    version: 1,
    statements: [
      `CREATE TABLE IF NOT EXISTS \`Category\` (
        \`id\` VARCHAR(64) NOT NULL,
        \`parentId\` VARCHAR(64) NULL,
        \`nameBn\` VARCHAR(255) NOT NULL,
        \`nameEn\` VARCHAR(255) NOT NULL,
        \`colorCode\` VARCHAR(32) NOT NULL DEFAULT '#0f766e',
        \`createdAt\` DATETIME(3) NOT NULL,
        \`updatedAt\` DATETIME(3) NOT NULL,
        \`deletedAt\` DATETIME(3) NULL,
        PRIMARY KEY (\`id\`),
        INDEX \`Category_parentId_idx\` (\`parentId\`)
      )`,
      `CREATE TABLE IF NOT EXISTS \`Item\` (
        \`id\` VARCHAR(64) NOT NULL,
        \`categoryId\` VARCHAR(64) NULL,
        \`nameBn\` VARCHAR(255) NOT NULL,
        \`nameEn\` VARCHAR(255) NOT NULL,
        \`brand\` VARCHAR(255) NOT NULL DEFAULT '',
        \`rackLocation\` VARCHAR(128) NOT NULL DEFAULT '',
        \`itemSystem\` VARCHAR(16) NOT NULL DEFAULT 'piece',
        \`wholesaleRate\` FLOAT NOT NULL DEFAULT 0,
        \`electricianMargin\` FLOAT NOT NULL DEFAULT 8,
        \`retailMargin\` FLOAT NOT NULL DEFAULT 15,
        \`unitCapacity\` FLOAT NOT NULL DEFAULT 1,
        \`capacityUnit\` VARCHAR(16) NOT NULL DEFAULT 'gaj',
        \`isShortage\` BOOLEAN NOT NULL DEFAULT false,
        \`notes\` TEXT NOT NULL,
        \`imagePath\` TEXT NOT NULL,
        \`createdAt\` DATETIME(3) NOT NULL,
        \`updatedAt\` DATETIME(3) NOT NULL,
        \`deletedAt\` DATETIME(3) NULL,
        PRIMARY KEY (\`id\`),
        INDEX \`Item_categoryId_idx\` (\`categoryId\`),
        INDEX \`Item_isShortage_idx\` (\`isShortage\`)
      )`,
      `CREATE TABLE IF NOT EXISTS \`Customer\` (
        \`id\` VARCHAR(64) NOT NULL,
        \`name\` VARCHAR(255) NOT NULL,
        \`phone\` VARCHAR(32) NOT NULL DEFAULT '',
        \`address\` VARCHAR(255) NOT NULL DEFAULT '',
        \`customerType\` VARCHAR(64) NOT NULL DEFAULT 'Customer',
        \`notes\` TEXT NOT NULL,
        \`createdAt\` DATETIME(3) NOT NULL,
        \`updatedAt\` DATETIME(3) NOT NULL,
        \`deletedAt\` DATETIME(3) NULL,
        PRIMARY KEY (\`id\`),
        INDEX \`Customer_phone_idx\` (\`phone\`)
      )`,
      `CREATE TABLE IF NOT EXISTS \`DueLedger\` (
        \`id\` VARCHAR(64) NOT NULL,
        \`customerId\` VARCHAR(64) NULL,
        \`customerName\` VARCHAR(255) NOT NULL,
        \`customerPhone\` VARCHAR(32) NOT NULL DEFAULT '',
        \`customerType\` VARCHAR(64) NOT NULL DEFAULT 'Customer',
        \`memoDetails\` TEXT NOT NULL,
        \`memoJson\` TEXT NULL,
        \`totalAmount\` FLOAT NOT NULL DEFAULT 0,
        \`paidAmount\` FLOAT NOT NULL DEFAULT 0,
        \`dueAmount\` FLOAT NOT NULL DEFAULT 0,
        \`entryDate\` DATETIME(3) NULL,
        \`createdAt\` DATETIME(3) NOT NULL,
        \`updatedAt\` DATETIME(3) NOT NULL,
        \`deletedAt\` DATETIME(3) NULL,
        PRIMARY KEY (\`id\`),
        INDEX \`DueLedger_customerId_idx\` (\`customerId\`),
        INDEX \`DueLedger_dueAmount_idx\` (\`dueAmount\`)
      )`,
      `CREATE TABLE IF NOT EXISTS \`ReturnsLog\` (
        \`id\` VARCHAR(64) NOT NULL,
        \`customerId\` VARCHAR(64) NULL,
        \`customerName\` VARCHAR(255) NOT NULL,
        \`customerPhone\` VARCHAR(32) NOT NULL DEFAULT '',
        \`returnCondition\` VARCHAR(16) NOT NULL DEFAULT 'good',
        \`returnedItems\` TEXT NOT NULL,
        \`returnedTotal\` FLOAT NOT NULL DEFAULT 0,
        \`exchangedItems\` TEXT NOT NULL,
        \`exchangedTotal\` FLOAT NOT NULL DEFAULT 0,
        \`netBalance\` FLOAT NOT NULL DEFAULT 0,
        \`settledCash\` FLOAT NOT NULL DEFAULT 0,
        \`settlementStatus\` VARCHAR(64) NOT NULL DEFAULT 'Settled',
        \`notes\` TEXT NOT NULL,
        \`createdAt\` DATETIME(3) NOT NULL,
        \`updatedAt\` DATETIME(3) NOT NULL,
        \`deletedAt\` DATETIME(3) NULL,
        PRIMARY KEY (\`id\`),
        INDEX \`ReturnsLog_customerId_idx\` (\`customerId\`),
        INDEX \`ReturnsLog_returnCondition_idx\` (\`returnCondition\`)
      )`,
    ],
  },
  {
    version: 2,
    statements: [
      // ট্র্যাকার টেবিল নিজেই ensureSchema-এ আলাদা তৈরি করা হয়
      // ---- ফেজ ০: ডিভাইস (প্রতি-ইনস্টল টোকেন) ----
      `CREATE TABLE IF NOT EXISTS \`Device\` (
        \`id\` VARCHAR(64) NOT NULL,
        \`token\` VARCHAR(128) NOT NULL,
        \`name\` VARCHAR(128) NOT NULL,
        \`platform\` VARCHAR(64) NOT NULL,
        \`appVersion\` VARCHAR(32) NOT NULL,
        \`isActive\` BOOLEAN NOT NULL DEFAULT true,
        \`firstSeenAt\` DATETIME(3) NOT NULL,
        \`lastSeenAt\` DATETIME(3) NOT NULL,
        \`revokedAt\` DATETIME(3) NULL,
        PRIMARY KEY (\`id\`),
        INDEX \`Device_isActive_idx\` (\`isActive\`)
      )`,
      // ---- ফেজ ১: ইউজার (রোল + অফলাইন লগইন + প্রতি-ইউজার টোকেন) ----
      `CREATE TABLE IF NOT EXISTS \`User\` (
        \`id\` VARCHAR(64) NOT NULL,
        \`name\` VARCHAR(128) NOT NULL,
        \`phone\` VARCHAR(32) NOT NULL,
        \`username\` VARCHAR(64) NOT NULL,
        \`passwordHash\` VARCHAR(128) NOT NULL,
        \`pinHash\` VARCHAR(128) NOT NULL,
        \`role\` VARCHAR(32) NOT NULL,
        \`userToken\` VARCHAR(128) NOT NULL,
        \`shopId\` VARCHAR(64) NULL,
        \`warehouseId\` VARCHAR(64) NULL,
        \`isActive\` BOOLEAN NOT NULL DEFAULT true,
        \`lastLoginAt\` DATETIME(3) NULL,
        \`createdAt\` DATETIME(3) NOT NULL,
        \`updatedAt\` DATETIME(3) NOT NULL,
        \`deletedAt\` DATETIME(3) NULL,
        PRIMARY KEY (\`id\`),
        UNIQUE KEY \`User_username_key\` (\`username\`),
        INDEX \`User_role_idx\` (\`role\`),
        INDEX \`User_phone_idx\` (\`phone\`)
      )`,
      // ---- ফেজ ১: অডিট লগ (append-only) ----
      `CREATE TABLE IF NOT EXISTS \`AuditLog\` (
        \`id\` VARCHAR(64) NOT NULL,
        \`userId\` VARCHAR(64) NULL,
        \`userName\` VARCHAR(128) NOT NULL,
        \`action\` VARCHAR(64) NOT NULL,
        \`entity\` VARCHAR(64) NOT NULL,
        \`entityId\` VARCHAR(64) NULL,
        \`beforeJson\` TEXT NULL,
        \`afterJson\` TEXT NULL,
        \`shopId\` VARCHAR(64) NULL,
        \`deviceId\` VARCHAR(64) NOT NULL,
        \`at\` DATETIME(3) NOT NULL,
        PRIMARY KEY (\`id\`),
        INDEX \`AuditLog_at_idx\` (\`at\`),
        INDEX \`AuditLog_userId_idx\` (\`userId\`),
        INDEX \`AuditLog_entity_idx\` (\`entity\`)
      )`,
    ],
  },
  {
    version: 3,
    statements: [
      // ---- ফেজ ২: দোকান / গুদাম ----
      `CREATE TABLE IF NOT EXISTS \`Shop\` (
        \`id\` VARCHAR(64) NOT NULL,
        \`code\` VARCHAR(32) NOT NULL DEFAULT '',
        \`name\` VARCHAR(128) NOT NULL,
        \`address\` VARCHAR(255) NOT NULL DEFAULT '',
        \`phone\` VARCHAR(32) NOT NULL DEFAULT '',
        \`isActive\` BOOLEAN NOT NULL DEFAULT true,
        \`createdAt\` DATETIME(3) NOT NULL,
        \`updatedAt\` DATETIME(3) NOT NULL,
        \`deletedAt\` DATETIME(3) NULL,
        PRIMARY KEY (\`id\`),
        INDEX \`Shop_isActive_idx\` (\`isActive\`)
      )`,
      `CREATE TABLE IF NOT EXISTS \`Warehouse\` (
        \`id\` VARCHAR(64) NOT NULL,
        \`name\` VARCHAR(128) NOT NULL,
        \`address\` VARCHAR(255) NOT NULL DEFAULT '',
        \`phone\` VARCHAR(32) NOT NULL DEFAULT '',
        \`isActive\` BOOLEAN NOT NULL DEFAULT true,
        \`createdAt\` DATETIME(3) NOT NULL,
        \`updatedAt\` DATETIME(3) NOT NULL,
        \`deletedAt\` DATETIME(3) NULL,
        PRIMARY KEY (\`id\`),
        INDEX \`Warehouse_isActive_idx\` (\`isActive\`)
      )`,
      // ---- ফেজ ২: স্টক লেভেল (আইটেম × লোকেশন) ----
      `CREATE TABLE IF NOT EXISTS \`StockLevel\` (
        \`id\` VARCHAR(160) NOT NULL,
        \`itemId\` VARCHAR(64) NOT NULL,
        \`locationType\` VARCHAR(16) NOT NULL,
        \`locationId\` VARCHAR(64) NOT NULL,
        \`qty\` FLOAT NOT NULL DEFAULT 0,
        \`minQty\` FLOAT NOT NULL DEFAULT 0,
        \`updatedAt\` DATETIME(3) NOT NULL,
        \`deletedAt\` DATETIME(3) NULL,
        PRIMARY KEY (\`id\`),
        INDEX \`StockLevel_itemId_idx\` (\`itemId\`),
        INDEX \`StockLevel_loc_idx\` (\`locationType\`, \`locationId\`)
      )`,
      // ---- ফেজ ২: স্টক মুভমেন্ট (append-only লেজার) ----
      `CREATE TABLE IF NOT EXISTS \`StockMovement\` (
        \`id\` VARCHAR(64) NOT NULL,
        \`itemId\` VARCHAR(64) NOT NULL,
        \`locationType\` VARCHAR(16) NOT NULL,
        \`locationId\` VARCHAR(64) NOT NULL,
        \`kind\` VARCHAR(24) NOT NULL,
        \`qty\` FLOAT NOT NULL DEFAULT 0,
        \`unit\` VARCHAR(64) NOT NULL DEFAULT '',
        \`baseQty\` FLOAT NOT NULL DEFAULT 0,
        \`balanceAfter\` FLOAT NOT NULL DEFAULT 0,
        \`refType\` VARCHAR(24) NOT NULL DEFAULT '',
        \`refId\` VARCHAR(64) NULL,
        \`userId\` VARCHAR(64) NULL,
        \`userName\` VARCHAR(128) NOT NULL DEFAULT '',
        \`note\` VARCHAR(255) NOT NULL DEFAULT '',
        \`at\` DATETIME(3) NOT NULL,
        \`updatedAt\` DATETIME(3) NOT NULL,
        \`deletedAt\` DATETIME(3) NULL,
        PRIMARY KEY (\`id\`),
        INDEX \`StockMovement_itemId_idx\` (\`itemId\`),
        INDEX \`StockMovement_loc_idx\` (\`locationType\`, \`locationId\`),
        INDEX \`StockMovement_at_idx\` (\`at\`)
      )`,
      // ---- ফেজ ২: ট্রান্সফার ----
      `CREATE TABLE IF NOT EXISTS \`StockTransfer\` (
        \`id\` VARCHAR(64) NOT NULL,
        \`fromType\` VARCHAR(16) NOT NULL,
        \`fromId\` VARCHAR(64) NOT NULL,
        \`toType\` VARCHAR(16) NOT NULL,
        \`toId\` VARCHAR(64) NOT NULL,
        \`status\` VARCHAR(16) NOT NULL DEFAULT 'requested',
        \`items\` TEXT NOT NULL,
        \`chalanNo\` VARCHAR(32) NOT NULL DEFAULT '',
        \`note\` VARCHAR(255) NOT NULL DEFAULT '',
        \`requestedById\` VARCHAR(64) NULL,
        \`requestedByName\` VARCHAR(128) NOT NULL DEFAULT '',
        \`approvedById\` VARCHAR(64) NULL,
        \`approvedByName\` VARCHAR(128) NOT NULL DEFAULT '',
        \`receivedById\` VARCHAR(64) NULL,
        \`receivedByName\` VARCHAR(128) NOT NULL DEFAULT '',
        \`createdAt\` DATETIME(3) NOT NULL,
        \`updatedAt\` DATETIME(3) NOT NULL,
        \`deletedAt\` DATETIME(3) NULL,
        PRIMARY KEY (\`id\`),
        INDEX \`StockTransfer_status_idx\` (\`status\`),
        INDEX \`StockTransfer_from_idx\` (\`fromType\`, \`fromId\`),
        INDEX \`StockTransfer_to_idx\` (\`toType\`, \`toId\`)
      )`,
      // ---- ফেজ ২: মাল গণনা ----
      `CREATE TABLE IF NOT EXISTS \`StockAdjust\` (
        \`id\` VARCHAR(64) NOT NULL,
        \`itemId\` VARCHAR(64) NOT NULL,
        \`itemName\` VARCHAR(128) NOT NULL DEFAULT '',
        \`locationType\` VARCHAR(16) NOT NULL,
        \`locationId\` VARCHAR(64) NOT NULL,
        \`countedQty\` FLOAT NOT NULL DEFAULT 0,
        \`systemQty\` FLOAT NOT NULL DEFAULT 0,
        \`diffQty\` FLOAT NOT NULL DEFAULT 0,
        \`note\` VARCHAR(255) NOT NULL DEFAULT '',
        \`status\` VARCHAR(16) NOT NULL DEFAULT 'pending',
        \`requestedById\` VARCHAR(64) NULL,
        \`requestedByName\` VARCHAR(128) NOT NULL DEFAULT '',
        \`approvedById\` VARCHAR(64) NULL,
        \`approvedByName\` VARCHAR(128) NOT NULL DEFAULT '',
        \`createdAt\` DATETIME(3) NOT NULL,
        \`updatedAt\` DATETIME(3) NOT NULL,
        \`deletedAt\` DATETIME(3) NULL,
        PRIMARY KEY (\`id\`),
        INDEX \`StockAdjust_status_idx\` (\`status\`),
        INDEX \`StockAdjust_itemId_idx\` (\`itemId\`),
        INDEX \`StockAdjust_loc_idx\` (\`locationType\`, \`locationId\`)
      )`,
    ],
  },
];

/** ফেজ ২-র গার্ডেড ALTER — Item-এ নতুন কলাম (idempotent, TiDB-safe) */
export async function ensureItemColumns(): Promise<void> {
  const cols: Array<[string, string]> = [
    ['barcode', 'ALTER TABLE `Item` ADD COLUMN `barcode` VARCHAR(64) NULL'],
    ['sku', 'ALTER TABLE `Item` ADD COLUMN `sku` VARCHAR(64) NULL'],
    ['minQty', 'ALTER TABLE `Item` ADD COLUMN `minQty` FLOAT NULL'],
  ];
  for (const [col, ddl] of cols) {
    if (!(await columnExists('Item', col))) {
      await prisma.$executeRawUnsafe(ddl);
    }
  }
}

export const LATEST_SCHEMA_VERSION = Math.max(...MIGRATIONS.map(m => m.version), 1);

// ইনস্ট্যান্স-লেভেল ক্যাশ — একটা ল্যাম্বডায় বারবার চেক করে না
let schemaReady: Promise<number> | null = null;

/** একটা কলাম আছে কি না — information_schema দিয়ে নিরাপদ ALTER-গার্ড */
async function columnExists(table: string, column: string): Promise<boolean> {
  try {
    const rows = await prisma.$queryRawUnsafe(
      `SELECT COUNT(*) AS c FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
      table, column
    ) as Array<{ c: number | bigint }>;
    return Number(rows?.[0]?.c ?? 0) > 0;
  } catch {
    return false;
  }
}

/** সব মাইগ্রেশন প্রয়োগ নিশ্চিত করে — idempotent, প্রতি ইনস্ট্যান্সে একবার */
export function ensureSchema(force = false): Promise<number> {
  if (schemaReady && !force) return schemaReady;
  schemaReady = (async () => {
    // ১) ট্র্যাকার টেবিল
    await prisma.$executeRawUnsafe(
      `CREATE TABLE IF NOT EXISTS \`_SchemaVersion\` (
        \`version\` INT NOT NULL,
        \`appliedAt\` DATETIME(3) NOT NULL,
        PRIMARY KEY (\`version\`)
      )`
    );
    const rows = await prisma.$queryRawUnsafe(
      'SELECT COALESCE(MAX(`version`), 0) AS v FROM `_SchemaVersion`'
    ) as Array<{ v: number | bigint }>;
    const current = Number(rows?.[0]?.v ?? 0);

    // ২) বাকি মাইগ্রেশন ক্রম ধরে প্রয়োগ
    for (const m of MIGRATIONS) {
      if (m.version <= current) continue;
      for (const stmt of m.statements) {
        await prisma.$executeRawUnsafe(stmt);
      }
      await prisma.$executeRawUnsafe(
        `INSERT IGNORE INTO \`_SchemaVersion\` (\`version\`, \`appliedAt\`) VALUES (${m.version}, ${sqlNow()})`
      );
    }

    // ৩) গার্ডেড ALTER-গুলো (CREATE স্টেটমেন্টের বাইরে — columnExists-নির্ভর)
    await ensureItemColumns();

    return LATEST_SCHEMA_VERSION;
  })();
  // এক ইনস্ট্যান্সে মাইগ্রেশন ফেল করলে ক্যাশ না-হয়ে পরের রিকোয়েস্টে আবার চেষ্টা করবে
  schemaReady!.catch(() => { schemaReady = null; });
  return schemaReady;
}

/** ভবিষ্যৎ ফেজে ব্যবহার (Phase 2+ কলাম যোগ করলে) */
export async function tableHasColumn(table: string, column: string): Promise<boolean> {
  return columnExists(table, column);
}
