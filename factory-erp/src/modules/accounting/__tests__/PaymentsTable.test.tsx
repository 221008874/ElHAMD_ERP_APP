import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import PaymentsPage from '../pages/PaymentsPage';
import { describe, test, beforeEach, afterEach, vi } from 'vitest';
import '@testing-library/jest-dom';
import { fmtNum } from '../../../lib/arLocale';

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

const payments = vi.hoisted(() => [
  {
    id: 'p1',
    paymentNumber: 'PAY-001',
    counterpartyName: 'مورد أ',
    counterpartyId: 's1',
    direction: 'payable',
    method: 'cash',
    amount: 1000,
    currency: 'SAR',
    paymentDate: { toDate: () => new Date('2026-01-05') },
    status: 'draft',
    unallocatedAmount: 0,
    totalAllocated: 0,
    allocations: [],
  },
  {
    id: 'p2',
    paymentNumber: 'PAY-002',
    counterpartyName: 'عميل ب',
    counterpartyId: 'c1',
    direction: 'receivable',
    method: 'bank_transfer',
    amount: 2500,
    currency: 'SAR',
    paymentDate: { toDate: () => new Date('2026-01-10') },
    status: 'posted',
    unallocatedAmount: 400,
    totalAllocated: 2100,
    allocations: [],
  },
]);

vi.mock('../hooks/usePayments', () => {
  const mutation = () => ({ mutateAsync: async () => {}, isPending: false });
  return {
    usePayments: () => ({ data: { data: payments, hasMore: false }, isLoading: false, error: null, refetch: () => {} }),
    useCreatePayment: mutation,
    useUpdatePayment: mutation,
    usePostPayment: mutation,
    useCancelPayment: mutation,
    useReversePayment: mutation,
    useApplyAdvance: mutation,
    useMarkCleared: mutation,
    useMarkBounced: mutation,
    useSuppliers: () => [],
    useCustomers: () => [],
    usePostingAccounts: () => ({ data: null }),
    useInvoicesForPayment: () => ({ data: [] }),
    paymentMethods: [
      { value: 'cash', label: 'نقدي' },
      { value: 'bank_transfer', label: 'تحويل بنكي' },
    ],
  };
});

vi.mock('../hooks/useAccounts', () => ({
  useAccountingSettings: () => ({ data: null }),
}));

// PaymentsPage seeds its currency field from the CONFIGURED company currency
// rather than a hardcoded code, so it needs this hook. Returning `null` is the
// "not configured" state: the page then refuses to create rather than guessing.
vi.mock('../../../hooks/useBaseCurrency', () => ({
  useBaseCurrency: () => 'EGP',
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
    <MemoryRouter initialEntries={['/accounting/payments']}>
      <PaymentsPage />
    </MemoryRouter>,
  );
}

describe('PaymentsPage DataTable migration', () => {
  test('renders rows with direction, advance badge and actions', () => {
    renderPage();
    expect(screen.getByText('PAY-001')).toBeInTheDocument();
    expect(screen.getByText('PAY-002')).toBeInTheDocument();
    expect(screen.getByText('دفع')).toBeInTheDocument();
    expect(screen.getByText('قبض')).toBeInTheDocument();
    // C15/C13: the advance amount is now rendered through the one module
    // formatter ('ar-EG', so Arabic-Indic digits) inside its own `dir="ltr"`
    // isolate, which makes the badge TWO elements instead of one. The
    // assertion is kept and made digit-system-explicit rather than pinned to
    // the Latin digits the old bare `toLocaleString()` happened to produce.
    const advanceAmount = screen.getByText(fmtNum(400), { selector: 'bdi' });
    expect(advanceAmount.closest('span')?.textContent).toBe(`مقدم ${fmtNum(400)}`);
    expect(screen.getAllByText(/مقدم/).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'تعديل' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'عكس' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'تطبيق مقدم' })).toBeInTheDocument();
  });

  test('sortable header toggles aria-sort', () => {
    renderPage();
    const sortButton = screen.getByRole('button', { name: /رقم الدفعة/ });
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
