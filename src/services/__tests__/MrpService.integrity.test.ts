/**
 * M5 / M6 / M7 / M8 / L8 — MRP demand coverage, planned-order integrity,
 * atomic conversion, dashboard counting and attribution.
 *
 * M5  demand must include `approved` and `partially_completed` production
 *     orders, and net only the REMAINING quantity (quantity − producedQuantity).
 * M6  approve/cancel read the planned order in-transaction, require the correct
 *     source status, and block self-approval.
 * M7  convertToRequisition creates the requisition and flips the planned order
 *     in ONE transaction, with an in-transaction status re-read so a double
 *     click cannot produce two requisitions.
 * M8  getDashboardSummary's totalRuns is an aggregate count.
 * L8  the service no longer stamps `createdBy: ''` — attribution belongs to
 *     TransactionContext.stampMeta.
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
  permissions: ['production:write', 'procurement:write', 'procurement:approve'] as any,
}));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockResolvedValue(mockAuthCtx),
    requireAnyPermission: vi.fn().mockResolvedValue(mockAuthCtx),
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
      const raw = (qObj.raw as unknown[]) ?? [];
      const take = raw.find((c): c is { __limit: number } => !!c && typeof (c as { __limit?: unknown }).__limit === 'number')?.__limit;
      const colData = mockStore.data[colName];
      if (!colData) return { docs: [], size: 0 };
      let entries = Object.entries(colData);
      if (cs.length) entries = entries.filter(([, d]) => matches(d as Record<string, unknown>, cs));
      if (typeof take === 'number') entries = entries.slice(0, take);
      return {
        docs: entries.map(([id, d]) => ({ id, data: () => { const { id: _i, ...rest } = d; return rest; } })),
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
    getCountFromServer: vi.fn(async (q: unknown) => {
      const qObj = q as Record<string, unknown>;
      const colName = (qObj.col as string) || (qObj.collectionName as string);
      const cs = (qObj.constraints as { field: string; op: string; value: unknown }[]) ?? [];
      const colData = mockStore.data[colName];
      let size = 0;
      if (colData) size = Object.values(colData).filter((d) => matches(d as Record<string, unknown>, cs)).length;
      return { data: () => ({ count: size }) };
    }),
    query: vi.fn((colRef: { id: string }, ...cs: unknown[]) => {
      const parsed: { field: string; op: string; value: unknown }[] = [];
      for (const c of cs) if (c && typeof c === 'object' && 'field' in (c as object) && 'op' in (c as object)) parsed.push(c as { field: string; op: string; value: unknown });
      return { col: colRef.id, collectionName: colRef.id, constraints: parsed, raw: cs };
    }),
    where: vi.fn((f: string, o: string, v: unknown) => ({ field: f, op: o, value: v })),
    // The limit is captured so `getDocs` honours it: an aggregate count and a
    // 1-item query are only distinguishable when the limit is actually applied.
    orderBy: vi.fn(() => ({})), limit: vi.fn((n: number) => ({ __limit: n })), startAfter: vi.fn(() => ({})),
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
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => { ops.push(() => { if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {}; mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp }; }); },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => { ops.push(() => { if (mockStore.data[ref.col]?.[ref.id]) { mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp }; } }); },
        delete: (ref: { col: string; id: string }) => { ops.push(() => { delete mockStore.data[ref.col]?.[ref.id]; }); },
        commit: async () => { ops.forEach((op) => op()); },
      };
    }),
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

vi.mock('../SalesService', () => ({
  salesService: { getOrdersByStatus: vi.fn().mockResolvedValue([]) },
}));

vi.mock('../ForecastService', () => ({
  forecastService: { listActive: vi.fn().mockResolvedValue([]) },
}));

vi.mock('../NotificationFanout', () => ({
  notifyUsers: vi.fn().mockResolvedValue(undefined),
}));

// The release path resolves the production warehouse: the planned order's own
// scope, else the configured default.
vi.mock('../SettingsService', () => ({
  settingsService: { getGeneralSettings: vi.fn(async () => ({ defaultWarehouseId: 'wh-default' })) },
}));

let prCounter = 0;
vi.mock('../DocumentNumberService', () => ({
  documentNumberService: {
    next: vi.fn(async (prefix: string) => `${prefix}-${String(++prCounter).padStart(4, '0')}`),
  },
}));

const { MrpService } = await import('../MrpService');
const { documentNumberService } = await import('../DocumentNumberService');
const { AuthorizationService } = await import('../AuthorizationService');

const mockProductionService = {
  getOrdersByStatus: vi.fn(),
  getBomsByProduct: vi.fn(),
};

const mockInventoryService = { getStockLevelsByProduct: vi.fn() };

function makeBom(productId: string, items: Array<Record<string, unknown>>) {
  return { id: `bom-${productId}`, productId, status: 'active', items } as never;
}

function makeStockLevel(productId: string, availableQuantity: number) {
  return { id: `sl-${productId}`, productId, warehouseId: 'wh-1', availableQuantity, reservedQuantity: 0 };
}

function seedPlannedOrder(id: string, overrides: Record<string, unknown> = {}) {
  const col = COLLECTIONS.MRP_PLANNED_ORDERS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col]![id] = {
    id, orderNumber: 'PO-001', productId: 'p', productCode: 'C', productName: 'N',
    quantity: 10, unit: 'kg', unitCost: 5, totalCost: 50, leadTimeDays: 14,
    requiredByDate: mockTimestamp, suggestedOrderDate: mockTimestamp,
    status: 'pending', sourceOrderIds: [], mrpRunId: 'run-1',
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
    ...overrides,
  };
}

function plannedOrder(id: string) {
  return mockStore.data[COLLECTIONS.MRP_PLANNED_ORDERS]![id] as Record<string, unknown>;
}

function requisitions() {
  return Object.values(mockStore.data[COLLECTIONS.PURCHASE_REQUISITIONS] ?? {}) as Record<string, unknown>[];
}

function makeProcurement(overrides: Record<string, unknown> = {}) {
  return {
    createRequisitionInTxn: vi.fn(async (_ctx: any, data: any, prNumber: string) => {
      const id = `pr-${++prCounter}`;
      const col = COLLECTIONS.PURCHASE_REQUISITIONS;
      if (!mockStore.data[col]) mockStore.data[col] = {};
      mockStore.data[col]![id] = { id, ...data, prNumber, status: 'draft', createdAt: mockTimestamp, updatedAt: mockTimestamp };
      return { id, prNumber };
    }),
    ...overrides,
  } as never;
}

describe('MRP integrity', () => {
  let service: InstanceType<typeof MrpService>;

  beforeEach(() => {
    mockStore.data = {};
    // A2-iii′: the explosion resolves each component's STOCK unit from its
    // product master before netting, so fixtures whose BOMs consume `rm-1`
    // must seed a master for it (stocked in 'kg', matching the BOM lines).
    mockStore.data[COLLECTIONS.PRODUCTS] = {
      'rm-1': { id: 'rm-1', code: 'RM', name: 'Raw', unit: 'kg', isActive: true },
    };
    mockStore.docCounter = 0;
    prCounter = 0;
    vi.clearAllMocks();
    mockProductionService.getOrdersByStatus.mockResolvedValue([]);
    mockProductionService.getBomsByProduct.mockResolvedValue([]);
    mockInventoryService.getStockLevelsByProduct.mockResolvedValue([]);
    service = new MrpService();
  });

  // ── M5 ───────────────────────────────────────────────────────────────────
  describe('M5 demand covers every open order status and nets the remainder', () => {
    function setOrders(byStatus: Record<string, unknown[]>) {
      mockProductionService.getOrdersByStatus.mockImplementation(async (status: string) => byStatus[status] ?? []);
      mockProductionService.getBomsByProduct.mockResolvedValue([
        makeBom('fg-1', [{ productId: 'rm-1', productCode: 'RM', productName: 'Raw', quantity: 1, unit: 'kg', unitCost: 1, wastePercentage: 0 }]),
      ]);
      mockInventoryService.getStockLevelsByProduct.mockResolvedValue([makeStockLevel('rm-1', 0)]);
    }

    const order = (id: string, status: string, quantity: number, producedQuantity = 0) => ({
      id, orderNumber: `PO-${id}`, productId: 'fg-1', quantity, producedQuantity, status,
    });

    it.each(['pending', 'approved', 'processing', 'partially_completed'])(
      'includes %s orders in the demand',
      async (status) => {
        setOrders({ [status]: [order('o1', status, 10)] });
        const run = await service.runMrp(mockProductionService as never, mockInventoryService as never);
        expect(run.productionOrdersProcessed).toBe(1);
        expect(run.summary.totalGrossRequirements).toBe(10);
      },
    );

    it('nets only the remaining quantity of a partially completed order', async () => {
      setOrders({ partially_completed: [order('o1', 'partially_completed', 10, 6)] });
      const run = await service.runMrp(mockProductionService as never, mockInventoryService as never);
      // 10 ordered − 6 already produced = 4 still to build, not 10.
      expect(run.summary.totalGrossRequirements).toBe(4);
    });

    it('nets a remaining quantity for an approved order that was partly issued', async () => {
      setOrders({ approved: [order('o1', 'approved', 8, 3)] });
      const run = await service.runMrp(mockProductionService as never, mockInventoryService as never);
      expect(run.summary.totalGrossRequirements).toBe(5);
    });

    it('contributes nothing for an order that is already produced in full', async () => {
      setOrders({ processing: [order('o1', 'processing', 10, 10)] });
      const run = await service.runMrp(mockProductionService as never, mockInventoryService as never);
      expect(run.productionOrdersProcessed).toBe(1);
      expect(run.summary.totalGrossRequirements).toBe(0);
      expect(run.componentsAnalyzed).toBe(0);
    });

    it('still excludes terminal orders', async () => {
      setOrders({ completed: [order('o1', 'completed', 10, 10)], cancelled: [order('o2', 'cancelled', 10, 0)] });
      const run = await service.runMrp(mockProductionService as never, mockInventoryService as never);
      expect(run.productionOrdersProcessed).toBe(0);
      expect(run.summary.totalGrossRequirements).toBe(0);
    });

    it('aggregates the remaining quantities of several open orders', async () => {
      setOrders({
        approved: [order('o1', 'approved', 10, 4)],
        processing: [order('o2', 'processing', 10)],
      });
      const run = await service.runMrp(mockProductionService as never, mockInventoryService as never);
      expect(run.productionOrdersProcessed).toBe(2);
      expect(run.summary.totalGrossRequirements).toBe(16);
    });
  });

  // ── M6 ───────────────────────────────────────────────────────────────────
  describe('M6 planned-order approval and cancellation integrity', () => {
    it('approves a pending planned order and records the approver', async () => {
      seedPlannedOrder('po-1');
      await service.approvePlannedOrder('po-1');
      const po = plannedOrder('po-1');
      expect(po.status).toBe('approved');
      expect(po.approvedBy).toBe('user-1');
      expect(po.approvedAt).toBeDefined();
    });

    it('rejects approval of a planned order that is not pending, committing nothing', async () => {
      for (const status of ['approved', 'converted_to_pr', 'cancelled']) {
        seedPlannedOrder('po-1', { status });
        await expect(service.approvePlannedOrder('po-1'))
          .rejects.toThrow(/Only pending planned orders can be approved/);
        expect(plannedOrder('po-1').status).toBe(status);
        expect(plannedOrder('po-1').approvedBy).toBeUndefined();
      }
    });

    it('rejects approval of a planned order that no longer exists', async () => {
      await expect(service.approvePlannedOrder('po-missing')).rejects.toThrow('Planned order not found');
    });

    it('blocks self-approval of a planned order from your own MRP run', async () => {
      seedPlannedOrder('po-1', { createdBy: 'user-1' });
      await expect(service.approvePlannedOrder('po-1'))
        .rejects.toThrow(/generated by your own MRP run/);
      expect(plannedOrder('po-1').status).toBe('pending');
    });

    it('allows approval when the plan was generated by someone else', async () => {
      seedPlannedOrder('po-1', { createdBy: 'planner-2' });
      await service.approvePlannedOrder('po-1');
      expect(plannedOrder('po-1').status).toBe('approved');
    });

    it('allows approval of a legacy planned order with no recorded author', async () => {
      seedPlannedOrder('po-1');
      await service.approvePlannedOrder('po-1');
      expect(plannedOrder('po-1').status).toBe('approved');
    });

    it('cancels a pending or approved planned order', async () => {
      seedPlannedOrder('po-1', { status: 'approved' });
      await service.cancelPlannedOrder('po-1');
      expect(plannedOrder('po-1').status).toBe('cancelled');
    });

    it('refuses to cancel a planned order already converted to a requisition', async () => {
      seedPlannedOrder('po-1', { status: 'converted_to_pr', purchaseRequisitionId: 'pr-9' });
      await expect(service.cancelPlannedOrder('po-1'))
        .rejects.toThrow(/Only pending or approved planned orders can be cancelled/);
      expect(plannedOrder('po-1').status).toBe('converted_to_pr');
      expect(plannedOrder('po-1').purchaseRequisitionId).toBe('pr-9');
    });

    it('refuses to cancel a planned order that does not exist', async () => {
      await expect(service.cancelPlannedOrder('po-missing')).rejects.toThrow('Planned order not found');
    });
  });

  // ── M7 ───────────────────────────────────────────────────────────────────
  describe('M7 convertToRequisition is atomic and idempotent', () => {
    it('creates the requisition and flips the planned order, linking both ways', async () => {
      seedPlannedOrder('po-1');
      const procurement = makeProcurement();

      const result = await service.convertToRequisition('po-1', procurement);

      expect(requisitions()).toHaveLength(1);
      expect(requisitions()[0]!.prNumber).toBe(result.prNumber);
      expect(requisitions()[0]!.items).toHaveLength(1);

      const po = plannedOrder('po-1');
      expect(po.status).toBe('converted_to_pr');
      expect(po.purchaseRequisitionId).toBe(result.prId);
      expect(po.prNumber).toBe(result.prNumber);
    });

    it('reserves the requisition number before opening the transaction', async () => {
      seedPlannedOrder('po-1');
      await service.convertToRequisition('po-1', makeProcurement());
      const prCall = vi.mocked(documentNumberService.next).mock.calls.at(-1)!;
      expect(prCall[0]).toBe('PR');
    });

    it('creates no second requisition when the same conversion runs again', async () => {
      seedPlannedOrder('po-1');
      const procurement = makeProcurement();

      const first = await service.convertToRequisition('po-1', procurement);
      await expect(service.convertToRequisition('po-1', procurement))
        .rejects.toThrow('Only pending or approved planned orders can be converted');

      expect(requisitions()).toHaveLength(1);
      expect(requisitions()[0]!.prNumber).toBe(first.prNumber);
      expect(procurement.createRequisitionInTxn).toHaveBeenCalledTimes(1);
    });

    it('re-reads the planned order inside the transaction, so a concurrent cancel wins', async () => {
      seedPlannedOrder('po-1');
      const procurement = makeProcurement();
      // The pre-transaction read sees `pending` (that is what lets the call get
      // this far), then the order is cancelled by someone else before the
      // transaction's own read — the exact double-click/concurrent-cancel race.
      const firestore = await import('firebase/firestore');
      const baseImpl = vi.mocked(firestore.runTransaction).getMockImplementation()!;
      vi.mocked(firestore.runTransaction).mockImplementationOnce((async (db: unknown, cb: any) =>
        baseImpl(db, async (txn: any) => {
          const realGet = txn.get;
          txn.get = async (ref: { col: string; id: string }) => {
            const snap = await realGet.call(txn, ref);
            if (ref.col === COLLECTIONS.MRP_PLANNED_ORDERS && ref.id === 'po-1') {
              return { id: ref.id, exists: () => true, data: () => ({ ...(snap.data() as object), status: 'cancelled' }) };
            }
            return snap;
          };
          return cb(txn);
        })) as never);

      await expect(service.convertToRequisition('po-1', procurement))
        .rejects.toThrow('Only pending or approved planned orders can be converted');

      expect(procurement.createRequisitionInTxn).not.toHaveBeenCalled();
      expect(requisitions()).toHaveLength(0);
    });

    it('rejects a planned order that is not pending or approved before any write', async () => {
      seedPlannedOrder('po-1', { status: 'cancelled' });
      const procurement = makeProcurement();
      await expect(service.convertToRequisition('po-1', procurement))
        .rejects.toThrow('Only pending or approved planned orders can be converted');
      expect(procurement.createRequisitionInTxn).not.toHaveBeenCalled();
      expect(requisitions()).toHaveLength(0);
    });

    it('rejects a missing planned order before any write', async () => {
      const procurement = makeProcurement();
      await expect(service.convertToRequisition('po-missing', procurement))
        .rejects.toThrow('Planned order not found');
      expect(procurement.createRequisitionInTxn).not.toHaveBeenCalled();
    });

    it('does not create a requisition when the transaction aborts', async () => {
      seedPlannedOrder('po-1');
      const procurement = makeProcurement({
        createRequisitionInTxn: vi.fn(async () => { throw new Error('line validation failed'); }),
      });
      await expect(service.convertToRequisition('po-1', procurement))
        .rejects.toThrow('line validation failed');
      expect(requisitions()).toHaveLength(0);
      expect(plannedOrder('po-1').status).toBe('pending');
    });

    it('requires the procurement permission', async () => {
      seedPlannedOrder('po-1');
      vi.mocked(AuthorizationService.requirePermission).mockRejectedValueOnce(new Error('PERMISSION_DENIED'));
      await expect(service.convertToRequisition('po-1', makeProcurement()))
        .rejects.toThrow('PERMISSION_DENIED');
    });
  });

  // ── Make-order release ────────────────────────────────────────────────────
  describe('releasing a manufacturing planned order as a production order', () => {
    function makeProduction(overrides: Record<string, unknown> = {}) {
      return {
        getEffectiveBom: vi.fn(async () => makeBom('p', [])),
        getBomsByProduct: vi.fn(async () => [makeBom('p', [])]),
        createProductionOrder: vi.fn(async (data: Record<string, unknown>) => ({
          id: 'prod-1',
          orderNumber: 'PO-0001',
          ...data,
        })),
        ...overrides,
      };
    }

    it('releases the planned quantity and links the planned order to the new order', async () => {
      seedPlannedOrder('po-1', { orderType: 'manufacturing', warehouseId: 'wh-1' });
      const production = makeProduction();

      const result = await service.releaseToProductionOrder('po-1', production as never);

      expect(result).toEqual({ plannedOrderId: 'po-1', productionOrderId: 'prod-1', orderNumber: 'PO-0001' });
      expect(production.createProductionOrder).toHaveBeenCalledWith(
        expect.objectContaining({
          productId: 'p',
          bomId: 'bom-p',
          quantity: 10,
          warehouseId: 'wh-1',
          notes: expect.stringContaining('PO-001'),
        }),
        { plannedOrderId: 'po-1' },
      );
    });

    it('falls back to the default warehouse for an unscoped run', async () => {
      seedPlannedOrder('po-1', { orderType: 'manufacturing' });
      const production = makeProduction();

      await service.releaseToProductionOrder('po-1', production as never);

      expect(production.createProductionOrder).toHaveBeenCalledWith(
        expect.objectContaining({ warehouseId: 'wh-default' }),
        expect.anything(),
      );
    });

    it('refuses a purchase planned order', async () => {
      seedPlannedOrder('po-1', { orderType: 'purchase' });
      await expect(service.releaseToProductionOrder('po-1', makeProduction() as never))
        .rejects.toThrow(/manufacturing planned order/);
    });

    it('refuses an already converted planned order', async () => {
      seedPlannedOrder('po-1', { orderType: 'manufacturing', status: 'converted_to_production' });
      const production = makeProduction();
      await expect(service.releaseToProductionOrder('po-1', production as never))
        .rejects.toThrow(/Only pending or approved/);
      expect(production.createProductionOrder).not.toHaveBeenCalled();
    });

    it('refuses when no effective BOM exists, before creating anything', async () => {
      seedPlannedOrder('po-1', { orderType: 'manufacturing' });
      const production = makeProduction({
        getEffectiveBom: vi.fn(async () => null),
        getBomsByProduct: vi.fn(async () => []),
      });
      await expect(service.releaseToProductionOrder('po-1', production as never))
        .rejects.toThrow(/قائمة مواد نشطة/);
      expect(production.createProductionOrder).not.toHaveBeenCalled();
    });
  });

  // ── M8 ───────────────────────────────────────────────────────────────────
  describe('M8 dashboard totalRuns is an aggregate count', () => {
    it('counts every run, not just the single most recent one', async () => {
      const runCol = COLLECTIONS.MRP_RUNS;
      if (!mockStore.data[runCol]) mockStore.data[runCol] = {};
      for (let i = 1; i <= 7; i++) {
        mockStore.data[runCol]![`run-${i}`] = {
          id: `run-${i}`, runNumber: `MRP-${i}`, status: 'completed', lowStockItems: i,
          startedAt: mockTimestamp, createdAt: mockTimestamp,
        };
      }

      const summary = await service.getDashboardSummary();
      expect(summary.totalRuns).toBe(7);
      expect(summary.lowStockItems).toBeGreaterThan(0);
    });

    it('still reports the most recent run figures and pending exposure', async () => {
      const runCol = COLLECTIONS.MRP_RUNS;
      if (!mockStore.data[runCol]) mockStore.data[runCol] = {};
      mockStore.data[runCol]!['run-1'] = {
        id: 'run-1', runNumber: 'MRP-001', status: 'completed', lowStockItems: 3,
        startedAt: mockTimestamp, createdAt: mockTimestamp,
      };
      const poCol = COLLECTIONS.MRP_PLANNED_ORDERS;
      if (!mockStore.data[poCol]) mockStore.data[poCol] = {};
      mockStore.data[poCol]!['po-1'] = { id: 'po-1', status: 'pending', totalCost: 250, mrpRunId: 'run-1', createdAt: mockTimestamp };

      const summary = await service.getDashboardSummary();
      expect(summary.totalRuns).toBe(1);
      expect(summary.pendingPlannedOrders).toBe(1);
      expect(summary.totalShortageCost).toBe(250);
      expect(summary.lowStockItems).toBe(3);
      expect(summary.lastRunAt).toBeDefined();
    });

    it('reports zero runs for an empty installation', async () => {
      const summary = await service.getDashboardSummary();
      expect(summary.totalRuns).toBe(0);
      expect(summary.pendingPlannedOrders).toBe(0);
      expect(summary.totalShortageCost).toBe(0);
    });
  });

  // ── L8 ───────────────────────────────────────────────────────────────────
  describe('L8 attribution is left to the transaction context', () => {
    it('never stamps an empty createdBy on runs, results or planned orders', async () => {
      mockProductionService.getOrdersByStatus.mockImplementation(async (status: string) =>
        status === 'approved' ? [{ id: 'o1', orderNumber: 'PO-o1', productId: 'fg-1', quantity: 5, producedQuantity: 0, status: 'approved' }] : []);
      mockProductionService.getBomsByProduct.mockResolvedValue([
        makeBom('fg-1', [{ productId: 'rm-1', productCode: 'RM', productName: 'Raw', quantity: 2, unit: 'kg', unitCost: 3, wastePercentage: 0 }]),
      ]);
      mockInventoryService.getStockLevelsByProduct.mockResolvedValue([makeStockLevel('rm-1', 0)]);

      await service.runMrp(mockProductionService as never, mockInventoryService as never);

      const runDocs = Object.values(mockStore.data[COLLECTIONS.MRP_RUNS] ?? {}) as Record<string, unknown>[];
      const resultDocs = Object.values(mockStore.data[COLLECTIONS.MRP_RESULTS] ?? {}) as Record<string, unknown>[];
      const plannedDocs = Object.values(mockStore.data[COLLECTIONS.MRP_PLANNED_ORDERS] ?? {}) as Record<string, unknown>[];

      expect(runDocs.length).toBe(1);
      expect(resultDocs.length).toBe(1);
      expect(plannedDocs.length).toBe(1);
      for (const doc of [...runDocs, ...resultDocs, ...plannedDocs]) {
        expect(doc.createdBy).not.toBe('');
        expect(doc.createdBy).toBe('user-1');
      }
    });
  });
});
