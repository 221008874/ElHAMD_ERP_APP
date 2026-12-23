import { describe, it, expect } from 'vitest';
import {
  summarizeAging,
  summarizeLedger,
  summarizeProductionOrders,
  summarizePurchaseOrders,
  summarizeQuality,
  summarizeStockLevels,
} from '../services/reportAggregates';
import type { ProductionOrder } from '../../../types/firebase/production_orders';

/** Minimal order shape: the summariser only reads these fields. */
function order(partial: Partial<ProductionOrder>): ProductionOrder {
  return partial as ProductionOrder;
}

/** Firestore-Timestamp look-alike. */
function ts(date: Date) {
  return { toDate: () => date };
}

const NOW = new Date(2026, 5, 15, 12, 0);

describe('summarizeStockLevels', () => {
  it('returns zeros for an empty page', () => {
    expect(summarizeStockLevels([])).toEqual({
      items: 0, totalQuantity: 0, lowStock: 0, negative: 0, expired: 0, expiringSoon: 0, held: 0,
    });
  });

  it('totals quantity and splits low, negative and held rows', () => {
    const summary = summarizeStockLevels([
      { quantity: 5, minimumStockLevel: 10 },
      { quantity: 0, minimumStockLevel: 0 },
      { quantity: -3, minimumStockLevel: 5 },
      { quantity: 50, minimumStockLevel: 10, quarantinedQuantity: 2, blockedQuantity: 1 },
    ]);
    expect(summary.items).toBe(4);
    expect(summary.totalQuantity).toBe(52);
    // The negative row counts once, as negative, not also as low.
    expect(summary.lowStock).toBe(2);
    expect(summary.negative).toBe(1);
    expect(summary.held).toBe(3);
  });

  it('does not count a row with no minimum as low', () => {
    expect(summarizeStockLevels([{ quantity: 0 }]).lowStock).toBe(0);
  });

  it('classifies expiry into expired and expiring-soon, accepting a Timestamp', () => {
    const summary = summarizeStockLevels([
      { quantity: 1, expiryDate: ts(new Date(2026, 5, 1)) },   // 14 days ago
      { quantity: 1, expiryDate: new Date(2026, 5, 20) },       // 5 days out
      { quantity: 1, expiryDate: new Date(2026, 6, 10) },      // 25 days out
      { quantity: 1, expiryDate: new Date(2026, 8, 1) },        // far future
      { quantity: 1, expiryDate: null },
    ], { now: NOW });
    expect(summary.expired).toBe(1);
    expect(summary.expiringSoon).toBe(2);
  });

  it('honours a custom expiry window', () => {
    const levels = [{ quantity: 1, expiryDate: new Date(2026, 5, 20) }];
    expect(summarizeStockLevels(levels, { now: NOW, expiryWindowDays: 3 }).expiringSoon).toBe(0);
    expect(summarizeStockLevels(levels, { now: NOW, expiryWindowDays: 7 }).expiringSoon).toBe(1);
  });
});

describe('summarizeQuality', () => {
  it('counts results, pending and open/critical NCRs', () => {
    const summary = summarizeQuality(
      [
        { status: 'completed', result: 'pass' },
        { status: 'completed', result: 'pass' },
        { status: 'completed', result: 'fail' },
        { status: 'in_progress', result: 'conditional' },
        { status: 'scheduled', result: null },
        { status: 'cancelled', result: null },
      ],
      [
        { severity: 'critical', status: 'open' },
        { severity: 'critical', status: 'closed' },
        { severity: 'major', status: 'investigating' },
        { severity: 'minor', status: 'cancelled' },
      ],
    );
    expect(summary.inspections).toBe(6);
    expect(summary.pass).toBe(2);
    expect(summary.fail).toBe(1);
    expect(summary.conditional).toBe(1);
    // The scheduled one with no verdict; the cancelled one is not pending work.
    expect(summary.pending).toBe(1);
    expect(summary.ncrs).toBe(4);
    expect(summary.openNcrs).toBe(2);
    expect(summary.criticalNcrs).toBe(1);
  });

  it('handles empty inputs', () => {
    expect(summarizeQuality([], [])).toEqual({
      inspections: 0, pass: 0, fail: 0, conditional: 0, pending: 0, ncrs: 0, openNcrs: 0, criticalNcrs: 0,
    });
  });
});

describe('summarizePurchaseOrders', () => {
  it('splits statuses and excludes cancelled orders from the value', () => {
    const summary = summarizePurchaseOrders([
      { status: 'approved', total: 100 },
      { status: 'partially_received', total: 50 },
      { status: 'completed', total: 25 },
      { status: 'cancelled', total: 999 },
    ], NOW);
    expect(summary.orders).toBe(4);
    expect(summary.totalValue).toBe(175);
    expect(summary.open).toBe(2);
    expect(summary.completed).toBe(1);
    expect(summary.cancelled).toBe(1);
  });

  it('counts only open orders whose expected delivery has passed', () => {
    const summary = summarizePurchaseOrders([
      { status: 'sent', total: 10, expectedDelivery: ts(new Date(2026, 5, 1)) },
      { status: 'sent', total: 10, expectedDelivery: new Date(2026, 6, 1) },
      { status: 'completed', total: 10, expectedDelivery: new Date(2026, 4, 1) },
      { status: 'approved', total: 10 },
    ], NOW);
    expect(summary.overdue).toBe(1);
    expect(summary.open).toBe(3);
  });

  it('rounds the money to two decimals', () => {
    expect(summarizePurchaseOrders([{ status: 'approved', total: 0.1 }, { status: 'approved', total: 0.2 }]).totalValue).toBe(0.3);
  });
});

describe('summarizeAging', () => {
  it('computes overdue and the 90+ share', () => {
    const summary = summarizeAging([
      { current: 100, days1_30: 50, days31_60: 25, days61_90: 25, days90_plus: 300, total: 500 },
      { current: 0, days1_30: 100, days31_60: 0, days61_90: 0, days90_plus: 0, total: 100 },
    ]);
    expect(summary.counterparties).toBe(2);
    expect(summary.total).toBe(600);
    expect(summary.overdue).toBe(500);
    expect(summary.over90).toBe(300);
    expect(summary.over90SharePct).toBe(50);
  });

  it('returns a null share when nothing is outstanding', () => {
    const summary = summarizeAging([]);
    expect(summary).toEqual({ counterparties: 0, total: 0, overdue: 0, over90: 0, over90SharePct: null });
  });
});

describe('summarizeLedger', () => {
  const rows = [
    { accountId: 'a1', debit: 100, credit: 0, balance: 100 },
    { accountId: 'a1', debit: 0, credit: 30, balance: 70 },
    { accountId: 'a1', debit: 10, credit: 0, balance: 80 },
  ];

  it('totals debit/credit and derives opening/closing for one account', () => {
    const summary = summarizeLedger(rows);
    expect(summary.lines).toBe(3);
    expect(summary.totalDebit).toBe(110);
    expect(summary.totalCredit).toBe(30);
    expect(summary.net).toBe(80);
    // First row: running balance 100 after a +100 movement -> opened at 0.
    expect(summary.opening).toBe(0);
    expect(summary.closing).toBe(80);
  });

  it('keeps opening/closing unavailable for a mixed-account ledger', () => {
    const summary = summarizeLedger([...rows, { accountId: 'a2', debit: 5, credit: 0, balance: 5 }]);
    expect(summary.opening).toBeNull();
    expect(summary.closing).toBeNull();
    expect(summary.totalDebit).toBe(115);
  });

  it('handles an empty ledger', () => {
    expect(summarizeLedger([])).toEqual({ lines: 0, totalDebit: 0, totalCredit: 0, net: 0, opening: null, closing: null });
  });
});

describe('summarizeProductionOrders', () => {
  it('aggregates units, scrap rate, cost and variance', () => {
    const summary = summarizeProductionOrders([
      order({ quantity: 100, producedQuantity: 90, scrappedQuantity: 10, totalProductionCost: 500, productionVariance: 20 }),
      order({ quantity: 50, producedQuantity: 50, scrappedQuantity: 0, totalProductionCost: 250, productionVariance: -5 }),
      order({ quantity: 10, producedQuantity: 0, scrappedQuantity: 0 }),
    ]);
    expect(summary.plannedUnits).toBe(160);
    expect(summary.producedUnits).toBe(140);
    expect(summary.scrappedUnits).toBe(10);
    expect(summary.scrapRatePct).toBeCloseTo((10 / 150) * 100);
    expect(summary.totalProductionCost).toBe(750);
    expect(summary.costedOrders).toBe(2);
    expect(summary.totalVariance).toBe(15);
    expect(summary.varianceOrders).toBe(2);
  });

  it('leaves the scrap rate unavailable when nothing was output', () => {
    expect(summarizeProductionOrders([order({ quantity: 5 })]).scrapRatePct).toBeNull();
  });

  it('handles an empty page', () => {
    const summary = summarizeProductionOrders([]);
    expect(summary.plannedUnits).toBe(0);
    expect(summary.scrapRatePct).toBeNull();
  });
});
