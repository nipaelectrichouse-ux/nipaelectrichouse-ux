// ============================================================
// ইউনিভার্সাল প্রিন্ট (মেমো/ইনভয়েস) — PHP triggerPrintHtml() সমতুল্য
// ============================================================
import { escapeHtml } from './format';

export interface PrintMemoItem { name: string; qty: number; unit: string; rate: number; total: number; }

export function buildMemoPrintHtml(opts: {
  shopName: string;
  date: string;
  customer: string;
  phone: string;
  items: PrintMemoItem[];
  paid: number;
  memoNo?: string | number;
}): string {
  const { shopName, date, customer, phone, items, paid, memoNo } = opts;
  let rows = '';
  let total = 0;
  items.forEach((m, i) => {
    total += m.total;
    rows += `<tr>
      <td style="border-bottom:1px solid #ddd; padding:5px;">${i + 1}. ${escapeHtml(m.name)}</td>
      <td style="border-bottom:1px solid #ddd; padding:5px;">${m.qty} ${escapeHtml(m.unit)}</td>
      <td style="border-bottom:1px solid #ddd; padding:5px;">৳${m.rate.toFixed(2)}</td>
      <td style="border-bottom:1px solid #ddd; padding:5px; text-align:right;">৳${m.total.toFixed(2)}</td>
    </tr>`;
  });
  const due = Math.max(0, total - paid);

  return `
    <div style="font-family:sans-serif; max-width:400px; margin:auto;">
      <div style="text-align:center; border-bottom:2px solid #000; padding-bottom:6px; margin-bottom:8px;">
        <h2 style="margin:0;">${escapeHtml(shopName)}</h2>
        <div style="font-size:12px;">তারিখ: ${escapeHtml(date)}${memoNo !== undefined ? ` &nbsp;|&nbsp; মেমো নং: #${memoNo}` : ''}</div>
      </div>
      <div style="font-size:13px; margin-bottom:8px;">
        <b>কাস্টমার:</b> ${escapeHtml(customer)} ${phone ? '(' + escapeHtml(phone) + ')' : ''}
      </div>
      <table style="width:100%; border-collapse:collapse; font-size:12px;">
        <thead>
          <tr style="background:#eee;">
            <th style="padding:5px; text-align:left;">বিবরণ</th>
            <th style="padding:5px; text-align:left;">পরিমাণ</th>
            <th style="padding:5px; text-align:left;">দর</th>
            <th style="padding:5px; text-align:right;">মোট</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
      <div style="margin-top:8px; text-align:right; font-size:13px;">
        <div><b>মোট বিল: ৳${total.toFixed(2)}</b></div>
        <div>নগদ জমা: ৳${paid.toFixed(2)}</div>
        ${due > 0
          ? `<div style="color:#b91c1c;"><b>বাকি (Due): ৳${due.toFixed(2)}</b></div>`
          : `<div><b>পরিশোধিত (PAID)</b></div>`}
      </div>
      <div style="text-align:center; margin-top:15px; font-size:11px; border-top:1px dashed #666; padding-top:5px;">
        ধন্যবাদ! আবার আসবেন।
      </div>
    </div>
  `;
}

/** #universalPrintArea-তে HTML বসিয়ে window.print() — 150ms দেরিসহ (PHP-র মতো) */
export function triggerPrintHtml(html: string): void {
  if (typeof window === 'undefined') return;
  const area = document.getElementById('universalPrintArea');
  if (!area) return;
  area.innerHTML = html;
  setTimeout(() => window.print(), 150);
}
