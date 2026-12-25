/**
 * H5 — the documents page must not load 1500+ reference rows to populate a
 * dropdown, and a documents-only account must not be denied by domain reads
 * it has no business making.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, type ReactNode } from 'react';

const FULL_PERMS = vi.hoisted(() => [
  'documents:read', 'documents:write',
  'products:read', 'customers:read', 'suppliers:read',
  'production:read', 'sales:read',
]);

const permissions = vi.hoisted(() => ({ set: [...FULL_PERMS] as string[] }));

const lists = vi.hoisted(() => ({
  products: vi.fn(),
  customers: vi.fn(),
  suppliers: vi.fn(),
  salesOrders: vi.fn(),
  productionOrders: vi.fn(),
}));
const byId = vi.hoisted(() => ({
  product: vi.fn(),
  customer: vi.fn(),
  supplier: vi.fn(),
  productionOrder: vi.fn(),
  salesOrder: vi.fn(),
}));

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({
    user: { id: 'u1', email: 'u@e.com' },
    hasPermission: (p: string) => permissions.set.includes(p),
  }),
}));

vi.mock('../hooks/useDocuments', () => ({
  useDocumentList: () => ({
    data: {
      data: [
        { id: 'd1', name: 'a.pdf', module: 'general', referenceType: 'product', referenceId: 'p-1', size: 10, uploadedBy: 'user' },
      ],
      hasMore: false,
    },
    isLoading: false,
    error: null,
  }),
  useDocument: () => ({ data: undefined }),
}));

vi.mock('../../../hooks/useCreateQueryParam', () => ({ useCreateQueryParam: () => [false, () => undefined] }));
vi.mock('../../../hooks/useProducts', () => ({ useProductList: (p: unknown) => lists.products(p) }));
vi.mock('../../../hooks/useCustomers', () => ({ useCustomerList: (p: unknown) => lists.customers(p) }));
vi.mock('../../../hooks/useSuppliers', () => ({ useSupplierList: (p: unknown) => lists.suppliers(p) }));
vi.mock('../../sales/hooks/useSales', () => ({ useSalesOrderList: (p: unknown) => lists.salesOrders(p) }));
vi.mock('../../production/hooks/useProduction', () => ({ useProductionOrderList: (p: unknown) => lists.productionOrders(p) }));

vi.mock('../../../services/ProductsService', () => ({ productsService: { getById: (id: string) => byId.product(id) } }));
vi.mock('../../../services/CustomersService', () => ({ customersService: { getById: (id: string) => byId.customer(id) } }));
vi.mock('../../../services/SuppliersService', () => ({ suppliersService: { getById: (id: string) => byId.supplier(id) } }));
vi.mock('../../../services/ProductionService', () => ({ productionService: { productionOrders: { getById: (id: string) => byId.productionOrder(id) } } }));
vi.mock('../../../services/SalesService', () => ({ salesService: { salesOrders: { getById: (id: string) => byId.salesOrder(id) } } }));
vi.mock('../../../services/DocumentService', () => ({ documentService: { getDownloadUrl: vi.fn(), deleteDocument: vi.fn() } }));

vi.mock('../stores/documentStore', () => ({
  useDocumentStore: () => ({
    currentFile: null, isUploading: false, isDownloading: false, isDeleting: false,
    setCurrentFile: vi.fn(), uploadDocument: vi.fn(), clearCurrentFile: vi.fn(),
  }),
}));

const DocumentsPage = (await import('../pages/DocumentsPage')).default;

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return createElement(QueryClientProvider, { client: qc }, children);
}

const page = (n: number) => ({ data: Array.from({ length: n }, (_, i) => ({ id: `x${i}`, code: `C${i}`, name: `N${i}` })), hasMore: false });

function renderPage() {
  return render(createElement(DocumentsPage), { wrapper });
}

beforeEach(() => {
  vi.clearAllMocks();
  permissions.set = [...FULL_PERMS];
  lists.products.mockReturnValue({ data: undefined });
  lists.customers.mockReturnValue({ data: undefined });
  lists.suppliers.mockReturnValue({ data: undefined });
  lists.salesOrders.mockReturnValue({ data: undefined });
  lists.productionOrders.mockReturnValue({ data: undefined });
  byId.product.mockResolvedValue({ id: 'p-1', code: 'P1', name: 'Widget' });
  byId.customer.mockResolvedValue({ id: 'c-1', code: 'C1', name: 'Acme' });
  byId.supplier.mockResolvedValue({ id: 's-1', code: 'S1', name: 'Supplier' });
  byId.productionOrder.mockResolvedValue(null);
  byId.salesOrder.mockResolvedValue(null);
});

function listParams(hook: { mock: { calls: unknown[][] } }): Array<{ pageSize?: number; enabled?: boolean; search?: string }> {
  return hook.mock.calls.map((c) => (c[0] ?? {}) as { pageSize?: number; enabled?: boolean; search?: string });
}

describe('H5 — documents page reference lookups', () => {
  it('leaves every reference-list query disabled until the picker asks for it', () => {
    renderPage();
    for (const hook of [lists.products, lists.customers, lists.suppliers, lists.salesOrders, lists.productionOrders]) {
      for (const params of listParams(hook)) expect(params.enabled).toBe(false);
    }
  });

  it('never asks for a 500-row reference list', () => {
    renderPage();
    for (const hook of [lists.products, lists.customers, lists.suppliers, lists.salesOrders, lists.productionOrders]) {
      for (const params of listParams(hook)) {
        expect(params.pageSize ?? 0).toBeLessThanOrEqual(100);
      }
    }
  });

  it('resolves a row label with a single-document read, not a list download', async () => {
    renderPage();
    await waitFor(() => expect(byId.product).toHaveBeenCalledWith('p-1'));
    expect(byId.product).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/Widget/)).toBeTruthy();
  });

  it('does not read a reference the account has no permission to read', async () => {
    permissions.set = ['documents:read', 'documents:write'];
    renderPage();
    await new Promise((r) => setTimeout(r, 20));
    expect(byId.product).not.toHaveBeenCalled();
    expect(byId.customer).not.toHaveBeenCalled();
    expect(byId.supplier).not.toHaveBeenCalled();
    expect(byId.productionOrder).not.toHaveBeenCalled();
    expect(byId.salesOrder).not.toHaveBeenCalled();
  });

  it('renders the documents list for a documents-only account instead of failing', async () => {
    permissions.set = ['documents:read', 'documents:write'];
    renderPage();
    expect(await screen.findByText('a.pdf')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('does not use the full sales-orders download hook', () => {
    renderPage();
    for (const params of listParams(lists.salesOrders)) expect(params.enabled).toBe(false);
  });
});

/*
  D5 / E3 — the document row.
  - Both `truncate`d lines had NO `title`, so an ellipsised filename was
    permanently unreadable.
  - The three action buttons were 28px tall (`h-7`) with no focus ring, and the
    row was a non-wrapping flex, so at 320px the filename was squeezed to nothing
    or the row overflowed the page.
*/
describe('D5 — document row truncation and hit areas', () => {
  it('pairs every truncated line with a title carrying the full text', async () => {
    const { container } = renderPage();
    const name = await screen.findByText('a.pdf');

    const truncated = Array.from(container.querySelectorAll<HTMLElement>('.truncate'));
    expect(truncated.length).toBeGreaterThan(0);
    for (const el of truncated) {
      expect(el.getAttribute('title')).toBeTruthy();
      expect(el.getAttribute('title')).toBe(el.textContent?.trim());
    }
    // The filename line specifically.
    expect(name.className).toContain('truncate');
    expect(name.getAttribute('title')).toBe('a.pdf');
  });

  it('wraps the row and gives every action a 44px touch target with a focus ring', async () => {
    const { container } = renderPage();
    await screen.findByText('a.pdf');

    const row = screen.getByText('a.pdf').closest('div.flex')!;
    expect(row.className).toContain('flex-wrap');
    // The filename column must be allowed to shrink (and take a full row below
    // sm) instead of being squeezed by the action group.
    const nameColumn = screen.getByText('a.pdf').parentElement!;
    expect(nameColumn.className).toContain('min-w-0');
    expect(nameColumn.className).toContain('basis-full');

    for (const label of ['عرض', 'تحميل', 'حذف']) {
      const button = screen.getByRole('button', { name: label });
      expect(button.className).toContain('min-h-[44px]');
      expect(button.className).toContain('sm:min-h-7');
      expect(button.className).toContain('focus-visible:ring-2');
    }

    const actions = screen.getByRole('button', { name: 'عرض' }).parentElement!;
    expect(actions.className).toContain('flex-wrap');
    expect(container).toBeTruthy();
  });
});
