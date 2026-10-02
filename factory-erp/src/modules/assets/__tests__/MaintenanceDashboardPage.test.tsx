import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import MaintenanceDashboardPage from '../pages/MaintenanceDashboardPage';
import { describe, test, beforeEach, afterEach, vi, expect } from 'vitest';
import '@testing-library/jest-dom';

// Firebase-free: cut every service/hook chain at the module boundary.
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ hasPermission: () => true }),
}));

vi.mock('firebase/firestore', () => ({}));

vi.mock('../../../lib/firebase', () => ({ auth: {}, db: {} }));

const navigate = vi.hoisted(() => vi.fn());
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return { ...actual, useNavigate: () => navigate };
});

const metrics = vi.hoisted(() => ({
  value: null as Record<string, unknown> | null,
  error: null as Error | null,
  isLoading: false,
}));

vi.mock('../hooks/useMaintenance', () => ({
  useMaintenanceMetrics: () => ({
    data: metrics.value,
    isLoading: metrics.isLoading,
    error: metrics.error,
    refetch: async () => {},
  }),
}));

function baseMetrics(overrides: Record<string, unknown> = {}) {
  return {
    totalAssets: 4,
    activeAssets: 2,
    assetsInMaintenance: 1,
    assetsDown: 1,
    openWorkOrders: 2,
    overdueWorkOrders: 1,
    completedThisMonth: 3,
    mtbf: 0,
    mtbfSampleSize: 0,
    mttr: 0,
    availability: 100,
    downtimeHours: 0,
    monthlyCost: 0,
    preventiveRatio: 0,
    downAssets: [{ id: 'a3', assetTag: 'AST-003', name: 'مضخة' }],
    openWorkOrderItems: [],
    openWorkOrdersTruncated: false,
    overdueWorkOrderItems: [],
    overdueWorkOrdersTruncated: false,
    costCurrency: 'SAR',
    costPeriod: '2026-06',
    ...overrides,
  };
}

beforeEach(() => {
  cleanup();
  navigate.mockClear();
  metrics.value = null;
  metrics.error = null;
  metrics.isLoading = false;
});

afterEach(() => {
  cleanup();
});

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/assets/maintenance']}>
      <MaintenanceDashboardPage />
    </MemoryRouter>,
  );
}

describe('MaintenanceDashboardPage query states', () => {
  test('renders a load failure distinctly from an empty dashboard (M13)', () => {
    metrics.error = new Error('firestore unavailable');
    renderPage();

    // The alert used to assert the RAW rejection ("firestore unavailable"), which
    // is the defect itself: this is an Arabic-only UI. `toUserMessage` maps the
    // transport failure to its Arabic rendering, and the English must be gone.
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('تعذّر الاتصال بخدمة البيانات');
    expect(alert).not.toHaveTextContent('firestore unavailable');
    expect(screen.getByRole('button', { name: 'حاول مرة أخرى' })).toBeInTheDocument();
  });

  test('says so when the metrics have no rows at all (M13)', () => {
    renderPage();

    expect(screen.getByText(/لا توجد مؤشرات صيانة/)).toBeInTheDocument();
  });

  test('renders the cards when the metrics arrive', () => {
    metrics.value = baseMetrics();
    renderPage();

    expect(screen.getByText('أصول نشطة')).toBeInTheDocument();
    expect(screen.getByText('التكلفة الشهرية')).toBeInTheDocument();
  });
});

describe('MaintenanceDashboardPage deep links', () => {
  test('states the truncation instead of linking a partial search (M12)', () => {
    metrics.value = baseMetrics({
      openWorkOrders: 130,
      openWorkOrderItems: [
        { id: 'w1', workOrderNumber: 'WO-1', title: 'a', assetTag: 'T1', assetName: 'N1', status: 'scheduled', scheduledDate: null },
      ],
      openWorkOrdersTruncated: true,
    });
    renderPage();

    expect(screen.getByText(/يعرض 1 من 130/)).toBeInTheDocument();
  });

  test('carries every identity token of the slice into the link (M12)', () => {
    metrics.value = baseMetrics({
      overdueWorkOrders: 2,
      overdueWorkOrderItems: [
        { id: 'w1', workOrderNumber: 'WO-1', title: 'a', assetTag: 'T1', assetName: 'N1', status: 'scheduled', scheduledDate: null },
        { id: 'w2', workOrderNumber: 'WO-2', title: 'b', assetTag: 'T2', assetName: 'N2', status: 'in_progress', scheduledDate: null },
      ],
    });
    renderPage();

    fireEventClick(screen.getByText('أوامر عمل متأخرة'));
    const target = navigate.mock.calls.at(-1)?.[0] as string;
    expect(target).toContain('search=WO-1%20WO-2');
  });

  test('does not claim a truncation when the slice is complete (M12)', () => {
    metrics.value = baseMetrics({
      openWorkOrders: 1,
      overdueWorkOrders: 0,
      openWorkOrderItems: [
        { id: 'w1', workOrderNumber: 'WO-1', title: 'a', assetTag: 'T1', assetName: 'N1', status: 'scheduled', scheduledDate: null },
      ],
    });
    renderPage();

    expect(screen.queryByText(/يعرض/)).not.toBeInTheDocument();
  });
});

function fireEventClick(element: Element) {
  (element as HTMLElement).click();
}
