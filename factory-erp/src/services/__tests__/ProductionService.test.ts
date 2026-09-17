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
  permissions: ['inventory:write', 'inventory:transfer', 'procurement:write', 'procurement:approve', 'production:write', 'production:approve', 'sales:write'] as any,
}));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockResolvedValue(mockAuthCtx),
    resolveAuthContext: vi.fn().mockResolvedValue(mockAuthCtx),
  },
}));

vi.mock('firebase/firestore', () => {
  let activeConstraints: { field: string; op: string; value: unknown }[] = [];
  let cursorStack: unknown[] = [];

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
      } else if (c.op === '>=') {
        const dv = docVal[c.field];
        if (typeof dv === 'number' && typeof c.value === 'number' && dv < c.value) return false;
        // WI-4: string prefix ranges (lexicographic, like Firestore).
        if (typeof dv === 'string' && typeof c.value === 'string' && dv < c.value) return false;
      } else if (c.op === '<=') {
        const dv = docVal[c.field];
        if (typeof dv === 'number' && typeof c.value === 'number' && dv > c.value) return false;
        if (typeof dv === 'string' && typeof c.value === 'string' && dv > c.value) return false;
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
        return { col: second };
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
      if (cursorStack.length > 0) {
        const cursorIdx = entries.findIndex(([, v]) => v === cursorStack[cursorStack.length - 1]);
        if (cursorIdx >= 0) entries = entries.slice(cursorIdx + 1);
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
      cursorStack = [];
      for (const c of constraints) {
        if (c && typeof c === 'object' && 'field' in (c as Record<string, unknown>) && 'op' in (c as Record<string, unknown>)) {
          parsedConstraints.push(c as { field: string; op: string; value: unknown });
        }
        if (c && typeof c === 'object' && '_cursor' in (c as Record<string, unknown>)) {
          cursorStack.push((c as Record<string, unknown>)._cursor);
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
      fromDate: vi.fn((date: Date) => ({ toDate: () => date, valueOf: () => date.getTime() })),
    },
    runTransaction: vi.fn(async (_db: unknown, callback: (txn: { get: Function; set: Function; update: Function; delete: Function }) => Promise<unknown>) => {
      const txn = {
        get: async (ref: { col: string; id: string }) => {
          const colData = mockStore.data[ref.col];
          const docData = colData?.[ref.id];
          if (!docData) return { id: ref.id, exists: () => false, data: () => undefined };
          return { id: ref.id, exists: () => true, data: () => ({ ...docData }) };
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
        delete: (ref: { col: string; id: string }) => {
          delete mockStore.data[ref.col]?.[ref.id];
        },
      };
      return callback(txn);
    }),
    serverTimestamp: vi.fn(() => mockTimestamp),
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
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

const { AuthorizationService } = await import('../AuthorizationService');
const { ProductionService } = await import('../ProductionService');
const { productionStageService, computeStageTimeVariance } = await import('../ProductionStageService');
const { routingService } = await import('../RoutingService');

function seedStockLevel(productId: string, warehouseId: string, quantity: number, opts?: { productName?: string; productCode?: string }) {
  const col = COLLECTIONS.STOCK_LEVELS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  const id = 'seed-' + (++mockStore.docCounter);
  mockStore.data[col][id] = {
    id,
    productId,
    warehouseId,
    productName: opts?.productName ?? 'Test Material',
    productCode: opts?.productCode ?? 'TM-001',
    quantity,
    reservedQuantity: 0,
    availableQuantity: quantity,
    minimumStockLevel: 5,
    createdAt: mockTimestamp,
    updatedAt: mockTimestamp,
  };
  return mockStore.data[col][id];
}

function getAuditLogs(): Record<string, unknown>[] {
  const col = mockStore.data[COLLECTIONS.AUDIT_LOGS];
  if (!col) return [];
  return Object.values(col);
}

describe('ProductionService', () => {
  let service: any;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    mockStore.calls = [];
    vi.clearAllMocks();
    service = new ProductionService();
  });

  describe('createBom', () => {
    it('should create a BOM in draft status with atomic audit', async () => {
      const bom = await service.createBom({
        productId: 'prod-finished',
        name: 'Widget Assembly',
        version: '1.0',
        items: [{
          productId: 'prod-raw-1',
          productName: 'Raw Material A',
          productCode: 'RMA-001',
          quantity: 2,
          unit: 'pcs',
          wastePercentage: 10,
        }],
      });

      expect(bom.status).toBe('draft');
      expect(bom.productId).toBe('prod-finished');

      const audits = getAuditLogs();
      expect(audits).toHaveLength(1);
      expect(audits[0]!.action).toBe('create');
    });
  });

  describe('createProductionOrder', () => {
    it('should create a production order in pending status with atomic audit', async () => {
      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: 'bom-1',
        quantity: 10,
        startDate: new Date('2026-06-22'),
        createdBy: 'user-1',
      });

      expect(order.status).toBe('pending');
      expect(order.orderNumber).toMatch(/^PO-/);
      expect(order.producedQuantity).toBe(0);

      const audits = getAuditLogs();
      expect(audits).toHaveLength(1);
      expect(audits[0]!.action).toBe('create');
    });

    it('should persist the optional warehouseId when provided', async () => {
      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: 'bom-1',
        quantity: 5,
        warehouseId: 'wh-1',
        createdBy: 'user-1',
      });

      expect(order.warehouseId).toBe('wh-1');
      const stored = Object.values(mockStore.data[COLLECTIONS.PRODUCTION_ORDERS] ?? {});
      const storedOrder = stored.find((d) => (d as Record<string, unknown>).warehouseId === 'wh-1');
      expect(storedOrder).toBeDefined();
      expect((storedOrder as Record<string, unknown>).status).toBe('pending');
    });

    it('should omit warehouseId when not provided (create flow unchanged)', async () => {
      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: 'bom-1',
        quantity: 5,
        createdBy: 'user-1',
      });

      expect(order.warehouseId).toBeUndefined();
    });
  });

  describe('approveProductionOrder', () => {
    it('should approve a pending production order with self-approval guard', async () => {
      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: 'bom-1',
        quantity: 10,
        createdBy: 'user-1',
      });

      const approverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
      vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approverCtx);
      vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(approverCtx);
      await service.approveProductionOrder(order.id);

      const updated = await service.productionOrders.getById(order.id);
      expect(updated!.status).toBe('approved');

      const audits = getAuditLogs();
      expect(audits.some((a) => a.action === 'APPROVED')).toBeTruthy();
    });

    it('should reject self-approval', async () => {
      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: 'bom-1',
        quantity: 10,
        createdBy: 'user-1',
      });

      await expect(service.approveProductionOrder(order.id))
        .rejects.toThrow('Cannot approve your own production order');
    });
  });

  describe('startProduction', () => {
    it('should start an approved production order', async () => {
      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: 'bom-1',
        quantity: 10,
        createdBy: 'user-1',
      });

      const approverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
      vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approverCtx);
      vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(approverCtx);
      await service.approveProductionOrder(order.id);

      await service.startProduction(order.id);
      const updated = await service.productionOrders.getById(order.id);
      expect(updated!.status).toBe('processing');

      const audits = getAuditLogs();
      expect(audits.some((a) => a.action === 'STARTED')).toBeTruthy();
    });
  });

  describe('completeProduction', () => {
    it('should complete production: consume materials, produce finished goods, create movements, atomic audit', async () => {
      const bom = await service.createBom({
        productId: 'prod-finished',
        name: 'Widget Assembly',
        version: '1.0',
        items: [{
          productId: 'prod-raw-1',
          productName: 'Raw Material A',
          productCode: 'RMA-001',
          quantity: 2,
          unit: 'pcs',
          wastePercentage: 0,
        }],
      });

      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: bom.id,
        quantity: 5,
        createdBy: 'user-1',
      });

      const approverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
      vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approverCtx);
      vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(approverCtx);
      await service.approveProductionOrder(order.id);
      await service.startProduction(order.id);

      seedStockLevel('prod-raw-1', 'wh-1', 50, { productName: 'Raw Material A', productCode: 'RMA-001' });

      await service.completeProduction(order.id, 5, 'wh-1');

      const updatedOrder = await service.productionOrders.getById(order.id);
      expect(updatedOrder!.status).toBe('completed');
      expect(updatedOrder!.producedQuantity).toBe(5);

      const levels = Object.values(mockStore.data[COLLECTIONS.STOCK_LEVELS] || {});
      const materialLevel = levels.find((l: any) => l.productId === 'prod-raw-1');
      expect(materialLevel).toBeDefined();
      expect((materialLevel as any).quantity).toBe(40);
      expect((materialLevel as any).availableQuantity).toBe(40);

      const finishedLevel = levels.find((l: any) => l.productId === 'prod-finished');
      expect(finishedLevel).toBeDefined();
      expect((finishedLevel as any).quantity).toBe(5);
      expect((finishedLevel as any).availableQuantity).toBe(5);

      const movements = Object.values(mockStore.data[COLLECTIONS.STOCK_MOVEMENTS] || {});
      expect(movements).toHaveLength(2);
      const outMov = movements.find((m: any) => m.movementType === 'out');
      expect(outMov).toBeDefined();
      expect((outMov as any).quantity).toBe(10);
      const inMov = movements.find((m: any) => m.movementType === 'in');
      expect(inMov).toBeDefined();
      expect((inMov as any).quantity).toBe(5);

      const audits = getAuditLogs();
      expect(audits.some((a) => a.action === 'PRODUCTION_COMPLETED')).toBeTruthy();
    });

    it('should reject if insufficient stock', async () => {
      const bom = await service.createBom({
        productId: 'prod-finished',
        name: 'Widget Assembly',
        version: '1.0',
        items: [{
          productId: 'prod-raw-1',
          productName: 'Raw Material A',
          productCode: 'RMA-001',
          quantity: 10,
          unit: 'pcs',
          wastePercentage: 0,
        }],
      });

      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: bom.id,
        quantity: 2,
        createdBy: 'user-1',
      });

      const approverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
      vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approverCtx);
      vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(approverCtx);
      await service.approveProductionOrder(order.id);
      await service.startProduction(order.id);

      seedStockLevel('prod-raw-1', 'wh-1', 5, { productName: 'Raw Material A', productCode: 'RMA-001' });

      await expect(service.completeProduction(order.id, 2, 'wh-1'))
        .rejects.toThrow(/Insufficient available stock/);
    });

    it('should complete with zero production cost: physical receipt YES, JE NO', async () => {
      // Seed accounting settings so the accounting block runs
      mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS] = {
        default: {
          id: 'default', currency: 'SAR', autoPostEnabled: true,
          fiscalYearStartMonth: 1, createdAt: mockTimestamp, updatedAt: mockTimestamp,
          defaultWorkInProgressAccountId: 'acc-wip',
          defaultFinishedGoodsAccountId: 'acc-fg',
        },
      };
      mockStore.data[COLLECTIONS.ACCOUNTS] = {
        'acc-wip': { id: 'acc-wip', code: '1145', name: 'WIP', isActive: true, deletedAt: null, createdAt: mockTimestamp, updatedAt: mockTimestamp },
        'acc-fg': { id: 'acc-fg', code: '1150', name: 'FG', isActive: true, deletedAt: null, createdAt: mockTimestamp, updatedAt: mockTimestamp },
      };

      // BOM with zero-cost item (unitCost=0, no product costPrice)
      const bom = await service.createBom({
        productId: 'prod-finished',
        name: 'Zero Cost Widget',
        version: '1.0',
        items: [{
          productId: 'prod-free',
          productName: 'Free Part',
          productCode: 'FP-001',
          quantity: 1,
          unit: 'pcs',
          unitCost: 0,
          wastePercentage: 0,
        }],
      });

      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: bom.id,
        quantity: 10,
        createdBy: 'user-1',
      });

      const approverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
      vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approverCtx);
      vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(approverCtx);
      await service.approveProductionOrder(order.id);
      await service.startProduction(order.id);

      // No routing → labor=0, overhead=0
      seedStockLevel('prod-free', 'wh-1', 100, { productName: 'Free Part', productCode: 'FP-001' });

      await service.completeProduction(order.id, 10, 'wh-1');

      // Physical completion: YES
      const updatedOrder = await service.productionOrders.getById(order.id);
      expect(updatedOrder!.status).toBe('completed');
      expect(updatedOrder!.producedQuantity).toBe(10);

      // FG stock increased
      const finishedLevel = Object.values(mockStore.data[COLLECTIONS.STOCK_LEVELS] || {})
        .find((l: any) => l.productId === 'prod-finished');
      expect(finishedLevel).toBeDefined();
      expect((finishedLevel as any).quantity).toBe(10);

      // Cost tracking: all zero
      expect(updatedOrder!.totalMaterialCost).toBe(0);
      expect(updatedOrder!.totalLaborCost).toBe(0);
      expect(updatedOrder!.totalOverheadCost).toBe(0);
      expect(updatedOrder!.totalProductionCost).toBe(0);
      expect(updatedOrder!.unitCost).toBe(0);

      // Accounting JE: NO completion entry
      expect(updatedOrder!.completionEntryId).toBeUndefined();
    });

    it('should store unitCost when production cost is non-zero', async () => {
      mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS] = {
        default: {
          id: 'default', currency: 'SAR', autoPostEnabled: true,
          fiscalYearStartMonth: 1, createdAt: mockTimestamp, updatedAt: mockTimestamp,
          defaultWorkInProgressAccountId: 'acc-wip',
          defaultFinishedGoodsAccountId: 'acc-fg',
          defaultInventoryAccountId: 'acc-inv',
        },
      };
      mockStore.data[COLLECTIONS.ACCOUNTS] = {
        'acc-wip': { id: 'acc-wip', code: '1145', name: 'WIP', isActive: true, allowPosting: true, isGroup: false, deletedAt: null, createdAt: mockTimestamp, updatedAt: mockTimestamp },
        'acc-fg': { id: 'acc-fg', code: '1150', name: 'FG', isActive: true, allowPosting: true, isGroup: false, deletedAt: null, createdAt: mockTimestamp, updatedAt: mockTimestamp },
        'acc-inv': { id: 'acc-inv', code: '1141', name: 'Inv', isActive: true, allowPosting: true, isGroup: false, deletedAt: null, createdAt: mockTimestamp, updatedAt: mockTimestamp },
      };
      mockStore.data[COLLECTIONS.FISCAL_PERIODS] = {
        'fp-2026': {
          id: 'fp-2026', periodNumber: 'FP-2026', name: 'FY 2026',
          startDate: { toDate: () => new Date('2026-01-01'), valueOf: () => new Date('2026-01-01').getTime() },
          endDate: { toDate: () => new Date('2026-12-31'), valueOf: () => new Date('2026-12-31').getTime() },
          granularity: 'yearly', status: 'open',
          createdAt: mockTimestamp, updatedAt: mockTimestamp,
        },
      };

      const bom = await service.createBom({
        productId: 'prod-finished',
        name: 'Costed Widget',
        version: '1.0',
        items: [{
          productId: 'prod-paid',
          productName: 'Paid Part',
          productCode: 'PP-001',
          quantity: 2,
          unit: 'pcs',
          unitCost: 25,
          wastePercentage: 0,
        }],
      });

      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: bom.id,
        quantity: 20,
        createdBy: 'user-1',
      });

      const approverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
      vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approverCtx);
      vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(approverCtx);
      await service.approveProductionOrder(order.id);
      await service.startProduction(order.id);

      seedStockLevel('prod-paid', 'wh-1', 100, { productName: 'Paid Part', productCode: 'PP-001' });

      await service.completeProduction(order.id, 20, 'wh-1');

      const updatedOrder = await service.productionOrders.getById(order.id);

      // material: 40 units × 25 = 1000
      expect(updatedOrder!.totalMaterialCost).toBe(1000);
      expect(updatedOrder!.totalLaborCost).toBe(0);
      expect(updatedOrder!.totalOverheadCost).toBe(0);
      expect(updatedOrder!.totalProductionCost).toBe(1000);
      expect(updatedOrder!.unitCost).toBe(50); // 1000 / 20

      // FG JE should be created (non-zero)
      expect(updatedOrder!.completionEntryId).toBeDefined();
    });
  });

  describe('activateBom', () => {
    it('should activate a draft BOM', async () => {
      const bom = await service.createBom({
        productId: 'prod-finished',
        name: 'Widget Assembly',
        version: '1.0',
        items: [],
      });

      await service.activateBom(bom.id);
      const updated = await service.boms.getById(bom.id);
      expect(updated!.status).toBe('active');

      const audits = getAuditLogs();
      expect(audits.some((a) => a.action === 'ACTIVATED')).toBeTruthy();
    });
  });

  describe('archiveBom', () => {
    it('should archive an active BOM', async () => {
      const bom = await service.createBom({
        productId: 'prod-finished',
        name: 'Widget Assembly',
        version: '1.0',
        items: [],
      });
      await service.activateBom(bom.id);

      await service.archiveBom(bom.id);
      const updated = await service.boms.getById(bom.id);
      expect(updated!.status).toBe('archived');

      const audits = getAuditLogs();
      expect(audits.some((a) => a.action === 'ARCHIVED')).toBeTruthy();
    });

    it('G07: should block archiving when open orders reference the BOM (nothing committed)', async () => {
      const bom = await service.createBom({
        productId: 'prod-finished',
        name: 'Widget Assembly',
        version: '1.0',
        items: [],
      });
      await service.activateBom(bom.id);

      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: bom.id,
        quantity: 10,
        createdBy: 'user-1',
      });

      await expect(service.archiveBom(bom.id)).rejects.toThrow(/Cannot archive BOM "Widget Assembly"/);
      await expect(service.archiveBom(bom.id)).rejects.toThrow(/1 open production order/);
      await expect(service.archiveBom(bom.id)).rejects.toThrow(order.orderNumber);

      // Nothing committed: BOM still active, no ARCHIVED audit, order untouched.
      const updated = await service.boms.getById(bom.id);
      expect(updated!.status).toBe('active');
      expect(getAuditLogs().some((a) => a.action === 'ARCHIVED')).toBe(false);
      const stillOpen = await service.productionOrders.getById(order.id);
      expect(stillOpen!.status).toBe('pending');
    });

    it('G07: should archive when only terminal (cancelled) orders reference the BOM', async () => {
      const bom = await service.createBom({
        productId: 'prod-finished',
        name: 'Widget Assembly',
        version: '1.0',
        items: [],
      });
      await service.activateBom(bom.id);

      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: bom.id,
        quantity: 10,
        createdBy: 'user-1',
      });
      await service.cancelProductionOrder(order.id);

      await service.archiveBom(bom.id);
      const updated = await service.boms.getById(bom.id);
      expect(updated!.status).toBe('archived');
    });
  });

  describe('cancelProductionOrder', () => {
    it('should cancel a pending production order', async () => {
      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: 'bom-1',
        quantity: 10,
        createdBy: 'user-1',
      });

      await service.cancelProductionOrder(order.id);
      const updated = await service.productionOrders.getById(order.id);
      expect(updated!.status).toBe('cancelled');

      const audits = getAuditLogs();
      expect(audits.some((a) => a.action === 'CANCELLED')).toBeTruthy();
    });
  });

  describe('production stage wiring', () => {
    async function seedActiveRouting() {
      const routing = await routingService.createRouting({
        productId: 'prod-finished',
        name: 'Widget Routing',
        version: '1.0',
        steps: [
          { stepNumber: 1, name: 'Cutting', workCenterId: 'wc-1', workCenterName: 'Cutting Dept', setupTimeMinutes: 5, runTimeMinutes: 2, quantityPerStep: 1 },
          { stepNumber: 2, name: 'Assembly', workCenterId: 'wc-2', workCenterName: 'Assembly Dept', setupTimeMinutes: 5, runTimeMinutes: 3, quantityPerStep: 1 },
        ],
      });
      await routingService.activateRouting(routing.id);
      return routing;
    }

    it('should create stages from the active routing when creating an order', async () => {
      const routing = await seedActiveRouting();

      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: 'bom-1',
        quantity: 10,
        createdBy: 'user-1',
      });

      expect(order.routingId).toBe(routing.id);

      const stages = await productionStageService.getStagesByOrder(order.id);
      expect(stages).toHaveLength(2);
      expect(stages[0]!.stepNumber).toBe(1);
      expect(stages[0]!.name).toBe('Cutting');
      expect(stages[0]!.status).toBe('pending');
      expect(stages[1]!.workCenterId).toBe('wc-2');
    });

    it('should start the first pending stage when production starts', async () => {
      await seedActiveRouting();

      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: 'bom-1',
        quantity: 10,
        createdBy: 'user-1',
      });

      const approverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
      vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approverCtx);
      vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(approverCtx);
      await service.approveProductionOrder(order.id);
      await service.startProduction(order.id);

      const stages = await productionStageService.getStagesByOrder(order.id);
      expect(stages[0]!.status).toBe('in_progress');
      expect(stages[1]!.status).toBe('pending');
    });

    it('should complete open stages when production completes', async () => {
      const bom = await service.createBom({
        productId: 'prod-finished',
        name: 'Widget Assembly',
        version: '1.0',
        items: [],
      });
      await seedActiveRouting();

      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: bom.id,
        quantity: 5,
        createdBy: 'user-1',
      });

      const approverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
      vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approverCtx);
      vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(approverCtx);
      await service.approveProductionOrder(order.id);
      await service.startProduction(order.id);

      seedStockLevel('prod-finished', 'wh-1', 5, { productName: 'Finished', productCode: 'FIN-001' });

      await service.completeProduction(order.id, 5, 'wh-1');

      const stages = await productionStageService.getStagesByOrder(order.id);
      expect(stages).toHaveLength(2);
      expect(stages.every((s) => s.status === 'completed')).toBe(true);
      expect(stages[0]!.quantityCompleted).toBe(5);
    });

    it('should skip open stages when the order is cancelled', async () => {
      await seedActiveRouting();

      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: 'bom-1',
        quantity: 10,
        createdBy: 'user-1',
      });

      await service.cancelProductionOrder(order.id);

      const stages = await productionStageService.getStagesByOrder(order.id);
      expect(stages).toHaveLength(2);
      expect(stages.every((s) => s.status === 'skipped')).toBe(true);
    });
  });

  describe('G08 planned-time snapshot', () => {
    async function seedRoutingAndOrder() {
      const routing = await routingService.createRouting({
        productId: 'prod-finished',
        name: 'Widget Routing',
        version: '1.0',
        steps: [
          { stepNumber: 1, name: 'Cutting', workCenterId: 'wc-1', workCenterName: 'Cutting Dept', setupTimeMinutes: 5, runTimeMinutes: 2, quantityPerStep: 1 },
          { stepNumber: 2, name: 'Assembly', workCenterId: 'wc-2', workCenterName: 'Assembly Dept', setupTimeMinutes: 5, runTimeMinutes: 3, quantityPerStep: 1 },
        ],
      });
      await routingService.activateRouting(routing.id);
      const order = await service.createProductionOrder({
        productId: 'prod-finished',
        bomId: 'bom-1',
        quantity: 10,
        createdBy: 'user-1',
      });
      return { routing, order };
    }

    it('should snapshot planned setup/run minutes onto stages at creation', async () => {
      const { order } = await seedRoutingAndOrder();

      const stages = await productionStageService.getStagesByOrder(order.id);
      expect(stages).toHaveLength(2);
      expect(stages[0]).toMatchObject({ plannedSetupTimeMinutes: 5, plannedRunTimeMinutes: 2 });
      expect(stages[1]).toMatchObject({ plannedSetupTimeMinutes: 5, plannedRunTimeMinutes: 3 });
    });

    it('should leave existing stages unchanged when the routing is edited after start', async () => {
      const { routing, order } = await seedRoutingAndOrder();

      const approverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
      vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(approverCtx);
      vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(approverCtx);
      await service.approveProductionOrder(order.id);
      await service.startProduction(order.id);

      await routingService.updateRouting(routing.id, {
        steps: [
          { stepNumber: 1, name: 'Cutting', workCenterId: 'wc-1', setupTimeMinutes: 99, runTimeMinutes: 99, quantityPerStep: 1 },
          { stepNumber: 2, name: 'Assembly', workCenterId: 'wc-2', setupTimeMinutes: 99, runTimeMinutes: 99, quantityPerStep: 1 },
        ],
      });

      const stages = await productionStageService.getStagesByOrder(order.id);
      expect(stages[0]).toMatchObject({ plannedSetupTimeMinutes: 5, plannedRunTimeMinutes: 2 });
      expect(stages[1]).toMatchObject({ plannedSetupTimeMinutes: 5, plannedRunTimeMinutes: 3 });
      const updatedRouting = await routingService.getById(routing.id);
      expect(updatedRouting!.steps[0]).toMatchObject({ setupTimeMinutes: 99, runTimeMinutes: 99 });
    });

    it('should compute variance as actual − planned, null when either side is missing', async () => {
      expect(computeStageTimeVariance({
        plannedSetupTimeMinutes: 5, plannedRunTimeMinutes: 10,
        actualSetupTimeMinutes: 7, actualRunTimeMinutes: 12,
      })).toBe(4); // (7+12) − (5+10)
      expect(computeStageTimeVariance({
        plannedSetupTimeMinutes: 5, plannedRunTimeMinutes: 10,
        actualSetupTimeMinutes: 3, actualRunTimeMinutes: 5,
      })).toBe(-7); // under planned
      expect(computeStageTimeVariance({
        plannedSetupTimeMinutes: 5, plannedRunTimeMinutes: 10,
        actualSetupTimeMinutes: 5, actualRunTimeMinutes: 10,
      })).toBe(0);
      // Pre-snapshot stage (no planned baseline) → null.
      expect(computeStageTimeVariance({ actualSetupTimeMinutes: 5, actualRunTimeMinutes: 10 })).toBeNull();
      // Actuals not yet recorded → null.
      expect(computeStageTimeVariance({ plannedSetupTimeMinutes: 5, plannedRunTimeMinutes: 10 })).toBeNull();
    });
  });

  describe('WI-4 prefix server search', () => {
    it('listBoms matches name prefixes (not infixes) without full reads', async () => {
      mockStore.data[COLLECTIONS.BOMS] = {
        b1: { id: 'b1', name: 'Chair BOM', status: 'active' },
        b2: { id: 'b2', name: 'Table BOM', status: 'active' },
      };
      const res = await service.listBoms({ search: 'Chair' });
      expect(res.data.map((b: { id: string }) => b.id)).toEqual(['b1']);
      expect(await service.listBoms({ search: 'hair' })).toMatchObject({ data: [] });
    });

    it('listBoms combines prefix with the status filter', async () => {
      mockStore.data[COLLECTIONS.BOMS] = {
        b1: { id: 'b1', name: 'Chair BOM', status: 'draft' },
        b2: { id: 'b2', name: 'Chair Special', status: 'active' },
      };
      const res = await service.listBoms({ search: 'Chair', status: 'active' });
      expect(res.data.map((b: { id: string }) => b.id)).toEqual(['b2']);
    });

    it('listProductionOrders matches orderNumber prefixes', async () => {
      mockStore.data[COLLECTIONS.PRODUCTION_ORDERS] = {
        o1: { id: 'o1', orderNumber: 'PO-0001', status: 'pending' },
        o2: { id: 'o2', orderNumber: 'PO-0002', status: 'pending' },
      };
      const res = await service.listProductionOrders({ search: 'PO-000' });
      expect(res.data).toHaveLength(2);
      const one = await service.listProductionOrders({ search: 'PO-0001' });
      expect(one.data.map((o: { id: string }) => o.id)).toEqual(['o1']);
    });
  });
});
