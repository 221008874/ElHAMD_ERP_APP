import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';

const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  docCounter: 0,
  calls: [] as string[],
}));

const mockTimestamp = new Date('2026-06-21T00:00:00Z');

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
      }
    }
    return true;
  }

  return {
    collection: (_db: unknown, name: string) => {
      if (!mockStore.data[name]) mockStore.data[name] = {};
      return { id: name, col: name, collectionName: name };
    },
    doc: (_db: unknown, col: string, id: string) => ({ col, id }),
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
      mockStore.data[colRef.id][id] = entry;
      return { id, col: colRef.id };
    }),
    updateDoc: vi.fn(async (ref: { col: string; id: string }, data: Record<string, unknown>) => {
      mockStore.calls.push(`updateDoc(${ref.col}, ${ref.id})`);
      if (mockStore.data[ref.col]?.[ref.id]) {
        mockStore.data[ref.col][ref.id] = { ...mockStore.data[ref.col][ref.id], ...data, updatedAt: mockTimestamp };
      }
    }),
    deleteDoc: vi.fn(async () => {}),
    setDoc: vi.fn(async (ref: { col: string; id: string }, data: Record<string, unknown>) => {
      if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
      mockStore.data[ref.col][ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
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
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));
vi.mock('../AuditService', () => ({ AuditService: { log: vi.fn() } }));
const mockInventoryInstance = {
  createMovement: vi.fn().mockResolvedValue({ id: 'mock-movement' }),
  updateStockQuantity: vi.fn().mockResolvedValue({ id: 'mock-level', quantity: 0 }),
};

vi.mock('../InventoryService', () => {
  return {
    inventoryService: mockInventoryInstance,
    InventoryService: vi.fn().mockImplementation(() => mockInventoryInstance),
  };
});

const { AuditService } = await import('../AuditService');
const { inventoryService } = await import('../InventoryService');
const { ProcurementService } = await import('../ProcurementService');

describe('ProcurementService', () => {
  let service: ProcurementService;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    mockStore.calls = [];
    vi.clearAllMocks();
    service = new ProcurementService();
  });

  describe('Purchase Requisition Workflow', () => {
    it('should create a requisition in draft status', async () => {
      const req = await service.createRequisition({
        requestedBy: 'user-1',
        department: 'Engineering',
        items: [],
        notes: 'Test requisition',
      }, 'user-1', 'user@test.com');

      expect(req.status).toBe('draft');
      expect(req.prNumber).toMatch(/^PR-/);
      expect(req.requestedBy).toBe('user-1');
      expect(AuditService.log).toHaveBeenCalledWith(expect.objectContaining({
        action: 'REQUISITION_CREATED',
      }));
    });

    it('should submit a draft requisition', async () => {
      const req = await service.createRequisition({
        requestedBy: 'user-1', department: 'Engineering', items: [],
      }, 'user-1', 'user@test.com');

      await service.submitRequisition(req.id, 'user-1', 'user@test.com');
      const updated = await service.requisitions.getById(req.id);
      expect(updated!.status).toBe('submitted');
      expect(AuditService.log).toHaveBeenCalledWith(expect.objectContaining({
        action: 'REQUISITION_SUBMITTED',
      }));
    });

    it('should approve a submitted requisition', async () => {
      const req = await service.createRequisition({
        requestedBy: 'user-1', department: 'Engineering', items: [],
      }, 'user-1', 'user@test.com');
      await service.submitRequisition(req.id, 'user-1', 'user@test.com');

      await service.approveRequisition(req.id, 'user-2', 'user2@test.com');
      const updated = await service.requisitions.getById(req.id);
      expect(updated!.status).toBe('approved');
      expect(updated!.approvedBy).toBe('user-2');
      expect(AuditService.log).toHaveBeenCalledWith(expect.objectContaining({
        action: 'REQUISITION_APPROVED',
      }));
    });

    it('should reject a submitted requisition', async () => {
      const req = await service.createRequisition({
        requestedBy: 'user-1', department: 'Engineering', items: [],
      }, 'user-1', 'user@test.com');
      await service.submitRequisition(req.id, 'user-1', 'user@test.com');

      await service.rejectRequisition(req.id, 'user-2', 'user2@test.com', 'Budget constraints');
      const updated = await service.requisitions.getById(req.id);
      expect(updated!.status).toBe('rejected');
      expect(updated!.rejectionReason).toBe('Budget constraints');
      expect(AuditService.log).toHaveBeenCalledWith(expect.objectContaining({
        action: 'REQUISITION_REJECTED',
      }));
    });

    it('should cancel a draft requisition', async () => {
      const req = await service.createRequisition({
        requestedBy: 'user-1', department: 'Engineering', items: [],
      }, 'user-1', 'user@test.com');

      await service.cancelRequisition(req.id, 'user-1', 'user@test.com');
      const updated = await service.requisitions.getById(req.id);
      expect(updated!.status).toBe('cancelled');
      expect(AuditService.log).toHaveBeenCalledWith(expect.objectContaining({
        action: 'REQUISITION_CANCELLED',
      }));
    });

    it('should reject invalid status transitions', async () => {
      const req = await service.createRequisition({
        requestedBy: 'user-1', department: 'Engineering', items: [],
      }, 'user-1', 'user@test.com');

      await expect(service.approveRequisition(req.id, 'user-2', 'user2@test.com'))
        .rejects.toThrow('Only submitted requisitions can be approved');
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
      }, 'user-1', 'user@test.com');

      expect(po.status).toBe('draft');
      expect(po.poNumber).toMatch(/^PO-/);
      expect(AuditService.log).toHaveBeenCalledWith(expect.objectContaining({
        action: 'PO_CREATED',
      }));
    });

    it('should create PO from approved requisition', async () => {
      const req = await service.createRequisition({
        requestedBy: 'user-1', department: 'Engineering',
        items: [{
          productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', quantity: 10,
          unit: 'pcs', unitPrice: 5, totalPrice: 50,
        }],
      }, 'user-1', 'user@test.com');
      await service.submitRequisition(req.id, 'user-1', 'user@test.com');
      await service.approveRequisition(req.id, 'user-2', 'user2@test.com');

      const po = await service.createPurchaseOrderFromRequisition(
        req.id, 'supplier-1', 'user-1', 'user@test.com',
      );

      expect(po.status).toBe('draft');
      expect(po.requisitionId).toBe(req.id);
      expect(po.items).toHaveLength(1);
      expect(po.items[0]!.productName).toBe('Widget');
    });

    it('should approve and send a purchase order', async () => {
      const po = await service.createPurchaseOrder({
        supplierId: 'supplier-1',
        items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Test', quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50 }],
        subtotal: 50, tax: 0, total: 50,
      }, 'user-1', 'user@test.com');

      await service.approvePurchaseOrder(po.id, 'user-2', 'user2@test.com');
      const approved = await service.purchaseOrders.getById(po.id);
      expect(approved!.status).toBe('approved');
      expect(AuditService.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'PO_APPROVED' }));

      await service.sendPurchaseOrder(po.id, 'user-1', 'user@test.com');
      const sent = await service.purchaseOrders.getById(po.id);
      expect(sent!.status).toBe('sent');
      expect(AuditService.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'PO_SENT' }));
    });

    it('should cancel a purchase order', async () => {
      const po = await service.createPurchaseOrder({
        supplierId: 'supplier-1',
        items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Test', quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50 }],
        subtotal: 50, tax: 0, total: 50,
      }, 'user-1', 'user@test.com');

      await service.cancelPurchaseOrder(po.id, 'user-1', 'user@test.com');
      const cancelled = await service.purchaseOrders.getById(po.id);
      expect(cancelled!.status).toBe('cancelled');
      expect(AuditService.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'PO_CANCELLED' }));
    });
  });

  describe('Goods Receipt Workflow with Inventory Integration', () => {
    it('should create a goods receipt in draft', async () => {
      const po = await service.createPurchaseOrder({
        supplierId: 'supplier-1',
        items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Test', quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50 }],
        subtotal: 50, tax: 0, total: 50,
      }, 'user-1', 'user@test.com');

      const gr = await service.createGoodsReceipt({
        purchaseOrderId: po.id,
        warehouseId: 'wh-1',
        receivedBy: 'user-1',
        items: [],
      }, 'user-1', 'user@test.com');

      expect(gr.status).toBe('draft');
      expect(gr.grNumber).toMatch(/^GR-/);
      expect(AuditService.log).toHaveBeenCalledWith(expect.objectContaining({
        action: 'GOODS_RECEIPT_CREATED',
      }));
    });

    it('should post goods receipt, update inventory, and update PO status', async () => {
      mockStore.data[COLLECTIONS.STOCK_LEVELS] = {};

      const po = await service.createPurchaseOrder({
        supplierId: 'supplier-1',
        items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Test Widget', quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50 }],
        subtotal: 50, tax: 0, total: 50,
      }, 'user-1', 'user@test.com');

      await service.approvePurchaseOrder(po.id, 'user-2', 'user2@test.com');
      await service.sendPurchaseOrder(po.id, 'user-1', 'user@test.com');

      const gr = await service.createGoodsReceipt({
        purchaseOrderId: po.id,
        warehouseId: 'wh-1',
        receivedBy: 'user-1',
        items: [{
          productId: 'prod-1', productCode: 'PC-1', productName: 'Test Widget', quantity: 10,
          unit: 'pcs', unitPrice: 5, totalPrice: 50,
        }],
      }, 'user-1', 'user@test.com');

      await service.postGoodsReceipt(gr.id, 'user-1', 'user@test.com');

      expect(inventoryService.createMovement).toHaveBeenCalledWith(
        expect.objectContaining({
          productId: 'prod-1',
          warehouseId: 'wh-1',
          movementType: 'in',
          quantity: 10,
          referenceType: 'goods_receipt',
        }),
        'user-1',
        'user@test.com',
      );

      expect(inventoryService.updateStockQuantity).toHaveBeenCalledWith(
        'prod-1', 'wh-1', 10, 'Test Widget', 'PC-1',
      );

      const postedGr = await service.goodsReceipts.getById(gr.id);
      expect(postedGr!.status).toBe('posted');

      const updatedPo = await service.purchaseOrders.getById(po.id);
      expect(updatedPo!.status).toBe('completed');

      expect(AuditService.log).toHaveBeenCalledWith(expect.objectContaining({
        action: 'GOODS_RECEIPT_POSTED',
      }));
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
      }, 'user-1', 'user@test.com');

      await service.approvePurchaseOrder(po.id, 'user-2', 'user2@test.com');
      await service.sendPurchaseOrder(po.id, 'user-1', 'user@test.com');

      const gr = await service.createGoodsReceipt({
        purchaseOrderId: po.id,
        warehouseId: 'wh-1',
        receivedBy: 'user-1',
        items: [{
          productId: 'prod-1', productCode: 'PC-1', productName: 'Widget A', quantity: 5,
          unit: 'pcs', unitPrice: 5, totalPrice: 25,
        }],
      }, 'user-1', 'user@test.com');

      await service.postGoodsReceipt(gr.id, 'user-1', 'user@test.com');

      const updatedPo = await service.purchaseOrders.getById(po.id);
      expect(updatedPo!.status).toBe('partially_received');

      expect(inventoryService.createMovement).toHaveBeenCalledTimes(1);
      expect(inventoryService.updateStockQuantity).toHaveBeenCalledTimes(1);
    });

    it('should cancel a draft goods receipt', async () => {
      const po = await service.createPurchaseOrder({
        supplierId: 'supplier-1',
        items: [{ productId: 'prod-1', productCode: 'PC-1', productName: 'Test', quantity: 10, unit: 'pcs', unitPrice: 5, totalPrice: 50 }],
        subtotal: 50, tax: 0, total: 50,
      }, 'user-1', 'user@test.com');

      const gr = await service.createGoodsReceipt({
        purchaseOrderId: po.id,
        warehouseId: 'wh-1',
        receivedBy: 'user-1',
        items: [],
      }, 'user-1', 'user@test.com');

      await service.cancelGoodsReceipt(gr.id, 'user-1', 'user@test.com');
      const cancelled = await service.goodsReceipts.getById(gr.id);
      expect(cancelled!.status).toBe('cancelled');
    });
  });
});
