import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import SupplierInvoicesPage from '../pages/SupplierInvoicesPage';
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

const invoices = vi.hoisted(() => [
  {
    id: 'si1',
    invoiceNumber: 'INV-001',
    supplierInvoiceNumber: 'SUP-1',
    supplierId: 's1',
    supplierName: 'مورد أ',
    supplierTaxId: null,
    invoiceDate: { toDate: () => new Date('2026-01-05') },
    dueDate: { toDate: () => new Date('2026-02-05') },
    paymentTerms: null,
    purchaseOrderId: 'po1',
    purchaseOrderNumber: 'PO-001',
    goodsReceiptIds: ['gr1'],
    status: 'draft',
    postedEntryId: null,
    matchStatus: 'pending',
    currency: 'SAR',
    subtotal: 1000,
    taxTotal: 150,
    total: 1150,
    paidAmount: 0,
    balance: 1150,
    lines: [],
    notes: null,
  },
  {
    id: 'si2',
    invoiceNumber: 'INV-002',
    supplierInvoiceNumber: 'SUP-2',
    supplierId: 's1',
    supplierName: 'مورد أ',
    supplierTaxId: null,
    invoiceDate: { toDate: () => new Date('2026-01-10') },
    dueDate: { toDate: () => new Date('2026-02-10') },
    paymentTerms: null,
    purchaseOrderId: null,
    purchaseOrderNumber: null,
    goodsReceiptIds: [],
    status: 'posted',
    postedEntryId: 'je1',
    matchStatus: 'fully_matched',
    currency: 'SAR',
    subtotal: 500,
    taxTotal: 75,
    total: 575,
    paidAmount: 575,
    balance: 0,
    lines: [],
    notes: null,
  },
]);

vi.mock('../hooks/useInvoices', () => {
  const mutation = () => ({ mutateAsync: async () => ({}), isPending: false });
  return {
    useInvoices: () => ({ data: { data: invoices, hasMore: false }, isLoading: false, error: null, refetch: () => {} }),
    useCreateInvoice: mutation,
    useMatchInvoice: mutation,
    usePostInvoice: mutation,
    useCancelInvoice: mutation,
    useSuppliers: () => [],
    // The form's PO read is `useInvoiceablePurchaseOrders`, which returns a
    // `{data, hasMore}` page rather than a bare array.
    useInvoiceablePurchaseOrders: () => ({ data: { data: [{ id: 'po1', poNumber: 'PO-001', status: 'sent', items: [] }], hasMore: false, nextCursor: undefined }, isPending: false, isError: false, error: null }),
    useInvoiceablePurchaseOrderLines: () => ({ data: undefined, isPending: false, isError: false, error: null }),
    useGoodsReceipts: () => [{ id: 'gr1', grNumber: 'GR-001', status: 'posted', items: [] }],
  };
});

// Deterministic company currency for the invoice form; the real hook queries firestore,
// which is stubbed here.
vi.mock('../../../hooks/useBaseCurrency', () => ({ useBaseCurrency: () => 'EGP' }));

vi.mock('../../../hooks/useProducts', () => ({
  useProductList: () => ({ data: { data: [] } }),
}));

vi.mock('../../../hooks/useCostCenters', () => ({
  useCostCenterList: () => ({ data: { data: [] } }),
}));

vi.mock('../../../hooks/usePostingGate', () => ({
  usePostingGate: () => ({ loading: false, blocked: false, issues: [] }),
}));

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  cleanup();
});

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/accounting/supplier-invoices']}>
      <SupplierInvoicesPage />
    </MemoryRouter>,
  );
}

describe('SupplierInvoicesPage DataTable migration', () => {
  test('renders rows with match status and actions', () => {
    renderPage();
    expect(screen.getByText('INV-001')).toBeInTheDocument();
    expect(screen.getByText('INV-002')).toBeInTheDocument();
    expect(screen.getByText('بانتظار المطابقة')).toBeInTheDocument();
    expect(screen.getByText('مطابق بالكامل')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'مطابقة' })).toBeInTheDocument();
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
