import { describe, it, expect, vi, beforeEach } from 'vitest';
import { serverTimestamp } from 'firebase/firestore';

vi.mock('firebase/firestore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('firebase/firestore')>();
  return {
    ...actual,
    doc: vi.fn(() => ({ id: 'mock-ref' })),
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