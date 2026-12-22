import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import CustomerInvoicesPage from '../pages/CustomerInvoicesPage';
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

vi.mock('../../../services/CustomerInvoiceService', () => ({
  customerInvoiceService: { assertWithinCreditLimit: async () => {} },
}));

const invoices = vi.hoisted(() => [
  {
    id: 'ci1',
    invoiceNumber: 'CINV-001',
    customerId: 'c1',
    customerName: 'عميل أ',
    invoiceDate: { toDate: () => new Date('2026-01-05') },
    dueDate: { toDate: () => new Date('2026-02-05') },
    currency: 'SAR',
    subtotal: 1000,
    discountTotal: 0,
    taxTotal: 150,
    total: 1150,
    paidAmount: 0,
    balance: 1150,
    status: 'draft',
    postedEntryId: null,
    deliveryId: null,
    deliveryNumber: 'DLV-001',
    salesOrderId: null,
    salesOrderNumber: 'SO-001',
    lines: [],
    notes: null,
  },
  {
    id: 'ci2',
    invoiceNumber: 'CINV-002',
    customerId: 'c1',
    customerName: 'عميل أ',
    invoiceDate: { toDate: () => new Date('2026-01-10') },
    dueDate: { toDate: () => new Date('2026-02-10') },
    currency: 'SAR',
    subtotal: 500,
    discountTotal: 0,
    taxTotal: 75,
    total: 575,
    paidAmount: 575,
    balance: 0,
    status: 'paid',
    postedEntryId: 'je1',
    deliveryId: null,
    deliveryNumber: null,
    salesOrderId: null,
    salesOrderNumber: null,
    lines: [],
    notes: null,
  },
]);

vi.mock('../hooks/useCustomerInvoices', () => {
  const mutation = () => ({ mutateAsync: async () => {}, isPending: false });
  return {
    useCustomerInvoices: () => ({ data: { data: invoices, hasMore: false }, isLoading: false, error: null, refetch: () => {} }),
    useCreateCustomerInvoice: mutation,
    useUpdateCustomerInvoice: mutation,
    usePostCustomerInvoice: mutation,
    useCancelCustomerInvoice: mutation,
    useCustomers: () => [],
  };
});

vi.mock('../../../hooks/useProducts', () => ({
  useProductList: () => ({ data: { data: [] } }),
}));

vi.mock('../../sales/hooks/useSales', () => ({
  useSalesDeliveries: () => ({ data: [] }),
}));

vi.mock('../../../hooks/useCurrencySymbol', () => ({
  useFormatCurrency: () => (v: number) => `${v}`,
  useCurrencySymbol: () => 'ر.س',
}));

vi.mock('../../../hooks/useCostCenters', () => ({
  useCostCenterList: () => ({ data: { data: [] } }),
}));

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  cleanup();
});

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter initialEntries={['/accounting/customer-invoices']}>
      <QueryClientProvider client={client}>
        <CustomerInvoicesPage />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe('CustomerInvoicesPage DataTable migration', () => {
  test('renders rows with delivery link and actions', () => {
    renderPage();
    expect(screen.getByText('CINV-001')).toBeInTheDocument();
    expect(screen.getByText('CINV-002')).toBeInTheDocument();
    // C13: the delivery number is now inside its own `dir="ltr"` isolate, so the
    // cell holds two elements and the old single-node exact-text match no
    // longer applies. Asserted on the composed CELL text instead — a strictly
    // stronger check, since it proves the label and the number are still
    // rendered together.
    const deliveryCell = screen.getByText('DLV-001').closest('td');
    expect(deliveryCell?.textContent).toContain('توصيلة: DLV-001');
    expect(screen.getByRole('button', { name: 'تعديل' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'ترحيل' })).toBeInTheDocument();
  });

  test('sortable header toggles aria-sort', () => {
    renderPage();
    const sortButton = screen.getByRole('button', { name: /رقم الفاتورة/ });
    const th = sortButton.closest('th')!;
    expect(th).toHaveAttribute('aria-sort', 'none');
    fireEvent.click(sortButton);
    expect(th).toHaveAttribute('aria-sort', 'ascending');
  });

  test('pagination controls render for server-paged data', () => {
    renderPage();
    expect(screen.getByRole('navigation', { name: 'التنقل بين الصفحات' })).toBeInTheDocument();
  });
});
