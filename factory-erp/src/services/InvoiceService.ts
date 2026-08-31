import { Permissions } from '../constants/permissions';
import { where, Timestamp, doc } from 'firebase/firestore';
import { BaseEntityService } from './BaseEntityService';
import { AuthorizationService } from './AuthorizationService';
import { runBusinessTransaction } from './TransactionContext';
import { documentNumberService } from './DocumentNumberService';
import { journalService } from './JournalService';
import { COLLECTIONS } from '../constants/collections';
import type {
  SupplierInvoice,
  SupplierInvoiceCreate,
  SupplierInvoiceUpdate,
  SupplierInvoiceLine,
  SupplierInvoiceStatus,
  SupplierInvoiceListParams,
} from '../types/firebase/supplier_invoices';
import { accountingService, accountingSettingsService } from './AccountingService';

const DEFAULT_PRICE_TOLERANCE_PCT = 2; // 2%
const DEFAULT_QTY_TOLERANCE_PCT = 5; // 5%

export class InvoiceService extends BaseEntityService<SupplierInvoice> {
  private static instance: InvoiceService;

  private constructor() {
    super(COLLECTIONS.SUPPLIER_INVOICES);
  }

  static getInstance(): InvoiceService {
    if (!InvoiceService.instance) {
      InvoiceService.instance = new InvoiceService();
    }
    return InvoiceService.instance;
  }

  /** List invoices with pagination and filters. */
  async listInvoices(params: SupplierInvoiceListParams = {}): Promise<{
    data: SupplierInvoice[];
    hasMore: boolean;
    nextCursor?: unknown;
  }> {
    const constraints: (import('firebase/firestore').QueryConstraint)[] = [];
    if (params.status) {
      constraints.push(where('status', '==', params.status));
    }
    if (params.supplierId) {
      constraints.push(where('supplierId', '==', params.supplierId));
    }
    if (params.purchaseOrderId) {
      constraints.push(where('purchaseOrderId', '==', params.purchaseOrderId));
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

  /** Get invoices by supplier. */
  async getInvoicesBySupplier(supplierId: string): Promise<SupplierInvoice[]> {
    return this.query({
      constraints: [where('supplierId', '==', supplierId)],
      orderByField: 'invoiceDate',
      orderDirection: 'desc',
    });
  }

  /** Get invoices by purchase order. */
  async getInvoicesByPO(purchaseOrderId: string): Promise<SupplierInvoice[]> {
    return this.query({
      constraints: [where('purchaseOrderId', '==', purchaseOrderId)],
      orderByField: 'invoiceDate',
      orderDirection: 'desc',
    });
  }

  /** Create a draft supplier invoice. */
  async createInvoice(
    data: SupplierInvoiceCreate,
    _userId: string,
    _userEmail: string,
  ): Promise<SupplierInvoice> {
    void _userId;
    void _userEmail;
    await AuthorizationService.requirePermission(Permissions.PROCUREMENT_WRITE);

    const invoiceNumber = await documentNumberService.next('SI');

    return runBusinessTransaction({
      operation: async (ctx) => {
        const ref = doc(ctx.collectionRef(COLLECTIONS.SUPPLIER_INVOICES));

        // Validate and enrich lines
        const linesWithId: SupplierInvoiceLine[] = data.lines.map((l, idx) => ({
          ...l,
          id: `line-${idx + 1}`,
          matchResult: 'pending',
        }));

        // Calculate totals
        const subtotal = linesWithId.reduce((sum, l) => sum + l.totalPrice, 0);
        const taxTotal = linesWithId.reduce((sum, l) => sum + (l.taxAmount ?? 0), 0);
        const total = subtotal + taxTotal;

        let poNumber: string | undefined;
        if (data.purchaseOrderId) {
          const poSnap = await ctx.get(doc(ctx.collectionRef(COLLECTIONS.PURCHASE_ORDERS), data.purchaseOrderId));
          if (!poSnap.data()) throw new Error('Referenced Purchase Order not found');
          const poData = poSnap.data();
          if (poData) poNumber = poData.poNumber;
        }
        for (const grId of data.goodsReceiptIds) {
          const grSnap = await ctx.get(doc(ctx.collectionRef(COLLECTIONS.GOODS_RECEIPTS), grId));
          if (!grSnap.data()) throw new Error(`Referenced Goods Receipt ${grId} not found`);
        }

        const supplierSnap = await ctx.get(doc(ctx.collectionRef(COLLECTIONS.SUPPLIERS), data.supplierId));
        const supplier = supplierSnap.data();
        if (!supplier) throw new Error('Supplier not found');

    const docData = {
      invoiceNumber,
      supplierInvoiceNumber: data.supplierInvoiceNumber,
      supplierId: data.supplierId,
      supplierName: supplier.name,
      supplierTaxId: supplier.taxId,
      invoiceDate: Timestamp.fromDate(data.invoiceDate),
      dueDate: Timestamp.fromDate(data.dueDate),
      currency: data.currency ?? supplier.currency ?? 'SAR',
      exchangeRate: data.exchangeRate ?? 1,
      paymentTerms: data.paymentTerms,
      purchaseOrderId: data.purchaseOrderId,
      purchaseOrderNumber: poNumber,
      goodsReceiptIds: data.goodsReceiptIds,
      lines: linesWithId,
      subtotal,
      taxTotal,
      total,
      paidAmount: 0,
      balance: total,
      status: 'draft' as SupplierInvoiceStatus,
      matchStatus: 'pending',
      matchTolerance: {
        priceTolerancePct: DEFAULT_PRICE_TOLERANCE_PCT,
        qtyTolerancePct: DEFAULT_QTY_TOLERANCE_PCT,
      },
      notes: data.notes,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
      deletedAt: undefined,
    };

        ctx.set(ref, docData);
        return { id: ref.id, ...docData } as SupplierInvoice;
      },
      audit: {
        action: 'INVOICE_CREATED',
        resource: COLLECTIONS.SUPPLIER_INVOICES,
        resourceId: (r) => r.id,
        metadata: { invoiceNumber, supplierId: data.supplierId, total: data.lines.reduce((s, l) => s + l.totalPrice, 0) },
      },
    });
  }

  /** Update a draft invoice. */
  async updateInvoice(
    id: string,
    data: SupplierInvoiceUpdate,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.PROCUREMENT_WRITE);

    const existing = await this.getById(id);
    if (!existing) throw new Error('Invoice not found');
    if (existing.status !== 'draft') throw new Error('Only draft invoices can be updated');

    const linesWithId: SupplierInvoiceLine[] = (data.lines ?? existing.lines).map((l, idx) => ({
      ...l,
      id: `line-${idx + 1}`,
      matchResult: 'pending', // reset match on update
    }));

    const subtotal = linesWithId.reduce((sum, l) => sum + l.totalPrice, 0);
    const taxTotal = linesWithId.reduce((sum, l) => sum + (l.taxAmount ?? 0), 0);
    const total = subtotal + taxTotal;

    const payload: Record<string, unknown> = {
      lines: linesWithId,
      subtotal,
      taxTotal,
      total,
      balance: total - existing.paidAmount,
      updatedAt: Timestamp.now(),
    };
    if (data.supplierInvoiceNumber) payload.supplierInvoiceNumber = data.supplierInvoiceNumber;
    if (data.invoiceDate) payload.invoiceDate = Timestamp.fromDate(data.invoiceDate);
    if (data.dueDate) payload.dueDate = Timestamp.fromDate(data.dueDate);
    if (data.currency) payload.currency = data.currency;
    if (data.exchangeRate) payload.exchangeRate = data.exchangeRate;
    if (data.paymentTerms) payload.paymentTerms = data.paymentTerms;
    if (data.purchaseOrderId) payload.purchaseOrderId = data.purchaseOrderId;
    if (data.goodsReceiptIds) payload.goodsReceiptIds = data.goodsReceiptIds;
    if (data.notes !== undefined) payload.notes = data.notes;

    await this.updateWithAudit(id, payload, userId, userEmail);
  }

  /** Perform three-way match: Invoice ↔ PO ↔ GR. */
  // TODO: Implement with proper TransactionContext (runBusinessTransaction) for reads
  // async matchInvoice(id: string, userId: string, userEmail: string): Promise<ThreeWayMatchResult> {
  //   ...
  // }

  /** Post a matched invoice: creates journal entry Dr Inventory/Expense / Cr AP. */
  async postInvoice(id: string, userId: string, userEmail: string): Promise<SupplierInvoice> {
    const invoice = await this.getById(id);
    if (!invoice) throw new Error('Invoice not found');
    if (invoice.status !== 'matched' && invoice.status !== 'draft') {
      throw new Error('Only matched invoices can be posted');
    }

    await AuthorizationService.requirePermission(Permissions.ACCOUNTING_WRITE);

    // Resolve accounts
    const settings = await accountingSettingsService.getSettings();
    if (!settings?.autoPostEnabled) {
      throw new Error('Auto-posting is disabled. Enable in Accounting Settings or post journal entry manually.');
    }

    const inventoryAccountId = settings.defaultInventoryAccountId;
    const payablesAccountId = settings.defaultPayablesAccountId;

    if (!inventoryAccountId || !payablesAccountId) {
      throw new Error('Inventory and Accounts Payable accounts must be configured');
    }

    // Determine line accounts: inventory items → Inventory, others → Expense (COGS)
    // For simplicity, all lines go to Inventory (can be refined per product type)
    const invAcc = await accountingService.getById(inventoryAccountId);
    const apAcc = await accountingService.getById(payablesAccountId);
    if (!invAcc || !apAcc) throw new Error('Configured accounts not found');

    /**
     * Reverse the linked GR's purchase_receipt accrual (Dr Inventory / Cr AP)
     * before booking the invoice. The GR event already booked the accrual at
     * GR cost; without reversing it, posting the invoice would double-book
     * Inventory and Accounts Payable. Net effect: inventory/AP reflect the
     * invoice amount exactly once.
     *
     * The reversal uses the invoice date (the same date postEntry must accept
     * as open), so it is posted only after the invoice entry posts successfully.
     */
    const grIds = [...new Set((invoice.goodsReceiptIds ?? []).filter(Boolean))];
    for (const grId of grIds) {
      const grEntries = await journalService.getEntriesBySource(grId);
      for (const grEntry of grEntries) {
        const accrual =
          grEntry.status === 'posted' &&
          grEntry.sourceDocumentType === 'purchase_receipt' &&
          !grEntry.reversedByEntryId;
        if (accrual) {
          await journalService.reverseEntry(grEntry.id, invoice.invoiceDate.toDate());
        }
      }
    }

    const inventoryLines = invoice.lines.map((line) => ({
      accountId: inventoryAccountId,
      accountCode: invAcc.code,
      accountName: invAcc.name,
      debit: line.totalPrice + (line.taxAmount ?? 0),
      credit: 0,
      description: `${invoice.invoiceNumber} - ${line.productName} (${line.quantity} × ${line.unitPrice})`,
    }));

    const apTotal = invoice.total;
    const apLine = {
      accountId: payablesAccountId,
      accountCode: apAcc.code,
      accountName: apAcc.name,
      debit: 0,
      credit: apTotal,
      description: `Supplier Invoice ${invoice.invoiceNumber} - ${invoice.supplierName}`,
    };

    const allLines = [...inventoryLines, apLine];

    const entry = await journalService.createDraft({
      entryDate: invoice.invoiceDate.toDate(),
      sourceModule: 'procurement',
      sourceDocumentId: invoice.id,
      sourceDocumentType: 'supplier_invoice',
      description: `Supplier Invoice ${invoice.invoiceNumber} - ${invoice.supplierName}`,
      lines: allLines,
    });

    await journalService.postEntry(entry.id);

    await this.updateWithAudit(id, {
      status: 'posted' as SupplierInvoiceStatus,
      postedEntryId: entry.id,
      updatedAt: Timestamp.now(),
    }, userId, userEmail);

    const updatedInvoice = await this.getById(id);
    if (!updatedInvoice) throw new Error('Invoice not found after update');
    return { ...invoice, ...updatedInvoice, status: 'posted', postedEntryId: entry.id };
  }

  /** Cancel an invoice (only draft or matched). */
  async cancelInvoice(id: string, userId: string, userEmail: string): Promise<void> {
    const invoice = await this.getById(id);
    if (!invoice) throw new Error('Invoice not found');
    if (invoice.status === 'posted' || invoice.status === 'partially_paid' || invoice.status === 'paid') {
      throw new Error('Cannot cancel an invoice that has been posted or paid');
    }
    if (invoice.status === 'cancelled') throw new Error('Invoice is already cancelled');

    await AuthorizationService.requirePermission(Permissions.PROCUREMENT_WRITE);

    await this.updateWithAudit(id, {
      status: 'cancelled' as SupplierInvoiceStatus,
      updatedAt: Timestamp.now(),
    }, userId, userEmail);
  }

  /** Apply payment to invoice (updates paidAmount, balance, status). */
  async applyPayment(
    invoiceId: string,
    amount: number,
    _paymentId: string,
    userId: string,
    userEmail: string,
  ): Promise<SupplierInvoice> {
    const invoice = await this.getById(invoiceId);
    if (!invoice) throw new Error('Invoice not found');
    if (invoice.status === 'cancelled') throw new Error('Cannot apply payment to cancelled invoice');

    const newPaidAmount = invoice.paidAmount + amount;
    const newBalance = invoice.total - newPaidAmount;

    let newStatus: SupplierInvoiceStatus;
    if (newBalance <= 0.005) {
      newStatus = 'paid';
    } else if (newPaidAmount > 0) {
      newStatus = 'partially_paid';
    } else {
      newStatus = invoice.status;
    }

    await this.updateWithAudit(invoiceId, {
      paidAmount: newPaidAmount,
      balance: Math.max(0, newBalance),
      status: newStatus,
      updatedAt: Timestamp.now(),
    }, userId, userEmail);

    const updatedInvoice = await this.getById(invoiceId);
    if (!updatedInvoice) throw new Error('Invoice not found after update');
    return updatedInvoice;
  }

  // /** Helper: get PO with items. */
//   private async _getPOWithLines(poId: string): Promise<PurchaseOrder | null> {
//     const { getDoc, doc } = await import('firebase/firestore');
//     const { db } = await import('../lib/firebase');
//     const snap = await getDoc(doc(db, 'purchase_orders', poId));
//     if (!snap.exists()) return null;
//     return snap.data() as PurchaseOrder;
//   }
//
//   /** Helper: get GR with items. */
//   private async _getGRWithLines(grId: string): Promise<GoodsReceipt | null> {
//     const { getDoc, doc } = await import('firebase/firestore');
//     const { db } = await import('../lib/firebase');
//     const snap = await getDoc(doc(db, 'goods_receipts', grId));
//     if (!snap.exists()) return null;
//     return snap.data() as GoodsReceipt;
//   }
}

export const invoiceService = InvoiceService.getInstance();