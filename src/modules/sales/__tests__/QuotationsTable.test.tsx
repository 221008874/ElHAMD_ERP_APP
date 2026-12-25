import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import QuotationsPage from '../pages/QuotationsPage';
import { describe, test, beforeEach, afterEach, vi } from 'vitest';
import '@testing-library/jest-dom';

// Firebase-free: cut every service/hook chain at the module boundary.
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ hasPermission: () => true }),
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
  {
    id: 'q2',
    quoteNumber: 'Q-002',
    customerId: 'c1',
    items: [],
    subtotal: 0,
    discountTotal: 0,
    tax: 0,
    total: 0,
    status: 'approved',
    validUntil: { toDate: () => new Date('2020-01-01') },
  },
  {
    id: 'q3',
    quoteNumber: 'Q-003',
    customerId: 'c1',
    items: [{ productId: 'p1', productName: 'صنف أ', quantity: 1, unit: 'قطعة', unitPrice: 100 }],
    subtotal: 100,
    discountTotal: 0,
    tax: 0,
    total: 100,
    status: 'draft',
    validUntil: { toDate: () => new Date('2099-01-01') },
  },
]);

vi.mock('../hooks/useSales', () => {
  const mutation = () => ({ mutateAsync: async () => {}, isPending: false });
  return {
    useSalesQuotations: () => ({ data: quotations, isLoading: false }),
    useSalesOrders: () => ({ data: [] }),
    useSalesCustomers: () => ({ data: [{ id: 'c1', code: 'C-1', name: 'عميل', isActive: true }] }),
    useCreateQuotation: mutation,
    useUpdateQuotation: mutation,
    useApproveQuotation: mutation,
    useConvertToOrder: mutation,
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
  useReferenceData: () => ({ customerName: (id: string) => `عميل-${id}` }),
  useWarehousesMap: () => ({}),
}));

vi.mock('../../../hooks/useCostCenters', () => ({
  useCostCenterList: () => ({ data: { data: [] } }),
}));

vi.mock('../../../hooks/useCurrencySymbol', () => ({
  useFormatCurrency: () => (v: number) => `${v}`,
  useCurrencySymbol: () => 'ج.م',
}));

vi.mock('../../../services/SalesService', () => ({
  computeQuotationTotals: () => ({ subtotal: 0, discountTotal: 0, tax: 0, total: 0 }),
}));

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  cleanup();
});

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/sales/quotations']}>
      <QuotationsPage />
    </MemoryRouter>,
  );
}

describe('QuotationsPage DataTable migration', () => {
  test('renders approval, expiry, and conversion safeguards', () => {
    renderPage();
    expect(screen.getByText('Q-001')).toBeInTheDocument();
    expect(screen.getByText('Q-002')).toBeInTheDocument();
    expect(screen.getByText('Q-003')).toBeInTheDocument();
    expect(screen.getByText('منتهية الصلاحية')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'تحويل لأمر' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'اعتماد' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'تعديل' })).toHaveLength(1);
  });

  test('shows a required per-line price override when editing a draft', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'تعديل' }));
    expect(screen.getByText('سبب تجاوز سعر القائمة')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('مطلوب لحفظ السعر المختلف')).toBeInTheDocument();
  });

  test('sortable header toggles aria-sort', () => {
    renderPage();
    const sortButton = screen.getByRole('button', { name: /رقم العرض/ });
    const th = sortButton.closest('th')!;
    expect(th).toHaveAttribute('aria-sort', 'none');
    fireEvent.click(sortButton);
    expect(th).toHaveAttribute('aria-sort', 'ascending');
  });

  test('pagination reports the real total', () => {
    renderPage();
    expect(screen.getByText(/من 3/)).toBeInTheDocument();
  });
});
