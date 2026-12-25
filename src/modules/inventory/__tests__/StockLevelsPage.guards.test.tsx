/**
 * StockLevelsPage — the interaction defects found in the inventory UX audit:
 *
 *  1. the status badge was fed ARABIC text, so 'نفذ'/'منخفض'/'متوفر' all missed
 *     the shared maps and rendered identically grey with a ⚠ triangle — the
 *     out-of-stock row was indistinguishable from the healthy one;
 *  2. clearing the minimum-stock field and saving wrote `0`, because
 *     `Number('')` is zero and the guard only rejected negatives;
 *  3. the dashboard's low-stock drill-down worked through ?lowStock=true, but the
 *     page seeded the toggle as local-only state, so every such link landed on
 *     the UNFILTERED list.
 *
 * Firebase-free: hooks are cut at the module boundary; the list hook records the
 * params it is called with so the deep-link fix is asserted directly.
 */
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import StockLevelsPage from '../pages/StockLevelsPage';
import { describe, test, beforeEach, afterEach, vi } from 'vitest';
import '@testing-library/jest-dom';
import type { StockLevel } from '../../../types/firebase/stock_levels';
import { statusLabelsAr } from '../../../components/data-display/statusLabelsAr';

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ hasPermission: () => true }),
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

const outOfStockLevel = {
  id: 'sl-1',
  productId: 'p-1',
  productName: 'منتج ١',
  productCode: 'P-001',
  warehouseId: 'w-1',
  quantity: 0,
  reservedQuantity: 0,
  availableQuantity: 0,
  minimumStockLevel: 10,
} as unknown as StockLevel;

let capturedParams: Record<string, unknown> = {};

vi.mock('../hooks/useInventory', () => ({
  useStockLevelList: (params: Record<string, unknown>) => {
    capturedParams = params;
    return {
      data: { data: [outOfStockLevel], lastCursor: null, hasMore: false },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    };
  },
  useUpdateStockMinimum: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

vi.mock('../../../hooks/useWarehouses', () => ({
  useWarehouseList: () => ({ data: { data: [{ id: 'w-1', code: 'W-001', name: 'مستودع ١' }] } }),
}));

vi.mock('../../assets/hooks/useAsset', () => ({
  useSparePartList: () => ({ data: [] }),
  useSparePartUsageList: () => ({ data: [] }),
}));

function renderPage(path = '/inventory/stock-levels') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <StockLevelsPage />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  capturedParams = {};
  vi.clearAllMocks();
});
afterEach(cleanup);

describe('StockLevelsPage — status vocabulary', () => {
  test('an out-of-stock row shows the shared label, not the grey fallback', () => {
    renderPage();
    expect(screen.getAllByText(statusLabelsAr.out_of_stock).length).toBeGreaterThan(0);
  });
});

describe('StockLevelsPage — the low-stock deep link is honoured', () => {
  test('?lowStock=true reaches the list query as lowStockOnly', () => {
    renderPage('/inventory/stock-levels?lowStock=true');
    expect(capturedParams.lowStockOnly).toBe(true);
  });

  test('without the param the filter stays off', () => {
    renderPage('/inventory/stock-levels');
    expect(capturedParams.lowStockOnly).toBe(false);
  });
});

describe('StockLevelsPage — the minimum dialog rejects an empty value', () => {
  test('clearing the field and saving shows an error instead of writing 0', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'تحديد الحد الأدنى' }));
    const input = screen.getByLabelText('الحد الأدنى') as HTMLInputElement;
    // It is prefilled from the row; empty it and submit.
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /حفظ/ }));
    expect(screen.getByRole('alert')).toHaveTextContent('أدخل قيمة الحد الأدنى');
  });
});
