/**
 * `SerialNumberService.releaseFromOrder` - the unit half of the pair.
 *
 * The emulator suite (`serialRelease.e2e.test.ts`) proves which write idiom the
 * DATABASE accepts. This file proves the SERVICE actually emits that idiom, so
 * the two together close the loop: a regression to `null` or `undefined` breaks a
 * test on either side of the boundary rather than silently in production.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { deleteField } from 'firebase/firestore';

const updates: Array<{ ref: unknown; data: Record<string, unknown> }> = [];
let serialDoc: Record<string, unknown> | null = null;
const stockLevels: Record<string, Record<string, unknown>> = {};

vi.mock('firebase/firestore', () => ({
  doc: (...parts: string[]) => ({ path: parts.join('/') }),
  collection: (name: string) => name,
  where: () => ({}),
  orderBy: () => ({}),
  limit: () => ({}),
  query: () => ({}),
  getDocs: async () => ({ docs: [] }),
  // The standalone read backing `getById` (the OUTSIDE-transaction load).
  getDoc: async () => ({ exists: () => serialDoc !== null, id: 'sr-1', data: () => serialDoc ?? {} }),
  serverTimestamp: () => ({ __sentinel: 'serverTimestamp' }),
  FieldValue: { delete: () => deleteField() },
  deleteField: () => ({ __sentinel: 'deleteField' }),
}));

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

// The release path is an inventory write; the service now checks the permission
// locally as well as in firestore.rules.
vi.mock('../AuthorizationService', () => ({
  AuthorizationService: { requirePermission: vi.fn(async () => ({ userId: 'u1', permissions: [] })) },
}));

vi.mock('../TransactionContext', () => ({
  runBusinessTransaction: async ({ operation, audit }: any) => {
    const ctx = {
      get: async (ref: any) => {
        // `moveSerialNumber` reads the serial and both stock levels through the
        // transaction; `releaseFromOrder` reads only the serial. Dispatch on the
        // collection so each path sees a doc of the right shape.
        const col = ref?.col;
        if (col === 'serial_numbers') {
          return { exists: () => serialDoc !== null, id: 'sr-1', data: () => serialDoc ?? {} };
        }
        if (col === 'stock_levels') {
          const lvl = stockLevels[ref.id] ?? null;
          return { exists: () => lvl !== null, id: ref.id, data: () => lvl ?? {} };
        }
        // Legacy ref shape from `getDocRef` (used by the release path).
        return { exists: () => serialDoc !== null, id: 'sr-1', data: () => serialDoc ?? {} };
      },
      docRef: (col: string, id: string) => ({ col, id }),
      update: (ref: unknown, data: Record<string, unknown>) => { updates.push({ ref, data }); },
      set: () => {},
      delete: () => {},
      collectionRef: (n: string) => n,
      addAuditEntry: () => {},
    };
    const result = await operation(ctx);
    if (audit?.metadata) audit.metadata(result);
    return result;
  },
  runBusinessBatch: async () => {},
}));

vi.mock('../InventoryTransactionService', () => ({
  InventoryTransactionService: {
    // Mirrors the real contract: `num` coerces anything non-numeric to 0.
    num: (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0),
    resolveStockLevelId: async (productId: string, warehouseId: string) => ({
      id: `${productId}__${warehouseId}`,
      exists: true,
    }),
  },
}));

const { serialNumberService } = await import('../SerialNumberService');

describe('SerialNumberService.releaseFromOrder', () => {
  beforeEach(() => {
    updates.length = 0;
    serialDoc = {
      id: 'sr-1',
      serialNumber: 'SN-0001',
      productId: 'prod-1',
      warehouseId: 'wh-1',
      status: 'in_stock',
      currentOrderId: 'ORDER-77',
    };
  });

  it('clears currentOrderId with the deleteField() sentinel, not null or undefined', async () => {
    await serialNumberService.releaseFromOrder('sr-1', 'u1', 'u1@example.com');

    expect(updates).toHaveLength(1);
    const payload = updates[0]!.data;

    expect(payload.currentOrderId).toEqual({ __sentinel: 'deleteField' });
    // Guard the two silent/wrong idioms explicitly.
    expect(payload.currentOrderId).not.toBeNull();
    expect(payload.currentOrderId).not.toBeUndefined();
  });

  it('still stamps updatedAt/updatedBy so the audit trail stays intact', async () => {
    await serialNumberService.releaseFromOrder('sr-1', 'u1', 'u1@example.com');
    const payload = updates[0]!.data;
    expect(payload.updatedBy).toBe('u1');
    expect(payload.updatedAt).toEqual({ __sentinel: 'serverTimestamp' });
  });

  it('refuses a serial that does not exist rather than writing to nothing', async () => {
    serialDoc = null;
    await expect(
      serialNumberService.releaseFromOrder('sr-missing', 'u1', 'u1@example.com'),
    ).rejects.toThrow('Serial number not found');
    expect(updates).toHaveLength(0);
  });

});

// ---------------------------------------------------------------------------
// Sibling defect: the RETURN movement cleared `currentShipmentId` with an
// explicit `null`, which firestore.rules rejects through `validOptionalString`
// - so the whole transaction failed. Same rule, same field family, same idiom as
// the order-binding release above.
// ---------------------------------------------------------------------------

describe('SerialNumberService.moveSerialNumber - return movement', () => {
  /** The `serial_numbers` write the return path performs. */
  const serialUpdate = () => {
    const hit = updates.find((u) => (u.ref as { col?: string })?.col === 'serial_numbers');
    return hit?.data;
  };

  beforeEach(() => {
    updates.length = 0;
    for (const k of Object.keys(stockLevels)) delete stockLevels[k];
    serialDoc = {
      id: 'sr-1',
      serialNumber: 'SN-0001',
      productId: 'prod-1',
      warehouseId: 'wh-ship',
      status: 'shipped',
      qualityStatus: 'passed',
      currentShipmentId: 'SHP-42',
    };
    stockLevels['prod-1__wh-ship'] = { quantity: 0, reservedQuantity: 0, availableQuantity: 0 };
    stockLevels['prod-1__wh-back'] = { quantity: 4, reservedQuantity: 0, availableQuantity: 4 };
  });

  const doReturn = () => serialNumberService.moveSerialNumber({
    serialNumberId: 'sr-1',
    movementType: 'return',
    fromWarehouseId: 'wh-ship',
    toWarehouseId: 'wh-back',
  } as never);

  it('clears currentShipmentId with the deleteField() sentinel, not null', async () => {
    await doReturn();

    const data = serialUpdate();
    expect(data).toBeDefined();
    expect(data!.currentShipmentId).toEqual({ __sentinel: 'deleteField' });

    // The exact contract violation being guarded against.
    expect(data!.currentShipmentId).not.toBeNull();
    expect(data!.currentShipmentId).not.toBeUndefined();
  });

  it('still marks the serial returned - the fix does not touch the return flow', async () => {
    await doReturn();
    expect(serialUpdate()!.status).toBe('returned');
  });

  it('leaves currentShipmentId alone on a NON-return movement', async () => {
    // Shipping requires the serial to be back in stock with available
    // aggregate quantity, so this case uses the in_stock precondition.
    serialDoc = { ...serialDoc!, status: 'in_stock' };
    await serialNumberService.moveSerialNumber({
      serialNumberId: 'sr-1',
      movementType: 'shipping',
      fromWarehouseId: 'wh-back',
      toWarehouseId: 'wh-ship',
      shipmentId: 'SHP-99',
    } as never);

    const data = serialUpdate();
    expect(data!.status).toBe('shipped');
    expect(data!.currentShipmentId).toBe('SHP-99');
  });
});