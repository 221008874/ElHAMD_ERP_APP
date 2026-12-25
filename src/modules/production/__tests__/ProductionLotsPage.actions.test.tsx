/**
 * التشغيلات (production lots) page behaviour.
 *
 * Covers the two things the page decides by itself:
 *  - lifecycle panels follow the MEMBERS' statuses, not `lot.orderCount`
 *    (which keeps cancelled members and used to hide both actions);
 *  - the issued-weight editor is per component and prefilled from the plan,
 *    instead of a free-text box that could invent a product id.
 */
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, test, beforeEach, afterEach, expect, vi } from 'vitest';
import '@testing-library/jest-dom';
import ProductionLotsPage from '../pages/ProductionLotsPage';

const hasPermission = vi.hoisted(() => vi.fn(() => true));

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ hasPermission }),
}));

const lots = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>> }));
const ordersByLot = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>> }));
const lotListCalls = vi.hoisted(() => [] as Array<Record<string, unknown>>);

vi.mock('../hooks/useProduction', () => {
  const mutation = () => ({ mutateAsync: vi.fn(async () => {}), isPending: false });
  return {
    useLotList: (params: Record<string, unknown>) => {
      lotListCalls.push(params);
      return { data: { data: lots.rows, hasMore: false }, isLoading: false, error: null, refetch: vi.fn() };
    },
    useOrdersByLot: () => ({ data: ordersByLot.rows, isLoading: false }),
    useCreateLot: mutation,
    useStartLot: mutation,
    useCompleteLot: mutation,
    useCancelLot: mutation,
    useUpdateLotWeights: mutation,
  };
});

const timestamp = { toDate: () => new Date('2026-09-01'), toMillis: () => 0 };

function lot(overrides: Record<string, unknown> = {}) {
  return {
    id: 'lot-1',
    lotNumber: 'PLOT-000001',
    name: 'تشغيلة اختبار',
    status: 'planned',
    plannedQuantities: [{ productId: 'p1', productName: 'كاكاو', unit: 'kg', quantity: 10 }],
    issuedQuantities: [],
    totalOrderQuantity: 5,
    orderCount: 1,
    productionOrderIds: ['o-1'],
    createdAt: timestamp,
    updatedAt: timestamp,
    ...overrides,
  };
}

function member(overrides: Record<string, unknown> = {}) {
  return {
    id: 'o-1',
    orderNumber: 'PO-1',
    productId: 'fg-1',
    bomId: 'bom-1',
    quantity: 5,
    producedQuantity: 0,
    status: 'cancelled',
    lotPlannedQuantities: [],
    createdAt: timestamp,
    updatedAt: timestamp,
    ...overrides,
  };
}

function renderPage() {
  render(
    <MemoryRouter initialEntries={['/production/lots']}>
      <ProductionLotsPage />
    </MemoryRouter>,
  );
}

function openDetails() {
  fireEvent.click(screen.getAllByRole('button', { name: 'التفاصيل' })[0]!);
}

beforeEach(() => {
  cleanup();
  hasPermission.mockReturnValue(true);
  lots.rows = [lot()];
  ordersByLot.rows = [member()];
  lotListCalls.length = 0;
});

afterEach(() => cleanup());

describe('ProductionLotsPage lifecycle actions', () => {
  test('a lot whose only member is cancelled still offers cancel (not a dead end)', () => {
    renderPage();
    openDetails();

    // `orderCount` is 1 because productionOrderIds keeps cancelled members, but
    // nothing active remains: the service allows cancelling, so the UI must too.
    expect(screen.getByRole('button', { name: 'إلغاء التشغيلة' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'إغلاق التشغيلة' })).not.toBeInTheDocument();
  });

  test('a finished member lets the lot be closed even if it never started', () => {
    lots.rows = [lot({ status: 'planned' })];
    ordersByLot.rows = [member({ status: 'completed', producedQuantity: 5 })];
    renderPage();
    openDetails();

    expect(screen.getByRole('button', { name: 'إغلاق التشغيلة' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'إلغاء التشغيلة' })).not.toBeInTheDocument();
  });

  test('an open member blocks both actions', () => {
    ordersByLot.rows = [member({ status: 'processing' })];
    renderPage();
    openDetails();

    expect(screen.queryByRole('button', { name: 'إغلاق التشغيلة' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'إلغاء التشغيلة' })).not.toBeInTheDocument();
  });
});

describe('ProductionLotsPage search', () => {
  test('the search field toggles the query between lot number and name', () => {
    renderPage();
    fireEvent.change(screen.getByLabelText('بحث برقم التشغيلة'), { target: { value: 'خلطة' } });
    expect(lotListCalls.at(-1)).toMatchObject({ search: 'خلطة', searchField: 'lotNumber' });

    fireEvent.change(screen.getByLabelText('حقل البحث'), { target: { value: 'name' } });
    expect(lotListCalls.at(-1)).toMatchObject({ search: 'خلطة', searchField: 'name' });
    expect(screen.getByLabelText('بحث باسم التشغيلة')).toBeInTheDocument();
  });
});

describe('ProductionLotsPage weight record', () => {
  test('the issued-weight editor is one input per planned component, prefilled', () => {
    renderPage();
    openDetails();

    const input = screen.getByLabelText('الوزن المصروف لـ كاكاو') as HTMLInputElement;
    expect(input.value).toBe('10');
    expect(input.type).toBe('number');
    // A numeric field, not the old free-text "الكمية | اسم الصنف" box.
    expect(screen.queryByLabelText('الأوزان الفعلية')).not.toBeInTheDocument();
  });

  test('the list flags a started lot whose issued weights differ from the plan', () => {
    lots.rows = [lot({
      status: 'in_progress',
      issuedQuantities: [{ productId: 'p1', productName: 'كاكاو', unit: 'kg', quantity: 12 }],
    })];
    ordersByLot.rows = [member({ status: 'completed', producedQuantity: 5 })];
    renderPage();

    expect(screen.getByText('فرق 1')).toBeInTheDocument();
  });
});
