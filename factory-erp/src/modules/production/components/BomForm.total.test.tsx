/**
 * M14 — the BOM form's displayed total must equal the total the service stores.
 *
 * The stored `totalCost` is waste-INCLUSIVE (quantity × unitCost × (1 +
 * waste%)), the figure the shop floor issues and the ledger books. The form
 * displayed a pre-waste sum, so every BOM carrying a waste percentage showed a
 * different number on the form than on the list, the cost sheet and the revision
 * dialog.
 */
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { describe, test, afterEach, expect, vi } from 'vitest';
import '@testing-library/jest-dom';
import { BomForm } from './BomForm';
import { fmtCurrency, fmtNum } from '../../../lib/arLocale';

// `./BomForm` reaches `src/services/ProductsService.ts` -> `src/services/BaseService.ts`
// -> `src/lib/firebase.ts`, which calls `initializeApp()` + `initializeFirestore()`
// at IMPORT time. Stub it so rendering the form cannot construct a live Firestore
// client. See audit/static/firebase-reachability.mjs.
vi.mock('../../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

afterEach(() => cleanup());

const productOptions = [
  { value: 'comp-1', label: 'C1 — Component One' },
  { value: 'comp-2', label: 'C2 — Component Two' },
];

const products = [
  { id: 'comp-1', code: 'C1', name: 'Component One', unit: 'pcs' },
  { id: 'comp-2', code: 'C2', name: 'Component Two', unit: 'kg' },
] as never[];

function defaultItems() {
  return [
    { productId: 'comp-1', productCode: 'C1', productName: 'Component One', quantity: 10, unit: 'pcs', unitCost: 5, wastePercentage: 10 },
    { productId: 'comp-2', productCode: 'C2', productName: 'Component Two', quantity: 3, unit: 'kg', unitCost: 2, wastePercentage: 0 },
  ] as never[];
}

function renderForm() {
  const onSave = vi.fn();
  render(
    <BomForm
      onSave={onSave}
      productOptions={productOptions}
      products={products}
      defaultValues={{ items: defaultItems() } as never}
    />,
  );
  return { onSave };
}

/**
 * The displayed total.
 *
 * C15: the figure now renders through the shared ar-EG formatter inside a
 * `<bdi>`, so the expectation is derived from that SAME formatter rather than
 * from browser-default digits this test used to hard-code — the assertion
 * (waste-INCLUSIVE) is unchanged, only the numeral system is explicit.
 */
function shownTotal(): string {
  const totalLabel = screen.getByText('إجمالي القائمة لكل وحدة (يشمل نسبة الهدر)');
  return totalLabel.parentElement!.querySelector('bdi')!.textContent!;
}

describe('BomForm total', () => {
  test('includes the waste percentage, matching the stored total', async () => {
    renderForm();
    await waitFor(() => expect(screen.getByText('إجمالي القائمة لكل وحدة (يشمل نسبة الهدر)')).toBeInTheDocument());
    // 10 × 5 × 1.1 = 55, plus 3 × 2 = 6 → 61
    expect(shownTotal()).toBe(fmtCurrency(61));
  });

  test('matches the server-derived total for a BOM with no waste at all', async () => {
    render(
      <BomForm
        onSave={vi.fn()}
        productOptions={productOptions}
        products={products}
        defaultValues={
          {
            items: [
              { productId: 'comp-1', productCode: 'C1', productName: 'Component One', quantity: 4, unit: 'pcs', unitCost: 2.5 },
            ],
          } as never
        }
      />,
    );
    await waitFor(() => expect(screen.getByText('إجمالي القائمة لكل وحدة (يشمل نسبة الهدر)')).toBeInTheDocument());
    expect(shownTotal()).toBe(fmtCurrency(10));
  });

  test('recomputes when a waste percentage is edited', async () => {
    renderForm();
    await waitFor(() => expect(screen.getByText('إجمالي القائمة لكل وحدة (يشمل نسبة الهدر)')).toBeInTheDocument());

    const wasteInputs = screen.getAllByLabelText('نسبة الهدر %');
    fireEvent.change(wasteInputs[0]!, { target: { value: '100' } });

    await waitFor(() => expect(shownTotal()).toBe(fmtCurrency(106)));
  });

  test('shows the same per-line waste-inclusive figure it sums', async () => {
    renderForm();
    await waitFor(() => expect(screen.getByText('إجمالي القائمة لكل وحدة (يشمل نسبة الهدر)')).toBeInTheDocument());
    // First line: 10 × 5 × 1.1 = 55
    const lineCaptions = screen.getAllByText(/^إجمالي السطر:/);
    expect(lineCaptions[0]).toHaveTextContent(`إجمالي السطر: ${fmtCurrency(55)}`);
    // Waste-adjusted issue quantity is shown alongside: 10 × 1.1 = 11
    expect(lineCaptions[0]).toHaveTextContent(`الكمية مع الهالك: ${fmtNum(11, { maximumFractionDigits: 3 })} pcs`);
  });
});
