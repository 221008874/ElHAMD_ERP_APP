import { where, type QueryConstraint } from 'firebase/firestore';
import { BaseService, type PaginatedResult } from './BaseService';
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
    const zoneData = {
      ...data,
      currentOccupancy: 0,
      isActive: data.isActive !== false,
    };
    return this.create(zoneData as Partial<WarehouseZone> & Record<string, unknown>);
  }

  async updateZone(id: string, data: WarehouseZoneUpdate): Promise<void> {
    const zone = await this.getById(id);
    if (!zone) throw new Error('Zone not found');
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
    return this.query({
      constraints: [
        where('warehouseId', '==', warehouseId),
        where('isActive', '==', true),
      ],
      orderByField: 'code',
    });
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
    const bin = await this.getById(id);
    if (!bin) throw new Error('Bin not found');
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
    return this.query({
      constraints: [
        where('zoneId', '==', zoneId),
        where('isActive', '==', true),
      ],
      orderByField: 'code',
    });
  }

  async getPickableBins(zoneId?: string): Promise<WarehouseBin[]> {
    const constraints: QueryConstraint[] = [
      where('isPickable', '==', true),
      where('isActive', '==', true),
    ];
    if (zoneId) constraints.push(where('zoneId', '==', zoneId));
    return this.query({
      constraints,
      orderByField: 'code',
    });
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

  async updateBinOccupancy(binId: string, change: number): Promise<void> {
    const bin = await this.getById(binId);
    if (!bin) throw new Error('Bin not found');
    const newOccupancy = (bin.currentOccupancy || 0) + change;
    if (newOccupancy < 0) throw new Error('Occupancy cannot be negative');
    await this.update(binId, { currentOccupancy: newOccupancy } as Partial<WarehouseBin> & Record<string, unknown>);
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
    const createdZones: WarehouseZone[] = [];
    const createdBins: WarehouseBin[] = [];

    for (const zoneDef of layout.zones) {
      const zoneService = new WarehouseZoneService();
      const zone = await zoneService.createZone({
        warehouseId,
        name: zoneDef.name,
        code: zoneDef.code,
        type: zoneDef.type,
      });
      createdZones.push(zone);

      for (const binDef of zoneDef.bins) {
        const bin = await this.createBin({
          warehouseId,
          zoneId: zone.id,
          name: binDef.name,
          code: binDef.code,
          aisle: binDef.aisle,
          rack: binDef.rack,
          shelf: binDef.shelf,
        });
        createdBins.push(bin);
      }
    }

    return { zones: createdZones, bins: createdBins };
  }
}

export const warehouseZoneService = new WarehouseZoneService();
export const warehouseBinService = new WarehouseBinService();
