import { where, Timestamp, type QueryConstraint, doc } from 'firebase/firestore';
import { BaseEntityService } from './BaseEntityService';
import { BaseService } from './BaseService';
import { AuthorizationService } from './AuthorizationService';
import { runBusinessBatch, runBusinessTransaction } from './TransactionContext';
import { accountingEventHandler } from './AccountingEventHandler';
import { accountingService, accountingSettingsService } from './AccountingService';
import { accountBalanceService } from './AccountBalanceService';
import { journalService } from './JournalService';
import { fiscalPeriodService } from './FiscalPeriodService';
import { COLLECTIONS } from '../constants/collections';
import { Permissions } from '../constants/permissions';
import { AccountingPostingError } from '../types/errors';
import type { Asset } from '../types/firebase/assets';
import type { DepreciationRun, DepreciationRunLine, DepreciationRunCreate } from '../types/firebase/assets';
import type { Account } from '../types/firebase/accounts';
import type { JournalLine, JournalEntryStatus } from '../types/firebase/journal_entries';
import { documentNumberService } from './DocumentNumberService';
import { tryToMillis } from './dateCompatibility';

/**
 * Exclusive end of a `YYYY-MM` period: the first instant of the next month.
 * Returns null when the period string is not in that shape, in which case the
 * date filter is skipped rather than guessing a window.
 */
function periodEndExclusive(period: string): number | null {
  const m = /^(\d{4})-(\d{2})$/.exec(period.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12) return null;
  return new Date(year, month, 1).getTime();
}

/**
 * DepreciationService — calculates and posts depreciation runs.
 *
 * Supports straight-line: annual_depreciation = (cost - salvage) / useful_life
 * Period depreciation = annual / 12 (monthly) or annual (yearly).
 * Declining balance: rate = 2 / useful_life; period_dep = book_value × rate / periods_per_year.
 */
export class DepreciationService extends BaseEntityService<DepreciationRun> {
  private static instance: DepreciationService;
  private readonly assets: BaseService<Asset>;

  private constructor() {
    super(COLLECTIONS.DEPRECIATION_RUNS);
    this.assets = new BaseService<Asset>(COLLECTIONS.ASSETS);
  }

  static getInstance(): DepreciationService {
    if (!DepreciationService.instance) {
      DepreciationService.instance = new DepreciationService();
    }
    return DepreciationService.instance;
  }

  /** List depreciation runs. */
  async listRuns(params: { period?: string; status?: string; limit?: number } = {}): Promise<DepreciationRun[]> {
    const constraints: QueryConstraint[] = [];
    if (params.period) constraints.push(where('period', '==', params.period));
    if (params.status) constraints.push(where('status', '==', params.status));
    return this.query({
      constraints,
      orderByField: 'runDate',
      orderDirection: 'desc',
      limitCount: params.limit ?? 50,
    });
  }

  /** Calculate depreciation lines for a set of assets. */
  async calculateLines(params: { assetIds?: string[]; period: string }): Promise<DepreciationRunLine[]> {
    const constraints: QueryConstraint[] = [where('status', '==', 'active')];
    const allAssets = await this.assets.query({
      constraints,
      orderByField: 'assetTag',
      orderDirection: 'asc',
      limitCount: 500,
    });

    const targetAssets = params.assetIds
      ? allAssets.filter(a => params.assetIds!.includes(a.id))
      : allAssets;

    // An asset cannot be depreciated before it exists. Without this window the
    // run depreciated every `status == 'active'` asset, including ones bought
    // AFTER the run date -- charging a period for an asset that was not owned
    // during it, and silently overstating the period's expense. Depreciation
    // starts at `depreciationStartDate` when set (it may legitimately differ
    // from the purchase date), otherwise at `purchaseDate`.
    //
    // An asset with NEITHER date is kept: the filter must never drop an asset
    // merely because legacy data has no date, and guessing one would be worse
    // than the current behaviour.
    const periodEnd = periodEndExclusive(params.period);

    const lines: DepreciationRunLine[] = [];

    for (const asset of targetAssets) {
      if (periodEnd !== null) {
        const startMs = tryToMillis(asset.depreciationStartDate ?? asset.purchaseDate);
        if (startMs !== null && startMs >= periodEnd) continue;
      }

      const cost = asset.purchaseCost ?? 0;
      if (cost <= 0) continue;

      const usefulLife = asset.usefulLifeYears ?? 0;
      if (usefulLife <= 0) continue;

      const salvage = asset.salvageValue ?? 0;
      const method = asset.depreciationMethod ?? 'straight_line';
      const accumBefore = asset.accumulatedDepreciation ?? 0;

      // Skip fully depreciated assets
      const depreciableAmount = cost - salvage;
      if (accumBefore >= depreciableAmount - 0.005) continue;

      let depreciationAmount: number;

      if (method === 'straight_line') {
        const annualDepreciation = depreciableAmount / usefulLife;
        depreciationAmount = annualDepreciation / 12; // monthly
      } else {
        // Declining balance (double declining)
        const rate = 2 / usefulLife;
        const bookValue = cost - accumBefore;
        depreciationAmount = (bookValue * rate) / 12;
      }

      // Cap at remaining depreciable amount
      const remaining = depreciableAmount - accumBefore;
      depreciationAmount = Math.min(depreciationAmount, remaining);
      depreciationAmount = Math.round(depreciationAmount * 100) / 100; // round to 2 decimals

      if (depreciationAmount < 0.01) continue;

      const accumAfter = accumBefore + depreciationAmount;
      const bookValueAfter = cost - accumAfter;

      lines.push({
        assetId: asset.id,
        assetTag: asset.assetTag,
        assetName: asset.name,
        cost,
        salvageValue: salvage,
        usefulLifeYears: usefulLife,
        accumulatedBefore: accumBefore,
        depreciationAmount,
        accumulatedAfter: accumAfter,
        bookValueAfter,
        fullyDepreciated: accumAfter >= depreciableAmount - 0.005,
      });
    }

    return lines;
  }

  /**
   * Create a depreciation run (draft), calculate lines, and optionally post.
   */
  async createRun(data: DepreciationRunCreate): Promise<DepreciationRun> {
    await AuthorizationService.requirePermission(Permissions.ASSETS_WRITE);

    const lines = await this.calculateLines({ assetIds: data.assetIds, period: data.period });
    const totalAmount = lines.reduce((sum, l) => sum + l.depreciationAmount, 0);
    const runNumber = await documentNumberService.next('DR');

    return runBusinessBatch({
      operation: async (ctx) => {
        const ref = doc(ctx.collectionRef(COLLECTIONS.DEPRECIATION_RUNS));
        const docData: DepreciationRun = {
          id: ref.id,
          runNumber,
          runDate: Timestamp.fromDate(data.runDate),
          period: data.period,
          status: 'draft',
          lines,
          totalAmount,
          notes: data.notes,
          createdBy: ctx.userId,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
          deletedAt: undefined,
        };
        ctx.set(ref, docData);
        return docData;
      },
      audit: {
        action: 'DEPRECIATION_RUN_CREATED',
        resource: COLLECTIONS.DEPRECIATION_RUNS,
        resourceId: (r) => r.id,
        metadata: { runNumber, period: data.period, totalAmount, lineCount: lines.length },
      },
    });
  }

  private assertBalanced(lines: JournalLine[]): void {
    const totalDebit = lines.reduce((sum, line) => sum + line.debit, 0);
    const totalCredit = lines.reduce((sum, line) => sum + line.credit, 0);
    if (Math.abs(totalDebit - totalCredit) > 0.005) {
      throw new AccountingPostingError('Depreciation journal entry must balance.', 'unbalancedJournalEntry');
    }
  }

  private async getPostingAccounts(lines: JournalLine[]): Promise<Account[]> {
    const accountIds = [...new Set(lines.map((line) => line.accountId))];
    const accounts = await Promise.all(accountIds.map((accountId) => accountingService.getById(accountId)));
    for (const [index, account] of accounts.entries()) {
      if (!account) throw new AccountingPostingError(`Account not found: ${accountIds[index]}`, 'accountMissing');
      if (account.isGroup || !account.allowPosting) {
        throw new AccountingPostingError(`Account ${account.code} - ${account.name} is not a posting account`, 'accountNotPostable');
      }
      if (!account.isActive) {
        throw new AccountingPostingError(`Account ${account.code} - ${account.name} is not active`, 'accountInactive');
      }
    }
    return accounts as Account[];
  }

  private runDate(run: DepreciationRun): Date {
    return run.runDate instanceof Date ? run.runDate : run.runDate.toDate();
  }

  async postRun(id: string): Promise<DepreciationRun> {
    await AuthorizationService.requireAllPermissions([
      Permissions.ASSETS_WRITE,
      Permissions.ACCOUNTING_WRITE,
      Permissions.ACCOUNTING_POST,
    ]);

    const run = await this.getById(id);
    if (!run) throw new Error('Depreciation run not found');
    if (run.status !== 'draft') throw new Error('Only draft runs can be posted');
    if (run.lines.length === 0) throw new Error('Depreciation run has no lines to post');

    const periodRuns = await this.query({ constraints: [where('period', '==', run.period)] });
    // Only a POSTED run owns the period. `reverseRun` releases its period claim,
    // so counting a reversed run as an owner made the period permanently
    // unpostable after a single reversal.
    if (periodRuns.some((candidate) => candidate.id !== id && candidate.status === 'posted')) {
      throw new Error(`Depreciation for period ${run.period} has already been posted`);
    }

    const existingEntries = await journalService.getEntriesBySource(id);
    const existing = existingEntries.find((entry) => entry.sourceDocumentType === 'depreciation');
    if (existing) {
      if (existing.status === 'posted') throw new Error('Depreciation run already has a posted journal entry');
      if (existing.status === 'reversed') throw new Error('Depreciation run journal entry is already reversed');
      throw new Error('Depreciation run already has a journal entry');
    }

    const settings = await accountingSettingsService.getSettings();
    if (!settings?.autoPostEnabled) {
      throw new AccountingPostingError(
        'Auto-posting is disabled. Enable in Accounting Settings or post journal entry manually.',
        'autoPostDisabled',
      );
    }

    const entryDate = this.runDate(run);
    const period = await fiscalPeriodService.requireOpenPeriod(entryDate);
    const entryNumber = await documentNumberService.next('JE');
    const resolved = await accountingEventHandler.resolveEntry({
      eventType: 'DEPRECIATION',
      sourceDocumentId: id,
      sourceModule: 'assets',
      description: `إهلاك ${run.period} - ${run.runNumber}`,
      entryDate,
      data: {
        period: run.period,
        lines: run.lines.map((line) => ({
          assetTag: line.assetTag,
          depreciationAmount: line.depreciationAmount,
        })),
      },
    });
    if (!resolved) {
      throw new AccountingPostingError(
        'Failed to post the accounting journal entry for this depreciation run.',
        'autoPostDisabledOrAccountMissing',
      );
    }

    const lines: JournalLine[] = resolved.lines.map((line, index) => ({ ...line, id: `line-${index + 1}` }));
    this.assertBalanced(lines);
    const accounts = await this.getPostingAccounts(lines);

    await runBusinessTransaction({
      operation: async (ctx) => {
        const runRef = ctx.docRef(COLLECTIONS.DEPRECIATION_RUNS, id);
        const runSnap = await ctx.get(runRef);
        const freshRun = runSnap.data() as DepreciationRun | undefined;
        if (!freshRun) throw new Error('Depreciation run not found');
        if (freshRun.status !== 'draft') throw new Error('Only draft runs can be posted');
        if (freshRun.journalEntryId) {
          const existingJournal = await ctx.get(ctx.docRef(COLLECTIONS.JOURNAL_ENTRIES, freshRun.journalEntryId));
          const entry = existingJournal.data() as { status?: string } | undefined;
          if (!entry || entry.status === 'posted' || entry.status === 'reversed' || entry.status === 'draft') {
            throw new Error('Depreciation run already has a journal entry');
          }
        }

        await fiscalPeriodService.requireOpenPeriodInTxn(ctx, period, entryDate);
        const periodRef = ctx.docRef(COLLECTIONS.FISCAL_PERIODS, period.id);
        const periodSnap = await ctx.get(periodRef);
        const periodData = periodSnap.data() as { depreciationPeriods?: Record<string, string> } | undefined;
        const periodOwner = periodData?.depreciationPeriods?.[freshRun.period];
        if (periodOwner && periodOwner !== id) {
          throw new Error(`Depreciation for period ${freshRun.period} has already been posted`);
        }
        const assetReads = await Promise.all(
          freshRun.lines.map(async (line) => {
            const assetRef = ctx.docRef(COLLECTIONS.ASSETS, line.assetId);
            const assetSnap = await ctx.get(assetRef);
            return { line, assetRef, asset: assetSnap.data() as Asset | undefined };
          }),
        );

        for (const { line, asset } of assetReads) {
          if (!asset) throw new Error(`Asset not found: ${line.assetId}`);
          if (Math.abs((asset.purchaseCost ?? 0) - line.cost) > 0.005) {
            throw new Error(`Asset cost changed since depreciation run ${id} was created`);
          }
          if (Math.abs((asset.accumulatedDepreciation ?? 0) - line.accumulatedBefore) > 0.005) {
            throw new Error(`Asset accumulated depreciation changed since run ${id} was created`);
          }
        }

        await accountBalanceService.upsertBalances(period.id, lines, accounts, ctx);
        ctx.update(periodRef, {
          depreciationPeriods: {
            ...(periodData?.depreciationPeriods ?? {}),
            [freshRun.period]: id,
          },
          updatedAt: Timestamp.now(),
        });

        const journalRef = doc(ctx.collectionRef(COLLECTIONS.JOURNAL_ENTRIES));
        ctx.set(journalRef, {
          entryNumber,
          entryDate: Timestamp.fromDate(entryDate),
          periodId: period.id,
          status: 'posted' as JournalEntryStatus,
          sourceModule: 'assets',
          sourceDocumentId: id,
          sourceDocumentType: 'depreciation',
          description: `إهلاك ${freshRun.period} - ${freshRun.runNumber}`,
          currency: resolved.currency,
          lines,
          totalDebit: lines.reduce((sum, line) => sum + line.debit, 0),
          totalCredit: lines.reduce((sum, line) => sum + line.credit, 0),
          postedBy: ctx.userId,
          postedAt: Timestamp.now(),
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
          deletedAt: undefined,
        });

        for (const { line, assetRef } of assetReads) {
          ctx.update(assetRef, {
            accumulatedDepreciation: line.accumulatedAfter,
            currentValue: line.bookValueAfter,
            updatedAt: Timestamp.now(),
          });
        }
        ctx.update(runRef, {
          status: 'posted',
          journalEntryId: journalRef.id,
          updatedAt: Timestamp.now(),
        });
        return { journalEntryId: journalRef.id };
      },
      audit: {
        action: 'DEPRECIATION_RUN_POSTED',
        resource: COLLECTIONS.DEPRECIATION_RUNS,
        resourceId: () => id,
        metadata: (result) => ({
          runNumber: run.runNumber,
          period: run.period,
          totalAmount: run.totalAmount,
          journalEntryId: result.journalEntryId,
          lineCount: run.lines.length,
        }),
      },
    });

    const updated = await this.getById(id);
    if (!updated) throw new Error('Run not found after update');
    return updated;
  }

  async reverseRun(id: string): Promise<DepreciationRun> {
    await AuthorizationService.requireAllPermissions([
      Permissions.ASSETS_WRITE,
      Permissions.ACCOUNTING_WRITE,
      Permissions.ACCOUNTING_POST,
    ]);

    const run = await this.getById(id);
    if (!run) throw new Error('Depreciation run not found');
    if (run.status !== 'posted') throw new Error('Only posted runs can be reversed');
    if (!run.journalEntryId) throw new Error('Depreciation run has no journal entry to reverse');

    const entry = await journalService.getById(run.journalEntryId);
    if (!entry) throw new Error('Depreciation journal entry not found');
    if (entry.status === 'reversed') throw new Error('Depreciation journal entry is already reversed');
    if (entry.status !== 'posted') throw new Error('Only posted journal entries can be reversed');

    const reversalDate = this.runDate(run);
    await fiscalPeriodService.requireOpenPeriod(reversalDate);
    const reversalNumber = await documentNumberService.next('JE');
    // The period document that `postRun` claimed. Its marker key is the run's
    // `period` string but the document lives at `period.id`, so resolve the same
    // period from the same date rather than guessing an id. Read outside the
    // transaction, matching the `requireOpenPeriod` pattern already used here.
    const claimedPeriod = await fiscalPeriodService.getPeriodForDate(reversalDate);

    await runBusinessTransaction({
      operation: async (ctx) => {
        const runRef = ctx.docRef(COLLECTIONS.DEPRECIATION_RUNS, id);
        const runSnap = await ctx.get(runRef);
        const freshRun = runSnap.data() as DepreciationRun | undefined;
        if (!freshRun) throw new Error('Depreciation run not found');
        if (freshRun.status !== 'posted') throw new Error('Only posted runs can be reversed');
        const journalEntryId = freshRun.journalEntryId;
        if (!journalEntryId || journalEntryId !== run.journalEntryId) {
          throw new Error('Depreciation run journal linkage changed while reversal was being prepared');
        }

        const assetReads = await Promise.all(
          freshRun.lines.map(async (line) => {
            const assetRef = ctx.docRef(COLLECTIONS.ASSETS, line.assetId);
            const assetSnap = await ctx.get(assetRef);
            return { line, assetRef, asset: assetSnap.data() as Asset | undefined };
          }),
        );
        for (const { line, asset } of assetReads) {
          if (!asset) throw new Error(`Asset not found: ${line.assetId}`);
          if (Math.abs((asset.purchaseCost ?? 0) - line.cost) > 0.005) {
            throw new Error(`Asset cost changed since depreciation run ${id} was created`);
          }
          if ((asset.accumulatedDepreciation ?? 0) + 0.005 < line.accumulatedAfter) {
            throw new Error(`Asset accumulated depreciation is lower than the run being reversed: ${line.assetId}`);
          }
        }

        await journalService.reverseEntries(
          [{ id: journalEntryId, reversalDate, reversalNumber }],
          ctx,
        );

        for (const { line, assetRef, asset } of assetReads) {
          const nextAccumulated = (asset?.accumulatedDepreciation ?? 0) - line.depreciationAmount;
          if (nextAccumulated < -0.005) throw new Error('Reversal would make accumulated depreciation negative');
          ctx.update(assetRef, {
            accumulatedDepreciation: Math.max(0, nextAccumulated),
            currentValue: line.cost - Math.max(0, nextAccumulated),
            updatedAt: Timestamp.now(),
          });
        }
        ctx.update(runRef, {
          status: 'reversed',
          updatedAt: Timestamp.now(),
        });

        // Release the period claim that `postRun` took. Reversing the journal
        // entry and restoring accumulated depreciation is not a full reversal if
        // the period is still marked as owned: `postRun` refuses with
        // "Depreciation for period X has already been posted" whenever
        // `depreciationPeriods[period]` names a different run id, so leaving the
        // marker behind bricked the period for depreciation permanently - no new
        // run could ever be posted for it and no UI path could clear it. Only
        // release a marker this run actually owns, so a concurrent run's claim is
        // never stolen.
        const period = freshRun.period;
        if (period && claimedPeriod) {
          const pRef = ctx.docRef(COLLECTIONS.FISCAL_PERIODS, claimedPeriod.id);
          const pSnap = await ctx.get(pRef);
          const pData = pSnap.data() as { depreciationPeriods?: Record<string, string> } | undefined;
          if (pData?.depreciationPeriods?.[period] === id) {
            const remaining = { ...(pData.depreciationPeriods ?? {}) };
            delete remaining[period];
            ctx.update(pRef, {
              depreciationPeriods: remaining,
              updatedAt: Timestamp.now(),
            });
          }
        }
        return { journalEntryId };
      },
      audit: {
        action: 'DEPRECIATION_RUN_REVERSED',
        resource: COLLECTIONS.DEPRECIATION_RUNS,
        resourceId: () => id,
        metadata: {
          runNumber: run.runNumber,
          period: run.period,
          totalAmount: run.totalAmount,
          lineCount: run.lines.length,
        },
      },
    });

    const updated = await this.getById(id);
    if (!updated) throw new Error('Run not found after update');
    return updated;
  }
}

export const depreciationService = DepreciationService.getInstance();
