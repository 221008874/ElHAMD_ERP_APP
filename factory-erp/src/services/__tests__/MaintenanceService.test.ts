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
  permissions: ['assets:write', 'assets:read'] as any,
}));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockResolvedValue(mockAuthCtx),
    resolveAuthContext: vi.fn().mockResolvedValue(mockAuthCtx),
  },
}));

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
      } else if (c.op === 'in') {
        const arr = c.value as unknown[];
        if (!arr.includes(docVal[c.field])) return false;
      } else if (c.op === '<') {
        if (!(docVal[c.field] < c.value)) return false;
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
        return { col: second, id: genId() };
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
      for (const c of constraints) {
        if (c && typeof c === 'object' && 'field' in (c as Record<string, unknown>) && 'op' in (c as Record<string, unknown>)) {
          parsedConstraints.push(c as { field: string; op: string; value: unknown });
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

const { MaintenanceService } = await import('../MaintenanceService');

function getAuditLogs(): Record<string, unknown>[] {
  const col = mockStore.data[COLLECTIONS.AUDIT_LOGS];
  if (!col) return [];
  return Object.values(col);
}

function seedPlan(id: string, overrides: Record<string, unknown> = {}) {
  const col = COLLECTIONS.MAINTENANCE_PLANS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col][id] = {
    id,
    planNumber: 'MP-20260621-001',
    assetId: 'asset-1',
    assetTag: 'AST-001',
    assetName: 'CNC Machine',
    maintenanceType: 'preventive',
    frequency: 'monthly',
    nextScheduledDate: mockTimestamp,
    estimatedDurationMinutes: 120,
    tasks: [
      { id: 'task-1', description: 'Check oil level', stepNumber: 1 },
      { id: 'task-2', description: 'Lubricate bearings', stepNumber: 2 },
    ],
    assignedTo: 'user-2',
    assignedToName: 'Technician A',
    isActive: true,
    workOrdersGenerated: 0,
    createdBy: 'user-1',
    createdAt: mockTimestamp,
    updatedAt: mockTimestamp,
    ...overrides,
  };
}

function seedWorkOrder(id: string, overrides: Record<string, unknown> = {}) {
  const col = COLLECTIONS.MAINTENANCE_WORK_ORDERS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col][id] = {
    id,
    workOrderNumber: 'WO-20260621-001',
    title: 'Preventive — CNC Machine',
    maintenanceType: 'preventive',
    priority: 'medium',
    status: 'scheduled',
    assetId: 'asset-1',
    assetTag: 'AST-001',
    assetName: 'CNC Machine',
    scheduledDate: mockTimestamp,
    estimatedDurationMinutes: 120,
    tasks: [{ id: 'task-1', description: 'Check oil', stepNumber: 1, isCompleted: false }],
    assignedTo: 'user-2',
    assignedToName: 'Tech A',
    partsUsed: [],
    createdBy: 'user-1',
    createdAt: mockTimestamp,
    updatedAt: mockTimestamp,
    ...overrides,
  };
}

function seedAsset(id: string, overrides: Record<string, unknown> = {}) {
  const col = COLLECTIONS.ASSETS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col][id] = {
    id,
    assetTag: `AST-${id}`,
    name: `Asset ${id}`,
    category: 'equipment',
    status: 'active',
    criticality: 3,
    operatingHours: 0,
    createdBy: 'user-1',
    createdAt: mockTimestamp,
    updatedAt: mockTimestamp,
    ...overrides,
  };
}

function seedSparePart(id: string, overrides: Record<string, unknown> = {}) {
  const col = COLLECTIONS.SPARE_PARTS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col][id] = {
    id,
    code: `SP-${id}`,
    name: `Part ${id}`,
    category: 'mechanical',
    stockQuantity: 20,
    minimumStock: 5,
    reorderQuantity: 10,
    unit: 'pcs',
    unitCost: 10,
    compatibleAssetIds: [],
    createdBy: 'user-1',
    createdAt: mockTimestamp,
    updatedAt: mockTimestamp,
    ...overrides,
  };
}

function seedAccountingSettings(overrides: Record<string, unknown> = {}) {
  const col = COLLECTIONS.ACCOUNTING_SETTINGS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col]['default'] = {
    id: 'default',
    ...overrides,
  };
}

function seedSettings(overrides: Record<string, unknown> = {}) {
  const col = COLLECTIONS.SETTINGS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col]['general'] = {
    id: 'general',
    companyName: 'Test',
    allowNegativeStock: false,
    ...overrides,
  };
}

function getSparePartUsageRecords() {
  const col = COLLECTIONS.SPARE_PART_USAGE;
  if (!mockStore.data[col]) return [];
  return Object.values(mockStore.data[col]);
}

describe('MaintenanceService', () => {
  let service: InstanceType<typeof MaintenanceService>;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    mockStore.calls = [];
    vi.clearAllMocks();
    service = new MaintenanceService();
  });

  describe('createPlan', () => {
    it('should create a plan with auto-numbered tasks', async () => {
      const plan = await service.createPlan({
        assetId: 'asset-1',
        assetTag: 'AST-001',
        assetName: 'CNC Machine',
        maintenanceType: 'preventive',
        frequency: 'monthly',
        estimatedDurationMinutes: 120,
        tasks: [
          { description: 'Check oil', stepNumber: 1 },
          { description: 'Lubricate', stepNumber: 2 },
        ],
        assignedTo: 'user-2',
        assignedToName: 'Tech A',
      } as any);

      expect(plan.planNumber).toMatch(/^MP-/);
      expect(plan.isActive).toBe(true);
      expect(plan.workOrdersGenerated).toBe(0);
      expect(plan.tasks[0].id).toBe('task-1');
      expect(plan.tasks[1].id).toBe('task-2');

      const audits = getAuditLogs();
      expect(audits).toHaveLength(1);
    });
  });

  describe('togglePlanActive', () => {
    it('should deactivate a plan', async () => {
      const plan = await service.createPlan({
        assetId: 'a', assetTag: 'T', assetName: 'N',
        maintenanceType: 'preventive', frequency: 'monthly',
        estimatedDurationMinutes: 60,
        tasks: [{ description: 'Do', stepNumber: 1 }],
        assignedTo: 'u', assignedToName: 'U',
      } as any);

      await service.togglePlanActive(plan.id, false);

      const updated = await service.getPlanById(plan.id);
      expect(updated!.isActive).toBe(false);
    });
  });

  describe('generateWorkOrder', () => {
    it('should create a work order from a plan and increment counter', async () => {
      const plan = await service.createPlan({
        assetId: 'asset-1',
        assetTag: 'AST-001',
        assetName: 'CNC Machine',
        maintenanceType: 'preventive',
        frequency: 'monthly',
        estimatedDurationMinutes: 120,
        tasks: [{ description: 'Check oil', stepNumber: 1 }],
        assignedTo: 'user-2',
        assignedToName: 'Tech A',
      } as any);

      const wo = await service.generateWorkOrder(plan.id);

      expect(wo.workOrderNumber).toMatch(/^WO-/);
      expect(wo.status).toBe('scheduled');
      expect(wo.maintenanceType).toBe('preventive');
      expect(wo.assetId).toBe('asset-1');
      expect(wo.tasks).toHaveLength(1);
      expect(wo.tasks[0].isCompleted).toBe(false);

      const updatedPlan = await service.getPlanById(plan.id);
      expect(updatedPlan!.workOrdersGenerated).toBe(1);
    });

    it('should throw if plan not found', async () => {
      await expect(service.generateWorkOrder('non-existent'))
        .rejects.toThrow('Maintenance plan not found');
    });
  });

  describe('createWorkOrder', () => {
    it('should create a standalone work order in scheduled status', async () => {
      const wo = await service.createWorkOrder({
        assetId: 'asset-1',
        assetTag: 'AST-001',
        assetName: 'CNC Machine',
        maintenanceType: 'corrective',
        priority: 'high',
        title: 'Fix broken belt',
        scheduledDate: new Date('2026-06-25'),
        estimatedDurationMinutes: 60,
        tasks: [{ description: 'Replace belt', stepNumber: 1 }],
        assignedTo: 'user-2',
        assignedToName: 'Tech A',
      } as any);

      expect(wo.status).toBe('scheduled');
      expect(wo.workOrderNumber).toMatch(/^WO-/);
      expect(wo.maintenanceType).toBe('corrective');

      const audits = getAuditLogs();
      expect(audits).toHaveLength(1);
    });
  });

  describe('startWorkOrder', () => {
    it('should transition to in_progress', async () => {
      const wo = await service.createWorkOrder({
        assetId: 'asset-1', assetTag: 'T', assetName: 'N',
        maintenanceType: 'preventive', priority: 'medium',
        title: 'PM', scheduledDate: new Date(), estimatedDurationMinutes: 30,
        tasks: [{ description: 'Check', stepNumber: 1 }],
        assignedTo: 'u', assignedToName: 'U',
      } as any);

      await service.startWorkOrder(wo.id);

      const updated = await service.getWorkOrderById(wo.id);
      expect(updated!.status).toBe('in_progress');
    });
  });

  describe('completeWorkOrder', () => {
    it('should complete and update asset PM dates for preventive', async () => {
      const wo = await service.createWorkOrder({
        assetId: 'asset-1', assetTag: 'T', assetName: 'N',
        maintenanceType: 'preventive', priority: 'medium',
        title: 'PM', scheduledDate: new Date(), estimatedDurationMinutes: 30,
        tasks: [{ description: 'Check', stepNumber: 1 }],
        assignedTo: 'u', assignedToName: 'U',
      } as any);

      // Seed the asset so the batch update can find it
      const assetCol = COLLECTIONS.ASSETS;
      if (!mockStore.data[assetCol]) mockStore.data[assetCol] = {};
      mockStore.data[assetCol]['asset-1'] = {
        id: 'asset-1', status: 'active', operatingHours: 0,
        createdAt: mockTimestamp, updatedAt: mockTimestamp,
      };

      await service.startWorkOrder(wo.id);
      await service.completeWorkOrder(wo.id, {
        completionNotes: 'All done',
        actualCost: 150,
        downtimeHours: 2,
        actualDurationMinutes: 25,
      });

      const updated = await service.getWorkOrderById(wo.id);
      expect(updated!.status).toBe('completed');
      expect(updated!.completionNotes).toBe('All done');
      expect(updated!.actualCost).toBe(150);
      expect(updated!.downtimeHours).toBe(2);

      const asset = mockStore.data[assetCol]['asset-1'];
      expect(asset!.lastPreventiveMaintenance).toBeDefined();
    });

    it('should complete when assetId is a free-text tag resolving to no asset (skips dates touch)', async () => {
      // The UI captures assetTag as free text, so assetId may match no asset
      // document at all. Completion must still succeed (real-SDK update on a
      // missing doc throws 'No document to update').
      const wo = await service.createWorkOrder({
        assetId: 'FREE-TAG-123', assetTag: 'FREE-TAG-123', assetName: 'N',
        maintenanceType: 'preventive', priority: 'medium',
        title: 'PM', scheduledDate: new Date(), estimatedDurationMinutes: 30,
        tasks: [{ description: 'Check', stepNumber: 1 }],
        assignedTo: 'u', assignedToName: 'U',
      } as any);

      await service.startWorkOrder(wo.id);
      await service.completeWorkOrder(wo.id, { completionNotes: 'done' });

      const updated = await service.getWorkOrderById(wo.id);
      expect(updated!.status).toBe('completed');
    });

    it('should resolve a tag assetId to the tagged asset doc for PM dates', async () => {
      seedAsset('asset-9', { assetTag: 'TAG-77' });
      const wo = await service.createWorkOrder({
        assetId: 'TAG-77', assetTag: 'TAG-77', assetName: 'N',
        maintenanceType: 'preventive', priority: 'medium',
        title: 'PM', scheduledDate: new Date(), estimatedDurationMinutes: 30,
        tasks: [{ description: 'Check', stepNumber: 1 }],
        assignedTo: 'u', assignedToName: 'U',
      } as any);

      await service.startWorkOrder(wo.id);
      await service.completeWorkOrder(wo.id, {});

      const asset = mockStore.data[COLLECTIONS.ASSETS]['asset-9'];
      expect(asset!.lastPreventiveMaintenance).toBeDefined();
    });

    it('should throw if work order not found', async () => {
      await expect(service.completeWorkOrder('non-existent', {}))
        .rejects.toThrow('Work order not found');
    });

    it('should deduct spare-part stock and create usage record for one part', async () => {
      seedAsset('asset-1', { status: 'active' });
      seedSparePart('sp-1', { stockQuantity: 20 });
      seedSettings();

      const wo = await service.createWorkOrder({
        assetId: 'asset-1', assetTag: 'AST-001', assetName: 'CNC',
        maintenanceType: 'corrective', priority: 'high',
        title: 'Fix bearing', scheduledDate: new Date(), estimatedDurationMinutes: 60,
        tasks: [{ description: 'Replace', stepNumber: 1 }],
        assignedTo: 'u', assignedToName: 'U',
      } as any);

      await service.startWorkOrder(wo.id);
      await service.completeWorkOrder(wo.id, {
        partsUsed: [
          { sparePartId: 'sp-1', sparePartCode: 'SP-1', sparePartName: 'Bearing', quantity: 3, unitCost: 10, totalCost: 30 },
        ],
        actualCost: 30,
      });

      const part = mockStore.data[COLLECTIONS.SPARE_PARTS]!['sp-1']!;
      expect(part.stockQuantity).toBe(17);

      const usageRecords = getSparePartUsageRecords();
      expect(usageRecords).toHaveLength(1);
      expect(usageRecords[0].sparePartId).toBe('sp-1');
      expect(usageRecords[0].quantityUsed).toBe(3);
      expect(usageRecords[0].workOrderId).toBe(wo.id);

      const updated = await service.getWorkOrderById(wo.id);
      expect(updated!.status).toBe('completed');
      expect(updated!.partsUsed).toHaveLength(1);
    });

    it('should deduct multiple spare parts atomically', async () => {
      seedAsset('asset-1', { status: 'active' });
      seedSparePart('sp-1', { stockQuantity: 20 });
      seedSparePart('sp-2', { stockQuantity: 10 });
      seedSettings();

      const wo = await service.createWorkOrder({
        assetId: 'asset-1', assetTag: 'AST-001', assetName: 'CNC',
        maintenanceType: 'corrective', priority: 'high',
        title: 'Overhaul', scheduledDate: new Date(), estimatedDurationMinutes: 120,
        tasks: [{ description: 'Full overhaul', stepNumber: 1 }],
        assignedTo: 'u', assignedToName: 'U',
      } as any);

      await service.startWorkOrder(wo.id);
      await service.completeWorkOrder(wo.id, {
        partsUsed: [
          { sparePartId: 'sp-1', sparePartCode: 'SP-1', sparePartName: 'Bearing', quantity: 2, unitCost: 10, totalCost: 20 },
          { sparePartId: 'sp-2', sparePartCode: 'SP-2', sparePartName: 'Seal', quantity: 5, unitCost: 5, totalCost: 25 },
        ],
      });

      expect(mockStore.data[COLLECTIONS.SPARE_PARTS]!['sp-1']!.stockQuantity).toBe(18);
      expect(mockStore.data[COLLECTIONS.SPARE_PARTS]!['sp-2']!.stockQuantity).toBe(5);

      const usageRecords = getSparePartUsageRecords();
      expect(usageRecords).toHaveLength(2);
    });

    it('should throw when spare-part stock is insufficient', async () => {
      seedAsset('asset-1', { status: 'active' });
      seedSparePart('sp-1', { stockQuantity: 2 });
      seedSettings();

      const wo = await service.createWorkOrder({
        assetId: 'asset-1', assetTag: 'AST-001', assetName: 'CNC',
        maintenanceType: 'corrective', priority: 'high',
        title: 'Fix', scheduledDate: new Date(), estimatedDurationMinutes: 60,
        tasks: [{ description: 'Fix', stepNumber: 1 }],
        assignedTo: 'u', assignedToName: 'U',
      } as any);

      await service.startWorkOrder(wo.id);

      await expect(
        service.completeWorkOrder(wo.id, {
          partsUsed: [
            { sparePartId: 'sp-1', sparePartCode: 'SP-1', sparePartName: 'Bearing', quantity: 5, unitCost: 10, totalCost: 50 },
          ],
        }),
      ).rejects.toThrow('Insufficient stock for spare part SP-1: have 2, need 5');

      // Work order must NOT be completed
      const woData = mockStore.data[COLLECTIONS.MAINTENANCE_WORK_ORDERS]![wo.id]!;
      expect(woData.status).toBe('in_progress');

      // Stock must NOT be deducted
      expect(mockStore.data[COLLECTIONS.SPARE_PARTS]!['sp-1']!.stockQuantity).toBe(2);
    });

    it('should allow negative stock when allowNegativeStock setting is true', async () => {
      seedAsset('asset-1', { status: 'active' });
      seedSparePart('sp-1', { stockQuantity: 2 });
      seedSettings({ allowNegativeStock: true });

      const wo = await service.createWorkOrder({
        assetId: 'asset-1', assetTag: 'AST-001', assetName: 'CNC',
        maintenanceType: 'corrective', priority: 'high',
        title: 'Fix', scheduledDate: new Date(), estimatedDurationMinutes: 60,
        tasks: [{ description: 'Fix', stepNumber: 1 }],
        assignedTo: 'u', assignedToName: 'U',
      } as any);

      await service.startWorkOrder(wo.id);
      await service.completeWorkOrder(wo.id, {
        partsUsed: [
          { sparePartId: 'sp-1', sparePartCode: 'SP-1', sparePartName: 'Bearing', quantity: 5, unitCost: 10, totalCost: 50 },
        ],
      });

      expect(mockStore.data[COLLECTIONS.SPARE_PARTS]!['sp-1']!.stockQuantity).toBe(-3);

      const updated = await service.getWorkOrderById(wo.id);
      expect(updated!.status).toBe('completed');
    });

    it('should skip parts with missing sparePartId', async () => {
      seedAsset('asset-1', { status: 'active' });
      seedSettings();

      const wo = await service.createWorkOrder({
        assetId: 'asset-1', assetTag: 'AST-001', assetName: 'CNC',
        maintenanceType: 'preventive', priority: 'medium',
        title: 'PM', scheduledDate: new Date(), estimatedDurationMinutes: 30,
        tasks: [{ description: 'Check', stepNumber: 1 }],
        assignedTo: 'u', assignedToName: 'U',
      } as any);

      await service.startWorkOrder(wo.id);
      await service.completeWorkOrder(wo.id, {
        partsUsed: [
          { sparePartId: '', sparePartCode: '', sparePartName: 'Misc', quantity: 1, unitCost: 0, totalCost: 0 },
        ],
      });

      const updated = await service.getWorkOrderById(wo.id);
      expect(updated!.status).toBe('completed');

      const usageRecords = getSparePartUsageRecords();
      expect(usageRecords).toHaveLength(0);
    });

    it('should throw when spare part document not found', async () => {
      seedAsset('asset-1', { status: 'active' });
      seedSettings();

      const wo = await service.createWorkOrder({
        assetId: 'asset-1', assetTag: 'AST-001', assetName: 'CNC',
        maintenanceType: 'corrective', priority: 'high',
        title: 'Fix', scheduledDate: new Date(), estimatedDurationMinutes: 60,
        tasks: [{ description: 'Fix', stepNumber: 1 }],
        assignedTo: 'u', assignedToName: 'U',
      } as any);

      await service.startWorkOrder(wo.id);

      await expect(
        service.completeWorkOrder(wo.id, {
          partsUsed: [
            { sparePartId: 'non-existent', sparePartCode: 'SP-X', sparePartName: 'Ghost', quantity: 1, unitCost: 10, totalCost: 10 },
          ],
        }),
      ).rejects.toThrow('Spare part not found: non-existent');
    });

    it('should prevent duplicate completion (concurrent guard)', async () => {
      seedAsset('asset-1', { status: 'active' });
      seedSettings();

      const wo = await service.createWorkOrder({
        assetId: 'asset-1', assetTag: 'AST-001', assetName: 'CNC',
        maintenanceType: 'preventive', priority: 'medium',
        title: 'PM', scheduledDate: new Date(), estimatedDurationMinutes: 30,
        tasks: [{ description: 'Check', stepNumber: 1 }],
        assignedTo: 'u', assignedToName: 'U',
      } as any);

      await service.startWorkOrder(wo.id);
      await service.completeWorkOrder(wo.id, { completionNotes: 'First' });

      await expect(
        service.completeWorkOrder(wo.id, { completionNotes: 'Second' }),
      ).rejects.toThrow('Only in-progress work orders can be completed');
    });

    it('should create audit log entry on completion with parts', async () => {
      seedAsset('asset-1', { status: 'active' });
      seedSparePart('sp-1', { stockQuantity: 10 });
      seedSettings();

      const wo = await service.createWorkOrder({
        assetId: 'asset-1', assetTag: 'AST-001', assetName: 'CNC',
        maintenanceType: 'corrective', priority: 'high',
        title: 'Fix', scheduledDate: new Date(), estimatedDurationMinutes: 60,
        tasks: [{ description: 'Fix', stepNumber: 1 }],
        assignedTo: 'u', assignedToName: 'U',
      } as any);

      await service.startWorkOrder(wo.id);
      await service.completeWorkOrder(wo.id, {
        partsUsed: [
          { sparePartId: 'sp-1', sparePartCode: 'SP-1', sparePartName: 'Bearing', quantity: 2, unitCost: 10, totalCost: 20 },
        ],
      });

      const audits = getAuditLogs();
      const completeAudit = audits.find((a) => a.action === 'complete');
      expect(completeAudit).toBeDefined();
      expect(completeAudit!.resource).toBe(COLLECTIONS.MAINTENANCE_WORK_ORDERS);
    });
  });

  describe('cancelWorkOrder', () => {
    it('should cancel a work order', async () => {
      const wo = await service.createWorkOrder({
        assetId: 'asset-1', assetTag: 'T', assetName: 'N',
        maintenanceType: 'preventive', priority: 'medium',
        title: 'PM', scheduledDate: new Date(), estimatedDurationMinutes: 30,
        tasks: [{ description: 'Check', stepNumber: 1 }],
        assignedTo: 'u', assignedToName: 'U',
      } as any);

      await service.cancelWorkOrder(wo.id);

      const updated = await service.getWorkOrderById(wo.id);
      expect(updated!.status).toBe('cancelled');
    });
  });

  describe('getMetrics', () => {
    it('should return metrics with correct MTBF/MTTR for corrective orders', async () => {
      seedWorkOrder('wo-1', { status: 'completed', maintenanceType: 'corrective', downtimeHours: 8, actualCost: 200 });
      seedWorkOrder('wo-2', { status: 'completed', maintenanceType: 'corrective', downtimeHours: 4, actualCost: 100 });
      seedWorkOrder('wo-3', { status: 'completed', maintenanceType: 'preventive', downtimeHours: 0, actualCost: 50 });
      seedWorkOrder('wo-4', { status: 'scheduled', maintenanceType: 'preventive' });
      seedWorkOrder('wo-5', { status: 'in_progress', maintenanceType: 'corrective' });

      seedAsset('asset-1', { status: 'active' });
      seedAsset('asset-2', { status: 'maintenance' });
      seedAsset('asset-3', { status: 'breakdown' });

      const metrics = await service.getMetrics();

      expect(metrics.totalAssets).toBe(3);
      expect(metrics.activeAssets).toBe(1);
      expect(metrics.assetsInMaintenance).toBe(1);
      expect(metrics.assetsDown).toBe(1);
      expect(metrics.openWorkOrders).toBe(2);
      expect(metrics.completedThisMonth).toBe(3);
      // MTTR = (8 + 4) / 2 = 6
      expect(metrics.mttr).toBe(6);
      // MTBF = 6 * 8 = 48
      expect(metrics.mtbf).toBe(48);
      // Preventive ratio = 1/3 = 33%
      expect(metrics.preventiveRatio).toBe(33);
      expect(metrics.monthlyCost).toBe(350);
    });

    it('should derive asset counters from the assets collection, not work orders', async () => {
      seedWorkOrder('wo-1', { status: 'completed', maintenanceType: 'preventive' });
      seedWorkOrder('wo-2', { status: 'in_progress', maintenanceType: 'corrective' });

      seedAsset('asset-1', { status: 'active' });
      seedAsset('asset-2', { status: 'active' });
      seedAsset('asset-3', { status: 'retired' });

      const metrics = await service.getMetrics();

      expect(metrics.totalAssets).toBe(3);
      expect(metrics.activeAssets).toBe(2);
      expect(metrics.assetsInMaintenance).toBe(0);
      expect(metrics.assetsDown).toBe(0);
      expect(metrics.openWorkOrders).toBe(1);
    });

    it('should expose which assets are down (id, tag, name)', async () => {
      seedAsset('asset-down-1', { status: 'breakdown', assetTag: 'AST-DOWN-1', name: 'Compressor 1' });
      seedAsset('asset-down-2', { status: 'breakdown', assetTag: 'AST-DOWN-2', name: 'Pump 2' });
      seedAsset('asset-ok', { status: 'active', assetTag: 'AST-OK-1', name: 'Lathe 1' });
      seedAsset('asset-maint', { status: 'maintenance', assetTag: 'AST-M-1', name: 'Mill 1' });

      const metrics = await service.getMetrics();

      expect(metrics.assetsDown).toBe(2);
      expect(metrics.downAssets).toEqual([
        { id: 'asset-down-1', assetTag: 'AST-DOWN-1', name: 'Compressor 1' },
        { id: 'asset-down-2', assetTag: 'AST-DOWN-2', name: 'Pump 2' },
      ]);
    });

    it('should return an empty down-asset list when nothing is down', async () => {
      seedAsset('asset-1', { status: 'active' });

      const metrics = await service.getMetrics();

      expect(metrics.assetsDown).toBe(0);
      expect(metrics.downAssets).toEqual([]);
    });

    it('should expose which work orders are open and which are overdue', async () => {
      seedWorkOrder('wo-open-1', {
        status: 'scheduled',
        workOrderNumber: 'WO-OPEN-1',
        title: 'Fix pump',
        assetTag: 'AST-P1',
        assetName: 'Pump 1',
        scheduledDate: new Date('2026-12-01T00:00:00Z'),
      });
      seedWorkOrder('wo-over-1', {
        status: 'scheduled',
        workOrderNumber: 'WO-OVER-1',
        title: 'Fix valve',
        assetTag: 'AST-V1',
        assetName: 'Valve 1',
        scheduledDate: new Date('2026-01-05T00:00:00Z'),
      });
      seedWorkOrder('wo-prog-1', {
        status: 'in_progress',
        workOrderNumber: 'WO-PROG-1',
        title: 'Overhaul motor',
        assetTag: 'AST-M9',
        assetName: 'Motor 9',
      });
      seedWorkOrder('wo-done-1', { status: 'completed', workOrderNumber: 'WO-DONE-1' });
      seedAsset('asset-1', { status: 'active' });

      const metrics = await service.getMetrics();

      expect(metrics.openWorkOrders).toBe(3);
      expect(metrics.overdueWorkOrders).toBe(1);
      expect(metrics.openWorkOrderItems.map((w) => w.workOrderNumber).sort()).toEqual(
        ['WO-OPEN-1', 'WO-OVER-1', 'WO-PROG-1'].sort(),
      );
      expect(metrics.overdueWorkOrderItems).toHaveLength(1);
      expect(metrics.overdueWorkOrderItems[0]).toMatchObject({
        id: 'wo-over-1',
        workOrderNumber: 'WO-OVER-1',
        title: 'Fix valve',
        assetTag: 'AST-V1',
        assetName: 'Valve 1',
        status: 'scheduled',
      });
      // Completed orders are not listed as open
      expect(metrics.openWorkOrderItems.some((w) => w.workOrderNumber === 'WO-DONE-1')).toBe(false);
    });

    it('should default costCurrency to SAR with a YYYY-MM costPeriod when no settings exist', async () => {
      seedAsset('asset-1', { status: 'active' });

      const metrics = await service.getMetrics();

      expect(metrics.costCurrency).toBe('SAR');
      expect(metrics.costPeriod).toMatch(/^\d{4}-\d{2}$/);
      const now = new Date();
      expect(metrics.costPeriod).toBe(
        `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`,
      );
    });

    it('should read costCurrency from accounting settings when configured', async () => {
      seedAsset('asset-1', { status: 'active' });
      seedAccountingSettings({ currency: 'EGP' });

      const metrics = await service.getMetrics();

      expect(metrics.costCurrency).toBe('EGP');
    });

    it('should fall back to SAR when accounting settings carry no currency', async () => {
      seedAsset('asset-1', { status: 'active' });
      seedAccountingSettings({ autoPostEnabled: true });

      const metrics = await service.getMetrics();

      expect(metrics.costCurrency).toBe('SAR');
    });
  });
});
