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
import { accountingSettingsService } from './AccountingService';
import { accountingEventHandler } from './AccountingEventHandler';
import { assertDocumentCurrency, resolveConfiguredBaseCurrency } from '../lib/currency';
import { assertNotInFuture, assertOnOrAfter, assertDateWindowSelfConsistent, tryToMillis } from './dateCompatibility';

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

    const linesWithId: CustomerInvoiceLine[] = (data.lines ?? existing.lines).map((l, idx) => ({
      ...l,
      id: `line-${idx + 1}`,
    }));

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
    if (data.currency) payload.currency = data.currency;
    if (data.exchangeRate) payload.exchangeRate = data.exchangeRate;
    if (data.paymentTerms) payload.paymentTerms = data.paymentTerms;
    if (data.deliveryId) payload.deliveryId = data.deliveryId;
    if (data.salesOrderId) payload.salesOrderId = data.salesOrderId;
    if (data.notes !== undefined) payload.notes = data.notes;

    await this.updateWithAudit(id, payload, userId, userEmail);
  }

  /** Post a draft invoice: links to existing delivery journal entry. */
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

    // Credit-limit gate: posting recognizes the AR balance.
    const creditOverrideReason = opts.creditOverrideReason?.trim() || undefined;
    await this.assertWithinCreditLimit(invoice.customerId, invoice.balance, {
      overrideReason: creditOverrideReason,
    });

    // Find the linked delivery's journal entry
    let postedEntryId = invoice.postedEntryId;
    if (!postedEntryId && invoice.deliveryId) {
      const deliveryEntries = await journalService.getEntriesBySource(invoice.deliveryId);
      const postedDeliveryEntry = deliveryEntries.find((e) => e.status === 'posted' && e.sourceDocumentType === 'sales_delivery');
      if (postedDeliveryEntry) {
        postedEntryId = postedDeliveryEntry.id;
      }
    }

    // A DELIVERY-LESS invoice has no entry to link to, so it posts its own.
    //
    // Previously it simply skipped this block and went `draft -> posted` with
    // `postedEntryId` undefined: no revenue, no VAT, no AR recognised anywhere
    // in the ledger, while AR aging and `assertInvoiceSettleable` both treated
    // the balance as a real receivable that cash could be banked against. The
    // two halves of the app disagreed permanently and the only visible symptom
    // was a missing link in the details drawer.
    if (!postedEntryId) {
      // Two DIFFERENT conditions make `emit` return null, and they must not be
      // conflated: auto-posting switched off is a deliberate business state (the
      // operator posts manually), while unconfigured AR/Revenue accounts are a
      // misconfiguration that would reproduce the very corruption this block
      // exists to prevent. The settings are read up front so each case gets its
      // own actionable message.
      const settings = await accountingSettingsService.getSettings();
      if (!settings?.autoPostEnabled) {
        throw new Error(
          'Auto-posting is disabled. Enable it in Accounting Settings to recognise revenue and '
          + 'receivables for this invoice, or post the journal entry manually before marking it posted.',
        );
      }

      // The invoice date is the economic date of the sale, so it drives both the
      // entry date and (via postEntry) the fiscal-period check. Posting into the
      // wrong period is the same class of defect as not posting at all.
      // `customerName` is already snapshotted onto the invoice at creation
      // (`createInvoice`), so no customer lookup is needed here — and using the
      // snapshot is the point: a rename after the invoice was raised must not
      // rewrite the description of a posted ledger entry.
      // `CustomerInvoice.invoiceDate` is a Firestore `Timestamp` at runtime
      // (see types/firebase/customer_invoices.ts), so `instanceof Date` was
      // ALWAYS false and the journal entry was silently dated today instead of
      // the invoice date -- which also put it in the wrong fiscal period.
      // tryToMillis accepts Timestamp | Date | string | number.
      const invoiceDateMs = tryToMillis(invoice.invoiceDate);
      const entryDate = invoiceDateMs === null ? new Date() : new Date(invoiceDateMs);
      const entryId = await accountingEventHandler.emit({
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
      // Fail-loud: this means the accounts needed to recognise AR are missing,
      // so the invoice must stay `draft` rather than be marked posted without a
      // ledger entry. `emit` runs createDraft + postEntry, so the period guard,
      // the account active/posting checks and the balance upsert all apply here
      // exactly as they do for every other event.
      if (!entryId) {
        throw new Error(
          `Cannot post customer invoice ${invoice.invoiceNumber ?? id}: the accounts needed to recognise `
          + `revenue and receivables are not configured (receivables / revenue${
            invoice.taxTotal && invoice.taxTotal > 0.005 ? ' / VAT output' : ''
          }). Configure them in Accounting Settings, or link the invoice to a completed delivery.`,
        );
      }
      postedEntryId = entryId;
    }

    await this.updateWithAudit(id, {
      status: 'posted' as CustomerInvoiceStatus,
      postedEntryId,
      postedBy: userId,
      postedAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    }, userId, userEmail);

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
      const diffDays = Math.ceil((asOfDate.getTime() - dueDate.getTime()) / (1000 * 60 * 60 * 24));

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
      const daysOverdue = Math.ceil((asOfDate.getTime() - dueDate.getTime()) / (1000 * 60 * 60 * 24));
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
      const daysOverdue = Math.ceil((asOfDate.getTime() - due.getTime()) / 86_400_000);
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
    const daysOverdue = Math.ceil((Date.now() - invoice.dueDate.toDate().getTime()) / 86_400_000);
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
    let ordersOpen = 0;
    for (const order of orders) {
      if (order.id === opts.excludeOrderId) continue;
      if (order.status !== 'approved' && order.status !== 'partially_delivered') continue;
      const delivered = await deliveries.query({
        constraints: [where('salesOrderId', '==', order.id), where('status', '==', 'completed')],
      });
      const deliveredByProduct = new Map<string, number>();
      for (const d of delivered) {
        for (const item of d.items ?? []) {
          deliveredByProduct.set(item.productId, (deliveredByProduct.get(item.productId) ?? 0) + item.quantity);
        }
      }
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