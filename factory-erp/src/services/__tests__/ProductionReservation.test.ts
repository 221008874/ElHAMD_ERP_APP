/**
 * Production material reservation — the ownership ledger behind `stock_levels.reservedQuantity`.
 *
 * WHAT THIS FILE PROVES
 *
 * Before the hold existed, nothing connected "approved" to "the material is
 * actually there". Ten approved orders for the same component all showed full
 * availability, the shop floor ran batch one, and batches two through ten failed
 * at COMPLETION — after the material had been issued and the machine had run.
 *
 * So these tests assert the properties that make the hold worth having:
 *
 *   1. Starting an order takes the WHOLE recipe, not just the next slice.
 *   2. A second order for the same component is refused at START.
 *   3. Completion draws against the hold, and the counter drops by exactly the
 *      amount this order drew — no more (stealing another order's hold), no less
 *      (leaving consumed units spoken for forever).
 *   4. Partial completion leaves the REMAINDER held, because the batch is not
 *      finished.
 *   5. Cancel returns the whole hold; short-close returns only the abandoned
 *      remainder, because the consumed part physically left the warehouse.
 *   6. Completing into a different warehouse voids the old hold instead of
 *      silently leaving it behind.
 *   7. Repeating any of it is a no-op, not a double-credit.
 *   8. `available == quantity − reserved − held` holds after every operation —
 *      the identity `firestore.rules` asserts exactly.
 *
 * The mock below is the RETRY-capable harness from
 * `ProductionCompletionRetryAtomicity.test.ts`, reused deliberately: writes are
 * staged and applied only when the body resolves, so a forced first pass is
 * discarded exactly as Firestore discards it on a conflict. That is what lets
 * test 2 be a real concurrency test rather than a sequential one.
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';
import type { ProductionReservation } from '../../types/firebase/production_reservations';
import type { TransactionContext } from '../TransactionContext';

const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  docCounter: 0,
  txnAttempts: 0,
  forceRetry: false,
  betweenAttempts: null as null | (() => void),
}));

const mockTimestamp = new Date('2026-06-21T00:00:00Z');

const mockAuthCtx = vi.hoisted(() => ({
  userId: 'user-1',
  userEmail: 'user@test.com',
  roleId: 'admin',
  permissions: [
    'production:write', 'production:approve', 'inventory:write',
    'accounting:write', 'accounting:post',
  ] as any,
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
    updateDoc: vi.fn(async () => {}),
    deleteDoc: vi.fn(async () => {}),
    setDoc: vi.fn(async () => {}),
    query: vi.fn((colRef: { id: string }, ...cs: unknown[]) => {
      const parsed: { field: string; op: string; value: unknown }[] = [];
      for (const c of cs) {
        if (c && typeof c === 'object' && 'field' in (c as object) && 'op' in (c as object)) {
          parsed.push(c as { field: string; op: string; value: unknown });
        }
      }
      return { col: colRef.id, collectionName: colRef.id, constraints: parsed };
    }),
    where: vi.fn((f: string, o: string, v: unknown) => ({ field: f, op: o, value: v })),
    orderBy: vi.fn(() => ({})), limit: vi.fn(() => ({})), startAfter: vi.fn(() => ({})),
    serverTimestamp: vi.fn(() => mockTimestamp),
    Timestamp: {
      now: vi.fn(() => mockTimestamp),
      fromDate: vi.fn((d: Date) => ({ toDate: () => d, valueOf: () => d.getTime() })),
    },

    runTransaction: vi.fn(async (_db: unknown, cb: (txn: any) => Promise<unknown>) => {
      const attempts = mockStore.forceRetry ? 2 : 1;
      let lastError: unknown;
      for (let attempt = 1; attempt <= attempts; attempt++) {
        const staged: Array<() => void> = [];
        let counted = false;
        const txn = {
          get: async (ref: { col: string; id: string }) => {
            if (!counted && ref.col === COLLECTIONS.PRODUCTION_ORDERS) {
              counted = true;
              mockStore.txnAttempts++;
            }
            const d = mockStore.data[ref.col]?.[ref.id];
            if (!d) return { id: ref.id, exists: () => false, data: () => undefined };
            return { id: ref.id, exists: () => true, data: () => ({ ...d }) };
          },
          set: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
            staged.push(() => {
              if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
              mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
            });
          },
          update: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
            staged.push(() => {
              if (mockStore.data[ref.col]?.[ref.id]) {
                mockStore.data[ref.col]![ref.id] = {
                  ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp,
                };
              }
            });
          },
          delete: (ref: { col: string; id: string }) => {
            staged.push(() => { delete mockStore.data[ref.col]?.[ref.id]; });
          },
        };
        try {
          const result = await cb(txn);
          if (attempt < attempts) {
            mockStore.betweenAttempts?.();
            continue;
          }
          staged.forEach((op) => op());
          return result;
        } catch (err) {
          lastError = err;
          if (attempt < attempts) mockStore.betweenAttempts?.();
        }
      }
      throw lastError;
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
      defaultScrapAccountId: 'acc-scrap',
    }),
  },
  accountingService: {
    getById: vi.fn(async (id: string) => ({
      id, code: id, name: id, allowPosting: true, isActive: true, isGroup: false,
    })),
  },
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
const { ProductionReservationService } = await import('../ProductionReservationService');

/** Raw material: 2 per finished unit. One BOM line, so the arithmetic is legible. */
const BOM_QTY_PER_UNIT = 2;

function seedComponent(quantity: number, warehouseId = 'wh-1') {
  const col = COLLECTIONS.STOCK_LEVELS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  const id = `prod-rm_${warehouseId}`;
  mockStore.data[col]![id] = {
    id, productId: 'prod-rm', warehouseId,
    productName: 'Raw', productCode: 'RM',
    quantity, reservedQuantity: 0, availableQuantity: quantity,
    quarantinedQuantity: 0, blockedQuantity: 0, minimumStockLevel: 0,
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
  return mockStore.data[col]![id]!;
}

function seedOrder(id: string, overrides: Record<string, unknown> = {}) {
  const col = COLLECTIONS.PRODUCTION_ORDERS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col]![id] = {
    id, orderNumber: id.toUpperCase(), productId: 'prod-fg', bomId: 'bom-1',
    // The production warehouse: components are drawn from it, finished goods are
    // received into it, and the material hold lives here too.
    warehouseId: 'wh-1',
    quantity: 10, producedQuantity: 0, scrappedQuantity: 0, status: 'approved', createdBy: 'user-1',
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
    ...overrides,
  };
  return mockStore.data[col]![id]!;
}

function seedBase(rawQuantity: number) {
  mockStore.data[COLLECTIONS.PRODUCTS] = {
    'prod-rm': { id: 'prod-rm', code: 'RM', name: 'Raw', unit: 'pcs', costPrice: 5, unitPrice: 10, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.BOMS] = {
    'bom-1': {
      id: 'bom-1', productId: 'prod-fg', name: 'BOM', version: '1.0', status: 'active',
      items: [{ productId: 'prod-rm', productCode: 'RM', productName: 'Raw', quantity: BOM_QTY_PER_UNIT, unit: 'pcs', unitCost: 5 }],
      totalCost: BOM_QTY_PER_UNIT * 5, createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
  seedComponent(rawQuantity);
  mockStore.data[COLLECTIONS.STOCK_LEVELS]!['prod-fg_wh-1'] = {
    id: 'prod-fg_wh-1', productId: 'prod-fg', warehouseId: 'wh-1',
    productName: 'FG', productCode: 'FG',
    quantity: 0, reservedQuantity: 0, availableQuantity: 0,
    quarantinedQuantity: 0, blockedQuantity: 0, minimumStockLevel: 0,
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
  mockStore.data[COLLECTIONS.PRODUCTION_STAGES] = {
    'stage-1': {
      id: 'stage-1', productionOrderId: 'order-1', orderNumber: 'ORDER-1', routingId: 'r-1',
      stepNumber: 1, name: 'Cut', workCenterId: 'wc-1', status: 'pending',
      quantityStarted: 0, quantityCompleted: 0, quantityScrapped: 0,
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
  mockStore.data[COLLECTIONS.WORK_CENTERS] = {
    'wc-1': { id: 'wc-1', name: 'Cutting', code: 'WC-1', costPerHour: 0, overheadRate: 0, status: 'active', isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  seedOrder('order-1');
}

function level(): Record<string, unknown> {
  return mockStore.data[COLLECTIONS.STOCK_LEVELS]!['prod-rm_wh-1']!;
}
function order(id = 'order-1'): Record<string, unknown> {
  return mockStore.data[COLLECTIONS.PRODUCTION_ORDERS]![id]!;
}
function reservations(): Array<Record<string, unknown>> {
  return Object.values(mockStore.data[COLLECTIONS.PRODUCTION_RESERVATIONS] ?? {});
}
function movements(): Array<Record<string, unknown>> {
  return Object.values(mockStore.data[COLLECTIONS.STOCK_MOVEMENTS] ?? {});
}

/**
 * The identity `firestore.rules:906` asserts EXACTLY. Asserted after every
 * operation below, because a single float drift here is a rejected write in
 * production and a silently depressed availability everywhere else.
 */
function expectAvailabilityIdentity() {
  const held = Number(level().quarantinedQuantity ?? 0) + Number(level().blockedQuantity ?? 0);
  expect(level().availableQuantity).toBe(Number(level().quantity) - Number(level().reservedQuantity) - held);
  expect(Number(level().reservedQuantity)).toBeGreaterThanOrEqual(0);
}

/** The ledger invariant the rules also assert. */
function expectReservationInvariant() {
  for (const r of reservations()) {
    expect(r.originalQuantity).toBe(
      Number(r.reservedQuantity) + Number(r.consumedQuantity) + Number(r.releasedQuantity),
    );
    if (r.status === 'active') expect(Number(r.reservedQuantity)).toBeGreaterThan(0);
    else expect(Number(r.reservedQuantity)).toBe(0);
  }
}

describe('production material reservation', () => {
  let service: InstanceType<typeof ProductionService>;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    mockStore.txnAttempts = 0;
    mockStore.forceRetry = false;
    mockStore.betweenAttempts = null;
    vi.clearAllMocks();
    seedBase(1000);
    service = new ProductionService();
  });

  // ── Taking the hold ───────────────────────────────────────────────────

  it('starting an order holds the WHOLE recipe, not the next slice', async () => {
    await service.startProduction('order-1');

    // 10 units × 2 per unit. A slice-based hold would have taken far less, which
    // is what let ten orders each believe they owned the same stock.
    expect(level().reservedQuantity).toBe(20);
    expect(level().availableQuantity).toBe(980);
    expect(order().status).toBe('processing');

    expect(reservations()).toHaveLength(1);
    expect(reservations()[0]).toMatchObject({
      productionOrderId: 'order-1',
      productId: 'prod-rm',
      warehouseId: 'wh-1',
      originalQuantity: 20,
      reservedQuantity: 20,
      consumedQuantity: 0,
      releasedQuantity: 0,
      status: 'active',
    });
    expectAvailabilityIdentity();
    expectReservationInvariant();
  });

  it('refuses to start a second order that would double-book the same stock', async () => {
    seedOrder('order-2');
    // Enough for exactly one order of 10 units (20 units of raw).
    seedComponent(20);

    await service.startProduction('order-1');
    expect(level().reservedQuantity).toBe(20);

    // Before the hold, this start succeeded and the SECOND order failed at
    // completion — after the material had been issued and the machine had run.
    await expect(service.startProduction('order-2')).rejects.toThrow(/Insufficient available stock/);

    expect(order('order-2').status).toBe('approved');
    expect(level().reservedQuantity).toBe(20);
    expectAvailabilityIdentity();
  });

  it('serialises two concurrent starts of the same stock (retry sees the winner)', async () => {
    seedOrder('order-2');
    seedComponent(20);

    // Force the retry so pass 1's writes are DISCARDED exactly as Firestore
    // discards them on a conflict, and have the "other order" commit in between.
    mockStore.forceRetry = true;
    mockStore.betweenAttempts = () => {
      // The winner's committed hold, as it would appear in the store.
      level().reservedQuantity = 20;
      level().availableQuantity = 0;
      const col = COLLECTIONS.PRODUCTION_RESERVATIONS;
      if (!mockStore.data[col]) mockStore.data[col] = {};
      mockStore.data[col]!['winner'] = {
        id: 'winner', productionOrderId: 'order-1', productionOrderNumber: 'ORDER-1',
        productId: 'prod-rm', warehouseId: 'wh-1', stockLevelId: 'prod-rm_wh-1',
        originalQuantity: 20, reservedQuantity: 20, consumedQuantity: 0, releasedQuantity: 0,
        status: 'active', createdAt: mockTimestamp, updatedAt: mockTimestamp,
      };
    };

    await expect(service.startProduction('order-2')).rejects.toThrow(/Insufficient available stock/);

    // The loser wrote nothing of its own: no second hold, no doubled counter.
    expect(level().reservedQuantity).toBe(20);
    expect(reservations().filter((r) => r.productionOrderId === 'order-2')).toHaveLength(0);
    expectAvailabilityIdentity();
  });

  it('refuses to start an order with no warehouse, naming the consequence', async () => {
    // There is no level to hold against, and silently picking one would hold
    // stock the completion never draws.
    seedOrder('order-1', { warehouseId: undefined });

    await expect(service.startProduction('order-1')).rejects.toThrow(/has no warehouse/);
    expect(order().status).toBe('approved');
    expect(level().reservedQuantity).toBe(0);
    expect(reservations()).toHaveLength(0);
  });

  it('refuses a start when the recipe changed between preparing and committing the hold', async () => {
    // The prepared list comes from an outside read (stock level ids cannot be
    // resolved transactionally), so the BOM could have been revised in between.
    mockStore.forceRetry = true;
    mockStore.betweenAttempts = () => {
      mockStore.data[COLLECTIONS.BOMS]!['bom-1'] = {
        ...mockStore.data[COLLECTIONS.BOMS]!['bom-1'],
        items: [{ productId: 'prod-rm', productCode: 'RM', productName: 'Raw', quantity: 5, unit: 'pcs', unitCost: 5 }],
      };
    };

    await expect(service.startProduction('order-1')).rejects.toThrow(/changed between preparing/);
    expect(level().reservedQuantity).toBe(0);
    expect(reservations()).toHaveLength(0);
  });

  // ── Drawing against the hold ──────────────────────────────────────────

  it('completion draws against the hold and releases exactly what it drew', async () => {
    await service.startProduction('order-1');
    expect(level().reservedQuantity).toBe(20);

    await service.completeProduction('order-1', 10, 'wh-1');

    // 10 units × 2 = 20 drawn, which is the whole hold: reserved goes to 0.
    expect(level().quantity).toBe(980);
    expect(level().reservedQuantity).toBe(0);
    expect(level().availableQuantity).toBe(980);
    expect(reservations()[0]).toMatchObject({
      reservedQuantity: 0, consumedQuantity: 20, releasedQuantity: 0, status: 'consumed',
    });
    expectAvailabilityIdentity();
    expectReservationInvariant();
  });

  it.each([
    [0.1, 3, 0.3],
    [0.3, 1, 0.1 + 0.2],
  ])('settles equivalent decimal stock and movement balances for %s per unit', async (perUnit, quantity, held) => {
    mockStore.data[COLLECTIONS.BOMS]!['bom-1']!.items = [
      { productId: 'prod-rm', productCode: 'RM', productName: 'Raw', quantity: perUnit, unit: 'pcs', unitCost: 5 },
    ];
    seedOrder('order-1', { quantity });
    await service.startProduction('order-1');
    Object.assign(reservations()[0]!, { originalQuantity: held, reservedQuantity: held });
    Object.assign(level(), { quantity: held, reservedQuantity: held, availableQuantity: 0 });

    await service.completeProduction('order-1', quantity, 'wh-1');

    expect(level()).toMatchObject({ quantity: 0, reservedQuantity: 0, availableQuantity: 0 });
    expect(reservations()[0]).toMatchObject({ reservedQuantity: 0, consumedQuantity: held, status: 'consumed' });
    expect(movements().find((movement) => movement.productId === 'prod-rm')?.quantity).toBe(-held);
    expectAvailabilityIdentity();
    expectReservationInvariant();
  });

  it('a partial completion leaves the REMAINDER held — no leak, no over-release', async () => {
    await service.startProduction('order-1');

    await service.completeProduction('order-1', 4, 'wh-1');

    // Drew 8 of the 20 held; 12 stay spoken for because the batch is not done.
    expect(level().quantity).toBe(992);
    expect(level().reservedQuantity).toBe(12);
    expect(level().availableQuantity).toBe(980);
    expect(reservations()[0]).toMatchObject({
      reservedQuantity: 12, consumedQuantity: 8, status: 'active',
    });
    expectAvailabilityIdentity();
    expectReservationInvariant();
  });

  it('two partial completions draw their own slices and converge on the whole hold', async () => {
    await service.startProduction('order-1');

    await service.completeProduction('order-1', 4, 'wh-1');
    await service.completeProduction('order-1', 6, 'wh-1');

    expect(order().status).toBe('completed');
    expect(level().quantity).toBe(980);
    expect(level().reservedQuantity).toBe(0);
    expect(reservations()[0]).toMatchObject({
      reservedQuantity: 0, consumedQuantity: 20, releasedQuantity: 0, status: 'consumed',
    });
    expectAvailabilityIdentity();
    expectReservationInvariant();
  });

  it('refuses a draw larger than the hold instead of eating the counter', async () => {
    await service.startProduction('order-1');
    // The hold is 20; a 20-unit draw needs 40. Blindly subtracting would consume
    // stock the counter says is spoken for.
    await expect(service.completeProduction('order-1', 20, 'wh-1')).rejects.toThrow();

    expect(level().reservedQuantity).toBe(20);
    expect(reservations()[0]).toMatchObject({ reservedQuantity: 20, consumedQuantity: 0 });
    expectAvailabilityIdentity();
  });

  // ── Releasing ─────────────────────────────────────────────────────────

  it('cancel returns the WHOLE hold to the pool', async () => {
    await service.startProduction('order-1');
    expect(level().reservedQuantity).toBe(20);

    await service.cancelProductionOrder('order-1');

    expect(order().status).toBe('cancelled');
    expect(level().quantity).toBe(1000);
    expect(level().reservedQuantity).toBe(0);
    expect(level().availableQuantity).toBe(1000);
    expect(reservations()[0]).toMatchObject({
      reservedQuantity: 0, releasedQuantity: 20, status: 'released', releaseReason: 'cancelled',
    });
    expectAvailabilityIdentity();
    expectReservationInvariant();
  });

  it('short-close returns only the ABANDONED remainder, because the consumed part left the warehouse', async () => {
    await service.startProduction('order-1');
    // Produce 4 of 10 with no scrap: 8 units of raw consumed, 12 held.
    await service.completeProduction('order-1', 4, 'wh-1');
    expect(level().reservedQuantity).toBe(12);

    await service.shortCloseProductionOrder('order-1', 'machine down');

    // The 6 unproduced units' worth of material (12) goes back. The 8 already
    // issued stays issued — releasing those too would credit stock that has
    // physically left.
    expect(order().status).toBe('completed');
    expect(order().shortClosed).toBe(true);
    expect(level().quantity).toBe(992);
    expect(level().reservedQuantity).toBe(0);
    expect(reservations()[0]).toMatchObject({
      reservedQuantity: 0, consumedQuantity: 8, releasedQuantity: 12, status: 'released',
    });
    expectAvailabilityIdentity();
    expectReservationInvariant();
  });

  it('completing into a DIFFERENT warehouse voids the old hold rather than stranding it', async () => {
    await service.startProduction('order-1');
    expect(level().reservedQuantity).toBe(20);

    // The operator redirected the batch to another warehouse. The hold is not
    // there, so it must be given back — and the draw must come from where the
    // operator actually is, not from the promise made about another warehouse.
    seedComponent(1000, 'wh-2');

    await service.completeProduction('order-1', 10, 'wh-2');

    expect(level().reservedQuantity).toBe(0);           // wh-1: hold voided
    expect(level().availableQuantity).toBe(1000);      // wh-1: untouched stock
    expect(reservations()[0]).toMatchObject({
      reservedQuantity: 0, releasedQuantity: 20, releaseReason: 'warehouse_changed',
    });
    // wh-2 actually paid for the batch.
    expect(mockStore.data[COLLECTIONS.STOCK_LEVELS]!['prod-rm_wh-2']!.quantity).toBe(980);
    expect(reservations()[0]!.consumedQuantity).toBe(0);
    expectAvailabilityIdentity();
    expectReservationInvariant();
  });

  // ── Idempotency ───────────────────────────────────────────────────────

  it('a repeated cancel releases nothing a second time', async () => {
    await service.startProduction('order-1');
    await service.cancelProductionOrder('order-1');

    const afterFirst = Number(level().availableQuantity);

    // The order is `cancelled`, so the second attempt is refused by the order
    // guard — which is the first half of the idempotency contract. The
    // reservation's own status gate is the second half, proved below.
    await expect(service.cancelProductionOrder('order-1')).rejects.toThrow(/Cannot cancel/);

    expect(Number(level().availableQuantity)).toBe(afterFirst);
    expect(reservations()[0]).toMatchObject({ releasedQuantity: 20 });
    expectAvailabilityIdentity();
  });

  it('a repeated start does not stack a second hold on top of the first', async () => {
    await service.startProduction('order-1');
    expect(level().reservedQuantity).toBe(20);

    // Force it back to `approved` to reach the reservation logic, standing in for
    // a retried request that had its order write rolled back.
    order().status = 'approved';

    await service.startProduction('order-1');

    expect(level().reservedQuantity).toBe(20);
    expect(reservations()).toHaveLength(1);
    expectAvailabilityIdentity();
    expectReservationInvariant();
  });

  it('refuses a terminal reservation that still holds its own material', async () => {
    await service.startProduction('order-1');
    expect(level().reservedQuantity).toBe(20);

    mockStore.data[COLLECTIONS.PRODUCTION_RESERVATIONS]![Object.keys(mockStore.data[COLLECTIONS.PRODUCTION_RESERVATIONS]!)[0]!] = {
      ...mockStore.data[COLLECTIONS.PRODUCTION_RESERVATIONS]![Object.keys(mockStore.data[COLLECTIONS.PRODUCTION_RESERVATIONS]!)[0]!],
      status: 'released',
      reservedQuantity: 20,
      releasedQuantity: 0,
    };

    await expect(service.cancelProductionOrder('order-1')).rejects.toThrow(/Reconcile reserved stock/);
    // Refused means untouched — still `processing` (it was started above), not
    // `cancelled`.
    expect(order().status).toBe('processing');
    expectAvailabilityIdentity();
  });

  it('holds nothing when another order owns the counter balance', async () => {
    // The safe counterpart to the test above: order-2 has no ledger entry, and
    // the 20 units in the counter belong to order-1. Order-2 must neither release
    // them nor fail on them.
    seedOrder('order-2', { status: 'processing' });
    await service.startProduction('order-1');
    expect(level().reservedQuantity).toBe(20);

    await service.cancelProductionOrder('order-2');

    expect(order('order-2').status).toBe('cancelled');
    // Order-1's hold is untouched.
    expect(level().reservedQuantity).toBe(20);
    expect(reservations()[0]).toMatchObject({ productionOrderId: 'order-1', reservedQuantity: 20 });
    expectAvailabilityIdentity();
    expectReservationInvariant();
  });

  it('holds nothing at all for an order that consumed before the hold existed', async () => {
    // An order started before this feature has no reservation. Completion must
    // still work — the availability check remains the gate, which is why it was
    // kept rather than replaced by the hold.
    seedOrder('order-1', { status: 'processing', producedQuantity: 0 });

    await service.completeProduction('order-1', 10, 'wh-1');

    expect(level().quantity).toBe(980);
    expect(level().reservedQuantity).toBe(0);
    expect(reservations()).toHaveLength(0);
    expectAvailabilityIdentity();
  });

  it('consumes only its own slice when multiple orders share one stock level', async () => {
    seedOrder('order-2', { quantity: 5 });
    await service.startProduction('order-1');
    await service.startProduction('order-2');
    const other = { ...reservations().find((r) => r.productionOrderId === 'order-2')! };

    await service.completeProduction('order-1', 4, 'wh-1');
    expect(level().reservedQuantity).toBe(22);
    expect(reservations().find((r) => r.productionOrderId === 'order-1')).toMatchObject({
      reservedQuantity: 12, consumedQuantity: 8, status: 'active',
    });
    expect(reservations().find((r) => r.productionOrderId === 'order-2')).toEqual(other);
    expectReservationInvariant();

    await service.completeProduction('order-1', 6, 'wh-1');
    expect(level().reservedQuantity).toBe(10);
    expect(reservations().find((r) => r.productionOrderId === 'order-1')).toMatchObject({
      reservedQuantity: 0, consumedQuantity: 20, status: 'consumed',
    });
    expect(reservations().find((r) => r.productionOrderId === 'order-2')).toEqual(other);
    expectAvailabilityIdentity();
    expectReservationInvariant();
  });

  it('cancels only its own hold and marks it released while another hold remains', async () => {
    seedOrder('order-2', { quantity: 5 });
    await service.startProduction('order-1');
    await service.startProduction('order-2');
    const other = { ...reservations().find((r) => r.productionOrderId === 'order-2')! };

    await service.cancelProductionOrder('order-1');
    expect(level().reservedQuantity).toBe(10);
    expect(reservations().find((r) => r.productionOrderId === 'order-1')).toMatchObject({
      reservedQuantity: 0, releasedQuantity: 20, status: 'released',
    });
    expect(reservations().find((r) => r.productionOrderId === 'order-2')).toEqual(other);
    expectAvailabilityIdentity();
    expectReservationInvariant();
  });

  it('short-closes only its own remainder when another order holds the same material', async () => {
    seedOrder('order-2', { quantity: 5 });
    await service.startProduction('order-1');
    await service.startProduction('order-2');
    const other = { ...reservations().find((r) => r.productionOrderId === 'order-2')! };
    await service.completeProduction('order-1', 4, 'wh-1');

    await service.shortCloseProductionOrder('order-1', 'machine down');
    expect(level().reservedQuantity).toBe(10);
    expect(reservations().find((r) => r.productionOrderId === 'order-1')).toMatchObject({
      reservedQuantity: 0, consumedQuantity: 8, releasedQuantity: 12, status: 'released',
    });
    expect(reservations().find((r) => r.productionOrderId === 'order-2')).toEqual(other);
    expectReservationInvariant();
  });

  it('refuses a draw exceeding its own hold even when the shared counter covers it', async () => {
    seedOrder('order-2', { quantity: 5 });
    await service.startProduction('order-1');
    await service.startProduction('order-2');
    const own = reservations().find((r) => r.productionOrderId === 'order-1')!;
    own.originalQuantity = 10;
    own.reservedQuantity = 10;
    level().reservedQuantity = 20;
    level().availableQuantity = 980;
    const before = JSON.stringify([level(), order(), reservations(), movements(), mockStore.data[COLLECTIONS.AUDIT_LOGS]]);

    await expect(service.completeProduction('order-1', 6, 'wh-1')).rejects.toThrow(/only 10 is held/);
    expect(JSON.stringify([level(), order(), reservations(), movements(), mockStore.data[COLLECTIONS.AUDIT_LOGS]])).toBe(before);
  });

  it('refuses a reservation belonging to another order before writing', async () => {
    seedOrder('order-2');
    await service.startProduction('order-2');
    const line = ProductionReservationService.preparedLine('order-1', 'prod-rm_wh-1', 'prod-rm', 'Raw', 20);
    const states = new Map([['prod-rm', {
      reservation: reservations()[0] as unknown as ProductionReservation,
      stock: level(),
    }]]);
    const update = vi.fn();
    const ctx = { userId: 'user-1', update, docRef: vi.fn() } as unknown as TransactionContext;

    expect(() => ProductionReservationService.getInstance().consume(ctx, [line], states, () => 2)).toThrow(/ownership mismatch/);
    expect(update).not.toHaveBeenCalled();
  });

  it('treats a terminal reservation as empty even when another order still holds stock', async () => {
    seedOrder('order-2', { quantity: 5 });
    await service.startProduction('order-1');
    await service.startProduction('order-2');
    const own = reservations().find((r) => r.productionOrderId === 'order-1')!;
    Object.assign(own, { status: 'released', reservedQuantity: 0, releasedQuantity: 20 });
    level().reservedQuantity = 10;
    level().availableQuantity = 990;
    const line = ProductionReservationService.preparedLine('order-1', 'prod-rm_wh-1', 'prod-rm', 'Raw', 20);

    expect(ProductionReservationService.ownedReservedQuantity({
      reservation: own as unknown as ProductionReservation, stock: level(),
    }, line)).toBe(0);
  });

  it('does not infer ownership from a shared counter when its reservation is missing', () => {
    const line = ProductionReservationService.preparedLine('order-1', 'prod-rm_wh-1', 'prod-rm', 'Raw', 20);
    expect(ProductionReservationService.ownedReservedQuantity({ stock: { reservedQuantity: 10 } }, line)).toBe(0);
  });

  it('rejects an active hold larger than the backing shared counter', async () => {
    await service.startProduction('order-1');
    level().reservedQuantity = 19;
    level().availableQuantity = 981;
    const before = JSON.stringify([level(), order(), reservations(), movements(), mockStore.data[COLLECTIONS.AUDIT_LOGS]]);

    await expect(service.completeProduction('order-1', 4, 'wh-1')).rejects.toThrow(/Reconcile reserved stock/);
    expect(JSON.stringify([level(), order(), reservations(), movements(), mockStore.data[COLLECTIONS.AUDIT_LOGS]])).toBe(before);
  });
});

function decimalHold(original = 0.3, reserved = original, consumed = 0, released = 0) {
  const line = ProductionReservationService.preparedLine('decimal-order', 'raw_wh-1', 'raw', 'Raw', original);
  const reservation = {
    id: line.reservationId, productionOrderId: line.productionOrderId, productionOrderNumber: 'DECIMAL',
    productId: line.productId, warehouseId: 'wh-1', stockLevelId: line.stockLevelId,
    originalQuantity: original, reservedQuantity: reserved, consumedQuantity: consumed,
    releasedQuantity: released, status: reserved > 0 ? 'active' : 'consumed',
  } as ProductionReservation;
  const stock = { reservedQuantity: reserved, quantity: 10, availableQuantity: 10 - reserved };
  const states = new Map([[line.productId, { reservation, stock }]]);
  const update = vi.fn();
  const ctx = { userId: 'user-1', update, docRef: vi.fn() } as unknown as TransactionContext;
  return { line, reservation, stock, states, update, ctx };
}

describe('production reservation decimal precision', () => {
  it('clamps 0.1 + 0.2 to the actual 0.3 hold without over-consuming it', () => {
    const { line, states, ctx, update } = decimalHold();
    const covered = ProductionReservationService.getInstance().consume(ctx, [line], states, () => 0.1 + 0.2);
    expect(covered.get('raw')).toBe(0.3);
    expect(update.mock.lastCall?.[1]).toMatchObject({ reservedQuantity: 0, consumedQuantity: 0.3, status: 'consumed' });
  });

  it('does not leave a floating-point-only remainder active', () => {
    const { line, states, ctx, update } = decimalHold(0.1 + 0.2);
    ProductionReservationService.getInstance().consume(ctx, [line], states, () => 0.3);
    expect(update.mock.lastCall?.[1]).toMatchObject({ reservedQuantity: 0, consumedQuantity: 0.1 + 0.2, status: 'consumed' });
  });

  it('settles the final decimal slice to the original balance after partial consumption', () => {
    const { line, states, ctx, update } = decimalHold(0.3, 0.3 - 0.2, 0.2);
    ProductionReservationService.getInstance().consume(ctx, [line], states, () => 0.1);
    expect(update.mock.lastCall?.[1]).toMatchObject({ reservedQuantity: 0, consumedQuantity: 0.3, status: 'consumed' });
  });

  it.each([0.300000000001, 0.300000000000001, 0.3000000005])('rejects the real overdraw %s instead of using a fixed epsilon', (draw) => {
    const { line, states, ctx, update } = decimalHold();
    expect(() => ProductionReservationService.getInstance().consume(ctx, [line], states, () => draw)).toThrow(/only 0.3 is held/);
    expect(update).not.toHaveBeenCalled();
  });

  it('does not turn a genuine small remainder into a final consumption', () => {
    const { line, states, ctx, update } = decimalHold();
    ProductionReservationService.getInstance().consume(ctx, [line], states, () => 0.299999999999);
    expect(update.mock.lastCall?.[1]?.status).toBe('active');
    expect(update.mock.lastCall?.[1]?.reservedQuantity).toBeGreaterThan(0);
  });

  it('does not infer ownership from another order\'s shared counter after its own hold is exhausted', () => {
    const { line, states, ctx, update, stock } = decimalHold(0.3, 0, 0.3);
    stock.reservedQuantity = 7;
    const covered = ProductionReservationService.getInstance().consume(ctx, [line], states, () => 1e-18);
    expect(covered.get('raw')).toBe(0);
    expect(update).not.toHaveBeenCalled();
  });

  it('preserves sub-unit precision while rejecting a real 1e-18 overdraw', () => {
    const { line, states, ctx, update } = decimalHold(1e-12);
    expect(() => ProductionReservationService.getInstance().consume(ctx, [line], states, () => 1.000001e-12)).toThrow();
    expect(update).not.toHaveBeenCalled();
    ProductionReservationService.getInstance().consume(ctx, [line], states, () => 1e-12);
    expect(update.mock.lastCall?.[1]?.consumedQuantity).toBe(1e-12);
  });

  it('settles a final decimal release without crediting more than the original balance', () => {
    const { line, states, ctx, update } = decimalHold(0.3, 0.1, 0, 0.2);
    ProductionReservationService.getInstance().release(ctx, [line], states, () => Number.POSITIVE_INFINITY, 'cancelled');
    expect(update.mock.lastCall?.[1]).toMatchObject({ reservedQuantity: 0, releasedQuantity: 0.3, status: 'released' });
  });

  it('settles repeated decimal slices without leaving a phantom hold', () => {
    const { line, states, ctx, update, reservation, stock } = decimalHold(0.7);
    for (let i = 0; i < 7; i++) {
      const covered = ProductionReservationService.getInstance().consume(ctx, [line], states, () => 0.1);
      Object.assign(reservation, update.mock.lastCall?.[1]);
      stock.reservedQuantity = Math.max(0, stock.reservedQuantity - covered.get('raw')!);
    }
    expect(reservation).toMatchObject({ reservedQuantity: 0, consumedQuantity: 0.7, status: 'consumed' });
  });
});
