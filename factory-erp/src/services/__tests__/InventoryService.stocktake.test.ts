import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';

const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  docCounter: 0,
}));

const mockTimestamp = new Date('2026-06-21T00:00:00Z');

const mockAuthCtx = vi.hoisted(() => ({
  userId: 'user-1',
  userEmail: 'user@test.com',
  roleId: 'admin',
  permissions: ['inventory:write', 'inventory:transfer'] as any,
}));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockResolvedValue(mockAuthCtx),
    requireAllPermissions: vi.fn().mockResolvedValue(mockAuthCtx),
    resolveAuthContext: vi.fn().mockResolvedValue(mockAuthCtx),
  },
}));

vi.mock('firebase/firestore', () => {
  function genId() {
    mockStore.docCounter++;
    return `mock-${mockStore.docCounter}`;
  }
  function matches(docVal: Record<string, unknown>, constraints: { field: string; op: string; value: unknown }[], docId?: string) {
    for (const c of constraints) {
      if (c.field === '__name__') {
        // documentId() queries compare against the document key, not a field.
        if (c.op === 'in' && !(c.value as unknown[]).includes(docId)) return false;
        if (c.op === '==' && docId !== c.value) return false;
      } else if (c.op === '==') {
        if (docVal[c.field] !== c.value) return false;
      } else if (c.op === 'in') {
        if (!(c.value as unknown[]).includes(docVal[c.field])) return false;
      }
    }
    return true;
  }
  return {
    collection: (_db: unknown, name: string) => {
      if (!mockStore.data[name]) mockStore.data[name] = {};
      return { id: name, col: name, collectionName: name };
    },
    doc: vi.fn((first: unknown, second?: string, third?: string) => {
      if (second === undefined) {
        const ref = first as { collectionName?: string; id: string };
        return { col: ref.collectionName ?? ref.id, id: genId() };
      }
      if (third === undefined) return { col: second };
      return { col: second, id: third };
    }),
    getDoc: vi.fn(async (ref: { col: string; id: string }) => {
      const d = mockStore.data[ref.col]?.[ref.id];
      if (!d) return { id: ref.id, exists: () => false, data: () => undefined };
      return { id: ref.id, exists: () => true, data: () => ({ ...d }) };
    }),
    getDocs: vi.fn(async (q: unknown) => {
      const qObj = q as Record<string, unknown>;
      const colName = (qObj.col as string) || (qObj.collectionName as string);
      const constraints = (qObj.constraints as { field: string; op: string; value: unknown }[]) ?? [];
      const colData = mockStore.data[colName];
      if (!colData) return { docs: [], size: 0 };
      let entries = Object.entries(colData);
      if (constraints.length > 0) entries = entries.filter(([id, d]) => matches(d as Record<string, unknown>, constraints, id));
      return {
        docs: entries.map(([id, d]) => ({ id, data: () => { const { id: _id, ...rest } = d; return rest; } })),
        size: entries.length,
      };
    }),
    addDoc: vi.fn(async (colRef: { id: string }, data: Record<string, unknown>) => {
      const id = genId();
      if (!mockStore.data[colRef.id]) mockStore.data[colRef.id] = {};
      mockStore.data[colRef.id]![id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
      return { id, col: colRef.id };
    }),
    updateDoc: vi.fn(async () => {}),
    deleteDoc: vi.fn(async () => {}),
    setDoc: vi.fn(async () => {}),
    query: vi.fn((colRef: { id: string }, ...constraints: unknown[]) => {
      const parsed: { field: string; op: string; value: unknown }[] = [];
      for (const c of constraints) {
        if (c && typeof c === 'object' && 'field' in (c as object) && 'op' in (c as object)) {
          parsed.push(c as { field: string; op: string; value: unknown });
        }
      }
      return { col: colRef.id, collectionName: colRef.id, constraints: parsed };
    }),
    where: vi.fn((field: string, op: string, value: unknown) => ({ field, op, value })),
    documentId: vi.fn(() => '__name__'),
    orderBy: vi.fn(() => ({})),
    limit: vi.fn(() => ({})),
    startAfter: vi.fn(() => ({})),
    serverTimestamp: vi.fn(() => mockTimestamp),
    Timestamp: { now: vi.fn(() => mockTimestamp), fromDate: vi.fn((d: Date) => d) },
    runTransaction: vi.fn(async (_db: unknown, cb: (txn: any) => Promise<unknown>) => {
      const txn = {
        get: async (ref: { col: string; id: string }) => {
          const d = mockStore.data[ref.col]?.[ref.id];
          if (!d) return { id: ref.id, exists: () => false, data: () => undefined };
          return { id: ref.id, exists: () => true, data: () => ({ ...d }) };
        },
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
          mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
        },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          if (mockStore.data[ref.col]?.[ref.id]) {
            mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp };
          }
        },
        delete: (ref: { col: string; id: string }) => { delete mockStore.data[ref.col]?.[ref.id]; },
      };
      return cb(txn);
    }),
    writeBatch: vi.fn(() => {
      const ops: (() => void)[] = [];
      return {
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          ops.push(() => {
            if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
            mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
          });
        },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          ops.push(() => {
            if (mockStore.data[ref.col]?.[ref.id]) {
              mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp };
            }
          });
        },
        delete: (ref: { col: string; id: string }) => { ops.push(() => { delete mockStore.data[ref.col]?.[ref.id]; }); },
        commit: async () => { ops.forEach((op) => op()); },
      };
    }),
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

const { AuthorizationService } = await import('../AuthorizationService');
const { InventoryService } = await import('../InventoryService');

function seedLevels() {
  mockStore.data[COLLECTIONS.STOCK_LEVELS] = {
    'lvl-1': {
      id: 'lvl-1', productId: 'prod-1', warehouseId: 'wh-1', productName: 'Widget', productCode: 'PC-1',
      quantity: 10, reservedQuantity: 0, availableQuantity: 10,
      quarantinedQuantity: 0, blockedQuantity: 0, minimumStockLevel: 0,
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
    'lvl-2': {
      id: 'lvl-2', productId: 'prod-2', warehouseId: 'wh-1', productName: 'Gadget', productCode: 'PC-2',
      quantity: 5, reservedQuantity: 0, availableQuantity: 5,
      quarantinedQuantity: 0, blockedQuantity: 0, minimumStockLevel: 0,
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
  // Parent documents the create-time guards now require: an active warehouse
  // and active product masters for every level in scope.
  mockStore.data[COLLECTIONS.WAREHOUSES] = {
    'wh-1': { id: 'wh-1', name: 'Main WH', isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.PRODUCTS] = {
    'prod-1': { id: 'prod-1', name: 'Widget', unit: 'pcs', isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    'prod-2': { id: 'prod-2', name: 'Gadget', unit: 'pcs', isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
}

function seedAccounting() {
  mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS] = {
    default: {
      id: 'default', autoPostEnabled: true, currency: 'EGP',
      defaultInventoryAccountId: 'acc-inv',
      defaultInventoryAdjustmentAccountId: 'acc-adj',
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
  mockStore.data[COLLECTIONS.ACCOUNTS] = {
    'acc-inv': {
      id: 'acc-inv', code: '1140', name: 'Inventory', accountType: 'asset',
      isGroup: false, allowPosting: true, isActive: true, deletedAt: null,
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
    'acc-adj': {
      id: 'acc-adj', code: '5900', name: 'Inventory Adjustment', accountType: 'expense',
      isGroup: false, allowPosting: true, isActive: true, deletedAt: null,
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
  mockStore.data[COLLECTIONS.FISCAL_PERIODS] = {
    'fp-1': {
      id: 'fp-1', name: '2026', status: 'open', granularity: 'year',
      startDate: new Date('2020-01-01'), endDate: new Date('2099-12-31'),
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
}

describe('stocktake workflow', () => {
  let service: InventoryService;
  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    vi.clearAllMocks();
    seedLevels();
    service = new InventoryService();
  });

  it('full flow: create → freeze → count → approve posts variances', async () => {
    const take = await service.createStocktake({ warehouseId: 'wh-1' });
    expect(take.status).toBe('draft');
    expect(take.takeNumber).toMatch(/^ST-/);
    expect(take.lines).toHaveLength(2);

    await service.freezeStocktake(take.id);
    const frozen = await service.stocktakes.getById(take.id);
    expect(frozen!.status).toBe('frozen');
    expect(frozen!.lines.find((l) => l.productId === 'prod-1')!.frozenQty).toBe(10);

    await service.recordStocktakeCounts(take.id, [
      { productId: 'prod-1', countedQty: 8 },
      { productId: 'prod-2', countedQty: 5 },
    ]);
    const counted = await service.stocktakes.getById(take.id);
    expect(counted!.status).toBe('counted');
    expect(counted!.lines.find((l) => l.productId === 'prod-1')!.variance).toBe(-2);
    expect(counted!.lines.find((l) => l.productId === 'prod-2')!.variance).toBe(0);

    // approve must come from a different user (self-approval guard)
    const approver = { ...mockAuthCtx, userId: 'user-2', userEmail: 'u2@t.com' };
    vi.mocked(AuthorizationService.requireAllPermissions).mockResolvedValueOnce(approver);
    await service.approveStocktake(take.id);

    const approved = await service.stocktakes.getById(take.id);
    expect(approved!.status).toBe('approved');
    const lvl1 = mockStore.data[COLLECTIONS.STOCK_LEVELS]!['lvl-1'] as Record<string, unknown>;
    expect(lvl1.quantity).toBe(8);
    expect(lvl1.availableQuantity).toBe(8);
    // zero-variance line untouched, no movement for it
    const movements = Object.values(mockStore.data[COLLECTIONS.STOCK_MOVEMENTS] ?? {});
    expect(movements).toHaveLength(1);
    expect((movements[0] as any).referenceType).toBe('stocktake');
    expect((movements[0] as any).quantity).toBe(-2);
  });

  it('posts the inventory value adjustment to the ledger on approve', async () => {
    mockStore.data[COLLECTIONS.PRODUCTS]!['prod-1']!.costPrice = 12;
    mockStore.data[COLLECTIONS.PRODUCTS]!['prod-2']!.costPrice = 3;
    seedAccounting();

    const take = await service.createStocktake({ warehouseId: 'wh-1' });
    await service.freezeStocktake(take.id);
    await service.recordStocktakeCounts(take.id, [
      { productId: 'prod-1', countedQty: 8 },
      { productId: 'prod-2', countedQty: 6 },
    ]);
    const approver = { ...mockAuthCtx, userId: 'user-2', userEmail: 'u2@t.com' };
    vi.mocked(AuthorizationService.requireAllPermissions).mockResolvedValueOnce(approver);

    await service.approveStocktake(take.id);

    const entries = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {}) as Record<string, unknown>[];
    expect(entries).toHaveLength(1);
    const entry = entries[0]!;
    expect(entry.status).toBe('posted');
    expect(entry.sourceDocumentType).toBe('inventory_adjustment');
    // prod-1: −2 × 12 = −24, prod-2: +1 × 3 = +3 → net −21 (a loss):
    // Dr Inventory Adjustment 21 / Cr Inventory 21.
    expect(entry.lines).toEqual([
      expect.objectContaining({ accountId: 'acc-adj', debit: 21, credit: 0 }),
      expect.objectContaining({ accountId: 'acc-inv', debit: 0, credit: 21 }),
    ]);
    expect(entry.totalDebit).toBe(21);
    expect(entry.totalCredit).toBe(21);
  });

  it('rejects approve by the creator (self-approval)', async () => {
    const take = await service.createStocktake({ warehouseId: 'wh-1' });
    await service.freezeStocktake(take.id);
    await service.recordStocktakeCounts(take.id, [
      { productId: 'prod-1', countedQty: 9 },
      { productId: 'prod-2', countedQty: 5 },
    ]);
    await expect(service.approveStocktake(take.id)).rejects.toThrow(/own stocktake/);
    expect((await service.stocktakes.getById(take.id))!.status).toBe('counted');
  });

  it('rejects partial counts without changing frozen status', async () => {
    const take = await service.createStocktake({ warehouseId: 'wh-1' });
    await service.freezeStocktake(take.id);

    await expect(
      service.recordStocktakeCounts(take.id, [{ productId: 'prod-1', countedQty: 8 }]),
    ).rejects.toThrow(/all stocktake lines must be counted/i);

    const frozen = await service.stocktakes.getById(take.id);
    expect(frozen!.status).toBe('frozen');
    expect(frozen!.lines.every((line) => line.countedQty === undefined)).toBe(true);
  });

  it('rejects approval when any line lacks a counted quantity', async () => {
    const take = await service.createStocktake({ warehouseId: 'wh-1' });
    await service.freezeStocktake(take.id);
    const stored = mockStore.data[COLLECTIONS.STOCKTAKES]![take.id] as Record<string, unknown>;
    stored.status = 'counted';
    stored.lines = [
      { productId: 'prod-1', productName: 'Widget', productCode: 'PC-1', frozenQty: 10, countedQty: 8 },
      { productId: 'prod-2', productName: 'Gadget', productCode: 'PC-2', frozenQty: 5 },
    ];

    await expect(service.approveStocktake(take.id)).rejects.toThrow(/all stocktake lines must have counted quantities/i);

    expect((await service.stocktakes.getById(take.id))!.status).toBe('counted');
  });

  it('rejects approval when scoped stock changed after freeze', async () => {
    const take = await service.createStocktake({ warehouseId: 'wh-1', productIds: ['prod-1'] });
    await service.freezeStocktake(take.id);
    await service.recordStocktakeCounts(take.id, [{ productId: 'prod-1', countedQty: 8 }]);
    const level = mockStore.data[COLLECTIONS.STOCK_LEVELS]!['lvl-1'] as Record<string, unknown>;
    level.quantity = 12;
    level.availableQuantity = 12;
    const approver = { ...mockAuthCtx, userId: 'user-2', userEmail: 'u2@t.com' };
    vi.mocked(AuthorizationService.requireAllPermissions).mockResolvedValueOnce(approver);

    await expect(service.approveStocktake(take.id)).rejects.toThrow(/stock changed after freeze/i);

    expect((mockStore.data[COLLECTIONS.STOCK_LEVELS]!['lvl-1'] as Record<string, unknown>).quantity).toBe(12);
    expect((await service.stocktakes.getById(take.id))!.status).toBe('counted');
    expect(Object.values(mockStore.data[COLLECTIONS.STOCK_MOVEMENTS] ?? {})).toHaveLength(0);
  });

  it('rejects counts for out-of-scope products and negative counts', async () => {
    const take = await service.createStocktake({ warehouseId: 'wh-1', productIds: ['prod-1'] });
    await service.freezeStocktake(take.id);
    await expect(service.recordStocktakeCounts(take.id, [{ productId: 'prod-X', countedQty: 1 }])).rejects.toThrow(/not in this stocktake/);
    await expect(service.recordStocktakeCounts(take.id, [{ productId: 'prod-1', countedQty: -1 }])).rejects.toThrow(/non-negative/);
  });

  it('rejects approval when the count dips below committed stock', async () => {
    mockStore.data[COLLECTIONS.STOCK_LEVELS]!['lvl-1'] = {
      ...(mockStore.data[COLLECTIONS.STOCK_LEVELS]!['lvl-1'] as object),
      reservedQuantity: 6, availableQuantity: 4,
    };
    const take = await service.createStocktake({ warehouseId: 'wh-1', productIds: ['prod-1'] });
    await service.freezeStocktake(take.id);
    await service.recordStocktakeCounts(take.id, [{ productId: 'prod-1', countedQty: 2 }]);
    const approver = { ...mockAuthCtx, userId: 'user-2', userEmail: 'u2@t.com' };
    vi.mocked(AuthorizationService.requireAllPermissions).mockResolvedValueOnce(approver);
    await expect(service.approveStocktake(take.id)).rejects.toThrow(/below committed/);
    expect((mockStore.data[COLLECTIONS.STOCK_LEVELS]!['lvl-1'] as any).quantity).toBe(10);
  });

  it('cancels a draft but never an approved take', async () => {
    const take = await service.createStocktake({ warehouseId: 'wh-1', productIds: ['prod-1'] });
    await service.cancelStocktake(take.id);
    expect((await service.stocktakes.getById(take.id))!.status).toBe('cancelled');

    const take2 = await service.createStocktake({ warehouseId: 'wh-1', productIds: ['prod-1'] });
    await service.freezeStocktake(take2.id);
    await service.recordStocktakeCounts(take2.id, [{ productId: 'prod-1', countedQty: 10 }]);
    const approver = { ...mockAuthCtx, userId: 'user-2', userEmail: 'u2@t.com' };
    vi.mocked(AuthorizationService.requireAllPermissions).mockResolvedValueOnce(approver);
    await service.approveStocktake(take2.id);
    await expect(service.cancelStocktake(take2.id)).rejects.toThrow(/approved stocktake/);
  });

  it('rejects an empty scope', async () => {
    await expect(service.createStocktake({ warehouseId: 'wh-empty' })).rejects.toThrow(/scope is empty/);
  });
});
