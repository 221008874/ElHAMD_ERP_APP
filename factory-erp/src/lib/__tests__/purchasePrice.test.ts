/**
 * REGRESSION for the audit's P0-06 and P0-07.
 *
 * ── P0-06: an unpriced purchase line was a valid purchase line ───────────────
 * All three purchase-side forms seeded a fresh line with `unitPrice: 0`, and
 * all three schemas declared `z.number().min(0)`. Zero passes `.min(0)`, so a
 * line nobody priced produced a valid document whose receipt then posted
 * `Dr Inventory 0 / Cr Accounts Payable 0` while still raising the stock
 * quantity — and because the purchase order's own price was 0 too, the
 * receipt/PO price-mismatch guard passed.
 *
 * The fix mirrors the BOM: the field is optional in the INPUT type so a fresh
 * line can be genuinely blank, and an object-level `.refine()` restores the
 * invariant at the boundary. "Not entered yet" is now expressible; "entered as
 * zero" is still legal because a free sample really does cost nothing.
 *
 * ── P0-07: purchase lines were seeded from the RETAIL price ──────────────────
 * `Product.unitPrice` is what the company SELLS for; `Product.costPrice` is what
 * it PAYS. Every purchase picker read `unitPrice`, so accepting the autofill
 * booked `Dr Inventory (at retail) / Cr AP (at retail)` — capitalising the whole
 * sales margin into purchased stock. `purchasePriceOf` is now the one definition.
 */
import { describe, it, expect } from 'vitest';

import { purchaseOrderFormSchema } from '../../schemas/purchaseOrderSchema';
import { goodsReceiptFormSchema } from '../../schemas/goodsReceiptSchema';
import { requisitionFormSchema } from '../../schemas/requisitionSchema';
import { purchasePriceOf, purchasePriceSource } from '../purchasePrice';

const pricedLine = (over: Record<string, unknown> = {}) => ({
  productId: 'prod-1',
  productCode: 'PC-1',
  productName: 'Widget',
  quantity: 2,
  unit: 'pcs',
  unitPrice: 70,
  totalPrice: 140,
  ...over,
});

describe('P0-06 — an unpriced purchase line cannot be saved', () => {
  const cases = [
    { name: 'purchase order', schema: purchaseOrderFormSchema, base: { supplierId: 'sup-1' } },
    { name: 'goods receipt', schema: goodsReceiptFormSchema, base: { purchaseOrderId: 'po-1', warehouseId: 'wh-1' } },
    { name: 'requisition', schema: requisitionFormSchema, base: { department: 'Maintenance' } },
  ] as const;

  for (const { name, schema, base } of cases) {
    describe(name, () => {
      it('refuses a line whose price was never entered', () => {
        const { unitPrice: _dropped, ...unpriced } = pricedLine();
        const result = schema.safeParse({ ...base, items: [unpriced] });
        expect(result.success).toBe(false);
        if (!result.success) {
          expect(result.error.issues.some((i) => /سعر الوحدة مطلوب/.test(i.message))).toBe(true);
        }
      });

      it('ACCEPTS an explicitly entered price of zero — a free sample is real', () => {
        const result = schema.safeParse({ ...base, items: [pricedLine({ unitPrice: 0, totalPrice: 0 })] });
        expect(result.success).toBe(true);
      });

      it('accepts a properly priced line', () => {
        expect(schema.safeParse({ ...base, items: [pricedLine()] }).success).toBe(true);
      });

      it('refuses when ANY one of several lines is unpriced', () => {
        const result = schema.safeParse({ ...base, items: [pricedLine(), pricedLine({ unitPrice: undefined, totalPrice: 0 })] });
        expect(result.success).toBe(false);
      });
    });
  }

  it('the error is reported against the items collection, not a random field', () => {
    const { unitPrice: _dropped, ...unpriced } = pricedLine();
    const result = purchaseOrderFormSchema.safeParse({ supplierId: 'sup-1', items: [unpriced] });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]!.path).toEqual(['items']);
    }
  });
});

describe('P0-07 — purchase lines seed from the purchase cost, never the retail price', () => {
  it('prefers costPrice (what the company pays)', () => {
    const product = { id: 'p', costPrice: 70, unitPrice: 120 };
    expect(purchasePriceOf(product)).toBe(70);
    expect(purchasePriceSource(product)).toBe('cost');
  });

  it('falls back to unitPrice only when no inventory cost exists, and SAYS so', () => {
    const product = { id: 'p', costPrice: 0, unitPrice: 120 };
    expect(purchasePriceOf(product)).toBe(120);
    // The caller is expected to label this, because the figure is not a cost.
    expect(purchasePriceSource(product)).toBe('sale');
  });

  it('returns null — never 0 — when the product carries no price at all', () => {
    // Returning 0 here is the defect itself: it would make an unconfigured
    // product indistinguishable from a free one, which is exactly what the
    // schema refine above exists to catch.
    expect(purchasePriceOf({ id: 'p', costPrice: 0, unitPrice: 0 })).toBeNull();
    expect(purchasePriceOf({ id: 'p' })).toBeNull();
    expect(purchasePriceOf(undefined)).toBeNull();
    expect(purchasePriceOf(null)).toBeNull();
    expect(purchasePriceSource({ id: 'p', costPrice: 0, unitPrice: 0 })).toBe('none');
  });

  it('treats a negative or non-finite price as no price', () => {
    expect(purchasePriceOf({ id: 'p', costPrice: -5, unitPrice: 120 })).toBe(120);
    expect(purchasePriceOf({ id: 'p', costPrice: Number.NaN, unitPrice: 120 })).toBe(120);
    expect(purchasePriceOf({ id: 'p', costPrice: Number.POSITIVE_INFINITY, unitPrice: 120 })).toBe(120);
  });

  it('is the OPPOSITE choice to the sales side, which is correct', () => {
    // Guards against a well-meaning "make it consistent" refactor later making
    // both sides read the same field. Selling books revenue, so a sale price is
    // right there; buying books inventory, so a cost is right here.
    const product = { id: 'p', costPrice: 70, unitPrice: 120 };
    expect(purchasePriceOf(product)).not.toBe(product.unitPrice);
  });
});
