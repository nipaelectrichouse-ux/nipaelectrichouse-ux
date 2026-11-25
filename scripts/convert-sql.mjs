// একবার ব্যবহারের স্ক্রিপ্ট: phpMyAdmin SQL dump → seed-data.ts (Next.js/Dexie)
import fs from 'fs';

const sql = fs.readFileSync('/home/z/my-project/upload/localhost.sql', 'utf8');

function parseInserts(tableName) {
  const re = new RegExp(`INSERT INTO \\x60${tableName}\\x60 \\(([^)]+)\\) VALUES\\n([\\s\\S]*?);`, 'm');
  const m = sql.match(re);
  if (!m) return [];
  const cols = m[1].split(',').map(c => c.trim().replace(/`/g, ''));
  const rowsBlock = m[2];
  const rows = [];
  let depth = 0, inStr = false;
  let row = [], val = '';
  for (let i = 0; i < rowsBlock.length; i++) {
    const ch = rowsBlock[i];
    if (!inStr && ch === '(') { depth++; if (depth === 1) { row = []; val = ''; } continue; }
    if (!inStr && ch === ')') {
      depth--;
      if (depth === 0) { row.push(val.trim()); rows.push(row); row = []; val = ''; continue; }
    }
    if (depth >= 1) {
      if (ch === "'" && (i === 0 || rowsBlock[i-1] !== '\\')) { inStr = !inStr; val += ch; continue; }
      if (!inStr && ch === ',') { row.push(val.trim()); val = ''; continue; }
      val += ch;
    }
  }
  return rows.map(r => {
    const obj = {};
    cols.forEach((c, idx) => {
      let v = r[idx] !== undefined ? r[idx] : 'NULL';
      v = v.trim();
      if (v === 'NULL') { obj[c] = null; return; }
      if (v.startsWith("'") && v.endsWith("'")) {
        let s = v.slice(1, -1);
        s = s.replace(/\\'/g, "'").replace(/\\"/g, '"').replace(/\\\\/g, '\\').replace(/\\r\\n/g, '\r\n').replace(/\\n/g, '\n');
        obj[c] = s;
      } else {
        obj[c] = v;
      }
    });
    return obj;
  });
}

const categories = parseInserts('categories');
const customers = parseInserts('customers');
const items = parseInserts('items');
const dueLedger = parseInserts('due_ledger');
const returnsLog = parseInserts('returns_log');

console.log('categories:', categories.length, '| customers:', customers.length, '| items:', items.length, '| due:', dueLedger.length, '| returns:', returnsLog.length);

const esc = (s) => JSON.stringify(s);

const out = `// ============================================================
// SEED DATA — phpMyAdmin dump (electric_shop_auto_db) থেকে জেনারেটেড
// প্রথম বার অ্যাপ চালু হলে IndexedDB-তে এই ডাটা বসে (Offline-First)
// আইডি: স্ট্রিং রাখা হয়েছে (offline-first sync-safe id)
// ============================================================
import type { SeedCategory, SeedItem, SeedCustomer, SeedDue, SeedReturn } from './types';

export const seedCategories: SeedCategory[] = [
${categories.map(c => `  { id: ${esc(String(c.id))}, parentId: ${c.parent_id ? esc(String(c.parent_id)) : 'null'}, nameBn: ${esc(c.name_bn)}, nameEn: ${esc(c.name_en)}, colorCode: ${esc(c.color_code)}, createdAt: ${esc(c.created_at)} },`).join('\n')}
];

export const seedCustomers: SeedCustomer[] = [
${customers.map(c => `  { id: ${esc(String(c.id))}, name: ${esc(c.name)}, phone: ${esc(c.phone || '')}, address: ${esc(c.address || '')}, customerType: ${esc(c.customer_type || 'Customer')}, notes: ${c.notes ? esc(c.notes) : '""'}, createdAt: ${esc(c.created_at)} },`).join('\n')}
];

export const seedItems: SeedItem[] = [
${items.map(i => `  { id: ${esc(String(i.id))}, categoryId: ${i.category_id ? esc(String(i.category_id)) : 'null'}, nameBn: ${esc(i.name_bn)}, nameEn: ${esc(i.name_en)}, brand: ${esc(i.brand || '')}, rackLocation: ${esc(i.rack_location || '')}, itemSystem: ${esc(i.item_system)}, wholesaleRate: ${i.wholesale_rate}, electricianMargin: ${i.electrician_margin ?? 8}, retailMargin: ${i.retail_margin}, unitCapacity: ${i.unit_capacity}, capacityUnit: ${esc(i.capacity_unit || 'gaj')}, isShortage: ${i.is_shortage === '1'}, notes: ${i.notes ? esc(i.notes) : '""'}, imagePath: ${esc((i.image_path || '').replace('shop_uploads/', '/shop_uploads/'))}, createdAt: ${esc(i.created_at)} },`).join('\n')}
];

export const seedDues: SeedDue[] = [
${dueLedger.map(d => `  { id: ${esc(String(d.id))}, customerId: ${d.customer_id ? esc(String(d.customer_id)) : 'null'}, customerName: ${esc(d.customer_name)}, customerPhone: ${esc(d.customer_phone || '')}, customerType: ${esc(d.customer_type || 'Customer')}, memoDetails: ${esc(d.memo_details)}, memoJson: ${d.memo_json ? esc(d.memo_json) : 'null'}, totalAmount: ${d.total_amount}, paidAmount: ${d.paid_amount}, dueAmount: ${d.due_amount}, entryDate: ${esc(d.created_at)} },`).join('\n')}
];

export const seedReturns: SeedReturn[] = [
${returnsLog.map(r => `  { id: ${esc(String(r.id))}, customerId: ${r.customer_id ? esc(String(r.customer_id)) : 'null'}, customerName: ${esc(r.customer_name)}, customerPhone: ${esc(r.customer_phone || '')}, returnCondition: ${esc(r.return_condition)}, returnedItems: ${esc(r.returned_items)}, returnedTotal: ${r.returned_total}, exchangedItems: ${esc(r.exchanged_items || '')}, exchangedTotal: ${r.exchanged_total}, netBalance: ${r.net_balance}, settledCash: ${r.settled_cash}, settlementStatus: ${esc(r.settlement_status || 'Settled')}, notes: ${r.notes ? esc(r.notes) : '""'}, createdAt: ${esc(r.created_at)} },`).join('\n')}
];
`;

fs.writeFileSync('/home/z/my-project/src/lib/dexie/seed-data.ts', out);
console.log('✓ seed-data.ts written:', out.length, 'chars');
