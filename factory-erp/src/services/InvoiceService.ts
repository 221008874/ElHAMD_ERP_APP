import { Permissions } from '../constants/permissions';
import { where, Timestamp, doc, serverTimestamp } from 'firebase/firestore';
import { BaseEntityService } from './BaseEntityService';
import { AuthorizationService } from './AuthorizationService';
import { runBusinessTransaction } from './TransactionContext';
import type { TransactionContext } from './TransactionContext';
import { documentNumberService } from './DocumentNumberService';
import { journalService, buildProportionalReversalLines, journalRemainingAmount, accrualProductRelease, type ReversalRequest } from './JournalService';
import { resolvePostingAccounts } from './postingAccounts';
import { COLLECTIONS } from '../constants/collections';
import type { PurchaseOrder } from '../types/firebase/purchase_orders';
import type { GoodsReceipt } from '../types/firebase/goods_receipts';
import type { LineItem } from '../types/firebase/common';
import type {
  SupplierInvoice,
  SupplierInvoiceCreate,
  SupplierInvoiceUpdate,
  SupplierInvoiceLine,
  SupplierInvoiceStatus,
  SupplierInvoiceListParams,
  ApAgingBucket,
  ApAgingBucketKey,
  ApAgingDetailRow,
  ThreeWayMatchResult,
  MatchResult,
} from '../types/firebase/supplier_invoices';
import { accountingService, accountingSettingsService } from './AccountingService';
import { assertDocumentCurrency, resolveConfiguredBaseCurrency } from '../lib/currency';
import { assertNotInFuture, assertOnOrAfter } from './dateCompatibility';
import { accountingEventHandler } from './AccountingEventHandler';
import { fiscalPeriodService } from './FiscalPeriodService';
import { procurementService } from './ProcurementService';
import { AccountingPostingError } from '../types/errors';
import type { JournalLine, JournalEntryStatus } from '../types/firebase/journal_entries';

/**
 * Quantity tolerance, matching the balance tolerance the rest of the service
 * uses. Guards float noise in UOM-normalised received quantities so a line
 * that is fully invoiced is not resurrected by a 1e-15 remainder.
 */
const QTY_EPSILON = 0.005;

const DEFAULT_PRICE_TOLERANCE_PCT = 2; // 2%
const DEFAULT_QTY_TOLERANCE_PCT = 5; // 5%

/**
 * Derive a supplier-invoice line's tax amount.
 *
 * Approved contract: `taxRate -> taxAmount -> taxTotal -> total`.
 *
 * Mirrors the sales-side rule in `SalesService.getSalesLineAmounts`
 * (`SalesService.ts:74-85`) — percent rate, clamped to 0-100, rounded to 2dp —
 * with one deliberate difference in precedence. Sales lets an explicit
 * `taxAmount` win; here the **rate** wins when present, because the AP line form
 * (`SupplierInvoicesPage.tsx:131-134`) exposes `taxRate` as its only tax control
 * and seeds `taxAmount: 0` (`:652`). With sales precedence the seed `0` would
 * always win and the rate the user typed would stay inert, which is the defect
 * this replaces. An explicit `taxAmount` is therefore honoured only when no
 * positive rate is supplied — which is exactly the shape used by programmatic
 * callers, imports and `VatPosting.test.ts` (which set `taxAmount` with no
 * `taxRate`, and are unaffected).
 *
 * `totalPrice` is the NET line total (`quantity x unitPrice`), so the tax is
 * computed on the net and added once by the caller - it is never folded into
 * `totalPrice`, which would double-count it (see the note at
 * `SupplierInvoicesPage.tsx:352-360`).
 */
export function getSupplierInvoiceLineTax(line: {
  totalPrice?: number;
  taxAmount?: number;
  taxRate?: number;
}): number {
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const totalPrice = num(line.totalPrice);
  const taxRate = Math.min(100, Math.max(0, num(line.taxRate)));
  const rawTax = line.taxRate != null && taxRate > 0
    ? (totalPrice * taxRate) / 100
    : num(line.taxAmount);
  return round2(Math.max(0, rawTax));
}

/**
 * Apply {@link getSupplierInvoiceLineTax} to every line, returning the lines with
 * a settled `taxAmount` plus the document totals.
 *
 * Settling `taxAmount` on the line - rather than adjusting `taxTotal` separately -
 * is what keeps the VAT-input journal line correct: `AccountingEventHandler
 * .supplierInvoice` (`:316-317`) sums `l.taxAmount`, so it picks up the very same
 * figure. Deriving the amount in one place means the total and the VAT line can
 * never disagree, and the tax is added exactly once.
 */
export function priceSupplierInvoiceLines(lines: SupplierInvoiceLine[]): {
  lines: SupplierInvoiceLine[];
  subtotal: number;
  taxTotal: number;
  total: number;
} {
  const priced = lines.map((l) => {
    const taxAmount = getSupplierInvoiceLineTax(l);
    return taxAmount === (l.taxAmount ?? 0) ? l : { ...l, taxAmount };
  });
  const subtotal = priced.reduce((sum, l) => sum + l.totalPrice, 0);
  const taxTotal = priced.reduce((sum, l) => sum + (l.taxAmount ?? 0), 0);
  return { lines: priced, subtotal, taxTotal, total: subtotal + taxTotal };
}

export class InvoiceService extends BaseEntityService<SupplierInvoice> {
  private static instance: InvoiceService;

  private constructor() {
    super(COLLECTIONS.SUPPLIER_INVOICES);
  }

  static getInstance(): InvoiceService {
    if (!InvoiceService.instance) {
      InvoiceService.instance = new InvoiceService();
    }
    return InvoiceService.instance;
  }

  /**
   * Purchase-order statuses that may still be invoiced. This is the SAME rule
   * the create form's selector applies and the same guard this service enforces
   * before loading a PO's lines, so the picker and the domain cannot drift apart.
   *
   * `completed` is included, and it is the status that makes a PO MOST
   * invoiceable. `postGoodsReceipt` (`ProcurementService`) assigns `completed`
   * the moment cumulative posted receipts reach the ordered quantity, so a fully
   * received PO left this list at exactly the point the supplier's invoice
   * becomes due — the picker reported "no eligible order" for the one document
   * the user was invoicing. Nothing else in the invoice flow cared about the
   * status: `createInvoice` only requires the PO to exist and
   * `computeThreeWayMatch` compares PO lines against posted receipt quantities,
   * both of which are at their best for a fully received order.
   *
   * This is deliberately NOT the receiving rule. `ProcurementService` accepts
   * only `sent` / `partially_received` for receiving and short-closing, and that
   * is a different question ("may more goods still arrive?"). The two lists are
   * allowed to differ; they used to be described as one rule and were not.
   *
   * A short-closed PO is also `completed`, and needs no separate rule here: the
   * remaining-quantity arithmetic below is derived from POSTED goods receipts,
   * so a short-closed order can only ever offer the goods that actually arrived,
   * never the cancelled backorder.
   */
  static readonly INVOICEABLE_PO_STATUSES = ['sent', 'partially_received', 'completed'] as const;

  /**
   * Membership test for the eligible set.
   *
   * `po.status` is a wider union than the eligible list, so a bare
   * `.includes(po.status)` will not type-check without widening the array to
   * the whole union — which would defeat the point of naming the eligible set.
   * Narrowing to `readonly string[]` here keeps the list narrow and the cast in
   * one documented place.
   */
  private static isInvoiceableStatus(status: string): boolean {
    return (InvoiceService.INVOICEABLE_PO_STATUSES as readonly string[]).includes(status);
  }

  /**
   * The lines a PO can still be invoiced for, so the user does not retype the
   * whole purchase order by hand.
   *
   * Quantity is the existing three-way-match arithmetic, not a new rule:
   * received (posted goods receipts, UOM-normalised into PO line units by
   * `getReceivedByProductInPoUnits`) MINUS what the PO's own non-cancelled
   * supplier invoices already claim. A line at zero remaining is omitted, which
   * is what keeps a fully-consumed PO from producing phantom lines.
   *
   * Remaining is also capped at the PO line quantity, because `poQty` is what
   * `computeThreeWayMatch` compares the invoice against — a line above it would
   * be rejected by the match the user is explicitly trying to pass.
   *
   * A DRAFT invoice counts as claimed. It has not yet reduced any accrual, but
   * it is an outstanding claim on the same received goods, and letting a second
   * invoice be raised against it is the over-billing this arithmetic prevents.
   */
  async getInvoiceablePurchaseOrderLines(purchaseOrderId: string): Promise<{
    purchaseOrder: PurchaseOrder;
    supplierId: string;
    poNumber: string;
    costCenterId?: string;
    lines: Array<{
      productId: string;
      productCode: string;
      productName: string;
      unit: string;
      quantity: number;
      unitPrice: number;
      purchaseOrderId: string;
    }>;
  }> {
    // The PO and goods-receipt reads are governed by `procurement:read` in
    // firestore.rules, so the check is declared rather than left to fail as an
    // opaque permission error.
    await AuthorizationService.requirePermission(Permissions.PROCUREMENT_READ);

    const po = await this._fetchPO(purchaseOrderId);
    if (!po) throw new Error('Purchase order not found');
    if (!InvoiceService.isInvoiceableStatus(po.status)) {
      throw new Error(
        `Purchase order ${po.poNumber} is ${po.status} and cannot be invoiced. Only a sent, partially received or completed purchase order can be invoiced.`,
      );
    }

    // P4: the `returned` term. `receivedByProduct` is the NET figure — posted
    // receipts MINUS posted purchase returns — so this helper and the T1a
    // integrity boundary read the SAME base. Subtracting returns here only would
    // make the picker stricter than the boundary, which is the drift the boundary
    // comment explicitly forbids: a line the picker offers and the boundary
    // refuses looks like a bug, and a line the boundary permits but the picker
    // hides is an over-billing path around the UI.
    const [receivedByProduct, claimedByProduct] = await Promise.all([
      procurementService.getReceivedByProductInPoUnits(po),
      this._invoicedQuantitiesByProductForPO(po),
    ]);
    const returnedByProduct = await procurementService.getReturnedByProductForPo(po);

    const lines = [];
    for (const item of po.items ?? []) {
      const received = receivedByProduct.get(item.productId) ?? 0;
      const returned = returnedByProduct.get(item.productId) ?? 0;
      const claimed = claimedByProduct.get(item.productId) ?? 0;
      // Returns come first: goods that went back to the supplier were never
      // invoiceable, so they must not be re-offered after being claimed.
      // Clamped at 0 so a malformed return set can never yield a negative
      // remaining, which would silently drop the line instead of erroring.
      const netReceived = Math.max(0, received - returned);
      const remaining = Math.min(netReceived - claimed, item.quantity);
      if (remaining <= QTY_EPSILON) continue;
      lines.push({
        productId: item.productId,
        productCode: item.productCode,
        productName: item.productName,
        unit: item.unit,
        quantity: Math.round(remaining * 1000) / 1000,
        unitPrice: item.unitPrice,
        purchaseOrderId: po.id,
      });
    }

    return {
      purchaseOrder: po,
      supplierId: po.supplierId,
      poNumber: po.poNumber,
      costCenterId: po.costCenterId,
      lines,
    };
  }

  /**
   * What this PO's surviving invoices already claim, per product.
   *
   * `getInvoicesByPO` filters server-side on `purchaseOrderId` (a single
   * equality, so no composite is needed) rather than downloading every supplier
   * invoice to group in the browser.
   */
  private async _invoicedQuantitiesByProductForPO(po: PurchaseOrder): Promise<Map<string, number>> {
    const invoices = await this.getInvoicesByPO(po.id);
    const claimed = new Map<string, number>();
    for (const invoice of invoices) {
      // A cancelled invoice claims nothing and releases its quantity.
      if (invoice.status === 'cancelled') continue;
      for (const line of invoice.lines ?? []) {
        claimed.set(line.productId, (claimed.get(line.productId) ?? 0) + (line.quantity ?? 0));
      }
    }
    return claimed;
  }

  // ── Supplier-invoice integrity boundary ──────────────────────────────────────
  //
  // ONE boundary, THREE call sites: `createInvoice`, `matchInvoice`,
  // `postInvoice`.
  //
  // Until now the only thing standing between a supplier invoice and a double
  // billing was `getInvoiceablePurchaseOrderLines` — a READ helper called from
  // two React hooks. The service itself enforced nothing on the write path:
  //
  //   * `createInvoice` checked that each linked goods receipt *existed* and
  //     nothing else, so a DRAFT receipt was accepted.
  //   * `matchInvoice` folded every linked receipt into the "received" pool
  //     regardless of status, so a DRAFT receipt satisfied the three-way match.
  //   * Nothing anywhere checked that the receipt belonged to the invoice's
  //     purchase order, so a receipt received under PO-2 satisfied a match on
  //     PO-1 and `postInvoice` then reversed PO-2's accrual.
  //   * `computeThreeWayMatch` compares against the GROSS received quantity, so
  //     a second invoice for the same goods also matched.
  //
  // That reaches the ledger, not just the subledger: `postInvoice` reverses a
  // receipt's `purchase_receipt` accrual by `goodsReceiptIds`, and a receipt
  // already reversed by an earlier invoice silently yields no reversal while
  // the invoice still posts `Dr Inventory / Cr AP`.
  //
  // The invariants, in the order they are checked:
  //
  //   1. every linked goods receipt exists and is `posted`
  //   2. every linked goods receipt belongs to the invoice's purchase order
  //   3. the purchase order's supplier is the invoice's supplier
  //   4. claimed quantity <= received quantity, net of surviving sibling invoices
  //
  // `getInvoiceablePurchaseOrderLines` keeps its own copy of the
  // remaining-quantity arithmetic for the picker. Invariant 4 deliberately uses
  // the SAME figures — posted receipts across the whole purchase order, in PO
  // line units, capped at the ordered quantity — so the helper can only ever be
  // MORE permissive than the boundary, never stricter. A picker offering a line
  // the boundary then refuses is a stale-read race; a picker offering less is a
  // bug.

  /**
   * Inputs the boundary needs that CANNOT be read inside a transaction.
   *
   * Two of the three reads are queries — posted receipts across the purchase
   * order, and the sibling invoices claiming them — and the Firestore client
   * SDK cannot run a query inside a transaction (`TransactionContext` documents
   * this; `Transaction.get` strictly validates a `DocumentReference`). So the
   * query-shaped half is gathered here, before the transaction opens, and only
   * the DOCUMENT reads are re-verified inside it.
   */
  private async prepareInvoiceIntegrity(input: {
    purchaseOrderId?: string;
    goodsReceiptIds?: string[];
    /** The invoice being validated never counts as its own sibling claimant. */
    excludeInvoiceId?: string;
  }): Promise<{
    purchaseOrderId?: string;
    goodsReceiptIds: string[];
    /** Sibling invoice documents to re-read inside the transaction. */
    siblingInvoiceIds: string[];
    /**
     * NET posted receipts across the PO, in PO line units: posted received
     * MINUS posted returned. P4 — kept net here so the boundary's allowance and
     * `getInvoiceablePurchaseOrderLines` read the same base. This is a
     * quantity-INPUT change only; the claim arithmetic and every invariant
     * semantic are unchanged.
     */
    receivedByProduct: Map<string, number>;
  }> {
    const purchaseOrderId = input.purchaseOrderId || undefined;
    const goodsReceiptIds = [...new Set((input.goodsReceiptIds ?? []).filter(Boolean))];
    const siblingInvoiceIds: string[] = [];
    let receivedByProduct = new Map<string, number>();

    if (purchaseOrderId) {
      const po = await this._fetchPO(purchaseOrderId);
      if (po) {
        const [received, returned] = await Promise.all([
          procurementService.getReceivedByProductInPoUnits(po),
          procurementService.getReturnedByProductForPo(po),
        ]);
        // Net, floored at zero per product so an inconsistent return set can
        // never produce a negative allowance.
        receivedByProduct = new Map<string, number>();
        for (const [productId, quantity] of received) {
          const net = quantity - (returned.get(productId) ?? 0);
          if (net > 0) receivedByProduct.set(productId, net);
        }
      }
      const siblings = await this.getInvoicesByPO(purchaseOrderId);
      for (const sibling of siblings) {
        if (sibling.id === input.excludeInvoiceId) continue;
        siblingInvoiceIds.push(sibling.id);
      }
    }

    return { purchaseOrderId, goodsReceiptIds, siblingInvoiceIds, receivedByProduct };
  }

/**
   * INVARIANTS 1-3 — document integrity. GR exists, GR is posted, GR belongs to
   * the PO, PO supplier is the invoice supplier.
   *
   * Pure document reads, so it is safe in any transaction and needs no prepared
   * refs. Returns the PO's ordered quantities, which the claim checks reuse so
   * the PO is read once per call.
   *
   * These three are enforced at create, match AND post. At `matchInvoice` they
   * are hard failures rather than diagnostics because each of them makes
   * `computeThreeWayMatch` produce a SEMANTICALLY FALSE result — a foreign
   * receipt or a receipt that was never posted would otherwise be reported as a
   * clean `fully_matched`. There is no honest variance to surface.
   */
  private async assertDocumentIntegrity(
    ctx: TransactionContext,
    refs: { purchaseOrderId?: string; goodsReceiptIds: string[] },
    invoice: { supplierId: string },
  ): Promise<Map<string, number>> {
    // ── 1. every linked goods receipt exists and is posted ──
    const grs: GoodsReceipt[] = [];
    for (const grId of refs.goodsReceiptIds) {
      const snap = await ctx.get(ctx.docRef(COLLECTIONS.GOODS_RECEIPTS, grId));
      if (!snap.exists()) {
        throw new Error(`Goods receipt ${grId} not found`);
      }
      const gr = snap.data() as GoodsReceipt;
      if (gr.status !== 'posted') {
        throw new Error(
          `Goods receipt ${gr.grNumber ?? grId} is ${gr.status ?? 'unknown'}; only a posted goods receipt can be invoiced. Post it first.`,
        );
      }
      // `id` after the spread: the document KEY is authoritative, and a stored
      // `id` field must not shadow it (TS2783 — `tsc -b` rejects the other order).
      grs.push({ ...gr, id: grId });
    }

    // ── 2 + 3. purchase-order linkage and supplier identity ──
    const orderedByProduct = new Map<string, number>();
    if (refs.purchaseOrderId) {
      const poSnap = await ctx.get(ctx.docRef(COLLECTIONS.PURCHASE_ORDERS, refs.purchaseOrderId));
      if (poSnap.exists()) {
        const po = { id: refs.purchaseOrderId, ...poSnap.data() } as PurchaseOrder;
        const poRef = po.poNumber ?? po.id;
        for (const gr of grs) {
          if (gr.purchaseOrderId && gr.purchaseOrderId !== po.id) {
            throw new Error(
              `Goods receipt ${gr.grNumber ?? gr.id} does not belong to purchase order ${poRef}`,
            );
          }
        }
        if (po.supplierId && po.supplierId !== invoice.supplierId) {
          throw new Error(
            `Invoice supplier ${invoice.supplierId} does not match purchase order ${poRef} supplier ${po.supplierId}`,
          );
        }
        for (const line of po.items ?? []) {
          orderedByProduct.set(
            line.productId,
            (orderedByProduct.get(line.productId) ?? 0) + line.quantity,
          );
        }
      }
      // A purchase order that cannot be resolved is NOT a document-integrity
      // failure — it is the "nothing grounded to compare against" condition the
      // match engine already reports as `pending`, and that report is worth
      // keeping. It stays fail-closed anyway: `computeThreeWayMatch` returns
      // `pending` for every line, so the invoice never becomes `matched`, and an
      // empty `orderedByProduct` makes the post-time allowance 0 so no line can
      // be posted either. `createInvoice` keeps its own explicit refusal for a
      // purchase order named at creation time.
    }

    return orderedByProduct;
  }

  /**
   * Per-product claim arithmetic shared by the create-time admission check and
   * the authoritative post-time check. One row per product on this invoice.
   */
  private async computeClaimRows(
    ctx: TransactionContext,
    refs: { purchaseOrderId?: string; siblingInvoiceIds: string[]; receivedByProduct: Map<string, number> },
    invoice: { lines: SupplierInvoiceLine[]; matchTolerance?: { qtyTolerancePct?: number } },
    orderedByProduct: Map<string, number>,
  ): Promise<Array<{ productId: string; received: number; ordered: number; claimed: number; own: number; allowed: number }>> {
    // No PO means nothing to net against. That case is already fail-closed
    // downstream: `computeThreeWayMatch` returns `pending` for every line
    // without a PO, which keeps the invoice `draft`, and `postInvoice` refuses
    // anything that is not `matched`.
    if (!refs.purchaseOrderId) return [];

    // Re-read each sibling DOCUMENT inside the transaction. The ID list came
    // from a pre-transaction query (a query cannot run inside one), but the
    // statuses and quantities that decide the claim are read fresh, so a sibling
    // that was cancelled or grew in the meantime is seen correctly.
    const claimedByProduct = new Map<string, number>();
    for (const siblingId of refs.siblingInvoiceIds) {
      const snap = await ctx.get(ctx.docRef(COLLECTIONS.SUPPLIER_INVOICES, siblingId));
      if (!snap.exists()) continue;
      const sibling = snap.data() as SupplierInvoice;
      // A cancelled invoice claims nothing and releases its quantity — the same
      // rule `getInvoiceablePurchaseOrderLines` applies.
      //
      // !! EVERY OTHER STATUS — INCLUDING `draft` — COUNTS AS A CLAIM.        !!
      // !! This is LOAD-BEARING for P3 and is not an incidental detail.       !!
      // Because a draft occupies the claim space, competing claims are        !!
      // serialised at CREATE time: two invoices can only both exist if their   !!
      // CREATES race, and Firestore commits are durable and immediately       !!
      // visible, so whichever `postInvoice` runs second always observes the    !!
      // first's claim and is refused. At most one competing claim can post.    !!
      // Removing `draft` from this condition silently reopens the            !!
      // double-invoice hole — see `InvoiceService.integrity.test.ts`.         !!
      if (sibling.status === 'cancelled') continue;
      for (const line of sibling.lines ?? []) {
        claimedByProduct.set(
          line.productId,
          (claimedByProduct.get(line.productId) ?? 0) + (line.quantity ?? 0),
        );
      }
    }

    const ownByProduct = new Map<string, number>();
    for (const line of invoice.lines ?? []) {
      ownByProduct.set(
        line.productId,
        (ownByProduct.get(line.productId) ?? 0) + (line.quantity ?? 0),
      );
    }

    // The allowance carries the SAME quantity tolerance the three-way match
    // already grants. Without it this would be stricter than the domain it
    // protects: a 10.5 line against 10 received is `qty_variance` /
    // `partial_match` and legitimately postable. The job here is to stop DOUBLE
    // billing, not to re-litigate a tolerance the match has already granted.
    const qtyTolerancePct = invoice.matchTolerance?.qtyTolerancePct ?? DEFAULT_QTY_TOLERANCE_PCT;

    return [...ownByProduct.entries()].map(([productId, own]) => {
      const received = refs.receivedByProduct.get(productId) ?? 0;
      const ordered = orderedByProduct.get(productId) ?? 0;
      return {
        productId,
        received,
        ordered,
        claimed: claimedByProduct.get(productId) ?? 0,
        own,
        // Same base as the picker: posted receipts bounded by the ordered
        // quantity, so a tolerance over-receipt cannot be invoiced beyond what
        // was ordered.
        allowed: Math.min(received, ordered) * (1 + qtyTolerancePct / 100),
      };
    });
  }

  private claimOvershootMessage(
    row: { productId: string; received: number; ordered: number; claimed: number; own: number; allowed: number },
    qtyTolerancePct: number,
  ): string {
    return (
      `Invoice exceeds the quantity available to invoice for product ${row.productId}: `
      + `received ${row.received}, ordered ${row.ordered}, already invoiced ${row.claimed}, `
      + `this invoice ${row.own} (tolerance ${qtyTolerancePct}%)`
    );
  }

  /**
   * INVARIANT 4 at CREATE — claim ADMISSION.
   *
   * Refuses a new invoice only when an EXISTING claim already consumes the
   * available quantity. A lone first claim is admitted even when its own
   * quantity exceeds what was received, because that draft is precisely what
   * `matchInvoice` needs in order to report a real `mismatch` / `qtyVariance`
   * for the user to chase. Admitting it costs nothing financially — `postInvoice`
   * is the authoritative gate — and refusing it would destroy the diagnostic.
   *
   *   received 10 · invoice A draft 20 -> admitted (first diagnostic claim)
   *   received 10 · invoice B draft  1 -> refused, A already claims the allowance
   */
  private async assertClaimAdmission(
    ctx: TransactionContext,
    refs: { purchaseOrderId?: string; siblingInvoiceIds: string[]; receivedByProduct: Map<string, number> },
    invoice: { lines: SupplierInvoiceLine[]; matchTolerance?: { qtyTolerancePct?: number } },
    orderedByProduct: Map<string, number>,
  ): Promise<void> {
    const qtyTolerancePct = invoice.matchTolerance?.qtyTolerancePct ?? DEFAULT_QTY_TOLERANCE_PCT;
    const rows = await this.computeClaimRows(ctx, refs, invoice, orderedByProduct);
    const contested = rows.filter(
      (r) => r.claimed > 0 && r.claimed + r.own - r.allowed > QTY_EPSILON,
    );
    if (contested.length > 0) {
      throw new Error(this.claimOvershootMessage(contested[0]!, qtyTolerancePct));
    }
  }

  /**
   * INVARIANT 4 at POST — the authoritative check.
   *
   * Strict: ANY over-claim refuses, including a lone first claim. This runs
   * after the fresh invoice read and before any accrual reversal or journal
   * write, so nothing financial is committed against state the match no longer
   * describes.
   *
   * The `received` figure is a PRE-TRANSACTION snapshot (it comes from a query)
   * because the Firestore client SDK cannot run a query inside a transaction.
   * That is acceptable and is NOT what serialises competing claims — the
   * contested quantity is the CLAIM SET, and that is handled by draft-counts-as-
   * claim admission at create plus this authoritative re-check. See the P3 note
   * on `computeClaimRows`.
   *
   * KNOWN LIMIT, stated rather than papered over: the sibling ID LIST is that
   * same pre-transaction query snapshot. A claim that first APPEARS inside the
   * window between prepare and this check is therefore not observed. It is not
   * reachable through the service API — `createInvoice` runs claim admission, so
   * a competitor cannot commit inside the window without first being refused for
   * competing with this invoice — but `updateInvoice` is NOT gated by this
   * boundary, and it is the only remaining theoretical route. Gating
   * `updateInvoice` is deliberately out of T1a's scope and is recorded as a
   * follow-up rather than silently assumed safe.
   */
  private async assertClaimIntegrity(
    ctx: TransactionContext,
    refs: { purchaseOrderId?: string; siblingInvoiceIds: string[]; receivedByProduct: Map<string, number> },
    invoice: { lines: SupplierInvoiceLine[]; matchTolerance?: { qtyTolerancePct?: number } },
    orderedByProduct: Map<string, number>,
  ): Promise<void> {
    const qtyTolerancePct = invoice.matchTolerance?.qtyTolerancePct ?? DEFAULT_QTY_TOLERANCE_PCT;
    const rows = await this.computeClaimRows(ctx, refs, invoice, orderedByProduct);
    for (const row of rows) {
      if (!(row.own > 0)) {
        throw new Error(`Invoice line quantity for product ${row.productId} must be positive`);
      }
      if (row.claimed + row.own - row.allowed > QTY_EPSILON) {
        throw new Error(this.claimOvershootMessage(row, qtyTolerancePct));
      }
    }
  }

  /** List invoices with pagination and filters. */
  async listInvoices(params: SupplierInvoiceListParams = {}): Promise<{
    data: SupplierInvoice[];
    hasMore: boolean;
    nextCursor?: unknown;
  }> {
    const constraints: (import('firebase/firestore').QueryConstraint)[] = [];
    if (params.status) {
      constraints.push(where('status', '==', params.status));
    }
    if (params.supplierId) {
      constraints.push(where('supplierId', '==', params.supplierId));
    }
    if (params.purchaseOrderId) {
      constraints.push(where('purchaseOrderId', '==', params.purchaseOrderId));
    }
    if (params.dateFrom || params.dateTo) {
      if (params.dateFrom) {
        constraints.push(where('invoiceDate', '>=', Timestamp.fromDate(params.dateFrom)));
      }
      if (params.dateTo) {
        constraints.push(where('invoiceDate', '<=', Timestamp.fromDate(params.dateTo)));
      }
    }
    if (params.search) {
      constraints.push(
        where('invoiceNumber', '>=', params.search),
        where('invoiceNumber', '<=', params.search + '\uf8ff'),
      );
    }
    return this.queryPaginated({
      constraints,
      orderByField: 'invoiceDate',
      orderDirection: 'desc',
      limitCount: params.pageSize ?? 20,
      cursor: params.cursor,
    });
  }

  /** Get invoices by supplier. */
  async getInvoicesBySupplier(supplierId: string): Promise<SupplierInvoice[]> {
    return this.query({
      constraints: [where('supplierId', '==', supplierId)],
      orderByField: 'invoiceDate',
      orderDirection: 'desc',
    });
  }

  /**
 * Get invoices by purchase order.
 *
 * Deliberately UNORDERED. Both callers use this as an order-independent claim
 * aggregation (`_invoicedQuantitiesByProductForPO` for the picker,
 * `prepareInvoiceIntegrity` for the boundary), and an `orderBy` is a FILTER in
 * Firestore, not a sort-after: any claiming document lacking that field is
 * excluded from the result set entirely. Ordering by `invoiceDate` therefore made
 * a claiming invoice INVISIBLE to the double-billing check — the same defect
 * class as an ordered list silently dropping documents written without the
 * orderBy field. A single equality needs no composite index either way.
 */
async getInvoicesByPO(purchaseOrderId: string): Promise<SupplierInvoice[]> {
    return this.query({
      constraints: [where('purchaseOrderId', '==', purchaseOrderId)],
    });
  }

  /**
   * Get invoices linked to a goods receipt (read-only reverse finder for the
   * GR details drawer). Matches invoices whose `goodsReceiptIds` array
   * contains the GR id — the inverse of the invoice → GR reference.
   */
  async getInvoicesByGoodsReceipt(goodsReceiptId: string): Promise<SupplierInvoice[]> {
    return this.query({
      constraints: [where('goodsReceiptIds', 'array-contains', goodsReceiptId)],
      orderByField: 'invoiceDate',
      orderDirection: 'desc',
    });
  }

  /** Create a draft supplier invoice. */
  /**
   * Bare-create bypass guard.
   *
   * $(System.Collections.Hashtable.ent) has domain invariants that ONLY `createInvoice()` enforces, because
   * it validates the goods-receipt link and invoiceability before any accrual is touched. BaseService.create() is a plain ddDoc with no such check, so
   * reaching for it produces a document that silently violates those invariants.
   *
   * Deliberately a runtime THROW rather than protected: create() is public on
   * the base class and is the idiomatic path for entities with no extra rules, so
   * narrowing the base would break ~6 legitimate master-data call sites for no
   * benefit. This throws instead, so an untyped or s any caller fails loudly
   * rather than writing a bad document.
   *
   * NOT a security boundary - any client with SDK access can ddDoc this
   * collection directly. irestore.rules is the actual enforcement; see the
   * delivery_invoice_locks work for the uniqueness this cannot provide.
   */
  override async create(
    _data: Partial<SupplierInvoice> & Record<string, unknown>,
  ): Promise<SupplierInvoice> {
    throw new Error(
      'InvoiceService.create() is disabled: it bypasses createInvoice() and the invariants it enforces. ' +
        'Call createInvoice() instead.',
    );
  }
  async createInvoice(
    data: SupplierInvoiceCreate,
    _userId: string,
    _userEmail: string,
  ): Promise<SupplierInvoice> {
    void _userId;
    void _userEmail;
    await AuthorizationService.requirePermission(Permissions.PROCUREMENT_WRITE);

    // The base currency is read BEFORE the transaction opens because the settings
    // document is a single-document read the transaction does not otherwise need.
    //
    // It is read LENIENTLY here on purpose. A missing configuration must not mask
    // the invoice's own validation errors — "this goods receipt is still draft" is
    // the actionable message, and it used to be replaced by a complaint about
    // currency. The hard refusal lives in `assertDocumentCurrency`, which runs
    // after every other check and still aborts before the single write.
    const baseCurrency = resolveConfiguredBaseCurrency(await accountingSettingsService.getSettings()) ?? '';

    const invoiceNumber = await documentNumberService.next('SI');

    // Integrity inputs that need a QUERY (posted receipts across the PO, and the
    // sibling invoices already claiming them) are gathered before the
    // transaction opens; `assertInvoiceIntegrity` re-verifies the document half
    // inside it.
    const integrityRefs = await this.prepareInvoiceIntegrity({
      purchaseOrderId: data.purchaseOrderId,
      goodsReceiptIds: data.goodsReceiptIds,
    });

    return runBusinessTransaction({
      operation: async (ctx) => {
        const ref = doc(ctx.collectionRef(COLLECTIONS.SUPPLIER_INVOICES));

        // Validate and enrich lines
        const linesWithId: SupplierInvoiceLine[] = data.lines.map((l, idx) => ({
          ...l,
          id: `line-${idx + 1}`,
          matchResult: 'pending',
        }));

        // Calculate totals. `taxRate` -> `taxAmount` happens here, on the line, so
        // the same settled amount feeds both the document total and the
        // VAT-input line in AccountingEventHandler (which sums `taxAmount`).
        const priced = priceSupplierInvoiceLines(linesWithId);
        const lines = priced.lines;
        const { subtotal, taxTotal, total } = priced;

        let poNumber: string | undefined;
        let inheritedCostCenterId: string | undefined;
        if (data.purchaseOrderId) {
          const poSnap = await ctx.get(doc(ctx.collectionRef(COLLECTIONS.PURCHASE_ORDERS), data.purchaseOrderId));
          if (!poSnap.data()) throw new Error('Referenced Purchase Order not found');
          const poData = poSnap.data() as { poNumber?: string; costCenterId?: string };
          if (poData) {
            poNumber = poData.poNumber;
            inheritedCostCenterId = poData.costCenterId;
          }
        }
        for (const grId of data.goodsReceiptIds) {
          const grSnap = await ctx.get(doc(ctx.collectionRef(COLLECTIONS.GOODS_RECEIPTS), grId));
          if (!grSnap.data()) throw new Error(`Referenced Goods Receipt ${grId} not found`);
        }

        const supplierSnap = await ctx.get(doc(ctx.collectionRef(COLLECTIONS.SUPPLIERS), data.supplierId));
        const supplier = supplierSnap.data();
        if (!supplier) throw new Error('Supplier not found');

        // Document integrity (invariants 1-3), then claim ADMISSION
        // (invariant 4). Runs after every read in this transaction and before the
        // single `ctx.set`, so a refused invoice commits nothing. Admission does
        // not reject a lone first over-quantity claim — that draft is what lets
        // `matchInvoice` report a real variance — but it does refuse a new claim
        // competing with an existing one.
        const orderedByProduct = await this.assertDocumentIntegrity(ctx, integrityRefs, {
          supplierId: data.supplierId,
        });
        await this.assertClaimAdmission(ctx, integrityRefs, { lines: linesWithId }, orderedByProduct);

        // Currency is judged LAST, immediately before the only write, so a
        // configuration problem never pre-empts a specific validation error: an
        // unconfigured company must not turn "this goods receipt is still draft"
        // into a complaint about currency.
        //
        // Precedence is unchanged from the original expression — caller, then the
        // supplier's own default, then the ledger base — except the last step is
        // now the CONFIGURED base currency instead of the literal 'SAR'.
        //
        // The create form used to declare the literal 'SAR', so every invoice
        // raised through the UI was labelled FOREIGN against an EGP ledger. The
        // amounts were EGP; only the label was wrong, and the label is what
        // selects the conversion branch at posting time. This also now refuses a
        // foreign currency carrying no usable rate, which the old code accepted
        // silently and only discovered when posting.
        const { currency, exchangeRate } = assertDocumentCurrency(
          data.currency?.trim() || (supplier.currency as string | undefined)?.trim() || baseCurrency,
          data.exchangeRate,
          baseCurrency,
        );

    const docData = {
      invoiceNumber,
      supplierInvoiceNumber: data.supplierInvoiceNumber,
      supplierId: data.supplierId,
      supplierName: supplier.name,
      supplierTaxId: supplier.taxId,
      invoiceDate: Timestamp.fromDate(data.invoiceDate),
      dueDate: Timestamp.fromDate(data.dueDate),
      currency,
      exchangeRate,
      paymentTerms: data.paymentTerms,
      purchaseOrderId: data.purchaseOrderId,
      purchaseOrderNumber: poNumber,
      goodsReceiptIds: data.goodsReceiptIds,
      // the PRICED lines, so the persisted `taxAmount` matches `taxTotal` above
      lines,
      costCenterId: data.costCenterId ?? inheritedCostCenterId,
      subtotal,
      taxTotal,
      total,
      paidAmount: 0,
      balance: total,
      status: 'draft' as SupplierInvoiceStatus,
      matchStatus: 'pending',
      matchTolerance: {
        priceTolerancePct: DEFAULT_PRICE_TOLERANCE_PCT,
        qtyTolerancePct: DEFAULT_QTY_TOLERANCE_PCT,
      },
      notes: data.notes,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
      deletedAt: undefined,
    };

        ctx.set(ref, docData);
        return { id: ref.id, ...docData } as SupplierInvoice;
      },
      audit: {
        action: 'INVOICE_CREATED',
        resource: COLLECTIONS.SUPPLIER_INVOICES,
        resourceId: (r) => r.id,
        // Read the document's OWN `total` (subtotal - discount + tax) rather than
        // re-summing `totalPrice`, which is the net subtotal. The two differ
        // whenever the invoice carries tax or a discount, so the audit row could
        // not be reconciled to the document it records. The operation returns
        // `{ id, ...docData }`, so `r.total` is the persisted value.
        metadata: (r) => ({
          invoiceNumber,
          supplierId: data.supplierId,
          total: (r as unknown as SupplierInvoice).total,
        }),
      },
    });
  }

  /** Update a draft invoice. */
  async updateInvoice(
    id: string,
    data: SupplierInvoiceUpdate,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.PROCUREMENT_WRITE);

    const existing = await this.getById(id);
    if (!existing) throw new Error('Invoice not found');
    if (existing.status !== 'draft') throw new Error('Only draft invoices can be updated');

    const linesWithId: SupplierInvoiceLine[] = (data.lines ?? existing.lines).map((l, idx) => ({
      ...l,
      id: `line-${idx + 1}`,
      matchResult: 'pending', // reset match on update
    }));

    // `taxRate` -> `taxAmount`, exactly as on create. Re-pricing is confined to
    // DRAFT invoices by the guard above (`Only draft invoices can be updated`),
    // so an already-posted invoice is never silently repriced: `postInvoice`
    // moves it out of `draft` and it becomes immutable to this method.
    const priced = priceSupplierInvoiceLines(linesWithId);
    const { subtotal, taxTotal, total } = priced;

    const payload: Record<string, unknown> = {
      // the PRICED lines, so the persisted `taxAmount` matches `taxTotal`
      lines: priced.lines,
      subtotal,
      taxTotal,
      total,
      balance: total - existing.paidAmount,
      updatedAt: Timestamp.now(),
    };
    if (data.supplierInvoiceNumber) payload.supplierInvoiceNumber = data.supplierInvoiceNumber;
    if (data.invoiceDate) payload.invoiceDate = Timestamp.fromDate(data.invoiceDate);
    if (data.dueDate) payload.dueDate = Timestamp.fromDate(data.dueDate);
    // Same date coherence rules as every other document path: no future
    // invoice date, and a due date never before the invoice date (on the
    // RESULTING pair, so editing only one of the two is still checked).
    if (data.invoiceDate) assertNotInFuture(data.invoiceDate, 'Invoice date');
    assertOnOrAfter(
      data.dueDate ?? existing.dueDate.toDate(),
      data.invoiceDate ?? existing.invoiceDate.toDate(),
      'Due date',
      'Invoice date',
    );
    if (data.currency !== undefined || data.exchangeRate !== undefined) {
      // Currency and rate are validated as a PAIR, never one at a time. Setting
      // them independently is what let an edit retag an EGP invoice as SAR while
      // keeping the old rate, or move to a foreign currency with no rate at all.
      // An edit that touches neither leaves the stored pair exactly as it was, so
      // this cannot silently migrate a document.
      const baseCurrency = resolveConfiguredBaseCurrency(await accountingSettingsService.getSettings()) ?? '';
      const { currency, exchangeRate } = assertDocumentCurrency(
        data.currency?.trim() || (existing.currency as string | undefined),
        data.exchangeRate ?? (existing.exchangeRate as number | undefined),
        baseCurrency,
      );
      payload.currency = currency;
      payload.exchangeRate = exchangeRate;
    }
    if (data.paymentTerms) payload.paymentTerms = data.paymentTerms;
    if (data.purchaseOrderId) payload.purchaseOrderId = data.purchaseOrderId;
    if (data.goodsReceiptIds) payload.goodsReceiptIds = data.goodsReceiptIds;
    if (data.notes !== undefined) payload.notes = data.notes;
    if (data.costCenterId !== undefined) payload.costCenterId = data.costCenterId;

    await this.updateWithAudit(id, payload, userId, userEmail);
  }

  /**
   * Perform three-way match: Invoice ↔ PO ↔ GR.
   *
   * The matching model is defined entirely by the existing domain types
   * (no new business rules invented here):
   *
   *   - Each invoice line is matched to the Purchase Order line and Goods
   *     Receipt line with the same `productId` (via `purchaseOrderId` and
   *     `goodsReceiptIds`).
   *   - Quantity is compared against the GR (received) quantity using the
   *     invoice's `matchTolerance.qtyTolerancePct` (default 5%).
   *   - Price is compared against the PO (ordered) unit price using
   *     `matchTolerance.priceTolerancePct` (default 2%).
   *   - Per-line `matchResult` (from the `MatchResult` union):
   *       matched        → qty and price agree within tolerance
   *       qty_variance   → qty differs but within tolerance (acceptable)
   *       price_variance → price differs but within tolerance (acceptable)
   *       mismatch       → qty or price exceeds tolerance (blocks posting)
   *       missing_gr     → no GR line for this product (blocks posting)
   *       pending        → not evaluated (no PO / no GR reference)
   *   - Overall `matchStatus`:
   *       fully_matched → every line `matched`
   *       partial_match → all lines acceptable, some within-tolerance variance
   *       mismatch      → at least one line `mismatch` or `missing_gr`
   *       pending       → nothing to compare (no PO or no GR)
   *
   * On success (fully_matched or partial_match) the invoice status becomes
   * `matched`, making it eligible for `postInvoice`. On `mismatch` the
   * invoice stays `draft` so it cannot be posted until corrected and re-matched.
   * Matching is idempotent — re-matching an already-matched invoice recomputes
   * the same result. A posted/paid/cancelled invoice cannot be matched.
   */
  async matchInvoice(id: string, _userId: string, userEmail: string): Promise<ThreeWayMatchResult> {
    const invoice = await this.getById(id);
    if (!invoice) throw new Error('Invoice not found');
    if (invoice.status === 'posted' || invoice.status === 'partially_paid' || invoice.status === 'paid') {
      throw new Error('This invoice has already been posted; it cannot be matched');
    }
    if (invoice.status === 'cancelled') {
      throw new Error('This invoice has been cancelled; it cannot be matched');
    }

    await AuthorizationService.requirePermission(Permissions.PROCUREMENT_WRITE);

    // Pre-resolve the PO + GR line dictionaries before entering the
    // transaction (document reads only; the match result is computed from the
    // same snapshot that `getById` saw).
    const po = invoice.purchaseOrderId
      ? (await this._fetchPO(invoice.purchaseOrderId)) ?? undefined
      : undefined;
    const grs = (
      await Promise.all((invoice.goodsReceiptIds ?? []).map((grId) => this._fetchGR(grId)))
    ).filter((gr): gr is GoodsReceipt => gr !== null);

    // NEW-1 — the match must compare against NET received.
    //
    // Goods that went back to the supplier were never invoiceable, so they are
    // not invoiceable EVIDENCE either. Comparing an invoice for the retained
    // quantity against the GROSS receipt made every return-before-invoice look
    // like a 60% quantity variance, which produced `mismatch` and left the
    // invoice permanently unpostable — the exact ordering P4 exists to serve.
    //
    // The netting is applied to a COPY of the receipts, so `grQty` in the
    // variance report and the line notes now show the net figure the invoice is
    // actually being judged against. Over-quantity BEYOND that net figure is
    // still reported as `mismatch` + `qtyVariance`; this widens what counts as
    // matched, it does not suppress a genuine variance.
    const netGrs = await this.netGoodsReceiptsAfterReturns(grs);

    // Integrity inputs needing a QUERY, gathered before the transaction. This
    // invoice is excluded from its own sibling claimants so a re-match does not
    // count its own quantity. Only the receipt/posted/linkage invariants use
    // these; the quantity invariant is deliberately NOT applied here so that
    // `computeThreeWayMatch` keeps producing its diagnostic result.
    const integrityRefs = await this.prepareInvoiceIntegrity({
      purchaseOrderId: invoice.purchaseOrderId,
      goodsReceiptIds: invoice.goodsReceiptIds,
      excludeInvoiceId: id,
    });

    // Run the match computation atomically: both the returned result and the
    // persisted line/status update are written inside one transaction.
    return runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.SUPPLIER_INVOICES, id);
        const snap = await ctx.get(ref);
        const fresh = snap.data() as SupplierInvoice | undefined;
        if (!fresh) throw new Error('Invoice not found');
        if (fresh.status === 'posted' || fresh.status === 'partially_paid' || fresh.status === 'paid') {
          throw new Error('This invoice has already been posted; it cannot be matched');
        }
        if (fresh.status === 'cancelled') {
          throw new Error('This invoice has been cancelled; it cannot be matched');
        }

        // DOCUMENT integrity only (invariants 1-3): the receipt must exist, be
        // posted, and belong to this purchase order, and the PO supplier must be
        // the invoice supplier. Each of those would make the match result
        // SEMANTICALLY FALSE rather than merely incomplete, so they stay hard
        // failures here.
        //
        // The QUANTITY invariant (4) is intentionally NOT enforced at match. An
        // over-quantity line is a legitimate thing to match and report: it yields
        // `mismatch` with a real `qtyVariance` for the user to chase, and
        // `postInvoice` is the authoritative gate that refuses to post it.
        // Refusing here would delete the diagnostic to buy a guarantee the
        // boundary already provides downstream.
        await this.assertDocumentIntegrity(ctx, integrityRefs, { supplierId: fresh.supplierId });

        const tolerance = fresh.matchTolerance ?? {
          priceTolerancePct: DEFAULT_PRICE_TOLERANCE_PCT,
          qtyTolerancePct: DEFAULT_QTY_TOLERANCE_PCT,
        };

        const result = computeThreeWayMatch(fresh, po, netGrs, tolerance, userEmail);

        // Persist the per-line match outcome and overall match state. A truly
        // mismatched invoice stays `draft`; a matched/partial invoice becomes
        // `matched` so it can be posted.
        const lines: SupplierInvoiceLine[] = fresh.lines.map((line, idx) => {
          const lr = result.lineResults[idx];
          if (!lr) return line;
          return {
            ...line,
            matchResult: lr.matchResult,
            varianceNotes: lr.notes,
          };
        });
        const nextStatus: SupplierInvoiceStatus =
          result.overallStatus === 'mismatch' || result.overallStatus === 'pending'
            ? 'draft'
            : 'matched';

        ctx.update(ref, {
          lines,
          matchStatus: result.overallStatus,
          status: nextStatus,
          updatedAt: serverTimestamp(),
        });

        ctx.addAuditEntry('INVOICE_MATCHED', COLLECTIONS.SUPPLIER_INVOICES, id, {
          invoiceNumber: fresh.invoiceNumber,
          overallStatus: result.overallStatus,
          totalPriceVariance: result.totalPriceVariance,
          totalQtyVariance: result.totalQtyVariance,
          // G10: changed-field snapshots for the drawer diff (additive only).
          before: { status: fresh.status, matchStatus: fresh.matchStatus },
          after: { status: nextStatus, matchStatus: result.overallStatus },
        });

        return result;
      },
    });
  }

  private async _fetchPO(poId: string): Promise<PurchaseOrder | null> {
    const { doc, getDoc } = await import('firebase/firestore');
    const { db } = await import('../lib/firebase');
    const snap = await getDoc(doc(db, COLLECTIONS.PURCHASE_ORDERS, poId));
    if (!snap.exists()) return null;
    const data = snap.data();
    return { id: poId, ...data } as PurchaseOrder;
  }

  private async _fetchGR(grId: string): Promise<GoodsReceipt | null> {
    const { doc, getDoc } = await import('firebase/firestore');
    const { db } = await import('../lib/firebase');
    const snap = await getDoc(doc(db, COLLECTIONS.GOODS_RECEIPTS, grId));
    if (!snap.exists()) return null;
    const data = snap.data();
    return { id: grId, ...data } as GoodsReceipt;
  }

  /**
   * Posted purchase-return quantities per product, per goods receipt.
   *
   * A QUERY, so this must be resolved before a transaction opens. Callers that
   * need it inside a transaction re-read the RETURN DOCUMENTS it points at.
   */
  private async getReturnCreditByProductForGr(grId: string): Promise<Map<string, number>> {
    return procurementService.getReturnedByProduct(grId);
  }

  /**
   * NEW-1 — the receipts as the invoice should be judged against: each line's
   * quantity reduced by what was posted back to the supplier against THAT
   * receipt. Lines are floored at zero so an inconsistent return set can never
   * produce a negative received figure.
   */
  private async netGoodsReceiptsAfterReturns(grs: GoodsReceipt[]): Promise<GoodsReceipt[]> {
    const netted: GoodsReceipt[] = [];
    for (const gr of grs) {
      const returned = await this.getReturnCreditByProductForGr(gr.id);
      netted.push({
        ...gr,
        items: (gr.items ?? []).map((item) => ({
          ...item,
          quantity: Math.max(0, item.quantity - (returned.get(item.productId) ?? 0)),
        })),
      });
    }
    return netted;
  }

  /**
   * NEW-2 — the accrual slice a supplier invoice must reverse for one goods
   * receipt.
   *
   * A posted goods receipt accrues its FULL value (`Dr Inventory / Cr AP`). A
   * posted purchase return then books its own `Dr AP / Cr Inventory`. If the
   * invoice went on to reverse the WHOLE accrual, the returned amount would be
   * released twice and AP control would end up short by exactly that credit.
   *
   * So the invoice reverses only what is still outstanding:
   *
   *     reversalValue = accrualTotal − postedReturnCredit(gr)
   *
   * which is >= 0 because a return can never exceed what was received
   * (`assertReturnWithinReceived`). This is deliberately NOT a proportional
   * release ledger: an invoice must cover the FULL retained quantity of the
   * receipts it settles (the three-way match enforces exactly that against the
   * net figures above), so one reversal per accrual fully offsets it and the
   * existing single-reversal guard stays truthful. A PARTIAL invoice would need
   * a quantity-denominated release ledger; until that exists, a partial invoice
   * is rejected by the match rather than silently mis-posted.
   *
   * Returns 0 when nothing is outstanding, which correctly skips the reversal.
   */
  /**
   * A journal entry's monetary total, tolerating legacy entries that carry no
   * denormalised `totalDebit`/`totalCredit`.
   *
   * `Math.max(undefined, undefined)` is NaN, and every comparison against NaN is
   * false — so a naive `Math.max(header)` would read as "zero", silently skip a
   * required reversal, and leave the accrual posted forever. Deriving from the
   * lines when the header is unusable removes that failure mode entirely.
   */
  private static journalEntryTotal(entry: { totalDebit?: number; totalCredit?: number; lines?: JournalLine[] }): number {
    const headerTotal = Math.max(entry.totalDebit ?? 0, entry.totalCredit ?? 0);
    if (headerTotal > 0) return headerTotal;
    const lines = entry.lines ?? [];
    return Math.max(
      lines.reduce((s, l) => s + (l.debit ?? 0), 0),
      lines.reduce((s, l) => s + (l.credit ?? 0), 0),
    );
  }
  /**
   * Allocate one invoice's quantities across the (GR, product) slices it is
   * settling, deterministically and in the order the receipts were linked.
   *
   * Each slice releases `min(remaining invoice qty, received − released)`, and
   * its VALUE comes from that product's own accrual (`q/received × value`).
   * Products with materially different unit costs therefore reverse their own
   * amounts rather than a share of the invoice total.
   */
  private static allocateProductSlices(
    invoiceLines: Array<{ productId: string; quantity?: number }>,
    perGr: Array<{ grId: string; state: Record<string, { receivedQty: number; releasedQty: number; returnedQty?: number; accrualValue: number }> }>,
  ): Array<{ grId: string; productId: string; releaseQty: number; releaseValue: number }> {
    const remainingByProduct = new Map<string, number>();
    for (const line of invoiceLines ?? []) {
      remainingByProduct.set(line.productId, (remainingByProduct.get(line.productId) ?? 0) + (line.quantity ?? 0));
    }

    const slices: Array<{ grId: string; productId: string; releaseQty: number; releaseValue: number }> = [];
    for (const gr of perGr) {
      for (const [productId, entry] of Object.entries(gr.state)) {
        const wanted = remainingByProduct.get(productId) ?? 0;
        if (wanted <= QTY_EPSILON) continue;
        const releasable = entry.receivedQty - (entry.returnedQty ?? 0) - entry.releasedQty;
        if (releasable <= QTY_EPSILON) continue;
        const releaseQty = Math.min(wanted, releasable);
        const unitValue = entry.receivedQty > 0 ? entry.accrualValue / entry.receivedQty : 0;
        const releaseValue = Math.round(releaseQty * unitValue * 100) / 100;
        if (releaseValue <= 0.005) continue;
        remainingByProduct.set(productId, wanted - releaseQty);
        slices.push({ grId: gr.grId, productId, releaseQty, releaseValue });
      }
    }
    return slices;
  }

  private async accrualReversalValueForGr(
    accrual: {
      totalDebit?: number;
      totalCredit?: number;
      lines?: JournalLine[];
      reversedAmount?: number;
      reversedByEntryId?: string;
    },
    grId: string,
    invoiceReleaseValue?: number,
    remaining?: number,
  ): Promise<number> {
    const accrualTotal = InvoiceService.journalEntryTotal(accrual);
    // Value the released slice from the purchase returns' own journal entries,
    // reached through each return's `postedEntryId`. Two things matter here:
    //   - the return's journal is keyed by the RETURN id, not the receipt id, so
    //     it cannot be found by `getEntriesBySource(grId)`;
    //   - reading the posted entry means this can never disagree with the
    //     `Dr AP` those returns actually booked.
    const returns = await procurementService.getPostedReturnsForGr(grId);
    let returnCredit = 0;
    for (const ret of returns) {
      if (!ret.postedEntryId) continue;
      const entry = await journalService.getById(ret.postedEntryId);
      if (!entry || entry.status !== 'posted') continue;
      for (const line of entry.lines ?? []) {
        // The AP leg of a purchase return is its DEBIT side.
        if (line.debit > 0) returnCredit += line.debit;
      }
    }
    const net = Math.round((accrualTotal - returnCredit) * 100) / 100;
    if (net <= 0) return 0;
    // NEW-2, partial-invoice case: `net` is an UPPER bound, not the answer. It
    // answers "how much of this accrual is still outstanding", which for a
    // PARTIAL invoice is more than the invoice pays for. Reversing the whole
    // `net` released goods the invoice never covered, and a later return then
    // drove AP control negative. The release is the smaller of the two: what
    // remains outstanding, and what this invoice actually settles.
    if (invoiceReleaseValue === undefined) return net;
    // Three bounds, smallest wins: what posted returns have NOT released, what
    // is still open on this entry, and what this invoice actually settles.
    const byRemaining = remaining === undefined ? net : Math.min(net, Math.max(0, remaining));
    return Math.min(byRemaining, Math.max(0, invoiceReleaseValue));
  }

  /** Post a matched invoice: creates journal entry Dr Inventory/Expense / Cr AP atomically with linked GR accrual reversals. */
  async postInvoice(id: string, _userId: string, _userEmail: string): Promise<SupplierInvoice> {
    const invoice = await this.getById(id);
    if (!invoice) throw new Error('Invoice not found');
    if (invoice.status === 'posted' || invoice.status === 'partially_paid' || invoice.status === 'paid') {
      throw new Error('This invoice has already been posted');
    }
    if (
      invoice.status !== 'matched' ||
      invoice.matchStatus === 'mismatch' ||
      invoice.matchStatus === 'pending'
    ) {
      throw new Error('Only matched invoices can be posted');
    }

    // The ACCOUNTING_POST gate postEntry previously enforced is now enforced
    // here, since the posting happens inline in this transaction.
    await AuthorizationService.requireAllPermissions([Permissions.ACCOUNTING_WRITE, Permissions.ACCOUNTING_POST]);

    const settings = await accountingSettingsService.getSettings();
    if (!settings?.autoPostEnabled) {
      throw new Error('Auto-posting is disabled. Enable in Accounting Settings or post journal entry manually.');
    }

    // Pre-fetch the entry number, resolve the invoice period, and resolve the
    // posting OUTSIDE the transaction: documentNumberService runs its own
    // transaction and the handler reads accounts/settings non-transactionally
    // — neither can run inside the pending business transaction.
    const entryNumber = await documentNumberService.next('JE');
    const invoicePeriod = await fiscalPeriodService.requireOpenPeriod(invoice.invoiceDate.toDate());
    // Resolve cost-center from invoice or fallback to PO
    let resolvedCostCenterId: string | undefined = (invoice as SupplierInvoice & { costCenterId?: string }).costCenterId;
    if (!resolvedCostCenterId && invoice.purchaseOrderId) {
      const po = await this._fetchPO(invoice.purchaseOrderId);
      resolvedCostCenterId = po?.costCenterId;
    }
    const resolved = await accountingEventHandler.resolveEntry({
      eventType: 'SUPPLIER_INVOICE',
      sourceDocumentId: id,
      sourceModule: 'procurement',
          description: `فاتورة مورد ${invoice.invoiceNumber} - ${invoice.supplierName}`,
      entryDate: invoice.invoiceDate.toDate(),
      data: {
        invoiceNumber: invoice.invoiceNumber,
        invoiceId: id,
        supplierId: invoice.supplierId,
        supplierName: invoice.supplierName,
        total: invoice.total,
        costCenterId: resolvedCostCenterId,
        // The ledger is kept in the base currency, so a foreign supplier
        // invoice must be converted at its transaction-time rate before it is
        // posted. `exchangeRate` is base-per-foreign (the same convention
        // `SupplierInvoice` stores it in and `getFxExposure` reads it with).
        // The handler refuses to post a foreign document without one rather
        // than booking face value into a base-currency ledger. The original
        // `invoice.total` and this rate are preserved on the invoice and on the
        // journal entry, so period-end revaluation only ever books the
        // subsequent difference against this carrying value.
        currency: invoice.currency,
        exchangeRate: invoice.exchangeRate,
        lines: invoice.lines.map((line) => ({
          productId: line.productId,
          productName: line.productName,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          totalPrice: line.totalPrice,
          taxAmount: line.taxAmount ?? 0,
        })),
      },
    });
    if (!resolved) {
      throw new AccountingPostingError(
        'Failed to post the accounting journal entry for this invoice.',
        'autoPostDisabledOrAccountMissing',
      );
    }

    const supplierLines: JournalLine[] = resolved.lines.map((l, idx) => ({
      ...l,
      id: `line-${idx + 1}`,
    }));

    // Collect posted, unreversed GR accrual entries and assign their reversal
    // numbers up front (numbers must be pre-fetched outside the txn).
    const grIds = [...new Set((invoice.goodsReceiptIds ?? []).filter(Boolean))];
    const accrualItems: ReversalRequest[] = [];
    // Read every linked receipt's accrual + per-product release state first, so
    // one invoice spanning several receipts allocates across all of them
    // deterministically instead of being charged to whichever came first.
    const perGr: Array<{
      grId: string;
      state: Record<string, { receivedQty: number; releasedQty: number; returnedQty?: number; accrualValue: number }>;
    }> = [];
    for (const grId of grIds) {
      const entries = await journalService.getEntriesBySource(grId);
      const accrual = entries.find(
        (e) =>
          !e.reversesEntryId &&
          e.sourceDocumentType === 'purchase_receipt' &&
          (e.status === 'posted' || e.status === 'reversed'),
      );
      if (!accrual) continue;
      if (journalRemainingAmount(accrual) <= 0.005) continue;
      const grDoc = await procurementService.goodsReceipts.getById(grId);
      perGr.push({
        grId,
        state: accrualProductRelease(accrual, grDoc?.items ?? []),
      });
    }

    const slices = InvoiceService.allocateProductSlices(invoice.lines, perGr);
    // One reversal per receipt, valued at the sum of the product slices that
    // receipt is releasing in this posting.
    for (const gr of perGr) {
      const grSlices = slices.filter((s) => s.grId === gr.grId);
      if (grSlices.length === 0) continue;
      const releaseValue = Math.round(grSlices.reduce((s, x) => s + x.releaseValue, 0) * 100) / 100;
      const entries = await journalService.getEntriesBySource(gr.grId);
      for (const entry of entries) {
        if (entry.reversesEntryId) continue;
        if (entry.status !== 'posted' || entry.sourceDocumentType !== 'purchase_receipt') continue;
        const remaining = journalRemainingAmount(entry);
        if (remaining <= 0.005) continue;
        // NEW-2 bounds: what returns have not released, what is still open here,
        // and what this invoice actually settles.
        const reversalValue = await this.accrualReversalValueForGr(
          entry,
          gr.grId,
          releaseValue,
          remaining,
        );
        if (reversalValue <= 0.005) continue;
        const nextState: Record<string, { receivedQty: number; releasedQty: number; returnedQty: number; accrualValue: number }> = {};
        for (const [productId, st] of Object.entries(gr.state)) {
          const released = grSlices
            .filter((s) => s.productId === productId)
            .reduce((s, x) => s + x.releaseQty, 0);
          nextState[productId] = {
            receivedQty: st.receivedQty,
            // Clamped so releasedQty can never exceed receivedQty.
            releasedQty: Math.min(st.receivedQty, Math.round((st.releasedQty + released) * 1000) / 1000),
            returnedQty: st.returnedQty ?? 0,
            accrualValue: st.accrualValue,
          };
        }
        accrualItems.push({
          id: entry.id,
          reversalDate: invoice.invoiceDate.toDate(),
          reversalNumber: await documentNumberService.next('JE'),
          // CUMULATIVE, not one-shot: the original stays open until its slices
          // sum to its total.
          partial: true,
          productRelease: nextState,
          reversalLines: buildProportionalReversalLines(
            entry.lines ?? [],
            InvoiceService.journalEntryTotal(entry),
            reversalValue,
          ),
        });
      }
    }

    // Integrity inputs needing a QUERY, gathered before the transaction and
    // re-verified by `assertInvoiceIntegrity` inside it. `excludeInvoiceId` is
    // what stops this invoice from counting its own quantity as a sibling
    // claim — without it a faithful re-post would always exceed the allowance.
    const integrityRefs = await this.prepareInvoiceIntegrity({
      purchaseOrderId: invoice.purchaseOrderId,
      goodsReceiptIds: invoice.goodsReceiptIds,
      excludeInvoiceId: id,
    });

    const result = await runBusinessTransaction({
      operation: async (ctx) => {
        // Re-read the invoice inside the transaction so a concurrently-posted
        // invoice is caught within the same atomic unit.
        const ref = ctx.docRef(COLLECTIONS.SUPPLIER_INVOICES, id);
        const snap = await ctx.get(ref);
        const fresh = snap.data() as SupplierInvoice | undefined;
        if (!fresh) throw new Error('Invoice not found');
        if (fresh.status === 'posted' || fresh.status === 'partially_paid' || fresh.status === 'paid') {
          throw new Error('This invoice has already been posted');
        }
        if (
          fresh.status !== 'matched' ||
          fresh.matchStatus === 'mismatch' ||
          fresh.matchStatus === 'pending'
        ) {
          throw new Error('Only matched invoices can be posted');
        }

        // The persisted line totals are what `supplierInvoice` debits inventory
        // with, and `total` is what it credits AP with. They are priced at
        // create/update, but the rules only freeze them once the invoice is
        // RECOGNISED -- a direct client write can still alter a `matched`
        // invoice. Re-derive each line's net (quantity x unit price) and its
        // tax, then refuse if the stored figures disagree, instead of posting
        // an unverifiable amount.
        const expectedLines = (fresh.lines ?? []).map((l) => ({
          ...l,
          totalPrice: Math.round((l.quantity ?? 0) * (l.unitPrice ?? 0) * 100) / 100,
        }));
        const repriced = priceSupplierInvoiceLines(expectedLines);
        if (
          Math.abs(repriced.subtotal - (fresh.subtotal ?? repriced.subtotal)) > 0.005
          || Math.abs(repriced.taxTotal - (fresh.taxTotal ?? repriced.taxTotal)) > 0.005
          || Math.abs(repriced.total - (fresh.total ?? repriced.total)) > 0.005
        ) {
          throw new Error(
            'Invoice totals do not match its lines (quantity × unit price + tax). '
            + 'Re-save the invoice before posting it.',
          );
        }
        const postedAt = Timestamp.now();

// Document integrity, then the AUTHORITATIVE claim check, LAST-READ /
        // FIRST-WRITE. Placed after the fresh invoice read and before
        // `reverseEntries` and any journal write, so nothing financial is
        // committed against state the match no longer describes. This is the
        // gate that makes P3 safe: a receipt that was cancelled, a purchase
        // order that changed supplier, or a competing claim that appeared since
        // the match all abort the post here rather than after the accrual has
        // been reversed.
        const orderedByProduct = await this.assertDocumentIntegrity(ctx, integrityRefs, {
          supplierId: fresh.supplierId,
        });
        await this.assertClaimIntegrity(
          ctx,
          integrityRefs,
          { lines: fresh.lines, matchTolerance: fresh.matchTolerance },
          orderedByProduct,
        );

        // Validate that all accounts referenced by the supplier-invoice journal
        // lines are real, postable, active and not deleted — BEFORE any write.
        const accountIds = [...new Set(supplierLines.map((l) => l.accountId))];
        await resolvePostingAccounts(
          accountIds,
          (accId) => accountingService.getById(accId),
          'supplier invoice posting',
        );

        // Period race: re-validate inside the transaction before any write —
        // covers the accrual reversals and the invoice JE as one unit.
        await fiscalPeriodService.requireOpenPeriodInTxn(ctx, invoicePeriod, invoice.invoiceDate.toDate());

        // Reverse the linked GR accruals AND upsert the supplier-invoice
        // balances inside the same transaction, in one read-then-write phase.
        // If any piece fails the whole operation (accrual reversals included)
        // rolls back — there is no committed "accruals reversed, invoice not
        // posted" state.
        const reversals = await journalService.reverseEntries(
          accrualItems,
          ctx,
          [{ periodId: invoicePeriod.id, lines: supplierLines }],
        );

        // Post the supplier-invoice journal (Dr Inventory / Cr AP) inline —
        // its lines came from the AccountingEventHandler's resolveEntry, the
        // single source of truth for posting logic.
        const jeRef = doc(ctx.collectionRef(COLLECTIONS.JOURNAL_ENTRIES));
        ctx.set(jeRef, {
          entryNumber,
          entryDate: Timestamp.fromDate(invoice.invoiceDate.toDate()),
          status: 'posted' as JournalEntryStatus,
          periodId: invoicePeriod.id,
          postedBy: ctx.userId,
          postedAt,
          sourceModule: 'procurement',
          sourceDocumentId: id,
          sourceDocumentType: 'supplier_invoice',
      description: `فاتورة مورد ${invoice.invoiceNumber} - ${invoice.supplierName}`,
          currency: resolved.currency,
          // FX provenance: recorded only for a converted entry, so the base
          // figures on `lines` can always be traced back to the foreign amount
          // and the transaction-time rate. Absent for a base-currency invoice.
          ...(resolved.foreignCurrency
            ? { foreignCurrency: resolved.foreignCurrency, exchangeRate: resolved.exchangeRate }
            : {}),
          lines: supplierLines,
          totalDebit: supplierLines.reduce((s, l) => s + l.debit, 0),
          totalCredit: supplierLines.reduce((s, l) => s + l.credit, 0),
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
          deletedAt: undefined,
        });

        // Update invoice status inside the same transaction.
        ctx.update(ref, {
          status: 'posted' as SupplierInvoiceStatus,
          postedEntryId: jeRef.id,
          postedBy: ctx.userId,
          postedAt,
          updatedAt: serverTimestamp(),
        });

        // G10: before = status read in-transaction above; after = values
        // written (additive only — existing keys untouched).
        const prevStatus = (fresh as { status: SupplierInvoiceStatus }).status;
        ctx.addAuditEntry('INVOICE_POSTED', COLLECTIONS.SUPPLIER_INVOICES, id, {
          invoiceNumber: invoice.invoiceNumber,
          postedEntryId: jeRef.id,
          reversedAccruals: reversals.length,
          before: { status: prevStatus },
          after: { status: 'posted' as SupplierInvoiceStatus, postedEntryId: jeRef.id },
        });

        return {
          ...invoice,
          id,
          status: 'posted' as SupplierInvoiceStatus,
          postedEntryId: jeRef.id,
          postedBy: ctx.userId,
          postedAt,
          prevStatus,
        };
      },
      audit: {
        action: 'INVOICE_POSTED',
        resource: COLLECTIONS.SUPPLIER_INVOICES,
        resourceId: id,
        // G10: same before/after on the duplicate options-audit doc so each
        // record is self-describing (additive only).
        metadata: (r) => ({
          invoiceNumber: invoice.invoiceNumber,
          supplierId: invoice.supplierId,
          before: { status: r.prevStatus },
          after: { status: 'posted' as SupplierInvoiceStatus, postedEntryId: r.postedEntryId },
        }),
      },
    });

    return result as SupplierInvoice;
  }

  /** Cancel an invoice (only draft or matched). */
  async cancelInvoice(id: string, userId: string, userEmail: string, reason?: string): Promise<void> {
    const invoice = await this.getById(id);
    if (!invoice) throw new Error('Invoice not found');
    if (invoice.status === 'posted' || invoice.status === 'partially_paid' || invoice.status === 'paid') {
      throw new Error('Cannot cancel an invoice that has been posted or paid');
    }
    if (invoice.status === 'cancelled') throw new Error('Invoice is already cancelled');

    await AuthorizationService.requirePermission(Permissions.PROCUREMENT_WRITE);

    await this.updateWithAudit(id, {
      status: 'cancelled' as SupplierInvoiceStatus,
      ...(reason !== undefined ? { cancelReason: reason } : {}),
      cancelledBy: userId,
      cancelledAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    }, userId, userEmail);
  }

  /**
   * Get AP Aging report.
   *
   * Mirrors AR aging: outstanding supplier-invoice balances (status
   * `posted`/`partially_paid`) aged from the invoice due date against an
   * as-of date. The `balance` field is the domain-canonical outstanding
   * amount (invoice total minus valid allocations and credits, maintained
   * by postPayment / reversePayment), so no separate allocation walk is
   * required.
   */
  async getApAging(asOfDate: Date = new Date()): Promise<ApAgingBucket[]> {
    const allInvoices = await this.query({
      constraints: [where('status', 'in', ['posted', 'partially_paid'])],
      orderByField: 'dueDate',
      orderDirection: 'asc',
    });

    const supplierBalances = new Map<string, ApAgingBucket>();

    for (const invoice of allInvoices) {
      if (invoice.balance <= 0.005) continue;

      let bucket = supplierBalances.get(invoice.supplierId);
      if (!bucket) {
        bucket = {
          supplierId: invoice.supplierId,
          supplierName: invoice.supplierName,
          current: 0,
          days1_30: 0,
          days31_60: 0,
          days61_90: 0,
          days90_plus: 0,
          total: 0,
        };
        supplierBalances.set(invoice.supplierId, bucket);
      }

      const dueDate = invoice.dueDate.toDate();
      const diffDays = Math.floor((asOfDate.getTime() - dueDate.getTime()) / (1000 * 60 * 60 * 24));

      if (diffDays <= 0) {
        bucket.current += invoice.balance;
      } else if (diffDays <= 30) {
        bucket.days1_30 += invoice.balance;
      } else if (diffDays <= 60) {
        bucket.days31_60 += invoice.balance;
      } else if (diffDays <= 90) {
        bucket.days61_90 += invoice.balance;
      } else {
        bucket.days90_plus += invoice.balance;
      }
      bucket.total += invoice.balance;
    }

    return Array.from(supplierBalances.values()).sort((a, b) => b.total - a.total);
  }

  /**
   * AP Aging invoice-level detail (G05): every posted/partially_paid
   * supplier invoice with an outstanding balance, ordered by due date,
   * each tagged with the exact bucket `getApAging` aggregates it into
   * (same status filter, same balance skip, same due-date banding) — so
   * per-supplier and grand-total sums reconcile to the bucket totals by
   * construction. Read-only mirror of `getArAgingDetail`; aggregation
   * logic untouched.
   */
  async getApAgingDetail(asOfDate: Date = new Date()): Promise<ApAgingDetailRow[]> {
    const allInvoices = await this.query({
      constraints: [where('status', 'in', ['posted', 'partially_paid'])],
      orderByField: 'dueDate',
      orderDirection: 'asc',
    });

    const rows: ApAgingDetailRow[] = [];
    for (const invoice of allInvoices) {
      if (invoice.balance <= 0.005) continue;

      const dueDate = invoice.dueDate.toDate();
      const daysOverdue = Math.floor((asOfDate.getTime() - dueDate.getTime()) / (1000 * 60 * 60 * 24));
      const bucket: ApAgingBucketKey =
        daysOverdue <= 0 ? 'current'
        : daysOverdue <= 30 ? 'days1_30'
        : daysOverdue <= 60 ? 'days31_60'
        : daysOverdue <= 90 ? 'days61_90'
        : 'days90_plus';

      rows.push({
        invoiceId: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        supplierId: invoice.supplierId,
        supplierName: invoice.supplierName,
        dueDate,
        daysOverdue,
        balance: invoice.balance,
        currency: invoice.currency,
        bucket,
      });
    }
    return rows;
  }
}

export const invoiceService = InvoiceService.getInstance();

// ── Three-way match computation (pure, unit-testable) ─────────

export interface MatchTolerances {
  priceTolerancePct: number;
  qtyTolerancePct: number;
}

/**
 * Pure three-way match computation: Invoice ↔ PO ↔ GR.
 *
 * Uses only the fields defined by the domain types — no invented rules.
 * See `matchInvoice` for the full description of the model.
 *
 * Per invoice line (matched by `productId`):
 *   - `poQty`/`poPrice` come from the Purchase Order line.
 *   - `grQty` comes from the sum of matching Goods Receipt lines.
 * Returns a `ThreeWayMatchResult` whose per-line `matchResult` and overall
 * `matchStatus` drive the persisted invoice state.
 */
export function computeThreeWayMatch(
  invoice: SupplierInvoice,
  po: PurchaseOrder | undefined,
  grs: GoodsReceipt[],
  tolerance: MatchTolerances,
  matchedBy: string,
  matchedAt = Timestamp.now(),
): ThreeWayMatchResult {
  const poItems = indexByProductId(po?.items ?? []);
  const grQtyByProduct = new Map<string, number>();
  for (const gr of grs) {
    for (const item of gr.items) {
      grQtyByProduct.set(item.productId, (grQtyByProduct.get(item.productId) ?? 0) + item.quantity);
    }
  }

  let totalPriceVariance = 0;
  let totalQtyVariance = 0;

  const lineResults = invoice.lines.map((line) => {
    const poItem = poItems.get(line.productId);
    const grQty = grQtyByProduct.get(line.productId);

    const poPrice = poItem?.unitPrice ?? line.unitPrice;
    const poQty = poItem?.quantity ?? 0;

    // No purchase order (or no PO line) for this product → cannot compare
    // price; nothing grounded to match against.
    if (!poItem || !po || !invoice.purchaseOrderId) {
      return {
        lineId: line.id,
        productId: line.productId,
        productCode: line.productCode,
        productName: line.productName,
        poQty,
        grQty: grQty ?? 0,
        invQty: line.quantity,
        poPrice,
        invPrice: line.unitPrice,
        matchResult: 'pending' as MatchResult,
        priceVariance: 0,
        qtyVariance: 0,
        notes: 'لا يوجد بند في أمر الشراء يمكن المقارنة معه',
      };
    }

    // No goods receipt for this product → not matched.
    if (grQty === undefined) {
      return {
        lineId: line.id,
        productId: line.productId,
        productCode: line.productCode,
        productName: line.productName,
        poQty,
        grQty: 0,
        invQty: line.quantity,
        poPrice,
        invPrice: line.unitPrice,
        matchResult: 'missing_gr' as MatchResult,
        priceVariance: 0,
        qtyVariance: line.quantity,
        notes: 'لم يُعثر على استلام بضائع لهذا المنتج',
      };
    }

    // Quantity variance: invoice vs received (GR), within qty tolerance.
    const qtyVar = line.quantity - grQty;
    const qtyVarPct = grQty === 0 ? (line.quantity === 0 ? 0 : 1) : qtyVar / grQty;
    const qtyInTolerance = Math.abs(qtyVarPct) <= tolerance.qtyTolerancePct / 100;

    // Price variance: invoice vs ordered (PO), within price tolerance.
    const priceVar = line.unitPrice - poPrice;
    const priceVarPct = poPrice === 0 ? (line.unitPrice === 0 ? 0 : 1) : priceVar / poPrice;
    const priceInTolerance = Math.abs(priceVarPct) <= tolerance.priceTolerancePct / 100;

    let matchResult: MatchResult;
    const notes: string[] = [];

    if (!qtyInTolerance) {
      matchResult = 'mismatch';
      notes.push(`Quantity variance ${qtyVar} (${(qtyVarPct * 100).toFixed(2)}%) exceeds ${tolerance.qtyTolerancePct}% tolerance`);
      totalQtyVariance += qtyVar;
    } else if (qtyVar !== 0) {
      matchResult = 'qty_variance';
      notes.push(`Quantity variance ${qtyVar} within tolerance`);
    } else {
      matchResult = 'pending' as MatchResult;
    }

    if (!priceInTolerance) {
      matchResult = 'mismatch';
      notes.push(`Price variance ${priceVar} exceeds ${tolerance.priceTolerancePct}% tolerance`);
      totalPriceVariance += priceVar;
    } else if (priceVar !== 0) {
      // A qty mismatch takes precedence for the label.
      if (matchResult !== 'mismatch') matchResult = 'price_variance';
      notes.push(`Price variance ${priceVar} within tolerance`);
    } else if (matchResult === 'pending') {
      matchResult = 'matched';
    }

    return {
      lineId: line.id,
      productId: line.productId,
      productCode: line.productCode,
      productName: line.productName,
      poQty,
      grQty,
      invQty: line.quantity,
      poPrice,
      invPrice: line.unitPrice,
      matchResult,
      priceVariance: priceVar,
      qtyVariance: qtyVar,
      notes: notes.join('; '),
    };
  });

  let overallStatus: ThreeWayMatchResult['overallStatus'];
  if (lineResults.length === 0) {
    overallStatus = 'pending';
  } else if (lineResults.some((r) => r.matchResult === 'mismatch' || r.matchResult === 'missing_gr')) {
    overallStatus = 'mismatch';
  } else if (lineResults.some((r) => r.matchResult === 'pending')) {
    overallStatus = 'pending';
  } else if (lineResults.some((r) => r.matchResult === 'qty_variance' || r.matchResult === 'price_variance')) {
    overallStatus = 'partial_match';
  } else {
    overallStatus = 'fully_matched';
  }

  return {
    invoiceId: invoice.id,
    purchaseOrderId: invoice.purchaseOrderId ?? '',
    goodsReceiptIds: invoice.goodsReceiptIds ?? [],
    overallStatus,
    lineResults,
    totalPriceVariance,
    totalQtyVariance,
    matchedAt,
    matchedBy,
  };
}

function indexByProductId(items: LineItem[]): Map<string, LineItem> {
  const map = new Map<string, LineItem>();
  for (const item of items) map.set(item.productId, item);
  return map;
}