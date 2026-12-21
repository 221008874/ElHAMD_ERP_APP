import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import ReportsPage from '../pages/ReportsPage';
import { describe, test, beforeEach, afterEach, vi } from 'vitest';
import '@testing-library/jest-dom';

expect.extend(toHaveNoViolations);

// Firebase-free: cut every service/hook chain at the module boundary.
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ hasPermission: () => true }),
}));

// Belt-and-braces: nothing in this closure should reach the real SDK,
// but if it does, fail safe instead of initializing Firestore in jsdom.
vi.mock('firebase/firestore', () => ({}));
vi.mock('../../../lib/firebase', () => ({
  auth: {},
  db: {},
}));

const kpis = {
  inventory: { totalProducts: 3, totalItems: 150, lowStockCount: 1, negativeStockCount: 0 },
  production: { activeBoms: 2, pendingOrders: 1, processingOrders: 0, completedToday: 4 },
  procurement: { openRequisitions: 1, pendingApprovals: 0, openPurchaseOrders: 2, pendingReceipts: 1 },
  quality: { openNcrs: 1, criticalNcrs: 0, openCapas: 1, overdueCapas: 0, currentYield: 98 },
  maintenance: { openWorkOrders: 2, overdueWorkOrders: 0, availability: 99, preventiveRatio: 60 },
  mrp: { totalRuns: 1, pendingPlannedOrders: 0, lowStockItems: 1 },
  generatedAt: new Date('2026-09-10T00:00:00Z'),
};

vi.mock('../../../hooks/useAnalytics', () => ({
  useFactoryKpis: () => ({ data: kpis, isLoading: false, error: null }),
}));

vi.mock('../../../hooks/useReferenceData', () => ({
  useReferenceData: () => ({
    productName: (id: string) => id,
    warehouseName: (id: string) => id,
    supplierName: (id: string) => id,
  }),
}));

// The report tabs read bounded, cursor-paginated windows. Stubbing `getAll()`
// here would let a regression back to a full-collection read pass unnoticed —
// these stubs only exist so the page has something to render.
const { emptyPage } = vi.hoisted(() => ({
  emptyPage: () => Promise.resolve({ data: [], hasMore: false, lastCursor: undefined }),
}));

vi.mock('../../../services/InventoryService', () => ({
  inventoryService: { listStockLevels: vi.fn(emptyPage) },
}));

vi.mock('../../../services/ProductionService', () => ({
  productionService: { listProductionOrders: vi.fn(emptyPage) },
}));

vi.mock('../../../services/QualityService', () => ({
  qualityService: {
    listInspectionsPage: vi.fn(emptyPage),
    listNcrsPage: vi.fn(emptyPage),
  },
}));

vi.mock('../../../services/ProcurementService', () => ({
  procurementService: { listPurchaseOrders: vi.fn(emptyPage) },
}));

vi.mock('../hooks/useAccountingReports', () => {
  const stub = () => ({ data: [], isLoading: false });
  return {
    useGeneralLedger: stub,
    useTrialBalance: stub,
    useIncomeStatement: stub,
    useBalanceSheet: stub,
    useCashFlow: stub,
    useArAging: stub,
    useApAging: stub,
    useInventoryValuation: stub,
  };
});

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  cleanup();
});

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter initialEntries={['/reports']}>
      <QueryClientProvider client={client}>
        <ReportsPage />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe('ReportsPage (firebase-free)', () => {
  test('overview passes axe checks', async () => {
    const { container } = renderPage();
    expect(screen.getByRole('heading', { name: 'مركز التقارير والتحليلات' })).toBeInTheDocument();
    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });

  test('renders all six report tabs', () => {
    renderPage();
    for (const label of ['نظرة عامة', 'المخزون', 'الإنتاج', 'الجودة', 'المشتريات', 'المحاسبة']) {
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument();
    }
  });

  test('overview shows KPI sections from cached data', () => {
    renderPage();
    expect(screen.getByText('إجمالي المنتجات')).toBeInTheDocument();
    expect(screen.getByText('قوائم مواد نشطة')).toBeInTheDocument();
  });

  test('switching to the stock tab renders without backend', async () => {
    const { container } = renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'المخزون' }));
    expect(await screen.findByText(/مستويات المخزون/)).toBeInTheDocument();
    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });

  test('switching to the accounting tab renders without backend', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'المحاسبة' }));
    expect(
      await screen.findByRole('heading', { name: /دفتر الأستاذ العام/i }),
    ).toBeInTheDocument();
  });
});
