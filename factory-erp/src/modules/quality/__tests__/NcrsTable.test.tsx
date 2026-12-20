import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import NcrsPage from '../pages/NcrsPage';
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

const ncrs = vi.hoisted(() => [
  {
    id: 'n1',
    ncrNumber: 'NCR-001',
    title: 'خدش في السطح',
    severity: 'major',
    source: 'inspection',
    productId: 'p1',
    productName: 'صنف أ',
    affectedQuantity: 5,
    unit: 'قطعة',
    lotNumber: 'L-1',
    serialNumber: null,
    productionOrderId: 'po1',
    goodsReceiptId: null,
    status: 'open',
    customerId: null,
    customerName: null,
    reportedBy: 'u1',
    reportedByName: 'المبلِّغ',
    assignee: 'المسؤول',
    targetDate: { seconds: 1700000000 },
    reportedDate: { seconds: 1750000000 },
    disposition: null,
    rootCause: null,
    rootCauseCategory: null,
  },
  {
    id: 'n2',
    ncrNumber: 'NCR-002',
    title: 'كسر',
    severity: 'critical',
    source: 'production',
    productId: null,
    productName: null,
    affectedQuantity: 1,
    unit: null,
    lotNumber: null,
    serialNumber: null,
    productionOrderId: null,
    goodsReceiptId: null,
    status: 'investigating',
    customerId: null,
    customerName: null,
    reportedBy: 'u1',
    reportedByName: 'المبلِّغ',
    assignee: null,
    targetDate: null,
    reportedDate: { seconds: 1750000000 },
    disposition: null,
    rootCause: null,
    rootCauseCategory: null,
  },
]);

vi.mock('../hooks/useQuality', () => {
  const mutation = () => ({ mutateAsync: async () => {}, mutate: () => {}, isPending: false });
  return {
    useNcrList: () => ({ data: ncrs, isLoading: false }),
    useCreateNcr: mutation,
    useInvestigateNcr: mutation,
    useDispositionNcr: mutation,
    useCloseNcr: mutation,
  };
});

vi.mock('../../../hooks/useProducts', () => ({
  useProductList: () => ({ data: { data: [] } }),
}));

vi.mock('../../../hooks/useUsers', () => ({
  useUserList: () => ({ data: { data: [] } }),
}));

vi.mock('../../production/hooks/useProduction', () => ({
  useProductionOrderList: () => ({ data: { data: [{ id: 'po1', orderNumber: 'PO-001', quantity: 10, status: 'processing', productId: 'p1' }] } }),
}));

vi.mock('../../procurement/hooks/useProcurement', () => ({
  useGoodsReceiptList: () => ({ data: { data: [] } }),
  usePurchaseOrderList: () => ({ data: { data: [] } }),
  usePurchaseReturnsForNcr: () => ({ data: [], isLoading: false }),
}));

vi.mock('../../sales/hooks/useSales', () => ({
  useSalesReturnsForNcr: () => ({ data: [], isLoading: false }),
}));

vi.mock('../../../hooks/useSuppliers', () => ({
  useSupplierList: () => ({ data: { data: [] } }),
}));

vi.mock('../../../hooks/useCustomers', () => ({
  useCustomerList: () => ({ data: { data: [] } }),
}));

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  cleanup();
});

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/quality/ncrs']}>
      <NcrsPage />
    </MemoryRouter>,
  );
}

describe('NcrsPage DataTable migration', () => {
  test('renders rows with links and actions', () => {
    renderPage();
    expect(screen.getByText('NCR-001')).toBeInTheDocument();
    expect(screen.getByText('NCR-002')).toBeInTheDocument();
    expect(screen.getByText('خدش في السطح')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'PO-001' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'تحقيق' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'إجراء' })).toBeInTheDocument();
  });

  test('sortable header toggles aria-sort', () => {
    renderPage();
    const sortButton = screen.getByRole('button', { name: /رقم التقرير/ });
    const th = sortButton.closest('th')!;
    expect(th).toHaveAttribute('aria-sort', 'none');
    fireEvent.click(sortButton);
    expect(th).toHaveAttribute('aria-sort', 'ascending');
  });

  test('pagination reports the real total', () => {
    renderPage();
    expect(screen.getByText(/من 2/)).toBeInTheDocument();
  });

  test('client-side search narrows the rendered rows', () => {
    renderPage();
    fireEvent.change(screen.getByLabelText('بحث في تقارير عدم المطابقة'), { target: { value: 'NCR-002' } });
    expect(screen.queryByText('NCR-001')).not.toBeInTheDocument();
    expect(screen.getByText('NCR-002')).toBeInTheDocument();
  });

  test('production-order deep link shows a clearable active filter chip', () => {
    render(
      <MemoryRouter initialEntries={['/quality/ncrs?productionOrderId=po1']}>
        <NcrsPage />
      </MemoryRouter>,
    );
    const clear = screen.getByRole('button', { name: 'إزالة تصفية أمر الإنتاج' });
    expect(clear).toBeInTheDocument();
    fireEvent.click(clear);
    expect(screen.queryByRole('button', { name: 'إزالة تصفية أمر الإنتاج' })).not.toBeInTheDocument();
  });
});
