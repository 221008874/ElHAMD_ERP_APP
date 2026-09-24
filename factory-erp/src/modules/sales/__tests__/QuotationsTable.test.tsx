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
    status: 'draft',
    validUntil: { toDate: () => new Date('2027-01-01') },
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
    status: 'draft',
    validUntil: { toDate: () => new Date('2020-01-01') },
  },
]);

vi.mock('../hooks/useSales', () => {
  const mutation = () => ({ mutateAsync: async () => {}, isPending: false });
  return {
    useSalesQuotations: () => ({ data: quotations, isLoading: false }),
    useSalesOrders: () => ({ data: [] }),
    useSalesCustomers: () => ({ data: [] }),
    useCreateQuotation: mutation,
    useConvertToOrder: mutation,
  };
});

vi.mock('../../../hooks/useProducts', () => ({
  useProductList: () => ({ data: { data: [] } }),
}));

vi.mock('../../inventory/hooks/useInventory', () => ({
  useStockLevelList: () => ({ data: { data: [] } }),
}));

vi.mock('../hooks/usePriceLists', () => ({
  usePriceLists: () => ({ data: [] }),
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
  test('renders rows with validity badges and convert action', () => {
    renderPage();
    expect(screen.getByText('Q-001')).toBeInTheDocument();
    expect(screen.getByText('Q-002')).toBeInTheDocument();
    expect(screen.getByText('منتهية الصلاحية')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'تحويل لأمر' })).toHaveLength(2);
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
    expect(screen.getByText(/من 2/)).toBeInTheDocument();
  });
});
