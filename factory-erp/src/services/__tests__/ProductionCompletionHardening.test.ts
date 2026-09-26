/**
 * M1 / M3 / M4 — completion posting-date coherence, journal-link accumulation
 * across partial completions, and stage progression.
 *
 * M1  the fiscal period and the journal `entryDate` must come from ONE resolved
 *     date. A second `new Date()` taken at commit time could cross midnight on a
 *     month boundary and post a next-month-dated entry into the previous
 *     month's period. The in-transaction closed-period re-validation is kept.
 * M3  an order completed in several partial completions posts one F1-F5 set per
 *     completion; the singular link fields used to be overwritten, orphaning the
 *     earlier entries.
 * M4  a partial completion must advance stage status/progress, so the order is
 *     not reported at 0% for its whole working life and the work-center load
 *     view is not stuck on an unstarted stage.
 */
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
  permissions: ['production:write', 'production:approve', 'inventory:write', 'accounting:write', 'accounting:post'] as any,
}));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockResolvedValue(mockAuthCtx),
    requireAllPermissions: vi.fn().mockResolvedValue(mockAuthCtx),
    resolveAuthContext: vi.fn().mockResolvedValue(mockAuthCtx),
  },
}));

vi.mock('firebase/firestore', () => {
  function genId() { mockStore.docCounter++; return `mock-${mockStore.docCounter}`; }
  function matches(v: Record<string, unknown>, cs: { field: string; op: string; value: unknown }[]) {
    for (const c of cs) {
      if (c.op === '==') { if (v[c.field] !== c.value) return false; }
      else if (c.op === 'in') { if (!(c.value as unknown[]).includes(v[c.field])) return false; }
    }
    return true;
  }
  return {
    collection: (_db: unknown, name: string) => { if (!mockStore.data[name]) mockStore.data[name] = {}; return { id: name, col: name, collectionName: name }; },
    doc: vi.fn((first: unknown, second?: string, third?: string) => {
      if (second === undefined) { const ref = first as { collectionName?: string; id: string }; return { col: ref.collectionName ?? ref.id, id: genId() }; }
      if (third === undefined) return { col: second, id: genId() };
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
      const cs = (qObj.constraints as { field: string; op: string; value: unknown }[]) ?? [];
      const colData = mockStore.data[colName];
      if (!colData) return { docs: [], size: 0, forEach: () => {} };
      let entries = Object.entries(colData);
      if (cs.length) entries = entries.filter(([, d]) => matches(d as Record<string, unknown>, cs));
      const docs = entries.map(([id, d]) => ({ id, data: () => { const { id: _id, ...rest } = d; return rest; } }));
      return { docs, size: docs.length, forEach: (fn: (d: unknown) => void) => docs.forEach(fn) };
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
    setDoc: vi.fn(async () => {}),
    query: vi.fn((colRef: { id: string }, ...cs: unknown[]) => {
      const parsed: { field: string; op: string; value: unknown }[] = [];
      for (const c of cs) if (c && typeof c === 'object' && 'field' in (c as object) && 'op' in (c as object)) parsed.push(c as { field: string; op: string; value: unknown });
      return { col: colRef.id, collectionName: colRef.id, constraints: parsed };
    }),
    where: vi.fn((f: string, o: string, v: unknown) => ({ field: f, op: o, value: v })),
    orderBy: vi.fn(() => ({})), limit: vi.fn(() => ({})), startAfter: vi.fn(() => ({})),
    serverTimestamp: vi.fn(() => mockTimestamp),
    Timestamp: { now: vi.fn(() => mockTimestamp), fromDate: vi.fn((d: Date) => ({ toDate: () => d, valueOf: () => d.getTime() })) },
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
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => { ops.push(() => { if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {}; mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp }; }); },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => { ops.push(() => { if (mockStore.data[ref.col]?.[ref.id]) { mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp }; } }); },
        delete: (ref: { col: string; id: string }) => { ops.push(() => { delete mockStore.data[ref.col]?.[ref.id]; }); },
        commit: async () => { ops.forEach((op) => op()); },
      };
    }),
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

vi.mock('../FiscalPeriodService', () => ({
  fiscalPeriodService: {
    requireOpenPeriod: vi.fn(async () => ({ id: 'fp-1', status: 'open' })),
    requireOpenPeriodInTxn: vi.fn(async () => undefined),
    getOpenPeriodForDate: vi.fn(async () => ({ id: 'fp-1', status: 'open' })),
  },
}));

vi.mock('../AccountingService', () => ({
  accountingSettingsService: {
    getSettings: vi.fn().mockResolvedValue({
      id: 'default', currency: 'SAR', autoPostEnabled: true,
      defaultInventoryAccountId: 'acc-inv',
      defaultWorkInProgressAccountId: 'acc-wip',
      defaultFinishedGoodsAccountId: 'acc-fg',
      defaultManufacturingOverheadAccountId: 'acc-oh',
      defaultLaborClearingAccountId: 'acc-labor',
      defaultProductionVarianceAccountId: 'acc-var',
    }),
  },
  accountingService: { getById: vi.fn(async (id: string) => ({ id, code: id, name: id, allowPosting: true, isActive: true, isGroup: false })) },
}));

vi.mock('../AccountingEventHandler', () => ({
  accountingEventHandler: {
    resolveEntry: vi.fn(async (event: any) => ({
      lines: [
        { accountId: 'acc-wip', accountCode: '1145', accountName: 'WIP', debit: event.data.amount || 0, credit: 0 },
        { accountId: 'acc-inv', accountCode: '1141', accountName: 'Inventory', debit: 0, credit: event.data.amount || 0 },
      ],
      currency: 'SAR',
    })),
    emit: vi.fn(async () => 'je-1'),
  },
}));

const { ProductionService } = await import('../ProductionService');
const { productionStageService } = await import('../ProductionStageService');
const { fiscalPeriodService } = await import('../FiscalPeriodService');

function seedOrder(overrides: Record<string, unknown> = {}) {
  const col = COLLECTIONS.PRODUCTION_ORDERS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col]!['order-1'] = {
    id: 'order-1', orderNumber: 'WO-1', productId: 'prod-fg', bomId: 'bom-1',
    quantity: 10, producedQuantity: 0, status: 'processing', createdBy: 'u',
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
    ...overrides,
  };
}

function seedBase() {
  mockStore.data[COLLECTIONS.BOMS] = {
    'bom-1': {
      id: 'bom-1', productId: 'prod-fg', name: 'BOM', version: '1', status: 'active',
      items: [{ productId: 'prod-rm', productCode: 'RM', productName: 'Raw', quantity: 2, unit: 'pcs', unitCost: 5 }],
      totalCost: 10, createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
  mockStore.data[COLLECTIONS.STOCK_LEVELS] = {
    'sl-rm': {
      id: 'sl-rm', productId: 'prod-rm', warehouseId: 'wh-1', productName: 'Raw', productCode: 'RM',
      quantity: 500, reservedQuantity: 0, availableQuantity: 500,
      quarantinedQuantity: 0, blockedQuantity: 0, minimumStockLevel: 0,
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
  seedOrder();
}

function journalEntries(): Record<string, unknown>[] {
  return Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {});
}

function stage(id: string, overrides: Record<string, unknown> = {}) {
  const col = COLLECTIONS.PRODUCTION_STAGES;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col]![id] = {
    id, productionOrderId: 'order-1', orderNumber: 'WO-1', routingId: 'routing-1',
    stepNumber: 1, name: 'Cut', workCenterId: 'wc-1', status: 'in_progress',
    quantityStarted: 0, quantityCompleted: 0, quantityScrapped: 0,
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
    ...overrides,
  };
  return mockStore.data[col]![id]!;
}

function readStage(id: string): Record<string, unknown> {
  return mockStore.data[COLLECTIONS.PRODUCTION_STAGES]![id] as Record<string, unknown>;
}

describe('production completion hardening', () => {
  let service: InstanceType<typeof ProductionService>;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    vi.clearAllMocks();
    seedBase();
    service = new ProductionService();
  });

  // ── M1: one date drives the period, the entryDate and the re-validation ────
  describe('M1 period and journal entryDate agree', () => {
    it('stamps every journal entry with the date the period was resolved for', async () => {
      const resolved = new Date('2026-06-30T23:59:30Z');
      vi.useFakeTimers();
      vi.setSystemTime(resolved);

      stage('stage-1');
      await service.completeProduction('order-1', 10, 'wh-1');

      const periodArg = vi.mocked(fiscalPeriodService.requireOpenPeriod).mock.calls[0]![0];
      const inTxnDate = vi.mocked(fiscalPeriodService.requireOpenPeriodInTxn).mock.calls[0]![2];

      expect((periodArg as Date).getTime()).toBe(resolved.getTime());
      expect((inTxnDate as Date).getTime()).toBe(resolved.getTime());

      const entries = journalEntries();
      expect(entries.length).toBeGreaterThan(0);
      for (const je of entries) {
        const entryDate = (je.entryDate as { toDate: () => Date }).toDate();
        expect(entryDate.getTime()).toBe(resolved.getTime());
      }

      vi.useRealTimers();
    });

    it('does not re-read the clock between period resolution and the journal write', async () => {
      const periodResolvedAt = new Date('2026-06-30T23:59:59Z');
      const commitAt = new Date('2026-07-01T00:00:01Z');
      vi.useFakeTimers();
      vi.setSystemTime(periodResolvedAt);

      stage('stage-1');
      vi.mocked(fiscalPeriodService.requireOpenPeriod).mockImplementation(async () => {
        // The wall clock crosses midnight between period resolution and the
        // transaction commit — the exact window in which a second `new Date()`
        // would stamp a next-month date into the previous month's period.
        vi.setSystemTime(commitAt);
        return { id: 'fp-1', status: 'open' } as never;
      });

      await service.completeProduction('order-1', 10, 'wh-1');

      const entries = journalEntries();
      expect(entries.length).toBeGreaterThan(0);
      for (const je of entries) {
        const entryDate = (je.entryDate as { toDate: () => Date }).toDate();
        expect(entryDate.getTime()).toBe(periodResolvedAt.getTime());
        expect(entryDate.getTime()).not.toBe(commitAt.getTime());
      }
      expect(vi.mocked(fiscalPeriodService.requireOpenPeriodInTxn).mock.calls[0]![2])
        .toMatchObject({ getTime: expect.any(Function) });
      expect((vi.mocked(fiscalPeriodService.requireOpenPeriodInTxn).mock.calls[0]![2] as Date).getTime())
        .toBe(periodResolvedAt.getTime());

      vi.useRealTimers();
    });

    it('still re-validates the period inside the transaction and aborts when it closed', async () => {
      vi.mocked(fiscalPeriodService.requireOpenPeriodInTxn).mockRejectedValueOnce(
        new Error('Fiscal period FY 2026 was just closed/locked — posting aborted.'),
      );
      stage('stage-1');

      await expect(service.completeProduction('order-1', 10, 'wh-1'))
        .rejects.toThrow(/was just closed\/locked/);

      const order = mockStore.data[COLLECTIONS.PRODUCTION_ORDERS]!['order-1'] as Record<string, unknown>;
      expect(order.status).toBe('processing');
      expect(order.producedQuantity).toBe(0);
      expect(journalEntries()).toHaveLength(0);
    });
  });

  // ── M3: journal links accumulate across partial completions ───────────────
  describe('M3 journal entry links accumulate', () => {
    it('keeps every completion\'s entries reachable, with the singular fields on the latest', async () => {
      stage('stage-1');
      await service.completeProduction('order-1', 4, 'wh-1');
      const firstPass = mockStore.data[COLLECTIONS.PRODUCTION_ORDERS]!['order-1'] as Record<string, unknown>;
      const firstMaterialId = firstPass.materialIssueEntryId as string;
      const firstCompletionId = firstPass.completionEntryId as string;

      expect(Array.isArray(firstPass.materialIssueEntryIds)).toBe(true);
      expect(firstPass.materialIssueEntryIds).toEqual([firstMaterialId]);
      expect(firstPass.completionEntryIds).toEqual([firstCompletionId]);

      await service.completeProduction('order-1', 6, 'wh-1');
      const secondPass = mockStore.data[COLLECTIONS.PRODUCTION_ORDERS]!['order-1'] as Record<string, unknown>;
      const secondMaterialId = secondPass.materialIssueEntryId as string;
      const secondCompletionId = secondPass.completionEntryId as string;

      expect(secondMaterialId).not.toBe(firstMaterialId);
      expect(secondPass.materialIssueEntryIds).toEqual([firstMaterialId, secondMaterialId]);
      expect(secondPass.completionEntryIds).toEqual([firstCompletionId, secondCompletionId]);
      expect(secondPass.materialIssueEntryId).toBe(secondMaterialId);

      // The earlier entries still exist in the journal: they are reachable, not
      // overwritten.
      const stored = Object.keys(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {});
      expect(stored).toContain(firstMaterialId);
      expect(stored).toContain(firstCompletionId);
    });

    it('back-fills the plural list from a pre-existing singular link', async () => {
      seedOrder({ materialIssueEntryId: 'legacy-je-1' });
      stage('stage-1');

      await service.completeProduction('order-1', 4, 'wh-1');

      const order = mockStore.data[COLLECTIONS.PRODUCTION_ORDERS]!['order-1'] as Record<string, unknown>;
      expect(order.materialIssueEntryIds).toEqual(['legacy-je-1', order.materialIssueEntryId]);
    });

    it('leaves the plural lists unset when no journal entry was posted for that kind', async () => {
      stage('stage-1');
      await service.completeProduction('order-1', 10, 'wh-1');

      const order = mockStore.data[COLLECTIONS.PRODUCTION_ORDERS]!['order-1'] as Record<string, unknown>;
      // No routing on this order → no labor/overhead/variance entries at all.
      expect(order.laborEntryIds).toBeUndefined();
      expect(order.overheadEntryIds).toBeUndefined();
      expect(order.varianceEntryIds).toBeUndefined();
      expect(order.materialIssueEntryIds).toHaveLength(1);
    });
  });

  // ── M4: partial completion advances stage status and progress ─────────────
  describe('M4 stage progression on partial completion', () => {
    it('promotes a still-pending stage to in_progress on a partial completion', async () => {
      stage('stage-1', { status: 'pending' });

      await service.completeProduction('order-1', 4, 'wh-1');

      const s = readStage('stage-1');
      expect(s.status).toBe('in_progress');
      expect(s.quantityCompleted).toBe(4);
      expect(s.startedAt).toBeDefined();
    });

    it('leaves an already in_progress stage in progress and accumulates its quantity', async () => {
      stage('stage-1', { status: 'in_progress', quantityCompleted: 2 });

      await service.completeProduction('order-1', 3, 'wh-1');

      const s = readStage('stage-1');
      expect(s.status).toBe('in_progress');
      expect(s.quantityCompleted).toBe(5);
    });

    it('completes a stage that has absorbed the whole order quantity, and reports progress', async () => {
      stage('stage-1', { status: 'in_progress' });

      await service.completeProduction('order-1', 4, 'wh-1');
      const midway = await productionStageService.getOrderProgress('order-1');
      expect(readStage('stage-1').status).toBe('in_progress');
      expect(midway.totalStages).toBe(1);
      expect(midway.completedStages).toBe(0);
      expect(midway.currentStage?.id).toBe('stage-1');
      expect(midway.progressPercent).toBe(40);

      await service.completeProduction('order-1', 6, 'wh-1');
      const done = await productionStageService.getOrderProgress('order-1');
      expect(readStage('stage-1').status).toBe('completed');
      expect(done.completedStages).toBe(1);
      expect(done.progressPercent).toBe(100);
    });

    it('reports a mean progress across stages rather than a closed-stage count', async () => {
      stage('stage-1', { status: 'in_progress', quantityCompleted: 10 });
      stage('stage-2', { stepNumber: 2, status: 'pending', quantityCompleted: 0 });

      const progress = await productionStageService.getOrderProgress('order-1');
      expect(progress.totalStages).toBe(2);
      expect(progress.completedStages).toBe(0);
      // Stage 1 absorbed the whole order, stage 2 nothing → mean share 50%.
      expect(progress.progressPercent).toBe(50);
    });

    it('falls back to the closed-stage ratio when the order has no positive quantity', async () => {
      seedOrder({ quantity: 0 });
      stage('stage-1', { status: 'completed', quantityCompleted: 5 });
      stage('stage-2', { stepNumber: 2, status: 'pending' });

      const progress = await productionStageService.getOrderProgress('order-1');
      expect(progress.progressPercent).toBe(50);
    });

    it('reports zero progress for an order with no stages', async () => {
      const progress = await productionStageService.getOrderProgress('order-1');
      expect(progress.totalStages).toBe(0);
      expect(progress.progressPercent).toBe(0);
    });
  });
});
