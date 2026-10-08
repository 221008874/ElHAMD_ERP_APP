import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import AssetsPage from '../pages/AssetsPage';
import { fmtDateShort } from '../../../lib/arLocale';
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

const assets = vi.hoisted(() => [
  {
    id: 'a1',
    assetTag: 'AST-001',
    name: 'معدة أولى',
    category: 'equipment',
    manufacturer: 'شركة س',
    location: 'موقع 1',
    warehouseName: null,
    criticality: 4,
    operatingHours: 120,
    purchaseCost: 5000,
    currentValue: 4000,
    accumulatedDepreciation: 1000,
    status: 'active',
    serialNumber: 'SN-1',
    lastPreventiveMaintenance: { seconds: 1735689600, toDate: () => new Date('2025-01-01T00:00:00Z') },
    lastCorrectiveMaintenance: { seconds: 1743465600, toDate: () => new Date('2025-04-01T00:00:00Z') },
  },
  {
    id: 'a2',
    assetTag: 'AST-002',
    name: 'معدة ثانية',
    category: 'tooling',
    manufacturer: null,
    location: null,
    warehouseName: null,
    criticality: 2,
    operatingHours: 30,
    purchaseCost: 800,
    currentValue: 700,
    accumulatedDepreciation: 100,
    status: 'maintenance',
    serialNumber: null,
  },
]);

vi.mock('../hooks/useAsset', () => {
  const mutation = () => ({ mutateAsync: async () => {}, mutate: () => {}, isPending: false });
  return {
    useAssetList: () => ({ data: assets, isLoading: false }),
    useCreateAsset: mutation,
    useUpdateAssetStatus: mutation,
  };
});

vi.mock('../hooks/useMaintenance', () => ({
  useWorkOrderList: () => ({ data: [], isLoading: false }),
}));

// The page reads the chart of accounts for asset cost accounts; the test
// renders without a QueryClientProvider, so cut the hook at the module.
vi.mock('../../accounting/hooks/useAccounts', () => ({
  useChartOfAccounts: () => ({ data: null, isLoading: false }),
}));

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  cleanup();
});

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/assets/list']}>
      <AssetsPage />
    </MemoryRouter>,
  );
}

describe('AssetsPage DataTable migration', () => {
  test('renders rows with status transitions', () => {
    renderPage();
    expect(screen.getByText('AST-001')).toBeInTheDocument();
    expect(screen.getByText('AST-002')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'صيانة' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'عطل' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'استعادة' })).toBeInTheDocument();
  });

  test('status button opens a confirm dialog', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'صيانة' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('إرسال الأصل للصيانة')).toBeInTheDocument();
  });

  test('sortable header toggles aria-sort', () => {
    renderPage();
    const sortButton = screen.getByRole('button', { name: /رمز الأصل/ });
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

describe('AssetsPage last service dates (M7)', () => {
  test('surfaces the preventive and corrective dates the lifecycle writes', () => {
    renderPage();
    // C15: the page renders these through the shared ar-EG formatter, so the
    // expectation is derived from the SAME formatter rather than from the
    // browser-default digits this test used to hard-code.
    const preventive = fmtDateShort(new Date('2025-01-01T00:00:00Z'));
    const corrective = fmtDateShort(new Date('2025-04-01T00:00:00Z'));
    expect(screen.getByRole('columnheader', { name: 'آخر صيانة وقائية' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'آخر صيانة تصحيحية' })).toBeInTheDocument();
    expect(screen.getByText(preventive)).toBeInTheDocument();
    expect(screen.getByText(corrective)).toBeInTheDocument();
  });

  test('shows a dash for an asset that was never serviced', () => {
    renderPage();
    const row = screen.getByText('AST-002').closest('tr')!;
    expect(row.textContent).toContain('—');
  });

  test('does not print NaN for a malformed legacy date', () => {
    assets[1]!.lastPreventiveMaintenance = { seconds: Number.NaN } as never;
    renderPage();
    const row = screen.getByText('AST-002').closest('tr')!;
    expect(row.textContent).not.toContain('NaN');
    assets[1]!.lastPreventiveMaintenance = undefined;
  });
});
