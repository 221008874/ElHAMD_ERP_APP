import { where, type QueryConstraint } from 'firebase/firestore';
import { BaseService, type PaginatedResult } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import type {
  SerialNumber,
  SerialNumberCreate,
  SerialNumberUpdate,
  SerialNumberListParams,
  SerialNumberScanResult,
  SerialNumberMovement,
} from '../types/firebase';

export class SerialNumberService extends BaseService<SerialNumber> {
  constructor() {
    super(COLLECTIONS.SERIAL_NUMBERS);
  }

  async createSerialNumber(data: SerialNumberCreate): Promise<SerialNumber> {
    const serialData = {
      ...data,
      status: data.status || 'in_stock',
      qualityStatus: data.qualityStatus || 'pending',
    };
    return this.create(serialData as Partial<SerialNumber> & Record<string, unknown>);
  }

  async updateSerialNumber(id: string, data: SerialNumberUpdate): Promise<void> {
    const serial = await this.getById(id);
    if (!serial) throw new Error('Serial number not found');
    await this.update(id, data as Partial<SerialNumber> & Record<string, unknown>);
  }

  async listSerialNumbers(params: SerialNumberListParams): Promise<PaginatedResult<SerialNumber>> {
    const constraints: QueryConstraint[] = [];
    if (params.productId) constraints.push(where('productId', '==', params.productId));
    if (params.warehouseId) constraints.push(where('warehouseId', '==', params.warehouseId));
    if (params.status) constraints.push(where('status', '==', params.status));
    if (params.qualityStatus) constraints.push(where('qualityStatus', '==', params.qualityStatus));
    if (params.lotNumber) constraints.push(where('lotNumber', '==', params.lotNumber));
    if (params.search?.trim()) {
      const term = params.search.trim();
      // High sentinel (same convention as BaseEntityService) so the range
      // covers every string with the prefix.
      const hi = String.fromCharCode(0xf8ff);
      constraints.push(
        where('serialNumber', '>=', term),
        where('serialNumber', '<=', term + hi),
      );
    }
    return this.queryPaginated({
      constraints,
      orderByField: 'serialNumber',
      limitCount: params.limit ?? 50,
      cursor: params.startAfterId,
    });
  }

  async getSerialNumber(serialNumber: string): Promise<SerialNumber | null> {
    const serials = await this.query({
      constraints: [where('serialNumber', '==', serialNumber)],
      limitCount: 1,
    });
    return serials[0] ?? null;
  }

  async getSerialNumbersByLot(lotNumber: string): Promise<SerialNumber[]> {
    return this.query({
      constraints: [where('lotNumber', '==', lotNumber)],
      orderByField: 'serialNumber',
    });
  }

  async getSerialNumbersByProduct(productId: string, warehouseId?: string): Promise<SerialNumber[]> {
    const constraints: QueryConstraint[] = [where('productId', '==', productId)];
    if (warehouseId) constraints.push(where('warehouseId', '==', warehouseId));
    return this.query({
      constraints,
      orderByField: 'serialNumber',
    });
  }

  async getAvailableSerialNumbers(productId: string, warehouseId: string): Promise<SerialNumber[]> {
    return this.query({
      constraints: [
        where('productId', '==', productId),
        where('warehouseId', '==', warehouseId),
        where('status', '==', 'in_stock'),
        where('qualityStatus', '==', 'passed'),
      ],
      orderByField: 'serialNumber',
    });
  }

  async scanSerialNumber(serialNumber: string): Promise<SerialNumberScanResult> {
    const serial = await this.getSerialNumber(serialNumber);
    if (!serial) {
      return { found: false, error: 'Serial number not found' };
    }
    await this.update(serial.id, {
      lastScannedAt: new Date(),
    } as Partial<SerialNumber> & Record<string, unknown>);
    return { found: true, serialNumber: serial };
  }

  async moveSerialNumber(movement: SerialNumberMovement): Promise<void> {
    const serial = await this.getById(movement.serialNumberId);
    if (!serial) throw new Error('Serial number not found');
    const updateData: Partial<SerialNumber> = {
      warehouseId: movement.toWarehouseId || serial.warehouseId,
      locationZone: movement.toLocation || serial.locationZone,
      lastLocationChange: new Date(),
    };
    if (movement.movementType === 'shipping') {
      updateData.status = 'shipped';
      updateData.currentShipmentId = movement.shipmentId;
    } else if (movement.movementType === 'return') {
      updateData.status = 'returned';
      updateData.currentShipmentId = undefined;
    } else if (movement.movementType === 'scrap') {
      updateData.status = 'scrapped';
    }
    await this.update(movement.serialNumberId, updateData as Partial<SerialNumber> & Record<string, unknown>);
  }

  async assignToOrder(
    serialNumberId: string,
    orderId: string,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    const serial = await this.getById(serialNumberId);
    if (!serial) throw new Error('Serial number not found');
    if (serial.status !== 'in_stock') throw new Error('Serial number is not available');
    await this.updateWithAudit(
      serialNumberId,
      {
        currentOrderId: orderId,
      },
      userId,
      userEmail,
    );
  }

  async releaseFromOrder(
    serialNumberId: string,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    const serial = await this.getById(serialNumberId);
    if (!serial) throw new Error('Serial number not found');
    await this.updateWithAudit(
      serialNumberId,
      {
        currentOrderId: undefined,
      },
      userId,
      userEmail,
    );
  }

  async getSerialNumberHistory(serialNumberId: string): Promise<SerialNumberMovement[]> {
    const serial = await this.getById(serialNumberId);
    if (!serial) throw new Error('Serial number not found');
    return [];
  }

  async bulkCreateSerialNumbers(
    serialNumbers: string[],
    productId: string,
    warehouseId: string,
    lotNumber?: string,
  ): Promise<SerialNumber[]> {
    const results: SerialNumber[] = [];
    for (const serialNum of serialNumbers) {
      const existing = await this.getSerialNumber(serialNum);
      if (existing) continue;
      const created = await this.createSerialNumber({
        serialNumber: serialNum,
        productId,
        warehouseId,
        lotNumber,
      });
      results.push(created);
    }
    return results;
  }
}

export const serialNumberService = new SerialNumberService();
