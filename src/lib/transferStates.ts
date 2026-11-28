// ============================================================
// ট্রান্সফার স্টেট-মেশিন — একটাই উৎস (সার্ভার + ক্লায়েন্ট + UI সবাই এটা ব্যবহার করে)
// স্ট্যাটাস ক্রম: requested → approved → in_transit → received (টার্মিনাল)
// বাতিল: requested/approved থেকে যে-কোনো সময়; একবার চালান বের হলে (in_transit) আর নয়।
// (শেয়ার্ড কনস্ট্যান্ট — 'use client' নয় যেন সার্ভার রুটও ইমপোর্ট করতে পারে)
// ============================================================
import type { TransferStatus } from './types';

/** বৈধ ফরওয়ার্ড ট্রানজিশন: স্ট্যাটাস → যেসব স্ট্যাটাসে যাওয়া যায় */
export const TRANSFER_OK: Record<TransferStatus, TransferStatus[]> = {
  requested: ['approved', 'cancelled'],
  approved: ['in_transit', 'cancelled'],
  in_transit: ['received'],
  received: [],
  cancelled: [],
};

/** বৈধ ট্রানজিশন কি না — এক-ধাপ চেক (UI বাটন-গেটিং: যা ক্লায়েন্ট একবারে করাতে দেয়)।
 *  (সিঙ্ক-পাশের তুলনার জন্য নিচের transferSyncAllowed দেখুন — একই ট্রানজিশন-টেবিলের এক-ধাপ ভিউ) */
export function transferAllowed(from: string, to: string): boolean {
  const list = TRANSFER_OK[from as TransferStatus];
  if (!list) return false;
  return from === to || list.includes(to as TransferStatus);
}

// ============================================================
// সিঙ্ক-পাশের তুলনা — "রিচেবিলিটি" দিয়ে, এক-ধাপ নয়।
// অফলাইন-ফার্স্ট ক্লায়েন্ট এক সিঙ্ক-গ্যাপেই একাধিক ধাপ একনাগাড়ে ঘটায়
// (requested → in_transit সোজা, approved → received ইত্যাদি — কম্প্যাক্টেড)।
// সেই রো-ও বৈধ — যতক্ষণ সামনের দিকেই এগোয়, পিছায় না।
// র‍্যাঙ্ক-ম্যাপটি উপরের TRANSFER_OK-এরই ক্রম-এনকোডিং — দুটো একসাথে রাখুন, একসাথে বদলাবেন।
// ============================================================
const RANK: Record<string, number> = { requested: 0, approved: 1, in_transit: 2, received: 3 };

/** সিঙ্ক-তুলনা: cur থেকে target-এ যাওয়া বৈধ কি না (কম্প্যাক্টেড ফরওয়ার্ড মঞ্জুর) */
export function transferSyncAllowed(cur: string, target: string): boolean {
  if (cur === target) return true;
  const rc = RANK[cur];
  const rt = RANK[target];
  if (rc !== undefined && rt !== undefined) return rc < rt; // একাধিক ধাপ এগোনোও ঠিক
  if (target === 'cancelled') return cur === 'requested' || cur === 'approved'; // ডিসপ্যাচের আগেই বাতিল
  return false; // cancelled/received থেকে কিছু নয়; অজানা স্ট্যাটাস
}
