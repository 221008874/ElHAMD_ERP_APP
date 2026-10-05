/**
 * Bare-create bypass guard.
 *
 * Four services expose a guarded `createX()` that enforces domain invariants,
 * while also inheriting `BaseService.create()` - a plain `addDoc` with no checks
 * at all. Reaching for the inherited method produced documents that silently
 * violated those invariants. For a customer invoice it skipped the delivery
 * validation AND the "already invoiced" check, so a duplicate invoice for one
 * delivery was accepted. That is how the double-billing probe in
 * `customerInvoiceDoubleBilling.e2e.test.ts` failed on its first run.
 *
 * The guard is a runtime THROW, not `protected`. Making the base method protected
 * was measured rather than assumed: `tsc -b` reports exactly 6 external call
 * sites, all in `FinancialMastersPage.tsx` for taxCode / costCenter / fxRate -
 * legitimate master-data writes with no domain guard to bypass. Those subclasses
 * call `this.create()` internally in 9 other services, which stays legal because
 * a subclass may call a protected member. So narrowing the base would have cost
 * 6 valid call sites and still permitted every internal call; the throw is
 * narrower and fails loudly for `as any` / untyped callers, which `protected`
 * would not.
 *
 * NOT a security boundary: a client with SDK access can `addDoc` the collection
 * directly, and `firestore.rules` is the real enforcement. This only stops
 * in-app code from bypassing the service layer by accident.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// The services touch `db`/`auth` at construction; the guard throws before any of
// that is used, but the modules are still imported, so the bindings must exist.
vi.mock('../../lib/firebase', () => ({
  db: {},
  auth: { onIdTokenChanged: () => () => { /* no teardown needed */ }, currentUser: null },
}));

import { customerInvoiceService } from '../CustomerInvoiceService';
import { invoiceService } from '../InvoiceService';
import { creditNoteService } from '../CreditNoteService';
import { journalService } from '../JournalService';

type Case = { name: string; svc: { create: (d: never) => Promise<unknown> }; good: string };

const CASES: Case[] = [
  { name: 'CustomerInvoiceService', svc: customerInvoiceService as never, good: 'createInvoice' },
  { name: 'InvoiceService', svc: invoiceService as never, good: 'createInvoice' },
  { name: 'CreditNoteService', svc: creditNoteService as never, good: 'createCreditNote' },
  { name: 'JournalService', svc: journalService as never, good: 'createDraft' },
];

describe('bare create() is disabled where a guarded createX() exists', () => {
  beforeEach(() => { vi.restoreAllMocks(); });

  for (const { name, svc, good } of CASES) {
    it(`${name}.create() throws and names ${good}()`, async () => {
      // A payload that is otherwise perfectly valid: the point is that the
      // method refuses on principle, not because validation rejected the data.
      const payload = {
        status: 'draft',
        total: 100,
        lines: [{ id: 'line-1', productId: 'p', productCode: 'P', productName: 'P', unit: 'pcs', quantity: 1, unitPrice: 100, totalPrice: 100 }],
      };

      await expect(svc.create(payload as never)).rejects.toThrow(
        new RegExp(`${name}\\.create\\(\\) is disabled`),
      );
      await expect(svc.create(payload as never)).rejects.toThrow(
        new RegExp(`${good}\\(\\)`),
      );
    });

    it(`${name} still exposes ${good}()`, () => {
      // The guard must not have taken the real entry point down with it. This is
      // the check that would have caught a naive "just delete create" fix.
      const target = svc as unknown as Record<string, unknown>;
      expect(typeof target[good]).toBe('function');
    });
  }

  it('the guard fires before any Firestore write is attempted', async () => {
    // If the throw came after an auth check or an addDoc, a misconfigured caller
    // would still incur a write. It must be the first statement.
    const cases = CASES.map((c) => c.svc.create({} as never));
    const settled = await Promise.allSettled(cases);
    expect(settled.every((s) => s.status === 'rejected')).toBe(true);
    for (const s of settled) {
      if (s.status === 'rejected') {
        expect(String((s as PromiseRejectedResult).reason)).toMatch(/is disabled/);
      }
    }
  });
});