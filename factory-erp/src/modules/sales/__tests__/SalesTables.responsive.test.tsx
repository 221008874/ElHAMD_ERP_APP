/**
 * Sales-page responsive column ladder, numeric cells and bidi separators.
 *
 *  - E2 — the sales tables had 11–13 columns and hid NOTHING at any
 *    breakpoint, so at 320–1023px the actions column (the only interactive
 *    control on a row) was pushed off-screen and every row became read-only.
 *  - D21 — money/date/quantity columns had no `tabular-nums` / `whitespace-nowrap`
 *    / `text-end`, so figures did not line up and long amounts wrapped mid-number.
 *  - C11 — `×` is bidi-NEUTRAL, so between an Arabic product name and a Latin
 *    numeral the separator migrated to the wrong side.
 *  - C8 — `ml-auto` is a PHYSICAL margin: in RTL it is the right edge, so the
 *    per-line delete button landed on the same edge as the first field.
 *
 * jsdom does no layout, so these assert the classes and DOM structure.
 */
import { render, screen, cleanup, within, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, test, beforeEach, afterEach, vi } from 'vitest';
import '@testing-library/jest-dom';

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ user: { id: 'u1' }, hasPermission: () => true }),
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

const quotations = vi.hoisted(() => [
  {
    id: 'q1',
    quoteNumber: 'Q-001',
    customerId: 'c1',
    items: [{ productId: 'p1', productName: 'صنف أ', quantity: 2, unit: 'قطعة', unitPrice: 100 }],
    subtotal: 200,
    discountTotal: 0,
    tax: 0,
    total: 200,
    status: 'approved',
    validUntil: { toDate: () => new Date('2099-01-01') },
  },
]);

const deliveries = vi.hoisted(() => [
  {
    id: 'd1',
    deliveryNumber: 'DLV-001',
    salesOrderId: 'so1',
    customerId: 'c1',
    items: [{ productId: 'p1', productName: 'صنف أ', quantity: 3, unit: 'قطعة', unitPrice: 10 }],
    status: 'pending',
    warehouseId: 'wh1',
    carrier: 'SMSA',
    trackingNumber: 'TRK-9',
    createdAt: { toDate: () => new Date('2026-03-01') },
    shippedAt: null,
    deliveredBy: 'u1',
  },
]);

const orders = vi.hoisted(() => [
  {
    id: 'so1',
    soNumber: 'SO-001',
    customerId: 'c1',
    items: [{ productId: 'p1', productName: 'صنف أ', quantity: 5, unit: 'قطعة', unitPrice: 10 }],
    total: 50,
    status: 'pending',
    createdAt: { toDate: () => new Date('2026-03-01') },
    deliveryDate: null,
    orderedBy: 'u1',
  },
]);

vi.mock('../hooks/useSales', () => {
  const mutation = () => ({ mutateAsync: async () => {}, isPending: false });
  return {
    useSalesQuotations: () => ({ data: quotations, isLoading: false }),
    useSalesOrders: () => ({ data: orders }),
    useSalesDeliveries: () => ({ data: deliveries, isLoading: false }),
    useSalesCustomers: () => ({ data: [{ id: 'c1', code: 'C-1', name: 'عميل', isActive: true }] }),
    useCreateQuotation: mutation,
    useUpdateQuotation: mutation,
    useApproveQuotation: mutation,
    useConvertToOrder: mutation,
    useConfirmSalesOrder: mutation,
    useCancelSalesOrder: mutation,
    useCreateDelivery: mutation,
    useShortCloseSalesOrder: mutation,
    useCompleteDelivery: mutation,
    useShipDelivery: mutation,
    useCreateSalesReturn: mutation,
    usePostSalesReturn: mutation,
    useCancelSalesReturn: mutation,
    useSalesReturns: () => ({ data: [] }),
    useCustomerExposure: () => ({ data: undefined }),
  };
});

vi.mock('../../../hooks/useProducts', () => ({
  useProductList: () => ({ data: { data: [{ id: 'p1', code: 'P-1', name: 'صنف أ', unit: 'قطعة', unitPrice: 100, isActive: true }] } }),
}));

vi.mock('../../inventory/hooks/useInventory', () => ({
  useStockLevelList: () => ({ data: { data: [] } }),
}));

vi.mock('../hooks/usePriceLists', () => ({
  usePriceLists: () => ({ data: [{ id: 'price-1', customerId: 'c1', productId: 'p1', unitPrice: 90, isActive: true }] }),
}));

vi.mock('../../../hooks/useReferenceData', () => ({
  useReferenceData: () => ({
    customerName: (id: string) => `عميل-${id}`,
    warehouseName: (id: string) => `مخزن-${id}`,
    warehousesMap: new Map(),
  }),
  useWarehousesMap: () => (new Map()),
}));

vi.mock('../../../hooks/useCostCenters', () => ({
  useCostCenterList: () => ({ data: { data: [] } }),
}));

vi.mock('../../../hooks/useUsers', () => ({
  useUserList: () => ({ data: { data: [] } }),
}));

vi.mock('../../../hooks/usePostingGate', () => ({
  usePostingGate: () => ({ loading: false, blocked: false, issues: [], retryPeriodCheck: vi.fn() }),
}));

vi.mock('../../quality/hooks/useQuality', () => ({
  useOpenNcrsForProducts: () => ({ data: [] }),
}));

vi.mock('../../../hooks/useSelectedReferences', () => ({
  useSelectedReferences: () => [],
}));

vi.mock('../../../services/CostCenterService', () => ({ costCenterService: {} }));

vi.mock('../../../hooks/useCurrencySymbol', () => ({
  useFormatCurrency: () => (v: number) => `${v}`,
  useCurrencySymbol: () => 'ج.م',
}));

vi.mock('../../../services/SalesService', () => ({
  computeQuotationTotals: () => ({ subtotal: 0, discountTotal: 0, tax: 0, total: 0 }),
  normalizeSalesLineForQuantity: (it: unknown) => it,
}));

import QuotationsPage from '../pages/QuotationsPage';
import DeliveriesPage from '../pages/DeliveriesPage';

beforeEach(() => cleanup());
afterEach(() => cleanup());

function header(label: string): HTMLElement {
  const th = screen.getAllByRole('columnheader').find(
    (el) => el.textContent?.trim().startsWith(label),
  );
  if (!th) throw new Error(`no column header starting with "${label}"`);
  return th;
}

function renderQuotations() {
  return render(
    <MemoryRouter initialEntries={['/sales/quotations']}>
      <QuotationsPage />
    </MemoryRouter>,
  );
}

function renderDeliveries() {
  return render(
    <MemoryRouter initialEntries={['/sales/deliveries']}>
      <DeliveriesPage />
    </MemoryRouter>,
  );
}

describe('QuotationsPage table', () => {
  test('hides the secondary columns below their breakpoints and keeps identity + actions', () => {
    renderQuotations();
    expect(screen.getByText('Q-001')).toBeInTheDocument();

    // Always visible: the document number is the row's identity.
    expect(header('رقم العرض').className).not.toContain('hidden');
    expect(header('العميل').className).not.toContain('hidden');
    expect(header('الحالة').className).not.toContain('hidden');

    expect(header('الصنف').className).toContain('hidden lg:table-cell');
    expect(header('صالح حتى').className).toContain('hidden md:table-cell');
    expect(header('أمر البيع').className).toContain('hidden xl:table-cell');
  });

  test('aligns the money column (D21)', () => {
    renderQuotations();
    const cls = header('الإجمالي').className;
    expect(cls).toContain('text-end');
    expect(cls).toContain('tabular-nums');
    expect(cls).toContain('whitespace-nowrap');
  });

  test('isolates the × separator from the Arabic name and the numeral (C11)', () => {
    renderQuotations();
    const line = screen.getByTitle(/صنف أ/);
    const separator = line.querySelector('[aria-hidden="true"]');
    expect(separator).not.toBeNull();
    expect(separator!.textContent).toContain('×');
    // The figure itself is an isolated LTR run.
    expect(line.querySelector('bdi')).not.toBeNull();
  });
});

describe('DeliveriesPage table', () => {
  test('applies the same ladder so the actions column stays reachable', () => {
    renderDeliveries();
    expect(screen.getByText('DLV-001')).toBeInTheDocument();

    expect(header('رقم التوصيل').className).not.toContain('hidden');
    expect(header('الحالة').className).not.toContain('hidden');
    expect(header('إجراءات').className).not.toContain('hidden');

    expect(header('الأصناف').className).toContain('hidden lg:table-cell');
    expect(header('تاريخ الشحن').className).toContain('hidden lg:table-cell');
    expect(header('الناقل').className).toContain('hidden xl:table-cell');
    expect(header('مسلّم/متبقي').className).toContain('hidden xl:table-cell');
  });

  test('keeps the date columns on one line', () => {
    renderDeliveries();
    expect(header('تاريخ الإنشاء').className).toContain('whitespace-nowrap');
  });

  test('gives every row action a 44px hit area and a keyboard focus ring', () => {
    renderDeliveries();
    for (const label of ['طباعة', 'شحن', 'إتمام']) {
      const button = screen.getByRole('button', { name: label });
      expect(button.className).toContain('min-h-[44px]');
      expect(button.className).toContain('focus-visible:ring-2');
      expect(button.className).toContain('whitespace-nowrap');
    }
    // The navigation links share the treatment.
    const pickList = screen.getByRole('link', { name: 'قائمة الالتقاط' });
    expect(pickList.className).toContain('min-h-[44px]');
    expect(pickList.className).toContain('focus-visible:ring-2');

    // …and the row they live in can reflow.
    expect(screen.getByRole('button', { name: 'طباعة' }).parentElement!.className).toContain('flex-wrap');
  });
});

describe('QuotationsPage line editor', () => {
  test('uses a logical inline margin for the delete button (C8)', () => {
    const { container } = renderQuotations();
    expect(container.querySelector('.ml-auto')).toBeNull();

    // Open the create dialog so the per-line editor is actually mounted.
    fireEvent.click(screen.getByRole('button', { name: 'عرض سعر جديد' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'حذف السطر 1' })).toBeInTheDocument();
    // `ml-auto` is the RIGHT edge in RTL, so it put the delete button on the
    // same edge as the first field. `ms-auto` is the inline end in both.
    // The dialog is PORTALLED to `document.body`, so it is outside `container`.
    expect(document.querySelector('.ml-auto')).toBeNull();
    expect(document.querySelector('.ms-auto')).not.toBeNull();

    // The product picker may shrink, and the row reflows instead of overflowing.
    const lineRow = within(dialog).getByRole('button', { name: 'حذف السطر 1' }).parentElement!;
    expect(lineRow.className).toContain('flex-wrap');
    expect(within(lineRow).getByRole('button', { name: 'المنتج' }).parentElement!.className).toContain('min-w-0');
  });

  test('keeps the per-line numeric grid responsive', () => {
    renderQuotations();
    fireEvent.click(screen.getByRole('button', { name: 'عرض سعر جديد' }));
    const dialog = screen.getByRole('dialog');
    const grid = within(dialog).getByLabelText('الكمية').closest('div.grid')!;
    expect(grid.className).toContain('grid-cols-2');
    expect(grid.className).toContain('sm:grid-cols-4');
  });
});

describe('QuotationsPage formatting', () => {
  test('never renders a locale-less number or date (C15)', () => {
    const { container } = renderQuotations();
    // `fmtNum` / `arDate` pin `ar-EG`; a bare `toLocaleString()` would follow
    // the browser and could render Arabic-Indic digits beside Latin ones.
    expect(container.innerHTML).not.toContain('toLocaleString');
  });

  test('keeps the add line-item button reachable and focusable', () => {
    renderQuotations();
    const add = screen.getByRole('button', { name: 'عرض سعر جديد' });
    expect(add.className).toContain('whitespace-nowrap');
    expect(add.className).toContain('focus-visible:ring-2');
    expect(within(add).queryByRole('button')).toBeNull();
  });
});
