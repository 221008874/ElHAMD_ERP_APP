import { describe, it, expect, vi, beforeEach } from 'vitest';
import { serverTimestamp } from 'firebase/firestore';

// `../TransactionContext` imports `src/lib/firebase.ts`, which calls
// `initializeApp()` + `initializeFirestore()` at IMPORT time. Stub it so loading
// the graph under test cannot construct a live Firestore client.
// See audit/static/firebase-reachability.mjs.
vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

vi.mock('firebase/firestore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('firebase/firestore')>();
  return {
    ...actual,
    doc: vi.fn(() => ({ id: 'mock-ref' })),
    // HARNESS FIX (P0-02). `getDoc` is spread from the real module, so it used to
    // receive the fake `{ id: 'mock-ref' }` ref from `doc` above and throw
    // `Expected type 'DocumentReference', but it was: a custom Object object`.
    //
    // That throw happened on EVERY warehouse read in this suite, and
    // `resolveNegativeStockAllowed` used to swallow it with `.catch(() => null)`
    // and fall back to the global setting. So the two tests named "should allow
    // negative stock when allowNegativeStock is true" were never exercising a
    // warehouse policy at all — they were asserting the global fallback, and
    // only because the read was broken.
    //
    // With the fail-closed resolver (a failed warehouse read now DENIES rather
    // than inheriting Global) those tests correctly turned red. The fix is to
    // make the read a genuine SUCCESS returning a warehouse with NO override, so
    // the suite tests what it claims: global allow + absent override => inherit
    // and permit. `NegativeStockPolicy.resolve.test.ts` covers the warehouse
    // override and the read-failure branches separately.
    getDoc: vi.fn(async () => ({
      id: 'warehouse1',
      exists: () => true,
      data: () => ({ id: 'warehouse1', code: 'W1', name: 'Warehouse One', isActive: true }),
    })),
  };
});

import { InventoryTransactionService } from '../InventoryTransactionService';
import * as SettingsService from '../SettingsService';
import type { TransactionContext } from '../TransactionContext';

describe('InventoryTransactionService.ensureAndUpdateStock', () => {
  const stockLevelId = 'stockLevel1';
  const productId = 'product1';
  const warehouseId = 'warehouse1';

  // We'll mock the TransactionContext methods
  let mockDocRef: vi.Mock;
  let mockGet: vi.Mock;
  let mockSet: vi.Mock;
  let mockUpdate: vi.Mock;

  beforeEach(() => {
    vi.clearAllMocks();
    // Default settings: allowNegativeStock = false
    vi.spyOn(SettingsService.settingsService, 'getGeneralSettings').mockResolvedValue({
      allowNegativeStock: false,
    });

    // Setup mock ctx methods
    mockDocRef = vi.fn();
    mockGet = vi.fn();
    mockSet = vi.fn();
    mockUpdate = vi.fn();
  });

  const createCtx = (): TransactionContext => ({
    userId: 'user1',
    docRef: mockDocRef,
    get: mockGet,
    set: mockSet,
    update: mockUpdate,
  });

  it('should throw error when stock would go negative and allowNegativeStock is false', async () => {
    // Simulate existing stock level with quantity 5
    const mockSnap = {
      data: () => ({
        quantity: 5,
        availableQuantity: 5,
        reservedQuantity: 0,
        productId,
        warehouseId,
        productName: 'Test Product',
        productCode: 'TP001',
      }),
    };
    mockGet.mockResolvedValue(mockSnap);
    // docRef can be called with any args, we just need it to be called
    mockDocRef.mockReturnValue('mock-ref');

    // Try to remove 10 units (delta = -10) -> would go to -5
    await expect(
      InventoryTransactionService.ensureAndUpdateStock(
        createCtx(),
        stockLevelId,
        productId,
        warehouseId,
        -10,
        'Test Product',
        'TP001',
      )
    ).rejects.toThrow(
      /Insufficient unreserved stock for product Test Product: have 5 available, need 10/
    );

    // Ensure update was not called
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('should allow negative stock when allowNegativeStock is true', async () => {
    // Mock settings to allow negative stock
    vi.spyOn(SettingsService.settingsService, 'getGeneralSettings').mockResolvedValue({
      allowNegativeStock: true,
    });

    // Existing stock quantity 5
    const mockSnap = {
      data: () => ({
        quantity: 5,
        availableQuantity: 5,
        reservedQuantity: 0,
        productId,
        warehouseId,
        productName: 'Test Product',
        productCode: 'TP001',
      }),
    };
    mockGet.mockResolvedValue(mockSnap);
    mockDocRef.mockReturnValue('mock-ref');

    // Remove 10 units -> new quantity -5
    const result = await InventoryTransactionService.ensureAndUpdateStock(
      createCtx(),
      stockLevelId,
      productId,
      warehouseId,
      -10,
      'Test Product',
      'TP001',
    );

    // Should have called update with newQuantity -5 and newAvailable -5
    expect(mockUpdate).toHaveBeenCalledWith(
      'mock-ref',
      {
        quantity: -5,
        availableQuantity: -5,
      }
    );
    expect(result).toEqual({ quantity: -5, availableQuantity: -5 });
  });

  it('should not create a negative stock level when none exists and negative stock is disabled', async () => {
    mockGet.mockResolvedValue({ data: () => null });
    mockDocRef.mockReturnValue('mock-ref');

    await expect(
      InventoryTransactionService.ensureAndUpdateStock(
        createCtx(),
        stockLevelId,
        productId,
        warehouseId,
        -3,
        'Test Product',
        'TP001',
      )
    ).rejects.toThrow('Insufficient unreserved stock for product Test Product: have 0 available, need 3');
    expect(mockSet).not.toHaveBeenCalled();
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('should create a negative stock level when none exists and negative stock is enabled', async () => {
    vi.spyOn(SettingsService.settingsService, 'getGeneralSettings').mockResolvedValue({
      allowNegativeStock: true,
    });
    mockGet.mockResolvedValue({ data: () => null });
    mockDocRef.mockReturnValue('mock-ref');

    const result = await InventoryTransactionService.ensureAndUpdateStock(
      createCtx(),
      stockLevelId,
      productId,
      warehouseId,
      -3,
      'Test Product',
      'TP001',
    );

    expect(result).toEqual({ quantity: -3, availableQuantity: -3 });
    expect(mockSet).toHaveBeenCalledWith('mock-ref', expect.objectContaining({
      quantity: -3,
      availableQuantity: -3,
    }));
  });

  it('should create new stock level when none exists', async () => {
    mockGet.mockResolvedValue({ data: () => null }); // no existing stock
    mockDocRef.mockReturnValue('mock-ref');

    const result = await InventoryTransactionService.ensureAndUpdateStock(
      createCtx(),
      stockLevelId,
      productId,
      warehouseId,
      100,
      'Test Product',
      'TP001',
    );

    expect(mockSet).toHaveBeenCalledWith(
      'mock-ref',
      {
        productId,
        warehouseId,
        productName: 'Test Product',
        productCode: 'TP001',
        quantity: 100,
        reservedQuantity: 0,
        availableQuantity: 100,
        quarantinedQuantity: 0,
        blockedQuantity: 0,
        minimumStockLevel: 0,
      }
    );
    expect(result).toEqual({ quantity: 100, availableQuantity: 100 });
  });
});

describe('InventoryTransactionService.aggregateByProduct', () => {
  it('sums duplicate product lines before stock mutation', () => {
    const result = InventoryTransactionService.aggregateByProduct(
      [
        { productId: 'prod-1', quantity: 2 },
        { productId: 'prod-2', quantity: 4 },
        { productId: 'prod-1', quantity: 3 },
      ],
      (line) => line.quantity,
      (line, quantity) => ({ ...line, quantity }),
    );

    expect(result).toEqual([
      { productId: 'prod-1', quantity: 5 },
      { productId: 'prod-2', quantity: 4 },
    ]);
  });
});

describe('InventoryTransactionService.availabilityMismatches', () => {
  it('reports nothing when every stored counter matches the invariant', () => {
    const rows = [
      { id: 'sl-1', productId: 'p1', warehouseId: 'w1', quantity: 10, reservedQuantity: 2, quarantinedQuantity: 1, blockedQuantity: 1, availableQuantity: 6 },
      // stock_lots carry no blockedQuantity: missing reads as 0.
      { id: 'lot-1', productId: 'p1', warehouseId: 'w1', quantity: 5, reservedQuantity: 1, quarantinedQuantity: 2, availableQuantity: 2 },
    ];
    expect(InventoryTransactionService.availabilityMismatches('stock_levels', rows)).toEqual([]);
  });

  it('reports a row whose counter disagrees, with stored/expected/delta', () => {
    const [mismatch] = InventoryTransactionService.availabilityMismatches('stock_levels', [
      { id: 'sl-1', productId: 'p1', warehouseId: 'w1', quantity: 10, reservedQuantity: 2, quarantinedQuantity: 1, blockedQuantity: 1, availableQuantity: 8 },
    ]);
    expect(mismatch).toEqual({
      collection: 'stock_levels', id: 'sl-1', productId: 'p1', warehouseId: 'w1',
      stored: 8, expected: 6, delta: 2,
    });
  });

  it('reports a row with no stored counter at all (legacy document)', () => {
    const [mismatch] = InventoryTransactionService.availabilityMismatches('stock_lots', [
      { id: 'lot-1', quantity: 5, reservedQuantity: 1 },
    ]);
    expect(mismatch).toMatchObject({ id: 'lot-1', stored: null, expected: 4, delta: 4 });
  });
});

describe('InventoryTransactionService.createMovement', () => {
  let mockCollectionRef: vi.Mock;
  let mockDocRef: vi.Mock;
  let mockGet: vi.Mock;
  let mockSet: vi.Mock;
  let mockUpdate: vi.Mock;

  beforeEach(() => {
    vi.clearAllMocks();
    mockCollectionRef = vi.fn().mockReturnValue({ id: 'mock-collection' });
    mockDocRef = vi.fn();
    mockGet = vi.fn();
    mockSet = vi.fn();
    mockUpdate = vi.fn();
  });

  const createCtx = (): TransactionContext => ({
    userId: 'user1',
    docRef: mockDocRef,
    get: mockGet,
    set: mockSet,
    update: mockUpdate,
    collectionRef: mockCollectionRef,
  } as unknown as TransactionContext);

  const validMovement = {
    productId: 'product1',
    warehouseId: 'warehouse1',
    movementType: 'adjustment' as const,
    quantity: 5,
    referenceType: 'stock_adjustment',
    referenceId: 'ADJ-000001',
  };

  it('rejects an invalid movement type', () => {
    expect(() => InventoryTransactionService.createMovement(createCtx(), {
      ...validMovement,
      movementType: 'receipt' as never,
    })).toThrow('Invalid inventory movement type');
    expect(mockSet).not.toHaveBeenCalled();
  });

  it('rejects zero, non-finite, and infinite movement quantities', () => {
    for (const quantity of [0, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(() => InventoryTransactionService.createMovement(createCtx(), {
        ...validMovement,
        quantity,
      })).toThrow('Inventory movement quantity must be finite and non-zero');
    }
    expect(mockSet).not.toHaveBeenCalled();
  });

  it('rejects missing product, warehouse, and reference fields', () => {
    const requiredFields = ['productId', 'warehouseId', 'referenceType', 'referenceId'] as const;
    for (const field of requiredFields) {
      expect(() => InventoryTransactionService.createMovement(createCtx(), {
        ...validMovement,
        [field]: '   ',
      })).toThrow();
    }
    expect(mockSet).not.toHaveBeenCalled();
  });

  it('should write createdAt so adjustment movements are listable by createdAt order', () => {
    InventoryTransactionService.createMovement(createCtx(), {
      productId: 'product1',
      warehouseId: 'warehouse1',
      movementType: 'adjustment',
      quantity: 5,
      referenceType: 'stock_adjustment',
      referenceId: 'ADJ-000001',
      notes: 'Adjustment reason: COUNT_CORRECTION',
    });

    expect(mockSet).toHaveBeenCalledTimes(1);
    const [ref, data] = mockSet.mock.calls[0]!;
    expect(ref).toBeDefined();
    expect(data).toMatchObject({
      productId: 'product1',
      warehouseId: 'warehouse1',
      movementType: 'adjustment',
      quantity: 5,
      referenceType: 'stock_adjustment',
      referenceId: 'ADJ-000001',
      notes: 'Adjustment reason: COUNT_CORRECTION',
      createdBy: 'user1',
      createdAt: serverTimestamp(),
    });
  });
});