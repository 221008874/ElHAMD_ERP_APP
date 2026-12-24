import { vi, describe, it, expect } from 'vitest';

// Firebase-free: the page module is imported for its pure `transferDisplayLabel`
// helper only — cut every service/hook chain at the module boundary.
vi.mock('firebase/firestore', () => ({}));
vi.mock('../../../lib/firebase', () => ({ auth: {}, db: {} }));
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ user: null, hasPermission: () => true }),
}));
vi.mock('../../../hooks/useProducts', () => ({ useProductList: () => ({}) }));
vi.mock('../../../hooks/useWarehouses', () => ({ useWarehouseList: () => ({}) }));
vi.mock('../../../hooks/useUsers', () => ({ useUserList: () => ({}) }));
vi.mock('../hooks/useInventory', () => ({
  useTransferList: () => ({}),
  useCreateTransfer: () => ({}),
  useApproveTransfer: () => ({}),
  useCompleteTransfer: () => ({}),
  useCancelTransfer: () => ({}),
}));

const { transferDisplayLabel } = await import('../pages/StockTransfersPage');

describe('transferDisplayLabel (legacy fallback)', () => {
  const route = 'من المخزن أ إلى المخزن ب';

  it('uses the sequential number when present', () => {
    expect(transferDisplayLabel('TRF-000001', route)).toBe('TRF-000001');
  });

  it('falls back to the route for legacy docs without a number', () => {
    expect(transferDisplayLabel(undefined, route)).toBe(route);
  });

  it('falls back to the route for empty/whitespace numbers', () => {
    expect(transferDisplayLabel('', route)).toBe(route);
    expect(transferDisplayLabel('   ', route)).toBe(route);
  });
});
