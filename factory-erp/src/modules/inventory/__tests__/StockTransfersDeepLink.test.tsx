import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import StockTransfersPage from '../pages/StockTransfersPage';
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

vi.mock('../../../hooks/useGeneralSettings', () => ({
  useDefaultWarehouseId: () => undefined,
  useExpiryAlertDays: () => 30,
  DEFAULT_EXPIRY_ALERT_DAYS: 30,
}));

vi.mock('../../../hooks/useCurrencySymbol', () => ({
  useFormatCurrency: () => (n: number) => `${n}`,
  useCurrencySymbol: () => 'ر.س',
}));

vi.mock('../../../hooks/useReferenceData', () => ({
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

vi.mock('../hooks/useInventory', () => {
  const mutation = () => ({ mutateAsync: async () => {}, isPending: false });
  const deepTransfer = {
    id: 'tr-doc-deep',
    transferNumber: 'TRF-DEEP-1',
    status: 'completed',
    sourceWarehouseId: 'wh-1',
    destinationWarehouseId: 'wh-2',
    items: [{ productId: 'p-1', productName: 'صنف ١', quantity: 3 }],
    notes: '',
    createdBy: 'user-1',
  };
  const otherTransfer = {
    id: 'tr-doc-other',
    transferNumber: 'TRF-000099',
    status: 'completed',
    sourceWarehouseId: 'wh-1',
    destinationWarehouseId: 'wh-2',
    items: [{ productId: 'p-1', productName: 'صنف ١', quantity: 1 }],
    notes: '',
    createdBy: 'user-1',
  };
  const listStub = {
    data: { data: [otherTransfer], lastCursor: null, hasMore: false },
    isLoading: false,
    error: null,
    refetch: () => {},
  };
  return {
    useTransferList: () => listStub,
    // Exact-id lookup: resolves only the deep-linked doc id (display only).
    useTransferById: (id: string | null) => ({ data: id === 'tr-doc-deep' ? deepTransfer : null }),
    useCreateTransfer: mutation,
    useApproveTransfer: mutation,
    useCompleteTransfer: mutation,
    useCancelTransfer: mutation,
    // C-14 on-hand context for the selected product + source warehouse.
    useStockLevel: () => ({ data: null, isLoading: false }),
  };
});

vi.mock('../../../hooks/useProducts', () => ({
  useProductList: () => ({ data: { data: [] } }),
}));

vi.mock('../../../hooks/useWarehouses', () => ({
  useWarehouseList: () => ({ data: { data: [] } }),
}));

vi.mock('../../../hooks/useUsers', () => ({
  useUserList: () => ({ data: { data: [] } }),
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
      <StockTransfersPage />
    </MemoryRouter>,
  );
}

describe('StockTransfersPage ?search= doc-id deep-link (display only)', () => {
  test('merges the exact-id hit first so the link isolates', () => {
    renderPage(['/inventory/transfers?search=tr-doc-deep']);
    // Prefill preserved.
    expect(screen.getByPlaceholderText('بحث في التحويلات...')).toHaveValue('tr-doc-deep');
    // The by-id hit surfaces first, ahead of the server-prefix page rows.
    const body = document.body.textContent ?? '';
    expect(body).toContain('TRF-DEEP-1');
    expect(body).toContain('TRF-000099');
    expect(body.indexOf('TRF-DEEP-1')).toBeLessThan(body.indexOf('TRF-000099'));
  });

  test('absent param keeps current behavior (no extra hit)', () => {
    renderPage(['/inventory/transfers']);
    expect(screen.getByPlaceholderText('بحث في التحويلات...')).toHaveValue('');
    const body = document.body.textContent ?? '';
    expect(body).toContain('TRF-000099');
    expect(body).not.toContain('TRF-DEEP-1');
  });
});
