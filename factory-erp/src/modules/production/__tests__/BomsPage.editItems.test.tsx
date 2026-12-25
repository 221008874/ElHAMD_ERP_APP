/**
 * The BOM material list must be EDITABLE.
 *
 * It was create-only: `BomUpdate` existed in the types but nothing called it, the
 * list offered no edit action, and the revision dialog copied the items verbatim
 * ("ستنسخ هذه المراجعة البنود الحالية كما هي دون تعديل") so it could not change
 * them either. A wrong recipe therefore had no correction path at all.
 *
 * These tests drive the real list + form to prove the path is reachable and that
 * an edit round-trips the stored lines back into the form.
 */
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, test, beforeEach, afterEach, expect, vi } from 'vitest';
import '@testing-library/jest-dom';
import BomsPage from '../pages/BomsPage';

const hasPermission = vi.hoisted(() => vi.fn(() => true));
const updateMutate = vi.hoisted(() => vi.fn(async () => {}));
const createMutate = vi.hoisted(() => vi.fn(async () => {}));

const boms = vi.hoisted(() => [
  {
    id: 'bom-active',
    productId: 'fg-1',
    name: 'خلطة نشطة',
    version: '1.0',
    status: 'active',
    items: [
      { productId: 'comp-1', productCode: 'C1', productName: 'سكر', quantity: 2, unit: 'kg', unitCost: 25 },
    ],
    totalCost: 50,
    notes: 'ملاحظة',
    plantId: '',
    effectiveFrom: null,
    effectiveTo: null,
  },
  {
    id: 'bom-archived',
    productId: 'fg-1',
    name: 'خلطة مؤرشفة',
    version: '1.0',
    status: 'archived',
    items: [
      { productId: 'comp-1', productCode: 'C1', productName: 'سكر', quantity: 2, unit: 'kg', unitCost: 25 },
    ],
    totalCost: 50,
    notes: '',
    plantId: '',
    effectiveFrom: null,
    effectiveTo: null,
  },
]);

const products = vi.hoisted(() => [
  { id: 'fg-1', code: 'FG-1', name: 'منتج', unit: 'kg', costPrice: 10 },
  { id: 'comp-1', code: 'C1', name: 'سكر', unit: 'kg', costPrice: 25 },
  { id: 'comp-2', code: 'C2', name: 'زيت', unit: 'kg', costPrice: 105 },
]);

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ hasPermission, user: { id: 'u1', email: 'u@x.test' } }),
}));

vi.mock('firebase/firestore', () => ({}));
vi.mock('../../../lib/firebase', () => ({ auth: {}, db: {} }));
vi.mock('../../../components/feedback/toast/Toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
// The form reads the configured company currency to seed a component's cost.
// 'EGP' rather than null, so the currency field is valid and the form can save.
vi.mock('../../../hooks/useBaseCurrency', () => ({ useBaseCurrency: () => 'EGP' }));

vi.mock('../hooks/useProduction', () => {
  const mutation = (fn?: unknown) => ({ mutateAsync: fn ?? (async () => {}), isPending: false });
  return {
    useBomList: () => ({ data: { data: boms, hasMore: false }, isLoading: false, error: null, refetch: vi.fn() }),
    useCreateBom: () => mutation(createMutate),
    useUpdateBom: () => mutation(updateMutate),
    useActivateBom: () => mutation(),
    useArchiveBom: () => mutation(),
    useActiveBoms: () => ({ data: [] }),
    useOpenOrdersByBom: () => ({ data: undefined }),
    // The revisions + cost-sheet dialogs are rendered by this page and pull
    // their hooks from here, so they must exist even though these tests never
    // open them.
    useRevisionsByBom: () => ({ data: [], isLoading: false }),
    useCreateBomRevision: () => mutation(),
    useApproveBomRevision: () => mutation(),
    useSupersedeBomRevision: () => mutation(),
  };
});

// The product picker feed. Without this the line picker has no options and a
// stored component renders as the "اختر المنتج" placeholder instead of its
// label — the form cannot show what it is editing.
vi.mock('../../../hooks/useProducts', () => ({
  useProductList: () => ({ data: { data: products, hasMore: false } }),
}));

vi.mock('../../../hooks/useReferenceOptions', () => ({
  useReferenceData: () => ({ warehousesMap: new Map(), productsMap: new Map() }),
  // The real hook returns the loaded rows plus anything it had to resolve by id.
  // Returning `[]` left the line picker with no options, so a stored component
  // rendered as the "اختر المنتج" placeholder instead of its label.
  useSelectedReferences: ({ rows }: { rows?: unknown[] }) => rows ?? [],
}));

vi.mock('../../../hooks/useCostCenters', () => ({ useCostCenterList: () => ({ data: { data: [] } }) }));

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <BomsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

/** The row whose action buttons we want. */
function rowFor(name: string): HTMLElement {
  const cell = screen.getByText(name).closest('tr');
  if (!cell) throw new Error(`no row for ${name}`);
  return cell as HTMLElement;
}

describe('BomsPage — editing the material list', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hasPermission.mockReturnValue(true);
  });
  afterEach(() => cleanup());

  test('offers an edit action on a non-archived BOM', () => {
    renderPage();
    expect(within(rowFor('خلطة نشطة')).getByText('تعديل البنود')).toBeInTheDocument();
  });

  test('offers NO edit action on an archived BOM — the recipe is frozen', () => {
    renderPage();
    expect(within(rowFor('خلطة مؤرشفة')).queryByText('تعديل البنود')).not.toBeInTheDocument();
  });

  test('opens the form pre-filled with the stored lines and cost', async () => {
    renderPage();
    fireEvent.click(within(rowFor('خلطة نشطة')).getByText('تعديل البنود'));

    // The stored component and its unit cost come back into the form — the
    // whole point: editing must start from what is stored, not from blanks.
    await waitFor(() => expect(screen.getByLabelText('اسم القائمة')).toHaveValue('خلطة نشطة'));
    expect(screen.getByLabelText('الإصدار')).toHaveValue('1.0');
    const costs = screen.getAllByLabelText('تكلفة الوحدة') as HTMLInputElement[];
    expect(costs).toHaveLength(1);
    expect(costs[0]).toHaveValue(25);
    // The stored COMPONENT came back, not a blank line. `SelectField` is a
    // button trigger (its label points at `select-…-button`), so the assertion
    // is on the rendered label rather than a `.value`.
    const pickers = screen.getAllByLabelText('منتج البند');
    expect(pickers).toHaveLength(1);
    expect(pickers[0]!.textContent).toMatch(/سكر/);
  });

  test('saving calls updateBom with the edited lines and NO client total', async () => {
    renderPage();
    fireEvent.click(within(rowFor('خلطة نشطة')).getByText('تعديل البنود'));
    await waitFor(() => expect(screen.getByLabelText('اسم القائمة')).toHaveValue('خلطة نشطة'));

    const costs = screen.getAllByLabelText('تكلفة الوحدة') as HTMLInputElement[];
    fireEvent.change(costs[0]!, { target: { value: '30' } });
    fireEvent.change(screen.getByLabelText('الإصدار'), { target: { value: '2.0' } });

    const save = screen.getByRole('button', { name: 'حفظ' });
    fireEvent.click(save);

    await waitFor(() => expect(updateMutate).toHaveBeenCalledTimes(1));
    const payload = updateMutate.mock.calls[0]![0];
    expect(payload.id).toBe('bom-active');
    expect(payload.data.version).toBe('2.0');
    expect(payload.data.items[0]).toMatchObject({ productId: 'comp-1', unitCost: 30 });
    // totalCost is derived server-side; the client must not send one.
    expect(payload.data).not.toHaveProperty('totalCost');
  });

  test('does not call createBom when editing', async () => {
    renderPage();
    fireEvent.click(within(rowFor('خلطة نشطة')).getByText('تعديل البنود'));
    await waitFor(() => expect(screen.getByLabelText('اسم القائمة')).toHaveValue('خلطة نشطة'));
    fireEvent.click(screen.getByRole('button', { name: 'حفظ' }));

    await waitFor(() => expect(updateMutate).toHaveBeenCalledTimes(1));
    expect(createMutate).not.toHaveBeenCalled();
  });

  test('withholds the edit action from a read-only role', () => {
    hasPermission.mockReturnValue(false);
    renderPage();
    expect(screen.queryByText('تعديل البنود')).not.toBeInTheDocument();
  });
});