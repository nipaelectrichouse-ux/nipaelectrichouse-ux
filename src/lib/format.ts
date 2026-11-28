// ফরম্যাটিং হেল্পার — PHP fmtDate() সমতুল্য: "d M Y, h:i A"
export function fmtDate(dt: string | number | Date): string {
  if (!dt) return '';
  const d = dt instanceof Date ? dt : new Date(dt);
  if (isNaN(d.getTime())) return String(dt);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const h12 = d.getHours() % 12 === 0 ? 12 : d.getHours() % 12;
  const ampm = d.getHours() >= 12 ? 'PM' : 'AM';
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${String(d.getDate()).padStart(2, '0')} ${months[d.getMonth()]} ${d.getFullYear()}, ${h12}:${mm} ${ampm}`;
}

/** তারিখ শুধু: d-m-Y */
export function fmtDateShort(dt: string | number | Date): string {
  if (!dt) return '';
  const d = dt instanceof Date ? dt : new Date(dt);
  if (isNaN(d.getTime())) return String(dt);
  return `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`;
}

/** সেফ তারিখ — ২০০০-এর আগের ভাঙা তারিখ (sync দূষণ) হলে "—" দেখায় */
export function fmtDateSafe(dt: string | number | Date): string {
  if (!dt) return '—';
  const d = dt instanceof Date ? dt : new Date(dt);
  if (isNaN(d.getTime())) return '—';
  if (d.getFullYear() < 2000) return '—';
  return fmtDate(d);
}

export function money(n: number): string {
  return Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** আজকের তারিখ (Asia/Dhaka সময়ে) — YYYY-MM-DD */
export function todayStr(): string {
  const now = new Date();
  // Asia/Dhaka = UTC+6
  const dhaka = new Date(now.getTime() + (6 * 60 + now.getTimezoneOffset()) * 60000);
  return `${dhaka.getFullYear()}-${String(dhaka.getMonth() + 1).padStart(2, '0')}-${String(dhaka.getDate()).padStart(2, '0')}`;
}

/** ক্লায়েন্ট-জেনারেটেড sync-safe আইডি */
export function genId(): string {
  return 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

export function escapeHtml(s: unknown): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}
