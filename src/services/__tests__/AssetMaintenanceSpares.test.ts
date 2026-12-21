import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';

const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  docCounter: 0,
  standaloneReads: [] as string[],
  txnReads: [] as string[],
}));

const mockTimestamp = new Date('2026-06-21T00:00:00Z');

const mockAuthCtx = vi.hoisted(() => ({
  userId: 'user-1',
  userEmail: 'user@test.com',
  roleId: 'admin',
  permissions: ['assets:write', 'assets:read'] as any,
}));

const requirePermission = vi.fn().mockResolvedValue(mockAuthCtx);
const requireAllPermissions = vi.fn().mockResolvedValue(mockAuthCtx);

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission,
    requireAllPermissions,
    resolveAuthContext: vi.fn().mockResolvedValue(mockAuthCtx),
  },
}));

vi.mock('firebase/firestore', () => {
  let activeConstraints: { field: string; op: string; value: unknown }[] = [];

  function genId() {
    mockStore.docCounter++;
    return `mock-${mockStore.docCounter}`;
  }

  function matchesConstraints(docVal: Record<string, unknown>): boolean {
    for (const c of activeConstraints) {
      if (c.op === '==') {
        if (docVal[c.field] !== c.value) return false;
      } else if (c.op === 'in') {
        const arr = c.value as unknown[];
        if (!arr.includes(docVal[c.field])) return false;
      } else if (c.op === '<') {
        if (!(docVal[c.field] < c.value)) return false;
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
      if (third === undefined) {
        return { col: second, id: genId() };
      }
      return { col: second, id: third };
    }),
    getDoc: vi.fn(async (ref: { col: string; id: string }) => {
      mockStore.standaloneReads.push(`${ref.col}/${ref.id}`);
      const colData = mockStore.data[ref.col];
      const docData = colData?.[ref.id];
      if (!docData) return { id: ref.id, exists: () => false, data: () => undefined };
      return { id: ref.id, exists: () => true, data: () => ({ ...docData }) };
    }),
    getDocs: vi.fn(async (q: unknown) => {
      activeConstraints = [];
      const qObj = q as Record<string, unknown>;
      const colName = (qObj.col as string) || (qObj.collectionName as string);
      if (qObj.constraints && Array.isArray(qObj.constraints)) {
        activeConstraints = qObj.constraints as { field: string; op: string; value: unknown }[];
      }
      const colData = mockStore.data[colName];
      if (!colData) return { docs: [], size: 0 };
      let entries = Object.entries(colData);
      if (activeConstraints.length > 0) {
        entries = entries.filter(([, d]) => matchesConstraints(d as Record<string, unknown>));
      }
      return {
        docs: entries.map(([id, d]) => ({ id, data: () => ({ ...d }) })),
        size: entries.length,
      };
    }),
    addDoc: vi.fn(async (colRef: { id: string }, data: Record<string, unknown>) => {
      const id = genId();
      if (!mockStore.data[colRef.id]) mockStore.data[colRef.id] = {};
      mockStore.data[colRef.id]![id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
      return { id, col: colRef.id };
    }),
    updateDoc: vi.fn(async (ref: { col: string; id: string }, data: Record<string, unknown>) => {
      if (mockStore.data[ref.col]?.[ref.id]) {
        mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp };
      }
    }),
    deleteDoc: vi.fn(async () => {}),
    setDoc: vi.fn(async (ref: { col: string; id: string }, data: Record<string, unknown>) => {
      if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
      mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
    }),
    query: vi.fn((colRef: { id: string }) => ({ col: colRef.id, collectionName: colRef.id, constraints: [] })),
    where: vi.fn((field: string, op: string, value: unknown) => ({ field, op, value })),
    orderBy: vi.fn(() => ({})),
    limit: vi.fn(() => ({})),
    startAfter: vi.fn(() => ({})),
    serverTimestamp: vi.fn(() => mockTimestamp),
    Timestamp: {
      now: vi.fn(() => mockTimestamp),
      fromDate: vi.fn((date: Date) => date),
    },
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
        delete: (ref: { col: string; id: string }) => {
          ops.push(() => { delete mockStore.data[ref.col]?.[ref.id]; });
        },
        commit: async () => { ops.forEach((op) => op()); },
      };
    }),
    runTransaction: vi.fn(async (_db: unknown, callback: (tx: Record<string, unknown>) => Promise<unknown>) => {
      const ops: (() => void)[] = [];
      const transaction = {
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
        get: async (ref: { col: string; id: string }) => {
          mockStore.txnReads.push(`${ref.col}/${ref.id}`);
          const docData = mockStore.data[ref.col]?.[ref.id];
          if (!docData) return { id: ref.id, exists: () => false, data: () => undefined };
          return { id: ref.id, exists: () => true, data: () => ({ ...docData }) };
        },
        delete: (ref: { col: string; id: string }) => {
          ops.push(() => { delete mockStore.data[ref.col]?.[ref.id]; });
        },
      };
      const result = await callback(transaction);
      ops.forEach((op) => op());
      return result;
    }),
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

const { aggregatePartsUsed, assertPositiveConsumptionQuantity } = await import('../sparePartConsumption');
const { AssetService } = await import('../AssetService');
const { MaintenanceService } = await import('../MaintenanceService');
const { documentNumberService } = await import('../DocumentNumberService');

function getAuditLogs(): Record<string, unknown>[] {
  return Object.values(mockStore.data[COLLECTIONS.AUDIT_LOGS] ?? {});
}

function getUsageRecords(): Record<string, unknown>[] {
  return Object.values(mockStore.data[COLLECTIONS.SPARE_PART_USAGE] ?? {});
}

function seedSparePart(id: string, overrides: Record<string, unknown> = {}) {
  const col = COLLECTIONS.SPARE_PARTS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col]![id] = {
    id,
    code: 'SP-001',
    name: 'Bearing',
    category: 'mechanical',
    stockQuantity: 20,
    minimumStock: 5,
    reorderQuantity: 10,
    unit: 'pcs',
    unitCost: 10,
    compatibleAssetIds: [],
    compatibleAssetNames: [],
    createdBy: 'user-1',
    createdAt: mockTimestamp,
    updatedAt: mockTimestamp,
    ...overrides,
  };
}

function seedWorkOrder(id: string, overrides: Record<string, unknown> = {}) {
  const col = COLLECTIONS.MAINTENANCE_WORK_ORDERS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col]![id] = {
    id,
    workOrderNumber: 'WO-0001',
    title: 'Overhaul',
    maintenanceType: 'corrective',
    priority: 'high',
    status: 'in_progress',
    assetId: 'asset-1',
    assetTag: 'AST-001',
    assetName: 'CNC Machine',
    scheduledDate: mockTimestamp,
    estimatedDurationMinutes: 60,
    tasks: [],
    partsUsed: [],
    startedDate: mockTimestamp,
    createdBy: 'planner-1',
    createdAt: mockTimestamp,
    updatedAt: mockTimestamp,
    ...overrides,
  };
}

function seedAsset(id: string, overrides: Record<string, unknown> = {}) {
  const col = COLLECTIONS.ASSETS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col]![id] = {
    id,
    assetTag: 'AST-001',
    name: 'CNC Machine',
    category: 'equipment',
    status: 'active',
    criticality: 3,
    operatingHours: 100,
    createdBy: 'user-1',
    createdAt: mockTimestamp,
    updatedAt: mockTimestamp,
    ...overrides,
  };
}

function seedSettings(overrides: Record<string, unknown> = {}) {
  const col = COLLECTIONS.SETTINGS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col]!['general'] = { id: 'general', allowNegativeStock: false, ...overrides };
}

function partLine(overrides: Record<string, unknown> = {}) {
  return {
    sparePartId: 'sp-1',
    sparePartCode: 'SP-001',
    sparePartName: 'Bearing',
    quantity: 2,
    unitCost: 10,
    totalCost: 20,
    ...overrides,
  } as any;
}

function usagePayload(overrides: Record<string, unknown> = {}) {
  return {
    sparePartId: 'sp-1',
    sparePartCode: 'SP-001',
    sparePartName: 'Bearing',
    workOrderId: 'wo-1',
    workOrderNumber: 'WO-0001',
    assetId: 'asset-1',
    assetName: 'CNC Machine',
    quantityUsed: 2,
    unitCost: 10,
    totalCost: 20,
    usedBy: 'user-1',
    usedByName: 'Technician',
    ...overrides,
  } as any;
}

beforeEach(() => {
  mockStore.data = {};
  mockStore.docCounter = 0;
  mockStore.standaloneReads = [];
  mockStore.txnReads = [];
  vi.clearAllMocks();
  vi.spyOn(documentNumberService, 'next').mockResolvedValue('WO-0001');
});

describe('aggregatePartsUsed', () => {
  it('merges duplicate sparePartId lines by summing quantity and total cost', () => {
    const result = aggregatePartsUsed([
      partLine({ quantity: 2, totalCost: 20 }),
      partLine({ quantity: 3, totalCost: 30 }),
    ]);

    expect(result).toHaveLength(1);
    expect(result[0]!.quantity).toBe(5);
    expect(result[0]!.totalCost).toBe(50);
  });

  it('keeps distinct spare parts in their original order', () => {
    const result = aggregatePartsUsed([
      partLine({ sparePartId: 'sp-1', quantity: 1, totalCost: 10 }),
      partLine({ sparePartId: 'sp-2', quantity: 4, totalCost: 20 }),
      partLine({ sparePartId: 'sp-1', quantity: 2, totalCost: 20 }),
    ]);

    expect(result.map((p) => p.sparePartId)).toEqual(['sp-1', 'sp-2']);
    expect(result[0]!.quantity).toBe(3);
    expect(result[1]!.quantity).toBe(4);
  });

  it('keeps lines without a sparePartId unmerged', () => {
    const result = aggregatePartsUsed([
      partLine({ sparePartId: '', quantity: 1, totalCost: 0 }),
      partLine({ sparePartId: '', quantity: 2, totalCost: 0 }),
    ]);

    expect(result).toHaveLength(2);
    expect(result.map((p) => p.quantity)).toEqual([1, 2]);
  });

  it('rejects a zero quantity', () => {
    expect(() => aggregatePartsUsed([partLine({ quantity: 0 })])).toThrow(
      'Invalid quantity for spare part SP-001: quantity must be a number greater than zero',
    );
  });

  it('rejects a negative quantity', () => {
    expect(() => aggregatePartsUsed([partLine({ quantity: -2 })])).toThrow(/must be a number greater than zero/);
  });

  it('rejects a non-numeric quantity', () => {
    expect(() => aggregatePartsUsed([partLine({ quantity: 'many' as any })])).toThrow(/must be a number greater than zero/);
    expect(() => aggregatePartsUsed([partLine({ quantity: Number.NaN })])).toThrow(/must be a number greater than zero/);
  });

  it('rejects a negative total cost', () => {
    expect(() => aggregatePartsUsed([partLine({ totalCost: -1 })])).toThrow(/total cost must be a number/);
  });

  it('normalizes numeric-string quantities and costs', () => {
    const result = aggregatePartsUsed([
      partLine({ quantity: '2' as any, totalCost: '20' as any }),
      partLine({ quantity: '3' as any, totalCost: '30' as any }),
    ]);

    expect(result).toHaveLength(1);
    expect(result[0]!.quantity).toBe(5);
    expect(result[0]!.totalCost).toBe(50);
  });

  it('does not mutate the caller input', () => {
    const input = [partLine({ quantity: 2 }), partLine({ quantity: 3 })];
    aggregatePartsUsed(input);

    expect(input.map((p) => p.quantity)).toEqual([2, 3]);
  });
});

describe('assertPositiveConsumptionQuantity', () => {
  it('returns the parsed quantity for a valid number', () => {
    expect(assertPositiveConsumptionQuantity(4, 'SP-001')).toBe(4);
    expect(assertPositiveConsumptionQuantity('4', 'SP-001')).toBe(4);
  });

  it('rejects zero, negative and non-numeric quantities', () => {
    expect(() => assertPositiveConsumptionQuantity(0, 'SP-001')).toThrow(/greater than zero/);
    expect(() => assertPositiveConsumptionQuantity(-1, 'SP-001')).toThrow(/greater than zero/);
    expect(() => assertPositiveConsumptionQuantity('abc', 'SP-001')).toThrow(/greater than zero/);
    expect(() => assertPositiveConsumptionQuantity(null, 'SP-001')).toThrow(/greater than zero/);
  });
});

describe('AssetService.deductSparePartStock', () => {
  let service: InstanceType<typeof AssetService>;

  beforeEach(() => {
    service = new AssetService();
  });

  it('requires the assets:write permission', async () => {
    requirePermission.mockRejectedValueOnce(new Error('Missing permission'));
    await expect(service.deductSparePartStock('sp-1', 1)).rejects.toThrow('Missing permission');
  });

  it('deducts from a transactional read, not a standalone read', async () => {
    seedSparePart('sp-1', { stockQuantity: 20 });

    await service.deductSparePartStock('sp-1', 5);

    expect(mockStore.txnReads).toContain('spare_parts/sp-1');
    expect(mockStore.standaloneReads).not.toContain('spare_parts/sp-1');
    expect(mockStore.data[COLLECTIONS.SPARE_PARTS]!['sp-1']!.stockQuantity).toBe(15);
  });

  it('audits the deduction', async () => {
    seedSparePart('sp-1', { stockQuantity: 20 });

    await service.deductSparePartStock('sp-1', 5);

    const audit = getAuditLogs().find((a) => a.action === 'deduct_stock');
    expect(audit).toBeDefined();
    expect((audit!.details as Record<string, unknown>).quantity).toBe(5);
  });

  it('rejects a non-positive quantity without writing', async () => {
    seedSparePart('sp-1', { stockQuantity: 20 });

    await expect(service.deductSparePartStock('sp-1', 0)).rejects.toThrow(/greater than zero/);
    await expect(service.deductSparePartStock('sp-1', -3)).rejects.toThrow(/greater than zero/);
    expect(mockStore.data[COLLECTIONS.SPARE_PARTS]!['sp-1']!.stockQuantity).toBe(20);
    expect(getAuditLogs()).toHaveLength(0);
  });

  it('rejects over-consumption without writing', async () => {
    seedSparePart('sp-1', { stockQuantity: 2 });

    await expect(service.deductSparePartStock('sp-1', 5)).rejects.toThrow('Insufficient stock');
    expect(mockStore.data[COLLECTIONS.SPARE_PARTS]!['sp-1']!.stockQuantity).toBe(2);
    expect(getAuditLogs()).toHaveLength(0);
  });

  it('rejects an unknown spare part', async () => {
    await expect(service.deductSparePartStock('sp-missing', 1)).rejects.toThrow('Spare part not found');
  });
});

describe('AssetService.recordSparePartUsage', () => {
  let service: InstanceType<typeof AssetService>;

  beforeEach(() => {
    service = new AssetService();
    seedSparePart('sp-1', { stockQuantity: 20 });
    seedWorkOrder('wo-1');
  });

  it('appends the usage doc, deducts stock and audits in one transaction', async () => {
    const usage = await service.recordSparePartUsage(usagePayload());

    expect(mockStore.txnReads).toContain('spare_parts/sp-1');
    expect(mockStore.txnReads).toContain('maintenance_work_orders/wo-1');
    expect(mockStore.standaloneReads).not.toContain('spare_parts/sp-1');

    expect(mockStore.data[COLLECTIONS.SPARE_PARTS]!['sp-1']!.stockQuantity).toBe(18);

    const records = getUsageRecords();
    expect(records).toHaveLength(1);
    expect(records[0]!.id).toBe(usage.id);
    expect(records[0]!.quantityUsed).toBe(2);
    expect(records[0]!.workOrderId).toBe('wo-1');
    expect(records[0]!.createdBy).toBe('user-1');

    const audit = getAuditLogs().find((a) => a.action === 'record_usage');
    expect(audit).toBeDefined();
    expect(audit!.resource).toBe(COLLECTIONS.SPARE_PART_USAGE);
  });

  it('backfills the work-order identity from the referenced work order', async () => {
    await service.recordSparePartUsage(usagePayload({ workOrderNumber: '', assetName: '' }));

    const [record] = getUsageRecords();
    expect(record!.workOrderNumber).toBe('WO-0001');
    expect(record!.assetName).toBe('CNC Machine');
  });

  it('rejects a non-positive quantity without writing', async () => {
    await expect(service.recordSparePartUsage(usagePayload({ quantityUsed: 0 }))).rejects.toThrow(/greater than zero/);
    await expect(service.recordSparePartUsage(usagePayload({ quantityUsed: -4 }))).rejects.toThrow(/greater than zero/);

    expect(getUsageRecords()).toHaveLength(0);
    expect(mockStore.data[COLLECTIONS.SPARE_PARTS]!['sp-1']!.stockQuantity).toBe(20);
    expect(getAuditLogs()).toHaveLength(0);
  });

  it('rejects over-consumption and leaves stock and usage untouched', async () => {
    seedSparePart('sp-1', { stockQuantity: 3 });

    await expect(service.recordSparePartUsage(usagePayload({ quantityUsed: 5 }))).rejects.toThrow(
      'Insufficient stock for spare part SP-001: have 3, need 5',
    );

    expect(getUsageRecords()).toHaveLength(0);
    expect(mockStore.data[COLLECTIONS.SPARE_PARTS]!['sp-1']!.stockQuantity).toBe(3);
    expect(getAuditLogs()).toHaveLength(0);
  });

  it('rejects a missing spare part without writing', async () => {
    await expect(service.recordSparePartUsage(usagePayload({ sparePartId: 'sp-missing' }))).rejects.toThrow(
      'Spare part not found: sp-missing',
    );
    expect(getUsageRecords()).toHaveLength(0);
  });

  it('rejects a missing work order without writing', async () => {
    await expect(service.recordSparePartUsage(usagePayload({ workOrderId: 'wo-missing' }))).rejects.toThrow(
      'Work order not found: wo-missing',
    );
    expect(getUsageRecords()).toHaveLength(0);
    expect(mockStore.data[COLLECTIONS.SPARE_PARTS]!['sp-1']!.stockQuantity).toBe(20);
  });
});

describe('MaintenanceService.completeWorkOrder spare consumption', () => {
  let service: InstanceType<typeof MaintenanceService>;

  beforeEach(() => {
    service = new MaintenanceService();
    seedAsset('asset-1', { status: 'active' });
    seedSettings();
  });

  it('deducts each distinct spare part once', async () => {
    seedSparePart('sp-1', { stockQuantity: 20 });
    seedSparePart('sp-2', { stockQuantity: 10 });
    seedWorkOrder('wo-1');

    await service.completeWorkOrder('wo-1', {
      partsUsed: [
        partLine({ sparePartId: 'sp-1', quantity: 2, totalCost: 20 }),
        partLine({ sparePartId: 'sp-2', quantity: 3, totalCost: 15 }),
      ],
    });

    expect(mockStore.data[COLLECTIONS.SPARE_PARTS]!['sp-1']!.stockQuantity).toBe(18);
    expect(mockStore.data[COLLECTIONS.SPARE_PARTS]!['sp-2']!.stockQuantity).toBe(7);
    expect(getUsageRecords()).toHaveLength(2);
  });

  it('aggregates duplicate part lines into a single deduction and usage record', async () => {
    seedSparePart('sp-1', { stockQuantity: 20 });
    seedWorkOrder('wo-1');

    await service.completeWorkOrder('wo-1', {
      partsUsed: [
        partLine({ quantity: 2, totalCost: 20 }),
        partLine({ quantity: 3, totalCost: 30 }),
      ],
    });

    expect(mockStore.data[COLLECTIONS.SPARE_PARTS]!['sp-1']!.stockQuantity).toBe(15);

    const records = getUsageRecords();
    expect(records).toHaveLength(1);
    expect(records[0]!.quantityUsed).toBe(5);
    expect(records[0]!.totalCost).toBe(50);
    expect(records[0]!.id).toBeDefined();

    const wo = mockStore.data[COLLECTIONS.MAINTENANCE_WORK_ORDERS]!['wo-1']!;
    expect(wo.status).toBe('completed');
    expect(wo.partsUsed as unknown[]).toHaveLength(1);
    expect((wo.partsUsed as any[])[0].quantity).toBe(5);
  });

  it('rejects a duplicate-pair that only fits line by line but not aggregated', async () => {
    seedSparePart('sp-1', { stockQuantity: 5 });
    seedWorkOrder('wo-1');

    await expect(service.completeWorkOrder('wo-1', {
      partsUsed: [
        partLine({ quantity: 3, totalCost: 30 }),
        partLine({ quantity: 3, totalCost: 30 }),
      ],
    })).rejects.toThrow('Insufficient stock for spare part SP-001: have 5, need 6');

    expect(mockStore.data[COLLECTIONS.SPARE_PARTS]!['sp-1']!.stockQuantity).toBe(5);
    expect(getUsageRecords()).toHaveLength(0);
    expect(mockStore.data[COLLECTIONS.MAINTENANCE_WORK_ORDERS]!['wo-1']!.status).toBe('in_progress');
  });

  it('rejects a zero quantity without completing the order', async () => {
    seedSparePart('sp-1', { stockQuantity: 20 });
    seedWorkOrder('wo-1');

    await expect(service.completeWorkOrder('wo-1', { partsUsed: [partLine({ quantity: 0 })] }))
      .rejects.toThrow(/must be a number greater than zero/);

    expect(mockStore.data[COLLECTIONS.SPARE_PARTS]!['sp-1']!.stockQuantity).toBe(20);
    expect(getUsageRecords()).toHaveLength(0);
    expect(mockStore.data[COLLECTIONS.MAINTENANCE_WORK_ORDERS]!['wo-1']!.status).toBe('in_progress');
  });

  it('rejects a negative quantity without completing the order', async () => {
    seedSparePart('sp-1', { stockQuantity: 20 });
    seedWorkOrder('wo-1');

    await expect(service.completeWorkOrder('wo-1', { partsUsed: [partLine({ quantity: -1 })] }))
      .rejects.toThrow(/must be a number greater than zero/);

    expect(mockStore.data[COLLECTIONS.SPARE_PARTS]!['sp-1']!.stockQuantity).toBe(20);
  });

  it('rejects a negative total cost without completing the order', async () => {
    seedSparePart('sp-1', { stockQuantity: 20 });
    seedWorkOrder('wo-1');

    await expect(service.completeWorkOrder('wo-1', { partsUsed: [partLine({ totalCost: -5 })] }))
      .rejects.toThrow(/total cost must be a number/);

    expect(mockStore.data[COLLECTIONS.SPARE_PARTS]!['sp-1']!.stockQuantity).toBe(20);
  });

  it('allows the aggregated total to exceed stock only when negative stock is permitted', async () => {
    seedSettings({ allowNegativeStock: true });
    seedSparePart('sp-1', { stockQuantity: 2 });
    seedWorkOrder('wo-1');

    await service.completeWorkOrder('wo-1', {
      partsUsed: [
        partLine({ quantity: 3, totalCost: 30 }),
        partLine({ quantity: 3, totalCost: 30 }),
      ],
    });

    expect(mockStore.data[COLLECTIONS.SPARE_PARTS]!['sp-1']!.stockQuantity).toBe(-4);
    expect(getUsageRecords()).toHaveLength(1);
    expect(getUsageRecords()[0]!.quantityUsed).toBe(6);
  });

  it('ignores lines with no spare part id but still completes the order', async () => {
    seedWorkOrder('wo-1');

    await service.completeWorkOrder('wo-1', {
      partsUsed: [partLine({ sparePartId: '', quantity: 1, totalCost: 0 })],
    });

    expect(getUsageRecords()).toHaveLength(0);
    expect(mockStore.data[COLLECTIONS.MAINTENANCE_WORK_ORDERS]!['wo-1']!.status).toBe('completed');
  });

  it('writes the usage record with its resolved document id', async () => {
    seedSparePart('sp-1', { stockQuantity: 20 });
    seedWorkOrder('wo-1');

    await service.completeWorkOrder('wo-1', { partsUsed: [partLine({ quantity: 1, totalCost: 10 })] });

    const [record] = getUsageRecords();
    const [key] = Object.keys(mockStore.data[COLLECTIONS.SPARE_PART_USAGE]!);
    expect(record!.id).toBe(key);
    expect(record!.usedBy).toBe('user-1');
    expect(record!.workOrderNumber).toBe('WO-0001');
  });
});
