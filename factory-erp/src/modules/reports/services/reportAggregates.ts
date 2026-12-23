import { toDateSafe } from '../../../lib/arLocale';
import type { ProductionOrder } from '../../../types/firebase/production_orders';

/**
 * Pure aggregations for the reports module.
 *
 * Every summariser is a plain function over already-loaded rows: the report
 * tabs stay bounded, cursor-paginated reads, and these only describe what was
 * actually loaded. Inputs are structural (the few fields a summary needs)
 * rather than the full entity types, so a summary can also be fed the lighter
 * list DTOs the services return.
 *
 * Absent fields are never invented: a missing minimum or date simply does not
 * contribute to that metric, and averages remain `null` when there is no
 * denominator.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

// ── Stock ────────────────────────────────────────────────────────────────────

export interface StockSummaryInput {
  quantity?: number | null;
  minimumStockLevel?: number | null;
  /** Firestore Timestamp, Date, ISO string or anything `toDateSafe` accepts. */
  expiryDate?: unknown;
  quarantinedQuantity?: number | null;
  blockedQuantity?: number | null;
}

export interface StockSummary {
  items: number;
  totalQuantity: number;
  /** Non-negative items at or below their minimum level (the amber rows). */
  lowStock: number;
  /** Items with a negative quantity (the red rows). */
  negative: number;
  /** Items whose expiry date is already in the past. */
  expired: number;
  /** Items expiring within the window (default 30 days), not yet expired. */
  expiringSoon: number;
  /** Units held in quarantine or blocked. */
  held: number;
}

export function summarizeStockLevels(
  levels: ReadonlyArray<StockSummaryInput>,
  opts: { now?: Date; expiryWindowDays?: number } = {},
): StockSummary {
  const now = (opts.now ?? new Date()).getTime();
  const windowDays = opts.expiryWindowDays ?? 30;
  const summary: StockSummary = { items: levels.length, totalQuantity: 0, lowStock: 0, negative: 0, expired: 0, expiringSoon: 0, held: 0 };

  for (const level of levels) {
    const quantity = level.quantity ?? 0;
    summary.totalQuantity += quantity;
    if (quantity < 0) {
      summary.negative += 1;
    } else if (level.minimumStockLevel != null && quantity <= level.minimumStockLevel) {
      // Mirrors the table's amber rule, but negative rows are counted once
      // (as negative) rather than twice.
      summary.lowStock += 1;
    }
    summary.held += (level.quarantinedQuantity ?? 0) + (level.blockedQuantity ?? 0);

    const expiry = toDateSafe(level.expiryDate);
    if (expiry) {
      const daysLeft = Math.floor((expiry.getTime() - now) / DAY_MS);
      if (daysLeft < 0) summary.expired += 1;
      else if (daysLeft <= windowDays) summary.expiringSoon += 1;
    }
  }

  summary.totalQuantity = round2(summary.totalQuantity);
  summary.held = round2(summary.held);
  return summary;
}

// ── Quality ─────────────────────────────────────────────────────────────────

export interface InspectionSummaryInput {
  status?: string | null;
  result?: string | null;
}

export interface NcrSummaryInput {
  severity?: string | null;
  status?: string | null;
}

export interface QualitySummary {
  inspections: number;
  pass: number;
  fail: number;
  conditional: number;
  /** Completed inspections with no result yet, plus explicit `pending`. */
  pending: number;
  ncrs: number;
  /** NCRs not closed or cancelled. */
  openNcrs: number;
  /** Open NCRs with critical severity. */
  criticalNcrs: number;
}

const CLOSED_NCR_STATUSES = new Set(['closed', 'cancelled']);

export function summarizeQuality(
  inspections: ReadonlyArray<InspectionSummaryInput>,
  ncrs: ReadonlyArray<NcrSummaryInput>,
): QualitySummary {
  const summary: QualitySummary = { inspections: inspections.length, pass: 0, fail: 0, conditional: 0, pending: 0, ncrs: ncrs.length, openNcrs: 0, criticalNcrs: 0 };

  for (const inspection of inspections) {
    // A cancelled inspection has no verdict and must not be counted as pending
    // work, so it is excluded from the result breakdown entirely.
    if (inspection.status === 'cancelled') continue;
    switch (inspection.result) {
      case 'pass': summary.pass += 1; break;
      case 'fail': summary.fail += 1; break;
      case 'conditional': summary.conditional += 1; break;
      default: summary.pending += 1; break;
    }
  }

  for (const ncr of ncrs) {
    const status = ncr.status ?? '';
    if (CLOSED_NCR_STATUSES.has(status)) continue;
    summary.openNcrs += 1;
    if (ncr.severity === 'critical') summary.criticalNcrs += 1;
  }

  return summary;
}

// ── Procurement ─────────────────────────────────────────────────────────────

export interface PurchaseOrderSummaryInput {
  status?: string | null;
  total?: number | null;
  /** Firestore Timestamp, Date or ISO string. */
  expectedDelivery?: unknown;
}

export interface ProcurementSummary {
  orders: number;
  /** Sum of `total` over non-cancelled orders. */
  totalValue: number;
  /** Not completed and not cancelled. */
  open: number;
  completed: number;
  cancelled: number;
  /** Open orders whose expected delivery date is in the past. */
  overdue: number;
}

export function summarizePurchaseOrders(
  orders: ReadonlyArray<PurchaseOrderSummaryInput>,
  now: Date = new Date(),
): ProcurementSummary {
  const summary: ProcurementSummary = { orders: orders.length, totalValue: 0, open: 0, completed: 0, cancelled: 0, overdue: 0 };
  const nowMs = now.getTime();

  for (const order of orders) {
    const status = order.status ?? '';
    if (status === 'cancelled') {
      summary.cancelled += 1;
    } else {
      summary.totalValue += order.total ?? 0;
      if (status === 'completed') {
        summary.completed += 1;
      } else {
        summary.open += 1;
        const expected = toDateSafe(order.expectedDelivery);
        if (expected && expected.getTime() < nowMs) summary.overdue += 1;
      }
    }
  }

  summary.totalValue = round2(summary.totalValue);
  return summary;
}

// ── Aging (AR/AP share one bucket shape) ─────────────────────────────────────

export interface AgingSummaryInput {
  current: number;
  days1_30: number;
  days31_60: number;
  days61_90: number;
  days90_plus: number;
  total: number;
}

export interface AgingSummary {
  counterparties: number;
  total: number;
  /** Everything past its due date (total minus the not-yet-due bucket). */
  overdue: number;
  over90: number;
  /** `over90 / total` as a percentage, or null when nothing is outstanding. */
  over90SharePct: number | null;
}

export function summarizeAging(rows: ReadonlyArray<AgingSummaryInput>): AgingSummary {
  let total = 0;
  let current = 0;
  let over90 = 0;
  for (const row of rows) {
    total += row.total;
    current += row.current;
    over90 += row.days90_plus;
  }
  total = round2(total);
  const overdue = round2(total - current);
  return {
    counterparties: rows.length,
    total,
    overdue,
    over90: round2(over90),
    over90SharePct: total > 0 ? Math.round((over90 / total) * 1000) / 10 : null,
  };
}

// ── General ledger ──────────────────────────────────────────────────────────

export interface LedgerSummaryInput {
  accountId: string;
  debit: number;
  credit: number;
  balance: number;
}

export interface LedgerSummary {
  lines: number;
  totalDebit: number;
  totalCredit: number;
  /** Debit minus credit over the selected rows. */
  net: number;
  /**
   * Balance carried into the window, only when every row belongs to one
   * account (a mixed-account ledger has no single opening balance). Derived
   * from the first row's running balance minus its own movement.
   */
  opening: number | null;
  /** Running balance after the last row, same single-account restriction. */
  closing: number | null;
}

export function summarizeLedger(rows: ReadonlyArray<LedgerSummaryInput>): LedgerSummary {
  let totalDebit = 0;
  let totalCredit = 0;
  for (const row of rows) {
    totalDebit += row.debit ?? 0;
    totalCredit += row.credit ?? 0;
  }
  const singleAccount = rows.length > 0 && rows.every((r) => r.accountId === rows[0]!.accountId);
  const first = rows[0];
  const last = rows[rows.length - 1];
  return {
    lines: rows.length,
    totalDebit: round2(totalDebit),
    totalCredit: round2(totalCredit),
    net: round2(totalDebit - totalCredit),
    opening: singleAccount && first ? round2((first.balance ?? 0) - ((first.debit ?? 0) - (first.credit ?? 0))) : null,
    closing: singleAccount && last ? round2(last.balance ?? 0) : null,
  };
}

// ── Production ──────────────────────────────────────────────────────────────

export interface ProductionSummary {
  plannedUnits: number;
  producedUnits: number;
  scrappedUnits: number;
  scrapRatePct: number | null;
  totalProductionCost: number;
  costedOrders: number;
  totalVariance: number;
  varianceOrders: number;
}

/**
 * Aggregate the loaded production-orders page. Every figure is derived from
 * fields the order already carries (planned `quantity`, cumulative
 * `producedQuantity` / `scrappedQuantity`, and the cost figures populated on
 * completion) so nothing is invented: when the source field is absent the
 * metric stays unavailable (null / zero orders) instead of a fake zero.
 */
export function summarizeProductionOrders(orders: ReadonlyArray<ProductionOrder>): ProductionSummary {
  let plannedUnits = 0;
  let producedUnits = 0;
  let scrappedUnits = 0;
  let totalProductionCost = 0;
  let costedOrders = 0;
  let totalVariance = 0;
  let varianceOrders = 0;
  for (const order of orders) {
    plannedUnits += order.quantity ?? 0;
    producedUnits += order.producedQuantity ?? 0;
    scrappedUnits += order.scrappedQuantity ?? 0;
    if (order.totalProductionCost != null) {
      totalProductionCost += order.totalProductionCost;
      costedOrders += 1;
    }
    if (order.productionVariance != null) {
      totalVariance += order.productionVariance;
      varianceOrders += 1;
    }
  }
  const outputBase = producedUnits + scrappedUnits;
  return {
    plannedUnits,
    producedUnits,
    scrappedUnits,
    scrapRatePct: outputBase > 0 ? (scrappedUnits / outputBase) * 100 : null,
    totalProductionCost: round2(totalProductionCost),
    costedOrders,
    totalVariance: round2(totalVariance),
    varianceOrders,
  };
}
