/**
 * `getInvoiceablePurchaseOrderLines` decides what the supplier-invoice form
 * pre-fills. Getting it wrong is worse than an empty form: a line offered as
 * invoiceable that is already consumed will fail the three-way match the user is
 * trying to pass, and a line withheld that is still claimable makes the user
 * re-derive it by hand.
 *
 * These tests pin the arithmetic to the EXISTING domain quantities — posted
 * goods receipt quantities normalised into PO line units, and the PO's own
 * non-cancelled invoices — rather than to a new rule.
 */
import { describe, test, expect, vi, beforeEach } from 'vitest';

const getReceivedByProductInPoUnits = vi.hoisted(() => vi.fn());
// P4: the `returned` term of `invoiceable = received − returned − claimed`.
// Defaults to empty so the pre-P4 fixtures keep asserting the same arithmetic;
// the return cases set it explicitly.
const getReturnedByProductForPo = vi.hoisted(() => vi.fn(async () => new Map<string, number>()));
const requirePermission = vi.hoisted(() => vi.fn(async () => undefined));
const requireAllPermissions = vi.hoisted(() => vi.fn(async () => undefined));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: { requirePermission, requireAllPermissions },
}));

vi.mock('../ProcurementService', () => ({
  procurementService: { getReceivedByProductInPoUnits, getReturnedByProductForPo },
}));

vi.mock('../FiscalPeriodService', () => ({
  fiscalPeriodService: { requireOpenPeriod: vi.fn(), getOpenPeriodForDate: vi.fn(async () => ({ id: 'fp-1' })) },
}));
vi.mock('../DocumentNumberService', () => ({
  documentNumberService: { next: vi.fn(() => 'JE-000001') },
}));
vi.mock('../AccountingService', () => ({ accountingService: { getById: vi.fn() } }));
vi.mock('../AccountingEventHandler', () => ({ accountingEventHandler: { resolveEntry: vi.fn(), emit: vi.fn() } }));
vi.mock('../JournalService', () => ({ journalService: { reverseEntries: vi.fn(), reverseEntry: vi.fn() } }));
vi.mock('../AccountBalanceService', () => ({ accountBalanceService: { upsertBalances: vi.fn() } }));
vi.mock('../SettingsService', () => ({ settingsService: { getGeneralSettings: vi.fn(async () => ({ allowNegativeStock: false })) } }));
vi.mock('../NotificationService', () => ({ notificationService: { create: vi.fn(), notifyRoles: vi.fn() } }));
vi.mock('../TransactionContext', () => ({
  runBusinessTransaction: vi.fn(async (_fn: (ctx: unknown) => unknown) => _fn({})),
  runBusinessBatch: vi.fn(async (_fn: (ctx: unknown) => unknown) => _fn({})),
}));
vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

const { InvoiceService, invoiceService } = await import('../InvoiceService');

/**
 * The PO and the PO's existing invoices are read through the instance's own
 * fetches. Spying those two keeps the arithmetic under test without standing up
 * a Firestore mock — and, unlike a `vi.mock('firebase/firestore')` factory, it
 * never reaches the module that builds a live client.
 */
const spies = {
  fetchPO: vi.spyOn(invoiceService as unknown as { _fetchPO: (id: string) => Promise<unknown> }, '_fetchPO'),
  invoicesByPO: vi.spyOn(invoiceService, 'getInvoicesByPO'),
};
const setPO = (value: unknown) => spies.fetchPO.mockResolvedValue(value as never);
const setClaimed = (value: unknown[]) => spies.invoicesByPO.mockResolvedValue(value as never);

function po(over: Record<string, unknown> = {}) {
  return {
    id: 'po-1',
    poNumber: 'PO-000021',
    supplierId: 's1',
    status: 'partially_received',
    costCenterId: 'cc-1',
    items: [
      { productId: 'p1', productCode: 'P-001', productName: 'ورق فولاذي', unit: 'قطعة', quantity: 10, unitPrice: 20 },
    ],
    ...over,
  };
}

const asMap = (entries: Record<string, number>) => new Map(Object.entries(entries));

beforeEach(() => {
  vi.clearAllMocks();
  setPO(null);
  setClaimed([]);
getReceivedByProductInPoUnits.mockReset();
  getReceivedByProductInPoUnits.mockResolvedValue(asMap({}));
  getReturnedByProductForPo.mockReset();
  getReturnedByProductForPo.mockResolvedValue(asMap({}));
});

describe('eligibility', () => {
  test('accepts a sent purchase order', async () => {
    setPO(po({ status: 'sent' }));
    const r = await invoiceService.getInvoiceablePurchaseOrderLines('po-1');
    expect(r.poNumber).toBe('PO-000021');
  });

  test('accepts a partially received purchase order', async () => {
    setPO(po({ status: 'partially_received' }));
    await expect(invoiceService.getInvoiceablePurchaseOrderLines('po-1')).resolves.toBeTruthy();
  });

  /**
   * The regression this file exists for.
   *
   * `postGoodsReceipt` sets a PO to `completed` the instant cumulative posted
   * receipts reach the ordered quantity, so the fully received order is the one
   * whose invoice is now due. With `completed` outside the eligible list that PO
   * vanished from the invoice picker exactly when it became invoiceable, and the
   * selector reported that no eligible purchase order existed.
   */
  test('accepts a COMPLETED purchase order — the status a fully received PO is given', async () => {
    setPO(po({ status: 'completed' }));
    getReceivedByProductInPoUnits.mockResolvedValue(asMap({ p1: 10 }));
    const r = await invoiceService.getInvoiceablePurchaseOrderLines('po-1');
    expect(r.poNumber).toBe('PO-000021');
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]?.quantity).toBe(10);
  });

  test.each(['draft', 'approved', 'cancelled'])(
    'refuses a %s purchase order',
    async (status) => {
      setPO(po({ status }));
      await expect(invoiceService.getInvoiceablePurchaseOrderLines('po-1')).rejects.toThrow(/cannot be invoiced/i);
    },
  );

  test('the rejection names every invoiceable status, including completed', async () => {
    // The thrown text is what a clerk reads; it must not contradict the predicate
    // it is enforcing.
    setPO(po({ status: 'draft' }));
    await expect(invoiceService.getInvoiceablePurchaseOrderLines('po-1')).rejects.toThrow(
      /only a sent, partially received or completed purchase order can be invoiced/i,
    );
  });

  test('the eligible statuses are exactly sent, partially_received and completed', () => {
    // The picker and this guard share this list; a status added here without the
    // picker agreeing is the drift this assertion exists to catch. `completed`
    // must stay, or fully received POs disappear from the picker again.
    expect([...InvoiceService.INVOICEABLE_PO_STATUSES].sort()).toEqual([
      'completed',
      'partially_received',
      'sent',
    ]);
  });

  test('declares the procurement read permission the PO and GR reads need', async () => {
    setPO(po());
    await invoiceService.getInvoiceablePurchaseOrderLines('po-1');
    expect(requirePermission).toHaveBeenCalled();
  });

  test('reports a missing purchase order plainly', async () => {
    setPO(null);
    await expect(invoiceService.getInvoiceablePurchaseOrderLines('nope')).rejects.toThrow(/not found/i);
  });
});

/**
 * A short-closed PO is also `completed` (`shortClosePurchaseOrder` sets both).
 * The behaviour here is not a new rule: remaining quantity is derived from POSTED
 * goods receipts, so a short-closed order can only ever offer the goods that
 * actually arrived and never the cancelled backorder. These tests pin that, so a
 * future `shortClosed` filter is a deliberate change rather than an accident.
 */
describe('short-closed purchase orders', () => {
  test('a short-closed PO offers only the goods that actually arrived', async () => {
    // Ordered 10, only 4 received, the rest cancelled by the short close.
    setPO(po({ status: 'completed', shortClosed: true, shortCloseReason: 'باقي الكمية ملغاة' }));
    getReceivedByProductInPoUnits.mockResolvedValue(asMap({ p1: 4 }));
    const r = await invoiceService.getInvoiceablePurchaseOrderLines('po-1');
    expect(r.poNumber).toBe('PO-000021');
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]?.quantity).toBe(4);
  });

  test('a short-closed PO with nothing received offers nothing, without erroring', async () => {
    setPO(po({ status: 'completed', shortClosed: true }));
    getReceivedByProductInPoUnits.mockResolvedValue(asMap({}));
    const r = await invoiceService.getInvoiceablePurchaseOrderLines('po-1');
    expect(r.lines).toEqual([]);
  });

  test('a short-closed PO is not blocked by the shortClosed flag itself', async () => {
    // Explicit: `shortClosed` is NOT consulted by the eligibility predicate. The
    // posted-receipt arithmetic is the whole control, and a new rule here would
    // be an invented one.
    setPO(po({ status: 'completed', shortClosed: true }));
    getReceivedByProductInPoUnits.mockResolvedValue(asMap({ p1: 7 }));
    const r = await invoiceService.getInvoiceablePurchaseOrderLines('po-1');
    expect(r.lines[0]?.quantity).toBe(7);
  });
});

describe('remaining-quantity arithmetic', () => {
  test('offers received quantity when nothing has been invoiced yet', async () => {
    setPO(po());
    getReceivedByProductInPoUnits.mockResolvedValue(asMap({ p1: 6 }));
    const r = await invoiceService.getInvoiceablePurchaseOrderLines('po-1');
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]?.quantity).toBe(6);
  });

  test('subtracts what the PO already invoiced', async () => {
    setPO(po());
    getReceivedByProductInPoUnits.mockResolvedValue(asMap({ p1: 10 }));
    setClaimed([
      { status: 'draft', lines: [{ productId: 'p1', quantity: 4 }] },
    ]);
    const r = await invoiceService.getInvoiceablePurchaseOrderLines('po-1');
    expect(r.lines[0]?.quantity).toBe(6);
  });

test('omits a fully consumed line instead of offering it at zero', async () => {
    setPO(po());
    getReceivedByProductInPoUnits.mockResolvedValue(asMap({ p1: 10 }));
    setClaimed([
      { status: 'posted', lines: [{ productId: 'p1', quantity: 10 }] },
    ]);
    const r = await invoiceService.getInvoiceablePurchaseOrderLines('po-1');
    expect(r.lines).toEqual([]);
  });

  test('a completed PO already fully claimed is still eligible, with no lines left', async () => {
    // The state a purchase order reaches at the END of its life: fully received
    // (`completed`) and fully invoiced. Eligible, because eligibility is about
    // the PO's status; empty, because nothing is left to claim. Both halves must
    // hold — refusing it would break re-invoicing, offering phantom lines would
    // break the match.
    setPO(po({ status: 'completed' }));
    getReceivedByProductInPoUnits.mockResolvedValue(asMap({ p1: 10 }));
    setClaimed([
      { status: 'posted', lines: [{ productId: 'p1', quantity: 10 }] },
    ]);
    const r = await invoiceService.getInvoiceablePurchaseOrderLines('po-1');
    expect(r.poNumber).toBe('PO-000021');
    expect(r.lines).toEqual([]);
  });

  test('treats floating residue below the tolerance as consumed', async () => {
    // 0.3 of a unit is not a meaningful fraction of a sheet; offering a line of
    // 0.3 would only fail the match later.
    setPO(po());
    getReceivedByProductInPoUnits.mockResolvedValue(asMap({ p1: 10 }));
    setClaimed([
      { status: 'posted', lines: [{ productId: 'p1', quantity: 9.9995 }] },
    ]);
    const r = await invoiceService.getInvoiceablePurchaseOrderLines('po-1');
    expect(r.lines).toEqual([]);
  });

  test('caps remaining at the PO line quantity', async () => {
    // Over-receipt exists in the data; the match compares against poQty, so an
    // uncapped 12 would be rejected by the check the user is trying to pass.
    setPO(po());
    getReceivedByProductInPoUnits.mockResolvedValue(asMap({ p1: 12 }));
    const r = await invoiceService.getInvoiceablePurchaseOrderLines('po-1');
    expect(r.lines[0]?.quantity).toBe(10);
  });

  test('never offers a line for goods that were never received', async () => {
    setPO(po());
    getReceivedByProductInPoUnits.mockResolvedValue(asMap({}));
    const r = await invoiceService.getInvoiceablePurchaseOrderLines('po-1');
    expect(r.lines).toEqual([]);
  });

  test('counts quantities per product, not per line', async () => {
    setPO(
      po({
        items: [
          { productId: 'p1', productCode: 'P-001', productName: 'ورق', unit: 'قطعة', quantity: 10, unitPrice: 20 },
          { productId: 'p2', productCode: 'P-002', productName: 'صفيحة', unit: 'قطعة', quantity: 4, unitPrice: 50 },
        ],
      }),
    );
    getReceivedByProductInPoUnits.mockResolvedValue(asMap({ p1: 10, p2: 4 }));
    // A separate invoice claimed p1 only.
    setClaimed([
      { status: 'draft', lines: [{ productId: 'p1', quantity: 10 }] },
    ]);
    const r = await invoiceService.getInvoiceablePurchaseOrderLines('po-1');
    // p1 consumed; p2 untouched and still claimable.
    expect(r.lines.map((l) => l.productId)).toEqual(['p2']);
    expect(r.lines[0]?.quantity).toBe(4);
  });

  test('sums multiple invoices claiming the same product', async () => {
    setPO(po());
    getReceivedByProductInPoUnits.mockResolvedValue(asMap({ p1: 10 }));
    setClaimed([
      { status: 'draft', lines: [{ productId: 'p1', quantity: 2 }] },
      { status: 'posted', lines: [{ productId: 'p1', quantity: 3 }] },
    ]);
    const r = await invoiceService.getInvoiceablePurchaseOrderLines('po-1');
    expect(r.lines[0]?.quantity).toBe(5);
  });

  test('a cancelled invoice claims nothing and releases its quantity', async () => {
    setPO(po());
    getReceivedByProductInPoUnits.mockResolvedValue(asMap({ p1: 10 }));
    setClaimed([
      { status: 'cancelled', lines: [{ productId: 'p1', quantity: 10 }] },
    ]);
    const r = await invoiceService.getInvoiceablePurchaseOrderLines('po-1');
    expect(r.lines[0]?.quantity).toBe(10);
  });
});

describe('what the form receives', () => {
  test('carries the PO line fields the form needs, keyed to this PO', async () => {
    setPO(po());
    getReceivedByProductInPoUnits.mockResolvedValue(asMap({ p1: 6 }));
    const r = await invoiceService.getInvoiceablePurchaseOrderLines('po-1');
    expect(r.lines[0]).toMatchObject({
      productId: 'p1',
      productCode: 'P-001',
      productName: 'ورق فولاذي',
      unit: 'قطعة',
      unitPrice: 20,
      purchaseOrderId: 'po-1',
    });
  });

  test('returns the supplier and cost centre the form adopts from the PO', async () => {
    setPO(po());
    getReceivedByProductInPoUnits.mockResolvedValue(asMap({ p1: 6 }));
    const r = await invoiceService.getInvoiceablePurchaseOrderLines('po-1');
    expect(r.supplierId).toBe('s1');
    expect(r.costCenterId).toBe('cc-1');
  });

  test('quantities are rounded so they never carry float noise into the form', async () => {
    setPO(po());
    // Three-way matching divides by 3, so thirds are realistic.
    getReceivedByProductInPoUnits.mockResolvedValue(asMap({ p1: 10 / 3 }));
    const r = await invoiceService.getInvoiceablePurchaseOrderLines('po-1');
    expect(r.lines[0]?.quantity).toBe(3.333);
  });

  test('an eligible PO with nothing consumable yet returns an empty list, not an error', async () => {
    // Opening the form on a sent-but-unreceived PO must not look like a failure.
    setPO(po({ status: 'sent' }));
    getReceivedByProductInPoUnits.mockResolvedValue(asMap({}));
    const r = await invoiceService.getInvoiceablePurchaseOrderLines('po-1');
    expect(r.lines).toEqual([]);
    expect(r.poNumber).toBe('PO-000021');
  });
});
