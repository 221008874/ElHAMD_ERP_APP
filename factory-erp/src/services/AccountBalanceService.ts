import { where, doc } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import { db } from '../lib/firebase';
import type { AccountBalance } from '../types/firebase/account_balances';
import type { Account } from '../types/firebase/accounts';
import type { JournalLine } from '../types/firebase/journal_entries';
import type { TransactionContext, BatchContext } from './TransactionContext';

/**
 * Manages denormalized account balances per fiscal period.
 *
 * Balances are updated atomically when journal entries are posted.
 * They are the single source of truth for all accounting reports
 * (Trial Balance, GL, BS, IS).
 */
export class AccountBalanceService extends BaseService<AccountBalance> {
  private static instance: AccountBalanceService;

  private constructor() {
    super(COLLECTIONS.ACCOUNT_BALANCES);
  }

  static getInstance(): AccountBalanceService {
    if (!AccountBalanceService.instance) {
      AccountBalanceService.instance = new AccountBalanceService();
    }
    return AccountBalanceService.instance;
  }

  /**
   * Upsert balance records for all accounts affected by a journal entry.
   * When a TransactionContext is provided, all reads/writes go through
   * the Firestore transaction for isolation. Without ctx, falls back to
   * standalone operations (use only outside a transaction).
   *
   * @param periodId - the fiscal period ID
   * @param lines - the journal entry lines
   * @param accounts - the resolved Account objects (same order as unique accountIds)
   * @param ctx - optional Firestore transaction context for atomic reads/writes
   */
  async upsertBalances(
    periodId: string,
    lines: JournalLine[],
    accounts: (Account | null)[],
    ctx?: TransactionContext | BatchContext,
  ): Promise<void> {
    const accountMap = new Map<string, Account>();
    for (const acc of accounts) {
      if (acc) accountMap.set(acc.id, acc);
    }

    // Aggregate debit/credit per account
    const aggMap = new Map<string, { debit: number; credit: number }>();
    for (const line of lines) {
      const existing = aggMap.get(line.accountId) ?? { debit: 0, credit: 0 };
      existing.debit += line.debit;
      existing.credit += line.credit;
      aggMap.set(line.accountId, existing);
    }

    // Upsert each balance
    for (const [accountId, agg] of aggMap) {
      const balanceId = `${accountId}_${periodId}`;
      const acc = accountMap.get(accountId);
      const accountCode = acc?.code ?? '';
      const accountName = acc?.name ?? '';

      if (ctx && 'get' in ctx) {
        // Transactional path: use ctx.get / ctx.set / ctx.update
        const balanceRef = doc(db, COLLECTIONS.ACCOUNT_BALANCES, balanceId);
        const snapshot = await ctx.get(balanceRef);
        const existing = snapshot.exists() ? snapshot.data() as AccountBalance : null;

        if (existing) {
          const newPeriodDebit = existing.periodDebit + agg.debit;
          const newPeriodCredit = existing.periodCredit + agg.credit;
          const closingDebit = existing.openingDebit + newPeriodDebit;
          const closingCredit = existing.openingCredit + newPeriodCredit;
          const netBalance = closingDebit - closingCredit;
          ctx.update(balanceRef, {
            periodDebit: newPeriodDebit,
            periodCredit: newPeriodCredit,
            closingDebit,
            closingCredit,
            netBalance,
            balanceSide: netBalance >= 0 ? 'debit' : 'credit',
          });
        } else {
          ctx.set(balanceRef, {
            id: balanceId,
            accountId,
            accountCode,
            accountName,
            periodId,
            openingDebit: 0,
            openingCredit: 0,
            periodDebit: agg.debit,
            periodCredit: agg.credit,
            closingDebit: agg.debit,
            closingCredit: agg.credit,
            netBalance: agg.debit - agg.credit,
            balanceSide: (agg.debit - agg.credit) >= 0 ? 'debit' : 'credit',
          });
        }
      } else {
        // Non-transactional fallback (standalone operations)
        const existing = await this.getById(balanceId);
        if (existing) {
          const newPeriodDebit = existing.periodDebit + agg.debit;
          const newPeriodCredit = existing.periodCredit + agg.credit;
          const closingDebit = existing.openingDebit + newPeriodDebit;
          const closingCredit = existing.openingCredit + newPeriodCredit;
          const netBalance = closingDebit - closingCredit;
          await this.update(balanceId, {
            periodDebit: newPeriodDebit,
            periodCredit: newPeriodCredit,
            closingDebit,
            closingCredit,
            netBalance,
            balanceSide: netBalance >= 0 ? 'debit' : 'credit',
          });
        } else {
          await this.create({
            id: balanceId,
            accountId,
            accountCode,
            accountName,
            periodId,
            openingDebit: 0,
            openingCredit: 0,
            periodDebit: agg.debit,
            periodCredit: agg.credit,
            closingDebit: agg.debit,
            closingCredit: agg.credit,
            netBalance: agg.debit - agg.credit,
            balanceSide: (agg.debit - agg.credit) >= 0 ? 'debit' : 'credit',
          } as unknown as Partial<AccountBalance> & Record<string, unknown>);
        }
      }
    }
  }

  /**
   * Carry forward opening balances from a closed period to the next period.
   * Called when a period is closed.
   */
  async carryForward(closedPeriodId: string, nextPeriodId: string): Promise<void> {
    const closedBalances = await this.getByPeriod(closedPeriodId);

    for (const bal of closedBalances) {
      const balanceId = `${bal.accountId}_${nextPeriodId}`;
      const closingDebit = bal.closingDebit;
      const closingCredit = bal.closingCredit;

      await this.create({
        id: balanceId,
        accountId: bal.accountId,
        accountCode: bal.accountCode,
        accountName: bal.accountName,
        periodId: nextPeriodId,
        openingDebit: closingDebit,
        openingCredit: closingCredit,
        periodDebit: 0,
        periodCredit: 0,
        closingDebit,
        closingCredit,
        netBalance: closingDebit - closingCredit,
        balanceSide: (closingDebit - closingCredit) >= 0 ? 'debit' : 'credit',
      } as unknown as Partial<AccountBalance> & Record<string, unknown>);
    }
  }

  /** Get all balances for a given period. */
  async getByPeriod(periodId: string): Promise<AccountBalance[]> {
    return this.query({
      constraints: [where('periodId', '==', periodId)],
      orderByField: 'accountCode',
    });
  }

  /** Get balance for a specific account in a specific period. */
  async getByAccountAndPeriod(accountId: string, periodId: string): Promise<AccountBalance | null> {
    const balanceId = `${accountId}_${periodId}`;
    return this.getById(balanceId);
  }

  /** Get the latest period with a balance for a given account. */
  async getLatestBalance(accountId: string): Promise<AccountBalance | null> {
    const balances = await this.query({
      constraints: [where('accountId', '==', accountId)],
      orderByField: 'periodId',
      orderDirection: 'desc',
      limitCount: 1,
    });
    return balances[0] ?? null;
  }

  /**
   * Compute the running balance for an account across multiple periods.
   * Useful for general ledger reports spanning multiple periods.
   */
  async getRunningBalance(accountId: string, upToPeriodId: string): Promise<{
    totalDebit: number;
    totalCredit: number;
    netBalance: number;
    balanceSide: 'debit' | 'credit';
  }> {
    const balances = await this.query({
      constraints: [
        where('accountId', '==', accountId),
        where('periodId', '<=', upToPeriodId),
      ],
      orderByField: 'periodId',
    });

    let totalDebit = 0;
    let totalCredit = 0;
    for (const b of balances) {
      totalDebit += b.periodDebit;
      totalCredit += b.periodCredit;
    }

    const netBalance = totalDebit - totalCredit;
    return {
      totalDebit,
      totalCredit,
      netBalance,
      balanceSide: netBalance >= 0 ? 'debit' : 'credit',
    };
  }

  /**
   * Check if an account has any non-zero balance across any period.
   * Used by AccountingService.deleteAccount guard.
   */
  async hasNonZeroBalance(accountId: string): Promise<boolean> {
    const balances = await this.query({
      constraints: [where('accountId', '==', accountId)],
    });
    return balances.some(b => Math.abs(b.netBalance) > 0.005);
  }
}

export const accountBalanceService = AccountBalanceService.getInstance();
