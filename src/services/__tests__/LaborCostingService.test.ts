/**
 * F2 — Labor Costing Service Tests
 *
 * Verifies:
 * - Per-stage cost computation using actual stage times (actualSetupTime + actualRunTime)
 * - Routing fallback when actual times are 0/missing
 * - Work center rate resolution and cost calculation
 * - LABOR_ABSORPTION event emission with enriched data
 * - Edge cases: no routing, no stages, missing work centers, zero-cost work centers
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

const mockTimestamp = new Date('2026-07-15T00:00:00Z');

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

function seedAccount(id: string, code: string, name: string, overrides: Record<string, unknown> = {}) {
  const col = COLLECTIONS.ACCOUNTS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col][id] = {
    id, code, name, accountType: 'asset', level: 3,
    isGroup: false, allowPosting: true, isActive: true,
    deletedAt: null, createdAt: mockTimestamp, updatedAt: mockTimestamp,
    ...overrides,
  };
}

function seedSettings(overrides: Record<string, unknown> = {}) {
  const col = COLLECTIONS.ACCOUNTING_SETTINGS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col]['default'] = {
    id: 'default', currency: 'SAR', autoPostEnabled: true,
    fiscalYearStartMonth: 1, createdAt: mockTimestamp, updatedAt: mockTimestamp,
    defaultInventoryAccountId: 'acc-inv',
    defaultWorkInProgressAccountId: 'acc-wip',
    defaultFinishedGoodsAccountId: 'acc-fg',
    defaultPayablesAccountId: 'acc-ap',
    defaultReceivablesAccountId: 'acc-ar',
    defaultRevenueAccountId: 'acc-rev',
    defaultCostOfGoodsSoldAccountId: 'acc-cogs',
    defaultCashAccountId: 'acc-cash',
    defaultManufacturingOverheadAccountId: 'acc-oh',
    defaultLaborClearingAccountId: 'acc-labor-clearing',
    defaultAccumulatedDepreciationAccountId: 'acc-accum-dep',
    defaultDepreciationExpenseAccountId: 'acc-dep-exp',
    defaultDisposalGainLossAccountId: 'acc-disposal',
    defaultRetainedEarningsAccountId: 'acc-re',
    ...overrides,
  };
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

function seedChart() {
  seedAccount('acc-inv', '1141', 'Raw Materials');
  seedAccount('acc-wip', '1145', 'Work in Progress');
  seedAccount('acc-fg', '1150', 'Finished Goods');
  seedAccount('acc-cash', '1110', 'Cash');
  seedAccount('acc-ar', '1130', 'Accounts Receivable');
  seedAccount('acc-oh', '5500', 'Manufacturing Overhead');
  seedAccount('acc-labor-clearing', '2120', 'Labor Clearing');
  seedAccount('acc-ap', '2110', 'Accounts Payable');
  seedAccount('acc-re', '3200', 'Retained Earnings');
  seedAccount('acc-rev', '4100', 'Sales Revenue');
  seedAccount('acc-cogs', '5100', 'COGS');
  seedAccount('acc-dep-exp', '5800', 'Depreciation Expense');
  seedAccount('acc-accum-dep', '1291', 'Accum Dep');
  seedAccount('acc-disposal', '5900', 'Disposal Loss');
}

function seedWorkCenter(id: string, code: string, name: string, costPerHour: number) {
  const col = COLLECTIONS.WORK_CENTERS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col][id] = {
    id, code, name, costPerHour, costCurrency: 'SAR',
    capacity: 1, capacityUnit: 'hour', setupTimeMinutes: 15,
    status: 'active',
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

function seedRouting(
  id: string,
  productId: string,
  name: string,
  steps: Array<{ stepNumber: number; name: string; workCenterId: string; setupTimeMinutes: number; runTimeMinutes: number }>,
) {
  const col = COLLECTIONS.PRODUCTION_ROUTINGS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  const totalSetup = steps.reduce((s, st) => s + st.setupTimeMinutes, 0);
  const totalRun = steps.reduce((s, st) => s + st.runTimeMinutes, 0);
  mockStore.data[col][id] = {
    id, productId, name, version: '1.0', status: 'active',
    steps: steps.map((st) => ({
      stepNumber: st.stepNumber,
      name: st.name,
      workCenterId: st.workCenterId,
      workCenterName: '',
      setupTimeMinutes: st.setupTimeMinutes,
      runTimeMinutes: st.runTimeMinutes,
      quantityPerStep: 1,
    })),
    totalSetupTime: totalSetup,
    totalRunTime: totalRun,
    totalLeadTime: totalSetup + totalRun,
    estimatedCostPerUnit: 0,
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

function seedProductionOrder(
  id: string,
  orderNumber: string,
  bomId: string,
  productId: string,
  status: string,
  producedQuantity: number,
  routingId?: string,
) {
  const col = COLLECTIONS.PRODUCTION_ORDERS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col][id] = {
    id, orderNumber, bomId, productId, status, producedQuantity,
    quantity: 100, createdBy: 'user-1',
    routingId: routingId ?? null,
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

function seedStage(
  id: string,
  productionOrderId: string,
  orderNumber: string,
  routingId: string,
  stepNumber: number,
  name: string,
  workCenterId: string,
  status: string,
  actualSetupTimeMinutes?: number,
  actualRunTimeMinutes?: number,
) {
  const col = COLLECTIONS.PRODUCTION_STAGES;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col][id] = {
    id, productionOrderId, orderNumber, routingId, stepNumber, name,
    workCenterId, status,
    quantityStarted: 100,
    quantityCompleted: status === 'completed' ? 100 : 0,
    quantityScrapped: 0,
    actualSetupTimeMinutes: actualSetupTimeMinutes ?? null,
    actualRunTimeMinutes: actualRunTimeMinutes ?? null,
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

function seedBom(id: string, productId: string, name: string) {
  const col = COLLECTIONS.BOMS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col][id] = {
    id, productId, name, version: '1.0', status: 'active',
    items: [], totalCost: 0,
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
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

const { laborCostingService } = await import('../LaborCostingService');
const { accountingEventHandler: handler } = await import('../AccountingEventHandler');

// ═══════════════════════════════════════════════════════════════
// TESTS
// ═══════════════════════════════════════════════════════════════

describe('F2 — Labor Costing Service', () => {
  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    jeCounter = 0;
    vi.clearAllMocks();
    seedChart();
    seedSettings();
    seedFiscalPeriod('fp-1', 'open');
  });

  // ───────────────────────────────────────────────────────────
  // COMPUTE LABOR COST
  // ───────────────────────────────────────────────────────────

  describe('computeLaborCost', () => {
    it('computes cost using actual stage times', async () => {
      seedWorkCenter('wc-cnc', 'CNC', 'CNC Machine', 60);
      seedRouting('rt-1', 'prod-a', 'CNC Routing', [
        { stepNumber: 1, name: 'CNC Machining', workCenterId: 'wc-cnc', setupTimeMinutes: 30, runTimeMinutes: 120 },
      ]);
      seedBom('bom-1', 'prod-a', 'Widget BOM');
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-a', 'completed', 50, 'rt-1');
      seedStage('stg-1', 'po-1', 'PO-0001', 'rt-1', 1, 'CNC Machining', 'wc-cnc', 'completed', 20, 90);

      const result = await laborCostingService.computeLaborCost('po-1');

      expect(result.productionOrderId).toBe('po-1');
      expect(result.orderNumber).toBe('PO-0001');
      expect(result.routingId).toBe('rt-1');
      expect(result.routingName).toBe('CNC Routing');
      expect(result.stages).toHaveLength(1);

      const stage = result.stages[0]!;
      expect(stage.stageId).toBe('stg-1');
      expect(stage.stageName).toBe('CNC Machining');
      expect(stage.stepNumber).toBe(1);
      expect(stage.workCenterId).toBe('wc-cnc');
      expect(stage.workCenterName).toBe('CNC Machine');
      expect(stage.costPerHour).toBe(60);
      expect(stage.setupTimeMinutes).toBe(20);
      expect(stage.runTimeMinutes).toBe(90);
      expect(stage.totalTimeMinutes).toBe(110);
      expect(stage.timeSource).toBe('actual');
      // (110 / 60) × 60 = 110.00
      expect(stage.totalCost).toBe(110);
      expect(result.totalLaborCost).toBe(110);
    });

    it('falls back to routing step times when actual times are 0', async () => {
      seedWorkCenter('wc-mill', 'MILL', 'Milling', 45);
      seedRouting('rt-1', 'prod-a', 'Milling Routing', [
        { stepNumber: 1, name: 'Milling', workCenterId: 'wc-mill', setupTimeMinutes: 15, runTimeMinutes: 60 },
      ]);
      seedBom('bom-1', 'prod-a', 'Widget BOM');
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-a', 'completed', 20, 'rt-1');
      seedStage('stg-1', 'po-1', 'PO-0001', 'rt-1', 1, 'Milling', 'wc-mill', 'in_progress');

      const result = await laborCostingService.computeLaborCost('po-1');

      expect(result.stages).toHaveLength(1);
      const stage = result.stages[0]!;
      expect(stage.timeSource).toBe('routing_fallback');
      expect(stage.setupTimeMinutes).toBe(15);
      expect(stage.runTimeMinutes).toBe(60);
      expect(stage.totalTimeMinutes).toBe(75);
      // (75 / 60) × 45 = 56.25
      expect(stage.totalCost).toBe(56.25);
    });

    it('computes multiple stages with different work center rates', async () => {
      seedWorkCenter('wc-cut', 'CUT', 'Cutting', 30);
      seedWorkCenter('wc-weld', 'WLD', 'Welding', 80);
      seedWorkCenter('wc-paint', 'PNT', 'Painting', 40);
      seedRouting('rt-1', 'prod-a', 'Full Routing', [
        { stepNumber: 1, name: 'Cut', workCenterId: 'wc-cut', setupTimeMinutes: 10, runTimeMinutes: 30 },
        { stepNumber: 2, name: 'Weld', workCenterId: 'wc-weld', setupTimeMinutes: 5, runTimeMinutes: 45 },
        { stepNumber: 3, name: 'Paint', workCenterId: 'wc-paint', setupTimeMinutes: 10, runTimeMinutes: 20 },
      ]);
      seedBom('bom-1', 'prod-a', 'Widget BOM');
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-a', 'completed', 10, 'rt-1');
      seedStage('stg-1', 'po-1', 'PO-0001', 'rt-1', 1, 'Cut', 'wc-cut', 'completed', 8, 25);
      seedStage('stg-2', 'po-1', 'PO-0001', 'rt-1', 2, 'Weld', 'wc-weld', 'completed', 5, 50);
      seedStage('stg-3', 'po-1', 'PO-0001', 'rt-1', 3, 'Paint', 'wc-paint', 'in_progress');

      const result = await laborCostingService.computeLaborCost('po-1');

      expect(result.stages).toHaveLength(3);

      // Stage 1: actual (8+25=33 min) @ $30/hr = $16.50
      expect(result.stages[0]!.totalCost).toBe(16.5);
      expect(result.stages[0]!.timeSource).toBe('actual');

      // Stage 2: actual (5+50=55 min) @ $80/hr = $73.33
      expect(result.stages[1]!.totalCost).toBe(73.33);
      expect(result.stages[1]!.timeSource).toBe('actual');

      // Stage 3: routing fallback (10+20=30 min) @ $40/hr = $20
      expect(result.stages[2]!.totalCost).toBe(20);
      expect(result.stages[2]!.timeSource).toBe('routing_fallback');

      // Total: 16.50 + 73.33 + 20 = 109.83
      expect(result.totalLaborCost).toBeCloseTo(109.83, 1);
    });

    it('excludes pending, skipped, and failed stages', async () => {
      seedWorkCenter('wc-1', 'WC1', 'Work Center 1', 50);
      seedRouting('rt-1', 'prod-a', 'Routing', [
        { stepNumber: 1, name: 'Step 1', workCenterId: 'wc-1', setupTimeMinutes: 10, runTimeMinutes: 20 },
        { stepNumber: 2, name: 'Step 2', workCenterId: 'wc-1', setupTimeMinutes: 10, runTimeMinutes: 20 },
        { stepNumber: 3, name: 'Step 3', workCenterId: 'wc-1', setupTimeMinutes: 10, runTimeMinutes: 20 },
        { stepNumber: 4, name: 'Step 4', workCenterId: 'wc-1', setupTimeMinutes: 10, runTimeMinutes: 20 },
      ]);
      seedBom('bom-1', 'prod-a', 'Widget BOM');
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-a', 'completed', 10, 'rt-1');
      seedStage('stg-1', 'po-1', 'PO-0001', 'rt-1', 1, 'Step 1', 'wc-1', 'pending');
      seedStage('stg-2', 'po-1', 'PO-0001', 'rt-1', 2, 'Step 2', 'wc-1', 'in_progress', 5, 10);
      seedStage('stg-3', 'po-1', 'PO-0001', 'rt-1', 3, 'Step 3', 'wc-1', 'skipped');
      seedStage('stg-4', 'po-1', 'PO-0001', 'rt-1', 4, 'Step 4', 'wc-1', 'failed');

      const result = await laborCostingService.computeLaborCost('po-1');

      // Only in_progress stage included
      expect(result.stages).toHaveLength(1);
      expect(result.stages[0]!.stageName).toBe('Step 2');
    });

    it('excludes stages with work center costPerHour = 0', async () => {
      seedWorkCenter('wc-free', 'FREE', 'Free WC', 0);
      seedRouting('rt-1', 'prod-a', 'Routing', [
        { stepNumber: 1, name: 'Free Step', workCenterId: 'wc-free', setupTimeMinutes: 10, runTimeMinutes: 20 },
      ]);
      seedBom('bom-1', 'prod-a', 'Widget BOM');
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-a', 'completed', 10, 'rt-1');
      seedStage('stg-1', 'po-1', 'PO-0001', 'rt-1', 1, 'Free Step', 'wc-free', 'completed', 10, 20);

      const result = await laborCostingService.computeLaborCost('po-1');

      expect(result.stages).toHaveLength(0);
      expect(result.totalLaborCost).toBe(0);
    });

    it('excludes stages where both actual and routing times are 0', async () => {
      seedWorkCenter('wc-1', 'WC1', 'WC1', 50);
      seedRouting('rt-1', 'prod-a', 'Routing', [
        { stepNumber: 1, name: 'Step 1', workCenterId: 'wc-1', setupTimeMinutes: 0, runTimeMinutes: 0 },
      ]);
      seedBom('bom-1', 'prod-a', 'Widget BOM');
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-a', 'completed', 10, 'rt-1');
      seedStage('stg-1', 'po-1', 'PO-0001', 'rt-1', 1, 'Step 1', 'wc-1', 'completed', 0, 0);

      const result = await laborCostingService.computeLaborCost('po-1');

      expect(result.stages).toHaveLength(0);
      expect(result.totalLaborCost).toBe(0);
    });

    it('handles stage with no matching routing step number', async () => {
      seedWorkCenter('wc-1', 'WC1', 'WC1', 50);
      seedRouting('rt-1', 'prod-a', 'Routing', [
        { stepNumber: 1, name: 'Step 1', workCenterId: 'wc-1', setupTimeMinutes: 10, runTimeMinutes: 20 },
      ]);
      seedBom('bom-1', 'prod-a', 'Widget BOM');
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-a', 'completed', 10, 'rt-1');
      // Stage stepNumber=5 but routing only has stepNumber=1
      seedStage('stg-1', 'po-1', 'PO-0001', 'rt-1', 5, 'Mismatched Step', 'wc-1', 'completed');

      const result = await laborCostingService.computeLaborCost('po-1');

      // Stage skipped: no actual time, no matching routing step
      expect(result.stages).toHaveLength(0);
    });

    it('rounds totalCost to 2 decimals', async () => {
      seedWorkCenter('wc-1', 'WC1', 'WC1', 33.33);
      seedRouting('rt-1', 'prod-a', 'Routing', [
        { stepNumber: 1, name: 'Step 1', workCenterId: 'wc-1', setupTimeMinutes: 7, runTimeMinutes: 13 },
      ]);
      seedBom('bom-1', 'prod-a', 'Widget BOM');
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-a', 'completed', 10, 'rt-1');
      seedStage('stg-1', 'po-1', 'PO-0001', 'rt-1', 1, 'Step 1', 'wc-1', 'completed', 7, 13);

      const result = await laborCostingService.computeLaborCost('po-1');

      // 20 min / 60 × 33.33 = 11.11
      expect(result.stages[0]!.totalCost).toBe(11.11);
    });

    it('returns empty stages and zero cost when no stages exist', async () => {
      seedWorkCenter('wc-1', 'WC1', 'WC1', 50);
      seedRouting('rt-1', 'prod-a', 'Routing', [
        { stepNumber: 1, name: 'Step 1', workCenterId: 'wc-1', setupTimeMinutes: 10, runTimeMinutes: 20 },
      ]);
      seedBom('bom-1', 'prod-a', 'Widget BOM');
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-a', 'completed', 10, 'rt-1');
      // No stages seeded

      const result = await laborCostingService.computeLaborCost('po-1');

      expect(result.stages).toHaveLength(0);
      expect(result.totalLaborCost).toBe(0);
    });

    it('throws when production order not found', async () => {
      await expect(laborCostingService.computeLaborCost('po-missing'))
        .rejects.toThrow('Production order not found');
    });

    it('throws when production order has no routingId', async () => {
      seedBom('bom-1', 'prod-a', 'Widget BOM');
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-a', 'completed', 10);

      await expect(laborCostingService.computeLaborCost('po-1'))
        .rejects.toThrow('Production order has no routing');
    });

    it('throws when routing not found', async () => {
      seedBom('bom-1', 'prod-a', 'Widget BOM');
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-a', 'completed', 10, 'rt-missing');

      await expect(laborCostingService.computeLaborCost('po-1'))
        .rejects.toThrow('Routing not found');
    });
  });

  // ───────────────────────────────────────────────────────────
  // H5: an unconfigured hourly cost is a configuration error, not NaN
  // ───────────────────────────────────────────────────────────

  describe('computeLaborCost fails loud on an unusable hourly cost', () => {
    function seedScenario(wcData: Record<string, unknown>) {
      const col = COLLECTIONS.WORK_CENTERS;
      if (!mockStore.data[col]) mockStore.data[col] = {};
      mockStore.data[col]!['wc-na'] = {
        id: 'wc-na', code: 'WC-NA', name: 'Unconfigured WC', costPerHour: 40,
        costCurrency: 'SAR', capacity: 1, capacityUnit: 'hour', setupTimeMinutes: 15,
        status: 'active', createdAt: mockTimestamp, updatedAt: mockTimestamp,
        ...wcData,
      };
      seedRouting('rt-1', 'prod-a', 'Routing', [
        { stepNumber: 1, name: 'Step 1', workCenterId: 'wc-na', setupTimeMinutes: 10, runTimeMinutes: 20 },
      ]);
      seedBom('bom-1', 'prod-a', 'Widget BOM');
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-a', 'completed', 10, 'rt-1');
      seedStage('stg-1', 'po-1', 'PO-0001', 'rt-1', 1, 'Step 1', 'wc-na', 'completed', 10, 20);
    }

    it('rejects a work center with no hourly cost at all (was NaN)', async () => {
      seedScenario({});
      delete (mockStore.data[COLLECTIONS.WORK_CENTERS]!['wc-na'] as Record<string, unknown>).costPerHour;

      await expect(laborCostingService.computeLaborCost('po-1'))
        .rejects.toThrow(/no usable hourly cost/);
    });

    it('rejects a NaN hourly cost', async () => {
      seedScenario({ costPerHour: Number.NaN });
      await expect(laborCostingService.computeLaborCost('po-1'))
        .rejects.toThrow(/no usable hourly cost/);
    });

    it('rejects a negative hourly cost', async () => {
      seedScenario({ costPerHour: -1 });
      await expect(laborCostingService.computeLaborCost('po-1'))
        .rejects.toThrow(/negative hourly cost/);
    });

    it('still treats an explicit 0 hourly cost as "no labor cost"', async () => {
      seedScenario({ costPerHour: 0 });
      const result = await laborCostingService.computeLaborCost('po-1');
      expect(result.stages).toHaveLength(0);
      expect(result.totalLaborCost).toBe(0);
    });
  });

  // ───────────────────────────────────────────────────────────
  // EMIT LABOR ABSORPTION
  // ───────────────────────────────────────────────────────────

  describe('emitLaborAbsorption', () => {
    it('emits LABOR_ABSORPTION event with enriched data and returns JE ID', async () => {
      seedWorkCenter('wc-1', 'WC1', 'CNC Machine', 60);
      seedRouting('rt-1', 'prod-a', 'Routing', [
        { stepNumber: 1, name: 'CNC', workCenterId: 'wc-1', setupTimeMinutes: 10, runTimeMinutes: 50 },
      ]);
      seedBom('bom-1', 'prod-a', 'Widget BOM');
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-a', 'completed', 10, 'rt-1');
      seedStage('stg-1', 'po-1', 'PO-0001', 'rt-1', 1, 'CNC', 'wc-1', 'completed', 10, 50);

      const costResult = await laborCostingService.computeLaborCost('po-1');
      expect(costResult.totalLaborCost).toBe(60);

      const jeId = await laborCostingService.emitLaborAbsorption(costResult);

      expect(jeId).toBeDefined();

      // Verify journal entry was created and posted
      const entries = getJournalEntries();
      expect(entries.length).toBe(1);
      const je = entries[0]!;
    expect(je.status).toBe('posted');
    // Arabic narration: it is rendered in the general ledger and in every
    // accounting PDF, so an English one is English text in an Arabic report.
    expect(je.description).toContain('تكلفة أجور العمالة');
    expect(je.description).toContain('PO-0001');

      // Verify balanced entry
      const lines = je.lines as any[];
      const totalDebit = lines.reduce((s: number, l: any) => s + l.debit, 0);
      const totalCredit = lines.reduce((s: number, l: any) => s + l.credit, 0);
      expect(totalDebit).toBeCloseTo(totalCredit);

      // Dr WIP, Cr Labor Clearing
      const wipLine = lines.find((l: any) => l.accountId === 'acc-wip');
      const lcLine = lines.find((l: any) => l.accountId === 'acc-labor-clearing');
      expect(wipLine).toBeDefined();
      expect(lcLine).toBeDefined();
      expect(wipLine.debit).toBe(60);
      expect(lcLine.credit).toBe(60);
    });

    it('returns undefined when autoPostEnabled is false', async () => {
      seedSettings({ autoPostEnabled: false });
      seedWorkCenter('wc-1', 'WC1', 'CNC Machine', 60);
      seedRouting('rt-1', 'prod-a', 'Routing', [
        { stepNumber: 1, name: 'CNC', workCenterId: 'wc-1', setupTimeMinutes: 10, runTimeMinutes: 50 },
      ]);
      seedBom('bom-1', 'prod-a', 'Widget BOM');
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-a', 'completed', 10, 'rt-1');
      seedStage('stg-1', 'po-1', 'PO-0001', 'rt-1', 1, 'CNC', 'wc-1', 'completed', 10, 50);

      const costResult = await laborCostingService.computeLaborCost('po-1');
      const jeId = await laborCostingService.emitLaborAbsorption(costResult);

      expect(jeId).toBeUndefined();
      expect(getJournalEntries()).toHaveLength(0);
    });

    it('returns undefined when totalLaborCost is 0', async () => {
      seedWorkCenter('wc-1', 'WC1', 'CNC Machine', 0);
      seedRouting('rt-1', 'prod-a', 'Routing', [
        { stepNumber: 1, name: 'CNC', workCenterId: 'wc-1', setupTimeMinutes: 10, runTimeMinutes: 50 },
      ]);
      seedBom('bom-1', 'prod-a', 'Widget BOM');
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-a', 'completed', 10, 'rt-1');
      seedStage('stg-1', 'po-1', 'PO-0001', 'rt-1', 1, 'CNC', 'wc-1', 'completed', 10, 50);

      const costResult = await laborCostingService.computeLaborCost('po-1');
      expect(costResult.totalLaborCost).toBe(0);

      const jeId = await laborCostingService.emitLaborAbsorption(costResult);
      expect(jeId).toBeUndefined();
    });

    it('returns undefined when defaultWorkInProgressAccountId is missing', async () => {
      seedSettings({ defaultWorkInProgressAccountId: undefined });
      seedWorkCenter('wc-1', 'WC1', 'CNC Machine', 60);
      seedRouting('rt-1', 'prod-a', 'Routing', [
        { stepNumber: 1, name: 'CNC', workCenterId: 'wc-1', setupTimeMinutes: 10, runTimeMinutes: 50 },
      ]);
      seedBom('bom-1', 'prod-a', 'Widget BOM');
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-a', 'completed', 10, 'rt-1');
      seedStage('stg-1', 'po-1', 'PO-0001', 'rt-1', 1, 'CNC', 'wc-1', 'completed', 10, 50);

      const costResult = await laborCostingService.computeLaborCost('po-1');
      const jeId = await laborCostingService.emitLaborAbsorption(costResult);

      expect(jeId).toBeUndefined();
      expect(getJournalEntries()).toHaveLength(0);
    });

    it('returns undefined when defaultLaborClearingAccountId is missing', async () => {
      seedSettings({ defaultLaborClearingAccountId: undefined });
      seedWorkCenter('wc-1', 'WC1', 'CNC Machine', 60);
      seedRouting('rt-1', 'prod-a', 'Routing', [
        { stepNumber: 1, name: 'CNC', workCenterId: 'wc-1', setupTimeMinutes: 10, runTimeMinutes: 50 },
      ]);
      seedBom('bom-1', 'prod-a', 'Widget BOM');
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-a', 'completed', 10, 'rt-1');
      seedStage('stg-1', 'po-1', 'PO-0001', 'rt-1', 1, 'CNC', 'wc-1', 'completed', 10, 50);

      const costResult = await laborCostingService.computeLaborCost('po-1');
      const jeId = await laborCostingService.emitLaborAbsorption(costResult);

      expect(jeId).toBeUndefined();
      expect(getJournalEntries()).toHaveLength(0);
    });
  });

  // ───────────────────────────────────────────────────────────
  // INTEGRATION: Full flow — compute → emit → balances
  // ───────────────────────────────────────────────────────────

  describe('Full flow integration', () => {
    it('compute → emit → verify WIP debit + Labor Clearing credit + balance update', async () => {
      seedWorkCenter('wc-cut', 'CUT', 'Cutting', 30);
      seedWorkCenter('wc-weld', 'WLD', 'Welding', 80);
      seedRouting('rt-1', 'prod-a', 'Widget Routing', [
        { stepNumber: 1, name: 'Cut', workCenterId: 'wc-cut', setupTimeMinutes: 10, runTimeMinutes: 30 },
        { stepNumber: 2, name: 'Weld', workCenterId: 'wc-weld', setupTimeMinutes: 5, runTimeMinutes: 45 },
      ]);
      seedBom('bom-1', 'prod-a', 'Widget BOM');
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-a', 'completed', 10, 'rt-1');
      seedStage('stg-1', 'po-1', 'PO-0001', 'rt-1', 1, 'Cut', 'wc-cut', 'completed', 10, 30);
      seedStage('stg-2', 'po-1', 'PO-0001', 'rt-1', 2, 'Weld', 'wc-weld', 'completed', 5, 45);

      const costResult = await laborCostingService.computeLaborCost('po-1');
      // Cut: (40/60)×30 = 20, Weld: (50/60)×80 = 66.67
      expect(costResult.totalLaborCost).toBeCloseTo(86.67, 1);

      const jeId = await laborCostingService.emitLaborAbsorption(costResult);

      expect(jeId).toBeDefined();

      // Verify journal entry
      const entries = getJournalEntries();
      expect(entries.length).toBe(1);
      const lines = entries[0]!.lines as any[];
      const wipLine = lines.find((l: any) => l.accountId === 'acc-wip');
      const lcLine = lines.find((l: any) => l.accountId === 'acc-labor-clearing');
      expect(wipLine!.debit).toBeCloseTo(86.67, 1);
      expect(lcLine!.credit).toBeCloseTo(86.67, 1);

      // Verify account balances
      const balancesCol = mockStore.data[COLLECTIONS.ACCOUNT_BALANCES] ?? {};
      const balances = Object.values(balancesCol);
      const wipBal = balances.find((b: any) => b.accountId === 'acc-wip');
      const lcBal = balances.find((b: any) => b.accountId === 'acc-labor-clearing');
      expect(wipBal).toBeDefined();
      expect(lcBal).toBeDefined();
      expect(wipBal!.periodDebit).toBeCloseTo(86.67, 1);
      expect(lcBal!.periodCredit).toBeCloseTo(86.67, 1);
    });

    it('cost breakdown preserves per-stage details', async () => {
      seedWorkCenter('wc-1', 'WC1', 'Machine 1', 60);
      seedWorkCenter('wc-2', 'WC2', 'Machine 2', 90);
      seedRouting('rt-1', 'prod-a', 'Two-Step Routing', [
        { stepNumber: 1, name: 'Step A', workCenterId: 'wc-1', setupTimeMinutes: 10, runTimeMinutes: 50 },
        { stepNumber: 2, name: 'Step B', workCenterId: 'wc-2', setupTimeMinutes: 5, runTimeMinutes: 25 },
      ]);
      seedBom('bom-1', 'prod-a', 'Widget BOM');
      seedProductionOrder('po-1', 'PO-0001', 'bom-1', 'prod-a', 'completed', 10, 'rt-1');
      seedStage('stg-1', 'po-1', 'PO-0001', 'rt-1', 1, 'Step A', 'wc-1', 'completed', 10, 50);
      seedStage('stg-2', 'po-1', 'PO-0001', 'rt-1', 2, 'Step B', 'wc-2', 'completed', 5, 25);

      const result = await laborCostingService.computeLaborCost('po-1');

      expect(result.stages).toHaveLength(2);

      // Step A: actual (10+50=60 min) @ $60/hr = $60
      expect(result.stages[0]!.stageName).toBe('Step A');
      expect(result.stages[0]!.workCenterName).toBe('Machine 1');
      expect(result.stages[0]!.costPerHour).toBe(60);
      expect(result.stages[0]!.totalTimeMinutes).toBe(60);
      expect(result.stages[0]!.totalCost).toBe(60);
      expect(result.stages[0]!.timeSource).toBe('actual');

      // Step B: actual (5+25=30 min) @ $90/hr = $45
      expect(result.stages[1]!.stageName).toBe('Step B');
      expect(result.stages[1]!.workCenterName).toBe('Machine 2');
      expect(result.stages[1]!.costPerHour).toBe(90);
      expect(result.stages[1]!.totalTimeMinutes).toBe(30);
      expect(result.stages[1]!.totalCost).toBe(45);
      expect(result.stages[1]!.timeSource).toBe('actual');

      expect(result.totalLaborCost).toBe(105);
    });
  });
});
