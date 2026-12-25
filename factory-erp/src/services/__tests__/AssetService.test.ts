import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';

const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  docCounter: 0,
  calls: [] as string[],
}));

const mockTimestamp = new Date('2026-06-21T00:00:00Z');

const mockAuthCtx = vi.hoisted(() => ({
  userId: 'user-1',
  userEmail: 'user@test.com',
  roleId: 'admin',
  permissions: ['assets:write', 'assets:read'] as any,
}));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockResolvedValue(mockAuthCtx),
    requireAllPermissions: vi.fn().mockResolvedValue(mockAuthCtx),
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
        docs: entries.map(([id, d]) => ({
          id,
          data: () => {
            const { id: _id, ...rest } = d;
            return rest;
          },
        })),
        size: entries.length,
      };
    }),
    addDoc: vi.fn(async (colRef: { id: string }, data: Record<string, unknown>) => {
      const id = genId();
      const entry = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
      if (!mockStore.data[colRef.id]) mockStore.data[colRef.id] = {};
      mockStore.data[colRef.id]![id] = entry;
      return { id, col: colRef.id };
    }),
    updateDoc: vi.fn(async (ref: { col: string; id: string }, data: Record<string, unknown>) => {
      mockStore.calls.push(`updateDoc(${ref.col}, ${ref.id})`);
      if (mockStore.data[ref.col]?.[ref.id]) {
        mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp };
      }
    }),
    deleteDoc: vi.fn(async () => {}),
    setDoc: vi.fn(async (ref: { col: string; id: string }, data: Record<string, unknown>) => {
      if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
      mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
    }),
    query: vi.fn((colRef: { id: string }, ...constraints: unknown[]) => {
      const parsedConstraints: { field: string; op: string; value: unknown }[] = [];
      for (const c of constraints) {
        if (c && typeof c === 'object' && 'field' in (c as Record<string, unknown>) && 'op' in (c as Record<string, unknown>)) {
          parsedConstraints.push(c as { field: string; op: string; value: unknown });
        }
      }
      return { col: colRef.id, collectionName: colRef.id, constraints: parsedConstraints };
    }),
    where: vi.fn((field: string, op: string, value: unknown) => ({ field, op, value })),
    orderBy: vi.fn((_field: string, _dir?: string) => ({})),
    limit: vi.fn((_n: number) => ({})),
    startAfter: vi.fn((_cursor: unknown) => ({})),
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
        commit: async () => { ops.forEach(op => op()); },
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
          const docData = mockStore.data[ref.col]?.[ref.id];
          if (!docData) return { id: ref.id, exists: () => false, data: () => undefined };
          return { id: ref.id, exists: () => true, data: () => ({ ...docData }) };
        },
        delete: (ref: { col: string; id: string }) => {
          ops.push(() => { delete mockStore.data[ref.col]?.[ref.id]; });
        },
      };
      const result = await callback(transaction);
      ops.forEach(op => op());
      return result;
    }),
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

const { AssetService } = await import('../AssetService');

function getAuditLogs(): Record<string, unknown>[] {
  const col = mockStore.data[COLLECTIONS.AUDIT_LOGS];
  if (!col) return [];
  return Object.values(col);
}

function seedAsset(id: string, overrides: Record<string, unknown> = {}) {
  const col = COLLECTIONS.ASSETS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col][id] = {
    id,
    assetTag: 'AST-001',
    name: 'CNC Machine',
    category: 'production',
    status: 'active',
    criticality: 2,
    operatingHours: 100,
    warehouseId: 'wh-1',
    workCenterId: 'wc-1',
    createdBy: 'user-1',
    createdAt: mockTimestamp,
    updatedAt: mockTimestamp,
    ...overrides,
  };
}

function seedSparePart(id: string, overrides: Record<string, unknown> = {}) {
  const col = COLLECTIONS.SPARE_PARTS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col][id] = {
    id,
    code: 'SP-001',
    name: 'Bearing',
    category: 'mechanical',
    stockQuantity: 20,
    minimumStock: 5,
    compatibleAssetIds: [],
    createdBy: 'user-1',
    createdAt: mockTimestamp,
    updatedAt: mockTimestamp,
    ...overrides,
  };
}

describe('AssetService', () => {
  let service: InstanceType<typeof AssetService>;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    mockStore.calls = [];
    vi.clearAllMocks();
    service = new AssetService();
  });

  describe('createAsset', () => {
    it('should create an asset in active status', async () => {
      const asset = await service.createAsset({
        assetTag: 'AST-100',
        name: 'Lathe',
        category: 'production',
      } as any);

      expect(asset.status).toBe('active');
      expect(asset.assetTag).toBe('AST-100');
      expect(asset.operatingHours).toBe(0);
      expect(asset.criticality).toBe(3);

      const audits = getAuditLogs();
      expect(audits).toHaveLength(1);
      expect(audits[0]!.action).toBe('create');
    });
  });

  describe('updateAsset', () => {
    it('should update asset fields', async () => {
      const asset = await service.createAsset({
        assetTag: 'AST-100',
        name: 'Lathe',
        category: 'production',
      } as any);

      await service.updateAsset(asset.id, { name: 'Updated Lathe' });

      const updated = await service.getAssetById(asset.id);
      expect(updated!.name).toBe('Updated Lathe');
    });
  });

  describe('updateAssetStatus', () => {
    it('should update status to maintenance', async () => {
      const asset = await service.createAsset({
        assetTag: 'AST-100',
        name: 'Lathe',
        category: 'production',
      } as any);

      await service.updateAssetStatus(asset.id, 'maintenance');

      const updated = await service.getAssetById(asset.id);
      expect(updated!.status).toBe('maintenance');
      // Marking an asset "under maintenance" is NOT preventive service: the PM
      // clock is stamped only when a maintenance work order completes.
      expect(updated!.lastPreventiveMaintenance).toEqual(asset.lastPreventiveMaintenance);
    });

    it('should update status to breakdown without setting PM date', async () => {
      const asset = await service.createAsset({
        assetTag: 'AST-100',
        name: 'Lathe',
        category: 'production',
      } as any);

      await service.updateAssetStatus(asset.id, 'breakdown');

      const updated = await service.getAssetById(asset.id);
      expect(updated!.status).toBe('breakdown');
    });
  });

  describe('incrementOperatingHours', () => {
    it('should add hours to existing count', async () => {
      seedAsset('asset-1', { operatingHours: 100 });

      await service.incrementOperatingHours('asset-1', 25);

      const updated = await service.getAssetById('asset-1');
      expect(updated!.operatingHours).toBe(125);
    });

    it('should do nothing for non-existent asset', async () => {
      await service.incrementOperatingHours('non-existent', 10);
      // No error thrown
    });
  });

  describe('createSparePart', () => {
    it('should create a spare part with defaults', async () => {
      const part = await service.createSparePart({
        code: 'SP-200',
        name: 'Filter',
        category: 'consumable',
        stockQuantity: 50,
        minimumStock: 10,
        unitCost: 25.5,
      } as any);

      expect(part.code).toBe('SP-200');
      expect(part.compatibleAssetIds).toEqual([]);

      const audits = getAuditLogs();
      expect(audits).toHaveLength(1);
    });
  });

  describe('deductSparePartStock', () => {
    it('should reduce stock quantity', async () => {
      seedSparePart('sp-1', { stockQuantity: 20 });

      await service.deductSparePartStock('sp-1', 5);

      const updated = await service.getSparePartById('sp-1');
      expect(updated!.stockQuantity).toBe(15);
    });

    it('should throw if stock insufficient', async () => {
      seedSparePart('sp-1', { stockQuantity: 3 });

      await expect(service.deductSparePartStock('sp-1', 5))
        .rejects.toThrow('Insufficient stock');
    });

    it('should throw if part not found', async () => {
      await expect(service.deductSparePartStock('non-existent', 1))
        .rejects.toThrow('Spare part not found');
    });
  });

  describe('listAssets', () => {
    it('filters by status', async () => {
      seedAsset('a-1', { status: 'active' });
      seedAsset('a-2', { status: 'maintenance' });

      const active = await service.listAssets({ status: 'active' });
      expect(active).toHaveLength(1);
      expect(active[0]!.id).toBe('a-1');
    });

    it('honours the search term across tag, name, location and model', async () => {
      seedAsset('a-1', { assetTag: 'AST-001', name: 'CNC Machine', location: 'Hall A' });
      seedAsset('a-2', { assetTag: 'AST-002', name: 'Lathe', location: 'Hall B', model: 'L-200' });
      seedAsset('a-3', { assetTag: 'AST-003', name: 'Compressor', location: 'Utility' });

      expect((await service.listAssets({ search: 'lathe' })).map((a) => a.id)).toEqual(['a-2']);
      expect((await service.listAssets({ search: 'AST-003' })).map((a) => a.id)).toEqual(['a-3']);
      expect((await service.listAssets({ search: 'Hall A' })).map((a) => a.id)).toEqual(['a-1']);
      expect((await service.listAssets({ search: 'l-200' })).map((a) => a.id)).toEqual(['a-2']);
    });

    it('returns every row for a blank search', async () => {
      seedAsset('a-1');
      seedAsset('a-2');
      expect(await service.listAssets({ search: '   ' })).toHaveLength(2);
    });
  });

  describe('listSpareParts', () => {
    it('should filter by lowStock flag', async () => {
      seedSparePart('sp-1', { stockQuantity: 3, minimumStock: 10 });
      seedSparePart('sp-2', { stockQuantity: 50, minimumStock: 10 });

      const low = await service.listSpareParts({ lowStock: true });
      expect(low).toHaveLength(1);
      expect(low[0].id).toBe('sp-1');
    });

    it('should filter by linkedToAsset', async () => {
      seedSparePart('sp-1', { compatibleAssetIds: ['asset-1'] });
      seedSparePart('sp-2', { compatibleAssetIds: ['asset-2'] });

      const linked = await service.listSpareParts({ linkedToAsset: 'asset-1' });
      expect(linked).toHaveLength(1);
      expect(linked[0].id).toBe('sp-1');
    });

    it('honours the search term across code, name, category and location', async () => {
      seedSparePart('sp-1', { code: 'SP-001', name: 'Bearing', category: 'mechanical' });
      seedSparePart('sp-2', { code: 'SP-002', name: 'Seal', category: 'hydraulic', storageLocation: 'B-12' });

      expect((await service.listSpareParts({ search: 'bearing' })).map((p) => p.id)).toEqual(['sp-1']);
      expect((await service.listSpareParts({ search: 'hydraulic' })).map((p) => p.id)).toEqual(['sp-2']);
      expect((await service.listSpareParts({ search: 'b-12' })).map((p) => p.id)).toEqual(['sp-2']);
      // An unmatched term yields nothing rather than the unfiltered page.
      expect(await service.listSpareParts({ search: 'no-such-part' })).toHaveLength(0);
    });
  });

  describe('getLowStockSpareParts', () => {
    it('should return only low stock parts', async () => {
      seedSparePart('sp-1', { stockQuantity: 2, minimumStock: 10 });
      seedSparePart('sp-2', { stockQuantity: 50, minimumStock: 10 });
      seedSparePart('sp-3', { stockQuantity: 10, minimumStock: 5 });

      const low = await service.getLowStockSpareParts();
      expect(low).toHaveLength(1);
      expect(low[0].id).toBe('sp-1');
    });
  });

  describe('capitalizeAsset', () => {
    it('resolves ASSET_ACQUISITION and commits the asset and journal linkage', async () => {
      seedAsset('a-1', { purchaseCost: 1000, linkedAccountId: 'acc-1' });
      const { accountingEventHandler } = await import('../AccountingEventHandler');
      const { accountingService, accountingSettingsService } = await import('../AccountingService');
      const { accountBalanceService } = await import('../AccountBalanceService');
      const { fiscalPeriodService } = await import('../FiscalPeriodService');
      const { documentNumberService } = await import('../DocumentNumberService');
      const settingsSpy = vi.spyOn(accountingSettingsService, 'getSettings').mockResolvedValue({ autoPostEnabled: true } as any);
      const resolveSpy = vi.spyOn(accountingEventHandler, 'resolveEntry').mockResolvedValue({
        currency: 'SAR',
        lines: [
          { accountId: 'acc-1', accountCode: '1220', accountName: 'Machinery', debit: 1000, credit: 0 },
          { accountId: 'acc-cash', accountCode: '1110', accountName: 'Cash', debit: 0, credit: 1000 },
        ],
      });
      const accountSpy = vi.spyOn(accountingService, 'getById').mockImplementation(async (accountId) => ({
        id: accountId,
        code: accountId === 'acc-1' ? '1220' : '1110',
        name: accountId === 'acc-1' ? 'Machinery' : 'Cash',
        accountType: 'asset',
        level: 3,
        isGroup: false,
        allowPosting: true,
        isActive: true,
      } as any));
      const balanceSpy = vi.spyOn(accountBalanceService, 'upsertBalances').mockResolvedValue();
      const periodSpy = vi.spyOn(fiscalPeriodService, 'requireOpenPeriod').mockResolvedValue({ id: 'fp-1' } as any);
      const periodTxnSpy = vi.spyOn(fiscalPeriodService, 'requireOpenPeriodInTxn').mockResolvedValue();
      const numberSpy = vi.spyOn(documentNumberService, 'next').mockResolvedValue('JE-000001');
      try {
        await service.capitalizeAsset('a-1', 'acc-cash');
        expect(resolveSpy).toHaveBeenCalledOnce();
        const evt = resolveSpy.mock.calls[0]![0] as { eventType: string; data: Record<string, unknown> };
        expect(evt.eventType).toBe('ASSET_ACQUISITION');
        expect(evt.data.amount).toBe(1000);
        const updated = mockStore.data[COLLECTIONS.ASSETS]!['a-1']!;
        expect(updated.currentValue).toBe(1000);
        expect(updated.accumulatedDepreciation).toBe(0);
        expect(updated.acquisitionEntryId).toBe('mock-1');
        const entries = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {});
        expect(entries).toHaveLength(1);
        expect((entries[0] as any).sourceDocumentType).toBe('asset_acquisition');
        expect(balanceSpy).toHaveBeenCalledOnce();
        expect(periodSpy).toHaveBeenCalledOnce();
        expect(periodTxnSpy).toHaveBeenCalledOnce();
        expect(numberSpy).toHaveBeenCalledWith('JE');
      } finally {
        settingsSpy.mockRestore();
        resolveSpy.mockRestore();
        accountSpy.mockRestore();
        balanceSpy.mockRestore();
        periodSpy.mockRestore();
        periodTxnSpy.mockRestore();
        numberSpy.mockRestore();
      }
    });

    it('fails without mutating the asset when auto-posting is disabled', async () => {
      seedAsset('a-1', { purchaseCost: 1000, linkedAccountId: 'acc-1' });
      const { accountingSettingsService } = await import('../AccountingService');
      const settingsSpy = vi.spyOn(accountingSettingsService, 'getSettings').mockResolvedValue({ autoPostEnabled: false } as any);
      try {
        await expect(service.capitalizeAsset('a-1', 'acc-cash')).rejects.toThrow(
          'Auto-posting is disabled. Enable in Accounting Settings or post journal entry manually.',
        );
        expect(mockStore.data[COLLECTIONS.ASSETS]!['a-1']!.currentValue).toBeUndefined();
        expect(Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {})).toHaveLength(0);
      } finally {
        settingsSpy.mockRestore();
      }
    });
  });
});
