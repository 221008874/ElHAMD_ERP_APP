/**
 * Regression test: a supplier-invoice line's `taxRate` must actually produce
 * `taxAmount`, and the tax must reach the document total exactly once.
 *
 * The defect: the AP line form's only tax control is `taxRate`
 * (`SupplierInvoicesPage.tsx:131-134`) and it seeds `taxAmount: 0` (`:652`), but
 * `InvoiceService` summed `Σ taxAmount`, so the rate the user typed was inert —
 * `taxTotal`, the invoice `total` and the VAT-input journal line were all 0. The
 * customer-invoice form binds the same label straight to `taxAmount`
 * (`CustomerInvoicesPage.tsx:524`), so the two invoice forms disagreed.
 *
 * Approved contract: `taxRate -> taxAmount -> taxTotal -> total`, mirroring the
 * sales pattern in `SalesService.getSalesLineAmounts` (`SalesService.ts:74-85`).
 *
 * `AccountingEventHandler.supplierInvoice` (`:316-317`) sums `l.taxAmount`, so
 * pricing the line once is what keeps the total and the VAT line from diverging
 * and prevents duplicate VAT.
 *
 * ZERO Firestore I/O — pure functions, no service construction.
 */
import { describe, it, expect, vi } from 'vitest';

// Cut the Firestore client chain so the import is safe under the Firestore-I/O
// guard. The two functions under test are pure, so nothing here is exercised.
vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));
vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn(async () => ({ userId: 'u', userEmail: 'e', roleId: 'r', permissions: [] })),
    requireAllPermissions: vi.fn(async () => undefined),
    resolveAuthContext: vi.fn(async () => ({ userId: 'u', userEmail: 'e', roleId: 'r', permissions: [] })),
  },
}));

import {
  getSupplierInvoiceLineTax,
  priceSupplierInvoiceLines,
} from '../InvoiceService';
import type { SupplierInvoiceLine } from '../../types/firebase/supplier_invoices';

function line(over: Partial<SupplierInvoiceLine> = {}): SupplierInvoiceLine {
  return {
    id: 'line-1',
    productName: 'Widget',
    quantity: 10,
    unitPrice: 100,
    totalPrice: 1000,
    matchResult: 'pending',
    ...over,
  } as SupplierInvoiceLine;
}

describe('getSupplierInvoiceLineTax', () => {
  it('derives taxAmount from a NON-ZERO taxRate (the defect case)', () => {
    // 15% on a 1 000 net line. `taxAmount: 0` is what the form seeds, so a
    // sales-style "explicit amount wins" precedence would return 0 here.
    expect(getSupplierInvoiceLineTax({ totalPrice: 1000, taxRate: 15, taxAmount: 0 })).toBe(150);
  });

  it('derives even when taxAmount is absent entirely', () => {
    expect(getSupplierInvoiceLineTax({ totalPrice: 1000, taxRate: 15 })).toBe(150);
  });

  it('matches the VatPosting fixture: 1000 net + 15% -> 150', () => {
    expect(getSupplierInvoiceLineTax({ totalPrice: 1000, taxRate: 15 })).toBe(150);
  });

  it('preserves an explicit taxAmount when no rate is given (programmatic callers)', () => {
    // The shape used by VatPosting.test.ts, imports and the API. These invoices
    // set an amount and never a rate; they must be untouched.
    expect(getSupplierInvoiceLineTax({ totalPrice: 1000, taxAmount: 150 })).toBe(150);
    expect(getSupplierInvoiceLineTax({ totalPrice: 100, taxAmount: 15 })).toBe(15);
  });

  it('treats a zero/absent rate as no tax at all', () => {
    expect(getSupplierInvoiceLineTax({ totalPrice: 1000, taxRate: 0 })).toBe(0);
    expect(getSupplierInvoiceLineTax({ totalPrice: 1000 })).toBe(0);
  });

  it('rounds to 2dp like the sales pattern', () => {
    // 3 x 33.33 = 99.99 net, 14% -> 13.9986
    expect(getSupplierInvoiceLineTax({ totalPrice: 99.99, taxRate: 14 })).toBe(14);
    expect(getSupplierInvoiceLineTax({ totalPrice: 1234.56, taxRate: 5.5 })).toBe(67.9);
  });

  it('clamps a rate above 100 and ignores a negative rate', () => {
    expect(getSupplierInvoiceLineTax({ totalPrice: 1000, taxRate: 150 })).toBe(1000);
    expect(getSupplierInvoiceLineTax({ totalPrice: 1000, taxRate: -5 })).toBe(0);
  });

  it('is taxed on the NET totalPrice, never on a gross figure', () => {
    // totalPrice is net by contract; the tax is added on top by the caller, so it
    // must not be compounded into its own base.
    expect(getSupplierInvoiceLineTax({ totalPrice: 1000, taxRate: 10 })).toBe(100);
  });
});

describe('priceSupplierInvoiceLines', () => {
  it('settles taxAmount on the line so the VAT line and the total cannot disagree', () => {
    const r = priceSupplierInvoiceLines([line({ taxRate: 15, taxAmount: 0 })]);
    expect(r.lines[0]!.taxAmount).toBe(150);
    // This is exactly what AccountingEventHandler sums for Dr VAT-input.
    expect(r.taxTotal).toBe(150);
  });

  it('adds the tax to the total EXACTLY once', () => {
    const r = priceSupplierInvoiceLines([line({ taxRate: 15, taxAmount: 0 })]);
    expect(r.subtotal).toBe(1000);
    expect(r.taxTotal).toBe(150);
    expect(r.total).toBe(1150);
    // The net line total must stay net: folding tax in here is what previously
    // double-counted VAT (inventory AND AP overstated) while still balancing.
    expect(r.lines[0]!.totalPrice).toBe(1000);
  });

  it('sums per-line tax across lines', () => {
    const r = priceSupplierInvoiceLines([
      line({ id: 'line-1', totalPrice: 1000, quantity: 10, unitPrice: 100, taxRate: 15, taxAmount: 0 }),
      line({ id: 'line-2', totalPrice: 500, quantity: 5, unitPrice: 100, taxRate: 10, taxAmount: 0 }),
    ]);
    expect(r.subtotal).toBe(1500);
    expect(r.taxTotal).toBe(200); // 150 + 50
    expect(r.total).toBe(1700);
  });

  it('leaves a tax-free invoice completely unchanged', () => {
    const src = [line({ taxRate: 0, taxAmount: 0 })];
    const r = priceSupplierInvoiceLines(src);
    expect(r.taxTotal).toBe(0);
    expect(r.total).toBe(1000);
    // Identity when nothing to price, so unchanged lines are not needlessly cloned.
    expect(r.lines[0]).toBe(src[0]);
  });

  it('does not mutate the caller-supplied lines', () => {
    const src = [line({ taxRate: 15, taxAmount: 0 })];
    priceSupplierInvoiceLines(src);
    expect(src[0]!.taxAmount).toBe(0);
  });
});
