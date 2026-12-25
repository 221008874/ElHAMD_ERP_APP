import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import SalesOrdersPage from '../pages/SalesOrdersPage';
import { describe, test, beforeEach, afterEach, vi } from 'vitest';
import '@testing-library/jest-dom';

// Firebase-free: cut every service/hook chain at the module boundary.
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({
    user: { id: 'u1', email: 'u@test.com' },
    hasPermission: () => true,
  }),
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

const orders = vi.hoisted(() => [
  {
    id: 'o1',
    soNumber: 'SO-001',
    customerId: 'c1',
    items: [{ productId: 'p1', productName: 'صنف أ', quantity: 2, unit: 'قطعة', unitPrice: 100 }],
    total: 200,
    discountTotal: 0,
    status: 'pending',
    warehouseId: 'wh1',
    createdAt: { toDate: () => new Date('2026-01-01') },
    deliveryDate: null,
    shortClosed: false,
    quotationId: null,
    orderedBy: 'u1',
  },
  {
    id: 'o2',
    soNumber: 'SO-002',
    customerId: 'c1',
    items: [{ productId: 'p1', productName: 'صنف أ', quantity: 1, unit: 'قطعة', unitPrice: 50 }],
    total: 50,
    discountTotal: 5,
    status: 'approved',
    warehouseId: 'wh1',
    createdAt: { toDate: () => new Date('2026-02-01') },
    deliveryDate: null,
    shortClosed: false,
    quotationId: null,
    orderedBy: 'u1',
  },
  {
    id: 'o3',
    soNumber: 'SO-003',
    customerId: 'c1',
    items: [{ productId: 'p1', productName: 'صنف أ', quantity: 4, unit: 'قطعة', unitPrice: 75 }],
    total: 300,
    discountTotal: 0,
    status: 'approved',
    warehouseId: 'wh1',
    createdAt: { toDate: () => new Date('2026-03-01') },
    deliveryDate: null,
    shortClosed: true,
    quotationId: null,
    orderedBy: 'u1',
  },
]);

vi.mock('../hooks/useSales', () => {
  const mutation = () => ({ mutateAsync: async () => {}, isPending: false });
  return {
    useSalesOrders: () => ({ data: orders, isLoading: false }),
    useSalesDeliveries: () => ({ data: [] }),
    useSalesQuotations: () => ({ data: [] }),
    useSalesCustomers: () => ({ data: [{ id: 'c1', creditLimit: 5000 }] }),
    useConfirmSalesOrder: mutation,
    useCancelSalesOrder: mutation,
    useCreateDelivery: mutation,
    useShortCloseSalesOrder: mutation,
    useCustomerExposure: () => ({ data: null }),
  };
});

vi.mock('../../../hooks/useReferenceData', () => ({
  useReferenceData: () => ({
    customerName: (id: string) => `عميل-${id}`,
    warehousesMap: new Map(),
    warehouseName: (id: string) => `مخزن-${id}`,
  }),
}));

vi.mock('../../../hooks/useCurrencySymbol', () => ({
  useFormatCurrency: () => (v: number) => `${v}`,
}));

// The page resolves actor uids to names for its exports; the real hook reads the
// users collection, which this suite has no client for.
vi.mock('../../../hooks/useUsers', () => ({
  useUsersMap: () => new Map([['u-1', 'مستخدم تجريبي']]),
  userNameOf: (map: Map<string, string>, uid?: string | null) => (uid ? map.get(uid) ?? uid : ''),
}));

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  cleanup();
});

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/sales/orders']}>
      <SalesOrdersPage />
    </MemoryRouter>,
  );
}

describe('SalesOrdersPage DataTable migration', () => {
  test('renders all rows with key cells and actions', () => {
    renderPage();
    expect(screen.getByText('SO-001')).toBeInTheDocument();
    expect(screen.getByText('SO-002')).toBeInTheDocument();
    expect(screen.getByText('مغلق مختصراً')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'تأكيد' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'إنشاء توصيل' })).toBeInTheDocument();
  });

  test('sortable header toggles aria-sort', () => {
    renderPage();
    const sortButton = screen.getByRole('button', { name: /رقم الأمر/ });
    const th = sortButton.closest('th')!;
    expect(th).toHaveAttribute('aria-sort', 'none');
    fireEvent.click(sortButton);
    expect(th).toHaveAttribute('aria-sort', 'ascending');
  });

  test('pagination reports the real total', () => {
    renderPage();
    expect(screen.getByText(/من 3/)).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'التنقل بين الصفحات' });
    expect(within(nav).getByRole('button', { name: 'الصفحة التالية' })).toBeDisabled();
  });
});
