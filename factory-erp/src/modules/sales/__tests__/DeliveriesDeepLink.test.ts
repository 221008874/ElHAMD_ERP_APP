import { vi, describe, it, expect } from 'vitest';
import type { Delivery } from '../../../types/firebase/deliveries';

// Firebase-free: the page module is imported for its pure
// `deliveryMatchesSearch` helper only — cut every service/hook chain at the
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
vi.mock('../../../hooks/useUsers', () => ({ useUserList: () => ({}) }));
vi.mock('../../quality/hooks/useQuality', () => ({}));
vi.mock('../../../hooks/usePostingGate', () => ({ usePostingGate: () => ({}) }));

const { deliveryMatchesSearch } = await import('../pages/DeliveriesPage');

const target = {
  id: 'dlv-doc-1',
  deliveryNumber: 'DLV-000001',
  salesOrderId: 'so-doc-1',
  customerId: 'cust-1',
  status: 'completed',
  warehouseId: 'wh-1',
} as Delivery;

const other = {
  id: 'dlv-doc-2',
  deliveryNumber: 'DLV-000002',
  salesOrderId: 'so-doc-2',
  customerId: 'cust-2',
  status: 'pending',
  warehouseId: 'wh-1',
} as Delivery;

describe('deliveryMatchesSearch (deep-link isolation, display only)', () => {
  it('isolates the exact record alone for a doc-id term', () => {
    const rows = [target, other];
    expect(rows.filter((d) => deliveryMatchesSearch(d, 'dlv-doc-1'))).toEqual([target]);
  });

  it('does not match a different doc id', () => {
    expect(deliveryMatchesSearch(other, 'dlv-doc-1')).toBe(false);
  });

  it('keeps number substring matching (human numbers still work)', () => {
    expect(deliveryMatchesSearch(target, 'DLV-000001')).toBe(true);
    expect(deliveryMatchesSearch(other, 'DLV-000001')).toBe(false);
  });

  it('keeps case-insensitive status matching', () => {
    expect(deliveryMatchesSearch(target, 'COMPLETED')).toBe(true);
  });

  it('empty/blank search matches everything (list default)', () => {
    expect(deliveryMatchesSearch(target, '')).toBe(true);
    expect(deliveryMatchesSearch(other, '   ')).toBe(true);
  });

  it('matches a customer NAME through the resolver (the placeholder promises العميل)', () => {
    const resolve = (id: string) => (id === 'cust-1' ? 'شركة النور' : 'مؤسسة الفجر');
    expect(deliveryMatchesSearch(target, 'النور', resolve)).toBe(true);
    expect(deliveryMatchesSearch(other, 'النور', resolve)).toBe(false);
    // Without a resolver nothing changes.
    expect(deliveryMatchesSearch(target, 'النور')).toBe(false);
  });

  it('unrelated terms match nothing', () => {
    expect(deliveryMatchesSearch(target, 'nope-zzz')).toBe(false);
    expect(deliveryMatchesSearch(other, 'nope-zzz')).toBe(false);
  });
});
