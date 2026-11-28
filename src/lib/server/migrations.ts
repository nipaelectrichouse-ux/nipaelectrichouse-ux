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
];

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
