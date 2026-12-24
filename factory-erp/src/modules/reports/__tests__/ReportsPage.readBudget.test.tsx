/**
 * H4 — the reports page must issue bounded, paginated queries, surface a
 * per-tab error, and disable tabs the account cannot read.
 *
 * A permission denial previously rendered as an empty page: no tab destructured
 * `error`, so a rejected query and a genuinely empty collection looked alike.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, act, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, type ReactNode } from 'react';

const permissions = vi.hoisted(() => ({ set: ['reports:read', 'reports:export'] as string[] }));
const services = vi.hoisted(() => ({
  listStockLevels: vi.fn(),
  listProductionOrders: vi.fn(),
  listInspectionsPage: vi.fn(),
  listNcrsPage: vi.fn(),
  listPurchaseOrders: vi.fn(),
  kpis: vi.fn(),
  getById: vi.fn(),
}));

vi.mock('../../../services/InventoryService', () => ({ inventoryService: { listStockLevels: services.listStockLevels } }));
vi.mock('../../../services/ProductionService', () => ({ productionService: { listProductionOrders: services.listProductionOrders } }));
vi.mock('../../../services/QualityService', () => ({
  qualityService: { listInspectionsPage: services.listInspectionsPage, listNcrsPage: services.listNcrsPage },
}));
vi.mock('../../../services/ProcurementService', () => ({ procurementService: { listPurchaseOrders: services.listPurchaseOrders } }));
vi.mock('../../../hooks/useAnalytics', () => ({ useFactoryKpis: () => ({ data: undefined, isLoading: false, error: null }) }));
vi.mock('../../../hooks/useReferenceData', () => ({
  useReferenceData: () => ({
    productName: (id: string) => id,
    warehouseName: (id: string) => id,
    supplierName: (id: string) => id,
  }),
}));
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ hasPermission: (p: string) => permissions.set.includes(p) }),
}));
vi.mock('../../../components/layout/CompanyIdentityHeader', () => ({ CompanyIdentityHeader: () => null }));
vi.mock('../components/AccountingReportComponents', () => ({
  ReportExportButton: () => null,
  AccountingReportsTab: () => createElement('div', { 'data-testid': 'accounting-tab' }),
}));

const ReportsPage = (await import('../pages/ReportsPage')).default;

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children);
  return render(createElement(ReportsPage), { wrapper });
}

async function openTab(name: RegExp): Promise<HTMLButtonElement> {
  const tab = screen.getByRole('button', { name }) as HTMLButtonElement;
  await act(async () => {
    fireEvent.click(tab);
  });
  return tab;
}

const page = (n: number) => ({ data: Array.from({ length: n }, (_, i) => ({ id: `x${i}` })), hasMore: false, lastCursor: undefined });

beforeEach(() => {
  vi.clearAllMocks();
  permissions.set = ['reports:read', 'reports:export', 'inventory:read', 'production:read', 'quality:read', 'procurement:read', 'accounting:read'];
  services.listStockLevels.mockResolvedValue(page(0));
  services.listProductionOrders.mockResolvedValue(page(0));
  services.listInspectionsPage.mockResolvedValue(page(0));
  services.listNcrsPage.mockResolvedValue(page(0));
  services.listPurchaseOrders.mockResolvedValue(page(0));
  services.getById.mockResolvedValue(null);
});

describe('H4 — reports page bounded queries', () => {
  it('the stock tab asks the paginated list for 100 rows, never getAll()', async () => {
    renderPage();
    await openTab(/^المخزون/);

    await waitFor(() => expect(services.listStockLevels).toHaveBeenCalled());
    expect(services.listStockLevels.mock.calls[0]![0]).toMatchObject({ pageSize: 100 });
  });

  it('the production tab asks the paginated list, never getAll()', async () => {
    renderPage();
    await openTab(/^الإنتاج/);
    await waitFor(() => expect(services.listProductionOrders).toHaveBeenCalled());
    expect(services.listProductionOrders.mock.calls[0]![0]).toMatchObject({ pageSize: 100 });
  });

  it('the quality tab asks both paginated lists, never getAll()', async () => {
    renderPage();
    await openTab(/^الجودة/);
    await waitFor(() => expect(services.listInspectionsPage).toHaveBeenCalled());
    await waitFor(() => expect(services.listNcrsPage).toHaveBeenCalled());
    expect(services.listInspectionsPage.mock.calls[0]![0]).toMatchObject({ pageSize: 50 });
    expect(services.listNcrsPage.mock.calls[0]![0]).toMatchObject({ pageSize: 50 });
  });

  it('the procurement tab asks the paginated list, never getAll()', async () => {
    renderPage();
    await openTab(/^المشتريات/);
    await waitFor(() => expect(services.listPurchaseOrders).toHaveBeenCalled());
    expect(services.listPurchaseOrders.mock.calls[0]![0]).toMatchObject({ pageSize: 100 });
  });

  it('never issues a query for a tab the operator cannot read', async () => {
    permissions.set = ['reports:read'];
    renderPage();
    await act(async () => {});
    expect(screen.getByRole('button', { name: /المخزون/ })).toBeTruthy();
    expect(services.listStockLevels).not.toHaveBeenCalled();
    expect(services.listProductionOrders).not.toHaveBeenCalled();
    expect(services.listInspectionsPage).not.toHaveBeenCalled();
    expect(services.listNcrsPage).not.toHaveBeenCalled();
    expect(services.listPurchaseOrders).not.toHaveBeenCalled();
  });

  it('disables and annotates a tab whose domain permission is missing', async () => {
    permissions.set = ['reports:read', 'inventory:read'];
    renderPage();
    await act(async () => {});
    const stock = screen.getByRole('button', { name: /^المخزون/ }) as HTMLButtonElement;
    const quality = screen.getByRole('button', { name: /الجودة/ }) as HTMLButtonElement;
    expect(stock.disabled).toBe(false);
    expect(quality.disabled).toBe(true);
    expect(quality.textContent).toContain('غير مصرّح');
  });

  it('blocks a denied tab from being opened and says why instead of rendering an empty report', async () => {
    permissions.set = ['reports:read'];
    renderPage();
    const stock = screen.getByRole('button', { name: /المخزون/ }) as HTMLButtonElement;
    expect(stock.disabled).toBe(true);
    expect(stock.getAttribute('title')).toContain('لا تملك صلاحية');
    await act(async () => {
      fireEvent.click(stock);
    });
    expect(screen.queryByText(/تعذّر تحميل بيانات هذا التقرير/)).toBeNull();
    expect(screen.queryByTestId('accounting-tab')).toBeNull();
  });

    it('surfaces a rejected query as an error, not an empty table', async () => {
      services.listStockLevels.mockRejectedValue(new Error('PERMISSION_DENIED: missing index'));
      renderPage();
      await openTab(/^المخزون/);
      const alert = await screen.findByRole('alert');
      // Translated, not the raw Firestore code — see errorMessages.codeMatches.
      expect(alert.textContent).toMatch(/صلاحية|فهرس/);
      expect(alert.textContent).not.toMatch(/PERMISSION_DENIED/);
    });

    it('surfaces a rejected quality query distinctly from a rejected stock query', async () => {
      services.listNcrsPage.mockRejectedValue(new Error('ncr read failed'));
      renderPage();
      await openTab(/^الجودة/);
      const alert = await screen.findByRole('alert');
      // An unmapped backend string degrades to honest Arabic instead of
      // rendering the English; the point of the test is that the tab reports a
      // failure rather than an empty report.
      expect(alert.textContent).toMatch(/[\u0600-\u06FF]/);
      expect(alert.textContent).not.toMatch(/ncr read failed/i);
    });

  it('refuses to render a report whose permission is revoked while it is open', async () => {
    const { rerender } = renderPage();
    await openTab(/^المخزون/);
    await waitFor(() => expect(services.listStockLevels).toHaveBeenCalled());

    permissions.set = ['reports:read'];
    await act(async () => {
      rerender(createElement(ReportsPage));
    });

    expect(await screen.findByText(/لا تملك صلاحية قراءة هذا التقرير/)).toBeTruthy();
  });
});
