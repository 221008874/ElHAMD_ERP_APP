import { vi, describe, it, expect } from 'vitest';

// Firebase-free: the page module is imported for its pure
// `movementReferenceTo` helper only — cut every service/hook chain at the
// module boundary.
vi.mock('firebase/firestore', () => ({}));
vi.mock('../../../lib/firebase', () => ({ auth: {}, db: {} }));
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ user: null, hasPermission: () => true }),
}));
vi.mock('../../../hooks/useProducts', () => ({ useProductList: () => ({}) }));
vi.mock('../../../hooks/useWarehouses', () => ({ useWarehouseList: () => ({}) }));
vi.mock('../../../hooks/useReferenceData', () => ({
  useReferenceData: () => ({ productName: () => '', warehouseName: () => '' }),
}));
vi.mock('../hooks/useInventory', () => ({
  useMovementList: () => ({}),
  useCreateMovement: () => ({}),
}));

const { movementReferenceTo } = await import('../pages/StockMovementsPage');

describe('movementReferenceTo (record deep-links, display only)', () => {
  it('keeps the production_order record-detail route (no ?search=)', () => {
    expect(movementReferenceTo('production_order', 'abc123')).toBe('/production/orders/abc123');
  });

  it('points purchase_order at the pre-filtered PO list', () => {
    expect(movementReferenceTo('purchase_order', 'po-doc-1')).toBe(
      '/procurement/purchase-orders?search=po-doc-1',
    );
  });

  it('points goods_receipt at the pre-filtered GR list', () => {
    expect(movementReferenceTo('goods_receipt', 'gr-doc-1')).toBe(
      '/procurement/goods-receipts?search=gr-doc-1',
    );
  });

  it('points sales_order at the pre-filtered SO list', () => {
    expect(movementReferenceTo('sales_order', 'so-doc-1')).toBe('/sales/orders?search=so-doc-1');
  });

  it('points delivery at the pre-filtered delivery list', () => {
    expect(movementReferenceTo('delivery', 'dlv-doc-1')).toBe(
      '/sales/deliveries?search=dlv-doc-1',
    );
  });

  it('points transfer at the pre-filtered transfer list', () => {
    expect(movementReferenceTo('transfer', 'tr-doc-1')).toBe(
      '/inventory/transfers?search=tr-doc-1',
    );
  });

  it('points adjustment at the pre-filtered adjustment list', () => {
    expect(movementReferenceTo('adjustment', 'ADJ-000001')).toBe(
      '/inventory/adjustments?search=ADJ-000001',
    );
  });

  it('resolves the actually-written stock_transfers alias like transfer', () => {
    expect(movementReferenceTo('stock_transfers', 'tr-doc-1')).toBe(
      '/inventory/transfers?search=tr-doc-1',
    );
  });

  it('resolves the actually-written stock_adjustment alias like adjustment', () => {
    expect(movementReferenceTo('stock_adjustment', 'ADJ-000001')).toBe(
      '/inventory/adjustments?search=ADJ-000001',
    );
  });

  it('URL-encodes the reference id', () => {
    expect(movementReferenceTo('delivery', 'a/b c')).toBe('/sales/deliveries?search=a%2Fb%20c');
  });

  it('returns null for unknown types or empty ids', () => {
    expect(movementReferenceTo('nope', 'x')).toBeNull();
    expect(movementReferenceTo('delivery', '')).toBeNull();
    expect(movementReferenceTo('', 'x')).toBeNull();
  });
});

describe('movementReferenceTo isolation addressability (doc-id term survives per type)', () => {
  // Each target list isolates on the exact term carried in ?search= (client
  // lists match row.id; server lists merge the by-id hit first) — so the link
  // must preserve the full Firestore doc id verbatim, per type + alias.
  const listCases: Array<[type: string, docId: string, path: string]> = [
    ['purchase_order', 'po-doc-1', '/procurement/purchase-orders'],
    ['goods_receipt', 'gr-doc-1', '/procurement/goods-receipts'],
    ['sales_order', 'so-doc-1', '/sales/orders'],
    ['delivery', 'dlv-doc-1', '/sales/deliveries'],
    ['transfer', 'tr-doc-1', '/inventory/transfers'],
    ['stock_transfers', 'tr-doc-1', '/inventory/transfers'],
    ['adjustment', 'ADJ-000001', '/inventory/adjustments'],
    ['stock_adjustment', 'ADJ-000001', '/inventory/adjustments'],
  ];

  for (const [type, docId, path] of listCases) {
    it(`${type} carries the exact doc id in ?search=`, () => {
      const to = movementReferenceTo(type, docId);
      expect(to).not.toBeNull();
      const url = new URL(to!, 'http://localhost');
      expect(url.pathname).toBe(path);
      // Exact round-trip: the isolating term reaches the list unmodified.
      expect(url.searchParams.get('search')).toBe(docId);
    });
  }

  it('production_order keeps the record-detail route with the exact doc id', () => {
    expect(movementReferenceTo('production_order', 'abc123')).toBe('/production/orders/abc123');
  });
});
