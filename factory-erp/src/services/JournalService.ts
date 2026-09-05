import { Permissions } from '../constants/permissions';
import { where, Timestamp, doc } from 'firebase/firestore';
import { BaseEntityService } from './BaseEntityService';
import { AuthorizationService } from './AuthorizationService';
import { runBusinessTransaction, runBusinessBatch, type TransactionContext } from './TransactionContext';
import { documentNumberService } from './DocumentNumberService';
import { accountingService, accountingSettingsService } from './AccountingService';
import { fiscalPeriodService } from './FiscalPeriodService';
import { accountBalanceService } from './AccountBalanceService';
import { COLLECTIONS } from '../constants/collections';
import type {
  JournalEntry,
  JournalEntryCreate,
  JournalEntryUpdate,
  JournalEntryStatus,
  JournalLine,
  JournalEntryPostResult,
} from '../types/firebase/journal_entries';
import type { Account } from '../types/firebase/accounts';

export class JournalService extends BaseEntityService<JournalEntry> {
  private static instance: JournalService;

  private constructor() {
    super(COLLECTIONS.JOURNAL_ENTRIES);
  }

  static getInstance(): JournalService {
    if (!JournalService.instance) {
      JournalService.instance = new JournalService();
    }
    return JournalService.instance;
  }

  /** Get all posted journal entries, ordered by entryDate desc. */
  async getPostedEntries(): Promise<JournalEntry[]> {
    return this.query({
      constraints: [where('status', '==', 'posted')],
      orderByField: 'entryDate',
      orderDirection: 'desc',
    });
  }

  /** Get draft journal entries. */
  async getDraftEntries(): Promise<JournalEntry[]> {
    return this.query({
      constraints: [where('status', '==', 'draft')],
      orderByField: 'entryDate',
      orderDirection: 'desc',
    });
  }

  /** Get entries by source document (e.g., all entries for a given GR). */
  async getEntriesBySource(sourceDocumentId: string): Promise<JournalEntry[]> {
    return this.query({
      constraints: [where('sourceDocumentId', '==', sourceDocumentId)],
      orderByField: 'entryDate',
      orderDirection: 'desc',
    });
  }

  /** Get all posted entries within a date range (inclusive). */
  async getPostedEntriesByDateRange(from: Date, to: Date): Promise<JournalEntry[]> {
    return this.query({
      constraints: [
        where('status', '==', 'posted'),
        where('entryDate', '>=', Timestamp.fromDate(from)),
        where('entryDate', '<=', Timestamp.fromDate(to)),
      ],
      orderByField: 'entryDate',
      orderDirection: 'asc',
    });
  }

  /** Create a draft journal entry. */
  async createDraft(data: JournalEntryCreate): Promise<JournalEntry> {
    await AuthorizationService.requirePermission(Permissions.ACCOUNTING_WRITE);

    const entryNumber = await documentNumberService.next('JE');

    return runBusinessBatch({
      operation: async (ctx) => {
        const ref = doc(ctx.collectionRef(COLLECTIONS.JOURNAL_ENTRIES));

        const linesWithId: JournalLine[] = data.lines.map((l, idx) => ({
          ...l,
          id: `line-${idx + 1}`,
        }));

        const totalDebit = linesWithId.reduce((sum, l) => sum + l.debit, 0);
        const totalCredit = linesWithId.reduce((sum, l) => sum + l.credit, 0);

        if (Math.abs(totalDebit - totalCredit) > 0.005) {
          throw new Error('Journal entry must balance: total debit must equal total credit');
        }

        const settings = await accountingSettingsService.getSettings();
        const currency = settings?.currency ?? 'SAR';

        const docData = {
          entryNumber,
          entryDate: Timestamp.fromDate(data.entryDate),
          status: 'draft' as JournalEntryStatus,
          sourceModule: data.sourceModule,
          sourceDocumentId: data.sourceDocumentId,
          sourceDocumentType: data.sourceDocumentType,
          description: data.description,
          currency,
          lines: linesWithId,
          totalDebit,
          totalCredit,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
          deletedAt: undefined,
        };

        ctx.set(ref, docData);
        return { id: ref.id, ...docData } as JournalEntry;
      },
      audit: {
        action: 'JOURNAL_ENTRY_CREATED',
        resource: COLLECTIONS.JOURNAL_ENTRIES,
        resourceId: (r) => r.id,
        metadata: { entryNumber, sourceModule: data.sourceModule, sourceDocumentId: data.sourceDocumentId },
      },
    });
  }

  /** Update a draft journal entry (only draft entries can be updated). */
  async updateDraft(id: string, data: JournalEntryUpdate, userId: string, userEmail: string): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.ACCOUNTING_WRITE);

    const existing = await this.getById(id);
    if (!existing) throw new Error('Journal entry not found');
    if (existing.status !== 'draft') throw new Error('Only draft journal entries can be updated');

    const linesWithId: JournalLine[] = (data.lines ?? existing.lines).map((l, idx) => ({
      ...l,
      id: `line-${idx + 1}`,
    }));

    const totalDebit = linesWithId.reduce((sum, l) => sum + l.debit, 0);
    const totalCredit = linesWithId.reduce((sum, l) => sum + l.credit, 0);
    if (Math.abs(totalDebit - totalCredit) > 0.005) {
      throw new Error('Journal entry must balance: total debit must equal total credit');
    }

    const payload: Record<string, unknown> = {
      lines: linesWithId,
      totalDebit,
      totalCredit,
      updatedAt: Timestamp.now(),
    };
    if (data.entryDate) payload.entryDate = Timestamp.fromDate(data.entryDate);
    if (data.description) payload.description = data.description;

    await this.updateWithAudit(id, payload, userId, userEmail);
  }

  /** Post (finalize) a draft journal entry. Immutable after posting. */
  async postEntry(id: string): Promise<JournalEntryPostResult> {
    const existing = await this.getById(id);
    if (!existing) throw new Error('Journal entry not found');
    if (existing.status !== 'draft') throw new Error('Only draft entries can be posted');

    await AuthorizationService.requirePermission(Permissions.ACCOUNTING_POST);

    // Validate fiscal period is open
    const entryDate = (existing.entryDate as Timestamp).toDate();
    const period = await fiscalPeriodService.requireOpenPeriod(entryDate);

    // Validate all lines reference valid posting accounts
    const accountIds = [...new Set(existing.lines.map((l) => l.accountId))];
    const accounts = await Promise.all(accountIds.map((aId) => accountingService.getById(aId)));
    for (const [idx, acc] of accounts.entries()) {
      if (!acc) throw new Error(`Account not found: ${accountIds[idx]}`);
      if (acc.isGroup || !acc.allowPosting) {
        throw new Error(`Account ${acc.code} - ${acc.name} is not a posting account`);
      }
      if (!acc.isActive) {
        throw new Error(`Account ${acc.code} - ${acc.name} is not active`);
      }
    }

    // Build affected accounts list for audit
    const affectedAccounts = existing.lines.map((l) => {
      const acc = accounts.find((acct): acct is Account => acct !== null && acct.id === l.accountId);
      return {
        accountId: l.accountId,
        accountCode: acc?.code ?? l.accountCode,
        debit: l.debit,
        credit: l.credit,
      };
    });

    await runBusinessTransaction({
      operation: async (ctx) => {
        // Re-read inside the transaction: concurrent post calls both see
        // 'draft' outside, but only the first commits 'posted'. The second
        // transaction fails here and is rolled back, preventing a double-post.
        const ref = ctx.docRef(COLLECTIONS.JOURNAL_ENTRIES, id);
        const snap = await ctx.get(ref);
        const fresh = snap.data();
        if (!fresh) throw new Error('Journal entry not found');
        if (fresh.status !== 'draft') throw new Error('Only draft entries can be posted');

        // Mark entry as posted
        ctx.update(ref, {
          status: 'posted',
          updatedAt: Timestamp.now(),
        });

        // Upsert account balances within the same transaction
        await accountBalanceService.upsertBalances(
          period.id,
          fresh.lines,
          accounts,
          ctx,
        );
      },
      audit: {
        action: 'JOURNAL_ENTRY_POSTED',
        resource: COLLECTIONS.JOURNAL_ENTRIES,
        resourceId: id,
        metadata: {
          entryNumber: existing.entryNumber,
          totalDebit: existing.totalDebit,
          periodId: period.id,
          affectedAccounts: affectedAccounts.map((a) => ({
            accountId: a.accountId,
            accountCode: a.accountCode,
            debit: a.debit,
            credit: a.credit,
          })),
        },
      },
    });

    return {
      entry: { ...existing, status: 'posted' },
      affectedAccounts,
    };
  }

  /**
   * Reverse a posted entry by creating a new reversing entry.
   *
   * When a `ctx` is supplied, the reversal writes (reversal doc, original
   * mark, balance upsert, audit) are performed inside the CALLER's
   * transaction — so a caller that reverses within its own business
   * transaction (`reversePayment`, `postInvoice`) is fully atomic. Without
   * `ctx` the reversal runs in its own transaction.
   */
  async reverseEntry(id: string, reversalDate: Date, ctx?: TransactionContext): Promise<JournalEntry> {
    const original = await this.getById(id);
    if (!original) throw new Error('Journal entry not found');
    if (original.status !== 'posted') throw new Error('Only posted entries can be reversed');
    if (original.reversedByEntryId) throw new Error('Entry already reversed');

    await AuthorizationService.requirePermission(Permissions.ACCOUNTING_POST);

    // Validate reversal date falls within an open period
    await fiscalPeriodService.requireOpenPeriod(reversalDate);

    // Build reversing lines (swap debit/credit)
    const reversingLines: JournalLine[] = original.lines.map((l, idx) => ({
      ...l,
      id: `rev-line-${idx + 1}`,
      debit: l.credit,
      credit: l.debit,
      description: `Reversal of ${original.entryNumber}: ${l.description ?? ''}`.trim(),
    }));

    const reversalNumber = await documentNumberService.next('JE');

    // Resolve accounts for balance upsert
    const accountIds = [...new Set(original.lines.map((l) => l.accountId))];
    const accounts = await Promise.all(accountIds.map((aId) => accountingService.getById(aId)));
    const reversalPeriod = await fiscalPeriodService.requireOpenPeriod(reversalDate);

    const reversalOperation = async (tx: TransactionContext): Promise<JournalEntry> => {
      // Re-read inside the transaction to prevent concurrent double-reversal
      // (both callers see 'posted' outside; only the first commits 'reversed').
      const originalRef = tx.docRef(COLLECTIONS.JOURNAL_ENTRIES, original.id);
      const originalSnap = await tx.get(originalRef);
      const freshOriginal = originalSnap.data();
      if (!freshOriginal) throw new Error('Journal entry not found');
      if (freshOriginal.status !== 'posted') throw new Error('Only posted entries can be reversed');
      if (freshOriginal.reversedByEntryId) throw new Error('Entry already reversed');

      const ref = doc(tx.collectionRef(COLLECTIONS.JOURNAL_ENTRIES));
      const docData = {
        entryNumber: reversalNumber,
        entryDate: Timestamp.fromDate(reversalDate),
        status: 'posted' as JournalEntryStatus,
        sourceModule: original.sourceModule,
        sourceDocumentId: original.sourceDocumentId,
        sourceDocumentType: original.sourceDocumentType,
        description: `Reversal of ${original.entryNumber}: ${original.description}`,
        currency: original.currency,
        lines: reversingLines,
        totalDebit: original.totalCredit,
        totalCredit: original.totalDebit,
        reversesEntryId: original.id,
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
        deletedAt: undefined,
      };
      tx.set(ref, docData);

      // Mark original as reversed
      tx.update(originalRef, {
        reversedByEntryId: ref.id,
        status: 'reversed',
        updatedAt: Timestamp.now(),
      });

      // Upsert balances for the reversal (transactional path — BatchContext
      // cannot read, so a batch would silently bypass isolation here).
      await accountBalanceService.upsertBalances(
        reversalPeriod.id,
        reversingLines,
        accounts,
        tx,
      );

      tx.addAuditEntry('JOURNAL_ENTRY_REVERSED', COLLECTIONS.JOURNAL_ENTRIES, ref.id, {
        originalEntryNumber: original.entryNumber,
        reversalEntryNumber: reversalNumber,
      });

      return { id: ref.id, ...docData } as JournalEntry;
    };

    if (ctx) {
      return reversalOperation(ctx);
    }

    return runBusinessTransaction({
      operation: reversalOperation,
    });
  }

}

export const journalService = JournalService.getInstance();