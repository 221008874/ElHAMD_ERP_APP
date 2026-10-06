/**
 * REGRESSION for the audit's P0-06 and P0-07 at the FORM level.
 *
 * P0-07: picking a product used to seed the line price from `product.unitPrice`
 * — the RETAIL price. Since `postGoodsReceipt` books the receipt price as
 * `Dr Inventory`, accepting that autofill capitalised the whole sales margin
 * into purchased stock. The picker must seed `costPrice`.
 *
 * P0-06: a fresh line was seeded `unitPrice: 0`, which the schema's `.min(0)`
 * accepted, so an unpriced line was a valid line all the way to the ledger.
 *
 * Also covers the overwrite-on-reselect guard, which only `BomForm` had.
 */
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, test, afterEach, expect, vi } from 'vitest';
import '@testing-library/jest-dom';
import { PurchaseOrderForm } from './PurchaseOrderForm';

// `./PurchaseOrderForm` reaches ProductsService/CostCenterService/SuppliersService
// -> BaseService -> src/lib/firebase.ts, which builds a Firestore client at
// IMPORT time.
vi.mock('../../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

afterEach(() => cleanup());

/**
 * `cost-1` has an inventory cost AND a retail price — the two must never be
 * confused. `sale-only` has only a retail price (no `costPrice`), and `free` is
 * a declared zero.
 */
const products = [
  { id: 'cost-1', code: 'C1', name: 'Costed Widget', unit: 'pcs', costPrice: 70, unitPrice: 120 },
  { id: 'sale-only', code: 'C2', name: 'No Cost Widget', unit: 'pcs', costPrice: 0, unitPrice: 33 },
  { id: 'free', code: 'C3', name: 'Free Widget', unit: 'pcs', costPrice: 0, unitPrice: 0 },
];

const productOptions = products.map((p) => ({ value: p.id, label: `${p.code} — ${p.name}` }));
const supplierOptions = [{ value: 'sup-1', label: 'Supplier One' }];

function priceInputs(): HTMLInputElement[] {
  return screen.getAllByLabelText('سعر الوحدة') as unknown as HTMLInputElement[];
}

function addLine(): void {
  fireEvent.click(screen.getByRole('button', { name: '+ إضافة عنصر' }));
}

/** `SelectField` is a button trigger + listbox, not a native <select>. */
function linePickerButtons(): HTMLElement[] {
  return screen
    .getAllByLabelText('المنتج')
    .map((el) => el.querySelector<HTMLElement>('button[aria-haspopup="listbox"]') ?? el);
}

async function pickProduct(index: number, label: RegExp): Promise<void> {
  fireEvent.click(linePickerButtons()[index]!);
  const option = await screen.findByRole('option', { name: label });
  fireEvent.click(option);
}

async function renderForm() {
  const onSave = vi.fn();
  // The form reads cost centres and resolved references through TanStack Query,
  // so it needs a client. `retry: false` keeps a deliberately-unconfigured
  // query from retrying into the assertions.
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <PurchaseOrderForm
        onSave={onSave}
        isLoading={false}
        productOptions={productOptions}
        products={products as never[]}
        supplierOptions={supplierOptions}
        costCenterOptions={[]}
      />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByLabelText('المورد'));
  fireEvent.click(await screen.findByRole('option', { name: /Supplier One/ }));
  return onSave;
}

describe('P0-07 — the product picker seeds the PURCHASE cost, not the retail price', () => {
  test('seeds costPrice (70), never unitPrice (120)', async () => {
    await renderForm();
    addLine();
    await pickProduct(0, /C1 — Costed Widget/);
    await waitFor(() => expect(priceInputs()[0]!.value).toBe('70'));
    expect(priceInputs()[0]!.value).not.toBe('120');
  });

  test('labels the seeded price as the product cost', async () => {
    await renderForm();
    addLine();
    await pickProduct(0, /C1 — Costed Widget/);
    await waitFor(() => expect(screen.getByText(/تكلفة المنتج/)).toBeInTheDocument());
  });

  test('falls back to the sale price but SAYS it is not an inventory cost', async () => {
    await renderForm();
    addLine();
    await pickProduct(0, /C2 — No Cost Widget/);
    await waitFor(() => expect(priceInputs()[0]!.value).toBe('33'));
    expect(screen.getByText(/بلا تكلفة مخزنية/)).toBeInTheDocument();
  });

  test('leaves the price blank and asks for it when the product has no price at all', async () => {
    await renderForm();
    addLine();
    await pickProduct(0, /C3 — Free Widget/);
    await waitFor(() => expect(screen.getByText(/أدخل سعر الشراء/)).toBeInTheDocument());
    // A blank box, NOT a confident 0 — this is the whole P0-06 point.
    expect(priceInputs()[0]!.value).toBe('');
  });
});

describe('P0-06 — an unpriced line cannot be submitted', () => {
  test('a fresh line starts blank rather than at 0', async () => {
    await renderForm();
    addLine();
    expect(priceInputs()[0]!.value).toBe('');
  });

  test('submitting with an unpriced line is refused and never calls onSave', async () => {
    const onSave = await renderForm();
    addLine();
    await pickProduct(0, /C1 — Costed Widget/);
    // Clear the seeded price, as a user would when they cannot price it yet.
    fireEvent.change(priceInputs()[0]!, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ' }));
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    expect(onSave).not.toHaveBeenCalled();
  });

  test('an explicitly typed ZERO price IS accepted — a free sample is real', async () => {
    const onSave = await renderForm();
    addLine();
    await pickProduct(0, /C1 — Costed Widget/);
    fireEvent.change(priceInputs()[0]!, { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ' }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0]![0].items[0].unitPrice).toBe(0);
  });
});

describe('overwrite-on-reselect — a typed price survives re-picking the same product', () => {
  test('a price the user typed is NOT discarded by re-selecting the product', async () => {
    await renderForm();
    addLine();
    await pickProduct(0, /C1 — Costed Widget/);
    // A negotiated price, typed on purpose.
    fireEvent.change(priceInputs()[0]!, { target: { value: '64' } });
    await waitFor(() => expect(priceInputs()[0]!.value).toBe('64'));

    await pickProduct(0, /C1 — Costed Widget/);
    await waitFor(() => expect(priceInputs()[0]!.value).toBe('64'));
  });

  test('switching to a DIFFERENT product replaces an auto-filled price', async () => {
    await renderForm();
    addLine();
    await pickProduct(0, /C1 — Costed Widget/);
    await waitFor(() => expect(priceInputs()[0]!.value).toBe('70'));

    await pickProduct(0, /C2 — No Cost Widget/);
    // 70 belonged to C1; leaving it on C2's line would be "priced but wrong".
    await waitFor(() => expect(priceInputs()[0]!.value).toBe('33'));
  });

  test('switching to an UNPRICED product clears the stale auto-fill instead of keeping it', async () => {
    await renderForm();
    addLine();
    await pickProduct(0, /C1 — Costed Widget/);
    await waitFor(() => expect(priceInputs()[0]!.value).toBe('70'));

    await pickProduct(0, /C3 — Free Widget/);
    await waitFor(() => expect(priceInputs()[0]!.value).toBe(''));
  });
});
