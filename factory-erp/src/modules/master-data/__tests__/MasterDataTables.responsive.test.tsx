/**
 * Responsive column ladder + bidi isolation for the master-data list tables.
 *
 * Two defects drove this file:
 *
 *  - E5/E6 — `SuppliersPage` and `CustomersPage` render the SAME data in
 *    structurally identical tables, but only one of them hid its secondary
 *    columns. Worse, `SuppliersPage`'s ladder was INVERTED: the email returned at
 *    `lg` (1024px, exactly the width where the table still overflowed) while the
 *    phone only needed `md`. Both pages now converge on one ladder — identity
 *    (code) + name + status + actions always visible, email from `xl`, phone /
 *    credit / terms from `lg`.
 *
 *  - C13 — a Latin email in an RTL cell had no `dir`, no width bound and no
 *    `title`, so it widened the whole table and anchored against the wrong edge.
 *    `truncate` only engages on a BLOCK element, which is why the container (not
 *    an inner span) carries the truncation.
 *
 *  - C14 — `ProductsPage` / `LocationsPage` resolve a foreign key through a map
 *    built from a CAPPED page, and used to fall back to the raw 20-character
 *    Firestore id as visible cell content. It must render an em dash and keep
 *    the id in the tooltip.
 *
 * jsdom does no layout, so these assert the classes and DOM structure that
 * produce the responsive behaviour.
 */
import { render, screen, waitFor, cleanup, within, fireEvent, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import '@testing-library/jest-dom';
import type { ReactNode } from 'react';

const supplierRows = vi.hoisted(() => ({
  getAllActive: vi.fn(async () => []),
  listActive: vi.fn(),
  getById: vi.fn(),
  createWithAudit: vi.fn(),
  updateWithAudit: vi.fn(),
  softDeleteWithAudit: vi.fn(),
}));

const customerRows = vi.hoisted(() => ({
  listActive: vi.fn(),
  getById: vi.fn(),
  createWithAudit: vi.fn(),
  updateWithAudit: vi.fn(),
  softDeleteWithAudit: vi.fn(),
}));

const productRows = vi.hoisted(() => ({
  listActive: vi.fn(),
  getById: vi.fn(),
  createWithAudit: vi.fn(),
  updateWithAudit: vi.fn(),
  softDeleteWithAudit: vi.fn(),
}));

const categoryRows = vi.hoisted(() => ({
  listActive: vi.fn(),
  listForPicker: vi.fn(),
  getById: vi.fn(),
  createWithAudit: vi.fn(),
  updateWithAudit: vi.fn(),
  softDeleteWithAudit: vi.fn(),
}));

const locationRows = vi.hoisted(() => ({
  listActive: vi.fn(),
  getById: vi.fn(),
  createWithAudit: vi.fn(),
  updateWithAudit: vi.fn(),
  softDeleteWithAudit: vi.fn(),
}));

const warehouseRows = vi.hoisted(() => ({
  listActive: vi.fn(),
  getById: vi.fn(),
  createWithAudit: vi.fn(),
  updateWithAudit: vi.fn(),
  softDeleteWithAudit: vi.fn(),
}));

const exposure = vi.hoisted(() => vi.fn(async () => ({ total: 0, arOpen: 0, ordersOpen: 0 })));

vi.mock('../../../services/SuppliersService', () => ({ suppliersService: supplierRows }));
vi.mock('../../../services/CustomersService', () => ({ customersService: customerRows }));
vi.mock('../../../services/ProductsService', () => ({ productsService: productRows }));
vi.mock('../../../services/CategoriesService', () => ({
  categoriesService: categoryRows,
  CATEGORY_PICKER_PAGE_LIMIT: 25,
  CATEGORY_PICKER_MAX_LIMIT: 200,
}));
vi.mock('../../../services/LocationsService', () => ({ locationsService: locationRows }));
vi.mock('../../../services/WarehousesService', () => ({ warehousesService: warehouseRows }));
vi.mock('../../../services/CustomerInvoiceService', () => ({ customerInvoiceService: { getCustomerExposure: exposure } }));
vi.mock('../../../services/AccountingService', () => ({
  accountingSettingsService: { getSettings: vi.fn(async () => ({ currency: 'EGP' })) },
}));

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ user: { id: 'u1', email: 'u@test.com' }, hasPermission: () => true }),
}));

vi.mock('../../../components/feedback/toast/Toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));

import SuppliersPage from '../pages/SuppliersPage';
import CustomersPage from '../pages/CustomersPage';
import ProductsPage from '../pages/ProductsPage';
import LocationsPage from '../pages/LocationsPage';
import CategoriesPage from '../pages/CategoriesPage';
import WarehousesPage from '../pages/WarehousesPage';

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/master-data']}>{children}</MemoryRouter>
    </QueryClientProvider>
  );
}

/** The `<th>` whose trimmed text equals `label`. */
function headerFor(label: string): HTMLElement {
  const th = screen.getAllByRole('columnheader').find(
    (el) => el.textContent?.trim().startsWith(label),
  );
  if (!th) throw new Error(`no column header starting with "${label}"`);
  return th;
}

/** The body `<td>` in the first row, at the same column index as `label`. */
function cellForColumn(label: string): HTMLElement {
  const headers = screen.getAllByRole('columnheader');
  const index = headers.findIndex((el) => el.textContent?.trim().startsWith(label));
  if (index === -1) throw new Error(`no column header starting with "${label}"`);
  const row = screen.getAllByRole('row')[1];
  const cell = row?.children[index] as HTMLElement | undefined;
  if (!cell) throw new Error(`no body cell for column "${label}"`);
  return cell;
}

beforeEach(() => {
  vi.clearAllMocks();
  const emptyPage = { data: [], hasMore: false, lastCursor: undefined };
  supplierRows.listActive.mockResolvedValue({
    ...emptyPage,
    data: [{
      id: 'sup-1',
      code: 'SUP-001',
      name: 'مورد تجريبي',
      contactPerson: 'مسؤول',
      email: 'a.very.long.supplier.address@example-company.com',
      phone: '+966500000001',
      address: { line1: 'شارع', city: 'الرياض', country: 'SA' },
      isActive: true,
    }],
  });
  customerRows.listActive.mockResolvedValue({
    ...emptyPage,
    data: [{
      id: 'cus-1',
      code: 'CUS-001',
      name: 'عميل تجريبي',
      contactPerson: 'مسؤول',
      email: 'a.very.long.customer.address@example-company.com',
      phone: '+966500000002',
      address: { line1: 'شارع', city: 'الرياض', country: 'SA' },
      creditLimit: 1000,
      paymentTerms: 'net',
      isActive: true,
    }],
  });
  productRows.listActive.mockResolvedValue({
    ...emptyPage,
    data: [{ id: 'prd-1', code: 'PRD-001', name: 'منتج', categoryId: 'cat-missing', unit: 'قطعة', isActive: true }],
  });
  categoryRows.listForPicker.mockResolvedValue({ data: [], hasMore: false });
  locationRows.listActive.mockResolvedValue({
    ...emptyPage,
    data: [{ id: 'loc-1', code: 'LOC-001', name: 'مكان', warehouseId: 'wh-missing', isActive: true }],
  });
  warehouseRows.listActive.mockResolvedValue(emptyPage);
});

afterEach(() => cleanup());

const pagerCases = [
  ['products', ProductsPage, productRows],
  ['suppliers', SuppliersPage, supplierRows],
  ['customers', CustomersPage, customerRows],
  ['categories', CategoriesPage, categoryRows],
  ['warehouses', WarehousesPage, warehouseRows],
  ['locations', LocationsPage, locationRows],
] as const;

describe('master-data cursor pagination', () => {
  it.each(pagerCases)('%s visits every cursor and returns to the last loaded page', async (_name, Page, service) => {
    service.listActive.mockImplementation(async ({ cursor }: { cursor?: string }) => {
      const page = cursor === 'cursor-2' ? 3 : cursor === 'cursor-1' ? 2 : 1;
      return {
        data: [{ id: `row-${page}`, code: `PAGE-${page}`, name: `Row ${page}`, unit: 'kg', address: { city: 'Cairo' }, isActive: true }],
        hasMore: page < 3,
        lastCursor: `cursor-${page}`,
      };
    });
    render(<Page />, { wrapper });
    await screen.findByText('Row 1');
    expect(screen.getByRole('button', { name: 'آخر صفحة محملة' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'الصفحة التالية' }));
    await screen.findByText('Row 2');
    fireEvent.click(screen.getByRole('button', { name: 'الصفحة التالية' }));
    await screen.findByText('Row 3');
    expect(screen.getByRole('button', { name: 'الصفحة التالية' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'الصفحة الأولى' }));
    await screen.findByText('Row 1');
    fireEvent.click(screen.getByRole('button', { name: 'آخر صفحة محملة' }));
    await screen.findByText('Row 3');
    expect(service.listActive.mock.calls.slice(0, 3).map(([options]) => options.cursor)).toEqual([undefined, 'cursor-1', 'cursor-2']);
    expect(service.listActive.mock.calls.at(-1)?.[0].cursor).toBe('cursor-2');
  });

  it.each(pagerCases)('%s blocks another next click while placeholder data is displayed', async (_name, Page, service) => {
    let resolvePage!: (value: unknown) => void;
    service.listActive.mockImplementation(({ cursor }: { cursor?: string }) => cursor
      ? new Promise((resolve) => { resolvePage = resolve; })
      : Promise.resolve({ data: [{ id: 'row-1', code: 'PAGE-1', name: 'Row 1', address: { city: 'Cairo' }, isActive: true }], hasMore: true, lastCursor: 'cursor-1' }));
    render(<Page />, { wrapper });
    await screen.findByText('Row 1');
    fireEvent.click(screen.getByRole('button', { name: 'الصفحة التالية' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'الصفحة التالية' })).toBeDisabled());
    await act(async () => resolvePage({ data: [{ id: 'row-2', code: 'PAGE-2', name: 'Row 2', address: { city: 'Cairo' }, isActive: true }], hasMore: false }));
    await screen.findByText('Row 2');
    expect(service.listActive).toHaveBeenCalledTimes(2);
  });
});

describe('master-data responsive column ladder', () => {
  it('SuppliersPage: email only appears at xl, phone at lg (the inverted ladder is gone)', async () => {
    render(<SuppliersPage />, { wrapper });
    await waitFor(() => expect(screen.getByText('SUP-001')).toBeInTheDocument());

    // E5: the email used to come BACK at `lg` — the width where this 8-column
    // table is still overflowing — while the phone only needed `md`.
    expect(headerFor('البريد الإلكتروني').className).toContain('hidden xl:table-cell');
    expect(headerFor('الهاتف').className).toContain('hidden lg:table-cell');
    expect(headerFor('الهاتف').className).not.toContain('md:table-cell');
  });

  it('SuppliersPage: identity, status and actions stay visible at every width', async () => {
    render(<SuppliersPage />, { wrapper });
    await waitFor(() => expect(screen.getByText('SUP-001')).toBeInTheDocument());

    expect(headerFor('الكود').className).not.toContain('hidden');
    expect(headerFor('الاسم').className).not.toContain('hidden');
    expect(headerFor('الحالة').className).not.toContain('hidden');
  });

  it('SuppliersPage: the email cell is an LTR, truncated, titled block', async () => {
    render(<SuppliersPage />, { wrapper });
    await waitFor(() => expect(screen.getByText('SUP-001')).toBeInTheDocument());

    const email = screen.getByTitle('a.very.long.supplier.address@example-company.com');
    expect(email).toHaveAttribute('dir', 'ltr');
    expect(email.tagName).toBe('SPAN');
    // BLOCK, not inline: `truncate` inside an inline `<span>` in an
    // auto-layout `<td>` never gets a width constraint, so it never engages.
    expect(email.className).toContain('block');
    expect(email.className).toContain('truncate');
    expect(email.className).toContain('max-w-[160px]');
  });

  it('CustomersPage: converges on the SAME ladder as SuppliersPage', async () => {
    render(<CustomersPage />, { wrapper });
    await waitFor(() => expect(screen.getByText('CUS-001')).toBeInTheDocument());

    // E6: this page previously hid nothing at all, so the two master-data
    // lists over the same data behaved differently at 320–1023px.
    expect(headerFor('البريد الإلكتروني').className).toContain('hidden xl:table-cell');
    expect(headerFor('الهاتف').className).toContain('hidden lg:table-cell');
    expect(headerFor('حد الائتمان').className).toContain('hidden lg:table-cell');
    expect(headerFor('شروط الدفع').className).toContain('hidden lg:table-cell');
  });

  it('CustomersPage: the credit-limit column is numeric (text-end tabular-nums nowrap)', async () => {
    render(<CustomersPage />, { wrapper });
    await waitFor(() => expect(screen.getByText('CUS-001')).toBeInTheDocument());

    // D21: money columns line up and never wrap mid-number.
    const cls = headerFor('حد الائتمان').className;
    expect(cls).toContain('text-end');
    expect(cls).toContain('tabular-nums');
    expect(cls).toContain('whitespace-nowrap');
  });

  it('CustomersPage: the email cell is an LTR, truncated, titled block', async () => {
    render(<CustomersPage />, { wrapper });
    await waitFor(() => expect(screen.getByText('CUS-001')).toBeInTheDocument());

    const email = screen.getByTitle('a.very.long.customer.address@example-company.com');
    expect(email).toHaveAttribute('dir', 'ltr');
    expect(email.className).toContain('block');
    expect(email.className).toContain('truncate');
  });
});

describe('master-data raw-id fallbacks', () => {
  it('ProductsPage: an unresolved category renders an em dash, never a Firestore id', async () => {
    render(<ProductsPage />, { wrapper });
    await waitFor(() => expect(screen.getByText('PRD-001')).toBeInTheDocument());

    // C14: `categoryMap` is built from a capped page, so a category beyond it
    // used to print its raw id as the cell content.
    const categoryCell = cellForColumn('الفئة');
    expect(categoryCell.textContent).not.toContain('cat-missing');
    expect(categoryCell.textContent?.trim()).toBe('—');
    expect(within(categoryCell).getByTitle('cat-missing')).toBeInTheDocument();
  });

  it('LocationsPage: an unresolved warehouse renders an em dash, never a Firestore id', async () => {
    render(<LocationsPage />, { wrapper });
    await waitFor(() => expect(screen.getByText('LOC-001')).toBeInTheDocument());

    const warehouseCell = cellForColumn('المستودع');
    expect(warehouseCell.textContent).not.toContain('wh-missing');
    expect(warehouseCell.textContent?.trim()).toBe('—');
    expect(within(warehouseCell).getByTitle('wh-missing')).toBeInTheDocument();
  });
});

describe('master-data action cells', () => {
  it('SuppliersPage: row actions collapse into the shared portalled ActionsMenu', async () => {
    render(<SuppliersPage />, { wrapper });
    await waitFor(() => expect(screen.getByText('SUP-001')).toBeInTheDocument());

    // E3: three inline `h-8` text buttons were a permanent ~150px column.
    expect(screen.getAllByRole('button', { name: 'الإجراءات' }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'تعديل' })).not.toBeInTheDocument();
  });

  it('CustomersPage: row actions collapse into the shared portalled ActionsMenu', async () => {
    render(<CustomersPage />, { wrapper });
    await waitFor(() => expect(screen.getByText('CUS-001')).toBeInTheDocument());

    expect(screen.getAllByRole('button', { name: 'الإجراءات' }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'تعديل' })).not.toBeInTheDocument();
  });
});
