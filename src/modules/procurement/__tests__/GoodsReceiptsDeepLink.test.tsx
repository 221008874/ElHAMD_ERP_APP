import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import GoodsReceiptsPage from '../pages/GoodsReceiptsPage';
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

vi.mock('../../../hooks/usePostingGate', () => ({
  usePostingGate: () => ({ loading: false, blocked: false, issues: [] }),
}));

vi.mock('../../../services/InvoiceService', () => ({
  invoiceService: { getInvoicesByGoodsReceipt: async () => [] },
}));

vi.mock('../hooks/useProcurement', () => {
  const mutation = () => ({ mutateAsync: async () => {}, isPending: false });
  const deepGR = {
    id: 'gr-doc-deep',
    grNumber: 'GR-DEEP-1',
    purchaseOrderId: 'po-x',
    warehouseId: 'w-1',
    status: 'posted',
    items: [
      { productId: 'p-1', productName: 'صنف ١', productCode: 'P-001', quantity: 5, unit: 'كجم', unitPrice: 10 },
    ],
  };
  const otherGR = {
    id: 'gr-doc-other',
    grNumber: 'GR-000099',
    purchaseOrderId: 'po-x',
    warehouseId: 'w-1',
    status: 'draft',
    items: [
      { productId: 'p-1', productName: 'صنف ١', productCode: 'P-001', quantity: 2, unit: 'كجم', unitPrice: 10 },
    ],
  };
  const listStub = {
    data: { data: [otherGR], lastCursor: null, hasMore: false },
    isLoading: false,
    error: null,
    refetch: () => {},
  };
  return {
    useGoodsReceiptList: () => listStub,
    // Exact-id lookup: resolves only the deep-linked doc id (display only).
    useGoodsReceiptById: (id: string | null) => ({
      data: id === 'gr-doc-deep' ? deepGR : null,
      isLoading: false,
    }),
    usePurchaseOrderById: () => ({ data: null, isLoading: false }),
    usePurchaseOrderList: () => ({ data: { data: [] } }),
    useCreateGoodsReceipt: mutation,
    usePostGoodsReceipt: mutation,
    useCancelGoodsReceipt: mutation,
    useCreatePurchaseReturn: mutation,
    usePostPurchaseReturn: mutation,
  };
});

vi.mock('../../quality/hooks/useQuality', () => ({
  useOpenNcrsForGr: () => ({ data: [], isLoading: false }),
}));

vi.mock('../../../hooks/useWarehouses', () => ({
  useWarehouseList: () => ({ data: { data: [] } }),
}));

vi.mock('../../../hooks/useProducts', () => ({
  useProductList: () => ({ data: { data: [] } }),
}));

vi.mock('../../../hooks/useSuppliers', () => ({
  useSupplierList: () => ({ data: { data: [] } }),
}));

vi.mock('../../../hooks/useUsers', () => ({
  useUserList: () => ({ data: { data: [] } }),
}));

vi.mock('../../../hooks/useCostCenters', () => ({
  useCostCenterList: () => ({ data: { data: [] } }),
}));

vi.mock('../../inventory/hooks/useInventory', () => {
  const mutation = () => ({ mutateAsync: async () => {}, isPending: false });
  return {
    useWarehouseBinList: () => ({ data: { data: [] } }),
    usePutawayGoodsReceiptItem: mutation,
  };
});

vi.mock('../components/GoodsReceiptForm', () => ({
  GoodsReceiptForm: () => null,
}));

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  cleanup();
});

function renderPage(initialEntries: string[]) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={initialEntries}>
        <GoodsReceiptsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('GoodsReceiptsPage ?search= doc-id deep-link (display only)', () => {
  test('merges the exact-id hit first so the link isolates', () => {
    renderPage(['/procurement/goods-receipts?search=gr-doc-deep']);
    // Prefill preserved.
    expect(screen.getByPlaceholderText('بحث برقم الاستلام أو أمر الشراء...')).toHaveValue('gr-doc-deep');
    // The by-id hit surfaces first, ahead of the server-prefix page rows.
    const body = document.body.textContent ?? '';
    expect(body).toContain('GR-DEEP-1');
    expect(body).toContain('GR-000099');
    expect(body.indexOf('GR-DEEP-1')).toBeLessThan(body.indexOf('GR-000099'));
  });

  test('absent param keeps current behavior (no extra hit)', () => {
    renderPage(['/procurement/goods-receipts']);
    expect(screen.getByPlaceholderText('بحث برقم الاستلام أو أمر الشراء...')).toHaveValue('');
    const body = document.body.textContent ?? '';
    expect(body).toContain('GR-000099');
    expect(body).not.toContain('GR-DEEP-1');
  });
});
