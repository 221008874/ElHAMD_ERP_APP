/**
 * P0: the accrual QUANTITY ledger (`productRelease`) must not be trusted merely
 * because it is present.
 *
 * `accrualProductRelease` is what `ProcurementService` builds the purchase-return
 * headroom from (`receivedQty - releasedQty`). The Firestore rules cannot shape-check
 * `productRelease` -- the rules language cannot iterate a map's VALUES -- and the
 * posted->posted accrual branch that writes it was reachable with
 * `accounting:write` alone (the rules now require `accounting:post`). So the service
 * is the last line of defence: a stored ledger is returned verbatim as authoritative
 * ONLY if it is internally coherent.
 *
 * The fallback recomputes from the accrual's own LINES + receipt items + the
 * rules-validated monotonic `reversedAmount`, so a bad ledger is repaired on read
 * instead of propagating a forged number into return acceptance.
 *
 * These assert the guard directly through the exported seam
 * (`accrualProductRelease`), with no Firestore involved.
 */
import { describe, it, expect, vi } from 'vitest';

// JournalService pulls in AuthorizationService -> lib/firebase at import time
// (initializeApp at module scope). The pure `accrualProductRelease` seam under
// test never touches Firestore, so stub the client to satisfy the repo's
// firestore-io-gate — the standard pattern in sibling suites.
vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

import { accrualProductRelease } from '../JournalService';
import type { JournalLine } from '../../types/firebase/journal_entries';

/** Two-item receipt: 10 of P1, 5 of P2. */
const GR_ITEMS = [
  { productId: 'P1', quantity: 10 },
  { productId: 'P2', quantity: 5 },
];

/** Accrual lines mirror the receipt items in order, plus the trailing AP credit. */
function accrualLines(): JournalLine[] {
  return [
    { id: 'l1', accountId: 'acc-inv', accountCode: '1141', accountName: 'Inventory', debit: 100, credit: 0, description: 'P1' } as JournalLine,
    { id: 'l2', accountId: 'acc-inv', accountCode: '1141', accountName: 'Inventory', debit: 50, credit: 0, description: 'P2' } as JournalLine,
    { id: 'l3', accountId: 'acc-ap', accountCode: '2210', accountName: 'Payables', debit: 0, credit: 150, description: 'AP' } as JournalLine,
  ];
}

const BASE = { lines: accrualLines(), totalDebit: 150, totalCredit: 150 };

describe('accrualProductRelease — P0 stored-ledger trust guard', () => {
  it('returns a well-formed stored ledger verbatim (no behaviour change)', () => {
    const stored = {
      P1: { receivedQty: 10, releasedQty: 4, returnedQty: 1, accrualValue: 100 },
      P2: { receivedQty: 5, releasedQty: 0, accrualValue: 50 },
    };
    expect(accrualProductRelease({ ...BASE, productRelease: stored }, GR_ITEMS)).toEqual(stored);
  });

  it('accepts a stored ledger with returnedQty absent (pre-returns legacy entries)', () => {
    const stored = { P1: { receivedQty: 10, releasedQty: 0, accrualValue: 100 } };
    expect(accrualProductRelease({ ...BASE, productRelease: stored }, GR_ITEMS)).toEqual(stored);
  });

  it('accepts a fully-released ledger (releasedQty == receivedQty)', () => {
    const stored = { P1: { receivedQty: 10, releasedQty: 10, accrualValue: 100 } };
    expect(accrualProductRelease({ ...BASE, productRelease: stored }, GR_ITEMS)).toEqual(stored);
  });

  // ── Forged / corrupt ledgers must NOT be returned as authoritative ──────────

  it('rejects a negative receivedQty and recomputes', () => {
    const forged = { P1: { receivedQty: -999, releasedQty: 0, accrualValue: 100 } };
    const out = accrualProductRelease({ ...BASE, productRelease: forged }, GR_ITEMS);
    expect(out.P1.receivedQty).toBe(10); // recomputed from receipt, not -999
  });

  it('rejects a ledger releasing more than received and recomputes', () => {
    const forged = { P1: { receivedQty: 10, releasedQty: 999, accrualValue: 100 } };
    const out = accrualProductRelease({ ...BASE, productRelease: forged }, GR_ITEMS);
    expect(out.P1.releasedQty).not.toBe(999);
  });

  it('rejects a non-finite amount and recomputes', () => {
    const forged = { P1: { receivedQty: 10, releasedQty: NaN, accrualValue: 100 } };
    const out = accrualProductRelease({ ...BASE, productRelease: forged }, GR_ITEMS);
    expect(Number.isFinite(out.P1.releasedQty)).toBe(true);
  });

  it('rejects a string-typed amount (type confusion) and recomputes', () => {
    const forged = { P1: { receivedQty: 10, releasedQty: '4' as unknown as number, accrualValue: 100 } };
    const out = accrualProductRelease({ ...BASE, productRelease: forged }, GR_ITEMS);
    expect(typeof out.P1.releasedQty).toBe('number');
  });

  it('rejects a non-map productRelease and recomputes', () => {
    const forged = 'nope' as unknown as Record<string, never>;
    const out = accrualProductRelease({ ...BASE, productRelease: forged }, GR_ITEMS);
    expect(out.P1.receivedQty).toBe(10);
  });

  it('rejects a null entry inside the map and recomputes', () => {
    const forged = { P1: null } as unknown as Record<string, never>;
    const out = accrualProductRelease({ ...BASE, productRelease: forged }, GR_ITEMS);
    expect(out.P1.receivedQty).toBe(10);
  });

  // ── Repair path derives from lines + reversedAmount (the rules-validated axis) ──

  it('recomputes releasedQty in proportion to reversedAmount when the ledger is corrupt', () => {
    // reversedAmount 75 of 150 => 50% released => P1 (10) -> 5.
    const out = accrualProductRelease(
      { ...BASE, reversedAmount: 75, productRelease: { P1: { receivedQty: -1, releasedQty: -1, accrualValue: 0 } } },
      GR_ITEMS,
    );
    expect(out.P1.receivedQty).toBe(10);
    expect(out.P1.releasedQty).toBe(5);
    expect(out.P1.accrualValue).toBe(100);
  });

  it('a corrupt ledger never yields a return headroom above what was received', () => {
    const out = accrualProductRelease(
      { ...BASE, productRelease: { P1: { receivedQty: 1e9, releasedQty: 0, accrualValue: 0 } } },
      GR_ITEMS,
    );
    const headroom = out.P1.receivedQty - out.P1.releasedQty;
    expect(headroom).toBeLessThanOrEqual(10);
  });
});