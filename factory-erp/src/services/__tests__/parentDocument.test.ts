/**
 * Parent-document guards (`src/services/parentDocument.ts`).
 *
 * These are the only checks that catch a blind foreign key: `firestore.rules`
 * validates shapes, never existence, so a typo'd parent id is invisible to every
 * other layer. Each guard is asserted in both directions here -- the refusal AND
 * the allowance -- because a guard that refuses everything is as broken as one
 * that refuses nothing.
 */
import { describe, it, expect, vi } from 'vitest';

// The guard module itself is pure, but its `TransactionContext` type import
// pulls in a module that constructs a Firestore client. Cutting the client
// keeps this suite in the Firestore-free unit project.
vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

import type { TransactionContext } from '../TransactionContext';
import {
  assertReferenceId,
  requireActiveReference,
  readParent,
  assertParentExists,
  assertNotDeleted,
  assertParentStatus,
  parentStatus,
  assertChildWithinParent,
  assertNoExistingClaim,
} from '../parentDocument';

type Docs = Record<string, Record<string, unknown> | undefined>;

function ctxWith(docs: Docs): TransactionContext {
  return {
    docRef: (collection: string, id: string) => ({ path: `${collection}/${id}` }),
    get: async (ref: { path: string }) => {
      const data = docs[ref.path];
      return {
        exists: () => data !== undefined,
        data: () => data,
      };
    },
  } as unknown as TransactionContext;
}

describe('assertReferenceId', () => {
  it('trims a string id', () => {
    expect(assertReferenceId('  prod-1  ', 'Product')).toBe('prod-1');
  });

  it.each([[''], ['   '], [undefined], [null], [42]])('refuses %j', (value) => {
    expect(() => assertReferenceId(value, 'Product')).toThrow(/Product is required/);
  });
});

describe('readParent', () => {
  it('returns the parent data', async () => {
    const ctx = ctxWith({ 'products/p1': { name: 'Bolt', isActive: true } });
    await expect(readParent(ctx, 'products', 'p1', 'Product')).resolves.toEqual({ name: 'Bolt', isActive: true });
  });

  it('throws when the parent does not exist', async () => {
    const ctx = ctxWith({});
    await expect(readParent(ctx, 'products', 'ghost', 'Product')).rejects.toThrow(/Product not found: ghost/);
  });
});

describe('assertParentExists', () => {
  it('accepts a live parent', async () => {
    const ctx = ctxWith({ 'products/p1': { isActive: true } });
    await expect(assertParentExists(ctx, 'products', 'p1', 'Product', { requireActive: true })).resolves.toEqual({ isActive: true });
  });

  it('refuses a soft-deleted parent', async () => {
    const ctx = ctxWith({ 'products/p1': { deletedAt: new Date(), isActive: true } });
    await expect(assertParentExists(ctx, 'products', 'p1', 'Product')).rejects.toThrow(/deleted/);
  });

  it('refuses an inactive parent only when activeness is required', async () => {
    const ctx = ctxWith({ 'products/p1': { isActive: false } });
    await expect(assertParentExists(ctx, 'products', 'p1', 'Product')).resolves.toBeDefined();
    await expect(assertParentExists(ctx, 'products', 'p1', 'Product', { requireActive: true }))
      .rejects.toThrow(/not active/);
  });

  it('treats an ABSENT isActive as usable (legacy documents)', async () => {
    const ctx = ctxWith({ 'products/p1': { name: 'Legacy' } });
    await expect(assertParentExists(ctx, 'products', 'p1', 'Product', { requireActive: true })).resolves.toBeDefined();
  });
});

describe('requireActiveReference', () => {
  it('accepts an active reference', async () => {
    const ctx = ctxWith({ 'suppliers/s1': { isActive: true } });
    await expect(requireActiveReference(ctx, 'suppliers', 's1', 'Supplier')).resolves.toBeUndefined();
  });

  it('refuses a missing, deleted or inactive reference', async () => {
    const ctx = ctxWith({
      'suppliers/deleted': { deletedAt: new Date() },
      'suppliers/off': { isActive: false },
    });
    await expect(requireActiveReference(ctx, 'suppliers', 'ghost', 'Supplier')).rejects.toThrow(/Invalid Supplier reference/);
    await expect(requireActiveReference(ctx, 'suppliers', 'deleted', 'Supplier')).rejects.toThrow(/Invalid Supplier reference/);
    await expect(requireActiveReference(ctx, 'suppliers', 'off', 'Supplier')).rejects.toThrow(/Invalid Supplier reference/);
  });
});

describe('assertNotDeleted', () => {
  it('ignores a null deletedAt and refuses a set one', () => {
    expect(() => assertNotDeleted({ deletedAt: null }, 'Order')).not.toThrow();
    expect(() => assertNotDeleted({}, 'Order')).not.toThrow();
    expect(() => assertNotDeleted({ deletedAt: new Date() }, 'Order')).toThrow(/Order is deleted/);
  });
});

describe('assertParentStatus', () => {
  it('accepts an allowed status', () => {
    expect(() => assertParentStatus({ status: 'approved' }, ['approved', 'sent'], 'PO')).not.toThrow();
  });

  it('refuses a status outside the allow-list, naming it', () => {
    expect(() => assertParentStatus({ status: 'cancelled' }, ['approved'], 'PO'))
      .toThrow(/'cancelled'.*'approved'/s);
  });

  it('refuses a parent with no status at all', () => {
    expect(() => assertParentStatus({}, ['approved'], 'PO')).toThrow(/no status/);
    expect(() => assertParentStatus({ status: '' }, ['approved'], 'PO')).toThrow(/no status/);
  });
});

describe('parentStatus', () => {
  it('returns the status, or null when absent/empty', () => {
    expect(parentStatus({ status: 'draft' })).toBe('draft');
    expect(parentStatus({})).toBeNull();
    expect(parentStatus({ status: '' })).toBeNull();
    expect(parentStatus({ state: 'draft' }, 'state')).toBe('draft');
  });
});

describe('assertChildWithinParent', () => {
  it('allows equality and sub-tolerance rounding', () => {
    expect(() => assertChildWithinParent(100, 100, 'Amount')).not.toThrow();
    expect(() => assertChildWithinParent(100.004, 100, 'Amount')).not.toThrow();
  });

  it('refuses an amount beyond the remaining balance', () => {
    expect(() => assertChildWithinParent(100.01, 100, 'Amount')).toThrow(/exceeds the remaining amount/);
  });

  it('refuses non-finite inputs', () => {
    expect(() => assertChildWithinParent(Number.NaN, 100, 'Amount')).toThrow(/finite/);
    expect(() => assertChildWithinParent(10, Number.POSITIVE_INFINITY, 'Amount')).toThrow(/remaining amount/);
  });
});

describe('assertNoExistingClaim', () => {
  const runs = [{ period: '2026-03' }, { period: '2026-04' }];

  it('passes when nothing matches', () => {
    expect(() => assertNoExistingClaim(runs, (r) => r.period === '2026-05', 'Period already claimed')).not.toThrow();
  });

  it('throws the caller message when a row matches', () => {
    expect(() => assertNoExistingClaim(runs, (r) => r.period === '2026-03', 'Period already claimed'))
      .toThrow('Period already claimed');
  });
});
