import { where, Timestamp, doc, serverTimestamp, type QueryConstraint } from 'firebase/firestore';
import { BaseEntityService } from './BaseEntityService';
import { BaseService } from './BaseService';
import { AuditService } from './AuditService';
import { AuthorizationService } from './AuthorizationService';
import { runBusinessBatch, runBusinessTransaction } from './TransactionContext';
import { documentNumberService } from './DocumentNumberService';
import { journalService } from './JournalService';
import { COLLECTIONS } from '../constants/collections';
import type {
  CustomerInvoice,
  CustomerInvoiceLine,
  CustomerInvoiceStatus,
  CustomerInvoiceListParams,
  ArAgingBucket,
  ArAgingBucketKey,
  ArAgingDetailRow,
  CustomerCreditReservation,
  CustomerCreditReservationEntry,
} from '../types/firebase/customer_invoices';
import type { DunningNotice, DunningNoticeCreate, DunningChannel } from '../types/firebase/dunning_notices';import type { Customer } from '../types/firebase/customers';
import type { SalesOrder } from '../types/firebase/sales_orders';
import type { Delivery } from '../types/firebase/deliveries';
import { Permissions } from '../constants/permissions';
import { accountingSettingsService, accountingService } from './AccountingService';
import { accountingEventHandler } from './AccountingEventHandler';
import { accountBalanceService } from './AccountBalanceService';
import { fiscalPeriodService } from './FiscalPeriodService';
import { resolvePostingAccounts } from './postingAccounts';
import { assertDocumentCurrency, resolveConfiguredBaseCurrency } from '../lib/currency';
import { assertNotInFuture, assertOnOrAfter, assertDateWindowSelfConsistent, tryToMillis } from './dateCompatibility';
import type { JournalLine, JournalEntryStatus } from '../types/firebase/journal_entries';

const CREDIT_RESERVATION_TTL_MS = 5 * 60 * 1000;

/**
 * How many invoice ids go into one `in` clause when pulling their dunning
 * notices. 30 matches the chunk size the commitment and scorecard services
 * already use for the same reason.
 */
const DUNNING_IN_CHUNK = 30;

type CustomerExposure = {
  limit: number | null;
  arOpen: number;
  ordersOpen: number;
  total: number;
};

function roundCredit(value: number): number {
  return Math.round(value * 100) / 100;
}

function creditLimitError(exposure: CustomerExposure, reservedAmount: number, additional: number): Error {
  const effectiveExposure = roundCredit(exposure.total + reservedAmount);
  return new Error(
    `Credit limit exceeded for customer: exposure ${effectiveExposure} + ${roundCredit(additional)} exceeds limit ${exposure.limit} (AR open ${exposure.arOpen}, orders open ${exposure.ordersOpen})`,
  );
}

export class CustomerInvoiceService extends BaseEntityService<CustomerInvoice> {
  private static instance: CustomerInvoiceService;

  private constructor() {
    super(COLLECTIONS.CUSTOMER_INVOICES);
  }

  static getInstance(): CustomerInvoiceService {
    if (!CustomerInvoiceService.instance) {
      CustomerInvoiceService.instance = new CustomerInvoiceService();
    }
    return CustomerInvoiceService.instance;
  }

  private activeCreditReservations(data: unknown, now: number): Record<string, CustomerCreditReservationEntry> {
    const ledger = data as { reservations?: unknown; lastExposureAt?: unknown } | undefined;
    const value = ledger?.reservations;
    if (value == null) return {};
    if (typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('Customer credit reservation ledger is invalid; retry the operation');
    }

    const active: Record<string, CustomerCreditReservationEntry> = {};
    for (const [key, rawEntry] of Object.entries(value)) {
      if (!rawEntry || typeof rawEntry !== 'object' || Array.isArray(rawEntry)) {
        throw new Error('Customer credit reservation ledger is invalid; retry the operation');
      }
      const entry = rawEntry as { amount?: unknown; expiresAt?: unknown };
      if (
        typeof entry.amount !== 'number'
        || !Number.isFinite(entry.amount)
        || entry.amount < 0
        || typeof entry.expiresAt !== 'number'
        || !Number.isFinite(entry.expiresAt)
      ) {
        throw new Error('Customer credit reservation ledger is invalid; retry the operation');
      }
      if (entry.expiresAt > now) {
        active[key] = { amount: roundCredit(entry.amount), expiresAt: entry.expiresAt };
      }
    }
    return active;
  }

  private activeCreditReservationAmount(entries: Record<string, CustomerCreditReservationEntry>): number {
    return roundCredit(Object.values(entries).reduce((sum, entry) => sum + entry.amount, 0));
  }

  private creditReservationPayload(
    limit: number,
    reservations: Record<string, CustomerCreditReservationEntry>,
    lastExposureAt: number,
  ): Record<string, unknown> {
    return {
      limit,
      reservedAmount: this.activeCreditReservationAmount(reservations),
      reservations,
      lastExposureAt,
      updatedAt: serverTimestamp(),
    };
  }

  async reserveCustomerCredit(
    customerId: string,
    additional: number,
    opts: { excludeOrderId?: string; overrideReason?: string; reservationKey: string },
  ): Promise<{ customerId: string; reservationKey: string; amount: number; expiresAt: number } | null> {
    await AuthorizationService.requirePermission(Permissions.SALES_APPROVE);
    const preflightAt = Date.now();
    const exposure = await this.assertWithinCreditLimit(customerId, additional, {
      excludeOrderId: opts.excludeOrderId,
      overrideReason: opts.overrideReason,
    });
    if (exposure.limit == null) return null;
    // A credit decision (reservation, and the override that bypasses the limit)
    // is an approval-level action - but only when there IS a limit. Requiring it
    // up front made creating a delivery impossible for a sales:write user even
    // for a customer with no credit limit, where no decision is made at all.
    await AuthorizationService.requirePermission(Permissions.SALES_APPROVE);

    return runBusinessTransaction({
      operation: async (ctx) => {
        const customerRef = ctx.docRef(COLLECTIONS.CUSTOMERS, customerId);
        const ledgerRef = ctx.docRef(COLLECTIONS.CUSTOMER_CREDIT_RESERVATIONS, customerId);
        const [customerSnap, ledgerSnap] = await Promise.all([ctx.get(customerRef), ctx.get(ledgerRef)]);
        const customer = customerSnap.data() as Customer | undefined;
        if (!customer) throw new Error('Customer not found');
        const limit = typeof customer.creditLimit === 'number' ? customer.creditLimit : null;
        if (limit == null) return null;

        const ledger = ledgerSnap.data() as CustomerCreditReservation | undefined;
        if (ledger && typeof ledger.lastExposureAt === 'number' && ledger.lastExposureAt > preflightAt) {
          throw new Error('Credit exposure changed while the operation was being prepared; retry the operation');
        }
        const active = this.activeCreditReservations(ledger, Date.now());
        if (active[opts.reservationKey]) {
          throw new Error('Credit reservation already active for this operation; retry after it completes');
        }
        const reservedAmount = this.activeCreditReservationAmount(active);
        if (!opts.overrideReason?.trim() && exposure.total + reservedAmount + additional > limit + 0.005) {
          throw creditLimitError({ ...exposure, limit }, reservedAmount, additional);
        }

        const now = Date.now();
        const reservations = {
          ...active,
          [opts.reservationKey]: { amount: roundCredit(additional), expiresAt: now + CREDIT_RESERVATION_TTL_MS },
        };
        const payload = this.creditReservationPayload(limit, reservations, now);
        if (ledgerSnap.exists()) {
          ctx.update(ledgerRef, payload);
        } else {
          ctx.set(ledgerRef, { id: customerId, customerId, ...payload, createdAt: serverTimestamp(), createdBy: ctx.userId, deletedAt: null });
        }
        return {
          customerId,
          reservationKey: opts.reservationKey,
          amount: roundCredit(additional),
          expiresAt: now + CREDIT_RESERVATION_TTL_MS,
        };
      },
    });
  }

  async releaseCustomerCreditReservation(customerId: string, reservationKey: string): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.SALES_APPROVE);
    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.CUSTOMER_CREDIT_RESERVATIONS, customerId);
        const snap = await ctx.get(ref);
        if (!snap.exists()) return;
        const ledger = snap.data() as CustomerCreditReservation | undefined;
        if (!ledger) return;
        const active = this.activeCreditReservations(ledger, Date.now());
        if (!active[reservationKey]) return;
        delete active[reservationKey];
        ctx.update(ref, {
          reservedAmount: this.activeCreditReservationAmount(active),
          reservations: active,
          lastExposureAt: Date.now(),
          updatedAt: serverTimestamp(),
        });
      },
    });
  }

  /** List invoices with pagination and filters. */
  async listInvoices(params: CustomerInvoiceListParams = {}): Promise<{
    data: CustomerInvoice[];
    hasMore: boolean;
    nextCursor?: unknown;
  }> {
    const constraints: QueryConstraint[] = [];
    if (params.status) {
      constraints.push(where('status', '==', params.status));
    }
    if (params.customerId) {
      constraints.push(where('customerId', '==', params.customerId));
    }
    if (params.deliveryId) {
      constraints.push(where('deliveryId', '==', params.deliveryId));
    }
    if (params.salesOrderId) {
      constraints.push(where('salesOrderId', '==', params.salesOrderId));
    }
    if (params.dateFrom || params.dateTo) {
      if (params.dateFrom) {
        constraints.push(where('invoiceDate', '>=', Timestamp.fromDate(params.dateFrom)));
      }
      if (params.dateTo) {
        constraints.push(where('invoiceDate', '<=', Timestamp.fromDate(params.dateTo)));
      }
    }
    if (params.search) {
      constraints.push(
        where('invoiceNumber', '>=', params.search),
        where('invoiceNumber', '<=', params.search + '\uf8ff'),
      );
    }
    return this.queryPaginated({
      constraints,
      orderByField: 'invoiceDate',
      orderDirection: 'desc',
      limitCount: params.pageSize ?? 20,
      cursor: params.cursor,
    });
  }

  /** Get invoices by customer. */
  async getInvoicesByCustomer(customerId: string): Promise<CustomerInvoice[]> {
    return this.query({
      constraints: [where('customerId', '==', customerId)],
      orderByField: 'invoiceDate',
      orderDirection: 'desc',
    });
  }

  /** Get invoices by delivery. */
  async getInvoicesByDelivery(deliveryId: string): Promise<CustomerInvoice[]> {
    return this.query({
      constraints: [where('deliveryId', '==', deliveryId)],
      orderByField: 'invoiceDate',
      orderDirection: 'desc',
    });
  }

  /** Create a draft customer invoice. */
  /**
   * Bare-create bypass guard.
   *
   * $(System.Collections.Hashtable.ent) has domain invariants that ONLY `createInvoice()` enforces, because
   * it validates the delivery link and REJECTS a second invoice for the same delivery. BaseService.create() is a plain ddDoc with no such check, so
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
    _data: Partial<CustomerInvoice> & Record<string, unknown>,
  ): Promise<CustomerInvoice> {
    throw new Error(
      'CustomerInvoiceService.create() is disabled: it bypasses createInvoice() and the invariants it enforces. ' +
        'Call createInvoice() instead.',
    );
  }
  async createInvoice(
    data: {
      customerId: string;
      invoiceDate: Date;
      dueDate: Date;
      currency?: string;
      exchangeRate?: number;
      paymentTerms?: string;
      deliveryId?: string;
      salesOrderId?: string;
      lines: Omit<CustomerInvoiceLine, 'id'>[];
      notes?: string;
    },
    _userId: string,
    _userEmail: string,
  ): Promise<CustomerInvoice> {
    void _userId;
    void _userEmail;
    await AuthorizationService.requirePermission(Permissions.SALES_WRITE);

    // Read LENIENTLY, assert later. An unconfigured company currency must not
    // mask this invoice's own validation errors ("delivery not found" is the
    // actionable one); `assertDocumentCurrency` performs the hard refusal just
    // before the single write.
    //
    // The previous `data.currency ?? 'SAR'` invented a currency for the whole AR
    // side, and the create form declared the literal 'SAR' — so every customer
    // invoice raised through the UI was labelled FOREIGN against an EGP ledger.
    const baseCurrency = resolveConfiguredBaseCurrency(await accountingSettingsService.getSettings()) ?? '';

    const invoiceNumber = await documentNumberService.next('CIN');

    if (data.deliveryId) {
      const existing = await this.getInvoicesByDelivery(data.deliveryId);
      if (existing.some((inv) => inv.status !== 'cancelled')) {
        throw new Error('Delivery already invoiced');
      }
    }

    return runBusinessTransaction({
      operation: async (ctx) => {
        let deliveryData: Delivery | undefined;
        let salesOrderData: SalesOrder | undefined;
        let deliverySalesOrder: SalesOrder | undefined;

        if (data.deliveryId) {
          const deliveryRef = ctx.docRef(COLLECTIONS.DELIVERIES, data.deliveryId);
          const deliverySnap = await ctx.get(deliveryRef);
          if (!deliverySnap.exists()) throw new Error('Referenced Delivery not found');

          deliveryData = deliverySnap.data() as Delivery;
          if (deliveryData.status !== 'completed') {
            throw new Error('Customer invoice requires a completed delivery');
          }
          if (deliveryData.customerId !== data.customerId) {
            throw new Error('Delivery customer does not match invoice customer');
          }
          if (data.salesOrderId && deliveryData.salesOrderId !== data.salesOrderId) {
            throw new Error('Sales order does not match delivery');
          }
        }

        if (data.salesOrderId) {
          const soRef = ctx.docRef(COLLECTIONS.SALES_ORDERS, data.salesOrderId);
          const soSnap = await ctx.get(soRef);
          if (!soSnap.exists()) throw new Error('Referenced Sales Order not found');
          salesOrderData = soSnap.data() as SalesOrder;
          if (salesOrderData.customerId !== data.customerId) {
            throw new Error('Sales order customer does not match invoice customer');
          }
        }

        const customerRef = ctx.docRef(COLLECTIONS.CUSTOMERS, data.customerId);
        const customerSnap = await ctx.get(customerRef);
        if (!customerSnap.exists()) throw new Error('Customer not found');
        const customer = customerSnap.data() as Customer;

        const deliveryNumber = deliveryData?.deliveryNumber;
        const salesOrderNumber = salesOrderData?.soNumber;
        let inheritedCostCenterId: string | undefined = (data as { costCenterId?: string }).costCenterId;
        if (deliveryData) {
          const invoiceTax = data.lines.reduce((s, l) => s + (l.taxAmount ?? 0), 0);
          const deliveryTax = deliveryData.taxTotal ?? 0;
          if (Math.abs(invoiceTax - deliveryTax) > 0.005) {
            throw new Error(
              `Invoice tax ${invoiceTax} does not match delivery VAT ${deliveryTax} (delivery ${deliveryData.deliveryNumber})`,
            );
          }
          if (!inheritedCostCenterId && deliveryData.salesOrderId && !salesOrderData) {
            const soRef = ctx.docRef(COLLECTIONS.SALES_ORDERS, deliveryData.salesOrderId);
            const soSnap = await ctx.get(soRef);
            if (soSnap.exists()) deliverySalesOrder = soSnap.data() as SalesOrder;
          }
        }
        if (deliverySalesOrder && !inheritedCostCenterId) {
          inheritedCostCenterId = deliverySalesOrder.costCenterId;
        }
        if (salesOrderData && !inheritedCostCenterId) {
          inheritedCostCenterId = salesOrderData.costCenterId;
        }

        const ref = doc(ctx.collectionRef(COLLECTIONS.CUSTOMER_INVOICES));

        // The line total is DERIVED, never trusted from the caller: the form
        // used to be the only thing computing `quantity × unitPrice`, so any
        // other caller (or a tampered payload) could bill an arbitrary amount
        // for a line. Mirrors the supplier path, which reprices its lines.
        const linesWithId: CustomerInvoiceLine[] = data.lines.map((l, idx) => {
          if (!l.productId) throw new Error(`Line ${idx + 1}: product is required`);
          if (!(l.quantity > 0)) throw new Error(`Line ${idx + 1}: quantity must be greater than zero`);
          if (!Number.isFinite(l.unitPrice) || l.unitPrice < 0) {
            throw new Error(`Line ${idx + 1}: unit price must be a non-negative number`);
          }
          return {
            ...l,
            id: `line-${idx + 1}`,
            totalPrice: Math.round(l.quantity * l.unitPrice * 100) / 100,
          };
        });

        const subtotal = linesWithId.reduce((sum, l) => sum + l.totalPrice, 0);
        const discountTotal = linesWithId.reduce((sum, l) => sum + (l.discountAmount ?? 0), 0);
        const taxTotal = linesWithId.reduce((sum, l) => sum + (l.taxAmount ?? 0), 0);
        const total = subtotal - discountTotal + taxTotal;

        // Currency is judged here, immediately before the single write, so the
        // refusal costs nothing and cannot pre-empt a more specific validation.
        const { currency, exchangeRate } = assertDocumentCurrency(
          data.currency,
          data.exchangeRate,
          baseCurrency,
        );

        assertNotInFuture(data.invoiceDate, 'Invoice date');
        // A due date is ALLOWED to be in the future — credit terms (net-30) are
        // future-dated by definition. Only its order against the invoice date
        // matters, which assertOnOrAfter below enforces.
        assertOnOrAfter(data.dueDate, data.invoiceDate, 'Due date', 'Invoice date');
        assertDateWindowSelfConsistent(data.invoiceDate, data.dueDate, 'Invoice date', 'Due date');

        const docData = {
          invoiceNumber,
          customerId: data.customerId,
          customerName: customer.name,
          customerTaxId: customer.taxId,
          invoiceDate: Timestamp.fromDate(data.invoiceDate),
          dueDate: Timestamp.fromDate(data.dueDate),
          currency,
          exchangeRate,
          paymentTerms: data.paymentTerms,
          deliveryId: data.deliveryId,
          deliveryNumber,
          salesOrderId: data.salesOrderId,
          salesOrderNumber,
          lines: linesWithId,
          costCenterId: inheritedCostCenterId,
          subtotal,
          discountTotal,
          taxTotal,
          total,
          paidAmount: 0,
          balance: total,
          status: 'draft' as CustomerInvoiceStatus,
          notes: data.notes,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
          deletedAt: undefined,
        };

        ctx.set(ref, docData);
        return { id: ref.id, ...docData } as CustomerInvoice;
      },
      audit: {
        action: 'CUSTOMER_INVOICE_CREATED',
        resource: COLLECTIONS.CUSTOMER_INVOICES,
        resourceId: (r) => r.id,
        // See the note in `InvoiceService.createInvoice`: re-summing `totalPrice`
        // yields the net subtotal, not the document's `total`
        // (subtotal - discount + tax), so the audit row could not be reconciled
        // to the invoice it records.
        metadata: (r) => ({
          invoiceNumber,
          customerId: data.customerId,
          total: (r as unknown as CustomerInvoice).total,
        }),
      },
    });
  }

  /** Update a draft customer invoice. */
  async updateInvoice(
    id: string,
    data: {
      invoiceDate?: Date;
      dueDate?: Date;
      currency?: string;
      exchangeRate?: number;
      paymentTerms?: string;
      deliveryId?: string;
      salesOrderId?: string;
      lines?: Omit<CustomerInvoiceLine, 'id'>[];
      notes?: string;
    },
    userId: string,
    userEmail: string,
  ): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.SALES_WRITE);

    const existing = await this.getById(id);
    if (!existing) throw new Error('Invoice not found');
    if (existing.status !== 'draft') throw new Error('Only draft invoices can be updated');

    const linesWithId: CustomerInvoiceLine[] = (data.lines ?? existing.lines).map((l, idx) => {
      // Same structural rules and the same DERIVED total as `createInvoice`:
      // the update path used to trust the caller's `totalPrice`, so an edited
      // draft could carry line totals that disagree with quantity x price.
      if (!l.productId) throw new Error(`Line ${idx + 1}: product is required`);
      if (!(l.quantity > 0)) throw new Error(`Line ${idx + 1}: quantity must be greater than zero`);
      if (!Number.isFinite(l.unitPrice) || l.unitPrice < 0) {
        throw new Error(`Line ${idx + 1}: unit price must be a non-negative number`);
      }
      return {
        ...l,
        id: `line-${idx + 1}`,
        totalPrice: Math.round(l.quantity * l.unitPrice * 100) / 100,
      };
    });

    const subtotal = linesWithId.reduce((sum, l) => sum + l.totalPrice, 0);
    const discountTotal = linesWithId.reduce((sum, l) => sum + (l.discountAmount ?? 0), 0);
    const taxTotal = linesWithId.reduce((sum, l) => sum + (l.taxAmount ?? 0), 0);
    const total = subtotal - discountTotal + taxTotal;

    const payload: Record<string, unknown> = {
      lines: linesWithId,
      subtotal,
      discountTotal,
      taxTotal,
      total,
      balance: total - existing.paidAmount,
      updatedAt: Timestamp.now(),
    };

    const newInvoiceDate = data.invoiceDate ?? existing.invoiceDate.toDate();
    const newDueDate = data.dueDate ?? existing.dueDate.toDate();
    assertNotInFuture(newInvoiceDate, 'Invoice date');
    // Future due dates are legitimate (credit terms); only due >= invoice is required.
    assertOnOrAfter(newDueDate, newInvoiceDate, 'Due date', 'Invoice date');
    assertDateWindowSelfConsistent(newInvoiceDate, newDueDate, 'Invoice date', 'Due date');

    if (data.invoiceDate) payload.invoiceDate = Timestamp.fromDate(data.invoiceDate);
    if (data.dueDate) payload.dueDate = Timestamp.fromDate(data.dueDate);
    if (data.currency !== undefined || data.exchangeRate !== undefined) {
      // Currency and rate are validated as a PAIR, exactly as on create: an edit
      // could otherwise retag the invoice as foreign while keeping a base-currency
      // rate (or leave a foreign invoice with no rate at all).
      const baseCurrency = resolveConfiguredBaseCurrency(await accountingSettingsService.getSettings()) ?? '';
      const { currency, exchangeRate } = assertDocumentCurrency(
        data.currency?.trim() || existing.currency,
        data.exchangeRate ?? existing.exchangeRate,
        baseCurrency,
      );
      payload.currency = currency;
      payload.exchangeRate = exchangeRate;
    }
    if (data.paymentTerms) payload.paymentTerms = data.paymentTerms;
    if (data.deliveryId) payload.deliveryId = data.deliveryId;
    if (data.salesOrderId) payload.salesOrderId = data.salesOrderId;
    if (data.notes !== undefined) payload.notes = data.notes;

    await this.updateWithAudit(id, payload, userId, userEmail);
  }

  /**
   * Post a draft invoice.
   *
   * Two shapes, both ATOMIC:
   *  - a DELIVERY-linked invoice reuses the delivery's already-posted journal
   *    entry, and only links it;
   *  - a delivery-LESS invoice posts its own `CUSTOMER_INVOICE` entry
   *    (Dr AR / Cr Revenue / Cr VAT output) in the SAME transaction as its
   *    status change.
   *
   * The status update used to be a separate write after `emit` had already
   * created AND posted the entry. If that last write failed (or two callers
   * posted concurrently), the invoice stayed `draft` while the revenue entry was
   * in the ledger, and a retry posted a SECOND one. Keeping the entry and the
   * status in one transaction makes the pair all-or-nothing, and the
   * in-transaction status re-read makes a duplicate post impossible.
   */
  async postInvoice(
    id: string,
    userId: string,
    userEmail: string,
    opts: { creditOverrideReason?: string } = {},
  ): Promise<CustomerInvoice> {
    const invoice = await this.getById(id);
    if (!invoice) throw new Error('Invoice not found');
    if (invoice.status !== 'draft') throw new Error('Only draft invoices can be posted');

    await AuthorizationService.requireAllPermissions([Permissions.ACCOUNTING_WRITE, Permissions.ACCOUNTING_POST]);

    // Credit-limit gate: posting recognizes the AR balance. It reads invoices
    // and orders with queries, so it cannot run inside the transaction below.
    const creditOverrideReason = opts.creditOverrideReason?.trim() || undefined;
    await this.assertWithinCreditLimit(invoice.customerId, invoice.balance, {
      overrideReason: creditOverrideReason,
    });

    // Find the linked delivery's journal entry.
    let linkedEntryId = invoice.postedEntryId;
    if (!linkedEntryId && invoice.deliveryId) {
      const deliveryEntries = await journalService.getEntriesBySource(invoice.deliveryId);
      const postedDeliveryEntry = deliveryEntries.find((e) => e.status === 'posted' && e.sourceDocumentType === 'sales_delivery');
      if (postedDeliveryEntry) {
        linkedEntryId = postedDeliveryEntry.id;
      }
    }

    if (linkedEntryId) {
      // Delivery-linked: the revenue is already recognised by the delivery.
      // Re-read both documents in the transaction so a concurrent post cannot
      // double-link and the referenced entry is still posted at commit time.
      const entryId = linkedEntryId;
      const receivablesAccountId = (await accountingSettingsService.getSettings())?.defaultReceivablesAccountId;
      await runBusinessTransaction({
        operation: async (ctx) => {
          const ref = ctx.docRef(COLLECTIONS.CUSTOMER_INVOICES, id);
          const snap = await ctx.get(ref);
          const fresh = snap.data() as CustomerInvoice | undefined;
          if (!fresh) throw new Error('Invoice not found');
          if (fresh.status !== 'draft') throw new Error('Only draft invoices can be posted');
          const jeSnap = await ctx.get(ctx.docRef(COLLECTIONS.JOURNAL_ENTRIES, entryId));
          if (!jeSnap.exists()) throw new Error('Linked journal entry not found');
          const je = jeSnap.data() as {
            status?: string;
            entryNumber?: string;
            lines?: Array<{ accountId?: string; debit?: number; credit?: number }>;
          } | undefined;
          if (je?.status !== 'posted') throw new Error('Linked journal entry is not posted');

          // The delivery entry already recognised AR on the ledger, so this
          // invoice's receivable must agree with it. A draft invoice can be
          // edited (or created with arbitrary lines); posting a different total
          // would leave the GL AR and the AR subledger (aging, dunning, credit
          // limit all read `invoice.balance`) permanently disagreeing.
          if (receivablesAccountId) {
            const recognised = Math.round(
              (je.lines ?? [])
                .filter((line) => line.accountId === receivablesAccountId)
                .reduce((sum, line) => sum + (line.debit ?? 0) - (line.credit ?? 0), 0) * 100,
            ) / 100;
            if (Math.abs(recognised - fresh.total) > 0.005) {
              throw new Error(
                `Invoice total ${fresh.total} does not match the ${recognised} receivable recognised by delivery entry `
                + `${je.entryNumber ?? entryId}. Correct the invoice lines before posting.`,
              );
            }
          }

          const postedAt = Timestamp.now();
          ctx.update(ref, {
            status: 'posted' as CustomerInvoiceStatus,
            postedEntryId: entryId,
            postedBy: userId,
            postedAt,
            updatedAt: postedAt,
          });
          ctx.addAuditEntry('CUSTOMER_INVOICE_POSTED', COLLECTIONS.CUSTOMER_INVOICES, id, {
            invoiceNumber: fresh.invoiceNumber,
            postedEntryId: entryId,
            linked: true,
            before: { status: fresh.status },
            after: { status: 'posted' as CustomerInvoiceStatus, postedEntryId: entryId },
          });
        },
      });
    } else {
      // Delivery-less: post its own entry, atomically with the status change.
      // Two DIFFERENT conditions make `resolveEntry` return null and they must
      // not be conflated: auto-posting switched off is a deliberate business
      // state, while unconfigured AR/Revenue accounts are a misconfiguration.
      const settings = await accountingSettingsService.getSettings();
      if (!settings?.autoPostEnabled) {
        throw new Error(
          'Auto-posting is disabled. Enable it in Accounting Settings to recognise revenue and '
          + 'receivables for this invoice, or post the journal entry manually before marking it posted.',
        );
      }

      // The invoice date is the economic date of the sale: it drives both the
      // entry date and the fiscal-period check. `invoiceDate` is a Firestore
      // Timestamp at runtime, so it is parsed with `tryToMillis`.
      const invoiceDateMs = tryToMillis(invoice.invoiceDate);
      const entryDate = invoiceDateMs === null ? new Date() : new Date(invoiceDateMs);

      // Pre-fetch outside the transaction: the number counter runs its own
      // transaction, and the period check is a standalone query.
      const entryNumber = await documentNumberService.next('JE');
      const period = await fiscalPeriodService.requireOpenPeriod(entryDate);

      const resolved = await accountingEventHandler.resolveEntry({
        eventType: 'CUSTOMER_INVOICE',
        sourceDocumentId: id,
        sourceModule: 'sales',
        description: `فاتورة عميل ${invoice.invoiceNumber ?? ''}`,
        entryDate,
        data: {
          invoiceNumber: invoice.invoiceNumber,
          customerName: invoice.customerName,
          subtotal: invoice.subtotal,
          discountTotal: invoice.discountTotal,
          taxTotal: invoice.taxTotal,
          total: invoice.total,
          currency: invoice.currency,
          exchangeRate: invoice.exchangeRate,
        },
      });
      // Fail-loud: the invoice must stay `draft` rather than be marked posted
      // without a ledger entry.
      if (!resolved) {
        throw new Error(
          `Cannot post customer invoice ${invoice.invoiceNumber ?? id}: the accounts needed to recognise `
          + `revenue and receivables are not configured (receivables / revenue${
            invoice.taxTotal && invoice.taxTotal > 0.005 ? ' / VAT output' : ''
          }). Configure them in Accounting Settings, or link the invoice to a completed delivery.`,
        );
      }

      const lines: JournalLine[] = resolved.lines.map((l, idx) => ({ ...l, id: `line-${idx + 1}` }));
      const accountIds = [...new Set(lines.map((l) => l.accountId))];
      const accounts = await resolvePostingAccounts(
        accountIds,
        (accountId) => accountingService.getById(accountId),
        'customer invoice posting',
      );
      const totalDebit = lines.reduce((s, l) => s + l.debit, 0);
      const totalCredit = lines.reduce((s, l) => s + l.credit, 0);

      await runBusinessTransaction({
        operation: async (ctx) => {
          const ref = ctx.docRef(COLLECTIONS.CUSTOMER_INVOICES, id);
          const snap = await ctx.get(ref);
          const fresh = snap.data() as CustomerInvoice | undefined;
          if (!fresh) throw new Error('Invoice not found');
          // Concurrent posts both see `draft` outside; only the first commits.
          if (fresh.status !== 'draft') throw new Error('Only draft invoices can be posted');

          // Period race: re-validate before any write.
          await fiscalPeriodService.requireOpenPeriodInTxn(ctx, period, entryDate);

          // Reads all balance docs, then writes them.
          await accountBalanceService.upsertBalances(period.id, lines, accounts, ctx);

          const postedAt = Timestamp.now();
          const jeRef = doc(ctx.collectionRef(COLLECTIONS.JOURNAL_ENTRIES));
          ctx.set(jeRef, {
            entryNumber,
            entryDate: Timestamp.fromDate(entryDate),
            status: 'posted' as JournalEntryStatus,
            periodId: period.id,
            postedBy: ctx.userId,
            postedAt,
            sourceModule: 'sales',
            sourceDocumentId: id,
            sourceDocumentType: 'customer_invoice',
            description: `فاتورة عميل ${fresh.invoiceNumber ?? ''}`,
            currency: resolved.currency,
            ...(resolved.foreignCurrency
              ? { foreignCurrency: resolved.foreignCurrency, exchangeRate: resolved.exchangeRate }
              : {}),
            lines,
            totalDebit,
            totalCredit,
            createdAt: postedAt,
            updatedAt: postedAt,
            deletedAt: undefined,
          });

          ctx.update(ref, {
            status: 'posted' as CustomerInvoiceStatus,
            postedEntryId: jeRef.id,
            postedBy: userId,
            postedAt,
            updatedAt: postedAt,
          });
          ctx.addAuditEntry('CUSTOMER_INVOICE_POSTED', COLLECTIONS.CUSTOMER_INVOICES, id, {
            invoiceNumber: fresh.invoiceNumber,
            postedEntryId: jeRef.id,
            linked: false,
            before: { status: fresh.status },
            after: { status: 'posted' as CustomerInvoiceStatus, postedEntryId: jeRef.id },
          });
        },
      });
    }

    if (creditOverrideReason) {
      await AuditService.log({
        action: 'CREDIT_OVERRIDE',
        resource: COLLECTIONS.CUSTOMER_INVOICES,
        resourceId: id,
        userId,
        userEmail,
        details: {
          invoiceNumber: invoice.invoiceNumber,
          reason: creditOverrideReason,
          invoiceBalance: invoice.balance,
        },
      });
    }

    const updatedInvoice = await this.getById(id);
    if (!updatedInvoice) throw new Error('Invoice not found after update');
    return updatedInvoice;
  }

  /** Cancel an invoice (only draft). */
  async cancelInvoice(id: string, userId: string, userEmail: string, reason?: string): Promise<void> {
    const invoice = await this.getById(id);
    if (!invoice) throw new Error('Invoice not found');
    if (invoice.status === 'posted' || invoice.status === 'partially_paid' || invoice.status === 'paid') {
      throw new Error('Cannot cancel an invoice that has been posted or paid');
    }
    if (invoice.status === 'cancelled') throw new Error('Invoice is already cancelled');

    await AuthorizationService.requirePermission(Permissions.SALES_WRITE);

    // Status is re-checked inside the transaction: the pre-checks above can
    // race a concurrent post, which used to leave a cancelled invoice with a
    // posted journal entry.
    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.CUSTOMER_INVOICES, id);
        const snap = await ctx.get(ref);
        const fresh = snap.data() as CustomerInvoice | undefined;
        if (!fresh) throw new Error('Invoice not found');
        if (fresh.status === 'posted' || fresh.status === 'partially_paid' || fresh.status === 'paid') {
          throw new Error('Cannot cancel an invoice that has been posted or paid');
        }
        if (fresh.status === 'cancelled') throw new Error('Invoice is already cancelled');
        ctx.update(ref, {
          status: 'cancelled' as CustomerInvoiceStatus,
          ...(reason !== undefined ? { cancelReason: reason } : {}),
          cancelledBy: userId,
          cancelledAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
        });
      },
      audit: {
        action: 'update',
        resource: COLLECTIONS.CUSTOMER_INVOICES,
        resourceId: id,
        metadata: { status: 'cancelled', ...(reason !== undefined ? { cancelReason: reason } : {}) },
        userId,
        userEmail,
      },
    });
  }

  /** Get AR Aging report. */
  async getArAging(asOfDate: Date = new Date()): Promise<ArAgingBucket[]> {
    const allInvoices = await this.query({
      constraints: [where('status', 'in', ['posted', 'partially_paid'])],
      orderByField: 'invoiceDate',
      orderDirection: 'asc',
    });

    const customerBalances = new Map<string, ArAgingBucket>();

    for (const invoice of allInvoices) {
      if (invoice.balance <= 0.005) continue;

      let bucket = customerBalances.get(invoice.customerId);
      if (!bucket) {
        bucket = {
          customerId: invoice.customerId,
          customerName: invoice.customerName,
          customerCode: '',
          current: 0,
          days1_30: 0,
          days31_60: 0,
          days61_90: 0,
          days90_plus: 0,
          total: 0,
        };
        customerBalances.set(invoice.customerId, bucket);
      }

      const dueDate = invoice.dueDate.toDate();
      // Calendar days PAST DUE, floored: an invoice due today is `current`, not
      // one day overdue (ceil turned a same-day due date into bucket 1-30).
      const diffDays = Math.floor((asOfDate.getTime() - dueDate.getTime()) / (1000 * 60 * 60 * 24));

      if (diffDays <= 0) {
        bucket.current += invoice.balance;
      } else if (diffDays <= 30) {
        bucket.days1_30 += invoice.balance;
      } else if (diffDays <= 60) {
        bucket.days31_60 += invoice.balance;
      } else if (diffDays <= 90) {
        bucket.days61_90 += invoice.balance;
      } else {
        bucket.days90_plus += invoice.balance;
      }
      bucket.total += invoice.balance;
    }

    return Array.from(customerBalances.values()).sort((a, b) => b.total - a.total);
  }

  /**
   * AR Aging invoice-level detail (G05): every posted/partially_paid
   * invoice with an outstanding balance, ordered by due date, each tagged
   * with the exact bucket `getArAging` aggregates it into (same status
   * filter, same balance skip, same due-date banding) — so per-customer
   * and grand-total sums reconcile to the bucket totals by construction.
   * Read-only; aggregation logic untouched. Covers all buckets including
   * current (the dunning finder covers overdue only and collapses 61–90
   * with 90+ into one level, so it cannot reconcile to the five buckets).
   */
  async getArAgingDetail(asOfDate: Date = new Date()): Promise<ArAgingDetailRow[]> {
    const allInvoices = await this.query({
      constraints: [where('status', 'in', ['posted', 'partially_paid'])],
      orderByField: 'dueDate',
      orderDirection: 'asc',
    });

    const rows: ArAgingDetailRow[] = [];
    for (const invoice of allInvoices) {
      if (invoice.balance <= 0.005) continue;

      const dueDate = invoice.dueDate.toDate();
      const daysOverdue = Math.floor((asOfDate.getTime() - dueDate.getTime()) / (1000 * 60 * 60 * 24));
      const bucket: ArAgingBucketKey =
        daysOverdue <= 0 ? 'current'
        : daysOverdue <= 30 ? 'days1_30'
        : daysOverdue <= 60 ? 'days31_60'
        : daysOverdue <= 90 ? 'days61_90'
        : 'days90_plus';

      rows.push({
        invoiceId: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        customerId: invoice.customerId,
        customerName: invoice.customerName,
        dueDate,
        daysOverdue,
        balance: invoice.balance,
        currency: invoice.currency,
        bucket,
      });
    }
    return rows;
  }

  /**
   * Dunning candidates: overdue posted/partially_paid invoices with an
   * escalation level (1 = 1–30d, 2 = 31–60d, 3 = 61+d overdue).
   * Levels only; sending/tracking notices is a follow-up.
   */
  async getDunningCandidates(asOfDate: Date = new Date()): Promise<Array<{
    invoiceId: string;
    invoiceNumber: string;
    customerId: string;
    customerName: string;
    dueDate: Date;
    daysOverdue: number;
    balance: number;
    currency: string;
    level: 1 | 2 | 3;
    noticesSent: number;
    lastNoticeAt?: Date;
  }>> {
    // Sequential, not Promise.all: the notices read is scoped to the invoice ids
    // the first read returns, so it cannot start until that read has finished.
    const allInvoices = await this.query({
      constraints: [where('status', 'in', ['posted', 'partially_paid'])],
      orderByField: 'dueDate',
      orderDirection: 'asc',
    });
    // Deliberately NOT `query({ constraints: [] })` on dunning_notices. The
    // notices only matter for the invoices this report is about, and the
    // collection grows by up to three rows per notice per overdue invoice,
    // forever — so reading it whole made an AR escalation report scale with the
    // company's history. It is now scoped to the candidate invoices and chunked,
    // reading 30 invoices' worth at a time.
    const allNotices = await this.readDunningNoticesFor(allInvoices.map((i) => i.id));
    const noticesByInvoice = new Map<string, DunningNotice[]>();
    for (const n of allNotices) {
      const list = noticesByInvoice.get(n.invoiceId) ?? [];
      list.push(n);
      noticesByInvoice.set(n.invoiceId, list);
    }
    const out: Array<{
      invoiceId: string; invoiceNumber: string; customerId: string; customerName: string;
      dueDate: Date; daysOverdue: number; balance: number; currency: string; level: 1 | 2 | 3;
      noticesSent: number; lastNoticeAt?: Date;
    }> = [];
    for (const inv of allInvoices) {
      if (inv.balance <= 0.005) continue;
      const due = inv.dueDate.toDate();
      const daysOverdue = Math.floor((asOfDate.getTime() - due.getTime()) / 86_400_000);
      if (daysOverdue <= 0) continue;
      const notices = (noticesByInvoice.get(inv.id) ?? []).sort(
        (a, b) => b.sentAt.toDate().getTime() - a.sentAt.toDate().getTime(),
      );
      out.push({
        invoiceId: inv.id,
        invoiceNumber: inv.invoiceNumber,
        customerId: inv.customerId,
        customerName: inv.customerName,
        dueDate: due,
        daysOverdue,
        balance: inv.balance,
        currency: inv.currency,
        level: daysOverdue <= 30 ? 1 : daysOverdue <= 60 ? 2 : 3,
        noticesSent: notices.length,
        lastNoticeAt: notices[0]?.sentAt.toDate(),
      });
    }
    return out;
  }

  /** Record that a dunning notice was sent for an overdue invoice. */
  async recordDunningNotice(data: DunningNoticeCreate): Promise<DunningNotice> {
    await AuthorizationService.requirePermission(Permissions.SALES_WRITE);
    if (!['email', 'letter', 'call', 'visit', 'other'].includes(data.channel)) {
      throw new Error('Invalid dunning channel');
    }
    const invoice = await this.getById(data.invoiceId);
    if (!invoice) throw new Error('Invoice not found');
    if (invoice.status === 'cancelled' || invoice.status === 'draft') {
      throw new Error('Cannot dun a cancelled or draft invoice');
    }
    if (invoice.balance <= 0.005) throw new Error('Invoice has no outstanding balance');
    const daysOverdue = Math.floor((Date.now() - invoice.dueDate.toDate().getTime()) / 86_400_000);
    if (daysOverdue <= 0) throw new Error('Invoice is not overdue yet');
    const level = (daysOverdue <= 30 ? 1 : daysOverdue <= 60 ? 2 : 3) as 1 | 2 | 3;

    const noticeNumber = await documentNumberService.next('DUN');
    return runBusinessBatch({
      operation: async (ctx) => {
        const ref = doc(ctx.collectionRef(COLLECTIONS.DUNNING_NOTICES));
        const docData = {
          noticeNumber,
          invoiceId: invoice.id,
          invoiceNumber: invoice.invoiceNumber,
          customerId: invoice.customerId,
          customerName: invoice.customerName,
          level,
          daysOverdue,
          balance: invoice.balance,
          currency: invoice.currency,
          channel: data.channel as DunningChannel,
          notes: data.notes,
          sentAt: Timestamp.now(),
          sentBy: ctx.userId,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
        };
        ctx.set(ref, docData);
        return { id: ref.id, ...docData } as DunningNotice;
      },
      audit: {
        action: 'DUNNING_NOTICE_SENT',
        resource: COLLECTIONS.DUNNING_NOTICES,
        resourceId: (r) => r.id,
        metadata: { noticeNumber, invoiceId: invoice.id, level, channel: data.channel },
      },
    });
  }

  /** Notice history for one invoice, newest first. */
  async getDunningNotices(invoiceId: string): Promise<DunningNotice[]> {
    const notices = new BaseEntityService<DunningNotice>(COLLECTIONS.DUNNING_NOTICES);
    return notices.query({
      constraints: [where('invoiceId', '==', invoiceId)],
      orderByField: 'sentAt',
      orderDirection: 'desc',
    });
  }

  /**
   * Dunning notices for a SET of invoices, chunked.
   *
   * `in` is capped at 30 values by the query planner's own practical limit, and
   * a chunk that throws is surfaced rather than swallowed: a partial dunning
   * history would under-report escalation levels, which is the one thing a
   * collections call must never do quietly.
   */
  private async readDunningNoticesFor(invoiceIds: string[]): Promise<DunningNotice[]> {
    if (invoiceIds.length === 0) return [];
    const notices = new BaseEntityService<DunningNotice>(COLLECTIONS.DUNNING_NOTICES);
    const out: DunningNotice[] = [];
    for (let i = 0; i < invoiceIds.length; i += DUNNING_IN_CHUNK) {
      const chunk = invoiceIds.slice(i, i + DUNNING_IN_CHUNK);
      const rows = await notices.query({ constraints: [where('invoiceId', 'in', chunk)] });
      out.push(...rows);
    }
    return out;
  }

  /**
   * Credit exposure = open AR (posted/partially_paid balances) + open sales
   * order remainders (approved/partially_delivered, undelivered value).
   * Paid/cancelled/draft invoices and completed/cancelled orders never count.
   * Customers without a numeric creditLimit are unlimited (limit: null).
   */
  async getCustomerExposure(customerId: string, opts: { excludeOrderId?: string } = {}): Promise<{
    limit: number | null;
    arOpen: number;
    ordersOpen: number;
    total: number;
  }> {
    const customers = new BaseService<Customer>(COLLECTIONS.CUSTOMERS);
    const customer = await customers.getById(customerId);
    const limit = typeof customer?.creditLimit === 'number' ? customer.creditLimit : null;

    const invoices = await this.query({ constraints: [where('customerId', '==', customerId)] });
    let arOpen = 0;
    for (const inv of invoices) {
      if ((inv.status === 'posted' || inv.status === 'partially_paid') && inv.balance > 0.005) {
        arOpen += inv.balance;
      }
    }

    const salesOrders = new BaseService<SalesOrder>(COLLECTIONS.SALES_ORDERS);
    const orders = await salesOrders.query({ constraints: [where('customerId', '==', customerId)] });
    const deliveries = new BaseService<Delivery>(COLLECTIONS.DELIVERIES);
    // ONE deliveries read for the customer, grouped by order, instead of one
    // query PER order (the previous N+1: an order list of 20 cost 20 queries,
    // and this method runs behind every invoice-row credit gate).
    const customerDeliveries = await deliveries.query({
      constraints: [where('customerId', '==', customerId)],
    });
    const deliveredByOrder = new Map<string, Map<string, number>>();
    for (const d of customerDeliveries) {
      if (d.status !== 'completed') continue;
      const byProduct = deliveredByOrder.get(d.salesOrderId) ?? new Map<string, number>();
      for (const item of d.items ?? []) {
        byProduct.set(item.productId, (byProduct.get(item.productId) ?? 0) + item.quantity);
      }
      deliveredByOrder.set(d.salesOrderId, byProduct);
    }
    let ordersOpen = 0;
    for (const order of orders) {
      if (order.id === opts.excludeOrderId) continue;
      if (order.status !== 'approved' && order.status !== 'partially_delivered') continue;
      const deliveredByProduct = deliveredByOrder.get(order.id) ?? new Map<string, number>();
      // Consume the delivered pool across the product's lines in document
      // order (FIFO), then price each line's own remainder. Computing the
      // remainder per line independently would double-count the delivered
      // pool for orders with duplicate product lines.
      const deliveredLeft = new Map(deliveredByProduct);
      for (const line of order.items ?? []) {
        const left = deliveredLeft.get(line.productId) ?? 0;
        const consumed = Math.min(left, line.quantity);
        deliveredLeft.set(line.productId, left - consumed);
        ordersOpen += (line.quantity - consumed) * line.unitPrice;
      }
    }

    const round = (v: number) => Math.round(v * 100) / 100;
    arOpen = round(arOpen);
    ordersOpen = round(ordersOpen);
    return { limit, arOpen, ordersOpen, total: round(arOpen + ordersOpen) };
  }

  /**
   * Throw when `additional` exposure would breach the customer's credit
   * limit (equality allowed). An explicit `overrideReason` bypasses the
   * block — the caller must audit it.
   */
  async assertWithinCreditLimit(
    customerId: string,
    additional: number,
    opts: { excludeOrderId?: string; overrideReason?: string } = {},
  ): Promise<{ limit: number | null; arOpen: number; ordersOpen: number; total: number }> {
    const exposure = await this.getCustomerExposure(customerId, opts);
    if (exposure.limit == null) return exposure;
    if (exposure.total + additional <= exposure.limit + 0.005) return exposure;
    if (opts.overrideReason?.trim()) return exposure;
    throw new Error(
      `Credit limit exceeded for customer: exposure ${exposure.total} + ${additional} exceeds limit ${exposure.limit} (AR open ${exposure.arOpen}, orders open ${exposure.ordersOpen})`,
    );
  }

  /** Get customer statement (all invoices with balance > 0). */
  async getCustomerStatement(customerId: string): Promise<{
    invoices: CustomerInvoice[];
    totalOutstanding: number;
  }> {
    const invoices = await this.getInvoicesByCustomer(customerId);
    const outstanding = invoices
      .filter((i) => i.status !== 'cancelled' && i.balance > 0.005)
      .sort((a, b) => a.dueDate.toDate().getTime() - b.dueDate.toDate().getTime());
    const totalOutstanding = outstanding.reduce((sum, i) => sum + i.balance, 0);
    return { invoices: outstanding, totalOutstanding };
  }

}

export const customerInvoiceService = CustomerInvoiceService.getInstance();