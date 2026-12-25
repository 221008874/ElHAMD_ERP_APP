import { where, doc, type QueryConstraint } from 'firebase/firestore';
import { BaseService, type PaginatedResult } from './BaseService';
import { AuthorizationService } from './AuthorizationService';
import { runBusinessTransaction } from './TransactionContext';
import { Permissions } from '../constants/permissions';
import { COLLECTIONS } from '../constants/collections';
import type {
  WarehouseZone,
  WarehouseZoneCreate,
  WarehouseZoneUpdate,
  WarehouseZoneListParams,
  WarehouseBin,
  WarehouseBinCreate,
  WarehouseBinUpdate,
  WarehouseBinListParams,
  BinLocation,
  Warehouse,
  ZoneType,
} from '../types/firebase';

export class WarehouseZoneService extends BaseService<WarehouseZone> {
  constructor() {
    super(COLLECTIONS.WAREHOUSE_ZONES);
  }

  async createZone(data: WarehouseZoneCreate): Promise<WarehouseZone> {
    // `firestore.rules` gates the collection on warehouses:write; checking here
    // too gives a local Arabic refusal instead of a raw permission error.
    await AuthorizationService.requirePermission(Permissions.WAREHOUSES_WRITE);
    const warehouse = await new BaseService<Warehouse>(COLLECTIONS.WAREHOUSES).getById(data.warehouseId);
    if (!warehouse || warehouse.isActive === false) {
      throw new Error(`المستودع غير موجود أو غير نشط: ${data.warehouseId}`);
    }
    // A zone code is the zone's identity inside its warehouse; a duplicate makes
    // `getZoneByCode` ambiguous and the bin pickers show two identical rows.
    if (await this.getZoneByCode(data.warehouseId, data.code)) {
      throw new Error(`كود المنطقة «${data.code}» مستخدم بالفعل في هذا المستودع`);
    }
    const zoneData = {
      ...data,
      currentOccupancy: 0,
      isActive: data.isActive !== false,
    };
    return this.create(zoneData as Partial<WarehouseZone> & Record<string, unknown>);
  }

  async updateZone(id: string, data: WarehouseZoneUpdate): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.WAREHOUSES_WRITE);
    const zone = await this.getById(id);
    if (!zone) throw new Error('Zone not found');
    if (data.code !== undefined && data.code !== zone.code) {
      if (await this.getZoneByCode(zone.warehouseId, data.code)) {
        throw new Error(`كود المنطقة «${data.code}» مستخدم بالفعل في هذا المستودع`);
      }
    }
    await this.update(id, data as Partial<WarehouseZone> & Record<string, unknown>);
  }

  async listZones(params: WarehouseZoneListParams): Promise<PaginatedResult<WarehouseZone>> {
    const constraints: QueryConstraint[] = [];
    if (params.warehouseId) constraints.push(where('warehouseId', '==', params.warehouseId));
    if (params.type) constraints.push(where('type', '==', params.type));
    if (params.isActive !== undefined) constraints.push(where('isActive', '==', params.isActive));
    if (params.search?.trim()) {
      // Name-or-code match is a server-side OR, which Firestore cannot do —
      // filter client-side like listTransfers (zones are master-data-small).
      const term = params.search.trim().toLowerCase();
      const all = await this.query({
        constraints,
        orderByField: 'code',
      });
      const matched = all.filter(
        (z) =>
          (z.name ?? '').toLowerCase().includes(term) ||
          (z.code ?? '').toLowerCase().includes(term)
      );
      return { data: matched.slice(0, params.limit ?? 50), hasMore: false };
    }
    return this.queryPaginated({
      constraints,
      orderByField: 'code',
      limitCount: params.limit ?? 50,
    });
  }

  async getZoneByCode(warehouseId: string, code: string): Promise<WarehouseZone | null> {
    const zones = await this.query({
      constraints: [
        where('warehouseId', '==', warehouseId),
        where('code', '==', code),
      ],
      limitCount: 1,
    });
    return zones[0] ?? null;
  }

  async getZonesByWarehouse(warehouseId: string): Promise<WarehouseZone[]> {
    // `(warehouseId, code)` is the deployed composite. Adding the isActive
    // equality would need `(warehouseId, isActive, code)`, which is not
    // deployed, and the read would fail outright instead of returning zones.
    const zones = await this.query({
      constraints: [where('warehouseId', '==', warehouseId)],
      orderByField: 'code',
    });
    return zones.filter((zone) => zone.isActive !== false);
  }

  async deactivateZone(id: string, userId: string, userEmail: string): Promise<void> {
    const zone = await this.getById(id);
    if (!zone) throw new Error('Zone not found');
    await this.updateWithAudit(
      id,
      { isActive: false },
      userId,
      userEmail,
    );
  }
}

export class WarehouseBinService extends BaseService<WarehouseBin> {
  constructor() {
    super(COLLECTIONS.WAREHOUSE_BINS);
  }

  async createBin(data: WarehouseBinCreate): Promise<WarehouseBin> {
    await AuthorizationService.requirePermission(Permissions.WAREHOUSES_WRITE);
    // A bin lives INSIDE a zone: the zone must exist and belong to the same
    // warehouse. Without this a bin could be filed under another warehouse's
    // zone, and every zone-scoped read (pickers, put-away targets, the layout
    // tree) would show it in the wrong place.
    const zone = await new WarehouseZoneService().getById(data.zoneId);
    if (!zone) throw new Error(`المنطقة غير موجودة: ${data.zoneId}`);
    if (zone.warehouseId !== data.warehouseId) {
      throw new Error(`المنطقة «${zone.code}» تنتمي إلى مستودع آخر (${zone.warehouseId})، وليس ${data.warehouseId}`);
    }
    if (await this.getBinByCode(data.zoneId, data.code)) {
      throw new Error(`كود المكان «${data.code}» مستخدم بالفعل في هذه المنطقة`);
    }
    const binData = {
      ...data,
      currentOccupancy: 0,
      isActive: data.isActive !== false,
      isPickable: data.isPickable !== false,
      isReceivable: data.isReceivable !== false,
    };
    return this.create(binData as Partial<WarehouseBin> & Record<string, unknown>);
  }

  async updateBin(id: string, data: WarehouseBinUpdate): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.WAREHOUSES_WRITE);
    const bin = await this.getById(id);
    if (!bin) throw new Error('Bin not found');
    if (data.code !== undefined && data.code !== bin.code) {
      if (await this.getBinByCode(bin.zoneId, data.code)) {
        throw new Error(`كود المكان «${data.code}» مستخدم بالفعل في هذه المنطقة`);
      }
    }
    await this.update(id, data as Partial<WarehouseBin> & Record<string, unknown>);
  }

  async listBins(params: WarehouseBinListParams): Promise<PaginatedResult<WarehouseBin>> {
    const constraints: QueryConstraint[] = [];
    if (params.warehouseId) constraints.push(where('warehouseId', '==', params.warehouseId));
    if (params.zoneId) constraints.push(where('zoneId', '==', params.zoneId));
    if (params.isActive !== undefined) constraints.push(where('isActive', '==', params.isActive));
    if (params.isPickable !== undefined) constraints.push(where('isPickable', '==', params.isPickable));
    return this.queryPaginated({
      constraints,
      orderByField: 'code',
      limitCount: params.limit ?? 50,
    });
  }

  async getBinByCode(zoneId: string, code: string): Promise<WarehouseBin | null> {
    const bins = await this.query({
      constraints: [
        where('zoneId', '==', zoneId),
        where('code', '==', code),
      ],
      limitCount: 1,
    });
    return bins[0] ?? null;
  }

  async getBinsByZone(zoneId: string): Promise<WarehouseBin[]> {
    // Same shape rule as the zone read: one equality plus the deployed order.
    const bins = await this.query({
      constraints: [where('zoneId', '==', zoneId)],
      orderByField: 'code',
    });
    return bins.filter((bin) => bin.isActive !== false);
  }

  async getPickableBins(zoneId?: string): Promise<WarehouseBin[]> {
    // At most ONE equality and no orderBy: the deployed bin composites are
    // (zoneId, code) and (warehouseId, code), so isPickable+isActive+orderBy
    // would need a composite nobody has. Both flags are filtered in the browser.
    const bins = await this.query({
      constraints: zoneId ? [where('zoneId', '==', zoneId)] : [where('isActive', '==', true)],
    });
    return bins.filter((bin) => bin.isActive !== false && bin.isPickable === true);
  }

  async getBinLocation(binId: string): Promise<BinLocation | null> {
    const bin = await this.getById(binId);
    if (!bin) return null;
    const zoneService = new WarehouseZoneService();
    const zone = await zoneService.getById(bin.zoneId);
    if (!zone) return null;
    const warehouseService = new BaseService<Warehouse>(COLLECTIONS.WAREHOUSES);
    const warehouse = await warehouseService.getById(bin.warehouseId);
    return {
      warehouseId: bin.warehouseId,
      zoneId: bin.zoneId,
      binId: bin.id,
      zoneCode: zone.code,
      binCode: bin.code,
      fullPath: `${warehouse?.name || 'Unknown'} / ${zone.code} / ${bin.code}`,
    };
  }

  /**
   * Add/remove occupancy on one bin.
   *
   * Read-modify-write inside a transaction: two put-aways picking the same bin
   * concurrently used to read the same occupancy and the last write won,
   * losing the other's units (and the bin balance with it).
   */
  async updateBinOccupancy(binId: string, change: number): Promise<void> {
    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.WAREHOUSE_BINS, binId);
        const snap = await ctx.get(ref);
        const bin = snap.data() as WarehouseBin | undefined;
        if (!bin) throw new Error('Bin not found');
        const newOccupancy = (bin.currentOccupancy || 0) + change;
        if (newOccupancy < 0) throw new Error('Occupancy cannot be negative');
        ctx.update(ref, { currentOccupancy: newOccupancy });
      },
    });
  }

  async deactivateBin(id: string, userId: string, userEmail: string): Promise<void> {
    const bin = await this.getById(id);
    if (!bin) throw new Error('Bin not found');
    await this.updateWithAudit(
      id,
      { isActive: false },
      userId,
      userEmail,
    );
  }

  async setupWarehouseLayout(
    warehouseId: string,
    layout: {
      zones: Array<{
        name: string;
        code: string;
        type: ZoneType;
        bins: Array<{
          name: string;
          code: string;
          aisle?: string;
          rack?: string;
          shelf?: string;
        }>;
      }>;
    },
  ): Promise<{ zones: WarehouseZone[]; bins: WarehouseBin[] }> {
    await AuthorizationService.requirePermission(Permissions.WAREHOUSES_WRITE);
    const warehouse = await new BaseService<Warehouse>(COLLECTIONS.WAREHOUSES).getById(warehouseId);
    if (!warehouse || warehouse.isActive === false) {
      throw new Error(`المستودع غير موجود أو غير نشط: ${warehouseId}`);
    }

    // Validate the WHOLE layout before writing anything: a duplicate code on the
    // last zone must not leave the first zones half-created.
    const zoneService = new WarehouseZoneService();
    const seenZoneCodes = new Set<string>();
    const seenBinCodes = new Set<string>();
    for (const zoneDef of layout.zones) {
      if (seenZoneCodes.has(zoneDef.code)) {
        throw new Error(`كود المنطقة مكرر في الطلب: ${zoneDef.code}`);
      }
      seenZoneCodes.add(zoneDef.code);
      if (await zoneService.getZoneByCode(warehouseId, zoneDef.code)) {
        throw new Error(`كود المنطقة «${zoneDef.code}» مستخدم بالفعل في هذا المستودع`);
      }
      for (const binDef of zoneDef.bins) {
        if (seenBinCodes.has(binDef.code)) {
          throw new Error(`كود الرف مكرر في الطلب: ${binDef.code}`);
        }
        seenBinCodes.add(binDef.code);
      }
    }

    // ONE transaction: zones and bins either all exist or none do.
    return runBusinessTransaction({
      operation: async (ctx) => {
        const createdZones: WarehouseZone[] = [];
        const createdBins: WarehouseBin[] = [];

        for (const zoneDef of layout.zones) {
          const zoneRef = doc(ctx.collectionRef(COLLECTIONS.WAREHOUSE_ZONES));
          const zoneData = {
            warehouseId,
            name: zoneDef.name,
            code: zoneDef.code,
            type: zoneDef.type,
            currentOccupancy: 0,
            isActive: true,
          };
          ctx.set(zoneRef, zoneData);
          createdZones.push({ id: zoneRef.id, ...zoneData } as WarehouseZone);

          for (const binDef of zoneDef.bins) {
            const binRef = doc(ctx.collectionRef(COLLECTIONS.WAREHOUSE_BINS));
            const binData = {
              warehouseId,
              zoneId: zoneRef.id,
              name: binDef.name,
              code: binDef.code,
              aisle: binDef.aisle,
              rack: binDef.rack,
              shelf: binDef.shelf,
              currentOccupancy: 0,
              isActive: true,
              isPickable: true,
              isReceivable: true,
            };
            ctx.set(binRef, binData);
            createdBins.push({ id: binRef.id, ...binData } as WarehouseBin);
          }
        }

        return { zones: createdZones, bins: createdBins };
      },
    });
  }
}

export const warehouseZoneService = new WarehouseZoneService();
export const warehouseBinService = new WarehouseBinService();
