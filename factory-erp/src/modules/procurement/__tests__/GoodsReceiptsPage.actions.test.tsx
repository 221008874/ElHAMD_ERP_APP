/**
 * Goods-receipt row actions must never be a dead end.
 *
 * Two real-runner findings are locked in here:
 *
 * 1. `ترحيل` opened a confirm dialog whose confirm button was permanently
 *    disabled (the posting gate had no open fiscal period covering today), with
 *    the reason only visible *inside* that dialog. The action now states the
 *    reason instead of opening an unusable screen.
 * 2. After cancelling a draft receipt the row kept offering `إلغاء`. The write
 *    is durable, so the action must be a function of status: a cancelled
 *    (or posted) receipt offers no cancel at all.
 */
import { render, screen, cleanup, within, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, test, beforeEach, afterEach, expect, vi } from 'vitest';
import '@testing-library/jest-dom';

const toast = vi.hoisted(() => vi.fn());
const postGateState = vi.hoisted(() => ({
  issues: [] as { code: string; message: string }[],
  loading: false,
}));
const cancelMutate = vi.hoisted(() => vi.fn(async () => {}));

const receipts = vi.hoisted(() => [
  {
    id: 'gr-draft',
    grNumber: 'GR-000001',
    purchaseOrderId: 'po-1',
    warehouseId: 'wh-1',
    receivedBy: 'u1',
    status: 'draft',
    items: [{ productId: 'p1', quantity: 2, unit: 'pcs', unitPrice: 5, totalPrice: 10 }],
    createdAt: { toDate: () => new Date('2026-03-01') },
  },
  {
    id: 'gr-cancelled',
    grNumber: 'GR-000002',
    purchaseOrderId: 'po-2',
    warehouseId: 'wh-1',
    receivedBy: 'u1',
    status: 'cancelled',
    items: [{ productId: 'p1', quantity: 1, unit: 'pcs', unitPrice: 5, totalPrice: 5 }],
    createdAt: { toDate: () => new Date('2026-03-02') },
  },
  {
    id: 'gr-posted',
    grNumber: 'GR-000003',
    purchaseOrderId: 'po-3',
    warehouseId: 'wh-1',
    receivedBy: 'u1',
    status: 'posted',
    items: [{ productId: 'p1', quantity: 1, unit: 'pcs', unitPrice: 5, totalPrice: 5 }],
    createdAt: { toDate: () => new Date('2026-03-03') },
  },
]);

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({
    user: { id: 'u1', email: 'u@test.com' },
    hasPermission: () => true,
  }),
}));

vi.mock('../../../hooks/usePostingGate', () => ({
  usePostingGate: () => ({
    issues: postGateState.issues,
    blocked: postGateState.issues.length > 0,
    loading: postGateState.loading,
  }),
}));

vi.mock('../../../components/feedback/toast/Toast', () => ({ useToast: () => ({ toast }) }));

const mutation = (fn?: unknown) => ({ mutateAsync: fn ?? (async () => ({})), isPending: false, isError: false, error: null });

vi.mock('../hooks/useProcurement', () => ({
  useGoodsReceiptList: () => ({ data: { data: receipts, hasMore: false }, isLoading: false, refetch: vi.fn() }),
  useGoodsReceiptById: () => ({ data: null }),
  useCreateGoodsReceipt: () => mutation(),
  usePostGoodsReceipt: () => mutation(),
  useCancelGoodsReceipt: () => mutation(cancelMutate),
  useCreatePurchaseReturn: () => mutation(),
  usePostPurchaseReturn: () => mutation(),
  usePurchaseOrderList: () => ({ data: { data: [] } }),
  usePurchaseOrderById: () => ({ data: null }),
}));

vi.mock('../../quality/hooks/useQuality', () => ({ useOpenNcrsForGr: () => ({ data: [] }) }));
vi.mock('../../../hooks/useWarehouses', () => ({ useWarehouseList: () => ({ data: { data: [] } }) }));
vi.mock('../../../hooks/useProducts', () => ({ useProductList: () => ({ data: { data: [] } }) }));
vi.mock('../../../hooks/useSuppliers', () => ({ useSupplierList: () => ({ data: { data: [] } }) }));
vi.mock('../../../hooks/useUsers', () => ({ useUserList: () => ({ data: { data: [] } }) }));
vi.mock('../../../hooks/useCostCenters', () => ({ useCostCenterList: () => ({ data: { data: [] } }) }));
vi.mock('../../inventory/hooks/useInventory', () => ({
  useWarehouseBinList: () => ({ data: { data: [] } }),
  usePutawayGoodsReceiptItem: () => mutation(),
}));
vi.mock('../../../services/InvoiceService', () => ({ invoiceService: { getByGoodsReceiptId: vi.fn(async () => []) } }));

const { default: GoodsReceiptsPage } = await import('../pages/GoodsReceiptsPage');

function rowFor(grNumber: string) {
  const cell = screen.getByText(grNumber).closest('tr');
  if (!cell) throw new Error(`row for ${grNumber} not rendered`);
  return cell as HTMLElement;
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/procurement/goods-receipts']}>
        <GoodsReceiptsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('GoodsReceiptsPage row actions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    postGateState.issues = [];
    postGateState.loading = false;
  });

  afterEach(cleanup);

  test('offers cancel only on a draft receipt', () => {
    renderPage();
    expect(within(rowFor('GR-000001')).getByRole('button', { name: 'إلغاء', exact: true })).toBeInTheDocument();
    expect(within(rowFor('GR-000002')).queryByRole('button', { name: 'إلغاء', exact: true })).toBeNull();
    expect(within(rowFor('GR-000003')).queryByRole('button', { name: 'إلغاء', exact: true })).toBeNull();
  });

  test('offers post only on a draft receipt', () => {
    renderPage();
    expect(within(rowFor('GR-000001')).getByRole('button', { name: 'ترحيل', exact: true })).toBeInTheDocument();
    expect(within(rowFor('GR-000002')).queryByRole('button', { name: 'ترحيل', exact: true })).toBeNull();
    expect(within(rowFor('GR-000003')).queryByRole('button', { name: 'ترحيل', exact: true })).toBeNull();
  });

  test('the post action is never a dead button: it states the gate reason instead', async () => {
    postGateState.issues = [{ code: 'no-open-period', message: 'لا توجد فترة محاسبية مفتوحة تغطي تاريخ العملية' }];
    renderPage();

    const postBtn = within(rowFor('GR-000001')).getByRole('button', { name: 'ترحيل', exact: true });
    // The reason is reachable without opening the (unusable) confirm dialog.
    expect(postBtn).toHaveAttribute('title', expect.stringContaining('فترة محاسبية مفتوحة'));

    await act(async () => {
      postBtn.click();
    });

    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'error',
        description: expect.stringContaining('فترة محاسبية مفتوحة'),
      }),
    );
    expect(screen.queryByText('ترحيل استلام البضائع')).toBeNull();
  });

  test('the post action opens the confirm dialog when the gate passes', async () => {
    renderPage();
    const postBtn = within(rowFor('GR-000001')).getByRole('button', { name: 'ترحيل', exact: true });
    expect(postBtn).not.toHaveAttribute('title');

    await act(async () => {
      postBtn.click();
    });

    expect(screen.getByText('ترحيل استلام البضائع')).toBeInTheDocument();
    expect(toast).not.toHaveBeenCalled();
  });
});
