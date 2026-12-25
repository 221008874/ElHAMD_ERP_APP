/**
 * The product form's category field is a searchable picker, not a fixed page.
 *
 * It used to be fed one un-searchable bounded page of categories, so any
 * category outside that page — a row created after the page loaded, or one
 * whose name sorts past the page end — could not be selected at all, and the
 * required field then blocked the save with no explanation. Typing in the
 * picker's own search box now reaches the list hook, and a rejected read is
 * reported instead of being rendered as an empty dropdown.
 */
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import type { ReactNode } from 'react';

const categories = vi.hoisted(() => ({
  listForPicker: vi.fn(),
  getById: vi.fn(),
  createWithAudit: vi.fn(),
  updateWithAudit: vi.fn(),
  softDeleteWithAudit: vi.fn(),
}));

const products = vi.hoisted(() => ({
  listActive: vi.fn(),
  getById: vi.fn(),
  createWithAudit: vi.fn(),
  updateWithAudit: vi.fn(),
  softDeleteWithAudit: vi.fn(),
}));

vi.mock('../../../services/CategoriesService', () => ({
  categoriesService: categories,
  CATEGORY_PICKER_PAGE_LIMIT: 25,
  CATEGORY_PICKER_MAX_LIMIT: 200,
}));

vi.mock('../../../services/ProductsService', () => ({ productsService: products }));
vi.mock('../../../services/AccountingService', () => ({
  accountingSettingsService: { getSettings: vi.fn(async () => ({ currency: 'EGP' })) },
}));
vi.mock('../../../services/SuppliersService', () => ({
  suppliersService: { getAllActive: vi.fn(async () => []) },
}));

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ user: { id: 'u1', email: 'u@test.com' }, hasPermission: () => true }),
}));

vi.mock('../../../components/feedback/toast/Toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));

import ProductsPage from '../pages/ProductsPage';

const ALPHA = Array.from({ length: 200 }, (_, i) => ({
  id: `cat-a${i}`,
  name: `Alpha-${String(i).padStart(3, '0')}`,
  isActive: true,
}));
const JUST_CREATED = { id: 'cat-z', name: 'Zulu-9999', isActive: true };
const DEACTIVATED = { id: 'cat-off', name: 'Yankee-0001', isActive: false };
const CATALOGUE = [...ALPHA, JUST_CREATED, DEACTIVATED];

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/master-data/products?create=1']}>{children}</MemoryRouter>
    </QueryClientProvider>
  );
}

function renderPage() {
  return render(<ProductsPage />, { wrapper });
}

function fieldFor(name: string): HTMLElement {
  const select = document.body.querySelector(`select[name="${name}"]`);
  if (!select) throw new Error(`no control registered for ${name}`);
  return select.parentElement as HTMLElement;
}

function triggerFor(name: string): HTMLButtonElement {
  const trigger = fieldFor(name).querySelector('button[aria-haspopup="listbox"]');
  if (!trigger) throw new Error(`no picker trigger for ${name}`);
  return trigger as HTMLButtonElement;
}

function searchBoxFor(_name: string): HTMLInputElement {
  // `screen`, not the field container. The search box is part of the portalled
  // panel (see `optionsFor` below), so it is no longer a descendant of the
  // SelectField element. The `_name` parameter is retained so existing call
  // sites keep their intent.
  const box = screen.getByPlaceholderText(/بحث بالاسم أو الكود/);
  if (!box) throw new Error(`no search box for ${_name}`);
  return box as HTMLInputElement;
}

function optionsFor(_name: string): HTMLElement[] {
  // `screen`, not the field container. The open option list is portalled out of
  // the SelectField so that a scrolling ancestor (`FormDialog`'s body is
  // `overflow-y-auto`) cannot clip it — the previous in-field list was sliced in
  // half for any picker near the bottom of the form. Inside a dialog the panel
  // is portalled to the DIALOG element rather than to `document.body`, because
  // `aria-modal` makes anything outside the dialog inert to assistive tech.
  //
  // Scoped to the single open listbox so that, when one picker is opened while
  // another's list is still mounted, options from both are not merged.
  const listboxes = screen.queryAllByRole('listbox');
  if (listboxes.length === 0) return [];
  return within(listboxes[listboxes.length - 1]!).queryAllByRole('option');
}

function namedOption(name: string, field: string): HTMLElement {
  const hit = optionsFor(field).find((o) => o.textContent?.includes(name));
  if (!hit) throw new Error(`${name} is not offered`);
  return hit;
}

async function openPicker(field: string) {
  fireEvent.click(triggerFor(field));
  await waitFor(() => expect(optionsFor(field).length).toBeGreaterThan(0));
}

async function openCreateDialog() {
  return waitFor(() => screen.getByRole('dialog'));
}

async function pickJustCreatedCategory() {
  await openPicker('categoryId');
  expect(optionsFor('categoryId').some((o) => o.textContent?.includes('Zulu-9999'))).toBe(false);
  fireEvent.change(searchBoxFor('categoryId'), { target: { value: 'Zulu' } });
  const target = await waitFor(() => namedOption('Zulu-9999', 'categoryId'), { timeout: 3000 });
  fireEvent.click(target);
}

beforeEach(() => {
  vi.clearAllMocks();
  categories.listForPicker.mockImplementation(async ({ search, limit }: { search?: string; limit?: number }) => {
    const term = (search ?? '').trim().toLowerCase();
    const cap = limit ?? 25;
    const rows = CATALOGUE.filter((c) => c.isActive !== false && (!term || c.name.toLowerCase().startsWith(term)));
    return { data: rows.slice(0, cap), hasMore: rows.length > cap };
  });
  categories.getById.mockImplementation(async (id: string) => CATALOGUE.find((c) => c.id === id) ?? null);
  products.listActive.mockResolvedValue({ data: [], hasMore: false, lastCursor: undefined });
  products.getById.mockResolvedValue(null);
  products.createWithAudit.mockResolvedValue({ id: 'p1' });
});

describe('product form category picker', () => {
  it('selects a category that is not on the loaded page once the user searches for it', async () => {
    renderPage();
    await openCreateDialog();
    await pickJustCreatedCategory();

    await waitFor(
      () => expect(categories.listForPicker).toHaveBeenCalledWith({ search: 'Zulu', limit: 25 }),
      { timeout: 3000 },
    );
    const selected = document.body.querySelector('select[name="categoryId"]') as HTMLSelectElement;
    expect(selected.value).toBe('cat-z');
    expect(triggerFor('categoryId').textContent).toContain('Zulu-9999');
  }, 20000);

  it('saves the searched category on the product, not a placeholder', async () => {
    renderPage();
    await openCreateDialog();
    await pickJustCreatedCategory();

    fireEvent.change(document.body.querySelector('input[name="name"]') as HTMLInputElement, {
      target: { value: 'Runner product' },
    });
    fireEvent.change(document.body.querySelector('input[name="unitPrice"]') as HTMLInputElement, {
      target: { value: '10' },
    });
    fireEvent.change(document.body.querySelector('input[name="costPrice"]') as HTMLInputElement, {
      target: { value: '7' },
    });
    await openPicker('unit');
    fireEvent.click(optionsFor('unit')[1] as HTMLElement);

    // The item type is required: it is what keeps materials out of the
    // finished-product pickers, so a product cannot be saved unclassified.
    await openPicker('itemType');
    fireEvent.click(optionsFor('itemType')[0] as HTMLElement);

    fireEvent.click(within(screen.getByRole('dialog')).getAllByRole('button').at(-1) as HTMLButtonElement);

    await waitFor(() => expect(products.createWithAudit).toHaveBeenCalled(), { timeout: 3000 });
    expect(products.createWithAudit.mock.calls[0]?.[0]).toMatchObject({ categoryId: 'cat-z', name: 'Runner product' });
  }, 20000);

  it('never asks the picker for more than the capped page, and never without a limit', async () => {
    renderPage();
    await openCreateDialog();

    await waitFor(() => expect(categories.listForPicker).toHaveBeenCalled());
    expect(categories.listForPicker.mock.calls.length).toBeGreaterThan(0);
    for (const [options] of categories.listForPicker.mock.calls as Array<[{ search: string; limit: number }]>) {
      expect(options.limit).toBeGreaterThan(0);
      expect(options.limit).toBeLessThanOrEqual(200);
    }
  });

  it('reports a rejected category read instead of rendering an empty dropdown', async () => {
    categories.listForPicker.mockRejectedValue(new Error('FAILED_PRECONDITION: the query requires an index'));
    renderPage();
    await openCreateDialog();

    const alert = await screen.findByRole('alert', {}, { timeout: 3000 });
    // The missing-index cause is reported in Arabic. This previously asserted
    // the raw Firestore code `FAILED_PRECONDITION` reached the screen, which is
    // exactly the internal-identifier leak `errorMessages.ts` exists to stop.
    expect(alert.textContent).toMatch(/فهرس/);
    expect(alert.textContent).not.toMatch(/FAILED_PRECONDITION/);
  });

  /**
   * The picker is read unconditionally but the route guard only declares
   * `products:read`, so a role without `categories:read` is refused mid-render.
   * The raw Firestore string ("Missing or insufficient permissions") names
   * neither the read nor the permission, so it has to be replaced with one that
   * names the missing grant.
   */
  it('names the missing categories:read grant rather than leaking the raw Firestore message', async () => {
    const denied = Object.assign(new Error('Missing or insufficient permissions.'), {
      code: 'permission-denied',
    });
    categories.listForPicker.mockRejectedValue(denied);
    renderPage();
    await openCreateDialog();

    const alert = await screen.findByRole('alert', {}, { timeout: 3000 });
    expect(alert.textContent).toContain('categories:read');
    expect(alert.textContent).not.toContain('Missing or insufficient permissions');
  }, 20000);
});
