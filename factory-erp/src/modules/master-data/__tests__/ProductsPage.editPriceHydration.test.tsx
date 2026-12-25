/**
 * TASK #2 — `ProductsPage.openEdit` must hydrate the stored prices.
 *
 * `openEdit` reset the form with code/name/categoryId/unit/abcClass/description/
 * barcode/notes/packageSize/packageUnit and silently DROPPED `unitPrice` and
 * `costPrice`. Both are REQUIRED by `productFormSchema` (`.min(0)`, no default in
 * the `useForm` defaultValues), so every edit of an unrelated field:
 *   - showed two blank price boxes, and
 *   - either failed validation or — worse — saved a default over a real price.
 *
 * The category-picker suite never caught this because its "save" test fills both
 * prices by hand to make CREATE succeed.
 *
 * Hydration only: no change to `.min(0)`, no new default, no new validation, no
 * required/optional change.
 */
import { render, screen, waitFor, fireEvent, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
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
  setActive: vi.fn(),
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

const CATEGORY = { id: 'cat-1', name: 'Raw Materials', isActive: true };

/** A product whose prices are unmistakably non-zero and non-round. */
const STORED_PRODUCT = {
  id: 'p-1',
  code: 'PRD-0001',
  name: 'Hex Bolt M8',
  categoryId: 'cat-1',
  unit: 'pcs',
  unitPrice: 137.5,
  costPrice: 61.25,
  itemType: 'raw_material' as const,
  isActive: true,
  description: 'Stainless, 60mm',
  barcode: '6281000000017',
  notes: 'Bulk discount applies',
  packageSize: 200,
  packageUnit: 'box',
};

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/master-data/products']}>{children}</MemoryRouter>
    </QueryClientProvider>
  );
}

function inputFor(name: string): HTMLInputElement | HTMLTextAreaElement {
  const el = document.body.querySelector(`[name="${name}"]`);
  if (!el) throw new Error(`no control registered for ${name}`);
  return el as HTMLInputElement | HTMLTextAreaElement;
}

function numberValue(name: string): string {
  // The form is uncontrolled (`register`), so read the DOM value the user sees.
  // `type="number"` inputs normalise `137.50` to `"137.5"`, hence the numeric
  // expectations rather than a raw echo of the seed.
  return inputFor(name).value;
}

async function openEditDialog() {
  const trigger = await screen.findByRole('button', { name: 'الإجراءات' }, { timeout: 20000 });
  fireEvent.click(trigger);
  const editItem = await screen.findByRole('menuitem', { name: 'تعديل' }, { timeout: 20000 });
  fireEvent.click(editItem);
  return waitFor(() => screen.getByRole('dialog'), { timeout: 20000 });
}

beforeEach(() => {
  vi.clearAllMocks();
  categories.listForPicker.mockResolvedValue({ data: [CATEGORY], hasMore: false });
  categories.getById.mockImplementation(async (id: string) => (id === CATEGORY.id ? CATEGORY : null));
  products.listActive.mockResolvedValue({ data: [STORED_PRODUCT], hasMore: false, lastCursor: undefined });
  products.getById.mockImplementation(async (id: string) => (id === STORED_PRODUCT.id ? STORED_PRODUCT : null));
  products.updateWithAudit.mockResolvedValue({ id: STORED_PRODUCT.id });
  products.createWithAudit.mockResolvedValue({ id: 'new-1' });
});

// Explicit teardown: without it a previous test's mounted tree survives into the
// next one, which makes the second render's pickers ambiguous under load.
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('ProductsPage edit dialog — price hydration', () => {
  it('REGRESSION: shows the stored unitPrice and costPrice when editing', async () => {
    render(<ProductsPage />, { wrapper });
    await openEditDialog();

    // RED before the fix: both boxes rendered empty, because `openEdit`'s
    // `form.reset` never mentioned either field.
    await waitFor(() => expect(inputFor('unitPrice').value).not.toBe(''));
    expect(numberValue('unitPrice')).toBe('137.5');
    expect(numberValue('costPrice')).toBe('61.25');
  }, 40000);

  it('an unrelated edit preserves both prices instead of writing a default over them', async () => {
    render(<ProductsPage />, { wrapper });
    await openEditDialog();

    // Change ONLY the description — the two price fields are never touched.
    fireEvent.change(inputFor('description'), { target: { value: 'Stainless, 65mm' } });

    const save = within_dialogButtons().at(-1) as HTMLButtonElement;
    fireEvent.click(save);

    await waitFor(() => expect(products.updateWithAudit).toHaveBeenCalled(), { timeout: 20000 });
    // `updateWithAudit(id, values, userId, userEmail)` — the payload is arg 2.
    expect(products.updateWithAudit.mock.calls[0]?.[0]).toBe(STORED_PRODUCT.id);
    const sent = products.updateWithAudit.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(sent.unitPrice).toBe(137.5);
    expect(sent.costPrice).toBe(61.25);
    expect(sent.description).toBe('Stainless, 65mm');
    expect(products.createWithAudit).not.toHaveBeenCalled();
  }, 40000);

  it('hydrates a DECLARED zero cost as 0, not as a blank field', async () => {
    products.listActive.mockResolvedValue({
      data: [{ ...STORED_PRODUCT, id: 'p-2', code: 'PRD-0002', costPrice: 0 }],
      hasMore: false,
      lastCursor: undefined,
    });
    render(<ProductsPage />, { wrapper });
    await openEditDialog();

    // A free give-away is a REAL value and must round-trip as `0`, distinct
    // from the blank that meant "no value loaded".
    expect(numberValue('costPrice')).toBe('0');
    expect(numberValue('unitPrice')).toBe('137.5');
  }, 40000);

  it('still hydrates the fields it already handled', async () => {
    render(<ProductsPage />, { wrapper });
    await openEditDialog();

    expect(inputFor('code').value).toBe('PRD-0001');
    expect(inputFor('name').value).toBe('Hex Bolt M8');
    expect(inputFor('barcode').value).toBe('6281000000017');
    expect(inputFor('description').value).toBe('Stainless, 60mm');
  }, 40000);
});

function within_dialogButtons(): HTMLElement[] {
  const dialog = screen.getByRole('dialog');
  return Array.from(dialog.querySelectorAll('button'));
}

describe('ProductsPage status toggle', () => {
  it('deactivates a product through the audited action and the confirm dialog', async () => {
    products.setActive.mockResolvedValue(undefined);
    render(<ProductsPage />, { wrapper });

    const trigger = await screen.findByRole('button', { name: 'الإجراءات' }, { timeout: 20000 });
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'تعطيل' }, { timeout: 20000 }));

    // Confirm dialog: the destructive action states the consequence.
    const dialog = await screen.findByRole('dialog', { timeout: 20000 });
    expect(dialog.textContent).toContain('لن يظهر في قوائم الاختيار');
    const confirm = Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'تعطيل');
    expect(confirm).toBeDefined();
    fireEvent.click(confirm!);

    await waitFor(
      () => expect(products.setActive).toHaveBeenCalledWith(STORED_PRODUCT.id, false, 'u1', 'u@test.com'),
      { timeout: 20000 },
    );
  }, 40000);
});