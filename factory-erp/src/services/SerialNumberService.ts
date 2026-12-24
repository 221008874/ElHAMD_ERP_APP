import { doc, where, deleteField, type QueryConstraint } from 'firebase/firestore';
import { BaseService, type PaginatedResult } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import { InventoryTransactionService } from './InventoryTransactionService';
import { runBusinessTransaction } from './TransactionContext';
import { AuthorizationService } from './AuthorizationService';
import { Permissions } from '../constants/permissions';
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

  /**
   * Every serial mutation is an inventory write, and `firestore.rules` already
   * requires `inventory:write` for it. Checked here too so a caller without the
   * permission is refused locally with a clear message instead of a raw
   * PERMISSION_DENIED from the database -- the convention the rest of the
   * inventory services follow (see LotService.assertCanWrite).
   */
  private async assertCanWrite(): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.INVENTORY_WRITE);
  }

  async createSerialNumber(data: SerialNumberCreate): Promise<SerialNumber> {
    await this.assertCanWrite();
    const existing = await this.getSerialNumber(data.serialNumber);
    if (existing) throw new Error(`Serial number ${data.serialNumber} already exists`);
    const { id: stockLevelId } = await InventoryTransactionService.resolveStockLevelId(
      data.productId,
      data.warehouseId,
    );
    const id = await runBusinessTransaction({
      operation: async (ctx) => {
        await InventoryTransactionService.ensureAndUpdateStock(
          ctx,
          stockLevelId,
          data.productId,
          data.warehouseId,
          1,
        );
        const ref = doc(ctx.collectionRef(COLLECTIONS.SERIAL_NUMBERS));
        ctx.set(ref, {
          ...data,
          status: 'in_stock',
          qualityStatus: data.qualityStatus ?? 'pending',
        });
        return ref.id;
      },
    });
    const serial = await this.getById(id);
    if (!serial) throw new Error('Serial number not found');
    return serial;
  }

  async updateSerialNumber(id: string, data: SerialNumberUpdate): Promise<void> {
    await this.assertCanWrite();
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
    await this.assertCanWrite();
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
    await this.assertCanWrite();
    const initial = await this.getById(movement.serialNumberId);
    if (!initial) throw new Error('Serial number not found');
    const sourceWarehouseId = movement.fromWarehouseId ?? initial.warehouseId;
    const destinationWarehouseId = movement.toWarehouseId ?? sourceWarehouseId;
    const [sourceStock, destinationStock] = await Promise.all([
      InventoryTransactionService.resolveStockLevelId(initial.productId, sourceWarehouseId),
      InventoryTransactionService.resolveStockLevelId(initial.productId, destinationWarehouseId),
    ]);
    await runBusinessTransaction({
      operation: async (ctx) => {
        const serialRef = ctx.docRef(COLLECTIONS.SERIAL_NUMBERS, movement.serialNumberId);
        const serialSnap = await ctx.get(serialRef);
        const serial = serialSnap.data() as SerialNumber | undefined;
        if (!serial) throw new Error('Serial number not found');
        const sourceRef = ctx.docRef(COLLECTIONS.STOCK_LEVELS, sourceStock.id);
        const destinationRef = ctx.docRef(COLLECTIONS.STOCK_LEVELS, destinationStock.id);
        const sourceSnap = await ctx.get(sourceRef);
        const destinationSnap = sourceStock.id === destinationStock.id ? sourceSnap : await ctx.get(destinationRef);
        const source = sourceSnap.data() as { quantity?: number; reservedQuantity?: number; availableQuantity?: number; quarantinedQuantity?: number; blockedQuantity?: number } | undefined;
        const destination = destinationSnap?.data() as typeof source;
        if (movement.movementType === 'shipping' || movement.movementType === 'scrap' || movement.movementType === 'transfer') {
          if (serial.status !== 'in_stock') throw new Error('Serial number is not available');
          if (movement.movementType !== 'scrap' && serial.qualityStatus !== 'passed') throw new Error('Serial number is not quality released');
          if (!source || InventoryTransactionService.num(source.quantity) < 1) {
            throw new Error('Aggregate stock is not available for serial movement');
          }
        }
        if (movement.movementType === 'shipping' || movement.movementType === 'scrap' || (movement.movementType === 'transfer' && sourceStock.id !== destinationStock.id)) {
          const quantity = InventoryTransactionService.num(source?.quantity) - 1;
          const reserved = InventoryTransactionService.num(source?.reservedQuantity);
          const held = InventoryTransactionService.num(source?.quarantinedQuantity) + InventoryTransactionService.num(source?.blockedQuantity);
          ctx.update(sourceRef, { quantity, availableQuantity: quantity - reserved - held });
        }
        if ((movement.movementType === 'receiving' || movement.movementType === 'return' || (movement.movementType === 'transfer' && sourceStock.id !== destinationStock.id)) && sourceStock.id !== destinationStock.id) {
          const quantity = InventoryTransactionService.num(destination?.quantity) + 1;
          const reserved = InventoryTransactionService.num(destination?.reservedQuantity);
          const held = InventoryTransactionService.num(destination?.quarantinedQuantity) + InventoryTransactionService.num(destination?.blockedQuantity);
          if (destination) ctx.update(destinationRef, { quantity, availableQuantity: quantity - reserved - held });
          else {
            ctx.set(destinationRef, {
              productId: serial.productId,
              warehouseId: destinationWarehouseId,
              productName: serial.productName ?? '',
              productCode: serial.productCode ?? '',
              quantity: 1,
              reservedQuantity: 0,
              availableQuantity: 1,
              quarantinedQuantity: 0,
              blockedQuantity: 0,
              minimumStockLevel: 0,
            });
          }
        }
        const updateData: Partial<SerialNumber> = {
          warehouseId: destinationWarehouseId,
          locationZone: movement.toLocation ?? serial.locationZone,
          lastLocationChange: new Date(),
        };
        if (movement.movementType === 'shipping') {
          updateData.status = 'shipped';
          updateData.currentShipmentId = movement.shipmentId;
        } else if (movement.movementType === 'return') {
          updateData.status = 'returned';
        } else if (movement.movementType === 'scrap') {
          updateData.status = 'scrapped';
        } else {
          updateData.status = 'in_stock';
        }
        ctx.update(serialRef, {
          ...updateData,
          // On a return the serial leaves the shipment it was bound to, so
          // `currentShipmentId` must be released. `deleteField()`, NOT `null`:
          // firestore.rules validates this field with `validOptionalString`
          // (:1013 -> :134), which is `!hasAny(field) || field is string`, so a
          // present `null` is rejected and the whole transaction fails. Same
          // sibling idiom as `releaseFromOrder` above; pinned by
          // serialRelease.e2e.test.ts against a real emulator.
          ...(movement.movementType === 'return' ? { currentShipmentId: deleteField() } : {}),
        } as Partial<SerialNumber> & Record<string, unknown>);
      },
    });
  }

  async assignToOrder(
    serialNumberId: string,
    orderId: string,
    _userId: string,
    _userEmail: string,
  ): Promise<void> {
    await this.assertCanWrite();
    await runBusinessTransaction({
      operation: async (ctx) => {
        const serialRef = ctx.docRef(COLLECTIONS.SERIAL_NUMBERS, serialNumberId);
        const serialSnap = await ctx.get(serialRef);
        const serial = serialSnap.data() as SerialNumber | undefined;
        if (!serial) throw new Error('Serial number not found');
        if (serial.status !== 'in_stock') throw new Error('Serial number is not available');
        if (serial.currentOrderId && serial.currentOrderId !== orderId) {
          throw new Error(
            `Serial number ${serial.serialNumber} is already assigned to order ${serial.currentOrderId}`,
          );
        }
        ctx.update(serialRef, {
          currentOrderId: orderId,
        });
        ctx.addAuditEntry(
          'SERIAL_ASSIGNED_TO_ORDER',
          COLLECTIONS.SERIAL_NUMBERS,
          serialNumberId,
          {
            before: { currentOrderId: serial.currentOrderId ?? null },
            after: { currentOrderId: orderId },
          },
        );
      },
    });
  }

  async releaseFromOrder(
    serialNumberId: string,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    await this.assertCanWrite();
    const serial = await this.getById(serialNumberId);
    if (!serial) throw new Error('Serial number not found');
    // `deleteField()`, NOT `null` and NOT `undefined`:
    //   - `undefined` is silently DROPPED by the shared client, which sets
    //     `ignoreUndefinedProperties: true` (src/lib/firebase.ts:23), so the
    //     release silently did nothing and the serial stayed bound to the order;
    //   - `null` is rejected outright, because firestore.rules validates this
    //     field with `validOptionalString` (:1726 -> :135), and `null` is not a
    //     string while the key is present.
    // `deleteField()` removes the key entirely, which is the only clearing
    // idiom the rules accept. Pinned by serialRelease.e2e.test.ts against a real
    // emulator, and by SerialNumberService.release.test.ts on the payload.
    //
    // Typed `Record<string, unknown>` rather than `Partial<SerialNumber>` because
    // the persisted field is `string` but the clearing value is a `FieldValue`
    // sentinel. Same pattern as `MaintenanceService` on `nextScheduledDate`.
    const releaseData: Record<string, unknown> = {
      currentOrderId: deleteField(),
    };
    await this.updateWithAudit(
      serialNumberId,
      releaseData,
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
