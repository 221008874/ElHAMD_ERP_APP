import { where } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import type { PurchaseOrder } from '../types/firebase/purchase_orders';
import type { GoodsReceipt } from '../types/firebase/goods_receipts';
import type { Ncr } from '../types/firebase/ncr';
import type { SupplierInvoice } from '../types/firebase/supplier_invoices';

export interface SupplierScorecard {
  supplierId: string;
  purchaseOrders: number;
  totalSpend: number;
  postedReceipts: number;
  /** POs with a promise date and at least one posted receipt. */
  measuredDeliveries: number;
  onTimeCount: number;
  lateCount: number;
  /** onTimeCount / measuredDeliveries (null when nothing measured). */
  onTimeRate: number | null;
  /** Mean lateness in days across late deliveries (null when none late). */
  avgLateDays: number | null;
  ncrCount: number;
  openNcrCount: number;
  /** ncrCount / postedReceipts (null when no receipts). */
  ncrRate: number | null;
  matchedInvoiceLines: number;
  priceVarianceLines: number;
  /** priceVarianceLines / matchedInvoiceLines (null when none matched). */
  priceVarianceRate: number | null;
  /** 0–100 composite: 50% OTIF + 30% quality + 20% pricing (null when nothing measured). */
  score: number | null;
}

function millis(value: unknown): number | null {
  if (!value) return null;
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'object') {
    const o = value as { toMillis?: () => number; toDate?: () => Date; seconds?: number; getTime?: () => number };
    if (typeof o.toMillis === 'function') return o.toMillis();
    if (typeof o.toDate === 'function') return o.toDate().getTime();
    if (typeof o.getTime === 'function') return o.getTime();
    if (typeof o.seconds === 'number') return o.seconds * 1000;
  }
  return null;
}

/**
 * Supplier performance scorecard — read-only aggregation over existing
 * documents (no new collections):
 * - OTIF from PO.expectedDelivery vs first posted GR.postedAt,
 * - quality from NCRs linked to the supplier's GRs (or flagged supplier-source),
 * - pricing from matched supplier-invoice lines (price_variance / mismatch).
 */
export class SupplierScorecardService {
  readonly purchaseOrders = new BaseService<PurchaseOrder>(COLLECTIONS.PURCHASE_ORDERS);
  readonly goodsReceipts = new BaseService<GoodsReceipt>(COLLECTIONS.GOODS_RECEIPTS);
  readonly ncrs = new BaseService<Ncr>(COLLECTIONS.NCRS);
  readonly supplierInvoices = new BaseService<SupplierInvoice>(COLLECTIONS.SUPPLIER_INVOICES);

  async getScorecard(supplierId: string, graceDays = 0): Promise<SupplierScorecard> {
    const [pos, invoices, allNcrs] = await Promise.all([
      this.purchaseOrders.query({ constraints: [where('supplierId', '==', supplierId)] }),
      this.supplierInvoices.query({ constraints: [where('supplierId', '==', supplierId)] }),
      this.ncrs.getAll(),
    ]);

    const livePos = pos.filter((po) => po.status !== 'cancelled');
    const poIds = new Set(livePos.map((po) => po.id));
    const totalSpend = livePos.reduce((s, po) => s + (po.total ?? 0), 0);

    const allPostedGrs = await this.goodsReceipts.query({
      constraints: [where('status', '==', 'posted')],
    });
    const grs = allPostedGrs.filter((gr) => poIds.has(gr.purchaseOrderId));
    const grIds = new Set(grs.map((gr) => gr.id));

    // OTIF: earliest posted receipt per PO vs expected delivery.
    const firstReceiptByPo = new Map<string, number>();
    for (const gr of grs) {
      const t = millis((gr as { postedAt?: unknown }).postedAt ?? gr.createdAt);
      if (t == null) continue;
      const prev = firstReceiptByPo.get(gr.purchaseOrderId);
      if (prev === undefined || t < prev) firstReceiptByPo.set(gr.purchaseOrderId, t);
    }
    let measured = 0;
    let onTime = 0;
    let lateDaysTotal = 0;
    for (const po of livePos) {
      const expected = millis(po.expectedDelivery);
      const first = firstReceiptByPo.get(po.id);
      if (expected == null || first === undefined) continue;
      measured++;
      const lateDays = (first - expected) / 86_400_000 - graceDays;
      if (lateDays <= 0) onTime++;
      else lateDaysTotal += lateDays;
    }
    const late = measured - onTime;

    // Quality: NCRs on this supplier's receipts (or explicitly supplier-sourced).
    const supplierNcrs = allNcrs.filter(
      (n) => (n.goodsReceiptId && grIds.has(n.goodsReceiptId)) || n.source === 'supplier',
    );
    const openNcrs = supplierNcrs.filter(
      (n) => n.status !== 'closed' && n.status !== 'cancelled',
    ).length;

    // Pricing: matched invoice lines with price variance.
    let matchedLines = 0;
    let varianceLines = 0;
    for (const inv of invoices) {
      if (inv.status === 'cancelled') continue;
      for (const line of inv.lines ?? []) {
        if (line.matchResult === 'matched' || line.matchResult === 'price_variance' || line.matchResult === 'qty_variance' || line.matchResult === 'mismatch') {
          matchedLines++;
          if (line.matchResult === 'price_variance' || line.matchResult === 'mismatch') varianceLines++;
        }
      }
    }

    const onTimeRate = measured ? onTime / measured : null;
    const ncrRate = grs.length ? supplierNcrs.length / grs.length : null;
    const priceVarianceRate = matchedLines ? varianceLines / matchedLines : null;
    const parts = [
      onTimeRate == null ? null : { w: 0.5, v: onTimeRate },
      ncrRate == null ? null : { w: 0.3, v: 1 - Math.min(1, ncrRate) },
      priceVarianceRate == null ? null : { w: 0.2, v: 1 - priceVarianceRate },
    ].filter((p): p is { w: number; v: number } => !!p);
    const score = parts.length
      ? Math.round((parts.reduce((s, p) => s + p.w * p.v, 0) / parts.reduce((s, p) => s + p.w, 0)) * 100)
      : null;

    return {
      supplierId,
      purchaseOrders: livePos.length,
      totalSpend,
      postedReceipts: grs.length,
      measuredDeliveries: measured,
      onTimeCount: onTime,
      lateCount: late,
      onTimeRate,
      avgLateDays: late ? lateDaysTotal / late : null,
      ncrCount: supplierNcrs.length,
      openNcrCount: openNcrs,
      ncrRate,
      matchedInvoiceLines: matchedLines,
      priceVarianceLines: varianceLines,
      priceVarianceRate,
      score,
    };
  }
}

export const supplierScorecardService = new SupplierScorecardService();
