/**
 * StocktakesPage — the three interaction defects found in the inventory UX
 * audit, pinned so they cannot regress:
 *
 *  1. the status badge was fed the ARABIC label, which missed both the variant
 *     and label maps in the shared StatusBadge, so every row rendered the grey
 *     `inactive` fallback with a ⚠ triangle (approved and cancelled looked
 *     identical, and a healthy row looked like a warning);
 *  2. 'إنشاء' with no warehouse selected was a SILENT no-op (`if (!id) return`)
 *     — dialog stayed open, no toast, no inline error;
 *  3. the count dialog accepted a PARTIAL submission even though the service
 *     requires every line, and its own copy claimed blanks would be skipped.
 *
 * Firebase-free: every service/hook chain is cut at the module boundary.
 */
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import StocktakesPage from '../pages/StocktakesPage';
import { describe, test, beforeEach, afterEach, vi } from 'vitest';
import '@testing-library/jest-dom';
import type { Stocktake } from '../../../types/firebase/stocktakes';
import { statusLabelsAr } from '../../../components/data-display/statusLabelsAr';

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ hasPermission: () => true, firebaseUser: { uid: 'u-1' } }),
}));

vi.mock('firebase/firestore', () => ({}));
vi.mock('../../../lib/firebase', () => ({ auth: {}, db: {} }));

vi.mock('../../../components/feedback/toast/Toast', () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

vi.mock('../../../hooks/useGeneralSettings', () => ({
  useDefaultWarehouseId: () => undefined,
  useExpiryAlertDays: () => 30,
  DEFAULT_EXPIRY_ALERT_DAYS: 30,
}));

vi.mock('../../../hooks/useReferenceData', () => ({
  useWarehousesMap: () => new Map([['w-1', { code: 'W-001', name: 'مستودع ١' }]]),
  useReferenceData: () => ({ productsMap: new Map(), warehousesMap: new Map() }),
}));

/** Counted take — the status whose badge previously degraded to grey. */
const countedTake = {
  id: 'st-1',
  takeNumber: 'STK-1',
  warehouseId: 'w-1',
  status: 'counted',
  lines: [
    { productId: 'p-1', productName: 'منتج ١', productCode: 'P-001', frozenQty: 5, countedQty: 5, variance: 0 },
    { productId: 'p-2', productName: 'منتج ٢', productCode: 'P-002', frozenQty: 3, countedQty: 4, variance: 1 },
  ],
  createdAt: undefined,
  createdBy: 'u-2',
} as unknown as Stocktake;

/** Frozen take — the only status whose counts are still editable. */
const frozenTake = {
  id: 'st-2',
  takeNumber: 'STK-2',
  warehouseId: 'w-1',
  status: 'frozen',
  lines: [
    { productId: 'p-1', productName: 'منتج ١', frozenQty: 5 },
    { productId: 'p-2', productName: 'منتج ٢', frozenQty: 3 },
  ],
  createdAt: undefined,
  createdBy: 'u-2',
} as unknown as Stocktake;

let listResult: {
  data: { data: Stocktake[]; lastCursor: unknown; hasMore: boolean };
  isLoading: boolean;
  error: Error | null;
  refetch: ReturnType<typeof vi.fn>;
};

const createMutate = vi.fn();
const recordMutate = vi.fn();

vi.mock('../hooks/useInventory', () => ({
  useStocktakeList: () => listResult,
  useCreateStocktake: () => ({ mutate: createMutate, isPending: false }),
  useFreezeStocktake: () => ({ mutate: vi.fn(), isPending: false }),
  useRecordStocktakeCounts: () => ({ mutate: recordMutate, isPending: false }),
  useApproveStocktake: () => ({ mutate: vi.fn(), isPending: false }),
  useCancelStocktake: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

function renderPage() {
  return render(
    <MemoryRouter>
      <StocktakesPage />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  listResult = {
    data: { data: [countedTake, frozenTake], lastCursor: null, hasMore: false },
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  };
});
afterEach(cleanup);

describe('StocktakesPage — status badge uses the shared vocabulary', () => {
  test('a counted row shows the shared Arabic label, not the grey fallback', () => {
    renderPage();
    // The exact label from the shared map proves the English enum reached
    // StatusBadge. Before the fix this text never appeared (the page passed the
    // Arabic label, which resolved to nothing).
    expect(screen.getAllByText(statusLabelsAr.counted).length).toBeGreaterThan(0);
  });

  test('the status filter uses the same shared labels as the badges', () => {
    renderPage();
    const filter = screen.getByLabelText('تصفية بالحالة');
    expect(within(filter).getByRole('option', { name: statusLabelsAr.counted })).toBeInTheDocument();
    expect(within(filter).getByRole('option', { name: statusLabelsAr.approved })).toBeInTheDocument();
  });
});

describe('StocktakesPage — create guard reports itself', () => {
  test('creating with no warehouse shows an inline error instead of doing nothing', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'جرد جديد' }));
    // The dialog is open; submit without choosing a warehouse.
    fireEvent.click(screen.getByRole('button', { name: /إنشاء/ }));
    expect(screen.getByRole('alert')).toHaveTextContent('اختر المستودع');
    expect(createMutate).not.toHaveBeenCalled();
  });
});

describe('StocktakesPage — the count dialog refuses a partial count', () => {
  test('submitting with an incomplete count shows an error and does not mutate', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'تسجيل عدّ' }));
    // Two lines, one filled in.
    const inputs = screen.getAllByLabelText(/العدّ الفعلي لـ/);
    expect(inputs).toHaveLength(2);
    fireEvent.change(inputs[0]!, { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: /حفظ/ }));
    expect(recordMutate).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('لم يكتمل العدّ');
  });

  test('submitting nothing at all is refused too', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'تسجيل عدّ' }));
    fireEvent.click(screen.getByRole('button', { name: /حفظ/ }));
    expect(recordMutate).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('أدخل الكمية الفعلية لكل الأصناف');
  });
});

describe('StocktakesPage — a failed list read is not reported as "no data"', () => {
  test('a query error surfaces the table error branch, not the empty state', () => {
    listResult = {
      data: { data: [], lastCursor: null, hasMore: false },
      isLoading: false,
      error: new Error('Missing or insufficient permissions'),
      refetch: vi.fn(),
    };
    renderPage();
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText(/لا توجد جلسات جرد بعد/)).not.toBeInTheDocument();
  });
});
