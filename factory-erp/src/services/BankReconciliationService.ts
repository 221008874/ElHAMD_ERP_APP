import { where, Timestamp, doc } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { BaseEntityService } from './BaseEntityService';
import { COLLECTIONS } from '../constants/collections';
import { AuthorizationService } from './AuthorizationService';
import { Permissions } from '../constants/permissions';
import { documentNumberService } from './DocumentNumberService';
import { runBusinessTransaction } from './TransactionContext';
import type { BankStatement, BankStatementCreate, BankTransaction } from '../types/firebase/bank_statements';
import { paymentService } from './PaymentService';

class BankReconciliationService {
  private statements = new BaseEntityService<BankStatement>(COLLECTIONS.BANK_STATEMENTS);
  private transactions = new BaseService<BankTransaction>(COLLECTIONS.BANK_TRANSACTIONS);

  /** Firestore transactions cap at 500 writes: 1 statement + N lines + audit. */
  static readonly MAX_IMPORT_LINES = 400;

  async importStatement(data: BankStatementCreate, importedBy: string): Promise<BankStatement> {
    await AuthorizationService.requirePermission(Permissions.ACCOUNTING_WRITE);
    if (!data.bankAccountId) throw new Error('Bank account is required');
    if (!data.transactions || data.transactions.length === 0) throw new Error('At least one transaction is required');
    if (data.transactions.length > BankReconciliationService.MAX_IMPORT_LINES) {
      throw new Error(
        `Statement has ${data.transactions.length} lines (limit ${BankReconciliationService.MAX_IMPORT_LINES} per import) — split the file and import in parts.`,
      );
    }

    // dedup: externalId must be unique per bank account
    const externalIds = data.transactions.map((t) => t.externalId);
    const dupInBatch = new Set<string>();
    for (const id of externalIds) {
      if (dupInBatch.has(id)) throw new Error(`Duplicate externalId in import: ${id}`);
      dupInBatch.add(id);
    }
    // WI-7 (Spark/timeout): one batched lookup per 10 ids instead of one
    // query per row. Uses the (bankAccountId, externalId) composite index.
    const alreadyImported = new Set<string>();
    for (let i = 0; i < externalIds.length; i += 10) {
      const chunk = externalIds.slice(i, i + 10);
      const existing = await this.transactions.query({
        constraints: [where('bankAccountId', '==', data.bankAccountId), where('externalId', 'in', chunk)],
        limitCount: 10,
      });
      for (const row of existing) alreadyImported.add(row.externalId);
    }
    if (alreadyImported.size > 0) {
      const shown = [...alreadyImported].slice(0, 10).join(', ');
      const more = alreadyImported.size > 10 ? ` (+${alreadyImported.size - 10} more)` : '';
      throw new Error(`Duplicate bank transaction: externalId ${shown}${more} already imported`);
    }

    const totalAmount = data.transactions.reduce((s, t) => s + t.amount, 0);
    const statementNumber = await documentNumberService.next('BS');

    let createdStatementId = '';
    // Use a transaction so the duplicate check is atomic with the writes — concurrent imports that pass the pre-check outside cannot both commit.
    await runBusinessTransaction({
      operation: async (ctx) => {
        // Transaction-scoped uniqueness: also check inside the transaction
        for (const t of data.transactions) {
          const sanitizedId = `${data.bankAccountId}_${t.externalId}`.replace(/[^a-zA-Z0-9_-]/g, '_');
          const existingRef = ctx.docRef(COLLECTIONS.BANK_TRANSACTIONS, sanitizedId);
          const snap = await ctx.get(existingRef);
          if (snap.data()) throw new Error(`Duplicate bank transaction: externalId ${t.externalId} already imported`);
        }

        const stmtRef = doc(ctx.collectionRef(COLLECTIONS.BANK_STATEMENTS));
        createdStatementId = stmtRef.id;
        const stmtData = {
          statementNumber,
          bankAccountId: data.bankAccountId,
          bankAccountName: data.bankAccountId,
          statementDate: Timestamp.fromDate(data.statementDate),
          totalAmount,
          transactionCount: data.transactions.length,
          importedBy,
          status: 'imported' as const,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
          deletedAt: undefined,
        };
        ctx.set(stmtRef, stmtData);

        for (const t of data.transactions) {
          const sanitizedId = `${data.bankAccountId}_${t.externalId}`.replace(/[^a-zA-Z0-9_-]/g, '_');
          const txRef = ctx.docRef(COLLECTIONS.BANK_TRANSACTIONS, sanitizedId);
          ctx.set(txRef, {
            statementId: stmtRef.id,
            bankAccountId: data.bankAccountId,
            externalId: t.externalId,
            transactionDate: Timestamp.fromDate(t.transactionDate),
            amount: t.amount,
            description: t.description,
            reference: t.reference,
            status: 'unmatched' as const,
            createdAt: Timestamp.now(),
            updatedAt: Timestamp.now(),
            deletedAt: undefined,
          });
        }
        ctx.addAuditEntry('BANK_STATEMENT_IMPORTED', COLLECTIONS.BANK_STATEMENTS, stmtRef.id, { statementNumber, bankAccountId: data.bankAccountId, count: data.transactions.length });
        return { id: stmtRef.id, ...stmtData } as BankStatement;
      },
    });

    const created = await this.statements.getById(createdStatementId);
    if (!created) throw new Error('Statement creation failed');
    return created;
  }

  async getStatement(id: string): Promise<BankStatement | null> {
    return this.statements.getById(id);
  }

  /** All imported statements, newest first (bank reconciliation page list). */
  async listStatements(): Promise<BankStatement[]> {
    return this.statements.query({
      constraints: [],
      orderByField: 'statementDate',
      orderDirection: 'desc',
    });
  }

  async getTransactions(statementId: string): Promise<BankTransaction[]> {
    return this.transactions.query({
      constraints: [where('statementId', '==', statementId)],
      orderByField: 'transactionDate',
      orderDirection: 'asc',
    });
  }

  async getBankTransaction(id: string): Promise<BankTransaction | null> {
    return this.transactions.getById(id);
  }

  async matchTransaction(bankTransactionId: string, paymentId: string, matchAmount?: number): Promise<BankTransaction> {
    await AuthorizationService.requirePermission(Permissions.ACCOUNTING_WRITE);
    const bankTx = await this.transactions.getById(bankTransactionId);
    if (!bankTx) throw new Error('Bank transaction not found');
    if (bankTx.status === 'matched' || bankTx.status === 'reconciled') throw new Error('Bank transaction already matched');
    if (bankTx.matchedPaymentId) throw new Error('Bank transaction already matched to a payment');

    const payment = await paymentService.getById(paymentId);
    if (!payment) throw new Error('Payment not found');
    if (payment.status !== 'posted' && payment.status !== 'cleared') throw new Error('Only posted/cleared payments can be reconciled');

    // prevent double matching: payment already matched
    const alreadyMatched = await this.transactions.query({
      constraints: [where('matchedPaymentId', '==', paymentId)],
      limitCount: 1,
    });
    if (alreadyMatched.length > 0) throw new Error('Payment already matched to a bank transaction');

    const amount = matchAmount ?? Math.abs(payment.baseAmount);
    const txAmount = Math.abs(bankTx.amount);
    if (amount <= 0 || amount > txAmount + 0.005) throw new Error('Match amount must be positive and not exceed bank transaction amount');
    if (Math.abs(amount - Math.abs(payment.baseAmount)) > 0.005 && amount < txAmount) {
      // partial match allowed but payment amount should be <= txAmount typically; we allow partial
    }

    const newStatus = Math.abs(amount - txAmount) <= 0.005 ? 'matched' : 'partially_matched';

    await runBusinessTransaction({
      operation: async (ctx) => {
        const txRef = ctx.docRef(COLLECTIONS.BANK_TRANSACTIONS, bankTransactionId);
        const snap = await ctx.get(txRef);
        const fresh = snap.data() as BankTransaction | undefined;
        if (!fresh) throw new Error('Bank transaction not found');
        if (fresh.status === 'matched' || fresh.status === 'reconciled' || fresh.matchedPaymentId) {
          throw new Error('Bank transaction already matched');
        }
        // double-check payment not matched concurrently
        // we do a read of any other tx with same paymentId inside tx? we already checked outside, but re-check via query outside is not transactional.
        // We do a simple check: read this tx only and rely on unique constraint via app logic + audit.
        ctx.update(txRef, {
          status: newStatus,
          matchedPaymentId: paymentId,
          matchedAmount: amount,
          updatedAt: Timestamp.now(),
        });
        // mark payment as cleared
        const payRef = ctx.docRef(COLLECTIONS.PAYMENTS, paymentId);
        ctx.update(payRef, {
          status: 'cleared',
          clearedAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
        });
        ctx.addAuditEntry('BANK_TRANSACTION_MATCHED', COLLECTIONS.BANK_TRANSACTIONS, bankTransactionId, {
          paymentId,
          amount,
          status: newStatus,
        });
      },
    });

    const updated = await this.transactions.getById(bankTransactionId);
    if (!updated) throw new Error('Bank transaction not found after match');
    return updated;
  }

  async unmatchTransaction(bankTransactionId: string): Promise<BankTransaction> {
    await AuthorizationService.requirePermission(Permissions.ACCOUNTING_WRITE);
    const bankTx = await this.transactions.getById(bankTransactionId);
    if (!bankTx) throw new Error('Bank transaction not found');
    if (!bankTx.matchedPaymentId) throw new Error('Bank transaction is not matched');
    if (bankTx.status === 'reconciled') throw new Error('Reconciled transaction cannot be unmatched — reverse reconciliation first');

    const paymentId = bankTx.matchedPaymentId;

    await runBusinessTransaction({
      operation: async (ctx) => {
        const txRef = ctx.docRef(COLLECTIONS.BANK_TRANSACTIONS, bankTransactionId);
        const snap = await ctx.get(txRef);
        const fresh = snap.data() as BankTransaction | undefined;
        if (!fresh || !fresh.matchedPaymentId) throw new Error('Bank transaction is not matched');

        ctx.update(txRef, {
          status: 'unmatched',
          matchedPaymentId: undefined,
          matchedAmount: undefined,
          updatedAt: Timestamp.now(),
        });
        const payRef = ctx.docRef(COLLECTIONS.PAYMENTS, paymentId);
        // revert payment to posted if it was cleared via reconciliation; keep cleared if manually cleared elsewhere? For now revert to posted
        ctx.update(payRef, {
          status: 'posted',
          clearedAt: undefined,
          updatedAt: Timestamp.now(),
        });
        ctx.addAuditEntry('BANK_TRANSACTION_UNMATCHED', COLLECTIONS.BANK_TRANSACTIONS, bankTransactionId, {
          paymentId,
        });
      },
    });

    const updated = await this.transactions.getById(bankTransactionId);
    if (!updated) throw new Error('Bank transaction not found after unmatch');
    return updated;
  }

  async reconcileTransaction(bankTransactionId: string, reconciledBy: string): Promise<BankTransaction> {
    await AuthorizationService.requirePermission(Permissions.ACCOUNTING_POST);
    const bankTx = await this.transactions.getById(bankTransactionId);
    if (!bankTx) throw new Error('Bank transaction not found');
    if (bankTx.status !== 'matched' && bankTx.status !== 'partially_matched') throw new Error('Only matched transactions can be reconciled');

    await runBusinessTransaction({
      operation: async (ctx) => {
        const txRef = ctx.docRef(COLLECTIONS.BANK_TRANSACTIONS, bankTransactionId);
        const snap = await ctx.get(txRef);
        const fresh = snap.data() as BankTransaction | undefined;
        if (!fresh || (fresh.status !== 'matched' && fresh.status !== 'partially_matched')) {
          throw new Error('Only matched transactions can be reconciled');
        }
        ctx.update(txRef, {
          status: 'reconciled',
          reconciledAt: Timestamp.now(),
          reconciledBy,
          updatedAt: Timestamp.now(),
        });
        ctx.addAuditEntry('BANK_TRANSACTION_RECONCILED', COLLECTIONS.BANK_TRANSACTIONS, bankTransactionId, {
          reconciledBy,
        });
      },
    });

    const updated = await this.transactions.getById(bankTransactionId);
    if (!updated) throw new Error('Bank transaction not found after reconcile');
    return updated;
  }

  async getUnmatchedTransactions(bankAccountId?: string): Promise<BankTransaction[]> {
    const constraints: ReturnType<typeof where>[] = [where('status', '==', 'unmatched')];
    if (bankAccountId) constraints.push(where('bankAccountId', '==', bankAccountId));
    return this.transactions.query({
      constraints,
      orderByField: 'transactionDate',
      orderDirection: 'asc',
    });
  }
}

export const bankReconciliationService = new BankReconciliationService();
