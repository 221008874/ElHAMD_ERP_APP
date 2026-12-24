import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import InspectionsPage from '../pages/InspectionsPage';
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

const inspections = vi.hoisted(() => [
  {
    id: 'i1',
    inspectionNumber: 'INSP-001',
    inspectionType: 'incoming',
    productId: 'p1',
    productName: 'صنف أ',
    productCode: 'PC-1',
    lotNumber: 'L-1',
    serialNumber: null,
    referenceType: 'manual',
    referenceId: null,
    checks: [{ parameter: 'الوزن', expectedValue: '10kg' }],
    inspectorName: 'فاحص أول',
    scheduledDate: { seconds: 1750000000 },
    status: 'scheduled',
    result: null,
    inspectedQuantity: 100,
    passedQuantity: 0,
    failedQuantity: 0,
    holdQuantity: 0,
  },
  {
    id: 'i2',
    inspectionNumber: 'INSP-002',
    inspectionType: 'final',
    productId: null,
    productName: 'صنف ب',
    productCode: null,
    lotNumber: null,
    serialNumber: 'S-9',
    referenceType: 'manual',
    referenceId: null,
    checks: [],
    inspectorName: 'فاحص ثان',
    scheduledDate: { seconds: 1751000000 },
    status: 'in_progress',
    result: null,
    inspectedQuantity: 50,
    passedQuantity: 0,
    failedQuantity: 0,
    holdQuantity: 0,
  },
]);

vi.mock('../hooks/useQuality', () => {
  const mutation = () => ({ mutateAsync: async () => {}, mutate: () => {}, isPending: false });
  return {
    useInspectionList: () => ({ data: inspections, isLoading: false }),
    useCreateInspection: mutation,
    useStartInspection: mutation,
    useCompleteInspection: mutation,
    useCancelInspection: mutation,
    // The plans dialog is mounted by the page: keep it inert in this table test.
    useInspectionPlans: () => ({ data: [], isLoading: false }),
    useCreateInspectionPlan: mutation,
    useSetInspectionPlanActive: mutation,
  };
});

vi.mock('../../../hooks/useProducts', () => ({
  useProductList: () => ({ data: { data: [] } }),
}));

vi.mock('../../../hooks/useUsers', () => ({
  useUserList: () => ({ data: { data: [] } }),
}));

vi.mock('../../inventory/hooks/useInventory', () => ({
  useLotList: () => ({ data: { data: [] } }),
  useSerialNumberList: () => ({ data: { data: [] } }),
}));

vi.mock('../../production/hooks/useProduction', () => ({
  useProductionOrderList: () => ({ data: { data: [] } }),
}));

vi.mock('../../procurement/hooks/useProcurement', () => ({
  useGoodsReceiptList: () => ({ data: { data: [] } }),
}));

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  cleanup();
});

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/quality/inspections']}>
      <InspectionsPage />
    </MemoryRouter>,
  );
}

describe('InspectionsPage DataTable migration', () => {
  test('renders rows with checks summary and actions', () => {
    renderPage();
    expect(screen.getByText('INSP-001')).toBeInTheDocument();
    expect(screen.getByText('INSP-002')).toBeInTheDocument();
    expect(screen.getByText(/1 معيار/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'بدء' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'ناجح' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'راسب' })).toBeInTheDocument();
  });

  test('sortable header toggles aria-sort', () => {
    renderPage();
    const sortButton = screen.getByRole('button', { name: /رقم الفحص/ });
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
