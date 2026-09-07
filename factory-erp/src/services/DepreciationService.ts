import { where, Timestamp, type QueryConstraint, doc } from 'firebase/firestore';
import { BaseEntityService } from './BaseEntityService';
import { BaseService } from './BaseService';
import { AuthorizationService } from './AuthorizationService';
import { runBusinessBatch } from './TransactionContext';
import { accountingEventHandler } from './AccountingEventHandler';
import { journalService } from './JournalService';
import { COLLECTIONS } from '../constants/collections';
import { Permissions } from '../constants/permissions';
import type { Asset } from '../types/firebase/assets';
import type { DepreciationRun, DepreciationRunLine, DepreciationRunCreate } from '../types/firebase/assets';
import { documentNumberService } from './DocumentNumberService';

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

    const lines: DepreciationRunLine[] = [];

    for (const asset of targetAssets) {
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

  /**
   * Post a depreciation run: create the journal entry and update asset
   * accumulated depreciation atomically.
   *
   * Idempotent: if the run already has a posted (or draft, re-postable)
   * depreciation journal entry, it is reused instead of re-emitting so a
   * retry after a partial failure never double-posts.
   */
  async postRun(id: string): Promise<DepreciationRun> {
    await AuthorizationService.requirePermission(Permissions.ACCOUNTING_WRITE);

    const run = await this.getById(id);
    if (!run) throw new Error('Depreciation run not found');
    if (run.status !== 'draft') throw new Error('Only draft runs can be posted');
    if (run.lines.length === 0) throw new Error('Depreciation run has no lines to post');

    // Idempotency guard: reuse any existing depreciation entry for this run
    // (created by a previous attempt). Draft entries are re-posted, posted
    // entries are reused — never emit twice for the same run.
    const existingEntries = await journalService.getEntriesBySource(id);
    const existing = existingEntries.find((e) => e.sourceDocumentType === 'depreciation');
    let journalEntryId: string | undefined;
    if (existing) {
      if (existing.status === 'draft') {
        await journalService.postEntry(existing.id);
      }
      journalEntryId = existing.id;
    } else {
      journalEntryId = (await accountingEventHandler.emit({
        eventType: 'DEPRECIATION',
        sourceDocumentId: id,
        sourceModule: 'assets',
        description: `Depreciation ${run.period} - ${run.runNumber}`,
        entryDate: run.runDate.toDate(),
        data: {
          period: run.period,
          lines: run.lines.map((l) => ({
            assetTag: l.assetTag,
            depreciationAmount: l.depreciationAmount,
          })),
        },
      })) ?? undefined;
    }

    // Atomically update every asset's accumulated depreciation + the run status
    // + the journal entry link in ONE batch (previously one batch per asset).
    // Absolute writes (accumulatedAfter) make the update idempotent on retry.
    await runBusinessBatch({
      operation: async (ctx) => {
        for (const line of run.lines) {
          const ref = ctx.docRef(COLLECTIONS.ASSETS, line.assetId);
          ctx.update(ref, {
            accumulatedDepreciation: line.accumulatedAfter,
            currentValue: line.bookValueAfter,
            updatedAt: Timestamp.now(),
          });
        }
        ctx.update(ctx.docRef(COLLECTIONS.DEPRECIATION_RUNS, id), {
          status: 'posted',
          journalEntryId,
          updatedAt: Timestamp.now(),
        });
      },
      audit: {
        action: 'DEPRECIATION_RUN_POSTED',
        resource: COLLECTIONS.DEPRECIATION_RUNS,
        resourceId: () => id,
        metadata: { runNumber: run.runNumber, period: run.period, totalAmount: run.totalAmount, journalEntryId, lineCount: run.lines.length },
      },
    });

    const updated = await this.getById(id);
    if (!updated) throw new Error('Run not found after update');
    return updated;
  }

  /**
   * Reverse a posted depreciation run.
   *
   * Reverses the run's journal entry (if any) and restores each asset's
   * accumulated depreciation to its absolute pre-run value (idempotent).
   */
  async reverseRun(id: string): Promise<DepreciationRun> {
    await AuthorizationService.requirePermission(Permissions.ACCOUNTING_WRITE);

    const run = await this.getById(id);
    if (!run) throw new Error('Depreciation run not found');
    if (run.status !== 'posted') throw new Error('Only posted runs can be reversed');

    // Reverse the run's journal entry if it is still posted (idempotent:
    // reverseEntry throws if already reversed; skip when no entry exists).
    if (run.journalEntryId) {
      const entry = await journalService.getById(run.journalEntryId);
      if (entry && entry.status === 'posted') {
        await journalService.reverseEntry(run.journalEntryId, run.runDate.toDate());
      }
    }

    // Atomically restore all assets to their absolute pre-run values + the run
    // status in ONE batch (previously one batch per asset). Absolute writes
    // (line.accumulatedBefore) make the reversal idempotent on retry.
    await runBusinessBatch({
      operation: async (ctx) => {
        for (const line of run.lines) {
          const ref = ctx.docRef(COLLECTIONS.ASSETS, line.assetId);
          ctx.update(ref, {
            accumulatedDepreciation: line.accumulatedBefore,
            currentValue: line.cost - line.accumulatedBefore,
            updatedAt: Timestamp.now(),
          });
        }
        ctx.update(ctx.docRef(COLLECTIONS.DEPRECIATION_RUNS, id), {
          status: 'reversed',
          updatedAt: Timestamp.now(),
        });
      },
      audit: {
        action: 'DEPRECIATION_RUN_REVERSED',
        resource: COLLECTIONS.DEPRECIATION_RUNS,
        resourceId: () => id,
        metadata: { runNumber: run.runNumber, period: run.period, totalAmount: run.totalAmount, lineCount: run.lines.length },
      },
    });

    const updated = await this.getById(id);
    if (!updated) throw new Error('Run not found after update');
    return updated;
  }
}

export const depreciationService = DepreciationService.getInstance();
