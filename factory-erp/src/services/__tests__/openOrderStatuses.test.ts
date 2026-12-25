/**
 * openOrderStatuses -- the canonical "still open" vocabularies.
 *
 * They exist because a hand-maintained copy of a status list is how the
 * production-order delete guard came to be wrong twice, and because importing
 * the services that write these statuses into `ProductsService` creates an
 * import cycle. The lists are data, so the test pins the properties the guards
 * rely on rather than any implementation.
 */
import { describe, it, expect } from 'vitest';
import { OPEN_PO_STATUSES, OPEN_SALES_ORDER_STATUSES } from '../openOrderStatuses';

/** A finished document is no longer an open commitment. */
const TERMINAL = ['completed', 'cancelled', 'closed', 'rejected', 'paid'];

describe.each([
  ['purchase orders', OPEN_PO_STATUSES],
  ['sales orders', OPEN_SALES_ORDER_STATUSES],
])('%s', (_label, statuses) => {
  it('is a non-empty list of unique strings', () => {
    expect(statuses.length).toBeGreaterThan(0);
    expect(new Set(statuses).size).toBe(statuses.length);
    for (const s of statuses) expect(typeof s).toBe('string');
  });

  it('contains no terminal status', () => {
    expect(statuses.filter((s) => TERMINAL.includes(s))).toEqual([]);
  });
});

describe('the statuses whose omission broke the guards', () => {
  it('keeps partially received / delivered orders open', () => {
    // These are the ones a naive "draft/approved" copy missed: the order is
    // still an open commitment while goods are moving against it.
    expect(OPEN_PO_STATUSES).toContain('partially_received');
    expect(OPEN_SALES_ORDER_STATUSES).toContain('partially_delivered');
  });

  it('keeps the pre-approval and approved states open', () => {
    expect(OPEN_PO_STATUSES).toEqual(expect.arrayContaining(['draft', 'approved', 'sent']));
    expect(OPEN_SALES_ORDER_STATUSES).toEqual(expect.arrayContaining(['draft', 'pending', 'approved']));
  });
});
