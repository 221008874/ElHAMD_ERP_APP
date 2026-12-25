import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import MrpDashboardPage from '../pages/MrpDashboardPage';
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

vi.mock('../../../hooks/useCurrencySymbol', () => ({
  useFormatCurrency: () => (n: number) => `${n}`,
}));

vi.mock('../hooks/useMrp', () => {
  const run = {
    id: 'run-1',
    runNumber: 'MRP-20260901-001',
    status: 'completed',
    productionOrdersProcessed: 1,
    componentsAnalyzed: 1,
    shortagesFound: 1,
    plannedOrdersGenerated: 1,
  };
  const plannedOrder = {
    id: 'po-1',
    mrpRunId: 'run-1',
    orderNumber: 'PO-20260901-001',
    productId: 'prod-1',
    productCode: 'RM-1',
    productName: 'Raw Mat',
    quantity: 10,
    unit: 'kg',
    unitCost: 5,
    totalCost: 50,
    leadTimeDays: 7,
    requiredByDate: { seconds: 1780272000 },
    suggestedOrderDate: { seconds: 1779667200 },
    status: 'pending',
    sourceOrderIds: [],
    demandSources: ['production_order'],
    purchaseRequisitionId: 'pr-1',
    prNumber: 'PR-0001',
  };
  const mutation = () => ({ mutate: () => {}, mutateAsync: async () => {}, isPending: false });
  return {
    useMrpDashboard: () => ({ data: null, isLoading: false }),
    useMrpRuns: () => ({ data: [run], isLoading: false }),
    useMrpResults: () => ({ data: [], isLoading: false }),
    useMrpPlannedOrders: () => ({ data: [plannedOrder], isLoading: false }),
    useRunMrp: mutation,
    useApprovePlannedOrder: mutation,
    useCancelPlannedOrder: mutation,
    useConvertToRequisition: mutation,
    useReleaseToProduction: mutation,
  };
});

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  cleanup();
});

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/production/mrp']}>
      <MrpDashboardPage />
    </MemoryRouter>,
  );
}

describe('MrpDashboardPage planned PR deep-link (display only)', () => {
  test('converted planned order links to /procurement/requisitions?search=<prNumber>', async () => {
    renderPage();
    // Planned orders render only for the selected run.
    fireEvent.click(screen.getByText('عرض التفاصيل'));
    const link = await screen.findByText('PR-0001');
    expect(link.closest('a')).toHaveAttribute(
      'href',
      '/procurement/requisitions?search=PR-0001',
    );
  });
});
