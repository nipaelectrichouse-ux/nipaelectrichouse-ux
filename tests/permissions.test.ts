// ============================================================
// টেস্ট: রোল-পারমিশন ম্যাট্রিক্স (ফেজ ১)
// bun test tests/permissions.test.ts
// ============================================================
import { describe, expect, test } from 'bun:test';
import { can, isRole, PERMISSION_MATRIX, ROLES } from '../src/lib/permissions';

describe('রোল ম্যাট্রিক্স', () => {
  test('সব রোলে অন্তত একটা পারমিশন আছে', () => {
    for (const r of ROLES) {
      expect(PERMISSION_MATRIX[r].length).toBeGreaterThan(0);
    }
  });

  test('manager ও তার উপরের রোল নতুন আইটেম/ক্যাটাগরি তৈরি করতে পারে (masterdata.create)', () => {
    expect(can('manager', 'masterdata.create')).toBe(true);
    expect(can('admin', 'masterdata.create')).toBe(true);
    expect(can('super_admin', 'masterdata.create')).toBe(true);
    expect(can('staff_sales', 'masterdata.create')).toBe(false);
    expect(can('staff_warehouse', 'masterdata.create')).toBe(false);
  });

  test('super_admin সব সংবেদনশীল ক্ষমতা রাখে', () => {
    expect(can('super_admin', 'users.manage')).toBe(true);
    expect(can('super_admin', 'settings.manage')).toBe(true);
    expect(can('super_admin', 'masterdata.delete')).toBe(true);
    expect(can('super_admin', 'backup.manage')).toBe(true);
    expect(can('super_admin', 'audit.view')).toBe(true);
    expect(can('super_admin', 'price.edit')).toBe(true);
  });

  test('admin ইউজার-ম্যানেজ বা মাস্টার-ডাটা ডিলিট পারে না', () => {
    expect(can('admin', 'users.manage')).toBe(false);
    expect(can('admin', 'settings.manage')).toBe(false);
    expect(can('admin', 'masterdata.delete')).toBe(false);
    // কিন্তু প্রাইস এডিট + অডিট ভিউ পারে
    expect(can('admin', 'price.edit')).toBe(true);
    expect(can('admin', 'audit.view')).toBe(true);
    expect(can('admin', 'reports.view.all')).toBe(true);
  });

  test('manager — রিপোর্ট/অনুমোদন আছে, ইউজার-ম্যানেজ নেই', () => {
    expect(can('manager', 'reports.view')).toBe(true);
    expect(can('manager', 'returns.approve')).toBe(true);
    expect(can('manager', 'purchase.approve')).toBe(true);
    expect(can('manager', 'stock.adjust.approve')).toBe(true);
    expect(can('manager', 'users.manage')).toBe(false);
    expect(can('manager', 'audit.view')).toBe(false);
  });

  test('staff_sales — বিল দিতে পারে, দাম/মাস্টার-ডাটা এডিট পারে না', () => {
    expect(can('staff_sales', 'sales.create')).toBe(true);
    expect(can('staff_sales', 'customers.manage')).toBe(true);
    expect(can('staff_sales', 'dues.view')).toBe(true);
    expect(can('staff_sales', 'dues.collect')).toBe(true);
    expect(can('staff_sales', 'memo.print')).toBe(true);
    expect(can('staff_sales', 'price.edit')).toBe(false);
    expect(can('staff_sales', 'masterdata.edit')).toBe(false);
    expect(can('staff_sales', 'masterdata.delete')).toBe(false);
    expect(can('staff_sales', 'masterdata.create')).toBe(false);
    expect(can('staff_sales', 'sales.view.all')).toBe(false);
  });

  test('staff_warehouse — রিসিভ/ট্রান্সফার পারে, বিক্রি পারে না', () => {
    expect(can('staff_warehouse', 'stock.receive')).toBe(true);
    expect(can('staff_warehouse', 'stock.transfer')).toBe(true);
    expect(can('staff_warehouse', 'stock.view')).toBe(true);
    expect(can('staff_warehouse', 'sales.create')).toBe(false);
    expect(can('staff_warehouse', 'dues.collect')).toBe(false);
    expect(can('staff_warehouse', 'price.edit')).toBe(false);
  });

  test('অজানা/null রোল = fail-closed (কিছুই পারে না)', () => {
    expect(can('hacker', 'price.edit')).toBe(false);
    expect(can(null, 'price.edit')).toBe(false);
    expect(can(undefined, 'users.manage')).toBe(false);
    expect(can('super_admin ', 'price.edit')).toBe(false); // স্পেস-সহ ভুল স্ট্রিং
  });

  test('isRole শুধু সঠিক রোল স্ট্রিং মানে', () => {
    for (const r of ROLES) expect(isRole(r)).toBe(true);
    expect(isRole('Super_Admin')).toBe(false);
    expect(isRole('')).toBe(false);
    expect(isRole(123)).toBe(false);
  });
});
