import { where, doc, type DocumentSnapshot } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import { db } from '../lib/firebase';
import type { AccountBalance } from '../types/firebase/account_balances';
import type { Account } from '../types/firebase/accounts';
import type { JournalEntry, JournalLine } from '../types/firebase/journal_entries';
import type { TransactionContext } from './TransactionContext';
import { runBusinessTransaction } from './TransactionContext';
import { tryToMillis } from './dateCompatibility';
import type { FiscalPeriod } from '../types/firebase/fiscal_periods';

/**
 * Manages the denormalized (cached) account balances per fiscal period.
 *
 * The authoritative ledger is journal_entries; reports are derived from
 * posted journal lines. account_balances is a denormalized mirror of
 * those movements, kept in sync atomically when journal entries are
 * posted or reversed. It is NOT the single source of truth for reports.
 *
 * Concurrency contract: balance updates MUST run inside a Firestore
 * transaction (via a TransactionContext, which can read). The delta for
 * an account is read with ctx.get and written with ctx.set/ctx.update
 * within the same transaction, so concurrent posts/reversals serialize
 * on the balance document and never lose an update. Write-only contexts
 * (BatchContext) are intentionally rejected because they cannot read the
 * current balance and would silently bypass snapshot isolation.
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
   *
   * Thin wrapper over `upsertBalancesBatch` for a single accounting period.
   * MUST be called inside a Firestore transaction: the current balance is
   * read with ctx.get and written with ctx.set/ctx.update within the same
   * transaction for snapshot isolation. This is what makes concurrent
   * post/reverse operations safe (no lost updates). There is intentionally
   * NO non-transactional fallback — reading and writing a balance outside
   * a transaction is a read-modify-write race.
   *
   * @param periodId - the fiscal period ID
   * @param lines - the journal entry lines
   * @param accounts - the resolved Account objects (same order as unique accountIds)
   * @param ctx - the active Firestore transaction context (read-capable)
   */
  async upsertBalances(
    periodId: string,
    lines: JournalLine[],
    accounts: (Account | null)[],
    ctx: TransactionContext,
  ): Promise<void> {
    await this.upsertBalancesBatch([{ periodId, lines }], accounts, ctx);
  }

  /**
   * Upsert balance records for multiple (periodId, lines) groups inside a
   * single Firestore transaction.
   *
   * All balance documents are read FIRST (one Promise.all over ctx.get) and
   * only then written. Firestore requires every transaction read to precede
   * every transaction write, so a call within a larger business transaction
   * (e.g. `postInvoice` reversing several accruals and posting the supplier
   * entry) never interleaves a read after a write. Aggregation is keyed by
   * (accountId, periodId), so the same account appearing across several
   * groups is accumulated once and written once — the caller's other read
   * checks must also happen before this method's first write.
   *
   * @param groups - `{ periodId, lines }` tuples to aggregate into balances
   * @param accounts - the resolved Account objects (all unique line accountIds)
   * @param ctx - the active Firestore transaction context (read-capable)
   */
  async upsertBalancesBatch(
    groups: Array<{ periodId: string; lines: JournalLine[] }>,
    accounts: (Account | null)[],
    ctx: TransactionContext,
    preloadedSnapshots?: ReadonlyMap<string, DocumentSnapshot<unknown>>,
  ): Promise<void> {
    const accountMap = new Map<string, Account>();
    for (const acc of accounts) {
      if (acc) accountMap.set(acc.id, acc);
    }

    // Aggregate debit/credit per (accountId, periodId) across all groups.
    const aggMap = new Map<string, { accountId: string; periodId: string; debit: number; credit: number }>();
    for (const group of groups) {
      for (const line of group.lines) {
        const key = `${line.accountId}_${group.periodId}`;
        const existing = aggMap.get(key) ?? {
          accountId: line.accountId,
          periodId: group.periodId,
          debit: 0,
          credit: 0,
        };
        existing.debit += line.debit;
        existing.credit += line.credit;
        aggMap.set(key, existing);
      }
    }

    // READ phase: all balances first, before any write.
    const reads = await Promise.all(
      [...aggMap.entries()].map(async ([key, agg]) => {
        const balanceRef = doc(db, COLLECTIONS.ACCOUNT_BALANCES, key);
        const snapshot = preloadedSnapshots?.get(key) ?? await ctx.get(balanceRef);
        return { key, agg, balanceRef, snapshot };
      }),
    );

    // WRITE phase.
    for (const { key, agg, balanceRef, snapshot } of reads) {
      const existing = snapshot.exists() ? snapshot.data() as AccountBalance : null;
      const acc = accountMap.get(agg.accountId);
      const accountCode = acc?.code ?? '';
      const accountName = acc?.name ?? '';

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
          id: key,
          accountId: agg.accountId,
          accountCode,
          accountName,
          periodId: agg.periodId,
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
    }
  }

  /**
   * Carry forward closing balances from a closed period into the opening
   * balances of the next period (cache operation — the authoritative
   * carry-over of account balances is implicit in the journal entries).
   * Behavior is preserved: each closed-period balance becomes a
   * next-period record with opening == prior closing and empty movement.
   *
   * Runs as one transaction PER balance (read-then-write), so it is
   * idempotent and can never overwrite a balance the next period already has:
   * the old implementation used a blind `setDoc` through `createWithId`, which
   * silently replaced live next-period figures if it was ever run twice.
   * It writes the composite id (accountId_periodId) so the carried record is
   * reachable via getByAccountAndPeriod.
   */
  async carryForward(closedPeriodId: string, nextPeriodId: string): Promise<void> {
    const closedBalances = await this.getByPeriod(closedPeriodId);

    for (const bal of closedBalances) {
      const balanceId = `${bal.accountId}_${nextPeriodId}`;
      const closingDebit = bal.closingDebit;
      const closingCredit = bal.closingCredit;

      await runBusinessTransaction({
        operation: async (ctx) => {
          const ref = ctx.docRef(COLLECTIONS.ACCOUNT_BALANCES, balanceId);
          const snap = await ctx.get(ref);
          // Already carried (or already has movement): leave it untouched.
          if (snap.exists()) return;
          ctx.set(ref, {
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
          });
        },
      });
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

  /**
   * Fiscal period start (epoch millis) by period id.
   *
   * `periodId` is a Firestore auto-id, NOT a chronological key, so ordering or
   * range-filtering balances by it (as this service used to) is meaningless.
   * Read through a local BaseService rather than FiscalPeriodService: the latter
   * imports JournalService -> AccountingService -> this service, and importing it
   * here would close that cycle.
   */
  private async periodStartMillis(): Promise<Map<string, number>> {
    const periods = await new BaseService<FiscalPeriod>(COLLECTIONS.FISCAL_PERIODS).getAll();
    const map = new Map<string, number>();
    for (const period of periods) {
      const ms = tryToMillis(period.startDate);
      if (ms !== null) map.set(period.id, ms);
    }
    return map;
  }

  /** Get the latest period with a balance for a given account. */
  async getLatestBalance(accountId: string): Promise<AccountBalance | null> {
    const balances = await this.query({ constraints: [where('accountId', '==', accountId)] });
    if (balances.length === 0) return null;
    const chronology = await this.periodStartMillis();
    balances.sort(
      (a, b) => (chronology.get(b.periodId) ?? 0) - (chronology.get(a.periodId) ?? 0)
        || b.periodId.localeCompare(a.periodId),
    );
    return balances[0] ?? null;
  }

  /**
   * Compute the running balance for an account across multiple periods.
   * Useful for general ledger reports spanning multiple periods.
   *
   * Periods are compared by their START DATE, not by their auto-generated id.
   */
  async getRunningBalance(accountId: string, upToPeriodId: string): Promise<{
    totalDebit: number;
    totalCredit: number;
    netBalance: number;
    balanceSide: 'debit' | 'credit';
  }> {
    const chronology = await this.periodStartMillis();
    const cutoff = chronology.get(upToPeriodId);
    const balances = await this.query({ constraints: [where('accountId', '==', accountId)] });

    const included = cutoff === undefined
      // Unknown period id: keep the old lexical behaviour rather than silently
      // dropping every balance.
      ? balances.filter((b) => b.periodId <= upToPeriodId)
      : balances.filter((b) => (chronology.get(b.periodId) ?? 0) <= cutoff);

    let totalDebit = 0;
    let totalCredit = 0;
    for (const b of included) {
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

  /**
   * Reconcile the denormalized account_balances cache against the
   * authoritative journal entries for a period.
   *
   * `entries` are the posted journal entries whose entryDate falls within
   * the period (the caller fetches them via JournalService — this service
   * deliberately does not import JournalService, to avoid a service
   * cycle). Only entries with status 'posted' are counted; line debit and
   * credit are summed per account and compared against the stored balance
   * for the same account + period.
   *
   * A balance is considered in sync when, within a small tolerance:
   *  - its periodDebit matches the journal-derived period debit, and
   *  - its periodCredit matches the journal-derived period credit, and
   *  - its netBalance equals openingDebit - openingCredit + period movement
   *    (i.e. its own opening plus this period's movement).
   *
   * Returns a list of mismatches (empty when reconciled).
   */
  async reconcile(
    periodId: string,
    entries: JournalEntry[],
    tolerance = 0.005,
  ): Promise<BalanceMismatch[]> {
    // Journal-derived period movement per account (posted entries only).
    const derived = new Map<string, { debit: number; credit: number }>();
    for (const entry of entries) {
      if (entry.status !== 'posted') continue;
      for (const line of entry.lines) {
        const cur = derived.get(line.accountId) ?? { debit: 0, credit: 0 };
        cur.debit += line.debit;
        cur.credit += line.credit;
        derived.set(line.accountId, cur);
      }
    }

    const balances = await this.getByPeriod(periodId);
    const mismatches: BalanceMismatch[] = [];

    for (const bal of balances) {
      const expected = derived.get(bal.accountId) ?? { debit: 0, credit: 0 };
      const expectedNet =
        bal.openingDebit - bal.openingCredit + (expected.debit - expected.credit);
      const actualNet = bal.closingDebit - bal.closingCredit;

      const debitDiffers = Math.abs(expected.debit - bal.periodDebit) > tolerance;
      const creditDiffers = Math.abs(expected.credit - bal.periodCredit) > tolerance;
      const netDiffers = Math.abs(expectedNet - actualNet) > tolerance;

      if (debitDiffers || creditDiffers || netDiffers) {
        mismatches.push({
          accountId: bal.accountId,
          accountCode: bal.accountCode,
          periodId: bal.periodId,
          expectedPeriodDebit: expected.debit,
          actualPeriodDebit: bal.periodDebit,
          expectedPeriodCredit: expected.credit,
          actualPeriodCredit: bal.periodCredit,
          expectedNetBalance: expectedNet,
          actualNetBalance: actualNet,
        });
      }
    }

    return mismatches;
  }
}

/** A single account/period where the cache disagrees with the journals. */
export interface BalanceMismatch {
  accountId: string;
  accountCode: string;
  periodId: string;
  expectedPeriodDebit: number;
  actualPeriodDebit: number;
  expectedPeriodCredit: number;
  actualPeriodCredit: number;
  expectedNetBalance: number;
  actualNetBalance: number;
}

export const accountBalanceService = AccountBalanceService.getInstance();
