import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, test, vi } from 'vitest';
import '@testing-library/jest-dom';
import DashboardPage from './DashboardPage';
import { isPermanentKpiError } from '../../hooks/useAnalytics';

// Firebase-free: cut every service/hook chain at the module boundary.
const kpiHook = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));

vi.mock('firebase/firestore', () => ({}));
vi.mock('../../lib/firebase', () => ({ auth: {}, db: {} }));

vi.mock('../../stores/authStore', () => ({
  useAuthStore: () => ({ user: { displayName: 'مستخدم تجريبي' }, hasPermission: () => true }),
}));

vi.mock('../../components/feedback/toast/Toast', () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

vi.mock('../../hooks/useAnalytics', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks/useAnalytics')>();
  return {
    ...actual,
    useFactoryKpis: () => kpiHook.current,
  };
});

const fullKpis = {
  inventory: { totalProducts: 3, totalItems: 150, lowStockCount: 1, negativeStockCount: 0 },
  production: { activeBoms: 2, pendingOrders: 1, processingOrders: 4, completedToday: 0 },
  procurement: { openRequisitions: 7, pendingApprovals: 0, openPurchaseOrders: 0, pendingReceipts: 0 },
  quality: { openNcrs: 0, criticalNcrs: 0, openCapas: 0, overdueCapas: 0, currentYield: 98 },
  maintenance: { openWorkOrders: 0, overdueWorkOrders: 0, availability: 99, preventiveRatio: 60 },
  mrp: { totalRuns: 1, pendingPlannedOrders: 0, lowStockItems: 0 },
  generatedAt: new Date('2026-09-10T00:00:00Z'),
  skippedDomains: [],
};

function errorWithCode(code: string, message = 'boom'): Error {
  return Object.assign(new Error(message), { code });
}

function renderPage() {
  return render(
    <MemoryRouter>
      <DashboardPage />
    </MemoryRouter>,
  );
}

describe('DashboardPage KPI failure states', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  test('renders the KPI cards when the query succeeds', () => {
    kpiHook.current = { data: fullKpis, isLoading: false, error: null, refetch: vi.fn(), isFetching: false };
    renderPage();

    expect(screen.getByText('إجمالي المنتجات')).toBeInTheDocument();
    expect(screen.getByText('عناصر المخزون')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'إعادة المحاولة' })).not.toBeInTheDocument();
  });

  test('names the permission cause instead of blaming the connection', () => {
    kpiHook.current = {
      data: undefined,
      isLoading: false,
      error: errorWithCode('permission-denied', 'Missing or insufficient permissions.'),
      refetch: vi.fn(),
      isFetching: false,
    };
    renderPage();

    expect(screen.getByText(/لا تملك صلاحية الوصول/)).toBeInTheDocument();
    // The old copy told every user to check their connection and refresh, which
    // never fixes a permissions failure.
    expect(screen.queryByText(/تحقق من الاتصال ثم حدّث الصفحة/)).not.toBeInTheDocument();
  });

  test('distinguishes a missing index from a permissions problem', () => {
    kpiHook.current = {
      data: undefined,
      isLoading: false,
      error: errorWithCode('failed-precondition', 'The query requires an index.'),
      refetch: vi.fn(),
      isFetching: false,
    };
    renderPage();

    expect(screen.getByText(/فهرس Firestore/)).toBeInTheDocument();
  });

  test('reports a genuine connectivity failure as a connection problem', () => {
    kpiHook.current = {
      data: undefined,
      isLoading: false,
      error: errorWithCode('unavailable', 'offline'),
      refetch: vi.fn(),
      isFetching: false,
    };
    renderPage();

    expect(screen.getByText(/تحقق من الاتصال/)).toBeInTheDocument();
  });

  test('retry re-runs the query rather than asking for a page refresh', () => {
    const refetch = vi.fn();
    kpiHook.current = {
      data: undefined,
      isLoading: false,
      error: errorWithCode('unavailable', 'offline'),
      refetch,
      isFetching: false,
    };
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }));

    expect(refetch).toHaveBeenCalledTimes(1);
  });

  test('shows the skeleton, not the error state, while loading', () => {
    kpiHook.current = { data: undefined, isLoading: true, error: null, refetch: vi.fn(), isFetching: false };
    renderPage();

    expect(screen.queryByRole('button', { name: 'إعادة المحاولة' })).not.toBeInTheDocument();
  });

  test('renders only permitted domains and explains the hidden ones', () => {
    const partial = {
      ...fullKpis,
      procurement: null,
      quality: null,
      maintenance: null,
      mrp: null,
      skippedDomains: ['procurement', 'quality', 'maintenance', 'mrp'],
    };
    kpiHook.current = { data: partial, isLoading: false, error: null, refetch: vi.fn(), isFetching: false };
    renderPage();

    // Inventory + production cards render.
    expect(screen.getByText('إجمالي المنتجات')).toBeInTheDocument();
    expect(screen.getByText('أوامر الإنتاج قيد التنفيذ')).toBeInTheDocument();
    // Skipped domains render no cards.
    expect(screen.queryByText('طلبات شراء مفتوحة')).not.toBeInTheDocument();
    expect(screen.queryByText('NCRs مفتوحة')).not.toBeInTheDocument();
    // And the note names the hidden modules in Arabic.
    expect(screen.getByText(/بعض المؤشرات مخفية/)).toBeInTheDocument();
    expect(screen.getByText(/المشتريات، الجودة/)).toBeInTheDocument();
  });

  test('shows no hidden-modules note when every domain is permitted', () => {
    kpiHook.current = { data: fullKpis, isLoading: false, error: null, refetch: vi.fn(), isFetching: false };
    renderPage();

    expect(screen.queryByText(/بعض المؤشرات مخفية/)).not.toBeInTheDocument();
  });
});

describe('isPermanentKpiError', () => {
  test('flags permission-denied, missing index, and auth errors as permanent', () => {
    expect(isPermanentKpiError(errorWithCode('permission-denied'))).toBe(true);
    expect(isPermanentKpiError(errorWithCode('failed-precondition'))).toBe(true);
    expect(isPermanentKpiError(errorWithCode('unauthenticated'))).toBe(true);
    expect(isPermanentKpiError(errorWithCode('invalid-argument'))).toBe(true);
  });

  test('lets transient errors retry', () => {
    expect(isPermanentKpiError(errorWithCode('unavailable'))).toBe(false);
    expect(isPermanentKpiError(errorWithCode('deadline-exceeded'))).toBe(false);
    expect(isPermanentKpiError(new Error('plain'))).toBe(false);
  });
});

/**
 * The module tiles used to derive their glyph from `label.charAt(0)`. Every
 * label is Arabic, so every one of them started with the letter alef and all 11
 * cards rendered an identical mark.
 */
describe('DashboardPage module tiles (D14, D15, D16)', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  function renderLoaded() {
    kpiHook.current = {
      data: fullKpis,
      isLoading: false,
      error: null,
      refetch: vi.fn(),
      isFetching: false,
    };
    return renderPage();
  }

  function marks(container: HTMLElement): string[] {
    return Array.from(
      container.querySelectorAll('.h-11.w-11 > span[aria-hidden="true"]'),
    ).map((s) => s.textContent ?? '');
  }

  test('every module tile shows a distinct mark', () => {
    const { container } = renderLoaded();
    const found = marks(container);
    expect(found.length).toBeGreaterThan(5);
    expect(new Set(found).size).toBe(found.length);
  });

  test('no tile mark is the bare first letter of an Arabic label', () => {
    const { container } = renderLoaded();
    for (const mark of marks(container)) {
      expect(mark).not.toBe('ا');
    }
  });

  test('module descriptions are clamped to two lines and keep a title', () => {
    const { container } = renderLoaded();
    const descriptions = Array.from(container.querySelectorAll('p.line-clamp-2'));
    expect(descriptions.length).toBeGreaterThan(5);
    for (const p of descriptions) {
      expect(p.getAttribute('title')).toBe(p.textContent);
    }
  });

  test('the header padding and heading size soften below sm', () => {
    const { container } = renderLoaded();
    const header = container.querySelector('.dashboard-header')!;
    const cls = (header.getAttribute('class') ?? '').split(/\s+/);
    expect(cls).toEqual(expect.arrayContaining(['p-4', 'sm:p-6']));
    expect(cls).not.toContain('p-6');

    const h1 = screen.getByRole('heading', { level: 1 });
    const h1Cls = (h1.getAttribute('class') ?? '').split(/\s+/);
    // The warm type scale: the heading still steps down below `sm`.
    expect(h1Cls).toEqual(expect.arrayContaining(['text-warm-headline-md', 'sm:text-warm-headline-lg']));
    expect(h1Cls).not.toContain('tracking-tight');
  });

  test('the KPI grid keeps the sm: breakpoint the skeleton matches', () => {
    const { container } = renderLoaded();
    const grid = screen.getByText('إجمالي المنتجات').closest('.grid')!;
    const cls = (grid.getAttribute('class') ?? '').split(/\s+/);
    expect(cls).toEqual(expect.arrayContaining(['sm:grid-cols-2', 'lg:grid-cols-4']));
    expect(cls.some((c) => c.startsWith('md:'))).toBe(false);
    expect(container).toBeTruthy();
  });
});
