import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import PurchaseOrdersPage from '../pages/PurchaseOrdersPage';
import { describe, test, beforeEach, afterEach, vi } from 'vitest';
import '@testing-library/jest-dom';

// Firebase-free: cut every service/hook chain at the module boundary.
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ user: null, hasPermission: () => true }),
}));

vi.mock('firebase/firestore', () => ({}));
vi.mock('../../../lib/firebase', () => ({
  auth: {},
  db: {},
}));

vi.mock('../../../components/feedback/toast/Toast', () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

vi.mock('../../../hooks/useCurrencySymbol', () => ({
  useFormatCurrency: () => (n: number) => `${n}`,
  useCurrencySymbol: () => 'ر.س',
}));

vi.mock('../hooks/useProcurement', () => {
  const mutation = () => ({ mutateAsync: async () => {}, isPending: false });
  const deepPO = {
    id: 'po-doc-deep',
    poNumber: 'PO-DEEP-1',
    supplierId: 's-1',
    items: [],
    subtotal: 0,
    tax: 0,
    total: 100,
    status: 'sent',
  };
  const otherPO = {
    id: 'po-doc-other',
    poNumber: 'PO-000099',
    supplierId: 's-2',
    items: [],
    subtotal: 0,
    tax: 0,
    total: 50,
    status: 'draft',
  };
  const listStub = {
    data: { data: [otherPO], lastCursor: null, hasMore: false },
    isLoading: false,
    error: null,
    refetch: () => {},
  };
  return {
    useRequisitionList: () => ({ data: { data: [] } }),
    usePurchaseOrderList: () => listStub,
    // Exact-id lookup: resolves only the deep-linked doc id (display only).
    usePurchaseOrderById: (id: string | null) => ({ data: id === 'po-doc-deep' ? deepPO : null }),
    useCreatePurchaseOrder: mutation,
    useApprovePurchaseOrder: mutation,
    useSendPurchaseOrder: mutation,
    useCancelPurchaseOrder: mutation,
    useGoodsReceiptList: () => ({ data: { data: [] } }),
  };
});

vi.mock('../../../hooks/useSuppliers', () => ({
  useSupplierList: () => ({ data: { data: [] } }),
}));

vi.mock('../../../hooks/useProducts', () => ({
  useProductList: () => ({ data: { data: [] } }),
}));

vi.mock('../../../hooks/useReferenceData', () => ({
  useWarehousesMap: () => new Map(),
  // OperationDocument resolves party names through the shared reference data.
  useReferenceData: () => ({
    customersMap: new Map(),
    suppliersMap: new Map(),
    warehousesMap: new Map(),
    productsMap: new Map(),
    customerName: (id: string) => id,
    supplierName: (id: string) => id,
    warehouseName: (id: string) => id,
    productName: (id: string) => id,
  }),
}));

vi.mock('../../../hooks/useCostCenters', () => ({
  useCostCenterList: () => ({ data: { data: [] } }),
}));

vi.mock('../../accounting/hooks/useInvoices', () => ({
  useInvoices: () => ({ data: [] }),
}));

vi.mock('../components/PurchaseOrderForm', () => ({
  PurchaseOrderForm: () => null,
}));

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  cleanup();
});

function renderPage(initialEntries: string[]) {
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <PurchaseOrdersPage />
    </MemoryRouter>,
  );
}

describe('PurchaseOrdersPage ?search= doc-id deep-link (display only)', () => {
  test('merges the exact-id hit first so the link isolates', () => {
    renderPage(['/procurement/purchase-orders?search=po-doc-deep']);
    // Prefill preserved (the redesigned search field carries the page's own
    // descriptive placeholder; the deep-link prefill behavior is unchanged).
    expect(screen.getByPlaceholderText('بحث برقم PO أو اسم المورد...')).toHaveValue('po-doc-deep');
    // The by-id hit surfaces first, ahead of the server-prefix page rows.
    const body = document.body.textContent ?? '';
    expect(body).toContain('PO-DEEP-1');
    expect(body).toContain('PO-000099');
    expect(body.indexOf('PO-DEEP-1')).toBeLessThan(body.indexOf('PO-000099'));
  });

  test('absent param keeps current behavior (no extra hit)', () => {
    renderPage(['/procurement/purchase-orders']);
    expect(screen.getByPlaceholderText('بحث برقم PO أو اسم المورد...')).toHaveValue('');
    const body = document.body.textContent ?? '';
    expect(body).toContain('PO-000099');
    expect(body).not.toContain('PO-DEEP-1');
  });
});
