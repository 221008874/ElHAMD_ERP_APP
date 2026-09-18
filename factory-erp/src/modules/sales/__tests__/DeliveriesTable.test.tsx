import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import DeliveriesPage from '../pages/DeliveriesPage';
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

const deliveries = vi.hoisted(() => [
  {
    id: 'd1',
    deliveryNumber: 'DLV-001',
    salesOrderId: 'so1',
    customerId: 'c1',
    items: [{ productId: 'p1', productName: 'صنف أ', quantity: 3, unit: 'قطعة', unitPrice: 10 }],
    status: 'pending',
    warehouseId: 'wh1',
    carrier: null,
    trackingNumber: null,
    createdAt: { toDate: () => new Date('2026-03-01') },
    shippedAt: null,
    deliveredBy: 'u1',
  },
]);

const orders = vi.hoisted(() => [
  {
    id: 'so1',
    soNumber: 'SO-001',
    items: [{ productId: 'p1', productName: 'صنف أ', quantity: 5, unit: 'قطعة', unitPrice: 10 }],
  },
]);

vi.mock('../hooks/useSales', () => {
  const mutation = () => ({ mutateAsync: async () => {}, isPending: false });
  return {
    useSalesDeliveries: () => ({ data: deliveries, isLoading: false }),
    useSalesOrders: () => ({ data: orders }),
    useCompleteDelivery: mutation,
    useShipDelivery: mutation,
    useCreateSalesReturn: mutation,
    usePostSalesReturn: mutation,
    useSalesReturns: () => ({ data: [] }),
  };
});

vi.mock('../../../hooks/useReferenceData', () => ({
  useReferenceData: () => ({
    customerName: (id: string) => `عميل-${id}`,
    warehouseName: (id: string) => `مخزن-${id}`,
  }),
}));

vi.mock('../../../hooks/useUsers', () => ({
  useUserList: () => ({ data: { data: [] } }),
}));

vi.mock('../../../hooks/usePostingGate', () => ({
  usePostingGate: () => ({ loading: false, blocked: false, issues: [] }),
}));

vi.mock('../../quality/hooks/useQuality', () => ({
  useOpenNcrsForProducts: () => ({ data: [] }),
}));

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  cleanup();
});

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/sales/deliveries']}>
      <DeliveriesPage />
    </MemoryRouter>,
  );
}

describe('DeliveriesPage DataTable migration', () => {
  test('renders rows with links and actions', () => {
    renderPage();
    expect(screen.getByText('DLV-001')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'SO-001' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'شحن' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'إتمام' })).toBeInTheDocument();
  });

  test('sortable header toggles aria-sort', () => {
    renderPage();
    const sortButton = screen.getByRole('button', { name: /رقم التوصيل/ });
    const th = sortButton.closest('th')!;
    expect(th).toHaveAttribute('aria-sort', 'none');
    fireEvent.click(sortButton);
    expect(th).toHaveAttribute('aria-sort', 'ascending');
  });

  test('pagination reports the real total', () => {
    renderPage();
    expect(screen.getByText(/من 1/)).toBeInTheDocument();
  });
});
