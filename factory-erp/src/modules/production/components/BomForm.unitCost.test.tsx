/**
 * The BOM line cost must come from the product master, not from retyping it.
 *
 * The defect: `handleProductSelect` read four fields off the selected `Product`
 * and discarded the fifth, so every component line needed its cost keyed in by
 * hand even though `Product.costPrice` was already in scope. The user had to
 * re-enter, per line, a figure the app already held — and the sibling forms
 * (`PurchaseOrderForm:121`, `GoodsReceiptForm:117`, `RequisitionForm:69`) all
 * auto-filled theirs from the same object.
 *
 * The precedence asserted here MIRRORS `MaterialCostingService:84`, which
 * prefers `Product.costPrice` when > 0 and falls back to `BomItem.unitCost`
 * only when it is 0 or missing. If the form showed a figure the costing stage
 * would overrule, the BOM would look priced while booking differently.
 */
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { describe, test, afterEach, expect, vi } from 'vitest';
import '@testing-library/jest-dom';
import { BomForm } from './BomForm';

// `./BomForm` reaches ProductsService -> BaseService -> src/lib/firebase.ts,
// which builds a Firestore client at IMPORT time.
vi.mock('../../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

afterEach(() => cleanup());

/** comp-1 has a master cost; comp-2 has none (costPrice 0 — a real case). */
const products = [
  { id: 'comp-1', code: 'C1', name: 'Component One', unit: 'pcs', costPrice: 42.5 },
  { id: 'comp-2', code: 'C2', name: 'Component Two', unit: 'kg', costPrice: 0 },
] as never[];

const productOptions = [
  { value: 'comp-1', label: 'C1 — Component One' },
  { value: 'comp-2', label: 'C2 — Component Two' },
];

function costInputs(): HTMLInputElement[] {
  return screen.getAllByLabelText('تكلفة الوحدة') as unknown as HTMLInputElement[];
}

function addLine(): void {
  fireEvent.click(screen.getByRole('button', { name: '+ إضافة عنصر' }));
}

/**
 * `SelectField` is NOT a native `<select>` — it is a button trigger with a
 * hidden native select for form submission, so `fireEvent.change` on it is a
 * no-op and the picker has to be driven through its listbox, exactly as
 * `SupplierInvoicesPage.lineForm.test.tsx` does.
 */
function linePickerButtons(): HTMLElement[] {
  return screen
    .getAllByLabelText('منتج البند')
    .map((el) => el.querySelector<HTMLElement>('button[aria-haspopup="listbox"]') ?? el);
}

async function pickComponent(index: number, label: RegExp): Promise<void> {
  fireEvent.click(linePickerButtons()[index]!);
  const option = await screen.findByRole('option', { name: label });
  fireEvent.click(option);
}

function renderForm(items: unknown[] = []) {
  const onSave = vi.fn();
  render(
    <BomForm
      onSave={onSave}
      productOptions={productOptions}
      products={products}
      defaultValues={items.length ? ({ items } as never) : undefined}
    />,
  );
  return { onSave };
}

describe('BomForm auto-fills the line cost from the product master', () => {
  test('picking a product fills its costPrice — the retyping this removes', async () => {
    renderForm();
    addLine();

    await pickComponent(0, /Component One/);

    await waitFor(() => expect(costInputs()[0]).toHaveValue(42.5));
  });

  test('leaves the cost unset when the product has no inventory cost', async () => {
    renderForm();
    addLine();

    await pickComponent(0, /Component Two/);

    // costPrice 0 means "unknown", not "free" — the field must stay empty for
    // the user to fill, not render a confident 0 that books material at zero.
    await waitFor(() => expect(costInputs()[0]).toHaveValue(null));
  });

  test('does NOT overwrite a cost the user typed by hand', async () => {
    renderForm();
    addLine();
    await pickComponent(0, /Component Two/);

    fireEvent.change(costInputs()[0]!, { target: { value: '7.25' } });
    await waitFor(() => expect(costInputs()[0]).toHaveValue(7.25));

    // Re-picking must not discard a deliberate figure.
    await pickComponent(0, /Component One/);

    expect(costInputs()[0]).toHaveValue(7.25);
  });

  test('re-picking a different product replaces the previous AUTO-filled cost', async () => {
    renderForm();
    addLine();
    await pickComponent(0, /Component One/);
    await waitFor(() => expect(costInputs()[0]).toHaveValue(42.5));

    // comp-2 has no master cost, so the untouched auto-fill must not linger on
    // the new product's line.
    await pickComponent(0, /Component Two/);

    await waitFor(() => expect(costInputs()[0]).toHaveValue(null));
  });

  test('keeps an existing line cost on edit instead of re-seeding it', async () => {
    // Opening a BOM for revision must not overwrite the stored snapshot with
    // today's master cost — that is what makes the cost sheet's stale-price
    // warning meaningful.
    renderForm([
      { productId: 'comp-1', productCode: 'C1', productName: 'Component One', quantity: 2, unit: 'pcs', unitCost: 5 },
    ]);

    expect(costInputs()[0]).toHaveValue(5);
  });
});

describe('BomForm reports where the cost comes from', () => {
  test('presents an auto-filled cost as a SUGGESTION that will be saved as entered', async () => {
    renderForm();
    addLine();
    await pickComponent(0, /Component One/);

    // The wording matters, not just its presence. `BomItem.unitCost` is the
    // authoritative formula cost and is frozen into production orders at
    // creation, so the label must present the master price as a starting value to
    // review — never as a live rate that will later override what is typed here.
    await waitFor(() =>
      expect(screen.getByText('مقترحة من تكلفة المنتج — ستُحفظ وتُستخدم كما هي')).toBeInTheDocument(),
    );
  });

  test('offers the master price as a suggestion when the line is still blank', async () => {
    renderForm();
    addLine();
    await pickComponent(0, /Component One/);

    await waitFor(() => expect(screen.getByText(/مقترحة من تكلفة المنتج/)).toBeInTheDocument());
  });

  test('names the current product cost when a typed cost differs from it', async () => {
    renderForm([
      { productId: 'comp-1', productCode: 'C1', productName: 'Component One', quantity: 2, unit: 'pcs', unitCost: 5 },
    ]);

    // 42.5 in master vs 5 on the line. Under the previous policy the costing stage
    // would silently use 42.5 and the BOM would merely LOOK priced at 5; now the
    // line's own figure is what production books, so the label reports the
    // divergence as information the user can act on.
    expect(screen.getByText(/مستخدمة: تكلفة القائمة/)).toBeInTheDocument();
  });

  test('names the lines still missing a cost', async () => {
    renderForm([
      { productId: 'comp-2', productCode: 'C2', productName: 'Component Two', quantity: 1, unit: 'kg' },
    ]);

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Component Two');
    expect(alert).toHaveTextContent('تكلفة الوحدة مطلوبة');
  });

  test('stays quiet once every line is priced', async () => {
    renderForm([
      { productId: 'comp-1', productCode: 'C1', productName: 'Component One', quantity: 1, unit: 'pcs', unitCost: 9 },
    ]);

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
