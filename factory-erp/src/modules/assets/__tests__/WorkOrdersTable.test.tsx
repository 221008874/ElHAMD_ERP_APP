import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import WorkOrdersPage from '../pages/WorkOrdersPage';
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

const workOrders = vi.hoisted(() => [
  {
    id: 'w1',
    workOrderNumber: 'WO-001',
    title: 'صيانة دورية',
    maintenanceType: 'preventive',
    priority: 'high',
    assetId: 'a1',
    assetName: 'معدة أولى',
    assetTag: 'AST-001',
    scheduledDate: { seconds: 1750000000 },
    assignedToName: 'فني أول',
    partsUsed: [{ sparePartId: 'sp1', sparePartName: 'قطعة', sparePartCode: 'SP-1', quantity: 2 }],
    status: 'scheduled',
  },
  {
    id: 'w2',
    workOrderNumber: 'WO-002',
    title: 'إصلاح عطل',
    maintenanceType: 'corrective',
    priority: 'urgent',
    assetId: 'a1',
    assetName: 'معدة أولى',
    assetTag: null,
    scheduledDate: { seconds: 1751000000 },
    assignedToName: null,
    partsUsed: [],
    status: 'in_progress',
  },
]);

vi.mock('../hooks/useMaintenance', () => {
  const mutation = () => ({ mutateAsync: async () => {}, mutate: () => {}, isPending: false });
  return {
    useWorkOrderList: () => ({ data: workOrders, isLoading: false }),
    useCreateWorkOrder: mutation,
    useStartWorkOrder: mutation,
    useCompleteWorkOrder: mutation,
    useCancelWorkOrder: mutation,
  };
});

vi.mock('../hooks/useAsset', () => ({
  useSparePartList: () => ({ data: [] }),
  useAssetList: () => ({ data: [] }),
}));

vi.mock('../../../hooks/useUsers', () => ({
  useUserList: () => ({ data: { data: [] } }),
}));

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  cleanup();
});

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/assets/work-orders']}>
      <WorkOrdersPage />
    </MemoryRouter>,
  );
}

describe('WorkOrdersPage DataTable migration', () => {
  test('renders rows with part chips and actions', () => {
    renderPage();
    expect(screen.getByText('WO-001')).toBeInTheDocument();
    expect(screen.getByText('WO-002')).toBeInTheDocument();
    expect(screen.getByTitle('قطعة (SP-1) — 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'بدء' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'إكمال' })).toBeInTheDocument();
  });

  test('sortable header toggles aria-sort', () => {
    renderPage();
    const sortButton = screen.getByRole('button', { name: /رقم أمر العمل/ });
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
