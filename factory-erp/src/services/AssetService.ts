import { where, Timestamp, serverTimestamp, doc } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { AuthorizationService } from './AuthorizationService';
import { runBusinessBatch } from './TransactionContext';
import { accountingEventHandler } from './AccountingEventHandler';
import { COLLECTIONS } from '../constants/collections';
import { Permissions } from '../constants/permissions';
import type { Asset, AssetCreate, AssetUpdate, AssetStatus } from '../types/firebase/assets';
import type { SparePart, SparePartCreate, SparePartUpdate } from '../types/firebase/spare_parts';
import type { SparePartUsage } from '../types/firebase/spare_parts';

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
        const update: Record<string, unknown> = { status, updatedAt: serverTimestamp() };
        if (status === 'maintenance') {
          update.lastPreventiveMaintenance = Timestamp.now();
        }
        ctx.update(ref, update);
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

    return this.assets.query({
      constraints,
      orderByField: 'name',
      orderDirection: 'asc',
      limitCount: filters.limit ?? 50,
    });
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
    const part = await this.spareParts.getById(id);
    if (!part) throw new Error('Spare part not found');
    if (part.stockQuantity < quantity) throw new Error('Insufficient stock');

    await runBusinessBatch({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.SPARE_PARTS, id);
        ctx.update(ref, {
          stockQuantity: part.stockQuantity - quantity,
          updatedAt: serverTimestamp(),
        });
      },
      audit: { action: 'deduct_stock', resource: COLLECTIONS.SPARE_PARTS, resourceId: () => id, metadata: { quantity } },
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

    // Read current stock before batch (WriteBatch can't do reads)
    const partDoc = await this.spareParts.getById(usage.sparePartId);
    const currentStock = partDoc?.stockQuantity ?? 0;

    return runBusinessBatch({
      operation: async (ctx) => {
        const ref = doc(ctx.collectionRef(COLLECTIONS.SPARE_PART_USAGE));
        const docData: SparePartUsage = {
          ...usage,
          id: ref.id,
          createdBy: ctx.userId,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
        };
        ctx.set(ref, docData);

        // Deduct stock
        const partRef = ctx.docRef(COLLECTIONS.SPARE_PARTS, usage.sparePartId);
        ctx.update(partRef, {
          stockQuantity: Math.max(0, currentStock - usage.quantityUsed),
          updatedAt: serverTimestamp(),
        });

        return docData;
      },
      audit: {
        action: 'record_usage',
        resource: COLLECTIONS.SPARE_PART_USAGE,
        resourceId: (r) => r.id,
        metadata: { sparePartId: usage.sparePartId, quantity: usage.quantityUsed },
      },
    });
  }

  async getLowStockSpareParts(): Promise<SparePart[]> {
    const all = await this.spareParts.getAll();
    return all.filter((p) => p.stockQuantity <= p.minimumStock);
  }

  // ── Phase F: Asset Accounting ──────────────────────────────────────

  /**
   * Capitalize an asset — create the acquisition journal entry.
   * Dr Fixed Asset / Cr AP or Cash (determined by counterpartyAccountId).
   */
  async capitalizeAsset(id: string, counterpartyAccountId: string): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.ASSETS_WRITE);

    const asset = await this.assets.getById(id);
    if (!asset) throw new Error('Asset not found');
    if (!asset.purchaseCost || asset.purchaseCost <= 0) throw new Error('Asset must have a purchase cost');
    if (!asset.linkedAccountId) throw new Error('Asset must have a linked fixed-asset account');

    // Emit accounting event (accounting handler resolves accounts from settings)
    await accountingEventHandler.emit({
      eventType: 'ASSET_ACQUISITION',
      sourceDocumentId: id,
      sourceModule: 'assets',
      description: `Asset Acquisition - ${asset.assetTag} - ${asset.name}`,
      entryDate: asset.purchaseDate?.toDate() ?? new Date(),
      data: {
        assetId: id,
        assetTag: asset.assetTag,
        assetName: asset.name,
        // NOTE: the handler reads d.amount (canonical line-builder contract);
        // purchaseCost is kept for readability but amount drives the JE.
        amount: asset.purchaseCost,
        purchaseCost: asset.purchaseCost,
        linkedAccountId: asset.linkedAccountId,
        counterpartyAccountId,
      },
    });

    await runBusinessBatch({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.ASSETS, id);
        ctx.update(ref, {
          currentValue: asset.purchaseCost,
          accumulatedDepreciation: 0,
          updatedAt: serverTimestamp(),
        });
      },
      audit: { action: 'capitalize_asset', resource: COLLECTIONS.ASSETS, resourceId: () => id },
    });
  }

  /**
   * Retire (dispose) an asset — create disposal journal entry and set status to retired.
   * gainLoss = proceeds - (cost - accumulatedDepreciation)
   */
  async retireAsset(id: string, proceeds: number, counterpartyAccountId: string, disposalDate?: Date): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.ASSETS_WRITE);

    const asset = await this.assets.getById(id);
    if (!asset) throw new Error('Asset not found');
    if (asset.status === 'retired') throw new Error('Asset is already retired');
    if (!asset.linkedAccountId) throw new Error('Asset must have a linked fixed-asset account');

    const cost = asset.purchaseCost ?? 0;
    const accumDep = asset.accumulatedDepreciation ?? 0;
    const bookValue = cost - accumDep;
    const gainLoss = proceeds - bookValue;

    // Emit accounting event (accounting handler resolves accounts from settings)
    await accountingEventHandler.emit({
      eventType: 'ASSET_DISPOSAL',
      sourceDocumentId: id,
      sourceModule: 'assets',
      description: `Asset Disposal - ${asset.assetTag} - ${asset.name}`,
      entryDate: disposalDate ?? new Date(),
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
        accumDepAccountId: undefined, // handler resolves from settings
        disposalAccountId: undefined,
      },
    });

    await runBusinessBatch({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.ASSETS, id);
        ctx.update(ref, {
          status: 'retired' as AssetStatus,
          disposalDate: Timestamp.fromDate(disposalDate ?? new Date()),
          disposalProceeds: proceeds,
          disposalGainLoss: gainLoss,
          updatedAt: serverTimestamp(),
        });
      },
      audit: { action: 'retire_asset', resource: COLLECTIONS.ASSETS, resourceId: () => id, metadata: { proceeds, gainLoss } },
    });
  }
}

export const assetService = new AssetService();
