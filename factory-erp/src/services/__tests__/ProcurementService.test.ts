import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';
import { where } from 'firebase/firestore';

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
  permissions: ['inventory:write', 'inventory:transfer', 'procurement:write', 'procurement:approve', 'production:write', 'sales:write'] as any,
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

  // Shared by getDocs and getCountFromServer (aggregation API used by
  // BaseService.count) so both exercise the same filtering logic.
  const runDocsQuery = vi.fn(async (q: unknown) => {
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
  });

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
    getDocs: runDocsQuery,
    getCountFromServer: vi.fn(async (q: unknown) => {
      const snap = await runDocsQuery(q);
      return { data: () => ({ count: snap.size }) };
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
      fromDate: vi.fn((date: Date) => date),
    },
    runTransaction: vi.fn(async (_db: unknown, callback: (txn: { get: Function; set: Function; update: Function; delete: Function }) => Promise<unknown>) => {
      const txn = {
        get: async (ref: { col: string; id: string; collectionName?: string; constraints?: { field: string; op: string; value: unknown }[] }) => {
          if (Array.isArray(ref.constraints)) {
            const colName = ref.collectionName ?? ref.col;
            const colData = mockStore.data[colName];
            if (!colData) return { docs: [], size: 0 };
            let entries = Object.entries(colData);
            for (const c of ref.constraints) {
              if (c.op === '==') {
                entries = entries.filter(([, d]) => (d as Record<string, unknown>)[c.field] === c.value);
              } else if (c.op === 'in') {
                const arr = c.value as unknown[];
                entries = entries.filter(([, d]) => arr.includes((d as Record<string, unknown>)[c.field]));
              }
            }
            return {
              docs: entries.map(([id, d]) => ({
                id,
                data: () => {
                  const { id: _id, ...rest } = d as Record<string, unknown>;
                  return rest;
                },
              })),
              size: entries.length,
            };
          }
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
const { ProcurementService } = await import('../ProcurementService');

function getAuditLogs(): Record<string, unknown>[] {
  const col = mockStore.data[COLLECTIONS.AUDIT_LOGS];
  if (!col) return [];
  return Object.values(col);
}

function actAs(userId: string) {
  const ctx = { ...mockAuthCtx, userId, userEmail: `${userId}@test.com` };
  vi.mocked(AuthorizationService.requirePermission).mockResolvedValue(ctx);
  vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValue(ctx);
}

const requisitionLine = {
  productId: 'prod-1', productCode: 'PC-1', productName: 'Widget',
  quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50,
};

// ── Accounting config for postGoodsReceipt ──────────────────────────
// postGoodsReceipt posts its journal entry inline (Option A), so the real
// AccountingEventHandler.resolveEntry + JournalService + AccountBalanceService
// are exercised against the seeded store. These helpers mirror the seeds used
// by InvoiceService.postInvoice.test.ts and PaymentService.postPayment.test.ts.
function seedAccount(id: string, code: string, name: string) {
  if (!mockStore.data[COLLECTIONS.ACCOUNTS]) mockStore.data[COLLECTIONS.ACCOUNTS] = {};
  mockStore.data[COLLECTIONS.ACCOUNTS][id] = {
    id, code, name, accountType: 'asset', level: 3,
    isGroup: false, allowPosting: true, isActive: true,
    deletedAt: null, createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}
function seedProduct(id: string, code: string, name: string) {
  if (!mockStore.data[COLLECTIONS.PRODUCTS]) mockStore.data[COLLECTIONS.PRODUCTS] = {};
  mockStore.data[COLLECTIONS.PRODUCTS][id] = {
    id, code, name, unit: 'pcs', baseUnit: 'pcs', categoryId: 'cat-1',
    unitPrice: 5, costPrice: 5, isActive: true,
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}
function seedProducts() {
  seedProduct('prod-1', 'PC-1', 'Test Widget');
  seedProduct('prod-2', 'PC-2', 'Widget B');
}
function seedAccountingConfig() {
  seedAccount('acc-inv', '1141', 'Inventory');
  seedAccount('acc-ap', '2110', 'Accounts Payable');
  if (!mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]) mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS] = {};
  mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]['default'] = {
    id: 'default', currency: 'SAR', autoPostEnabled: true,
    defaultInventoryAccountId: 'acc-inv', defaultPayablesAccountId: 'acc-ap',
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
  const start = new Date('2026-01-01');
  const end = new Date('2026-12-31');
  if (!mockStore.data[COLLECTIONS.FISCAL_PERIODS]) mockStore.data[COLLECTIONS.FISCAL_PERIODS] = {};
  mockStore.data[COLLECTIONS.FISCAL_PERIODS]['fp-1'] = {
    id: 'fp-1', periodNumber: 'FP-001', name: 'FY 2026',
    startDate: { toDate: () => start, valueOf: () => start.getTime() },
    endDate: { toDate: () => end, valueOf: () => end.getTime() },
    granularity: 'yearly', status: 'open',
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

describe('ProcurementService', () => {
  let service: any;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    mockStore.calls = [];
    vi.clearAllMocks();
    mockStore.data[COLLECTIONS.WAREHOUSES] = {
      'wh-1': { id: 'wh-1', name: 'Main WH', isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    };
    seedProducts();
    service = new ProcurementService();
  });

  describe('Purchase Requisition Workflow', () => {
    it('should create a requisition in draft status', async () => {
      const req = await service.createRequisition({
        department: 'Engineering',
        items: [{ ...requisitionLine }],
        notes: 'Test requisition',
      });

      expect(req.status).toBe('draft');
      expect(req.prNumber).toMatch(/^PR-/);
      expect(req.requestedBy).toBe('user-1');
      expect(req.createdAt).toBeDefined();
      expect(req.updatedAt).toBeDefined();

      const audits = getAuditLogs();
      expect(audits.some((a) => a.action === 'REQUISITION_CREATED')).toBeTruthy();
    });

    it('should issue sequential, non-colliding requisition numbers', async () => {
      const req1 = await service.createRequisition({
        department: 'Engineering', items: [{ ...requisitionLine }],
      });
      const req2 = await service.createRequisition({
        department: 'Engineering', items: [{ ...requisitionLine }],
      });

      expect(req1.prNumber).toBe('PR-000001');
      expect(req2.prNumber).toBe('PR-000002');
      expect(req1.prNumber).not.toBe(req2.prNumber);
    });

    it('should submit a draft requisition', async () => {
      const req = await service.createRequisition({
        department: 'Engineering', items: [{ ...requisitionLine }],
      });

      await service.submitRequisition(req.id);
      const updated = await service.requisitions.getById(req.id);
      expect(updated!.status).toBe('submitted');

      const audits = getAuditLogs();
      expect(audits.some((a) => a.action === 'REQUISITION_SUBMITTED')).toBeTruthy();
    });

    it('should approve a submitted requisition', async () => {
      actAs('user-2');
      const req = await service.createRequisition({
        department: 'Engineering', items: [{ ...requisitionLine }],
      });
      actAs('user-1');
      await service.submitRequisition(req.id);

      await service.approveRequisition(req.id);
      const updated = await service.requisitions.getById(req.id);
      expect(updated!.status).toBe('approved');
      expect(updated!.approvedBy).toBe('user-1');

      const audits = getAuditLogs();
      expect(audits.some((a) => a.action === 'REQUISITION_APPROVED')).toBeTruthy();
    });

    it('should reject a submitted requisition', async () => {
      actAs('user-2');
      const req = await service.createRequisition({
        department: 'Engineering', items: [{ ...requisitionLine }],
      });
      actAs('user-1');
      await service.submitRequisition(req.id);

      await service.rejectRequisition(req.id, 'Budget constraints');
      const updated = await service.requisitions.getById(req.id);
      expect(updated!.status).toBe('rejected');
      expect(updated!.rejectionReason).toBe('Budget constraints');

      const audits = getAuditLogs();
      expect(audits.some((a) => a.action === 'REQUISITION_REJECTED')).toBeTruthy();
    });

    it('should cancel a draft requisition', async () => {
      const req = await service.createRequisition({
        department: 'Engineering', items: [{ ...requisitionLine }],
      });

      await service.cancelRequisition(req.id);
      const updated = await service.requisitions.getById(req.id);
      expect(updated!.status).toBe('cancelled');

      const audits = getAuditLogs();
      expect(audits.some((a) => a.action === 'REQUISITION_CANCELLED')).toBeTruthy();
    });

    it('should reject invalid status transitions', async () => {
      actAs('user-2');
      const req = await service.createRequisition({
        department: 'Engineering', items: [{ ...requisitionLine }],
      });
      actAs('user-1');

      await expect(service.approveRequisition(req.id))
        .rejects.toThrow('Only submitted requisitions can be approved');
    });
  });

  describe('getDashboardSummary', () => {
    it('should count open requisitions separately from pending approvals', async () => {
      mockStore.data[COLLECTIONS.PURCHASE_REQUISITIONS] = {
        'req-1': { id: 'req-1', status: 'draft', requestedBy: 'user-1', items: [], createdAt: mockTimestamp, updatedAt: mockTimestamp },
        'req-2': { id: 'req-2', status: 'submitted', requestedBy: 'user-2', items: [], createdAt: mockTimestamp, updatedAt: mockTimestamp },
        'req-3': { id: 'req-3', status: 'approved', requestedBy: 'user-3', items: [], createdAt: mockTimestamp, updatedAt: mockTimestamp },
      };

      const summary = await service.getDashboardSummary();

      expect(summary.openRequisitions).toBe(2);
      expect(summary.pendingApprovals).toBe(1);
      expect(summary.openRequisitions).not.toBe(summary.pendingApprovals);
    });
  });

  describe('Purchase Order Workflow', () => {
    it('should create a purchase order in draft', async () => {
      const po = await service.createPurchaseOrder({
        supplierId: 'supplier-1',
        items: [{
          productId: 'prod-1', productCode: 'PC-1', productName: 'Test', quantity: 10,
          unit: 'pcs', unitPrice: 5, totalPrice: 50,
        }],
        subtotal: 50, tax: 0, total: 50,
      });

      expect(po.status).toBe('draft');
      expect(po.poNumber).toMatch(/^PO-/);
      expect(po.createdAt).toBeDefined();
      expect(po.updatedAt).toBeDefined();

      const audits = getAuditLogs();
      expect(audits.some((a) => a.action === 'PO_CREATED')).toBeTruthy();
    });

    it('should create PO from approved requisition', async () => {
      actAs('user-2');
      const req = await service.createRequisition({
        department: 'Engineering',
        items: [{
          productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', quantity: 10,
          unit: 'pcs', unitPrice: 5, totalPrice: 50,
        }],
      });
      actAs('user-1');
      await service.submitRequisition(req.id);
      await service.approveRequisition(req.id);

      const po = await service.createPurchaseOrderFromRequisition(
        req.id, 'supplier-1',
      );

      expect(po.status).toBe('draft');
      expect(po.requisitionId).toBe(req.id);
      expect(po.items).toHaveLength(1);
      expect(po.items[0]!.productName).toBe('Widget');
      expect(po.createdAt).toBeDefined();
      expect(po.updatedAt).toBeDefined();
    });

    it('should reject converting the same requisition twice (duplicate-PO guard)', async () => {
      actAs('user-2');
      const req = await service.createRequisition({
        department: 'Engineering',
        items: [{
          productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', quantity: 10,
          unit: 'pcs', unitPrice: 5, totalPrice: 50,
        }],
      });
      actAs('user-1');
      await service.submitRequisition(req.id);
      await service.approveRequisition(req.id);

      await service.createPurchaseOrderFromRequisition(req.id, 'supplier-1');

      await expect(
        service.createPurchaseOrderFromRequisition(req.id, 'supplier-1'),
      ).rejects.toThrow(/already converted/i);

      const poByRequisition = await service.purchaseOrders.query({
        constraints: [where('requisitionId', '==', req.id)],
      });
      expect(poByRequisition).toHaveLength(1);
    });

    it('should approve and send a purchase order', async () => {
      const po = await service.createPurchaseOrder({
        supplierId: 'supplier-1',
        items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Test', quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50 }],
        subtotal: 50, tax: 0, total: 50,
      });

      const poApproverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
      vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(poApproverCtx);
      vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(poApproverCtx);
      await service.approvePurchaseOrder(po.id);
      const approved = await service.purchaseOrders.getById(po.id);
      expect(approved!.status).toBe('approved');

      let audits = getAuditLogs();
      expect(audits.some((a) => a.action === 'PO_APPROVED')).toBeTruthy();

      await service.sendPurchaseOrder(po.id);
      const sent = await service.purchaseOrders.getById(po.id);
      expect(sent!.status).toBe('sent');

      audits = getAuditLogs();
      expect(audits.some((a) => a.action === 'PO_SENT')).toBeTruthy();
    });

    it('should cancel a purchase order', async () => {
      const po = await service.createPurchaseOrder({
        supplierId: 'supplier-1',
        items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Test', quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50 }],
        subtotal: 50, tax: 0, total: 50,
      });

      await service.cancelPurchaseOrder(po.id);
      const cancelled = await service.purchaseOrders.getById(po.id);
      expect(cancelled!.status).toBe('cancelled');

      const audits = getAuditLogs();
      expect(audits.some((a) => a.action === 'PO_CANCELLED')).toBeTruthy();
    });
  });

  describe('Goods Receipt Workflow with Inventory Integration', () => {
    beforeEach(() => {
      mockStore.data[COLLECTIONS.SUPPLIERS] = {
        'supplier-1': {
          id: 'supplier-1', name: 'Test Supplier', code: 'SUP-001',
          status: 'active', createdAt: mockTimestamp, updatedAt: mockTimestamp,
        },
      };
      // Posting a GR creates its accounting journal inline (real
      // resolveEntry/JournalService/AccountBalanceService), so the
      // accounting configuration must exist in the store.
      seedAccountingConfig();
    });

    it('should create a goods receipt in draft', async () => {
      const po = await service.createPurchaseOrder({
        supplierId: 'supplier-1',
        items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Test', quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50 }],
        subtotal: 50, tax: 0, total: 50,
      });

      const poApproverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
      vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(poApproverCtx);
      vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(poApproverCtx);
      await service.approvePurchaseOrder(po.id);
      await service.sendPurchaseOrder(po.id);

      const gr = await service.createGoodsReceipt({
        purchaseOrderId: po.id,
        warehouseId: 'wh-1',
        receivedBy: 'user-1',
        items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Test', quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50 }],
      });

      expect(gr.status).toBe('draft');
      expect(gr.grNumber).toMatch(/^GR-/);
      expect(gr.createdAt).toBeDefined();
      expect(gr.updatedAt).toBeDefined();

      const audits = getAuditLogs();
      expect(audits.some((a) => a.action === 'GOODS_RECEIPT_CREATED')).toBeTruthy();
    });

    it('should post goods receipt, update inventory, and update PO status', async () => {
      mockStore.data[COLLECTIONS.STOCK_LEVELS] = {};

      const po = await service.createPurchaseOrder({
        supplierId: 'supplier-1',
        items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Test Widget', quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50 }],
        subtotal: 50, tax: 0, total: 50,
      });

      const poApproverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
      vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(poApproverCtx);
      vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(poApproverCtx);
      await service.approvePurchaseOrder(po.id);
      await service.sendPurchaseOrder(po.id);

      const gr = await service.createGoodsReceipt({
        purchaseOrderId: po.id,
        warehouseId: 'wh-1',
        receivedBy: 'user-1',
        items: [{
          productId: 'prod-1', productCode: 'PC-1', productName: 'Test Widget', quantity: 10,
          unit: 'pcs', unitPrice: 5, totalPrice: 50,
        }],
      });

      await service.postGoodsReceipt(gr.id);

      const postedGr = await service.goodsReceipts.getById(gr.id);
      expect(postedGr!.status).toBe('posted');

      const updatedPo = await service.purchaseOrders.getById(po.id);
      expect(updatedPo!.status).toBe('completed');

      const movements = Object.values(mockStore.data[COLLECTIONS.STOCK_MOVEMENTS] || {});
      expect(movements).toHaveLength(1);
      expect(movements[0]!.movementType).toBe('in');
      expect(movements[0]!.quantity).toBe(10);

      const levels = Object.values(mockStore.data[COLLECTIONS.STOCK_LEVELS] || {});
      const stockLevel = levels.find((l: any) => l.productId === 'prod-1');
      expect(stockLevel).toBeDefined();
      expect((stockLevel as any).quantity).toBe(10);

      const audits = getAuditLogs();
      expect(audits.some((a) => a.action === 'GOODS_RECEIPT_POSTED')).toBeTruthy();

      // Atomic accounting: the GR post creates its journal entry + balance
      // upserts in the SAME transaction.
      const jes = Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] || {});
      const grJe = jes.find((j) => (j as any).sourceDocumentType === 'purchase_receipt');
      expect(grJe).toBeDefined();
      expect((grJe as any).sourceDocumentId).toBe(gr.id);
      expect((grJe as any).entryNumber).toBe('JE-000001');
      expect((grJe as any).status).toBe('posted');
      expect((grJe as any).totalDebit).toBe(50);
      expect((grJe as any).totalCredit).toBe(50);
      const lines = (grJe as any).lines;
      expect(lines).toHaveLength(2);
      expect(lines[0].accountId).toBe('acc-inv');
      expect(lines[0].debit).toBe(50);
      expect(lines[0].credit).toBe(0);
      expect(lines[1].accountId).toBe('acc-ap');
      expect(lines[1].debit).toBe(0);
      expect(lines[1].credit).toBe(50);

      const balances = Object.values(mockStore.data[COLLECTIONS.ACCOUNT_BALANCES] || {});
      const invBalance = balances.find((b) => (b as any).accountId === 'acc-inv');
      const apBalance = balances.find((b) => (b as any).accountId === 'acc-ap');
      expect(invBalance).toBeDefined();
      expect((invBalance as any).periodDebit).toBe(50);
      expect((invBalance as any).periodCredit).toBe(0);
      expect(apBalance).toBeDefined();
      expect((apBalance as any).periodDebit).toBe(0);
      expect((apBalance as any).periodCredit).toBe(50);
    });

    it('should reject posting when auto-posting accounting is disabled (nothing committed)', async () => {
      mockStore.data[COLLECTIONS.STOCK_LEVELS] = {};
      // Turn off auto-posting for this test only.
      mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]['default'] = {
        ...(mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]['default'] as any),
        autoPostEnabled: false,
      };

      const po = await service.createPurchaseOrder({
        supplierId: 'supplier-1',
        items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Test Widget', quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50 }],
        subtotal: 50, tax: 0, total: 50,
      });
      const poApproverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
      vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(poApproverCtx);
      vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(poApproverCtx);
      await service.approvePurchaseOrder(po.id);
      await service.sendPurchaseOrder(po.id);

      const gr = await service.createGoodsReceipt({
        purchaseOrderId: po.id,
        warehouseId: 'wh-1',
        receivedBy: 'user-1',
        items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Test Widget', quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50 }],
      });

      await expect(service.postGoodsReceipt(gr.id)).rejects.toThrow(
        'Auto-posting is disabled. Enable in Accounting Settings or post journal entry manually.',
      );

      const stillDraft = await service.goodsReceipts.getById(gr.id);
      expect(stillDraft!.status).toBe('draft');
      expect(Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] || {})).toHaveLength(0);
      expect(Object.values(mockStore.data[COLLECTIONS.STOCK_MOVEMENTS] || {})).toHaveLength(0);
      const poAfter = await service.purchaseOrders.getById(po.id);
      expect(poAfter!.status).toBe('sent');
    });

    it('should reject posting when the accounting journal cannot be resolved (nothing committed)', async () => {
      mockStore.data[COLLECTIONS.STOCK_LEVELS] = {};
      // Unconfigured default accounts → resolveEntry returns null.
      mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]['default'] = {
        ...(mockStore.data[COLLECTIONS.ACCOUNTING_SETTINGS]['default'] as any),
        defaultInventoryAccountId: '',
        defaultPayablesAccountId: '',
      };

      const po = await service.createPurchaseOrder({
        supplierId: 'supplier-1',
        items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Test Widget', quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50 }],
        subtotal: 50, tax: 0, total: 50,
      });
      const poApproverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
      vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(poApproverCtx);
      vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(poApproverCtx);
      await service.approvePurchaseOrder(po.id);
      await service.sendPurchaseOrder(po.id);

      const gr = await service.createGoodsReceipt({
        purchaseOrderId: po.id,
        warehouseId: 'wh-1',
        receivedBy: 'user-1',
        items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Test Widget', quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50 }],
      });

      await expect(service.postGoodsReceipt(gr.id)).rejects.toThrow(
        'Failed to post the accounting journal entry for this goods receipt.',
      );

      const stillDraft = await service.goodsReceipts.getById(gr.id);
      expect(stillDraft!.status).toBe('draft');
      expect(Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] || {})).toHaveLength(0);
      expect(Object.values(mockStore.data[COLLECTIONS.STOCK_MOVEMENTS] || {})).toHaveLength(0);
      expect(Object.values(mockStore.data[COLLECTIONS.STOCK_LEVELS] || {})).toHaveLength(0);
    });

    it('should handle partial receipts correctly', async () => {
      mockStore.data[COLLECTIONS.STOCK_LEVELS] = {};

      const po = await service.createPurchaseOrder({
        supplierId: 'supplier-1',
        items: [
          { productId: 'prod-1', productCode: 'PC-1', productName: 'Widget A', quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50 },
          { productId: 'prod-2', productCode: 'PC-2', productName: 'Widget B', quantity: 5, unit: 'pcs', unitPrice: 10, totalPrice: 50 },
        ],
        subtotal: 100, tax: 0, total: 100,
      });

      const poApproverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
      vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(poApproverCtx);
      vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(poApproverCtx);
      await service.approvePurchaseOrder(po.id);
      await service.sendPurchaseOrder(po.id);

      const gr = await service.createGoodsReceipt({
        purchaseOrderId: po.id,
        warehouseId: 'wh-1',
        receivedBy: 'user-1',
        items: [{
          productId: 'prod-1', productCode: 'PC-1', productName: 'Widget A', quantity: 5,
          unit: 'pcs', unitPrice: 5, totalPrice: 25,
        }],
      });

      await service.postGoodsReceipt(gr.id);

      const updatedPo = await service.purchaseOrders.getById(po.id);
      expect(updatedPo!.status).toBe('partially_received');

      const movements = Object.values(mockStore.data[COLLECTIONS.STOCK_MOVEMENTS] || {});
      expect(movements).toHaveLength(1);
    });

    it('should cancel a draft goods receipt', async () => {
      const po = await service.createPurchaseOrder({
        supplierId: 'supplier-1',
        items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Test', quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50 }],
        subtotal: 50, tax: 0, total: 50,
      });

      const poApproverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
      vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(poApproverCtx);
      vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(poApproverCtx);
      await service.approvePurchaseOrder(po.id);
      await service.sendPurchaseOrder(po.id);

      const gr = await service.createGoodsReceipt({
        purchaseOrderId: po.id,
        warehouseId: 'wh-1',
        receivedBy: 'user-1',
        items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Test', quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50 }],
      });

      await service.cancelGoodsReceipt(gr.id);
      const cancelled = await service.goodsReceipts.getById(gr.id);
      expect(cancelled!.status).toBe('cancelled');

      const audits = getAuditLogs();
      expect(audits.some((a) => a.action === 'GOODS_RECEIPT_CANCELLED')).toBeTruthy();
    });

    it('should throw error when trying to post a goods receipt against a purchase order that is not sent or partially_received', async () => {
      // setup: create a PO, approve it, but do not send it (so it's in approved state)
      const po = await service.createPurchaseOrder({
        supplierId: 'supplier-1',
        items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Test', quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50 }],
        subtotal: 50, tax: 0, total: 50,
      });

      const poApproverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
      vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(poApproverCtx);
      vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(poApproverCtx);
      await service.approvePurchaseOrder(po.id);
      // Now the PO is in 'approved' state, not sent — creation must reject
      await expect(
        service.createGoodsReceipt({
          purchaseOrderId: po.id,
          warehouseId: 'wh-1',
          receivedBy: 'user-1',
          items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Test', quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50 }],
        }),
      ).rejects.toThrow('Goods receipt can only be created against a sent purchase order');
    });

    it('should throw error when trying to post an already posted goods receipt', async () => {
      // setup: create a PO, approve, send, create GR, post it (so it becomes posted)
      const po = await service.createPurchaseOrder({
        supplierId: 'supplier-1',
        items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Test', quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50 }],
        subtotal: 50, tax: 0, total: 50,
      });

      const poApproverCtx = { ...mockAuthCtx, userId: 'user-2', userEmail: 'user2@test.com' };
      vi.mocked(AuthorizationService.requirePermission).mockResolvedValueOnce(poApproverCtx);
      vi.mocked(AuthorizationService.resolveAuthContext).mockResolvedValueOnce(poApproverCtx);
      await service.approvePurchaseOrder(po.id);
      await service.sendPurchaseOrder(po.id);

      const gr = await service.createGoodsReceipt({
        purchaseOrderId: po.id,
        warehouseId: 'wh-1',
        receivedBy: 'user-1',
        items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Test', quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50 }],
      });

      // First post: should succeed
      await service.postGoodsReceipt(gr.id);
      const postedGr = await service.goodsReceipts.getById(gr.id);
      expect(postedGr!.status).toBe('posted');

      // Second post: should throw because the GR is no longer in draft
      await expect(service.postGoodsReceipt(gr.id)).rejects.toThrow('Only draft goods receipts can be posted');
    });
  });

  describe('WI-4 prefix server search', () => {
    it('listGoodsReceipts matches grNumber prefixes (not infixes)', async () => {
      mockStore.data[COLLECTIONS.GOODS_RECEIPTS] = {
        g1: { id: 'g1', grNumber: 'GR-001', status: 'posted' },
        g2: { id: 'g2', grNumber: 'GR-002', status: 'posted' },
      };
      const res = await service.listGoodsReceipts({ search: 'GR-00' });
      expect(res.data).toHaveLength(2);
      const one = await service.listGoodsReceipts({ search: 'GR-001' });
      expect(one.data.map((g: { id: string }) => g.id)).toEqual(['g1']);
      const infix = await service.listGoodsReceipts({ search: 'R-00' });
      expect(infix.data).toHaveLength(0);
    });

    it('listGoodsReceipts combines prefix with the status filter', async () => {
      mockStore.data[COLLECTIONS.GOODS_RECEIPTS] = {
        g1: { id: 'g1', grNumber: 'GR-001', status: 'draft' },
        g2: { id: 'g2', grNumber: 'GR-002', status: 'posted' },
      };
      const res = await service.listGoodsReceipts({ search: 'GR-00', status: 'posted' });
      expect(res.data.map((g: { id: string }) => g.id)).toEqual(['g2']);
    });
  });
});
