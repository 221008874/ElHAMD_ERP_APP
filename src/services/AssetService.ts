import { where, Timestamp, serverTimestamp, doc } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { AuthorizationService } from './AuthorizationService';
import { runBusinessBatch, runBusinessTransaction } from './TransactionContext';
import { assertPositiveConsumptionQuantity } from './sparePartConsumption';
import { accountingEventHandler } from './AccountingEventHandler';
import { accountingService, accountingSettingsService } from './AccountingService';
import { accountBalanceService } from './AccountBalanceService';
import { fiscalPeriodService } from './FiscalPeriodService';
import { documentNumberService } from './DocumentNumberService';
import { COLLECTIONS } from '../constants/collections';
import { Permissions } from '../constants/permissions';
import { AccountingPostingError } from '../types/errors';
import type { Asset, AssetCreate, AssetUpdate, AssetStatus } from '../types/firebase/assets';
import type { SparePart, SparePartCreate, SparePartUpdate } from '../types/firebase/spare_parts';
import type { SparePartUsage } from '../types/firebase/spare_parts';
import type { JournalLine, JournalEntryStatus } from '../types/firebase/journal_entries';
import type { Account } from '../types/firebase/accounts';

export class AssetService {
  readonly assets: BaseService<Asset>;
  readonly spareParts: BaseService<SparePart>;
  readonly sparePartUsage: BaseService<SparePartUsage>;

  constructor() {
    this.assets = new BaseService<Asset>(COLLECTIONS.ASSETS);
    this.spareParts = new BaseService<SparePart>(COLLECTIONS.SPARE_PARTS);
    this.sparePartUsage = new BaseService<SparePartUsage>(COLLECTIONS.SPARE_PART_USAGE);
  }

  // ── Assets ───────────────────────────────────────────────────────────────────

  async createAsset(data: AssetCreate): Promise<Asset> {
    await AuthorizationService.requirePermission(Permissions.ASSETS_WRITE);

    return runBusinessBatch({
      operation: async (ctx) => {
        const ref = doc(ctx.collectionRef(COLLECTIONS.ASSETS));
        const docData: Asset = {
          ...data,
          id: ref.id,
          status: 'active',
          criticality: data.criticality ?? 3,
          operatingHours: 0,
          createdBy: ctx.userId,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
          purchaseDate: data.purchaseDate ? Timestamp.fromDate(data.purchaseDate) : undefined,
          warrantyExpiry: data.warrantyExpiry ? Timestamp.fromDate(data.warrantyExpiry) : undefined,
          depreciationStartDate: data.depreciationStartDate ? Timestamp.fromDate(data.depreciationStartDate) : undefined,
        };
        ctx.set(ref, docData);
        return docData;
      },
      audit: {
        action: 'create',
        resource: COLLECTIONS.ASSETS,
        resourceId: (r) => r.id,
        metadata: { assetTag: data.assetTag, name: data.name },
      },
    });
  }

  async updateAsset(id: string, data: AssetUpdate): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.ASSETS_WRITE);
    await runBusinessBatch({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.ASSETS, id);
        ctx.update(ref, { ...data, updatedAt: serverTimestamp() });
      },
      audit: { action: 'update', resource: COLLECTIONS.ASSETS, resourceId: () => id },
    });
  }

  async updateAssetStatus(id: string, status: AssetStatus): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.ASSETS_WRITE);
    await runBusinessBatch({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.ASSETS, id);
        // Marking an asset "under maintenance" says nothing about preventive
        // service: `completeWorkOrder` is the only place that knows a
        // maintenance job finished, and it stamps the maintenance dates.
        // Stamping here reset the PM clock on every breakdown flag.
        ctx.update(ref, { status, updatedAt: serverTimestamp() });
      },
      audit: { action: 'update_status', resource: COLLECTIONS.ASSETS, resourceId: () => id, metadata: { status } },
    });
  }

  async incrementOperatingHours(id: string, hours: number): Promise<void> {
    const asset = await this.assets.getById(id);
    if (!asset) return;
    await runBusinessBatch({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.ASSETS, id);
        ctx.update(ref, {
          operatingHours: asset.operatingHours + hours,
          updatedAt: serverTimestamp(),
        });
      },
      audit: { action: 'increment_hours', resource: COLLECTIONS.ASSETS, resourceId: () => id, metadata: { hours } },
    });
  }

  async listAssets(filters: {
    status?: string;
    category?: string;
    warehouseId?: string;
    workCenterId?: string;
    criticality?: number;
    search?: string;
    limit?: number;
  } = {}) {
    const constraints = [];
    if (filters.status) constraints.push(where('status', '==', filters.status));
    if (filters.category) constraints.push(where('category', '==', filters.category));
    if (filters.warehouseId) constraints.push(where('warehouseId', '==', filters.warehouseId));
    if (filters.workCenterId) constraints.push(where('workCenterId', '==', filters.workCenterId));
    if (filters.criticality) constraints.push(where('criticality', '==', filters.criticality));

    const rows = await this.assets.query({
      constraints,
      orderByField: 'name',
      orderDirection: 'asc',
      limitCount: filters.limit ?? 50,
    });
    // Substring search over the loaded page: Firestore cannot express a
    // contains(), and a prefix range would need every searched field indexed.
    // Accepting `search` and ignoring it silently was the alternative -- a
    // caller would believe it had filtered.
    const term = filters.search?.trim().toLowerCase();
    if (!term) return rows;
    return rows.filter((a) =>
      [a.assetTag, a.name, a.location, a.serialNumber, a.manufacturer, a.model]
        .some((value) => (value ?? '').toLowerCase().includes(term)),
    );
  }

  async getAssetById(id: string) {
    return this.assets.getById(id);
  }

  // ── Spare Parts ──────────────────────────────────────────────────────────────

  async createSparePart(data: SparePartCreate): Promise<SparePart> {
    await AuthorizationService.requirePermission(Permissions.ASSETS_WRITE);

    return runBusinessBatch({
      operation: async (ctx) => {
        const ref = doc(ctx.collectionRef(COLLECTIONS.SPARE_PARTS));
        const docData: SparePart = {
          ...data,
          id: ref.id,
          compatibleAssetIds: data.compatibleAssetIds ?? [],
          compatibleAssetNames: data.compatibleAssetNames ?? [],
          createdBy: ctx.userId,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
        };
        ctx.set(ref, docData);
        return docData;
      },
      audit: {
        action: 'create',
        resource: COLLECTIONS.SPARE_PARTS,
        resourceId: (r) => r.id,
        metadata: { code: data.code, name: data.name },
      },
    });
  }

  async updateSparePart(id: string, data: SparePartUpdate): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.ASSETS_WRITE);
    await runBusinessBatch({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.SPARE_PARTS, id);
        ctx.update(ref, { ...data, updatedAt: serverTimestamp() });
      },
      audit: { action: 'update', resource: COLLECTIONS.SPARE_PARTS, resourceId: () => id },
    });
  }

  async deductSparePartStock(id: string, quantity: number): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.ASSETS_WRITE);
    const qty = assertPositiveConsumptionQuantity(quantity, id);

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.SPARE_PARTS, id);
        const snap = await ctx.get(ref);
        const part = snap.data() as SparePart | undefined;
        if (!part) throw new Error('Spare part not found');
        const currentStock = part.stockQuantity ?? 0;
        if (currentStock < qty) throw new Error('Insufficient stock');
        ctx.update(ref, {
          stockQuantity: currentStock - qty,
          updatedAt: serverTimestamp(),
        });
      },
      audit: { action: 'deduct_stock', resource: COLLECTIONS.SPARE_PARTS, resourceId: () => id, metadata: { quantity: qty } },
    });
  }

  async listSpareParts(filters: {
    category?: string;
    search?: string;
    lowStock?: boolean;
    linkedToAsset?: string;
    limit?: number;
  } = {}) {
    const constraints = [];
    if (filters.category) constraints.push(where('category', '==', filters.category));

    const results = await this.spareParts.query({
      constraints,
      orderByField: 'name',
      orderDirection: 'asc',
      limitCount: filters.limit ?? 100,
    });

    let filtered = results;
    if (filters.lowStock) {
      filtered = filtered.filter((p) => p.stockQuantity <= p.minimumStock);
    }
    if (filters.linkedToAsset) {
      filtered = filtered.filter((p) => p.compatibleAssetIds.includes(filters.linkedToAsset!));
    }
    // Same page-scoped substring rule as listAssets: the parameter is either
    // honoured or it must not exist.
    const term = filters.search?.trim().toLowerCase();
    if (term) {
      filtered = filtered.filter((p) =>
        [p.code, p.name, p.category, p.supplierName, p.storageLocation]
          .some((value) => (value ?? '').toLowerCase().includes(term)),
      );
    }
    return filtered;
  }

  async getSparePartById(id: string) {
    return this.spareParts.getById(id);
  }

  async listSparePartUsage(filters: { workOrderId?: string; sparePartId?: string; limit?: number } = {}): Promise<SparePartUsage[]> {
    const constraints = [];
    if (filters.workOrderId) constraints.push(where('workOrderId', '==', filters.workOrderId));
    if (filters.sparePartId) constraints.push(where('sparePartId', '==', filters.sparePartId));
    return this.sparePartUsage.query({
      constraints,
      orderByField: 'createdAt',
      orderDirection: 'desc',
      limitCount: filters.limit ?? 100,
    });
  }

  async recordSparePartUsage(usage: Omit<SparePartUsage, 'id' | 'createdAt' | 'updatedAt' | 'createdBy'>): Promise<SparePartUsage> {
    await AuthorizationService.requirePermission(Permissions.ASSETS_WRITE);

    const quantityUsed = assertPositiveConsumptionQuantity(
      usage.quantityUsed,
      usage.sparePartCode || usage.sparePartId,
    );

    return runBusinessTransaction({
      operation: async (ctx) => {
        const partRef = ctx.docRef(COLLECTIONS.SPARE_PARTS, usage.sparePartId);
        const workOrderRef = ctx.docRef(COLLECTIONS.MAINTENANCE_WORK_ORDERS, usage.workOrderId);
        const [partSnap, workOrderSnap] = await Promise.all([ctx.get(partRef), ctx.get(workOrderRef)]);
        const part = partSnap.data() as SparePart | undefined;
        if (!part) throw new Error(`Spare part not found: ${usage.sparePartId}`);
        const workOrder = workOrderSnap.data() as
          | { workOrderNumber?: string; assetName?: string }
          | undefined;
        if (!workOrder) throw new Error(`Work order not found: ${usage.workOrderId}`);

        const currentStock = part.stockQuantity ?? 0;
        if (currentStock < quantityUsed) {
          throw new Error(
            `Insufficient stock for spare part ${usage.sparePartCode || usage.sparePartId}: have ${currentStock}, need ${quantityUsed}`,
          );
        }

        const ref = doc(ctx.collectionRef(COLLECTIONS.SPARE_PART_USAGE));
        const docData: SparePartUsage = {
          ...usage,
          quantityUsed,
          id: ref.id,
          workOrderNumber: usage.workOrderNumber || workOrder.workOrderNumber || '',
          assetName: usage.assetName || workOrder.assetName || '',
          createdBy: ctx.userId,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
        };
        ctx.set(ref, docData);

        ctx.update(partRef, {
          stockQuantity: currentStock - quantityUsed,
          updatedAt: serverTimestamp(),
        });

        return docData;
      },
      audit: {
        action: 'record_usage',
        resource: COLLECTIONS.SPARE_PART_USAGE,
        resourceId: (r) => r.id,
        metadata: { sparePartId: usage.sparePartId, quantity: quantityUsed },
      },
    });
  }

  async getLowStockSpareParts(): Promise<SparePart[]> {
    const all = await this.spareParts.getAll();
    return all.filter((p) => p.stockQuantity <= p.minimumStock);
  }

  // ── Phase F: Asset Accounting ──────────────────────────────────────

  private assertBalanced(lines: JournalLine[], message: string): void {
    const totalDebit = lines.reduce((sum, line) => sum + line.debit, 0);
    const totalCredit = lines.reduce((sum, line) => sum + line.credit, 0);
    if (Math.abs(totalDebit - totalCredit) > 0.005) {
      throw new AccountingPostingError(message, 'unbalancedJournalEntry');
    }
  }

  private async getPostingAccounts(lines: JournalLine[]): Promise<Account[]> {
    const accountIds = [...new Set(lines.map((line) => line.accountId))];
    const accounts = await Promise.all(accountIds.map((accountId) => accountingService.getById(accountId)));
    for (const [index, account] of accounts.entries()) {
      if (!account) {
        throw new AccountingPostingError(`Account not found: ${accountIds[index]}`, 'accountMissing');
      }
      if (account.isGroup || !account.allowPosting) {
        throw new AccountingPostingError(`Account ${account.code} - ${account.name} is not a posting account`, 'accountNotPostable');
      }
      if (!account.isActive) {
        throw new AccountingPostingError(`Account ${account.code} - ${account.name} is not active`, 'accountInactive');
      }
    }
    return accounts as Account[];
  }

  async capitalizeAsset(id: string, counterpartyAccountId: string): Promise<void> {
    await AuthorizationService.requireAllPermissions([
      Permissions.ASSETS_WRITE,
      Permissions.ACCOUNTING_WRITE,
      Permissions.ACCOUNTING_POST,
    ]);

    const asset = await this.assets.getById(id);
    if (!asset) throw new Error('Asset not found');
    if (!asset.purchaseCost || asset.purchaseCost <= 0) throw new Error('Asset must have a purchase cost');
    if (!asset.linkedAccountId) throw new Error('Asset must have a linked fixed-asset account');
    if (asset.acquisitionEntryId) throw new Error('Asset has already been capitalized');
    if (asset.status === 'retired') throw new Error('Retired assets cannot be capitalized');

    const settings = await accountingSettingsService.getSettings();
    if (!settings?.autoPostEnabled) {
      throw new AccountingPostingError(
        'Auto-posting is disabled. Enable in Accounting Settings or post journal entry manually.',
        'autoPostDisabled',
      );
    }

    const entryDate = asset.purchaseDate?.toDate() ?? new Date();
    const period = await fiscalPeriodService.requireOpenPeriod(entryDate);
    const entryNumber = await documentNumberService.next('JE');
    const resolved = await accountingEventHandler.resolveEntry({
      eventType: 'ASSET_ACQUISITION',
      sourceDocumentId: id,
      sourceModule: 'assets',
      description: `اقتناء أصل - ${asset.assetTag} - ${asset.name}`,
      entryDate,
      data: {
        assetId: id,
        assetTag: asset.assetTag,
        assetName: asset.name,
        amount: asset.purchaseCost,
        purchaseCost: asset.purchaseCost,
        linkedAccountId: asset.linkedAccountId,
        counterpartyAccountId,
      },
    });
    if (!resolved) {
      throw new AccountingPostingError(
        'Failed to post the accounting journal entry for this asset capitalization.',
        'autoPostDisabledOrAccountMissing',
      );
    }

    const lines: JournalLine[] = resolved.lines.map((line, index) => ({ ...line, id: `line-${index + 1}` }));
    this.assertBalanced(lines, 'Asset acquisition journal entry must balance.');
    const accounts = await this.getPostingAccounts(lines);

    await runBusinessTransaction({
      operation: async (ctx) => {
        const assetRef = ctx.docRef(COLLECTIONS.ASSETS, id);
        const assetSnap = await ctx.get(assetRef);
        const fresh = assetSnap.data() as Asset | undefined;
        if (!fresh) throw new Error('Asset not found');
        if (fresh.status === 'retired') throw new Error('Retired assets cannot be capitalized');
        if (fresh.acquisitionEntryId) throw new Error('Asset has already been capitalized');
        if (fresh.purchaseCost !== asset.purchaseCost || fresh.linkedAccountId !== asset.linkedAccountId) {
          throw new Error('Asset changed while capitalization was being prepared');
        }

        await fiscalPeriodService.requireOpenPeriodInTxn(ctx, period, entryDate);
        await accountBalanceService.upsertBalances(period.id, lines, accounts, ctx);

        const journalRef = doc(ctx.collectionRef(COLLECTIONS.JOURNAL_ENTRIES));
        ctx.set(journalRef, {
          entryNumber,
          entryDate: Timestamp.fromDate(entryDate),
          periodId: period.id,
          status: 'posted' as JournalEntryStatus,
          sourceModule: 'assets',
          sourceDocumentId: id,
          sourceDocumentType: 'asset_acquisition',
          description: `اقتناء أصل - ${fresh.assetTag} - ${fresh.name}`,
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
        ctx.update(assetRef, {
          currentValue: fresh.purchaseCost,
          accumulatedDepreciation: 0,
          acquisitionEntryId: journalRef.id,
          updatedAt: Timestamp.now(),
        });
        return { journalEntryId: journalRef.id };
      },
      audit: {
        action: 'capitalize_asset',
        resource: COLLECTIONS.ASSETS,
        resourceId: () => id,
        metadata: (result) => ({ journalEntryId: result.journalEntryId }),
      },
    });
  }

  async retireAsset(id: string, proceeds: number, counterpartyAccountId: string, disposalDate?: Date): Promise<void> {
    await AuthorizationService.requireAllPermissions([
      Permissions.ASSETS_WRITE,
      Permissions.ACCOUNTING_WRITE,
      Permissions.ACCOUNTING_POST,
    ]);

    const asset = await this.assets.getById(id);
    if (!asset) throw new Error('Asset not found');
    if (asset.status === 'retired') throw new Error('Asset is already retired');
    if (asset.disposalEntryId) throw new Error('Asset has already been retired');
    if (!asset.linkedAccountId) throw new Error('Asset must have a linked fixed-asset account');

    const cost = asset.purchaseCost ?? 0;
    const accumDep = asset.accumulatedDepreciation ?? 0;
    const gainLoss = proceeds - (cost - accumDep);
    const settings = await accountingSettingsService.getSettings();
    if (!settings?.autoPostEnabled) {
      throw new AccountingPostingError(
        'Auto-posting is disabled. Enable in Accounting Settings or post journal entry manually.',
        'autoPostDisabled',
      );
    }

    const entryDate = disposalDate ?? new Date();
    const period = await fiscalPeriodService.requireOpenPeriod(entryDate);
    const entryNumber = await documentNumberService.next('JE');
    const resolved = await accountingEventHandler.resolveEntry({
      eventType: 'ASSET_DISPOSAL',
      sourceDocumentId: id,
      sourceModule: 'assets',
      description: `استبعاد أصل - ${asset.assetTag} - ${asset.name}`,
      entryDate,
      data: {
        assetId: id,
        assetTag: asset.assetTag,
        assetName: asset.name,
        cost,
        accumulatedDepreciation: accumDep,
        proceeds,
        gainLoss,
        linkedAccountId: asset.linkedAccountId,
        counterpartyAccountId,
        accumDepAccountId: undefined,
        disposalAccountId: undefined,
      },
    });
    if (!resolved) {
      throw new AccountingPostingError(
        'Failed to post the accounting journal entry for this asset retirement.',
        'autoPostDisabledOrAccountMissing',
      );
    }

    const lines: JournalLine[] = resolved.lines.map((line, index) => ({ ...line, id: `line-${index + 1}` }));
    this.assertBalanced(lines, 'Asset disposal journal entry must balance.');
    const accounts = await this.getPostingAccounts(lines);

    await runBusinessTransaction({
      operation: async (ctx) => {
        const assetRef = ctx.docRef(COLLECTIONS.ASSETS, id);
        const assetSnap = await ctx.get(assetRef);
        const fresh = assetSnap.data() as Asset | undefined;
        if (!fresh) throw new Error('Asset not found');
        if (fresh.status === 'retired') throw new Error('Asset is already retired');
        if (fresh.disposalEntryId) throw new Error('Asset has already been retired');
        if (
          (fresh.purchaseCost ?? 0) !== cost ||
          (fresh.accumulatedDepreciation ?? 0) !== accumDep ||
          fresh.linkedAccountId !== asset.linkedAccountId
        ) {
          throw new Error('Asset changed while retirement was being prepared');
        }

        await fiscalPeriodService.requireOpenPeriodInTxn(ctx, period, entryDate);
        await accountBalanceService.upsertBalances(period.id, lines, accounts, ctx);

        const journalRef = doc(ctx.collectionRef(COLLECTIONS.JOURNAL_ENTRIES));
        ctx.set(journalRef, {
          entryNumber,
          entryDate: Timestamp.fromDate(entryDate),
          periodId: period.id,
          status: 'posted' as JournalEntryStatus,
          sourceModule: 'assets',
          sourceDocumentId: id,
          sourceDocumentType: 'asset_disposal',
          description: `استبعاد أصل - ${fresh.assetTag} - ${fresh.name}`,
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
        ctx.update(assetRef, {
          status: 'retired' as AssetStatus,
          disposalDate: Timestamp.fromDate(entryDate),
          disposalProceeds: proceeds,
          disposalGainLoss: gainLoss,
          disposalEntryId: journalRef.id,
          updatedAt: Timestamp.now(),
        });
        return { journalEntryId: journalRef.id };
      },
      audit: {
        action: 'retire_asset',
        resource: COLLECTIONS.ASSETS,
        resourceId: () => id,
        metadata: (result) => ({ journalEntryId: result.journalEntryId, proceeds, gainLoss }),
      },
    });
  }
}

export const assetService = new AssetService();
