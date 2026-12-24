/**
 * The BOM line-unit hint and the production-completion guard must AGREE.
 *
 * The defect. `BomForm.unitHint` re-derived its own answer from
 * `uomConversions` while `MaterialCostingService.assertBomUnitsResolvable`
 * resolves through `UomService.factorToBase`. Two sources of truth for one
 * question is a latent contradiction: a recipe line in grams against a
 * kg-stocked component was flagged amber in the authoring form — telling the
 * author to go edit the product master — while the resolver that actually gates
 * production knows a kilogram is a thousand grams and accepts the line.
 *
 * A hint that contradicts the gate is worse than silence: it sends the user to
 * perform master-data surgery the system does not need, and it makes the form
 * look broken.
 *
 * These tests pin the contract from both sides — the form's readout and
 * `UomService` — so they cannot drift apart again.
 */
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { describe, test, afterEach, expect, vi } from 'vitest';
import '@testing-library/jest-dom';
import { BomForm } from './BomForm';
import { tryFactorToBase } from '../../../services/UomService';

// `./BomForm` reaches ProductsService -> BaseService -> src/lib/firebase.ts,
// which constructs a Firestore client at IMPORT time.
vi.mock('../../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

afterEach(() => cleanup());

/** kg-stocked sugar: the exact case that used to be flagged as unresolvable. */
const products = [
  { id: 'sugar', code: 'PRD-002', name: 'سكر', unit: 'كجم', costPrice: 25 },
  { id: 'oil', code: 'PRD-003', name: 'زيت سرير', unit: 'كجم', costPrice: 105 },
  { id: 'parts', code: 'PRD-009', name: 'قطعة غيار', unit: 'قطعة', costPrice: 300 },
  { id: 'bulk', code: 'PRD-010', name: 'مادة سائبة', unit: 'كجم', costPrice: 10 },
] as never[];

const productOptions = products.map((p) => ({
  value: (p as unknown as { id: string }).id,
  label: (p as unknown as { name: string }).name,
}));

function renderForm(items: unknown[]) {
  render(
    <BomForm
      onSave={vi.fn()}
      productOptions={productOptions}
      products={products}
      defaultValues={{ items } as never}
    />,
  );
}

function hintText(): string | null {
  return screen.queryByRole('note')?.textContent ?? null;
}

describe('BomForm line-unit hint vs the completion guard', () => {
  /**
   * THE REPORTED CASE. 9 g of sugar per piece against a kg-stocked sugar
   * product is a completely ordinary recipe line. It must NOT be flagged, and
   * must NOT send the author to edit the product master.
   *
   * It DOES still show a readout — the quantity that will actually come off the
   * shelf — because that is useful information, not a warning. The assertion is
   * on the ABSENCE of the warning wording, not on the absence of any note.
   */
  test('a grams-per-piece line against a kg-stocked component is NOT flagged', async () => {
    renderForm([
      { productId: 'sugar', productCode: 'PRD-002', productName: 'سكر', quantity: 9.143, unit: 'جرام', unitCost: 25 },
    ]);

    await waitFor(() => expect(screen.getByLabelText('الكمية لكل وحدة')).toBeInTheDocument());
    expect(hintText() ?? '').not.toContain('لا يوجد تحويل معلن');
    expect(hintText() ?? '').not.toContain('أضف التحويل في بطاقة المنتج');
  });

  test('it instead reports the stock quantity that will actually be decremented', async () => {
    renderForm([
      { productId: 'sugar', productCode: 'PRD-002', productName: 'سكر', quantity: 9.143, unit: 'جرام', unitCost: 25 },
    ]);

    await waitFor(() => expect(screen.getByRole('note')).toBeInTheDocument());
    // 9.143 g -> 0.009143 kg
    const hint = hintText()!;
    expect(hint).toContain('يُخصم من المخزون');
    expect(hint).toContain('كجم');
  });

  test('a litre-per-piece line against a kg-stocked component IS still flagged', async () => {
    // Volume and mass have no defined ratio — this is NOT the kilogram case,
    // and must keep requiring an explicit conversion.
    renderForm([
      { productId: 'sugar', productCode: 'PRD-002', productName: 'سكر', quantity: 2, unit: 'لتر', unitCost: 5 },
    ]);

    await waitFor(() => expect(screen.getByRole('note')).toBeInTheDocument());
    expect(hintText()).toContain('لا يوجد تحويل معلن');
  });

  test('a packaging unit against a kg component is still flagged', async () => {
    renderForm([
      { productId: 'sugar', productCode: 'PRD-002', productName: 'سكر', quantity: 1, unit: 'كرتونة', unitCost: 50 },
    ]);

    await waitFor(() => expect(screen.getByRole('note')).toBeInTheDocument());
    expect(hintText()).toContain('لا يوجد تحويل معلن');
  });

  test('a line already in the stock unit produces no note at all', async () => {
    renderForm([
      { productId: 'sugar', productCode: 'PRD-002', productName: 'سكر', quantity: 2, unit: 'كجم', unitCost: 25 },
    ]);

    await waitFor(() => expect(screen.getByLabelText('الكمية لكل وحدة')).toBeInTheDocument());
    expect(hintText()).toBeNull();
  });

  /**
   * The invariant itself, stated directly: for every product/unit pair the form
   * renders, `tryFactorToBase` — the resolver that gates production completion —
   * must return a factor iff the form does not raise the "no conversion"
   * warning. If these two ever disagree again, this fails.
   */
  test('hint and resolver agree for every product/unit combination', async () => {
    const cases: Array<[string, string]> = [
      ['sugar', 'جرام'],
      ['sugar', 'كجم'],
      ['sugar', 'ملجم'],
      ['sugar', 'لتر'],
      ['sugar', 'متر'],
      ['sugar', 'قطعة'],
      ['oil', 'جرام'],
      ['oil', 'كجم'],
      ['parts', 'قطعة'],
      ['parts', 'كرتونة'],
    ];

    for (const [productId, unit] of cases) {
      const product = (products as unknown as Array<{ id: string; name: string; unit: string; costPrice: number }>)
        .find((p) => p.id === productId)!;

      renderForm([
        { productId, productCode: productId, productName: product.name, quantity: 1, unit, unitCost: 1 },
      ]);

      await waitFor(() => expect(screen.getByLabelText('الكمية لكل وحدة')).toBeInTheDocument());
      const flagged = (hintText() ?? '').includes('لا يوجد تحويل معلن');
      const resolvable = tryFactorToBase(product, unit) !== null;

      // The one thing that must never happen: form says "no conversion" while
      // the guard would happily scale the line (or vice versa).
      expect(
        flagged,
        `product ${productId} in unit ${unit}: form flagged=${flagged} but resolver resolvable=${resolvable}`,
      ).toBe(!resolvable);

      cleanup();
    }
  });
});

describe('BomForm line-row layout', () => {
  /**
   * The `إلغاء`-under-the-scrap-% defect. The row was `flex items-end` with
   * fixed widths and no wrap, so the `إزالة` button — the last flex child,
   * rendered at the row's far left under RTL — dropped onto a second visual
   * line where it read as a stray dialog-level cancel.
   *
   * A grid gives the row real cells at every breakpoint, so the remove button
   * can no longer land beside or under a data field.
   */
  test('the line row is a responsive grid, not a fixed-width flex row', async () => {
    renderForm([
      { productId: 'sugar', productCode: 'PRD-002', productName: 'سكر', quantity: 1, unit: 'كجم', unitCost: 25 },
      { productId: 'oil', productCode: 'PRD-003', productName: 'زيت سرير', quantity: 1, unit: 'كجم', unitCost: 105 },
    ]);

    await waitFor(() => expect(screen.getAllByLabelText('الكمية لكل وحدة')).toHaveLength(2));

    // Each line's numeric fields sit in their own 2-up grid container.
    const rows = screen.getAllByLabelText('الكمية لكل وحدة').map((el) => el.closest('.grid'));
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      const cls = row!.className;
      expect(cls).toContain('grid');
      // The reflow the old fixed-width flex row could not do.
      expect(cls).toContain('grid-cols-1');
      expect(cls).toContain('sm:grid-cols-2');
      // The regression: a VIEWPORT-based six-track template inside a
      // `max-w-2xl` dialog left the product select ~14px wide.
      expect(cls).not.toContain('lg:grid-cols-[');
    }
  });

  test('each remove button names the line it deletes, so it cannot read as a dialog cancel', async () => {
    renderForm([
      { productId: 'sugar', productCode: 'PRD-002', productName: 'سكر', quantity: 1, unit: 'كجم', unitCost: 25 },
      { productId: 'oil', productCode: 'PRD-003', productName: 'زيت سرير', quantity: 1, unit: 'كجم', unitCost: 105 },
    ]);

    await waitFor(() => expect(screen.getAllByLabelText('الكمية لكل وحدة')).toHaveLength(2));

    // A bare "إزالة" gives an accessible name of "إزالة", which is what made it
    // indistinguishable from a Cancel. The per-line label makes the target and
    // the destructive intent explicit.
    const removeButtons = screen.getAllByRole('button', { name: /^إزالة بند / });
    expect(removeButtons).toHaveLength(2);
    expect(removeButtons[0]).toHaveAttribute('aria-label', expect.stringContaining('سكر'));
    expect(removeButtons[1]).toHaveAttribute('aria-label', expect.stringContaining('زيت سرير'));
  });

  test('a single line has no remove button — it is not removable', async () => {
    renderForm([
      { productId: 'sugar', productCode: 'PRD-002', productName: 'سكر', quantity: 1, unit: 'كجم', unitCost: 25 },
    ]);

    await waitFor(() => expect(screen.getByLabelText('الكمية لكل وحدة')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /^إزالة بند / })).not.toBeInTheDocument();
  });
});

describe('BomForm numeric inputs are RTL-safe', () => {
  /**
   * Numeric fields inside an RTL document had three defects at once: the digit
   * run inherited RTL direction (so `9.143` could lay out as `143.9`), the
   * figures were proportional (so a column of quantities jittered), and the
   * native spinner pair sat at the INLINE START — the right edge under RTL —
   * landing on top of the digits inside a narrow column.
   */
  test('quantity / unit-cost / waste inputs force LTR, tabular figures, and no spinner', async () => {
    renderForm([
      { productId: 'sugar', productCode: 'PRD-002', productName: 'سكر', quantity: 9.143, unit: 'كجم', unitCost: 25, wastePercentage: 5 },
    ]);

    await waitFor(() => expect(screen.getByLabelText('الكمية لكل وحدة')).toBeInTheDocument());

    const numericLabels = ['الكمية لكل وحدة', 'تكلفة الوحدة', 'نسبة الهدر %'];
    for (const label of numericLabels) {
      const input = screen.getByLabelText(label);
      // The digit run must not inherit RTL.
      expect(input).toHaveAttribute('dir', 'ltr');
      const cls = input.className;
      expect(cls, `${label} figures`).toContain('tabular-nums');
      // Both spinner pseudo-elements reset, plus the standard appearance.
      expect(cls, `${label} inner-spin`).toContain('[&::-webkit-inner-spin-button]:appearance-none');
      expect(cls, `${label} outer-spin`).toContain('[&::-webkit-outer-spin-button]:appearance-none');
      expect(cls, `${label} appearance`).toContain('[appearance:textfield]');
    }
  });

  test('non-numeric fields are NOT forced to LTR', async () => {
    renderForm([
      { productId: 'sugar', productCode: 'PRD-002', productName: 'سكر', quantity: 1, unit: 'كجم', unitCost: 25 },
    ]);

    await waitFor(() => expect(screen.getByLabelText('اسم القائمة')).toBeInTheDocument());
    // Arabic text in a text input must keep the document direction.
    expect(screen.getByLabelText('اسم القائمة')).not.toHaveAttribute('dir', 'ltr');
  });
});