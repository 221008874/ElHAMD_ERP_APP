import { Permissions } from '../constants/permissions';
import { where, Timestamp, doc, serverTimestamp } from 'firebase/firestore';
import { BaseEntityService } from './BaseEntityService';
import { AuthorizationService } from './AuthorizationService';
import { runBusinessBatch, runBusinessTransaction } from './TransactionContext';
import { documentNumberService } from './DocumentNumberService';
import { journalService } from './JournalService';
import { accountingEventHandler } from './AccountingEventHandler';
import { fiscalPeriodService } from './FiscalPeriodService';
import { accountBalanceService } from './AccountBalanceService';
import { COLLECTIONS } from '../constants/collections';
import { db } from '../lib/firebase';
import type {
  Payment,
  PaymentCreate,
  PaymentUpdate,
  PaymentStatus,
  PaymentListParams,
} from '../types/firebase/payments';
import type { SupplierInvoiceStatus } from '../types/firebase/supplier_invoices';
import type { CustomerInvoiceStatus } from '../types/firebase/customer_invoices';
import type { JournalLine } from '../types/firebase/journal_entries';
import { accountingService, accountingSettingsService } from './AccountingService';
import {
  assertDateWindowSelfConsistent,
  assertNotInFuture,
  assertOnOrAfter,
  assertOnOrAfterLatest,
  type DateLike,
  type DatedParent,
} from './dateCompatibility';
import { resolvePostingAccounts, assertPostingAccounts } from './postingAccounts';
import { assertValidJournalLines } from './journalValidation';
import { assertDocumentCurrency, normalizeCurrencyCode, resolveConfiguredBaseCurrency } from '../lib/currency';
import type { Account } from '../types/firebase/accounts';

export class PaymentService extends BaseEntityService<Payment> {
  private static instance: PaymentService;

  private constructor() {
    super(COLLECTIONS.PAYMENTS);
  }

  static getInstance(): PaymentService {
    if (!PaymentService.instance) PaymentService.instance = new PaymentService();
    return PaymentService.instance;
  }

  async listPayments(
    params: PaymentListParams = {}
  ): Promise<{ data: Payment[]; hasMore: boolean; nextCursor?: unknown }> {
    const constraints: (import('firebase/firestore').QueryConstraint)[] = [];
    if (params.direction) constraints.push(where('direction', '==', params.direction));
    if (params.status) constraints.push(where('status', '==', params.status));
    if (params.counterpartyId) constraints.push(where('counterpartyId', '==', params.counterpartyId));
    if (params.method) constraints.push(where('method', '==', params.method));
    if (params.dateFrom || params.dateTo) {
      if (params.dateFrom) constraints.push(where('paymentDate', '>=', Timestamp.fromDate(params.dateFrom)));
      if (params.dateTo) constraints.push(where('paymentDate', '<=', Timestamp.fromDate(params.dateTo)));
    }
    if (params.search) {
      constraints.push(where('paymentNumber', '>=', params.search));
      constraints.push(where('paymentNumber', '<=', params.search + '\uf8ff'));
    }
    return this.queryPaginated({
      constraints,
      orderByField: 'paymentDate',
      orderDirection: 'desc',
      limitCount: params.pageSize ?? 20,
      cursor: params.cursor,
    });
  }

  async getPaymentById(id: string): Promise<Payment | null> {
    return this.getById(id);
  }

  async createPayment(
    data: PaymentCreate,
    _userId: string,
    _userEmail: string
  ): Promise<Payment> {
    void _userId;
    void _userEmail;
    const perm = data.direction === 'payable' ? Permissions.PROCUREMENT_WRITE : Permissions.SALES_WRITE;
    await AuthorizationService.requirePermission(perm);
    if (!(data.amount > 0)) throw new Error('Payment amount must be positive');
    // Currency and rate are one validated PAIR (same rule the invoices use):
    // a foreign payment without a usable rate would otherwise post its face
    // value into a base-currency ledger.
    const baseCurrency = resolveConfiguredBaseCurrency(await accountingSettingsService.getSettings()) ?? '';
    const { currency, exchangeRate } = assertDocumentCurrency(data.currency, data.exchangeRate, baseCurrency);
    const paymentNumber = await documentNumberService.next('PY');

    const totalAllocated = data.allocations.reduce((sum, a) => sum + a.amountAllocated, 0);
    if (data.allocations.length > 0) {
      if (Math.abs(totalAllocated - data.amount) > 0.005) {
        throw new Error('Total allocated amount must equal payment amount');
      }
    } else {
      // No allocations: treat the whole amount as an advance / unallocated.
      // Must be a real counterparty so the advance can be applied later.
      if (totalAllocated !== 0) throw new Error('Advance payment must have zero allocations');
    }

    const account = await accountingService.getById(data.accountId);
    if (!account) throw new Error('Payment account not found');
    if (account.isGroup || !account.allowPosting) {
      throw new Error('Selected account is not a posting account');
    }

    // The payment's own dates must be coherent with today and with each other.
    assertNotInFuture(data.paymentDate, 'Payment date');
    assertDateWindowSelfConsistent(data.paymentDate, data.valueDate, 'Payment date', 'Value date');

    for (const alloc of data.allocations) {
      const collectionName = data.direction === 'payable' ? COLLECTIONS.SUPPLIER_INVOICES : COLLECTIONS.CUSTOMER_INVOICES;
      const { getDoc } = await import('firebase/firestore');
      const snap = await getDoc(doc(db, collectionName, alloc.invoiceId));
      if (!snap.exists()) throw new Error('Invoice not found: ' + alloc.invoiceId);
      const inv = snap.data() as {
        balance: number;
        total: number;
        paidAmount: number;
        invoiceNumber: string;
        status: string;
        invoiceDate: DateLike;
        dueDate: DateLike;
        currency?: string;
        supplierId?: string;
        customerId?: string;
      };
      PaymentService.assertInvoiceSettleable(inv.status, inv.invoiceNumber);
      if (inv.balance < alloc.amountAllocated - 0.005) {
        throw new Error('Invoice ' + inv.invoiceNumber + ' has insufficient balance');
      }
      // A payment settles an invoice, so it cannot pre-date it. Before this the
      // relation was unchecked anywhere: a payment dated 2019 settled a 2026
      // invoice and the two dates never met.
      assertOnOrAfter(
        data.paymentDate,
        inv.invoiceDate,
        'Payment date',
        `the invoice date of ${inv.invoiceNumber}`,
      );
      // An allocation may only target an invoice belonging to the payment's own
      // counterparty. Absent on the invoice means a legacy document with no
      // counterparty recorded - there is nothing to contradict, so it passes.
      const invCounterpartyId = data.direction === 'payable' ? inv.supplierId : inv.customerId;
      if (invCounterpartyId && invCounterpartyId !== data.counterpartyId) {
        throw new Error(
          `Payment is booked to a different counterparty than invoice ${inv.invoiceNumber}`,
        );
      }
      // Currency reconciliation. An allocation's amount is in the ONE currency
      // shared by the payment and the invoice it settles (see
      // `PaymentAllocation.amountAllocated`), so a mismatch is refused here.
      // Compared through `normalizeCurrencyCode`: the stored code may be
      // 'EGP' while the form submitted 'egp'.
      if (inv.currency && normalizeCurrencyCode(inv.currency) !== normalizeCurrencyCode(currency)) {
        throw new Error(
          `Payment currency ${currency} does not match invoice ${inv.invoiceNumber} currency ${inv.currency}`,
        );
      }
    }

    return runBusinessBatch({
      operation: async (ctx) => {
        const ref = doc(ctx.collectionRef(COLLECTIONS.PAYMENTS));

        const counterpartyCollection = data.direction === 'payable' ? COLLECTIONS.SUPPLIERS : COLLECTIONS.CUSTOMERS;
        const { getDoc: getDocFn } = await import('firebase/firestore');
        const cpSnap = await getDocFn(doc(db, counterpartyCollection, data.counterpartyId));
        if (!cpSnap.exists()) throw new Error('Counterparty not found');
        const counterpartyName = (cpSnap.data() as { name: string }).name;

        const enrichedAllocations = await Promise.all(
          data.allocations.map(async (alloc) => {
            const invCollection = data.direction === 'payable' ? COLLECTIONS.SUPPLIER_INVOICES : COLLECTIONS.CUSTOMER_INVOICES;
            const invSnap = await getDocFn(doc(db, invCollection, alloc.invoiceId));
            if (!invSnap.exists()) throw new Error('Invoice not found');
            const inv = invSnap.data() as {
              invoiceNumber: string;
              currency: string;
              status: string;
              balance: number;
              total: number;
              paidAmount: number;
            };
            // B-24: this re-read asserted EXISTENCE only, so the status and
            // balance gates of the pre-flight loop above could be bypassed -
            // an invoice cancelled or overdrawn in between was still written
            // onto the payment. Re-run both against the FRESH read.
            PaymentService.assertInvoiceSettleable(inv.status, inv.invoiceNumber);
            const freshBalance = PaymentService.invoiceAvailableBalance(inv);
            if (freshBalance < alloc.amountAllocated - 0.005) {
              throw new Error('Invoice ' + inv.invoiceNumber + ' has insufficient balance');
            }
            return {
              ...alloc,
              invoiceNumber: inv.invoiceNumber,
              // See the note in the non-transactional path above: these two keys
              // are not part of `PaymentAllocation`, have no reader, and put the
              // customer's name under a supplier-named key for receivables.
              invoiceCurrency: inv.currency,
            };
          })
        );

        const accData = await accountingService.getById(data.accountId);
        if (!accData) throw new Error('Payment account not found');

        const docData = {
          paymentNumber,
          direction: data.direction,
          counterpartyId: data.counterpartyId,
          counterpartyName,
          counterpartyType: data.direction === 'payable' ? ('supplier' as const) : ('customer' as const),
          paymentDate: Timestamp.fromDate(data.paymentDate),
          valueDate: data.valueDate ? Timestamp.fromDate(data.valueDate) : undefined,
          method: data.method,
          accountId: data.accountId,
          accountCode: accData.code,
          accountName: accData.name,
          currency,
          exchangeRate,
          amount: data.amount,
          baseAmount: data.amount * exchangeRate,
          reference: data.reference,
          description: data.description,
          allocations: enrichedAllocations,
          totalAllocated,
          unallocatedAmount: data.amount - totalAllocated,
          status: 'draft' as PaymentStatus,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
          deletedAt: undefined,
        };

        ctx.set(ref, docData);
        return { id: ref.id, ...docData } as Payment;
      },
      audit: {
        action: 'PAYMENT_CREATED',
        resource: COLLECTIONS.PAYMENTS,
        resourceId: (r) => r.id,
        metadata: {
          paymentNumber,
          direction: data.direction,
          amount: data.amount,
          allocations: data.allocations.length,
        },
      },
    });
  }

  async updatePayment(
    id: string,
    data: PaymentUpdate,
    userId: string,
    userEmail: string
  ): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.ACCOUNTING_WRITE);
    const existing = await this.getById(id);
    if (!existing) throw new Error('Payment not found');
    if (existing.status !== 'draft') {
      throw new Error('Only draft payments can be updated');
    }

    if (data.allocations) {
      const totalAllocated = data.allocations.reduce((sum, a) => sum + a.amountAllocated, 0);
      const amount = data.amount ?? existing.amount;
      if (data.allocations.length === 0) {
        if (totalAllocated !== 0) throw new Error('Advance payment must have zero allocations');
      } else if (Math.abs(totalAllocated - amount) > 0.005) {
        throw new Error('Total allocated amount must equal payment amount');
      }
    }

    // An edit that lowers `amount` below what is already allocated would be
    // refused at posting (`assertAllocationsValid`), so refuse it here while the
    // user can still see the field they just changed.
    if (data.amount !== undefined && data.allocations === undefined) {
      const allocated = existing.totalAllocated ?? existing.allocations
        .reduce((sum, a) => sum + a.amountAllocated, 0);
      if (allocated > data.amount + 0.005) {
        throw new Error('Payment amount cannot be lower than the total already allocated to invoices');
      }
    }

    if (data.paymentDate) {
      assertNotInFuture(data.paymentDate, 'Payment date');
      assertDateWindowSelfConsistent(
        data.paymentDate,
        data.valueDate ?? existing.valueDate,
        'Payment date',
        'Value date',
      );
    }

    const payload: Record<string, unknown> = { updatedAt: Timestamp.now() };
    if (data.paymentDate) payload.paymentDate = Timestamp.fromDate(data.paymentDate);
    if (data.valueDate) payload.valueDate = Timestamp.fromDate(data.valueDate);
    if (data.method) payload.method = data.method;
    if (data.accountId) {
      const account = await accountingService.getById(data.accountId);
      if (!account) throw new Error('Payment account not found');
      if (account.isGroup || !account.allowPosting) {
        throw new Error('Selected account is not a posting account');
      }
      payload.accountId = data.accountId;
      payload.accountCode = account.code;
      payload.accountName = account.name;
    }
    // Currency and rate are validated as a PAIR, exactly as on create. The
    // stored pair is used for whichever half the caller did not send.
    let validatedRate = existing.exchangeRate ?? 1;
    if (data.currency !== undefined || data.exchangeRate !== undefined) {
      const baseCurrency = resolveConfiguredBaseCurrency(await accountingSettingsService.getSettings()) ?? '';
      const validated = assertDocumentCurrency(
        data.currency ?? existing.currency,
        data.exchangeRate ?? existing.exchangeRate,
        baseCurrency,
      );
      payload.currency = validated.currency;
      payload.exchangeRate = validated.exchangeRate;
      validatedRate = validated.exchangeRate;
    }
    if (data.amount) payload.amount = data.amount;
    if (data.reference !== undefined) payload.reference = data.reference;
    if (data.description !== undefined) payload.description = data.description;

    // `baseAmount` is what `postPayment` posts to the ledger, and
    // `unallocatedAmount` is what `applyAdvanceToInvoice` spends. Both are
    // DERIVED from amount x rate and amount - allocated, so an edit that changes
    // either input must recompute them -- otherwise a draft edited from 100 to
    // 500 still posts (and advances) the original 100.
    const nextAmount = data.amount ?? existing.amount;
    if (data.amount !== undefined || data.exchangeRate !== undefined || data.currency !== undefined) {
      payload.baseAmount = nextAmount * validatedRate;
    }
    if (data.amount !== undefined || data.allocations !== undefined) {
      const allocatedForUnallocated = data.allocations
        ? data.allocations.reduce((sum, a) => sum + a.amountAllocated, 0)
        : (existing.totalAllocated ?? existing.allocations.reduce((sum, a) => sum + a.amountAllocated, 0));
      payload.unallocatedAmount = nextAmount - allocatedForUnallocated;
    }

    if (data.allocations) {
      const { getDoc: getDocFn } = await import('firebase/firestore');
      const enrichedAllocations = await Promise.all(
        data.allocations.map(async (alloc) => {
          const invCollection = existing.direction === 'payable' ? COLLECTIONS.SUPPLIER_INVOICES : COLLECTIONS.CUSTOMER_INVOICES;
          const invSnap = await getDocFn(doc(db, invCollection, alloc.invoiceId));
          if (!invSnap.exists()) throw new Error('Invoice not found');
          const inv = invSnap.data() as {
            invoiceNumber: string;
            currency: string;
            status: string;
            balance: number;
            total: number;
            paidAmount: number;
            invoiceDate: DateLike;
            supplierId?: string;
            customerId?: string;
          };
          // `updatePayment` used to assert existence only, so re-pointing a draft
          // payment at a draft / cancelled / fully-paid invoice succeeded even
          // though `createPayment` refused the identical allocation.
          PaymentService.assertInvoiceSettleable(inv.status, inv.invoiceNumber);
          const freshBalance = PaymentService.invoiceAvailableBalance(inv);
          if (freshBalance < alloc.amountAllocated - 0.005) {
            throw new Error('Invoice ' + inv.invoiceNumber + ' has insufficient balance');
          }
          assertOnOrAfter(
            data.paymentDate ?? existing.paymentDate,
            inv.invoiceDate,
            'Payment date',
            `the invoice date of ${inv.invoiceNumber}`,
          );
          // `PaymentUpdate` carries no `counterpartyId`, so the payment's own
          // counterparty is the only one an allocation can be booked to.
          const invCounterpartyId = existing.direction === 'payable' ? inv.supplierId : inv.customerId;
          if (invCounterpartyId && invCounterpartyId !== existing.counterpartyId) {
            throw new Error(
              `Payment is booked to a different counterparty than invoice ${inv.invoiceNumber}`,
            );
          }
          const paymentCurrency = data.currency ?? existing.currency;
          if (inv.currency && inv.currency !== paymentCurrency) {
            throw new Error(
              `Payment currency ${paymentCurrency} does not match invoice ${inv.invoiceNumber} currency ${inv.currency}`,
            );
          }
          return {
            ...alloc,
            invoiceNumber: inv.invoiceNumber,
            // `supplierId`/`supplierName` used to be derived here and are NOT
            // part of `PaymentAllocation`, and nothing in the app ever read them.
            // For a `receivable` payment they also stored the CUSTOMER's id and
            // name under supplier-named keys, which is actively misleading data
            // on an accounting document. The counterparty identity the app does
            // use is `counterpartyId`/`counterpartyName`, supplied by the form.
            invoiceCurrency: inv.currency,
          };
        })
      );

      const totalAlloc = enrichedAllocations.reduce((s, a) => s + a.amountAllocated, 0);
      payload.allocations = enrichedAllocations;
      payload.totalAllocated = totalAlloc;
      payload.unallocatedAmount = (data.amount ?? existing.amount) - totalAlloc;
    }

    await this.updateWithAudit(id, payload, userId, userEmail);
  }

  async postPayment(
    id: string,
    _userId: string,
    _userEmail: string
  ): Promise<Payment> {
    const payment = await this.getById(id);
    if (!payment) throw new Error('Payment not found');
    if (payment.status !== 'draft') {
      throw new Error('Only draft payments can be posted');
    }
    await AuthorizationService.requireAllPermissions([Permissions.ACCOUNTING_WRITE, Permissions.ACCOUNTING_POST]);

    PaymentService.assertAllocationsValid(payment.allocations ?? [], payment.amount);

    assertNotInFuture(payment.paymentDate, 'Payment date');
    assertDateWindowSelfConsistent(payment.paymentDate, payment.valueDate, 'Payment date', 'Value date');

    const settings = await accountingSettingsService.getSettings();
    if (!settings?.autoPostEnabled) {
      throw new Error('Auto-posting is disabled.');
    }

    const apAccountId = settings.defaultPayablesAccountId;
    const arAccountId = settings.defaultReceivablesAccountId;
    const cashAccountId = settings.defaultCashAccountId;
    const bankAccountId = settings.defaultBankAccountId;

    if (!cashAccountId && !bankAccountId) {
      throw new Error('Cash or Bank account must be configured');
    }

    // `PaymentCreate.accountId` ("Bank/Cash account used") is REQUIRED, is chosen
    // by the operator on the payment form, is persisted on the document together
    // with its code and name, and is validated by the pre-submit posting gate -
    // but this method used to resolve the cash/bank leg from Accounting Settings
    // instead. The journal entry therefore credited a different account than the
    // one the payment record claims, and the two disagreed on the ledger. Honour
    // the document's account; fall back to the settings default only for a
    // payment that somehow has none, so the previous behaviour remains the
    // safety net rather than the primary path.
    const paymentAccountId =
      payment.accountId || (payment.method === 'cash' ? cashAccountId : bankAccountId);
    if (!paymentAccountId) {
      throw new Error('Payment account must be configured');
    }

    const counterpartyAccountId = payment.direction === 'payable' ? apAccountId : arAccountId;
    if (!counterpartyAccountId) {
      throw new Error('Counterparty account must be configured');
    }

    const eventType = payment.direction === 'payable' ? 'PAYMENT_PAYABLE' as const : 'PAYMENT_RECEIVABLE' as const;

    // Derive costCenter — detect mixed cost centers across allocations.
    // If allocations contain different cost centers, reject explicitly instead of silently picking the first.
    let paymentCostCenterId: string | undefined;
    if (payment.allocations && payment.allocations.length > 0) {
      try {
        const costCenterIds: (string | undefined)[] = [];
        if (payment.direction === 'payable') {
          const { invoiceService } = await import('./InvoiceService');
          for (const alloc of payment.allocations) {
            const inv = await invoiceService.getById(alloc.invoiceId);
            let cc = (inv as unknown as { costCenterId?: string })?.costCenterId;
            if (!cc && inv?.purchaseOrderId) {
              const { getDoc, doc: fDoc } = await import('firebase/firestore');
              const snap = await getDoc(fDoc(db, COLLECTIONS.PURCHASE_ORDERS, inv.purchaseOrderId));
              cc = (snap.data() as { costCenterId?: string } | undefined)?.costCenterId;
            }
            costCenterIds.push(cc?.trim() ? cc!.trim() : undefined);
          }
        } else {
          const { customerInvoiceService } = await import('./CustomerInvoiceService');
          for (const alloc of payment.allocations) {
            const inv = await customerInvoiceService.getById(alloc.invoiceId);
            const cc = (inv as unknown as { costCenterId?: string })?.costCenterId;
            costCenterIds.push(cc?.trim() ? cc!.trim() : undefined);
          }
        }
        const distinctDefined = [...new Set(costCenterIds.filter((v): v is string => !!v))];
        if (distinctDefined.length > 1) {
          throw new Error(`Mixed cost centers detected in payment allocations: ${distinctDefined.join(', ')}. Split the payment or ensure all invoices share the same cost center.`);
        }
        paymentCostCenterId = distinctDefined[0];
      } catch (e) {
        if (e instanceof Error && e.message.includes('Mixed cost centers')) throw e;
        /* best-effort fallback: leave undefined */
      }
    }

    // Resolve the journal lines + currency OUTSIDE the transaction
    // (account/settings reads are non-transactional), identical source of
    // truth to the AccountingEventHandler's emit path.
    const resolved = await accountingEventHandler.resolveEntry({
      eventType,
      sourceDocumentId: payment.id,
      sourceModule: payment.direction === 'payable' ? 'procurement' : 'sales',
      description: 'Payment - ' + payment.counterpartyName,
      entryDate: payment.paymentDate.toDate(),
      data: {
        accountId: paymentAccountId,
        counterpartyAccountId,
        amount: payment.baseAmount,
        counterpartyName: payment.counterpartyName,
        costCenterId: paymentCostCenterId,
      },
    });
    if (!resolved) {
      throw new Error('Failed to create accounting journal entry');
    }

    const linesWithId: JournalLine[] = resolved.lines.map((l, idx) => ({
      ...l,
      id: `line-${idx + 1}`,
    }));

    // Pre-fetch the JE number and resolve the fiscal period BEFORE opening the
    // transaction (documentNumberService runs its own transaction; the period
    // check is a standalone query).
    const entryNumber = await documentNumberService.next('JE');
    const period = await fiscalPeriodService.requireOpenPeriod(payment.paymentDate.toDate());

    // Resolve the accounts backing the journal lines for the balance upsert.
// These used to be fetched with no validation, so a `null` account (missing,
// a group, non-postable, inactive or deleted) wrote a balance row for an
// account that cannot legally carry one.
    const accountIds = [...new Set(linesWithId.map((l) => l.accountId))];
    const accounts = await resolvePostingAccounts(
      accountIds,
      (aId) => accountingService.getById(aId),
      'payment posting',
    );

    const invCollection = payment.direction === 'payable' ? COLLECTIONS.SUPPLIER_INVOICES : COLLECTIONS.CUSTOMER_INVOICES;
    const sourceModule = payment.direction === 'payable' ? 'procurement' : 'sales';
    const sourceDocumentType = payment.direction === 'payable' ? 'payment_payable' : 'payment_receivable';

    await runBusinessTransaction({
      operation: async (ctx) => {
        // READ phase: fresh payment + all allocation invoice docs, before any write.
        const paymentRef = ctx.docRef(COLLECTIONS.PAYMENTS, id);
        const paymentSnap = await ctx.get(paymentRef);
        const freshPayment = paymentSnap.data() as Payment | undefined;
        if (!freshPayment) throw new Error('Payment not found');
        if (freshPayment.status !== 'draft') {
          throw new Error('Only draft payments can be posted');
        }

        // Period race: re-validate inside the transaction before any write.
        await fiscalPeriodService.requireOpenPeriodInTxn(ctx, period, freshPayment.paymentDate.toDate());

        const allocations = freshPayment.allocations ?? [];
        PaymentService.assertAllocationsValid(allocations, freshPayment.amount);

        const aggregateByInvoice = new Map<string, number>();
        for (const alloc of allocations) {
          aggregateByInvoice.set(
            alloc.invoiceId,
            (aggregateByInvoice.get(alloc.invoiceId) ?? 0) + alloc.amountAllocated,
          );
        }

        const invReads = await Promise.all(
          [...aggregateByInvoice.entries()].map(async ([invoiceId, amountAllocated]) => {
            const invRef = ctx.docRef(invCollection, invoiceId);
            const invSnap = await ctx.get(invRef);
            return { invRef, invSnap, amountAllocated };
          }),
        );
        // A payment settles invoices that already exist, so it cannot pre-date
        // them. One payment may cover several invoices, so the binding
        // constraint is the LATEST invoice date - collected here in the READ
        // phase (before the first write, as the real SDK forbids reads after
        // writes) and asserted from the fresh in-transaction reads.
        const datedParents: DatedParent[] = [];
        for (const { invRef, invSnap, amountAllocated } of invReads) {
          if (!invSnap.exists()) throw new Error('Invoice not found: ' + invRef.id);
          const inv = invSnap.data() as {
            paidAmount: number;
            total: number;
            balance: number;
            status: string;
            invoiceNumber?: string;
            invoiceDate?: DateLike;
            currency?: string;
          };
          PaymentService.assertInvoiceSettleable(inv.status, inv.invoiceNumber);
          // Defence in depth: the create-time guard already refused a mixed
          // currency, but a direct write or a legacy document could still hold
          // one, and posting would apply the amount at face value.
          if (inv.currency && normalizeCurrencyCode(inv.currency) !== normalizeCurrencyCode(freshPayment.currency)) {
            throw new Error(
              `Payment currency ${freshPayment.currency} does not match invoice ${inv.invoiceNumber ?? invRef.id} currency ${inv.currency}`,
            );
          }
          const availableBalance = PaymentService.invoiceAvailableBalance(inv);
          if (amountAllocated > availableBalance + 0.005) {
            throw new Error(
              `Invoice ${invRef.id} has insufficient balance at posting: have ${availableBalance}, need ${amountAllocated}`,
            );
          }
          datedParents.push({
            value: inv.invoiceDate,
            label: `the invoice date of ${inv.invoiceNumber ?? invRef.id}`,
          });
        }
        assertOnOrAfterLatest(freshPayment.paymentDate, datedParents, 'Payment date');

        // ── Realized FX on settlement ──────────────────────────────────────────
        // The ledger carries each invoice at its TRANSACTION-time rate, but the
        // payment posts its own base amount at the PAYMENT-time rate. Settling a
        // foreign invoice at a different rate without booking the difference
        // leaves AP/AR control permanently disagreeing with the subledger (and
        // no gain/loss is ever recognised). The difference is exactly
        //   Σ allocation × (invoice rate − payment rate)
        // and it is added to the counterparty leg, with the opposite leg on the
        // exchange gain/loss account -- so the entry still balances.
        const paymentRate = payment.exchangeRate ?? 1;
        let fxAdjustment = 0;
        for (const { invSnap, amountAllocated } of invReads) {
          const invRate = (invSnap.data() as { exchangeRate?: number }).exchangeRate ?? 1;
          fxAdjustment += amountAllocated * (invRate - paymentRate);
        }
        fxAdjustment = Math.round(fxAdjustment * 100) / 100;

        let finalLines: JournalLine[] = linesWithId;
        const extraBalanceAccounts: Account[] = [];
        if (Math.abs(fxAdjustment) > 0.005) {
          if (!settings?.defaultExchangeGainLossAccountId) {
            throw new Error(
              'Exchange gain/loss account is not configured in Accounting Settings; '
              + 'cannot settle a foreign-currency invoice at a different exchange rate.',
            );
          }
          const fxAccountId = settings.defaultExchangeGainLossAccountId;
          const fxSnap = await ctx.get(ctx.docRef(COLLECTIONS.ACCOUNTS, fxAccountId));
          const fxAcc = fxSnap.exists()
            ? ({ id: fxSnap.id, ...fxSnap.data() } as Account)
            : null;
          assertPostingAccounts([fxAcc], [fxAccountId], 'payment posting (exchange gain/loss)');
          const payable = freshPayment.direction === 'payable';
          finalLines = linesWithId.map((l) => (l.accountId !== counterpartyAccountId ? l : {
            ...l,
            ...(payable
              ? { debit: Math.round((l.debit + fxAdjustment) * 100) / 100 }
              : { credit: Math.round((l.credit + fxAdjustment) * 100) / 100 }),
          }));
          finalLines.push({
            id: `line-${finalLines.length + 1}`,
            accountId: fxAcc!.id,
            accountCode: fxAcc!.code,
            accountName: fxAcc!.name,
            debit: payable ? Math.max(0, -fxAdjustment) : Math.max(0, fxAdjustment),
            credit: payable ? Math.max(0, fxAdjustment) : Math.max(0, -fxAdjustment),
            description: 'فروق صرف عند تسوية الفاتورة',
          });
          // The base entry was validated by resolveEntry; the FX-adjusted one
          // must be validated again (same authoritative validator).
          assertValidJournalLines(finalLines, 'payment posting (FX settlement)');
          extraBalanceAccounts.push(fxAcc!);
        }

        // Upsert balances (reads balance docs, then writes them) — every
        // transaction read now precedes the first transaction write.
        await accountBalanceService.upsertBalances(
          period.id,
          finalLines,
          [...accounts, ...extraBalanceAccounts],
          ctx,
        );

        // Post the payment journal entry inline (Dr AP / Cr Cash-Bank or
        // Dr Cash-Bank / Cr AR).
        const jeRef = doc(ctx.collectionRef(COLLECTIONS.JOURNAL_ENTRIES));
        ctx.set(jeRef, {
          entryNumber,
          entryDate: Timestamp.fromDate(freshPayment.paymentDate.toDate()),
          status: 'posted' as const,
          periodId: period.id,
          postedBy: ctx.userId,
          postedAt: Timestamp.now(),
          sourceModule,
          sourceDocumentId: payment.id,
          sourceDocumentType,
          // Inside the transaction, so use the fresh read - this is the same
          // snapshot `entryDate` above is taken from. The outer `payment` object
          // is the pre-transaction read, so a counterparty renamed in between
          // would leave the ledger description naming the old one.
          description: 'Payment - ' + freshPayment.counterpartyName,
          currency: resolved.currency,
          lines: finalLines,
          totalDebit: finalLines.reduce((s, l) => s + l.debit, 0),
          totalCredit: finalLines.reduce((s, l) => s + l.credit, 0),
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
          deletedAt: undefined,
        });

        // WRITE phase: apply the payment to each allocated invoice atomically
        // (identical math to invoiceService/customerInvoiceService.applyPayment).
        // G10: per-invoice before/after snapshots ride the payment audit entry
        // (no new audited actions — additive only).
        const invoiceChanges: Record<string, { before: Record<string, unknown>; after: Record<string, unknown> }> = {};
        for (const { invRef, invSnap, amountAllocated } of invReads) {
          const inv = invSnap.data() as { paidAmount: number; total: number; balance: number; status: string };
          const newPaidAmount = inv.paidAmount + amountAllocated;
          const newBalance = inv.total - newPaidAmount;
          let newStatus: SupplierInvoiceStatus | CustomerInvoiceStatus;
          if (newBalance <= 0.005) {
            newStatus = 'paid';
          } else if (newPaidAmount > 0) {
            newStatus = 'partially_paid';
          } else {
            newStatus = inv.status as SupplierInvoiceStatus | CustomerInvoiceStatus;
          }

          const writtenBalance = Math.max(0, newBalance);
          invoiceChanges[invRef.id] = {
            before: { paidAmount: inv.paidAmount, balance: inv.balance, status: inv.status },
            after: { paidAmount: newPaidAmount, balance: writtenBalance, status: newStatus },
          };
          ctx.update(invRef, {
            paidAmount: newPaidAmount,
            balance: writtenBalance,
            status: newStatus,
            updatedAt: Timestamp.now(),
          });
        }

        // Mark the payment as posted inside the same transaction.
        // Advances (no allocations) keep their full amount as unallocated.
        const totalAllocatedNow = allocations.reduce((s, a) => s + a.amountAllocated, 0);
        const writtenUnallocated = Math.max(0, freshPayment.amount - totalAllocatedNow);
        ctx.update(paymentRef, {
          status: 'posted' as PaymentStatus,
          postedEntryId: jeRef.id,
          postedBy: ctx.userId,
          postedAt: Timestamp.now(),
          totalAllocated: totalAllocatedNow,
          unallocatedAmount: writtenUnallocated,
          updatedAt: Timestamp.now(),
        });

        ctx.addAuditEntry('PAYMENT_POSTED', COLLECTIONS.PAYMENTS, id, {
          paymentNumber: freshPayment.paymentNumber,
          amount: freshPayment.amount,
          allocations: allocations.length,
          postedEntryId: jeRef.id,
          before: { status: freshPayment.status },
          after: { status: 'posted' as PaymentStatus, postedEntryId: jeRef.id, unallocatedAmount: writtenUnallocated },
          invoices: invoiceChanges,
        });

        return {
          ...payment,
          status: 'posted' as PaymentStatus,
          postedEntryId: jeRef.id,
          prevStatus: freshPayment.status,
          unallocatedAmount: writtenUnallocated,
          invoiceChanges,
        };
      },
      audit: {
        action: 'PAYMENT_POSTED',
        resource: COLLECTIONS.PAYMENTS,
        resourceId: id,
        metadata: (r) => ({
          paymentNumber: payment.paymentNumber,
          amount: payment.amount,
          before: { status: r.prevStatus },
          after: { status: 'posted' as PaymentStatus, postedEntryId: r.postedEntryId, unallocatedAmount: r.unallocatedAmount },
          invoices: r.invoiceChanges,
        }),
      },
    });

    const updatedPayment = await this.getById(id);
    if (!updatedPayment) throw new Error('Payment not found after update');
    return { ...payment, ...updatedPayment, status: 'posted' as PaymentStatus, postedEntryId: updatedPayment.postedEntryId ?? '' };
  }

  async cancelPayment(
    id: string,
    userId: string,
    userEmail: string,
    reason?: string
  ): Promise<void> {
    const payment = await this.getById(id);
    if (!payment) throw new Error('Payment not found');
    if (payment.status !== 'draft') {
      throw new Error('Only draft payments can be cancelled');
    }
    await AuthorizationService.requirePermission(Permissions.ACCOUNTING_WRITE);
    await this.updateWithAudit(
      id,
      {
        status: 'cancelled' as PaymentStatus,
        cancelledBy: userId,
        cancelledAt: Timestamp.now(),
        ...(reason !== undefined ? { cancelReason: reason } : {}),
        updatedAt: Timestamp.now(),
      },
      userId,
      userEmail
    );
  }

  /** Apply part of an already-posted advance's unallocated amount to an invoice. */
  async applyAdvanceToInvoice(
    paymentId: string,
    invoiceId: string,
    amount: number,
    _userId: string,
    _userEmail: string,
  ): Promise<void> {
    if (!(amount > 0)) throw new Error('Advance application amount must be positive');
    const payment = await this.getById(paymentId);
    if (!payment) throw new Error('Payment not found');
    if (payment.status !== 'posted') throw new Error('Only posted payments can have advances applied');
    if (payment.unallocatedAmount + 1e-9 < amount) throw new Error(`Insufficient unallocated amount: have ${payment.unallocatedAmount}, need ${amount}`);
    await AuthorizationService.requireAllPermissions([Permissions.ACCOUNTING_WRITE, Permissions.ACCOUNTING_POST]);

    const invCollection = payment.direction === 'payable' ? COLLECTIONS.SUPPLIER_INVOICES : COLLECTIONS.CUSTOMER_INVOICES;
    const { doc: docFn, getDoc } = await import('firebase/firestore');
    const { db } = await import('../lib/firebase');
    const invSnap = await getDoc(docFn(db, invCollection, invoiceId));
    if (!invSnap.exists()) throw new Error('Invoice not found: ' + invoiceId);
    const inv = invSnap.data() as { balance: number; invoiceNumber: string };
    if (inv.balance + 1e-9 < amount) throw new Error(`Invoice ${inv.invoiceNumber} has insufficient balance: have ${inv.balance}, need ${amount}`);

    await runBusinessTransaction({
      operation: async (ctx) => {
        const paymentRef = ctx.docRef(COLLECTIONS.PAYMENTS, paymentId);
        const pSnap = await ctx.get(paymentRef);
        const fresh = pSnap.data() as Payment | undefined;
        if (!fresh) throw new Error('Payment not found');
        if (fresh.status !== 'posted') throw new Error('Only posted payments can have advances applied');
        if (fresh.unallocatedAmount + 1e-9 < amount) throw new Error(`Insufficient unallocated amount at commit: have ${fresh.unallocatedAmount}, need ${amount}`);

        const invRef = ctx.docRef(invCollection, invoiceId);
        const iSnap = await ctx.get(invRef);
        if (!iSnap.exists()) throw new Error('Invoice not found: ' + invoiceId);
        const freshInv = iSnap.data() as { paidAmount: number; total: number; status: string; balance: number; invoiceNumber: string; currency: string; invoiceDate: DateLike; supplierId?: string; customerId?: string };
        if (freshInv.balance + 1e-9 < amount) throw new Error(`Invoice ${freshInv.invoiceNumber} has insufficient balance at commit`);
        PaymentService.assertInvoiceSettleable(freshInv.status, freshInv.invoiceNumber);
        // The advance belongs to ONE counterparty in ONE currency. The invoice
        // is read from the direction's collection, but nothing tied it to this
        // payment: an advance from supplier A could be applied to supplier B's
        // invoice, or a USD advance to an EGP invoice.
        const invoiceOwnerId = fresh.direction === 'payable' ? freshInv.supplierId : freshInv.customerId;
        if (invoiceOwnerId && invoiceOwnerId !== fresh.counterpartyId) {
          throw new Error(`Invoice ${freshInv.invoiceNumber} belongs to a different counterparty than the advance ${fresh.paymentNumber}`);
        }
        if (freshInv.currency && fresh.currency
          && normalizeCurrencyCode(freshInv.currency) !== normalizeCurrencyCode(fresh.currency)) {
          throw new Error(`Invoice ${freshInv.invoiceNumber} currency ${freshInv.currency} does not match the advance currency ${fresh.currency}`);
        }
        // An advance is a payment: it cannot be applied to an invoice dated
        // after the payment it comes from.
        assertOnOrAfter(
          fresh.paymentDate,
          freshInv.invoiceDate,
          'Payment date',
          `the invoice date of ${freshInv.invoiceNumber}`,
        );

        const newPaidAmount = freshInv.paidAmount + amount;
        const newBalance = freshInv.total - newPaidAmount;
        let newStatus: SupplierInvoiceStatus | CustomerInvoiceStatus;
        if (newBalance <= 0.005) newStatus = 'paid';
        else if (newPaidAmount > 0) newStatus = 'partially_paid';
        else newStatus = freshInv.status as SupplierInvoiceStatus | CustomerInvoiceStatus;

        // G10: changed-field snapshots (identical values to the writes below).
        const writtenInvBalance = Math.max(0, newBalance);
        const prevTotalAllocated = fresh.totalAllocated ?? 0;
        const nextTotalAllocated = prevTotalAllocated + amount;
        const nextUnallocated = Math.max(0, fresh.unallocatedAmount - amount);
        const invoiceChange = {
          before: { paidAmount: freshInv.paidAmount, balance: freshInv.balance, status: freshInv.status },
          after: { paidAmount: newPaidAmount, balance: writtenInvBalance, status: newStatus },
        };

        ctx.update(invRef, { paidAmount: newPaidAmount, balance: writtenInvBalance, status: newStatus, updatedAt: Timestamp.now() });

        const newAlloc = {
          invoiceId,
          invoiceNumber: freshInv.invoiceNumber as string,
          // Same contract as the two sibling allocation writers in this file:
          // `PaymentAllocation` declares `counterpartyId`/`counterpartyName` and
          // does NOT declare `supplierId`/`supplierName` (which is what this path
          // used to write - so `counterpartyId` was `undefined` and
          // `PaymentsPage` blanks the counterparty when such a payment is edited).
          counterpartyId: fresh.counterpartyId,
          counterpartyName: fresh.counterpartyName,
          amountAllocated: amount,
          // The INVOICE's currency, documented as "Currency of the invoice" -
          // not the payment's, which is what this used to read.
          invoiceCurrency: freshInv.currency as string,
        };
        ctx.update(paymentRef, {
          allocations: [...fresh.allocations, newAlloc],
          totalAllocated: nextTotalAllocated,
          unallocatedAmount: nextUnallocated,
          updatedAt: Timestamp.now(),
        });
        ctx.addAuditEntry('ADVANCE_APPLIED', COLLECTIONS.PAYMENTS, paymentId, {
          invoiceId,
          amount,
          before: { totalAllocated: prevTotalAllocated, unallocatedAmount: fresh.unallocatedAmount },
          after: { totalAllocated: nextTotalAllocated, unallocatedAmount: nextUnallocated },
          invoices: { [invoiceId]: invoiceChange },
        });
        return {
          prevTotalAllocated,
          prevUnallocated: fresh.unallocatedAmount,
          nextTotalAllocated,
          nextUnallocated,
          invoiceChange,
        };
      },
      audit: {
        action: 'ADVANCE_APPLIED',
        resource: COLLECTIONS.PAYMENTS,
        resourceId: paymentId,
        metadata: (r) => ({
          invoiceId,
          amount,
          before: { totalAllocated: r.prevTotalAllocated, unallocatedAmount: r.prevUnallocated },
          after: { totalAllocated: r.nextTotalAllocated, unallocatedAmount: r.nextUnallocated },
          invoices: { [invoiceId]: r.invoiceChange },
        }),
      },
    });
  }

  /** Mark a posted payment as cleared / bounced (bank reconciliation). */
  async markPaymentCleared(id: string, clearedAt: Date = new Date()): Promise<void> {
    const payment = await this.getById(id);
    if (!payment) throw new Error('Payment not found');
    if (payment.status !== 'posted') throw new Error('Only posted payments can be cleared');
    await AuthorizationService.requireAllPermissions([Permissions.ACCOUNTING_WRITE, Permissions.ACCOUNTING_POST]);
    // Funds cannot clear before the payment was made, nor in the future.
    assertOnOrAfter(clearedAt, payment.paymentDate, 'Cleared date', 'Payment date');
    assertNotInFuture(clearedAt, 'Cleared date');
    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.PAYMENTS, id);
        const snap = await ctx.get(ref);
        // G10: in-transaction before value (guard semantics unchanged).
        const prevStatus = snap.data()?.status;
        if (prevStatus !== 'posted') throw new Error('Only posted payments can be cleared');
        ctx.update(ref, { status: 'cleared', clearedAt: Timestamp.fromDate(clearedAt), clearedBy: ctx.userId, updatedAt: serverTimestamp() });
        return { prevStatus };
      },
      audit: {
        action: 'PAYMENT_CLEARED',
        resource: COLLECTIONS.PAYMENTS,
        resourceId: id,
        metadata: (r) => ({
          clearedAt: clearedAt.toISOString(),
          before: { status: r.prevStatus },
          after: { status: 'cleared', clearedAt: clearedAt.toISOString() },
        }),
      },
    });
  }

  async markPaymentBounced(id: string, reason?: string): Promise<void> {
    const payment = await this.getById(id);
    if (!payment) throw new Error('Payment not found');
    if (payment.status !== 'posted' && payment.status !== 'cleared') throw new Error('Only posted or cleared payments can be marked bounced');
    if (!payment.postedEntryId) throw new Error('Posted payment has no journal entry to reverse');
    await AuthorizationService.requireAllPermissions([Permissions.ACCOUNTING_WRITE, Permissions.ACCOUNTING_POST]);

    // A bounced payment never happened: the money did not leave (or arrive),
    // so the invoice allocations AND the journal entry that recognised the
    // cash movement must both be unwound. Leaving the entry posted used to
    // desynchronise the GL from the AP/AR subledger permanently -- the invoice
    // was restored to payable while AP stayed debited and cash stayed credited.
    //
    // The reversal number is allocated OUTSIDE the transaction below
    // (documentNumberService runs its own transaction).
    const reversalDate = new Date();
    const reversalNumber = await documentNumberService.next('JE');

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.PAYMENTS, id);
        const snap = await ctx.get(ref);
        const data = snap.data() as Payment | undefined;
        if (!data || (data.status !== 'posted' && data.status !== 'cleared')) throw new Error('Only posted or cleared payments can be marked bounced');

        // READ phase: every allocation invoice BEFORE the journal reversal
        // (which itself performs transaction reads before its writes).
        const invCollection = data.direction === 'payable' ? COLLECTIONS.SUPPLIER_INVOICES : COLLECTIONS.CUSTOMER_INVOICES;
        const invReads = await Promise.all(
          data.allocations.map(async (alloc) => {
            const invRef = ctx.docRef(invCollection, alloc.invoiceId);
            const invSnap = await ctx.get(invRef);
            return { invRef, invSnap, alloc };
          }),
        );
        // G10: per-invoice unwind snapshots (no new audited actions).
        const invoiceChanges: Record<string, { before: Record<string, unknown>; after: Record<string, unknown> }> = {};
        for (const { invRef, invSnap, alloc } of invReads) {
          // A vanished invoice used to be skipped silently, so the bounce
          // committed with the payment marked bounced while its allocation was
          // left applied to an invoice nobody could unwind.
          if (!invSnap.exists()) throw new Error('Invoice not found: ' + invRef.id);
          const inv = invSnap.data() as { paidAmount: number; total: number; balance: number; status: string };
          if (alloc.amountAllocated > inv.paidAmount + 0.005) {
            throw new Error(`Payment allocation exceeds invoice paid amount for ${invRef.id}`);
          }
        }

        // Reverse the payment's journal entry inside THIS transaction, so the
        // ledger and the subledger unwind together or not at all.
        const reversals = await journalService.reverseEntries(
          [{
            id: data.postedEntryId as string,
            reversalDate,
            reversalNumber,
            reason: reason?.trim() ? `Bounced payment: ${reason}` : 'Bounced payment',
          }],
          ctx,
        );

        // WRITE phase: recalculate each invoice's paid amount, balance, status.
        for (const { invRef, invSnap, alloc } of invReads) {
          const inv = invSnap.data() as { paidAmount: number; total: number; balance: number; status: string };
          const newPaidAmount = Math.max(0, inv.paidAmount - alloc.amountAllocated);
          const newBalance = inv.total - newPaidAmount;
          let newStatus: SupplierInvoiceStatus | CustomerInvoiceStatus;
          if (newBalance <= 0.005) newStatus = 'paid';
          else if (newPaidAmount > 0) newStatus = 'partially_paid';
          else newStatus = 'posted';
          const writtenBalance = Math.max(0, newBalance);
          invoiceChanges[invRef.id] = {
            before: { paidAmount: inv.paidAmount, balance: inv.balance, status: inv.status },
            after: { paidAmount: newPaidAmount, balance: writtenBalance, status: newStatus },
          };
          ctx.update(invRef, { paidAmount: newPaidAmount, balance: writtenBalance, status: newStatus, updatedAt: Timestamp.now() });
        }
        const bouncedAt = Timestamp.now();
        ctx.update(ref, {
          status: 'bounced',
          bouncedBy: ctx.userId,
          bouncedAt,
          ...(reason !== undefined ? { bounceReason: reason } : {}),
          updatedBy: ctx.userId,
          updatedAt: serverTimestamp(),
        });
        ctx.addAuditEntry('PAYMENT_BOUNCED', COLLECTIONS.PAYMENTS, id, {
          reason,
          reversalEntryId: reversals[0]?.id,
          before: { status: data.status },
          after: { status: 'bounced' },
          invoices: invoiceChanges,
        });
        return { prevStatus: data.status, invoiceChanges, reversalEntryId: reversals[0]?.id };
      },
      audit: {
        action: 'PAYMENT_BOUNCED',
        resource: COLLECTIONS.PAYMENTS,
        resourceId: id,
        metadata: (r) => ({
          reason,
          reversalEntryId: r.reversalEntryId,
          before: { status: r.prevStatus },
          after: { status: 'bounced' },
          invoices: r.invoiceChanges,
        }),
      },
    });
  }

  async reversePayment(
    id: string,
    reversalDate: Date,
    _userId: string,
    _userEmail: string,
    reason?: string
  ): Promise<Payment> {
    const payment = await this.getById(id);
    if (!payment) throw new Error('Payment not found');
    if (payment.status !== 'posted') {
      throw new Error('Only posted payments can be reversed');
    }
    await AuthorizationService.requireAllPermissions([Permissions.ACCOUNTING_WRITE, Permissions.ACCOUNTING_POST]);

    // The reversal number is allocated OUTSIDE the business transaction below:
    // documentNumberService.next runs its own runTransaction, so allocating it
    // while this transaction is open would nest two transactions, stall the
    // outer one and abort it on deadline with nothing committed. reverseEntry
    // used to do exactly that internally, which made every payment reversal
    // fail; reverseEntries is the in-transaction entry point that takes the
    // pre-fetched number. It also re-checks ACCOUNTING_POST and the open
    // period, preserving the validation this method used to get from
    // reverseEntry.
    const reversalNumber = await documentNumberService.next('JE');

    await runBusinessTransaction({
      operation: async (ctx) => {
        // Re-read the payment inside the transaction so a concurrently-reversed
        // payment is caught within the same atomic unit.
        const paymentRef = ctx.docRef(COLLECTIONS.PAYMENTS, id);
        const paymentSnap = await ctx.get(paymentRef);
        const freshPayment = paymentSnap.data() as Payment | undefined;
        if (!freshPayment) throw new Error('Payment not found');
        if (freshPayment.status !== 'posted') {
          throw new Error('Only posted payments can be reversed');
        }

        // READ phase: all allocation invoice docs BEFORE the journal reversal
        // (which itself performs transaction reads before its writes).
        if (!freshPayment.postedEntryId) {
          throw new Error('Posted payment has no journal entry to reverse');
        }
        const invCollection = freshPayment.direction === 'payable' ? COLLECTIONS.SUPPLIER_INVOICES : COLLECTIONS.CUSTOMER_INVOICES;
        const invReads = await Promise.all(
          freshPayment.allocations.map(async (alloc) => {
            const invRef = ctx.docRef(invCollection, alloc.invoiceId);
            const invSnap = await ctx.get(invRef);
            return { invRef, invSnap, alloc };
          }),
        );
        for (const { invRef, invSnap, alloc } of invReads) {
          if (!invSnap.exists()) throw new Error('Invoice not found: ' + invRef.id);
          const inv = invSnap.data() as { paidAmount: number };
          if (alloc.amountAllocated > inv.paidAmount) {
            throw new Error(`Payment allocation exceeds invoice paid amount for ${invRef.id}`);
          }
        }

        // Reverse the journal entry for this payment (its own read phase then
        // its writes). Runs inside THIS transaction via ctx so a failure
        // anywhere rolls back the reversal too.
        await journalService.reverseEntries(
          [{ id: freshPayment.postedEntryId, reversalDate, reversalNumber, reason }],
          ctx,
        );

        // WRITE phase: recalculate each invoice's paid amount, balance, status.
        // G10: per-invoice unwind snapshots (no new audited actions).
        const invoiceChanges: Record<string, { before: Record<string, unknown>; after: Record<string, unknown> }> = {};
        for (const { invRef, invSnap, alloc } of invReads) {
          const inv = invSnap.data() as { paidAmount: number; total: number; balance: number; status: string };
          const newPaidAmount = inv.paidAmount - alloc.amountAllocated;
          const newBalance = inv.total - newPaidAmount;
          let newStatus: SupplierInvoiceStatus | CustomerInvoiceStatus;
          if (newBalance <= 0.005) {
            newStatus = 'paid';
          } else if (newPaidAmount > 0) {
            newStatus = 'partially_paid';
          } else {
            newStatus = 'posted';
          }

          const writtenBalance = Math.max(0, newBalance);
          invoiceChanges[invRef.id] = {
            before: { paidAmount: inv.paidAmount, balance: inv.balance, status: inv.status },
            after: { paidAmount: newPaidAmount, balance: writtenBalance, status: newStatus },
          };
          ctx.update(invRef, {
            paidAmount: newPaidAmount,
            balance: writtenBalance,
            status: newStatus,
            updatedAt: Timestamp.now(),
          });
        }

        // Mark the payment as reversed inside the same transaction.
        ctx.update(paymentRef, {
          status: 'reversed' as PaymentStatus,
          reversedBy: ctx.userId,
          reversedAt: Timestamp.now(),
          ...(reason !== undefined ? { reversalReason: reason } : {}),
          updatedBy: ctx.userId,
          updatedAt: Timestamp.now(),
        });

        ctx.addAuditEntry('PAYMENT_REVERSED', COLLECTIONS.PAYMENTS, id, {
          paymentNumber: payment.paymentNumber,
          amount: payment.amount,
          allocations: freshPayment.allocations.length,
          reason,
          before: { status: freshPayment.status },
          after: { status: 'reversed' as PaymentStatus },
          invoices: invoiceChanges,
        });

        return { ...freshPayment, status: 'reversed' as PaymentStatus, prevStatus: freshPayment.status, invoiceChanges };
      },
      audit: {
        action: 'PAYMENT_REVERSED',
        resource: COLLECTIONS.PAYMENTS,
        resourceId: id,
        metadata: (r) => ({
          paymentNumber: payment.paymentNumber,
          amount: payment.amount,
          reason,
          before: { status: r.prevStatus },
          after: { status: 'reversed' as PaymentStatus },
          invoices: r.invoiceChanges,
        }),
      },
    });

    const updatedPayment = await this.getById(id);
    if (!updatedPayment) throw new Error('Payment not found after update');
    return { ...payment, ...updatedPayment, status: 'reversed' as PaymentStatus };
  }

  /**
   * An invoice may only be settled once it has been RECOGNIZED on the ledger.
   *
   * `posted` is the point at which the invoice's journal entry exists; a
   * `draft` (or, on the AP side, `matched`) invoice has no receivable/payable
   * in the general ledger and has not passed `postInvoice`'s gates -- notably
   * the credit-limit check, which only ever runs there and can never run again
   * once the status has moved off `draft`.
   *
   * The allocation paths used to reject only `cancelled`, so paying a draft
   * invoice succeeded and its inline write set the status to
   * `partially_paid`/`paid`. From that point the invoice counted towards
   * `getArAging`, `getCustomerExposure` and AR aging reports as a real
   * receivable, while `postInvoice` was permanently unreachable -- cash
   * recognised against a document the ledger never carried. `paid` is accepted
   * because a residual sub-tolerance balance is settled by the existing
   * balance check; anything else is refused with the reason.
   */
  private static assertInvoiceSettleable(
    status: string,
    invoiceNumber: string | undefined,
  ): void {
    if (status === 'posted' || status === 'partially_paid' || status === 'paid') return;
    const label = invoiceNumber ? `Invoice ${invoiceNumber}` : 'Invoice';
    if (status === 'cancelled') {
      throw new Error('Cannot apply payment to cancelled invoice');
    }
    if (status === 'draft') {
      throw new Error(
        `Cannot apply payment to ${label} while it is still a draft. Post the invoice first.`,
      );
    }
    if (status === 'matched') {
      throw new Error(
        `Cannot apply payment to ${label} while it is only matched. Post the invoice first.`,
      );
    }
    throw new Error(
      `Cannot apply payment to ${label} in status '${status}'. Only a posted invoice can be settled.`,
    );
  }

  private static assertAllocationsValid(
    allocations: Payment['allocations'],
    amount: number,
  ): void {
    let totalAllocated = 0;
    for (const alloc of allocations) {
      if (!(alloc.amountAllocated > 0)) {
        throw new Error(
          `Allocation amount for invoice ${alloc.invoiceId} must be greater than zero`,
        );
      }
      totalAllocated += alloc.amountAllocated;
    }
    if (totalAllocated > amount + 0.005) {
      throw new Error(
        `Total allocated amount (${totalAllocated}) exceeds payment amount (${amount})`,
      );
    }
  }

  private static invoiceAvailableBalance(inv: { total: number; paidAmount: number; balance: number }): number {
    if (typeof inv.balance === 'number' && Number.isFinite(inv.balance)) {
      return inv.balance;
    }
    return (inv.total ?? 0) - (inv.paidAmount ?? 0);
  }
}

export const paymentService = PaymentService.getInstance();
