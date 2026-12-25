import { vi, describe, it, expect } from 'vitest';
import type { SalesOrder } from '../../../types/firebase/sales_orders';

// Firebase-free: the page module is imported for its pure
// `salesOrderMatchesSearch` helper only — cut every service/hook chain at the
// module boundary.
vi.mock('firebase/firestore', () => ({}));
vi.mock('../../../lib/firebase', () => ({ auth: {}, db: {} }));
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ user: null, hasPermission: () => true }),
}));
vi.mock('../hooks/useSales', () => ({}));
vi.mock('../../../hooks/useReferenceData', () => ({
  useReferenceData: () => ({}),
}));

const { salesOrderMatchesSearch } = await import('../pages/SalesOrdersPage');

const target = {
  id: 'so-doc-1',
  soNumber: 'SO-000001',
  customerId: 'cust-1',
  orderedBy: 'user-1',
  status: 'approved',
} as SalesOrder;

const other = {
  id: 'so-doc-2',
  soNumber: 'SO-000002',
  customerId: 'cust-2',
  orderedBy: 'user-2',
  status: 'pending',
} as SalesOrder;

describe('salesOrderMatchesSearch (deep-link isolation, display only)', () => {
  it('isolates the exact record alone for a doc-id term', () => {
    const rows = [target, other];
    expect(rows.filter((o) => salesOrderMatchesSearch(o, 'so-doc-1'))).toEqual([target]);
  });

  it('does not match a different doc id', () => {
    expect(salesOrderMatchesSearch(other, 'so-doc-1')).toBe(false);
  });

  it('keeps number substring matching (human numbers still work)', () => {
    expect(salesOrderMatchesSearch(target, 'SO-000001')).toBe(true);
    expect(salesOrderMatchesSearch(other, 'SO-000001')).toBe(false);
  });

  it('keeps case-insensitive status matching', () => {
    expect(salesOrderMatchesSearch(target, 'APPROVED')).toBe(true);
  });

  it('empty/blank search matches everything (list default)', () => {
    expect(salesOrderMatchesSearch(target, '')).toBe(true);
    expect(salesOrderMatchesSearch(other, '   ')).toBe(true);
  });

  it('unrelated terms match nothing', () => {
    expect(salesOrderMatchesSearch(target, 'nope-zzz')).toBe(false);
    expect(salesOrderMatchesSearch(other, 'nope-zzz')).toBe(false);
  });
});
