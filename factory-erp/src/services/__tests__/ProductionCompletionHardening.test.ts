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
const { materialCostingService } = await import('../MaterialCostingService');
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
  // A2-iii′: the unit guard compares each BOM line's `unit` against the unit its
  // component is STOCKED in, which it reads from the component's product master.
  // This component is stocked in 'pcs' — matching the BOM line below — so the
  // guard is satisfied and these tests exercise their own subject, not the guard.
  mockStore.data[COLLECTIONS.PRODUCTS] = {
    'prod-rm': { id: 'prod-rm', code: 'RM', name: 'Raw', unit: 'pcs', costPrice: 5, unitPrice: 10, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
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

/**
 * A2-iii′ — the BOM unit guard (`MaterialCostingService.assertBomUnitsResolvable`).
 *
 * A GUARD, NOT NORMALIZATION. `BomItem.quantity` is consumed raw into
 * `stock_levels`, and no unit of record is declared anywhere in the schema, so a
 * BOM line whose unit cannot be shown to match its component's stock unit is
 * REFUSED rather than silently mis-scaled (the kg->g case is 1000x, and it is
 * invisible because consumption and costing read the same wrong number). True
 * normalization is A2-i — a declared unit of record plus a stock backfill — and
 * is deliberately not attempted here.
 *
 * The invariant under test: never silently interpret a BOM quantity in an
 * unknown stock unit.
 */
describe('A2-iii′ BOM unit guard', () => {
  let service: InstanceType<typeof ProductionService>;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    vi.clearAllMocks();
    seedBase();
    service = new ProductionService();
  });

  /** Rewrite the seeded BOM's single component line, keeping the BOM id. */
  function setComponent(overrides: Record<string, unknown>) {
    const bom = mockStore.data[COLLECTIONS.BOMS]!['bom-1'] as Record<string, any>;
    bom.items = [{ ...bom.items[0], ...overrides }];
  }

  /** Rewrite the component's product master (i.e. what unit it is stocked in). */
  function setStockMaster(overrides: Record<string, unknown>) {
    const col = COLLECTIONS.PRODUCTS;
    mockStore.data[col]!['prod-rm'] = { ...(mockStore.data[col]!['prod-rm'] as object), ...overrides };
  }

  const stockQty = () => (mockStore.data[COLLECTIONS.STOCK_LEVELS]!['sl-rm'] as Record<string, any>).quantity;
  const orderStatus = () => (mockStore.data[COLLECTIONS.PRODUCTION_ORDERS]!['order-1'] as Record<string, any>).status;
  const auditCount = () => Object.keys(mockStore.data[COLLECTIONS.AUDIT_LOGS] ?? {}).length;

  it('1. completes normally when the BOM line unit matches the component stock unit', async () => {
    stage('stage-1');
    // seeded: BOM line unit 'pcs', product stocked in 'pcs' -> factor 1, no change.
    await service.completeProduction('order-1', 10, 'wh-1');
    expect(orderStatus()).toBe('completed');
  });

  it('2. refuses when the BOM line unit differs from the component stock unit with no declared conversion', async () => {
    stage('stage-1');
    // Authored in kg, stocked in pcs, and the product master declares NO
    // conversion — the factor is unknowable, so the draw is refused rather
    // than mis-scaled.
    setComponent({ unit: 'kg' });
    await expect(service.completeProduction('order-1', 10, 'wh-1'))
      .rejects.toThrow(/no UOM conversion is declared/);
  });

  it('3. names the BOM, the component, the BOM unit and the stock unit so it is actionable', async () => {
    stage('stage-1');
    setComponent({ unit: 'kg' });
    const err = await service.completeProduction('order-1', 10, 'wh-1').then(() => null, (e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    const msg = err!.message;
    expect(msg).toContain('BOM');        // which BOM, by name
    expect(msg).toContain('version 1');  // and which version
    expect(msg).toContain('Raw');        // which component, by name
    expect(msg).toContain('prod-rm');    // and by id
    expect(msg).toContain("'kg'");       // the unit the BOM line is authored in
    expect(msg).toContain("'pcs'");      // the unit the component is actually stocked in
    expect(msg).toContain('base unit');   // and the resolved base unit
  });

  it('4. writes nothing at all when it refuses (no stock, order, journal or audit change)', async () => {
    stage('stage-1');
    setComponent({ unit: 'kg' });
    const qtyBefore = stockQty();
    const statusBefore = orderStatus();

    await expect(service.completeProduction('order-1', 10, 'wh-1')).rejects.toThrow();

    expect(stockQty()).toBe(qtyBefore);       // no stock movement
    expect(orderStatus()).toBe(statusBefore); // no order transition
    expect(journalEntries()).toHaveLength(0);  // no journal entry
    expect(auditCount()).toBe(0);             // no audit trail
  });

  it('5. a declared uomConversion buys a pass and the draw is scaled by its factor', async () => {
    stage('stage-1');
    // The component is stocked in kg; the BOM line is authored in grams —
    // a legitimate recipe unit. The master declares g -> kg (0.001), so the
    // factor is knowable and completion scales the draw instead of refusing:
    // 2 g x 10 produced x 0.001 = 0.02 kg, leaving 499.98 kg in stock.
    setStockMaster({ unit: 'kg', baseUnit: 'kg', uomConversions: [{ fromUnit: 'g', factor: 0.001 }] });
    setComponent({ unit: 'g', quantity: 2 });

    await service.completeProduction('order-1', 10, 'wh-1');

    expect(orderStatus()).toBe('completed');
    expect(stockQty()).toBeCloseTo(499.98, 6);
  });

  it('converts each mixed-unit BOM line separately before aggregating stock consumption', async () => {
    stage('stage-1');
    setStockMaster({ unit: 'g', baseUnit: 'kg' });
    const bom = mockStore.data[COLLECTIONS.BOMS]!['bom-1'] as Record<string, any>;
    const item = bom.items[0];
    bom.items = [
      { ...item, unit: 'kg', quantity: 1, unitCost: 5 },
      { ...item, unit: 'g', quantity: 500, unitCost: 0.01 },
    ];

    await service.completeProduction('order-1', 10, 'wh-1');

    expect(stockQty()).toBeCloseTo(485, 9);
    expect(orderStatus()).toBe('completed');
  });

  it('5b. an unknown unit with no conversion still refuses — no completion, no stock change', async () => {
    stage('stage-1');
    setStockMaster({ unit: 'pcs', baseUnit: 'pcs', uomConversions: [{ fromUnit: 'kg', factor: 0.001 }] });
    setComponent({ unit: 'bbl' }); // a unit with NO declared conversion on the master
    const qtyBefore = stockQty();

    await expect(service.completeProduction('order-1', 10, 'wh-1'))
      .rejects.toThrow(/no UOM conversion is declared/);

    expect(stockQty()).toBe(qtyBefore);
    expect(orderStatus()).not.toBe('completed');
  });

  it('6. A1: quantity is exact, and rounding now happens ONLY on currency', async () => {
    // 0.005 x 13 produced = 0.065 EXACTLY.
    //
    // Under the old rule this rounded to 0.07 first, so the line consumed 0.07 kg
    // and booked 86.42 — a 7.7% overstatement of a real quantity. Now the quantity
    // is exact and only the MONETARY result is rounded, at the monetary boundary.
    setComponent({ quantity: 0.005, unitCost: 1234.56, wastePercentage: 0 });

    const result = await materialCostingService.computeMaterialCost('order-1', 13);

    // Quantity: exact, no rounding.
    expect(result.items[0]!.requiredQuantity).toBe(0.065);
    // Currency: still 2dp, because that is money, not a quantity.
    expect(result.items[0]!.totalCost).toBe(80.25);
    expect(result.totalMaterialCost).toBe(80.25);
  });

  it('7. A1: a sub-gram real-corpus line now consumes and books instead of vanishing', async () => {
    // 0.0018 kg is a REAL persisted BOM quantity (9 of 33 lines in the live corpus
    // sit at 0.001-0.0021 kg). Under the old rule:
    //   requiredQuantity = round2(0.0018 x 1) = 0    -> consumed NOTHING
    //   totalCost        = round2(0 x 500)     = 0    -> booked NOTHING
    // so the line was silently free while the factory physically issued the
    // material. This is the defect the A.7b decision exists to close.
    setComponent({ quantity: 0.0018, unitCost: 500, wastePercentage: 0 });

    const result = await materialCostingService.computeMaterialCost('order-1', 1);

    expect(result.items[0]!.requiredQuantity).toBe(0.0018); // NOT 0
    expect(result.items[0]!.requiredQuantity).toBeGreaterThan(0);
    expect(result.items[0]!.totalCost).toBe(0.9); // NOT 0.00
    expect(result.totalMaterialCost).toBe(0.9);
  });
});
