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
      if (third === undefined) return { col: second }; return { col: second, id: third };
    }),
    getDoc: vi.fn(async (ref: { col: string; id: string }) => {
      const d = mockStore.data[ref.col]?.[ref.id]; if (!d) return { id: ref.id, exists: () => false, data: () => undefined };
      return { id: ref.id, exists: () => true, data: () => ({ ...d }) };
    }),
    getDocs: vi.fn(async (q: unknown) => {
      const qObj = q as Record<string, unknown>; const colName = (qObj.col as string) || (qObj.collectionName as string);
      const cs = (qObj.constraints as { field: string; op: string; value: unknown }[]) ?? [];
      const colData = mockStore.data[colName]; if (!colData) return { docs: [], size: 0, forEach: () => {} };
      let entries = Object.entries(colData); if (cs.length) entries = entries.filter(([, d]) => matches(d as Record<string, unknown>, cs));
      const docs = entries.map(([id, d]) => ({ id, data: () => { const { id: _id, ...rest } = d; return rest; } }));
      return { docs, size: docs.length, forEach: (fn: (d: unknown) => void) => docs.forEach(fn) };
    }),
    addDoc: vi.fn(async (colRef: { id: string }, data: Record<string, unknown>) => {
      const id = genId(); if (!mockStore.data[colRef.id]) mockStore.data[colRef.id] = {};
      mockStore.data[colRef.id]![id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
      return { id, col: colRef.id };
    }),
    updateDoc: vi.fn(async (ref: { col: string; id: string }, data: Record<string, unknown>) => {
      if (mockStore.data[ref.col]?.[ref.id]) {
        mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp };
      }
    }),
    deleteDoc: vi.fn(async () => {}), setDoc: vi.fn(async () => {}),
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
        get: async (ref: { col: string; id: string }) => { const d = mockStore.data[ref.col]?.[ref.id]; if (!d) return { id: ref.id, exists: () => false, data: () => undefined }; return { id: ref.id, exists: () => true, data: () => ({ ...d }) }; },
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => { if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {}; mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp }; },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => { if (mockStore.data[ref.col]?.[ref.id]) { mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp }; } },
        delete: (ref: { col: string; id: string }) => { delete mockStore.data[ref.col]?.[ref.id]; },
      }; return cb(txn);
    }),
    writeBatch: vi.fn(() => {
      const ops: (() => void)[] = []; return {
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => { ops.push(() => { if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {}; mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp }; }); },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => { ops.push(() => { if (mockStore.data[ref.col]?.[ref.id]) { mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp }; } }); },
        delete: (ref: { col: string; id: string }) => { ops.push(() => { delete mockStore.data[ref.col]?.[ref.id]; }); },
        commit: async () => { ops.forEach((op) => op()); },
      };
    }),
  };
});

vi.mock('../AccountingService', () => ({
  accountingSettingsService: {
    getSettings: vi.fn().mockResolvedValue({
      id: 'default',
      currency: 'SAR',
      autoPostEnabled: true,
      defaultInventoryAccountId: 'acc-inv',
      defaultPayablesAccountId: 'acc-ap',
      defaultReceivablesAccountId: 'acc-ar',
      defaultRevenueAccountId: 'acc-rev',
      defaultCostOfGoodsSoldAccountId: 'acc-cogs',
      defaultCashAccountId: 'acc-cash',
      defaultBankAccountId: 'acc-bank',
      defaultWorkInProgressAccountId: 'acc-wip',
      defaultLaborClearingAccountId: 'acc-labor',
      defaultManufacturingOverheadAccountId: 'acc-oh',
      defaultFinishedGoodsAccountId: 'acc-fg',
      defaultProductionVarianceAccountId: 'acc-var',
      defaultVatReceivableAccountId: 'acc-vat-in',
      defaultVatPayableAccountId: 'acc-vat-out',
      defaultDepreciationExpenseAccountId: 'acc-dep-exp',
      defaultAccumulatedDepreciationAccountId: 'acc-accum-dep',
      defaultDisposalGainLossAccountId: 'acc-disposal',
    }),
  },
  accountingService: {
    getById: vi.fn(async (id: string) => {
      const accounts: Record<string, any> = {
        'acc-inv': { id: 'acc-inv', code: '1141', name: 'Inventory', isGroup: false, allowPosting: true, isActive: true },
        'acc-ap': { id: 'acc-ap', code: '2110', name: 'Accounts Payable', isGroup: false, allowPosting: true, isActive: true },
        'acc-ar': { id: 'acc-ar', code: '1130', name: 'Receivables', isGroup: false, allowPosting: true, isActive: true },
        'acc-rev': { id: 'acc-rev', code: '4100', name: 'Revenue', isGroup: false, allowPosting: true, isActive: true },
        'acc-cogs': { id: 'acc-cogs', code: '5100', name: 'COGS', isGroup: false, allowPosting: true, isActive: true },
        'acc-cash': { id: 'acc-cash', code: '1110', name: 'Cash', isGroup: false, allowPosting: true, isActive: true },
        'acc-bank': { id: 'acc-bank', code: '1120', name: 'Bank', isGroup: false, allowPosting: true, isActive: true },
        'acc-wip': { id: 'acc-wip', code: '1145', name: 'WIP', isGroup: false, allowPosting: true, isActive: true },
        'acc-labor': { id: 'acc-labor', code: '5500', name: 'Labor Clearing', isGroup: false, allowPosting: true, isActive: true },
        'acc-oh': { id: 'acc-oh', code: '5500', name: 'Manufacturing Overhead', isGroup: false, allowPosting: true, isActive: true },
        'acc-fg': { id: 'acc-fg', code: '1150', name: 'Finished Goods', isGroup: false, allowPosting: true, isActive: true },
        'acc-var': { id: 'acc-var', code: '5600', name: 'Production Variance', isGroup: false, allowPosting: true, isActive: true },
        'acc-vat-in': { id: 'acc-vat-in', code: '1160', name: 'VAT Receivable', isGroup: false, allowPosting: true, isActive: true },
        'acc-vat-out': { id: 'acc-vat-out', code: '2130', name: 'VAT Payable', isGroup: false, allowPosting: true, isActive: true },
        'acc-dep-exp': { id: 'acc-dep-exp', code: '5800', name: 'Depreciation Expense', isGroup: false, allowPosting: true, isActive: true },
        'acc-accum-dep': { id: 'acc-accum-dep', code: '1291', name: 'Accum Depreciation', isGroup: false, allowPosting: true, isActive: true },
        'acc-disposal': { id: 'acc-disposal', code: '5900', name: 'Disposal Gain/Loss', isGroup: false, allowPosting: true, isActive: true },
        'acc-test-1': { id: 'acc-test-1', code: '1000', name: 'Test Account 1', isGroup: false, allowPosting: true, isActive: true },
        'acc-test-2': { id: 'acc-test-2', code: '2000', name: 'Test Account 2', isGroup: false, allowPosting: true, isActive: true },
      };
      return accounts[id] || null;
    }),
  },
}));

vi.mock('../FiscalPeriodService', () => ({
  fiscalPeriodService: {
    requireOpenPeriod: vi.fn(async () => ({ id: 'fp-1', status: 'open' })),
    requireOpenPeriodInTxn: vi.fn(async () => ({ id: 'fp-1', status: 'open' })),
    getOpenPeriodForDate: vi.fn(async () => ({ id: 'fp-1', status: 'open' })),
  },
}));

vi.mock('../AccountingEventHandler', () => ({
  accountingEventHandler: {
    resolveEntry: vi.fn(async (event: any) => {
      return {
        lines: [
          { accountId: 'acc-test-1', accountCode: '1000', accountName: 'Test Account 1', debit: event.data.amount || 0, credit: 0 },
          { accountId: 'acc-test-2', accountCode: '2000', accountName: 'Test Account 2', debit: 0, credit: event.data.amount || 0 },
        ],
        currency: 'SAR',
      };
    }),
    emit: vi.fn(async () => 'je-test-1'),
  },
}));

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

const { ProductionService } = await import('../ProductionService');

const RAW_PER_UNIT = 2;
const RAW_COST = 5;
const ORDER_LABOR = 120;
const ORDER_OVERHEAD = 60;
const EXPECTED_COST = 300;

function seedBase(orderOverrides: Record<string, unknown> = {}) {
  mockStore.data[COLLECTIONS.PRODUCTS] = {
    // A2-iii′: `unit` states the unit this product is STOCKED in. It must match
    // the BOM line's `unit` below, since the BOM quantity is consumed against
    // this product's stock. The unit guard refuses completion when they differ.
    'prod-rm': { id: 'prod-rm', code: 'RM', name: 'Raw', costPrice: RAW_COST, unit: 'pcs', isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.BOMS] = {
    'bom-1': {
      id: 'bom-1', productId: 'prod-fg', name: 'BOM', version: '1', status: 'active',
      items: [{ productId: 'prod-rm', productCode: 'RM', productName: 'Raw', quantity: RAW_PER_UNIT, unit: 'pcs', unitCost: RAW_COST }],
      totalCost: 10, createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
  mockStore.data[COLLECTIONS.PRODUCTION_ROUTINGS] = {
    'routing-1': {
      id: 'routing-1', productId: 'prod-fg', name: 'Routing', version: '1', status: 'active',
      steps: [{ stepNumber: 1, name: 'Cut', workCenterId: 'wc-1', setupTimeMinutes: 30, runTimeMinutes: 30, quantityPerStep: 1 }],
      totalSetupTime: 30, totalRunTime: 30, totalLeadTime: 60, estimatedCostPerUnit: 0,
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
  mockStore.data[COLLECTIONS.WORK_CENTERS] = {
    'wc-1': {
      id: 'wc-1', name: 'Cutting', code: 'WC-1', costPerHour: 120, overheadRate: 60,
      isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
  mockStore.data[COLLECTIONS.PRODUCTION_STAGES] = {
    'stage-1': {
      id: 'stage-1', productionOrderId: 'order-1', orderNumber: 'WO-1', routingId: 'routing-1',
      stepNumber: 1, name: 'Cut', workCenterId: 'wc-1', status: 'in_progress',
      quantityStarted: 0, quantityCompleted: 0, quantityScrapped: 0,
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
  mockStore.data[COLLECTIONS.PRODUCTION_ORDERS] = {
    'order-1': {
      id: 'order-1', orderNumber: 'WO-1', productId: 'prod-fg', bomId: 'bom-1', routingId: 'routing-1',
      quantity: 10, producedQuantity: 0, status: 'processing', createdBy: 'u',
      expectedProductionCost: EXPECTED_COST,
      ...orderOverrides,
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
  mockStore.data[COLLECTIONS.STOCK_LEVELS] = {
    'sl-rm': {
      id: 'sl-rm', productId: 'prod-rm', warehouseId: 'wh-1', productName: 'Raw', productCode: 'RM',
      quantity: 1000, reservedQuantity: 0, availableQuantity: 1000,
      quarantinedQuantity: 0, blockedQuantity: 0, minimumStockLevel: 0,
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
}

function levelQty(productId: string): number {
  const levels = Object.values(mockStore.data[COLLECTIONS.STOCK_LEVELS] ?? {}) as Record<string, unknown>[];
  return (levels.find((l) => l.productId === productId)?.quantity as number) ?? 0;
}

function journalEntries(): Array<{ id: string; type: string; amount: number }> {
  const entries = mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {};
  return Object.entries(entries).map(([id, je]) => ({
    id,
    type: je.sourceDocumentType as string,
    amount: (je.lines as Array<{ debit: number }>).reduce((sum, l) => sum + l.debit, 0),
  }));
}

function amountsByType(type: string): number[] {
  return journalEntries().filter((e) => e.type === type).map((e) => e.amount);
}

describe('production completion costing', () => {
  let service: ProductionService;
  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    vi.clearAllMocks();
    seedBase();
    service = new ProductionService();
  });

  it('costs material on the consumed basis (good + scrap), matching stock consumption', async () => {
    await service.completeProduction('order-1', 8, 'wh-1', { scrapQuantity: 2, scrapReason: 'cracked housing' });

    const order = await service.productionOrders.getById('order-1');
    // F1 still relieves the FULL consumed material (good + scrap) from the
    // warehouse — that is the figure the stock movement and the BOM roll-up
    // report, and it is why the scrap share is expensed separately rather than
    // deducted here.
    expect(order!.totalMaterialCost).toBe(100);
    expect(amountsByType('material_issue')).toEqual([100]);
    expect(levelQty('prod-rm')).toBe(1000 - 20);
    // Only GOOD units enter finished goods.
    expect(levelQty('prod-fg')).toBe(8);

    // The scrap share (2 of 10 consumed units = 20 of the 100) is expensed to
    // the scrap account, NOT capitalised into finished goods. Capitalising it
    // would carry the value of 2 destroyed units into inventory and only
    // release the loss whenever the surviving 8 happened to sell.
    expect(order!.scrapMaterialCost).toBe(20);
    expect(amountsByType('production_scrap')).toEqual([20]);
    // Conversion cost is booked on what was WORKED (8 good + 2 scrap = the whole
    // 10), because a scrapped unit consumed the same machine time as a good one.
    expect(order!.totalProductionCost).toBe(80 + ORDER_LABOR + ORDER_OVERHEAD);
    expect(amountsByType('finished_goods_receipt')).toEqual([260]);
    // 260 across the 8 surviving units — not the 280 the old capitalisation
    // reported, and not 35/unit.
    expect(order!.unitCost).toBe(32.5);
  });

  it('does not double count labor and overhead across two partial completions', async () => {
    await service.completeProduction('order-1', 5, 'wh-1');

    let order = await service.productionOrders.getById('order-1');
    expect(order!.status).toBe('partially_completed');
    expect(order!.totalMaterialCost).toBe(50);
    // Conversion cost is a property of the BATCH, so it is booked by reference to
    // how much of the order has been produced — half the order, half the
    // conversion cost. Booking the whole order's 120 here would receive these 5
    // units at the entire order's conversion cost and leave the second
    // completion with nothing to book, putting two different unit values for the
    // same product into inventory in one order.
    expect(order!.totalLaborCost).toBe(ORDER_LABOR / 2);
    expect(order!.totalOverheadCost).toBe(ORDER_OVERHEAD / 2);
    const laborEntryId = order!.laborEntryId;
    const overheadEntryId = order!.overheadEntryId;

    await service.completeProduction('order-1', 5, 'wh-1');

    order = await service.productionOrders.getById('order-1');
    expect(order!.status).toBe('completed');
    expect(order!.producedQuantity).toBe(10);
    expect(order!.totalMaterialCost).toBe(100);
    // The two halves converge on the whole-order figure — still exactly booked
    // once, never twice.
    expect(order!.totalLaborCost).toBe(ORDER_LABOR);
    expect(order!.totalOverheadCost).toBe(ORDER_OVERHEAD);
    expect(order!.totalProductionCost).toBe(100 + ORDER_LABOR + ORDER_OVERHEAD);

    expect(amountsByType('labor_absorption')).toEqual([ORDER_LABOR / 2, ORDER_LABOR / 2]);
    expect(amountsByType('overhead_absorption')).toEqual([ORDER_OVERHEAD / 2, ORDER_OVERHEAD / 2]);
    // Both completions post their own conversion-cost entry, so each is a real
    // journal entry. The singular field keeps pointing at the LATEST; the full
    // history (including the first completion's) stays reachable in the plural.
    expect(order!.laborEntryId).not.toBe(laborEntryId);
    expect(order!.overheadEntryId).not.toBe(overheadEntryId);
    expect(order!.laborEntryIds).toEqual([laborEntryId, order!.laborEntryId]);
    expect(order!.overheadEntryIds).toEqual([overheadEntryId, order!.overheadEntryId]);
    expect(amountsByType('material_issue')).toEqual([50, 50]);
    // Each half received at the same value — the point of the pro-rating.
    expect(amountsByType('finished_goods_receipt')).toEqual([140, 140]);
  });

  it('computes F5 from the post-completion cumulative costs, not the pre-completion totals', async () => {
    await service.completeProduction('order-1', 10, 'wh-1');

    const order = await service.productionOrders.getById('order-1');
    expect(order!.productionVariance).toBe(-20);
    expect(amountsByType('production_variance')).toEqual([-20]);
    expect(order!.varianceEntryId).toBeDefined();
  });

  it('posts only the variance movement since the previous completion', async () => {
    // The expected side is snapshotted for the WHOLE ordered quantity, so it is
    // rated to the same cumulative produced ratio as the actuals. At the halfway
    // point the order is measured against half the standard cost (150) rather
    // than all of it (300) — comparing a half-built order against the full-order
    // standard would report roughly -50% as a favourable variance and post that
    // to the ledger before the order is half finished.
    await service.completeProduction('order-1', 5, 'wh-1');
    const afterFirst = await service.productionOrders.getById('order-1');
    // actual 50 + 60 + 30 = 140 against expected 150
    expect(afterFirst!.productionVariance).toBe(-10);

    await service.completeProduction('order-1', 5, 'wh-1');
    const order = await service.productionOrders.getById('order-1');

    expect(order!.productionVariance).toBe(-20);
    // Each completion posts its OWN share of the running variance, so the parts
    // sum to the order's total rather than the first one being absorbed wholesale.
    expect(amountsByType('production_variance')).toEqual([-10, -10]);
    expect(amountsByType('production_variance').reduce((sum, a) => sum + a, 0)).toBe(order!.productionVariance);
  });

  it('leaves the variance alone when the order carries no expected cost', async () => {
    seedBase({ expectedProductionCost: undefined });

    await service.completeProduction('order-1', 10, 'wh-1');

    const order = await service.productionOrders.getById('order-1');
    expect(order!.totalProductionCost).toBe(280);
    expect(order!.productionVariance).toBe(0);
    expect(amountsByType('production_variance')).toEqual([]);
  });

  // A posted journal entry is denied by the deployed `journal_entries` create
  // rule unless it carries the posting actor and instant:
  //   validPostedJournalEntryFields() -> keys().hasAll(['periodId','postedBy','postedAt'])
  //                                      && postedBy == request.auth.uid
  //                                      && postedAt is timestamp
  // `completeProduction` writes its F1-F5 entries inline (it never goes through
  // JournalService.postEntry), so it must carry them itself or the whole
  // runBusinessTransaction is rejected atomically: stock_levels,
  // stock_movements, account_balances, journal_entries, production_orders and
  // audit_logs all roll back and nothing is completed. That is what made
  // `production.orders.complete` fail 8/8 live runs.
  it('stamps postedBy/postedAt on every inline production entry so the journal create rule admits it', async () => {
    await service.completeProduction('order-1', 10, 'wh-1');

    const entries = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {}) as Record<string, unknown>[];

    expect(entries).toHaveLength(5);
    for (const je of entries) {
      const type = je.sourceDocumentType as string;
      expect(je.status, type).toBe('posted');
      expect(je.periodId, type).toBe('fp-1');
      expect(je.postedBy, type).toBe(mockAuthCtx.userId);
      expect(je.postedAt, type).toBeDefined();

      // Resolved defensively: the real SDK yields a Timestamp, this double a Date.
      const postedAtMillis = je.postedAt instanceof Date
        ? (je.postedAt as Date).getTime()
        : (je.postedAt as { toDate: () => Date }).toDate().getTime();
      expect(Number.isFinite(postedAtMillis), type).toBe(true);

      // The rule's own key set, asserted rather than assumed.
      const keys = Object.keys(je);
      for (const required of ['periodId', 'postedBy', 'postedAt']) {
        expect(keys, `${type} is missing ${required}`).toContain(required);
      }
      expect(keys, `${type} should reuse the postedAt instant for updatedAt`).toContain('updatedAt');
      expect(typeof (je as { postedBy: unknown }).postedBy).toBe('string');
      expect((je as { postedBy: string }).postedBy.length).toBeGreaterThan(0);
    }

    // Every F1..F5 movement the completion resolves is covered, not just one.
    expect(entries.map((je) => je.sourceDocumentType).sort()).toEqual([
      'finished_goods_receipt',
      'labor_absorption',
      'material_issue',
      'overhead_absorption',
      'production_variance',
    ]);
  });
});
