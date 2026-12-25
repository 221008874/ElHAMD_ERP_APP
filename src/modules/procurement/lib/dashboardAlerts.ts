/**
 * Procurement dashboard alert math (display-only, pure functions).
 *
 * All four alert cards on ProcurementDashboardPage derive from these helpers
 * so the counting/matching rules are unit-testable without hooks or Firebase.
 * The rules intentionally mirror the existing list-page logic:
 * - NCR-blocked: same open definition as QualityService.getOpenNcrsForGr
 *   (status not closed/cancelled) joined on Ncr.goodsReceiptId, same as the
 *   GoodsReceiptsPage GrNcrBadge. Only `posted` GRs are counted: a posted
 *   receipt carrying an unresolved NCR still needs a disposition (return /
 *   rework / scrap), which is the actionable alert for procurement.
 * - Quality holds: completed inspections with result fail/conditional or a
 *   positive holdQuantity (QualityService.completeInspection records holds
 *   only at completion; fail auto-quarantines + drafts an NCR, so the
 *   inspection read already carries the hold signal).
 * - Put-away shortfall: identical math to GoodsReceiptsPage.putAwayRemaining
 *   (server-side `putAway` progress per productId). Only `posted` GRs can be
 *   put away (same gating as the Put Away action on the list page).
 * - Overdue POs: identical rule to the dashboard's previous inline logic
 *   (open statuses + expectedDelivery in the past; missing date never overdue).
 */
import type { GoodsReceipt } from '../../../types/firebase/goods_receipts';
import type { Ncr } from '../../../types/firebase/ncr';
import type { QualityInspection } from '../../../types/firebase/quality_inspections';
import type { PurchaseOrder } from '../../../types/firebase/purchase_orders';

/** PO statuses counted as "open" (same set the dashboard already used). */
export const OPEN_PO_STATUSES: readonly string[] = ['approved', 'sent', 'partially_received'];

/** Minimal shapes so tests can build fixtures without full entities. */
export type GrForAlerts = Pick<GoodsReceipt, 'id' | 'status' | 'items'> & {
  putAway?: Record<string, number> | null;
};
export type NcrForAlerts = Pick<Ncr, 'status'> & {
  goodsReceiptId?: string | null;
};
export type InspectionForAlerts = Pick<QualityInspection, 'status' | 'result' | 'holdQuantity'>;
export type PoForAlerts = Pick<PurchaseOrder, 'id' | 'status' | 'expectedDelivery' | 'total'>;

// ── (1) NCR-blocked GRs ──────────────────────────────────────────────────────

/** Open NCR definition, mirroring QualityService.getOpenNcrsForGr. */
export function isOpenNcr(ncr: Pick<Ncr, 'status'>): boolean {
  return ncr.status !== 'closed' && ncr.status !== 'cancelled';
}

/**
 * Posted GRs that carry at least one open NCR linked via goodsReceiptId.
 * Same join the GoodsReceiptsPage GrNcrBadge performs per row
 * (useOpenNcrsForGr), but batched over one NCR-list read for the dashboard.
 */
export function findNcrBlockedGrs<TGr extends GrForAlerts, TNcr extends NcrForAlerts>(
  grs: readonly TGr[],
  ncrs: readonly TNcr[],
): TGr[] {
  const blockedIds = new Set<string>();
  for (const ncr of ncrs) {
    if (isOpenNcr(ncr) && ncr.goodsReceiptId) blockedIds.add(ncr.goodsReceiptId);
  }
  if (blockedIds.size === 0) return [];
  return grs.filter((gr) => gr.status === 'posted' && blockedIds.has(gr.id));
}

// ── (2) Quality holds ────────────────────────────────────────────────────────

/**
 * A completed inspection holding stock: rejected/conditional result or a
 * positive hold quantity. Non-completed inspections never hold (results and
 * hold quantities are recorded at completion).
 */
export function isQualityHold(inspection: InspectionForAlerts): boolean {
  if (inspection.status !== 'completed') return false;
  if (inspection.result === 'fail' || inspection.result === 'conditional') return true;
  return (inspection.holdQuantity ?? 0) > 0;
}

export function findQualityHolds<T extends InspectionForAlerts>(inspections: readonly T[]): T[] {
  return inspections.filter(isQualityHold);
}

// ── (3) Put-away remaining ───────────────────────────────────────────────────

/** Per-product binned quantities from the server-side `putAway` progress map. */
export function putAwayDoneOf(gr: GrForAlerts): Record<string, number> {
  return gr.putAway ?? {};
}

/** Unbinned units on a GR — identical math to GoodsReceiptsPage.putAwayRemaining. */
export function putAwayRemainingForGr(gr: GrForAlerts): number {
  const done = putAwayDoneOf(gr);
  return (gr.items ?? []).reduce(
    (sum, it) => sum + Math.max(0, (it.quantity ?? 0) - (done[it.productId] ?? 0)),
    0,
  );
}

/** Posted GRs with at least one unbinned unit. */
export function findPutAwayShortfalls<TGr extends GrForAlerts>(grs: readonly TGr[]): TGr[] {
  return grs.filter((gr) => gr.status === 'posted' && putAwayRemainingForGr(gr) > 0);
}

/** Total unbinned units across GRs (secondary line on the put-away card). */
export function totalPutAwayRemaining(grs: readonly GrForAlerts[]): number {
  return grs.reduce((sum, gr) => sum + putAwayRemainingForGr(gr), 0);
}

// ── (4) Overdue deliveries ───────────────────────────────────────────────────

/** Open PO past its expected delivery (missing date is never overdue). */
export function isOverduePo(po: PoForAlerts, nowMs: number): boolean {
  if (!OPEN_PO_STATUSES.includes(po.status)) return false;
  const due = po.expectedDelivery?.toDate?.()?.getTime() ?? Infinity;
  return due < nowMs;
}

export function findOverduePOs<T extends PoForAlerts>(pos: readonly T[], nowMs: number): T[] {
  return pos.filter((po) => isOverduePo(po, nowMs));
}
