import { where, Timestamp, doc } from 'firebase/firestore';
import { BaseEntityService } from './BaseEntityService';
import { AuthorizationService } from './AuthorizationService';
import { runBusinessBatch } from './TransactionContext';
import { documentNumberService } from './DocumentNumberService';
import { journalService } from './JournalService';
import { invoiceService } from './InvoiceService';
import { customerInvoiceService } from './CustomerInvoiceService';
import { COLLECTIONS } from '../constants/collections';
import { db } from '../lib/firebase';
import type {
  Payment,
  PaymentCreate,
  PaymentUpdate,
  PaymentStatus,
  PaymentListParams,
  PaymentRun,
} from '../types/firebase/payments';
import { accountingService, accountingSettingsService } from './AccountingService';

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
    const perm = data.direction === 'payable' ? 'procurement:write' : 'sales:write';
    await AuthorizationService.requirePermission(perm);
    const paymentNumber = await documentNumberService.next('PY');

    if (data.allocations.length === 0) {
      throw new Error('Payment must allocate to at least one invoice');
    }
    const totalAllocated = data.allocations.reduce(
      (sum, a) => sum + a.amountAllocated,
      0
    );
    if (Math.abs(totalAllocated - data.amount) > 0.005) {
      throw new Error('Total allocated amount must equal payment amount');
    }

    const account = await accountingService.getById(data.accountId);
    if (!account) throw new Error('Payment account not found');
    if (account.isGroup || !account.allowPosting) {
      throw new Error('Selected account is not a posting account');
    }

    for (const alloc of data.allocations) {
      const collectionName = data.direction === 'payable' ? COLLECTIONS.SUPPLIER_INVOICES : COLLECTIONS.CUSTOMER_INVOICES;
      const { getDoc } = await import('firebase/firestore');
      const snap = await getDoc(doc(db, collectionName, alloc.invoiceId));
      if (!snap.exists()) throw new Error('Invoice not found: ' + alloc.invoiceId);
      const inv = snap.data() as { balance: number; invoiceNumber: string };
      if (inv.balance < alloc.amountAllocated - 0.005) {
        throw new Error('Invoice ' + inv.invoiceNumber + ' has insufficient balance');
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
            const inv = invSnap.data() as Record<string, unknown>;
            return {
              ...alloc,
              invoiceNumber: inv.invoiceNumber as string,
              supplierId: (inv.supplierId ?? inv.customerId) as string,
              supplierName: (inv.supplierName ?? inv.customerName) as string,
              invoiceCurrency: inv.currency as string,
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
          currency: data.currency,
          exchangeRate: data.exchangeRate ?? 1,
          amount: data.amount,
          baseAmount: data.exchangeRate ? data.amount * data.exchangeRate : data.amount,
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
    await AuthorizationService.requirePermission('procurement:write');
    const existing = await this.getById(id);
    if (!existing) throw new Error('Payment not found');
    if (existing.status !== 'draft') {
      throw new Error('Only draft payments can be updated');
    }

    if (data.allocations) {
      const totalAllocated = data.allocations.reduce(
        (sum, a) => sum + a.amountAllocated,
        0
      );
      const amount = data.amount ?? existing.amount;
      if (Math.abs(totalAllocated - amount) > 0.005) {
        throw new Error('Total allocated amount must equal payment amount');
      }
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
    if (data.currency) payload.currency = data.currency;
    if (data.exchangeRate) payload.exchangeRate = data.exchangeRate;
    if (data.amount) payload.amount = data.amount;
    if (data.reference !== undefined) payload.reference = data.reference;
    if (data.description !== undefined) payload.description = data.description;

    if (data.allocations) {
      const { getDoc: getDocFn } = await import('firebase/firestore');
      const enrichedAllocations = await Promise.all(
        data.allocations.map(async (alloc) => {
          const invCollection = existing.direction === 'payable' ? COLLECTIONS.SUPPLIER_INVOICES : COLLECTIONS.CUSTOMER_INVOICES;
          const invSnap = await getDocFn(doc(db, invCollection, alloc.invoiceId));
          if (!invSnap.exists()) throw new Error('Invoice not found');
          const inv = invSnap.data() as Record<string, unknown>;
          return {
            ...alloc,
            invoiceNumber: inv.invoiceNumber as string,
            supplierId: (inv.supplierId ?? inv.customerId) as string,
            supplierName: (inv.supplierName ?? inv.customerName) as string,
            invoiceCurrency: inv.currency as string,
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
    userId: string,
    userEmail: string
  ): Promise<Payment> {
    const payment = await this.getById(id);
    if (!payment) throw new Error('Payment not found');
    if (payment.status !== 'draft') {
      throw new Error('Only draft payments can be posted');
    }
    const perm = payment.direction === 'payable' ? 'procurement:write' : 'sales:write';
    await AuthorizationService.requirePermission(perm);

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

    const paymentAccountId = payment.method === 'cash' ? cashAccountId : bankAccountId;
    if (!paymentAccountId) {
      throw new Error('Payment account must be configured');
    }

    const counterpartyAccountId = payment.direction === 'payable' ? apAccountId : arAccountId;
    if (!counterpartyAccountId) {
      throw new Error('Counterparty account must be configured');
    }

    const apAccount = await accountingService.getById(counterpartyAccountId);
    const cashBankAccount = await accountingService.getById(paymentAccountId);
    if (!apAccount || !cashBankAccount) {
      throw new Error('Payment accounts not found');
    }

    const lines =
      payment.direction === 'payable'
        ? [
            {
              accountId: counterpartyAccountId,
              accountCode: apAccount.code,
              accountName: apAccount.name,
              debit: payment.baseAmount,
              credit: 0,
              description: 'Payment to ' + payment.counterpartyName,
            },
            {
              accountId: paymentAccountId,
              accountCode: cashBankAccount.code,
              accountName: cashBankAccount.name,
              debit: 0,
              credit: payment.baseAmount,
              description: 'Payment to ' + payment.counterpartyName,
            },
          ]
        : [
            {
              accountId: paymentAccountId,
              accountCode: cashBankAccount.code,
              accountName: cashBankAccount.name,
              debit: payment.baseAmount,
              credit: 0,
              description: 'Payment from ' + payment.counterpartyName,
            },
            {
              accountId: counterpartyAccountId,
              accountCode: apAccount.code,
              accountName: apAccount.name,
              debit: 0,
              credit: payment.baseAmount,
              description: 'Payment from ' + payment.counterpartyName,
            },
          ];

    const entry = await journalService.createDraft({
      entryDate: payment.paymentDate.toDate(),
      sourceModule: payment.direction === 'payable' ? 'procurement' : 'sales',
      sourceDocumentId: payment.id,
      sourceDocumentType: 'payment',
      description: 'Payment - ' + payment.counterpartyName,
      lines,
    });
    await journalService.postEntry(entry.id);

    for (const alloc of payment.allocations) {
      if (payment.direction === 'payable') {
        await invoiceService.applyPayment(
          alloc.invoiceId,
          alloc.amountAllocated,
          payment.id,
          userId,
          userEmail
        );
      } else {
        await customerInvoiceService.applyPayment(
          alloc.invoiceId,
          alloc.amountAllocated,
          payment.id,
          userId,
          userEmail
        );
      }
    }

    await this.updateWithAudit(
      id,
      { status: 'posted' as PaymentStatus, postedEntryId: entry.id, unallocatedAmount: 0, updatedAt: Timestamp.now() },
      userId,
      userEmail
    );

    const updatedPayment = await this.getById(id);
    if (!updatedPayment) throw new Error('Payment not found after update');
    return { ...payment, ...updatedPayment, status: 'posted', postedEntryId: entry.id };
  }

  async cancelPayment(
    id: string,
    userId: string,
    userEmail: string
  ): Promise<void> {
    const payment = await this.getById(id);
    if (!payment) throw new Error('Payment not found');
    if (payment.status !== 'draft') {
      throw new Error('Only draft payments can be cancelled');
    }
    await AuthorizationService.requirePermission('procurement:write');
    await this.updateWithAudit(
      id,
      { status: 'cancelled' as PaymentStatus, updatedAt: Timestamp.now() },
      userId,
      userEmail
    );
  }

  async reversePayment(
    id: string,
    reversalDate: Date,
    userId: string,
    userEmail: string
  ): Promise<Payment> {
    const payment = await this.getById(id);
    if (!payment) throw new Error('Payment not found');
    if (payment.status !== 'posted') {
      throw new Error('Only posted payments can be reversed');
    }
    const perm = payment.direction === 'payable' ? 'procurement:write' : 'sales:write';
    await AuthorizationService.requirePermission(perm);

    if (payment.postedEntryId) {
      await journalService.reverseEntry(payment.postedEntryId, reversalDate);
    }

    for (const alloc of payment.allocations) {
      const invCollection = payment.direction === 'payable' ? COLLECTIONS.SUPPLIER_INVOICES : COLLECTIONS.CUSTOMER_INVOICES;
      const { getDoc: getDocFn } = await import('firebase/firestore');
      const invSnap = await getDocFn(doc(db, invCollection, alloc.invoiceId));
      if (invSnap.exists()) {
        const inv = invSnap.data() as { paidAmount: number; total: number };
        const newPaidAmount = Math.max(0, inv.paidAmount - alloc.amountAllocated);
        const newBalance = inv.total - newPaidAmount;
        let newStatus: PaymentStatus;
        if (newBalance <= 0.005) {
          newStatus = 'paid' as PaymentStatus;
        } else if (newPaidAmount > 0) {
          newStatus = 'partially_paid' as PaymentStatus;
        } else {
          newStatus = 'posted' as PaymentStatus;
        }

        if (payment.direction === 'payable') {
          await invoiceService.updateWithAudit(
            alloc.invoiceId,
            {
              paidAmount: newPaidAmount,
              balance: Math.max(0, newBalance),
              status: newStatus,
              updatedAt: Timestamp.now(),
            },
            userId,
            userEmail
          );
        } else {
          await customerInvoiceService.updateWithAudit(
            alloc.invoiceId,
            {
              paidAmount: newPaidAmount,
              balance: Math.max(0, newBalance),
              status: newStatus,
              updatedAt: Timestamp.now(),
            },
            userId,
            userEmail
          );
        }
      }
    }

    await this.updateWithAudit(
      id,
      { status: 'reversed' as PaymentStatus, updatedAt: Timestamp.now() },
      userId,
      userEmail
    );

    const updatedPayment = await this.getById(id);
    if (!updatedPayment) throw new Error('Payment not found after update');
    return { ...payment, ...updatedPayment, status: 'reversed' as PaymentStatus };
  }

  async createPaymentRun(
    data: Omit<PaymentRun, 'id' | 'runNumber' | 'createdAt' | 'createdBy'>,
    userId: string
  ): Promise<PaymentRun> {
    const perm = data.direction === 'payable' ? 'procurement:write' : 'sales:write';
    await AuthorizationService.requirePermission(perm);
    const runNumber = await documentNumberService.next('PRN');

    for (const pid of data.payments) {
      const p = await this.getById(pid);
      if (!p) throw new Error('Payment not found: ' + pid);
      if (p.status !== 'draft') throw new Error('Payment is not draft');
      if (p.direction !== data.direction) throw new Error('Payment has different direction');
    }

    const payments = await Promise.all(
      data.payments.map((pid) => this.getById(pid))
    );
    const totalAmount = payments.reduce(
      (sum, p) => sum + (p?.baseAmount ?? 0),
      0
    );

    return {
      id: 'run-' + Date.now(),
      runNumber,
      direction: data.direction,
      paymentDate: data.paymentDate,
      method: data.method,
      accountId: data.accountId,
      payments: data.payments,
      totalAmount,
      currency: data.currency,
      status: 'draft' as const,
      createdBy: userId,
      createdAt: Timestamp.now(),
    };
  }
}

export const paymentService = PaymentService.getInstance();
