/**
 * F5 — Production Variance Service Tests
 *
 * Verifies:
 * - Variance computation: actual costs vs expected costs from routing snapshot
 * - Favorable (actual < expected) and unfavorable (actual > expected) variance
 * - Zero variance (exact match) returns null (no JE needed)
 * - Missing expected costs (no routing) returns null
 * - PRODUCTION_VARIANCE event emission with correct debit/credit direction
 * - Edge cases: zero actual costs, partial expected costs, disabled autoPost
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';

// ═══════════════════════════════════════════════════════════════
// Mock Store
// ═══════════════════════════════════════════════════════════════

const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  docCounter: 0,
}));

const mockTimestamp = new Date('2026-08-15T00:00:00Z');

const mockAuthCtx = vi.hoisted(() => ({
  userId: 'user-1',
  userEmail: 'user@test.com',
  roleId: 'admin',
  permissions: [
    'accounting:read', 'accounting:write', 'accounting:post',
    'production:write',
  ] as any,
}));

// ═══════════════════════════════════════════════════════════════
// Firebase Mock
// ═══════════════════════════════════════════════════════════════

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
      if (third === undefined) return { col: second, id: genId() };
      return { col: second, id: third };
    }),
    getDoc: vi.fn(async (ref: { col: string; id: string }) => {
      const docData = mockStore.data[ref.col]?.[ref.id];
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
          data: () => { const { id: _id, ...rest } = d; return rest; },
        })),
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
    query: vi.fn((colRef: { id: string }, ...constraints: unknown[]) => {
      const parsed: { field: string; op: string; value: unknown }[] = [];
      for (const c of constraints) {
        if (c && typeof c === 'object' && 'field' in (c as any) && 'op' in (c as any)) {
          parsed.push(c as { field: string; op: string; value: unknown });
        }
      }
      return { col: colRef.id, collectionName: colRef.id, constraints: parsed };
    }),
    where: vi.fn((field: string, op: string, value: unknown) => ({ field, op, value })),
    orderBy: vi.fn(() => ({})),
    limit: vi.fn(() => ({})),
    startAfter: vi.fn(() => ({})),
    serverTimestamp: vi.fn(() => mockTimestamp),
    Timestamp: {
      now: vi.fn(() => mockTimestamp),
      fromDate: vi.fn((date: Date) => ({ toDate: () => date, valueOf: () => date.getTime() })),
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
    runTransaction: vi.fn(async (_db: unknown, fn: (tx: Record<string, unknown>) => Promise<unknown>) => {
      const txOps: (() => void)[] = [];
      const transaction = {
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          txOps.push(() => {
            if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
            mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
          });
        },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          txOps.push(() => {
            if (mockStore.data[ref.col]?.[ref.id]) {
              mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp };
            }
          });
        },
        get: vi.fn(async (ref: { col: string; id: string }) => {
          const docData = mockStore.data[ref.col]?.[ref.id];
          if (!docData) return { id: ref.id, exists: () => false, data: () => undefined };
          return { id: ref.id, exists: () => true, data: () => ({ ...docData }) };
        }),
      };
      const result = await fn(transaction);
      txOps.forEach(op => op());
      return result;
    }),
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockResolvedValue(mockAuthCtx),
    resolveAuthContext: vi.fn().mockResolvedValue(mockAuthCtx),
  },
}));

let jeCounter = 0;
vi.mock('../DocumentNumberService', () => ({
  documentNumberService: {
    next: vi.fn().mockImplementation(() => `JE-${String(++jeCounter).padStart(4, '0')}`),
  },
}));

// ═══════════════════════════════════════════════════════════════
// Seed Helpers
// ═══════════════════════════════════════════════════════════════

function seedAccount(id: string, code: string, name: string) {
  const col = COLLECTIONS.ACCOUNTS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col][id] = {
    id, code, name, accountType: 'expense', level: 3,
    isGroup: false, allowPosting: true, isActive: true,
    deletedAt: null, createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

function seedSettings(overrides: Record<string, unknown> = {}) {
  const col = COLLECTIONS.ACCOUNTING_SETTINGS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col]['default'] = {
    id: 'default', currency: 'SAR', autoPostEnabled: true,
    fiscalYearStartMonth: 1, createdAt: mockTimestamp, updatedAt: mockTimestamp,
    defaultWorkInProgressAccountId: 'acc-wip',
    defaultFinishedGoodsAccountId: 'acc-fg',
    defaultProductionVarianceAccountId: 'acc-var',
    ...overrides,
  };
}

function seedChart() {
  seedAccount('acc-wip', '1145', 'Work in Progress');
  seedAccount('acc-fg', '1150', 'Finished Goods');
  seedAccount('acc-var', '5600', 'Production Variance');
}

function seedFiscalPeriod(id: string, status = 'open', startDate?: Date, endDate?: Date) {
  const col = COLLECTIONS.FISCAL_PERIODS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  const start = startDate ?? new Date('2026-01-01');
  const end = endDate ?? new Date('2026-12-31');
  mockStore.data[col][id] = {
    id, periodNumber: 'FP-001', name: 'FY 2026',
    startDate: { toDate: () => start, valueOf: () => start.getTime() },
    endDate: { toDate: () => end, valueOf: () => end.getTime() },
    granularity: 'yearly', status,
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

function seedProductionOrder(
  id: string,
  orderNumber: string,
  overrides: Record<string, unknown> = {},
) {
  const col = COLLECTIONS.PRODUCTION_ORDERS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col][id] = {
    id, orderNumber,
    productId: 'prod-1', bomId: 'bom-1', status: 'completed',
    quantity: 100, producedQuantity: 100, createdBy: 'user-1',
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
    ...overrides,
  };
}

function getJournalEntries(): Record<string, unknown>[] {
  const col = mockStore.data[COLLECTIONS.JOURNAL_ENTRIES];
  if (!col) return [];
  return Object.values(col);
}

// ═══════════════════════════════════════════════════════════════
// Import services AFTER mocks
// ═══════════════════════════════════════════════════════════════

const { ProductionVarianceService } = await import('../ProductionVarianceService');

// ═══════════════════════════════════════════════════════════════
// Tests
// ═══════════════════════════════════════════════════════════════

describe('ProductionVarianceService', () => {
  let service: ProductionVarianceService;

  beforeEach(() => {
    // Reset singleton
    (ProductionVarianceService as any).instance = undefined;
    service = ProductionVarianceService.getInstance();
    mockStore.data = {};
    mockStore.docCounter = 0;
    seedChart();
    seedSettings();
    seedFiscalPeriod('fp-1', 'open');
  });

  // ── computeProductionVariance ──────────────────────────────

  describe('computeProductionVariance', () => {
    it('returns unfavorable variance when actual > expected', async () => {
      seedProductionOrder('po-1', 'PO-001', {
        totalMaterialCost: 6000,
        totalLaborCost: 3000,
        totalOverheadCost: 2000,
        expectedMaterialCost: 5000,
        expectedLaborCost: 2500,
        expectedOverheadCost: 1500,
        expectedProductionCost: 9000,
      });

      const result = await service.computeProductionVariance('po-1');

      expect(result).not.toBeNull();
      expect(result!.actualTotalCost).toBe(11000);
      expect(result!.expectedTotalCost).toBe(9000);
      expect(result!.variance).toBe(2000);
      expect(result!.absVariance).toBe(2000);
      expect(result!.direction).toBe('unfavorable');
      expect(result!.orderNumber).toBe('PO-001');
    });

    it('returns favorable variance when actual < expected', async () => {
      seedProductionOrder('po-2', 'PO-002', {
        totalMaterialCost: 4000,
        totalLaborCost: 1500,
        totalOverheadCost: 1000,
        expectedMaterialCost: 5000,
        expectedLaborCost: 2500,
        expectedOverheadCost: 1500,
        expectedProductionCost: 9000,
      });

      const result = await service.computeProductionVariance('po-2');

      expect(result).not.toBeNull();
      expect(result!.actualTotalCost).toBe(6500);
      expect(result!.expectedTotalCost).toBe(9000);
      expect(result!.variance).toBe(-2500);
      expect(result!.direction).toBe('favorable');
    });

    it('returns null when expected costs not set (no routing)', async () => {
      seedProductionOrder('po-3', 'PO-003', {
        totalMaterialCost: 5000,
        // no expected fields
      });

      const result = await service.computeProductionVariance('po-3');
      expect(result).toBeNull();
    });

    it('returns zero variance when actual equals expected', async () => {
      seedProductionOrder('po-4', 'PO-004', {
        totalMaterialCost: 5000,
        totalLaborCost: 2500,
        totalOverheadCost: 1500,
        expectedMaterialCost: 5000,
        expectedLaborCost: 2500,
        expectedOverheadCost: 1500,
        expectedProductionCost: 9000,
      });

      const result = await service.computeProductionVariance('po-4');

      expect(result).not.toBeNull();
      expect(result!.variance).toBe(0);
      expect(result!.direction).toBe('unfavorable'); // >= 0 is unfavorable
    });

    it('treats missing actual costs as zero', async () => {
      seedProductionOrder('po-5', 'PO-005', {
        expectedMaterialCost: 3000,
        expectedLaborCost: 2000,
        expectedOverheadCost: 1000,
        expectedProductionCost: 6000,
        // no totalMaterialCost, totalLaborCost, totalOverheadCost
      });

      const result = await service.computeProductionVariance('po-5');

      expect(result).not.toBeNull();
      expect(result!.actualTotalCost).toBe(0);
      expect(result!.variance).toBe(-6000);
      expect(result!.direction).toBe('favorable');
    });

    it('throws when order not found', async () => {
      await expect(service.computeProductionVariance('nonexistent')).rejects.toThrow('Production order not found');
    });

    it('rounds variance to 2 decimal places', async () => {
      seedProductionOrder('po-6', 'PO-006', {
        totalMaterialCost: 3333.33,
        totalLaborCost: 1111.11,
        totalOverheadCost: 555.55,
        expectedMaterialCost: 3000,
        expectedLaborCost: 1000,
        expectedOverheadCost: 500,
        expectedProductionCost: 4500,
      });

      const result = await service.computeProductionVariance('po-6');

      expect(result).not.toBeNull();
      expect(result!.variance).toBe(500.00 - 0.01); // 4999.99 - 4500 = 499.99
      expect(result!.absVariance).toBe(Math.abs(result!.variance));
    });
  });

  // ── emitProductionVariance ─────────────────────────────────

  describe('emitProductionVariance', () => {
    it('emits unfavorable JE (Dr Variance / Cr FG) when variance > 0', async () => {
      const result = {
        productionOrderId: 'po-1',
        orderNumber: 'PO-001',
        actualMaterialCost: 6000,
        actualLaborCost: 3000,
        actualOverheadCost: 2000,
        actualTotalCost: 11000,
        expectedMaterialCost: 5000,
        expectedLaborCost: 2500,
        expectedOverheadCost: 1500,
        expectedTotalCost: 9000,
        variance: 2000,
        absVariance: 2000,
        direction: 'unfavorable' as const,
      };

      const entryId = await service.emitProductionVariance(result);

      expect(entryId).toBeDefined();
      const entries = getJournalEntries();
      expect(entries.length).toBe(1);
      const entry = entries[0];
      expect(entry.sourceModule).toBe('production');
      expect(entry.description).toContain('unfavorable');

      const lines = entry.lines as Array<{ accountId: string; debit: number; credit: number }>;
      expect(lines.length).toBe(2);
      // Dr Variance / Cr FG
      expect(lines[0].accountId).toBe('acc-var');
      expect(lines[0].debit).toBe(2000);
      expect(lines[0].credit).toBe(0);
      expect(lines[1].accountId).toBe('acc-fg');
      expect(lines[1].debit).toBe(0);
      expect(lines[1].credit).toBe(2000);
    });

    it('emits favorable JE (Dr FG / Cr Variance) when variance < 0', async () => {
      const result = {
        productionOrderId: 'po-2',
        orderNumber: 'PO-002',
        actualMaterialCost: 4000,
        actualLaborCost: 1500,
        actualOverheadCost: 1000,
        actualTotalCost: 6500,
        expectedMaterialCost: 5000,
        expectedLaborCost: 2500,
        expectedOverheadCost: 1500,
        expectedTotalCost: 9000,
        variance: -2500,
        absVariance: 2500,
        direction: 'favorable' as const,
      };

      const entryId = await service.emitProductionVariance(result);

      expect(entryId).toBeDefined();
      const entries = getJournalEntries();
      expect(entries.length).toBe(1);
      const lines = entries[0].lines as Array<{ accountId: string; debit: number; credit: number }>;
      // Dr FG / Cr Variance
      expect(lines[0].accountId).toBe('acc-fg');
      expect(lines[0].debit).toBe(2500);
      expect(lines[0].credit).toBe(0);
      expect(lines[1].accountId).toBe('acc-var');
      expect(lines[1].debit).toBe(0);
      expect(lines[1].credit).toBe(2500);
    });

    it('skips JE when variance is zero', async () => {
      const result = {
        productionOrderId: 'po-4',
        orderNumber: 'PO-004',
        actualMaterialCost: 5000,
        actualLaborCost: 2500,
        actualOverheadCost: 1500,
        actualTotalCost: 9000,
        expectedMaterialCost: 5000,
        expectedLaborCost: 2500,
        expectedOverheadCost: 1500,
        expectedTotalCost: 9000,
        variance: 0,
        absVariance: 0,
        direction: 'unfavorable' as const,
      };

      const entryId = await service.emitProductionVariance(result);

      expect(entryId).toBeUndefined();
      expect(getJournalEntries().length).toBe(0);
    });

    it('skips JE when autoPostEnabled is false', async () => {
      seedSettings({ autoPostEnabled: false });

      const result = {
        productionOrderId: 'po-1',
        orderNumber: 'PO-001',
        actualMaterialCost: 6000,
        actualLaborCost: 3000,
        actualOverheadCost: 2000,
        actualTotalCost: 11000,
        expectedMaterialCost: 5000,
        expectedLaborCost: 2500,
        expectedOverheadCost: 1500,
        expectedTotalCost: 9000,
        variance: 2000,
        absVariance: 2000,
        direction: 'unfavorable' as const,
      };

      const entryId = await service.emitProductionVariance(result);
      expect(entryId).toBeUndefined();
    });

    it('skips JE when variance account not configured', async () => {
      seedSettings({ defaultProductionVarianceAccountId: undefined });

      const result = {
        productionOrderId: 'po-1',
        orderNumber: 'PO-001',
        actualMaterialCost: 6000,
        actualLaborCost: 3000,
        actualOverheadCost: 2000,
        actualTotalCost: 11000,
        expectedMaterialCost: 5000,
        expectedLaborCost: 2500,
        expectedOverheadCost: 1500,
        expectedTotalCost: 9000,
        variance: 2000,
        absVariance: 2000,
        direction: 'unfavorable' as const,
      };

      const entryId = await service.emitProductionVariance(result);
      expect(entryId).toBeUndefined();
    });
  });

  // ── getInstance ────────────────────────────────────────────

  describe('getInstance', () => {
    it('returns the same instance', () => {
      (ProductionVarianceService as any).instance = undefined;
      const a = ProductionVarianceService.getInstance();
      const b = ProductionVarianceService.getInstance();
      expect(a).toBe(b);
    });
  });
});
