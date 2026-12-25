/**
 * Goods-receipt row actions must never be a dead end.
 *
 * Two real-runner findings are locked in here:
 *
 * 1. `ترحيل` opened a confirm dialog whose confirm button was permanently
 *    disabled (the posting gate had no open fiscal period covering today), with
 *    the reason only visible *inside* that dialog. The action now states the
 *    reason on the menu item itself instead of opening an unusable screen.
 * 2. After cancelling a draft receipt the row kept offering `إلغاء`. The write
 *    is durable, so the action must be a function of status: a cancelled
 *    (or posted) receipt offers no cancel at all.
 *
 * B26 changed the SHAPE of the cell, not the behaviour: up to seven inline text
 * actions in one non-wrapping `flex gap-2` cell were ~330px wide — wider than a
 * 320px viewport — so the cell now renders the shared `ActionsMenu`. Every label
 * and every permission guard is preserved, so the assertions below open the menu
 * before looking for its items.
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
vi.mock('../../../services/InvoiceService', () => ({ invoiceService: { getInvoicesByGoodsReceipt: vi.fn(async () => []) } }));
vi.mock('../../../services/AccountingService', () => ({
  accountingSettingsService: { getSettings: vi.fn(async () => ({ currency: 'EGP' })) },
}));
vi.mock('../../../hooks/useGeneralSettings', () => ({ useDefaultWarehouseId: () => undefined }));
vi.mock('../components/GoodsReceiptForm', () => ({ GoodsReceiptForm: () => null }));
vi.mock('../../operations/components/OperationDocuments', () => ({ OperationDocument: () => null }));
vi.mock('../../../components/documents/DocumentChain', () => ({ DocumentChain: () => null }));

const { default: GoodsReceiptsPage } = await import('../pages/GoodsReceiptsPage');

function rowFor(grNumber: string) {
  const cell = screen.getByText(grNumber).closest('tr');
  if (!cell) throw new Error(`row for ${grNumber} not rendered`);
  return cell as HTMLElement;
}

/**
 * B26 collapsed the seven inline text buttons into the shared `ActionsMenu`,
 * so the items only exist after the row's trigger is activated — and because
 * the shared menu is PORTALLED to `document.body` (that is the fix: the old
 * inline row was clipped by the table's `overflow-x-auto`), the items are NOT
 * descendants of the `<tr>` and must be queried from the document, not with
 * `within(row)`.
 */
async function openRowMenu(grNumber: string) {
  const trigger = within(rowFor(grNumber)).getByRole('button', { name: 'الإجراءات' });
  await act(async () => {
    trigger.click();
  });
  return trigger;
}

/** Menu items currently rendered anywhere (the panel is portalled to body). */
function menuItems() {
  return screen.queryAllByRole('menuitem');
}

function menuItemNamed(name: string) {
  return screen.queryAllByRole('menuitem').find((el) => el.textContent?.trim() === name);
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

  test('offers cancel only on a draft receipt', async () => {
    renderPage();
    // GR-000001 is a draft, GR-000002 matched, GR-000003 posted.
    expect(menuItems()).toHaveLength(0);

    await openRowMenu('GR-000001');
    expect(menuItemNamed('إلغاء')).toBeDefined();
    await act(async () => {
      (within(rowFor('GR-000001')).getByRole('button', { name: 'الإجراءات' })).click();
    });

    await openRowMenu('GR-000002');
    expect(menuItemNamed('إلغاء')).toBeUndefined();

    await openRowMenu('GR-000003');
    expect(menuItemNamed('إلغاء')).toBeUndefined();
  });

  test('offers post only on a draft receipt', async () => {
    renderPage();

    await openRowMenu('GR-000001');
    expect(menuItemNamed('ترحيل')).toBeDefined();
    await act(async () => {
      (within(rowFor('GR-000001')).getByRole('button', { name: 'الإجراءات' })).click();
    });

    await openRowMenu('GR-000002');
    expect(menuItemNamed('ترحيل')).toBeUndefined();

    await openRowMenu('GR-000003');
    expect(menuItemNamed('ترحيل')).toBeUndefined();
  });

  test('the post action is never a dead button: it states the gate reason instead', async () => {
    postGateState.issues = [{ code: 'no-open-period', message: 'لا توجد فترة محاسبية مفتوحة تغطي تاريخ العملية' }];
    renderPage();

    await openRowMenu('GR-000001');
    const postItem = menuItemNamed('ترحيل')!;
    expect(postItem).toBeDefined();
    // The reason is reachable without opening the (unusable) confirm dialog.
    expect(postItem).toBeDisabled();
    expect(postItem).toHaveAttribute('title', expect.stringContaining('فترة محاسبية مفتوحة'));

    await act(async () => {
      postItem.click();
    });

    expect(screen.queryByText('ترحيل استلام البضائع')).toBeNull();
  });

  test('the post action opens the confirm dialog when the gate passes', async () => {
    renderPage();

    await openRowMenu('GR-000001');
    const postItem = menuItemNamed('ترحيل')!;
    expect(postItem).toBeDefined();
    expect(postItem).not.toBeDisabled();
    expect(postItem).not.toHaveAttribute('title');

    await act(async () => {
      postItem.click();
    });

    expect(screen.getByText('ترحيل استلام البضائع')).toBeInTheDocument();
    expect(toast).not.toHaveBeenCalled();
  });
});
