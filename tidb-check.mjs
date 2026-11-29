import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();
try {
  const users = await prisma.$queryRawUnsafe('SELECT username, role, createdAt FROM User LIMIT 10');
  console.log('TiDB OK, users:', JSON.stringify(users, null, 2));
} catch (e) {
  console.error('TiDB FAIL:', e.message);
}
await prisma.$disconnect();
