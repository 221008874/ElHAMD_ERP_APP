import { Timestamp, doc, serverTimestamp } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { AuthorizationService } from './AuthorizationService';
import { runBusinessBatch, runBusinessTransaction } from './TransactionContext';
import { documentNumberService } from './DocumentNumberService';
import { accountingEventHandler } from './AccountingEventHandler';
import { accountingService, accountingSettingsService } from './AccountingService';
import { accountBalanceService } from './AccountBalanceService';
import { fiscalPeriodService } from './FiscalPeriodService';
import { resolvePostingAccounts } from './postingAccounts';
import { AccountingPostingError } from '../types/errors';
import { assertDocumentCurrency, resolveConfiguredBaseCurrency } from '../lib/currency';
import { assertNotInFuture, tryToMillis } from './dateCompatibility';
import { COLLECTIONS } from '../constants/collections';
import { Permissions } from '../constants/permissions';
import type { CreditNote, CreditNoteCreate } from '../types/firebase/credit_notes';
import type { JournalLine, JournalEntryStatus } from '../types/firebase/journal_entries';

export class CreditNoteService extends BaseService<CreditNote> {
  constructor() {
    super(COLLECTIONS.CREDIT_NOTES);
  }

  /**
   * Bare-create bypass guard.
   *
   * $(System.Collections.Hashtable.ent) has domain invariants that ONLY `createCreditNote()` enforces, because
   * it derives the note's totals and reason from the invoice it credits. BaseService.create() is a plain ddDoc with no such check, so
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
    _data: Partial<CreditNote> & Record<string, unknown>,
  ): Promise<CreditNote> {
    throw new Error(
      'CreditNoteService.create() is disabled: it bypasses createCreditNote() and the invariants it enforces. ' +
        'Call createCreditNote() instead.',
    );
  }
  async createCreditNote(data: CreditNoteCreate): Promise<CreditNote> {
    if (!data.counterpartyId) throw new Error('Counterparty is required');
    if (!(data.amount > 0)) throw new Error('Credit amount must be positive');
    if (!data.reason?.trim()) throw new Error('A credit reason is required');
    if (data.direction !== 'ar' && data.direction !== 'ap') throw new Error('Invalid credit note direction');

    const perm = data.direction === 'ap' ? Permissions.PROCUREMENT_WRITE : Permissions.SALES_WRITE;
    await AuthorizationService.requirePermission(perm);

    // Resolve counterparty name
    const counterpartyCollection = data.direction === 'ap' ? COLLECTIONS.SUPPLIERS : COLLECTIONS.CUSTOMERS;
    const { doc: docFn, getDoc } = await import('firebase/firestore');
    const { db } = await import('../lib/firebase');
    const cpSnap = await getDoc(docFn(db, counterpartyCollection, data.counterpartyId));
    if (!cpSnap.exists()) throw new Error('Counterparty not found');
    const counterpartyName = (cpSnap.data() as { name: string }).name;

    // If linked to an invoice, validate it
    let invoiceNumber: string | undefined;
    let invoiceCurrency: string | undefined;
    if (data.invoiceId) {
      const invoiceCollection = data.direction === 'ap' ? COLLECTIONS.SUPPLIER_INVOICES : COLLECTIONS.CUSTOMER_INVOICES;
      const invSnap = await getDoc(docFn(db, invoiceCollection, data.invoiceId));
      if (!invSnap.exists()) throw new Error('Linked invoice not found');
      const inv = invSnap.data() as { status: string; total: number; balance: number; invoiceNumber: string; currency?: string; supplierId?: string; customerId?: string };
      if (inv.status === 'cancelled' || inv.status === 'draft') throw new Error('Cannot link credit note to a cancelled or draft invoice');
      const ownerId = inv.supplierId ?? inv.customerId;
      if (ownerId && ownerId !== data.counterpartyId) throw new Error('Invoice counterparty does not match credit note counterparty');
      const total = data.amount + (data.taxAmount ?? 0);
      if (total - inv.balance > 0.005) throw new Error(`Credit total ${total} exceeds invoice balance ${inv.balance}`);
      invoiceNumber = inv.invoiceNumber;
      invoiceCurrency = inv.currency;
    }

    const creditNoteNumber = await documentNumberService.next('CN');
    const total = data.amount + (data.taxAmount ?? 0);
    // Read LENIENTLY, assert just before the write: a missing configuration must
    // not mask the more specific counterparty / invoice-link errors above.
    const baseCurrency = resolveConfiguredBaseCurrency(await accountingSettingsService.getSettings()) ?? '';
    // Resolve the currency/rate PAIR once, here, because it is also validated
    // against the linked invoice below -- a credit note that relieves a
    // foreign-currency invoice must be denominated in that invoice's currency,
    // or its `total` would reduce a balance measured in a different unit.
    const { currency, exchangeRate } = assertDocumentCurrency(data.currency, data.exchangeRate, baseCurrency);
    if (invoiceCurrency && currency !== invoiceCurrency) {
      throw new Error(
        `Credit note currency ${currency} does not match invoice ${invoiceNumber} currency ${invoiceCurrency}`,
      );
    }
    const creditDate = data.creditDate ?? new Date();
    assertNotInFuture(creditDate, 'Credit note date');

    return runBusinessBatch({
      operation: async (ctx) => {
        const ref = doc(ctx.collectionRef(COLLECTIONS.CREDIT_NOTES));
        const docData = {
          creditNoteNumber,
          direction: data.direction,
          counterpartyId: data.counterpartyId,
          counterpartyName,
          counterpartyType: (data.direction === 'ap' ? 'supplier' : 'customer') as 'supplier' | 'customer',
          invoiceId: data.invoiceId,
          invoiceNumber,
          creditDate: Timestamp.fromDate(creditDate),
          currency,
          // Persisted: posting converts a foreign-currency credit note at its
          // transaction-time rate and refuses to post one without a valid rate.
          exchangeRate,
          amount: data.amount,
          taxAmount: data.taxAmount ?? 0,
          total,
          reason: data.reason.trim(),
          notes: data.notes,
          status: 'draft' as const,
          createdBy: ctx.userId,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
        };
        ctx.set(ref, docData);
        return { id: ref.id, ...docData } as CreditNote;
      },
      audit: {
        action: 'CREDIT_NOTE_CREATED',
        resource: COLLECTIONS.CREDIT_NOTES,
        resourceId: (r) => r.id,
        metadata: { creditNoteNumber, direction: data.direction, counterpartyId: data.counterpartyId, invoiceId: data.invoiceId },
      },
    });
  }

  async postCreditNote(id: string): Promise<void> {
    const credit = await this.getById(id);
    if (!credit) throw new Error('Credit note not found');
    if (credit.status !== 'draft') throw new Error('Only draft credit notes can be posted');
    const isAp = credit.direction === 'ap';
    const perm = isAp ? Permissions.PROCUREMENT_WRITE : Permissions.SALES_WRITE;
    await AuthorizationService.requirePermission(perm);
    await AuthorizationService.requireAllPermissions([Permissions.ACCOUNTING_WRITE, Permissions.ACCOUNTING_POST]);

    // Resolve counterparty and invoice outside transaction (reads)
    // Use the document's own economic date, not "whenever the user pressed
    // post": a credit note dated in June used to post into today's period,
    // shifting both periods' figures. `creditDate` is a Firestore Timestamp at
    // runtime, so it is parsed with tryToMillis (which also accepts Date).
    const creditDateMs = tryToMillis(credit.creditDate);
    const entryDate = creditDateMs === null ? new Date() : new Date(creditDateMs);
    const entryNumber = await documentNumberService.next('JE');
    const period = await fiscalPeriodService.requireOpenPeriod(entryDate);

    const eventType = isAp ? 'CREDIT_NOTE_AP' as const : 'CREDIT_NOTE_AR' as const;
    const sourceModule = isAp ? 'procurement' as const : 'sales' as const;

    const settings = await accountingSettingsService.getSettings();
    if (!settings?.autoPostEnabled) {
      throw new Error('Auto-posting is disabled. Enable in Accounting Settings or post journal entry manually.');
    }

    const resolved = await accountingEventHandler.resolveEntry({
      eventType,
      sourceDocumentId: id,
      sourceModule,
      description: `إشعار دائن ${credit.creditNoteNumber} - ${credit.counterpartyName}`,
      entryDate,
      data: {
        creditNoteNumber: credit.creditNoteNumber,
        counterpartyName: credit.counterpartyName,
        amount: credit.amount,
        taxAmount: credit.taxAmount ?? 0,
        total: credit.total,
        // Same contract as the supplier-invoice path: a credit note that
        // relieves a foreign-currency invoice is converted to base at its
        // transaction-time rate before posting, and the handler refuses to post
        // a foreign document without a valid rate. The foreign amount stays on
        // the credit note itself.
        currency: credit.currency,
        exchangeRate: credit.exchangeRate,
      },
    });
    if (!resolved) {
      throw new AccountingPostingError('Failed to post the accounting journal entry for this credit note.', 'autoPostDisabledOrAccountMissing');
    }

    const lines: JournalLine[] = resolved.lines.map((l, idx) => ({ ...l, id: `line-${idx + 1}` }));
    const accountIds = [...new Set(lines.map((l) => l.accountId))];
    await resolvePostingAccounts(accountIds, (id) => accountingService.getById(id), 'credit note posting');
    const accounts = await Promise.all(accountIds.map((aId) => accountingService.getById(aId)));

    const invoiceCollection = isAp ? COLLECTIONS.SUPPLIER_INVOICES : COLLECTIONS.CUSTOMER_INVOICES;

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.CREDIT_NOTES, id);
        const snap = await ctx.get(ref);
        const fresh = snap.data() as CreditNote | undefined;
        if (!fresh) throw new Error('Credit note not found');
        if (fresh.status !== 'draft') throw new Error('Only draft credit notes can be posted');

        // Period race: re-validate inside the transaction before any write.
        await fiscalPeriodService.requireOpenPeriodInTxn(ctx, period, entryDate);

        // READ invoice if linked, before any writes
        let invoiceRef: ReturnType<typeof ctx.docRef> | null = null;
        let invoiceSnap: Awaited<ReturnType<typeof ctx.get>> | null = null;
        if (fresh.invoiceId) {
          invoiceRef = ctx.docRef(invoiceCollection, fresh.invoiceId);
          invoiceSnap = await ctx.get(invoiceRef);
          if (!invoiceSnap.exists()) throw new Error('Linked invoice not found');
          const inv = invoiceSnap.data() as { status: string; total: number; paidAmount: number; balance: number };
          if (inv.status === 'cancelled') throw new Error('Cannot apply credit to a cancelled invoice');
          if (fresh.total - inv.balance > 0.005) throw new Error(`Credit total ${fresh.total} exceeds invoice balance ${inv.balance} at posting time`);
        }

        await accountBalanceService.upsertBalances(period.id, lines, accounts, ctx);

        const jeRef = doc(ctx.collectionRef(COLLECTIONS.JOURNAL_ENTRIES));
        ctx.set(jeRef, {
          entryNumber,
          entryDate: Timestamp.fromDate(entryDate),
          status: 'posted' as JournalEntryStatus,
          periodId: period.id,
          postedBy: ctx.userId,
          postedAt: Timestamp.now(),
          sourceModule,
          sourceDocumentId: id,
          sourceDocumentType: eventType.toLowerCase(),
          description: `إشعار دائن ${fresh.creditNoteNumber} - ${fresh.counterpartyName}`,
          currency: resolved.currency,
      // FX provenance for a converted entry; absent for a base-currency note.
      ...(resolved.foreignCurrency
        ? { foreignCurrency: resolved.foreignCurrency, exchangeRate: resolved.exchangeRate }
        : {}),
          lines,
          totalDebit: lines.reduce((s, l) => s + l.debit, 0),
          totalCredit: lines.reduce((s, l) => s + l.credit, 0),
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
          deletedAt: undefined,
        });

        if (invoiceRef && invoiceSnap) {
          const inv = invoiceSnap.data() as { total: number; paidAmount: number; status: string };
          // A credit is tracked in `paidAmount` alongside cash settlements.
          // That is deliberate and internally consistent: every recompute path
          // (postPayment, reversePayment, advance application) derives
          // `balance = total - paidAmount`, so the credit is never lost when one
          // of them runs. Keeping it OUT would require a separate
          // `creditedAmount` column in all of them, and a reversal that forgot
          // it would silently restore an inflated balance.
          const newPaidAmount = inv.paidAmount + fresh.total;
          const newBalance = inv.total - newPaidAmount;
          let newStatus: string = inv.status;
          if (newBalance <= 0.005) newStatus = 'paid';
          else if (newPaidAmount > 0.005) newStatus = 'partially_paid';
          ctx.update(invoiceRef, {
            paidAmount: newPaidAmount,
            balance: Math.max(0, newBalance),
            status: newStatus,
            updatedAt: Timestamp.now(),
          });
        }

        ctx.update(ref, { status: 'posted', postedAt: Timestamp.now(), postedEntryId: jeRef.id, updatedAt: serverTimestamp() });
        ctx.addAuditEntry('CREDIT_NOTE_POSTED', COLLECTIONS.CREDIT_NOTES, id, {
          creditNoteNumber: fresh.creditNoteNumber,
          direction: fresh.direction,
          total: fresh.total,
          invoiceId: fresh.invoiceId,
        });
      },
      audit: {
        action: 'CREDIT_NOTE_POSTED',
        resource: COLLECTIONS.CREDIT_NOTES,
        resourceId: id,
        metadata: { creditNoteNumber: credit.creditNoteNumber, direction: credit.direction, total: credit.total },
      },
    });
  }

  async cancelCreditNote(id: string): Promise<void> {
    const credit = await this.getById(id);
    if (!credit) throw new Error('Credit note not found');
    if (credit.status === 'posted') throw new Error('Cannot cancel a posted credit note');
    if (credit.status === 'cancelled') throw new Error('Credit note is already cancelled');
    const perm = credit.direction === 'ap' ? Permissions.PROCUREMENT_WRITE : Permissions.SALES_WRITE;
    await AuthorizationService.requirePermission(perm);

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.CREDIT_NOTES, id);
        const snap = await ctx.get(ref);
        const fresh = snap.data() as CreditNote | undefined;
        if (!fresh) throw new Error('Credit note not found');
        // Re-checked INSIDE the transaction: the pre-checks above can race a
        // concurrent post, and cancelling a posted credit note would leave its
        // journal entry orphaned.
        if (fresh.status === 'posted') throw new Error('Cannot cancel a posted credit note');
        if (fresh.status === 'cancelled') throw new Error('Credit note is already cancelled');
        ctx.update(ref, { status: 'cancelled', updatedAt: serverTimestamp() });
      },
      audit: {
        action: 'CREDIT_NOTE_CANCELLED',
        resource: COLLECTIONS.CREDIT_NOTES,
        resourceId: id,
        metadata: { creditNoteNumber: credit.creditNoteNumber },
      },
    });
  }
}

export const creditNoteService = new CreditNoteService();
