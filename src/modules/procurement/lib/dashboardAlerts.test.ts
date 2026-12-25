/**
 * dashboardAlerts helper tests (pure mapping/count logic for the procurement
 * dashboard quality/put-away alert cards — no hooks, no Firebase).
 */
import { describe, it, expect } from 'vitest';
import {
  isOpenNcr,
  findNcrBlockedGrs,
  isQualityHold,
  findQualityHolds,
  putAwayRemainingForGr,
  findPutAwayShortfalls,
  totalPutAwayRemaining,
  isOverduePo,
  findOverduePOs,
  type GrForAlerts,
  type NcrForAlerts,
  type InspectionForAlerts,
  type PoForAlerts,
} from './dashboardAlerts';

function gr(id: string, status: GrForAlerts['status'], putAway?: Record<string, number>): GrForAlerts {
  return {
    id,
    status,
    items: [
      { productId: 'p-1', productCode: 'P1', productName: 'P One', quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50 },
      { productId: 'p-2', productCode: 'P2', productName: 'P Two', quantity: 4, unit: 'pcs', unitPrice: 2, totalPrice: 8 },
    ],
    ...(putAway ? { putAway } : {}),
  };
}

function ncr(status: NcrForAlerts['status'], goodsReceiptId?: string | null): NcrForAlerts {
  return { status, goodsReceiptId };
}

function inspection(
  status: InspectionForAlerts['status'],
  result?: InspectionForAlerts['result'],
  holdQuantity = 0,
): InspectionForAlerts {
  return { status, result, holdQuantity };
}

function ts(timeMs: number | null) {
  if (timeMs == null) return undefined;
  const d = new Date(timeMs);
  return { toDate: () => d } as PoForAlerts['expectedDelivery'];
}

function po(id: string, status: PoForAlerts['status'], dueMs: number | null, total = 100): PoForAlerts {
  return { id, status, expectedDelivery: ts(dueMs), total };
}

describe('isOpenNcr', () => {
  it.each(['open', 'investigating', 'containment', 'corrective_action', 'verified'] as const)(
    'treats %s as open (mirrors getOpenNcrsForGr)',
    (status) => {
      expect(isOpenNcr({ status })).toBe(true);
    },
  );

  it.each(['closed', 'cancelled'] as const)('treats %s as not open', (status) => {
    expect(isOpenNcr({ status })).toBe(false);
  });
});

describe('findNcrBlockedGrs', () => {
  it('blocks a posted GR linked to an open NCR', () => {
    const out = findNcrBlockedGrs([gr('gr-1', 'posted')], [ncr('open', 'gr-1')]);
    expect(out.map((g) => g.id)).toEqual(['gr-1']);
  });

  it('ignores closed and cancelled NCRs', () => {
    const out = findNcrBlockedGrs([gr('gr-1', 'posted')], [ncr('closed', 'gr-1'), ncr('cancelled', 'gr-1')]);
    expect(out).toEqual([]);
  });

  it('ignores non-posted GRs even with an open NCR', () => {
    // Only `posted` goods receipts count as an arrival (see
    // `firestore.rules` goods_receipts transitions: draft->posted / draft->cancelled).
    const out = findNcrBlockedGrs(
      [gr('gr-1', 'draft'), gr('gr-2', 'draft'), gr('gr-3', 'cancelled')],
      [ncr('open', 'gr-1'), ncr('investigating', 'gr-2'), ncr('containment', 'gr-3')],
    );
    expect(out).toEqual([]);
  });

  it('ignores NCRs without a goodsReceiptId and NCRs for other GRs', () => {
    const out = findNcrBlockedGrs([gr('gr-1', 'posted')], [ncr('open'), ncr('open', null), ncr('open', 'gr-9')]);
    expect(out).toEqual([]);
  });

  it('matches any open lifecycle status and dedupes multiple NCRs per GR', () => {
    const out = findNcrBlockedGrs(
      [gr('gr-1', 'posted'), gr('gr-2', 'posted')],
      [ncr('verified', 'gr-1'), ncr('open', 'gr-1'), ncr('closed', 'gr-2')],
    );
    expect(out.map((g) => g.id)).toEqual(['gr-1']);
  });
});

describe('isQualityHold / findQualityHolds', () => {
  it('flags completed fail and conditional inspections', () => {
    expect(isQualityHold(inspection('completed', 'fail'))).toBe(true);
    expect(isQualityHold(inspection('completed', 'conditional', 0))).toBe(true);
  });

  it('flags a completed pass inspection with leftover hold quantity', () => {
    expect(isQualityHold(inspection('completed', 'pass', 3))).toBe(true);
  });

  it('does not flag clean passes or pending results', () => {
    expect(isQualityHold(inspection('completed', 'pass', 0))).toBe(false);
    expect(isQualityHold(inspection('completed', 'pending', 0))).toBe(false);
    expect(isQualityHold(inspection('completed', undefined, 0))).toBe(false);
  });

  it('does not flag non-completed inspections even with a bad result', () => {
    expect(isQualityHold(inspection('scheduled', 'fail', 5))).toBe(false);
    expect(isQualityHold(inspection('in_progress', 'conditional', 5))).toBe(false);
    expect(isQualityHold(inspection('cancelled', 'fail', 5))).toBe(false);
  });

  it('findQualityHolds filters a mixed list', () => {
    const rows = [
      inspection('completed', 'pass', 0),
      inspection('completed', 'fail', 0),
      inspection('in_progress', 'fail', 9),
      inspection('completed', 'pass', 2),
    ];
    expect(findQualityHolds(rows)).toEqual([rows[1], rows[3]]);
  });
});

describe('put-away math', () => {
  it('counts unbinned units per product (clamped at zero)', () => {
    // 10 + 4 received, 6 of p-1 binned, p-2 over-binned (clamped).
    expect(putAwayRemainingForGr(gr('gr-1', 'posted', { 'p-1': 6, 'p-2': 99 }))).toBe(4);
  });

  it('returns the full quantity when nothing is binned', () => {
    expect(putAwayRemainingForGr(gr('gr-1', 'posted'))).toBe(14);
  });

  it('returns zero when fully binned or when there are no items', () => {
    expect(putAwayRemainingForGr(gr('gr-1', 'posted', { 'p-1': 10, 'p-2': 4 }))).toBe(0);
    expect(putAwayRemainingForGr({ id: 'gr-x', status: 'posted', items: [] })).toBe(0);
  });

  it('findPutAwayShortfalls keeps only posted GRs with remaining units', () => {
    const rows = [
      gr('gr-1', 'posted', { 'p-1': 10, 'p-2': 4 }), // fully binned
      gr('gr-2', 'posted', { 'p-1': 1 }), // shortfall
      gr('gr-3', 'draft'), // shortfall but not posted
      gr('gr-4', 'posted'), // shortfall
    ];
    expect(findPutAwayShortfalls(rows).map((g) => g.id)).toEqual(['gr-2', 'gr-4']);
  });

  it('totalPutAwayRemaining sums remaining units', () => {
    // gr-2: (10-1) + 4 = 13; gr-4: 14.
    const rows = [gr('gr-2', 'posted', { 'p-1': 1 }), gr('gr-4', 'posted')];
    expect(totalPutAwayRemaining(rows)).toBe(27);
  });
});

describe('overdue logic', () => {
  const NOW = new Date('2026-09-01T00:00:00Z').getTime();
  const PAST = NOW - 86_400_000;
  const FUTURE = NOW + 86_400_000;

  it('flags open POs past expected delivery', () => {
    expect(isOverduePo(po('po-1', 'approved', PAST), NOW)).toBe(true);
    expect(isOverduePo(po('po-2', 'sent', PAST), NOW)).toBe(true);
    expect(isOverduePo(po('po-3', 'partially_received', PAST), NOW)).toBe(true);
  });

  it('does not flag future, exact-now, or missing delivery dates', () => {
    expect(isOverduePo(po('po-1', 'sent', FUTURE), NOW)).toBe(false);
    expect(isOverduePo(po('po-2', 'sent', NOW), NOW)).toBe(false);
    expect(isOverduePo(po('po-3', 'sent', null), NOW)).toBe(false);
  });

  it('does not flag non-open statuses even when past due', () => {
    for (const status of ['draft', 'completed', 'cancelled'] as const) {
      expect(isOverduePo(po('po-x', status, PAST), NOW)).toBe(false);
    }
  });

  it('findOverduePOs filters a mixed list', () => {
    const rows = [
      po('po-1', 'sent', PAST),
      po('po-2', 'sent', FUTURE),
      po('po-3', 'completed', PAST),
      po('po-4', 'approved', PAST),
    ];
    expect(findOverduePOs(rows, NOW).map((p) => p.id)).toEqual(['po-1', 'po-4']);
  });
});
