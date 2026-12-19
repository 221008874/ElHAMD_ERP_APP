import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';

const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  docCounter: 0,
  calls: [] as string[],
}));

const mockTimestamp = new Date('2026-06-21T00:00:00Z');

const mockAuthCtx = vi.hoisted(() => ({
  userId: 'user-9',
  userEmail: 'operator@test.com',
  roleId: 'admin',
  permissions: ['assets:read', 'assets:write', 'maintenance:read', 'maintenance:write'] as any,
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
  let activeConstraints: { field: string; op: string; value: unknown }[] = [];

  function genId() {
    mockStore.docCounter++;
    return `mock-${mockStore.docCounter}`;
  }

  // Real Firestore applies the query's limit(); the mock keeps it as a marker so
  // display slices in the service are actually observable in tests.
  function rawLimit(qObj: Record<string, unknown>): number | null {
    const raw = qObj.rawConstraints;
    if (!Array.isArray(raw)) return null;
    const marker = raw.find((c) => c && typeof c === 'object' && '__limit' in (c as Record<string, unknown>));
    const value = marker ? (marker as { __limit?: number }).__limit : undefined;
    return typeof value === 'number' ? value : null;
  }

  function withoutDeletes(data: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(data)) {
      if (v !== undefined) out[k] = v;
    }
    return out;
  }

  function mergeDoc(
    ref: { col: string; id: string },
    data: Record<string, unknown>,
  ) {
    const patch = withoutDeletes(data);
    if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
    const current = mockStore.data[ref.col]![ref.id] ?? {};
    const next: Record<string, unknown> = { ...current };
    for (const k of Object.keys(patch)) next[k] = patch[k];
    for (const k of Object.keys(data)) {
      if (data[k] === undefined) delete next[k];
    }
    next.createdAt = next.createdAt ?? mockTimestamp;
    next.updatedAt = mockTimestamp;
    mockStore.data[ref.col]![ref.id] = next;
  }

  function comparable(value: unknown): unknown {
    if (value != null && typeof (value as { toDate?: () => Date }).toDate === 'function') {
      return (value as { toDate: () => Date }).toDate().getTime();
    }
    if (value instanceof Date) return value.getTime();
    return value;
  }

  function matchesConstraints(docVal: Record<string, unknown>): boolean {
    for (const c of activeConstraints) {
      const actual = comparable(docVal[c.field]);
      const expected = comparable(c.value);
      if (c.op === '==') {
        if (actual !== expected) return false;
      } else if (c.op === 'in') {
        const arr = c.value as unknown[];
        if (!arr.includes(docVal[c.field])) return false;
      } else if (c.op === '<') {
        if (!((actual as number) < (expected as number))) return false;
      } else if (c.op === '<=') {
        if (!((actual as number) <= (expected as number))) return false;
      } else if (c.op === '>') {
        if (!((actual as number) > (expected as number))) return false;
      } else if (c.op === '>=') {
        if (!((actual as number) >= (expected as number))) return false;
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
      const limit = rawLimit(qObj);
      if (limit != null) entries = entries.slice(0, limit);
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
    getCountFromServer: vi.fn(async (q: unknown) => {
      activeConstraints = [];
      const qObj = q as Record<string, unknown>;
      const colName = (qObj.col as string) || (qObj.collectionName as string);
      if (qObj.constraints && Array.isArray(qObj.constraints)) {
        activeConstraints = qObj.constraints as { field: string; op: string; value: unknown }[];
      }
      const colData = mockStore.data[colName];
      const entries = colData ? Object.entries(colData) : [];
      const matched = activeConstraints.length === 0
        ? entries
        : entries.filter(([, d]) => matchesConstraints(d as Record<string, unknown>));
      return { data: () => ({ count: matched.length }) };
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
      mergeDoc(ref, data);
    }),
    deleteDoc: vi.fn(async () => {}),
    setDoc: vi.fn(async (ref: { col: string; id: string }, data: Record<string, unknown>) => {
      if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
      mockStore.data[ref.col]![ref.id] = {
        ...withoutDeletes(data),
        createdAt: mockTimestamp,
        updatedAt: mockTimestamp,
      };
    }),
    query: vi.fn((colRef: { id: string }, ...constraints: unknown[]) => {
      const parsedConstraints: { field: string; op: string; value: unknown }[] = [];
      for (const c of constraints) {
        if (c && typeof c === 'object' && 'field' in (c as Record<string, unknown>) && 'op' in (c as Record<string, unknown>)) {
          parsedConstraints.push(c as { field: string; op: string; value: unknown });
        }
      }
      return { col: colRef.id, collectionName: colRef.id, constraints: parsedConstraints, rawConstraints: constraints };
    }),
    where: vi.fn((field: string, op: string, value: unknown) => ({ field, op, value })),
    orderBy: vi.fn((_field: string, _dir?: string) => ({})),
    limit: vi.fn((n: number) => ({ __limit: n })),
    startAfter: vi.fn((_cursor: unknown) => ({})),
    serverTimestamp: vi.fn(() => mockTimestamp),
    // Real Firestore removes the key on deleteField(); the update helpers below
    // strip undefined values so a field is truly absent again after a rollback.
    deleteField: vi.fn(() => undefined),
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
            mockStore.data[ref.col]![ref.id] = {
              ...withoutDeletes(data),
              createdAt: mockTimestamp,
              updatedAt: mockTimestamp,
            };
          },
          update: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
            mergeDoc(ref, data);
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
              mockStore.data[ref.col]![ref.id] = {
                ...withoutDeletes(data),
                createdAt: mockTimestamp,
                updatedAt: mockTimestamp,
              };
            });
          },
          update: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
            ops.push(() => mergeDoc(ref, data));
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

function monthDate(day: number): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), day, 12, 0, 0);
}

function lastMonthDate(day: number): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth() - 1, day, 12, 0, 0);
}

describe('MaintenanceService', () => {
  let service: InstanceType<typeof MaintenanceService>;

  // Separation of duties: the operator running the tests (user-9) is not the
  // planner who raises the work orders it is allowed to sign off.
  async function createWorkOrderAsPlanner(data: Record<string, unknown>) {
    const previous = mockAuthCtx.userId;
    mockAuthCtx.userId = 'planner-1';
    try {
      return await service.createWorkOrder(data as any);
    } finally {
      mockAuthCtx.userId = previous;
    }
  }

  beforeEach(() => {
    vi.useRealTimers();
    mockStore.data = {};
    mockStore.docCounter = 0;
    mockStore.calls = [];
    mockAuthCtx.userId = 'user-9';
    mockAuthCtx.permissions = ['assets:read', 'assets:write', 'maintenance:read', 'maintenance:write'];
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

  describe('generateWorkOrder', () => {    it('should create a work order from a plan and increment counter', async () => {
      const plan = await service.createPlan({
        assetId: 'asset-1', assetTag: 'AST-001', assetName: 'CNC Machine',
        maintenanceType: 'preventive', frequency: 'monthly',
        nextScheduledDate: new Date('2026-06-01'),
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
      seedAsset('asset-1', { status: 'active' });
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
      seedAsset('asset-1', { status: 'active' });
      const wo = await service.createWorkOrder({
        assetId: 'asset-1', assetTag: 'T', assetName: 'N',
        maintenanceType: 'preventive', priority: 'medium',
        title: 'PM', scheduledDate: mockTimestamp, estimatedDurationMinutes: 30,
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
      // Raising a work order checks that its asset document exists, so seed it
      // first; the same document is what the completion batch update touches.
      const assetCol = COLLECTIONS.ASSETS;
      if (!mockStore.data[assetCol]) mockStore.data[assetCol] = {};
      mockStore.data[assetCol]['asset-1'] = {
        id: 'asset-1', status: 'active', operatingHours: 0,
        createdAt: mockTimestamp, updatedAt: mockTimestamp,
      };

      const wo = await createWorkOrderAsPlanner({
        assetId: 'asset-1', assetTag: 'T', assetName: 'N',
        maintenanceType: 'preventive', priority: 'medium',
        title: 'PM', scheduledDate: mockTimestamp, estimatedDurationMinutes: 30,
        tasks: [{ description: 'Check', stepNumber: 1 }],
        assignedTo: 'u', assignedToName: 'U',
      } as any);

      await service.startWorkOrder(wo.id);
      await service.completeWorkOrder(wo.id, {
        completionNotes: 'All done',
        actualCost: 150,
        downtimeHours: 2,
        actualDurationMinutes: 180,
      });

      const updated = await service.getWorkOrderById(wo.id);
      expect(updated!.status).toBe('completed');
      expect(updated!.completionNotes).toBe('All done');
      expect(updated!.actualCost).toBe(150);
      expect(updated!.downtimeHours).toBe(2);
      expect(updated!.actualDurationMinutes).toBe(180);

      const asset = mockStore.data[assetCol]['asset-1'];
      expect(asset!.lastPreventiveMaintenance).toBeDefined();
    });

    it('should complete when assetId is a free-text tag resolving to no asset (skips dates touch)', async () => {
      // The UI captures assetTag as free text, so assetId may match no asset
      // document at all. Completion must still succeed (real-SDK update on a
      // missing doc throws 'No document to update'). Raising the order does
      // require the asset document to exist, so seed one only for the raise and
      // drop it before start/complete to keep the no-asset scenario intact.
      seedAsset('FREE-TAG-123');
      const wo = await createWorkOrderAsPlanner({
        assetId: 'FREE-TAG-123', assetTag: 'FREE-TAG-123', assetName: 'N',
        maintenanceType: 'preventive', priority: 'medium',
        title: 'PM', scheduledDate: mockTimestamp, estimatedDurationMinutes: 30,
        tasks: [{ description: 'Check', stepNumber: 1 }],
        assignedTo: 'u', assignedToName: 'U',
      } as any);
      delete mockStore.data[COLLECTIONS.ASSETS]!['FREE-TAG-123'];

      await service.startWorkOrder(wo.id);
      await service.completeWorkOrder(wo.id, { completionNotes: 'done' });

      const updated = await service.getWorkOrderById(wo.id);
      expect(updated!.status).toBe('completed');
    });

    it('should resolve a tag assetId to the tagged asset doc for PM dates', async () => {
      seedAsset('asset-9', { assetTag: 'TAG-77' });
      // Raising the order checks the raw assetId as a document id, so seed a
      // placeholder document for the raise only; afterwards completion must
      // resolve the tag to the tagged asset doc instead.
      seedAsset('TAG-77');
      const wo = await createWorkOrderAsPlanner({
        assetId: 'TAG-77', assetTag: 'TAG-77', assetName: 'N',
        maintenanceType: 'preventive', priority: 'medium',
        title: 'PM', scheduledDate: mockTimestamp, estimatedDurationMinutes: 30,
        tasks: [{ description: 'Check', stepNumber: 1 }],
        assignedTo: 'u', assignedToName: 'U',
      } as any);
      delete mockStore.data[COLLECTIONS.ASSETS]!['TAG-77'];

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

      const wo = await createWorkOrderAsPlanner({
        assetId: 'asset-1', assetTag: 'AST-001', assetName: 'CNC',
        maintenanceType: 'corrective', priority: 'high',
        title: 'Fix bearing', scheduledDate: mockTimestamp, estimatedDurationMinutes: 60,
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

      const wo = await createWorkOrderAsPlanner({
        assetId: 'asset-1', assetTag: 'AST-001', assetName: 'CNC',
        maintenanceType: 'corrective', priority: 'high',
        title: 'Overhaul', scheduledDate: mockTimestamp, estimatedDurationMinutes: 120,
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

      const wo = await createWorkOrderAsPlanner({
        assetId: 'asset-1', assetTag: 'AST-001', assetName: 'CNC',
        maintenanceType: 'corrective', priority: 'high',
        title: 'Fix', scheduledDate: mockTimestamp, estimatedDurationMinutes: 60,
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

      const wo = await createWorkOrderAsPlanner({
        assetId: 'asset-1', assetTag: 'AST-001', assetName: 'CNC',
        maintenanceType: 'corrective', priority: 'high',
        title: 'Fix', scheduledDate: mockTimestamp, estimatedDurationMinutes: 60,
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

      const wo = await createWorkOrderAsPlanner({
        assetId: 'asset-1', assetTag: 'AST-001', assetName: 'CNC',
        maintenanceType: 'preventive', priority: 'medium',
        title: 'PM', scheduledDate: mockTimestamp, estimatedDurationMinutes: 30,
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

      const wo = await createWorkOrderAsPlanner({
        assetId: 'asset-1', assetTag: 'AST-001', assetName: 'CNC',
        maintenanceType: 'corrective', priority: 'high',
        title: 'Fix', scheduledDate: mockTimestamp, estimatedDurationMinutes: 60,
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

      const wo = await createWorkOrderAsPlanner({
        assetId: 'asset-1', assetTag: 'AST-001', assetName: 'CNC',
        maintenanceType: 'preventive', priority: 'medium',
        title: 'PM', scheduledDate: mockTimestamp, estimatedDurationMinutes: 30,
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

      const wo = await createWorkOrderAsPlanner({
        assetId: 'asset-1', assetTag: 'AST-001', assetName: 'CNC',
        maintenanceType: 'corrective', priority: 'high',
        title: 'Fix', scheduledDate: mockTimestamp, estimatedDurationMinutes: 60,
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
      seedAsset('asset-1', { status: 'active' });
      const wo = await service.createWorkOrder({
        assetId: 'asset-1', assetTag: 'T', assetName: 'N',
        maintenanceType: 'preventive', priority: 'medium',
        title: 'PM', scheduledDate: mockTimestamp, estimatedDurationMinutes: 30,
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
      seedWorkOrder('wo-1', { status: 'completed', maintenanceType: 'corrective', downtimeHours: 8, actualCost: 200, completedDate: monthDate(2) });
      seedWorkOrder('wo-2', { status: 'completed', maintenanceType: 'corrective', downtimeHours: 4, actualCost: 100, completedDate: monthDate(12) });
      seedWorkOrder('wo-3', { status: 'completed', maintenanceType: 'preventive', downtimeHours: 0, actualCost: 50, completedDate: monthDate(20) });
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
      // MTBF = the single real gap between the two failures of asset-1
      // (2nd -> 12th of this month = 240 hours)
      expect(metrics.mtbf).toBe(240);
      expect(metrics.mtbfSampleSize).toBe(1);
      // Preventive ratio = 1/3 = 33%
      expect(metrics.preventiveRatio).toBe(33);
      expect(metrics.monthlyCost).toBe(350);
      expect(metrics.downtimeHours).toBe(12);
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
      // Dates are RELATIVE to now: hardcoded calendar dates silently flipped
      // from "upcoming" to "overdue" as time passed, failing this test on a
      // date rather than a regression.
      const futureDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
      const pastDate = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      seedWorkOrder('wo-open-1', {
        status: 'scheduled',
        workOrderNumber: 'WO-OPEN-1',
        title: 'Fix pump',
        assetTag: 'AST-P1',
        assetName: 'Pump 1',
        scheduledDate: futureDate,
      });
      seedWorkOrder('wo-over-1', {
        status: 'scheduled',
        workOrderNumber: 'WO-OVER-1',
        title: 'Fix valve',
        assetTag: 'AST-V1',
        assetName: 'Valve 1',
        scheduledDate: pastDate,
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

    it('should report an UNKNOWN costCurrency when no settings exist, never a guessed code', async () => {
      // It used to default to the literal 'SAR'. The whole point of this fix is
      // that the company currency is configuration: on an EGP deployment a
      // hardcoded SAR labelled every maintenance cost with the wrong currency
      // while the settings page said EGP. Absent now means absent.
      seedAsset('asset-1', { status: 'active' });

      const metrics = await service.getMetrics();

      expect(metrics.costCurrency).toBe('');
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

    it('should leave costCurrency unknown when accounting settings carry no currency', async () => {
      seedAsset('asset-1', { status: 'active' });
      seedAccountingSettings({ autoPostEnabled: true });

      const metrics = await service.getMetrics();

      expect(metrics.costCurrency).toBe('');
    });

    it('should scope completedThisMonth, monthlyCost and preventiveRatio to the current month', async () => {
      seedWorkOrder('wo-this', {
        status: 'completed', maintenanceType: 'preventive', actualCost: 100,
        completedDate: monthDate(5),
      });
      seedWorkOrder('wo-prev', {
        status: 'completed', maintenanceType: 'corrective', actualCost: 900,
        completedDate: lastMonthDate(5),
      });
      seedWorkOrder('wo-undated', { status: 'completed', maintenanceType: 'corrective', actualCost: 777 });
      seedAsset('asset-1', { status: 'active' });

      const metrics = await service.getMetrics();

      expect(metrics.completedThisMonth).toBe(1);
      expect(metrics.monthlyCost).toBe(100);
      expect(metrics.preventiveRatio).toBe(100);
    });

    it('should count open and overdue work orders beyond the display slice', async () => {
      for (let i = 0; i < 120; i++) {
        seedWorkOrder(`wo-open-${i}`, {
          status: 'scheduled',
          workOrderNumber: `WO-${i}`,
          scheduledDate: monthDate(28),
        });
      }
      seedAsset('asset-1', { status: 'active' });

      const metrics = await service.getMetrics();

      expect(metrics.openWorkOrders).toBe(120);
      expect(metrics.openWorkOrderItems.length).toBeGreaterThan(0);
    });

    it('should report zero availability when there is no operable fleet', async () => {
      const metrics = await service.getMetrics();

      expect(metrics.availability).toBe(0);
      expect(metrics.mtbf).toBe(0);
      expect(metrics.mtbfSampleSize).toBe(0);
    });

    it('should derive availability from recorded downtime against the elapsed month', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(2026, 5, 15, 0, 0, 0));

      seedWorkOrder('wo-c1', { status: 'completed', maintenanceType: 'corrective', downtimeHours: 8, completedDate: new Date(2026, 5, 2) });
      seedWorkOrder('wo-c2', { status: 'completed', maintenanceType: 'corrective', downtimeHours: 4, completedDate: new Date(2026, 5, 12) });
      seedAsset('asset-1', { status: 'active' });
      seedAsset('asset-2', { status: 'maintenance' });
      seedAsset('asset-3', { status: 'breakdown' });

      const metrics = await service.getMetrics();

      // 14 elapsed days x 3 operable assets = 1008 fleet hours, 12 recorded down
      expect(metrics.downtimeHours).toBe(12);
      expect(metrics.availability).toBe(98.81);
      expect(metrics.costPeriod).toBe('2026-06');
    });

    it('should clamp availability at zero when recorded downtime exceeds the elapsed fleet hours', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(2026, 5, 2, 2, 0, 0));

      seedWorkOrder('wo-c1', { status: 'completed', maintenanceType: 'corrective', downtimeHours: 500, completedDate: new Date(2026, 5, 1, 12) });
      seedAsset('asset-1', { status: 'active' });

      const metrics = await service.getMetrics();

      expect(metrics.availability).toBe(0);
    });

    it('should compute MTBF only from consecutive failures of the same asset', async () => {
      seedWorkOrder('f-a1', { status: 'completed', maintenanceType: 'corrective', assetId: 'asset-1', completedDate: new Date(2026, 5, 1, 0) });
      seedWorkOrder('f-a2', { status: 'completed', maintenanceType: 'emergency', assetId: 'asset-1', completedDate: new Date(2026, 5, 6, 0) });
      seedWorkOrder('f-a3', { status: 'completed', maintenanceType: 'corrective', assetId: 'asset-1', completedDate: new Date(2026, 5, 11, 0) });
      // A different asset's single failure contributes no interval
      seedWorkOrder('f-b1', { status: 'completed', maintenanceType: 'corrective', assetId: 'asset-2', completedDate: new Date(2026, 5, 3, 0) });
      // Preventive work is not a failure
      seedWorkOrder('f-p1', { status: 'completed', maintenanceType: 'preventive', assetId: 'asset-2', completedDate: new Date(2026, 5, 8, 0) });
      seedAsset('asset-1', { status: 'active' });

      const metrics = await service.getMetrics();

      expect(metrics.mtbfSampleSize).toBe(2);
      expect(metrics.mtbf).toBe(120);
    });

    it('should report no MTBF sample when an asset has only one failure', async () => {
      seedWorkOrder('f-a1', { status: 'completed', maintenanceType: 'corrective', assetId: 'asset-1', completedDate: new Date(2026, 5, 1, 0) });
      seedAsset('asset-1', { status: 'active' });

      const metrics = await service.getMetrics();

      expect(metrics.mtbf).toBe(0);
      expect(metrics.mtbfSampleSize).toBe(0);
    });
  });

  describe('generateDueWorkOrders', () => {
    it('should generate a work order for a due calendar plan', async () => {
      seedPlan('plan-1', { nextScheduledDate: new Date('2020-01-01') });

      const result = await service.generateDueWorkOrders();

      expect(result.created).toHaveLength(1);
      expect(result.created[0].maintenancePlanId).toBe('plan-1');
      expect(result.evaluatedPlans).toBe(1);
      expect(result.skippedPlans).toEqual([]);
      expect(result.failures).toEqual([]);
    });

    it('should skip a plan whose due date is in the future', async () => {
      seedPlan('plan-1', { nextScheduledDate: new Date(Date.now() + 86_400_000 * 30) });

      const result = await service.generateDueWorkOrders();

      expect(result.created).toHaveLength(0);
      expect(result.skippedPlans).toEqual(['MP-20260621-001']);
    });

    it('should skip a plan that already has an open work order', async () => {
      seedPlan('plan-1', { nextScheduledDate: new Date('2020-01-01') });
      seedWorkOrder('wo-open', { maintenancePlanId: 'plan-1', status: 'scheduled' });

      const result = await service.generateDueWorkOrders();

      expect(result.created).toHaveLength(0);
      expect(result.skippedPlans).toEqual(['MP-20260621-001']);
    });

    it('should ignore plans that are not active', async () => {
      seedPlan('plan-1', { nextScheduledDate: new Date('2020-01-01'), isActive: false });

      const result = await service.generateDueWorkOrders();

      expect(result.evaluatedPlans).toBe(0);
      expect(result.created).toHaveLength(0);
    });

    it('should report a per-plan failure instead of swallowing it', async () => {
      seedPlan('plan-1', { nextScheduledDate: new Date('2020-01-01') });
      const spy = vi.spyOn(service, 'generatePlanCycle').mockRejectedValueOnce(
        new Error('The query requires an index'),
      );

      const result = await service.generateDueWorkOrders();

      expect(result.created).toHaveLength(0);
      expect(result.failures).toEqual([
        { planId: 'plan-1', planNumber: 'MP-20260621-001', message: 'The query requires an index' },
      ]);
      spy.mockRestore();
    });

    it('should keep generating for the other plans when one plan fails', async () => {
      seedPlan('plan-1', { nextScheduledDate: new Date('2020-01-01'), planNumber: 'MP-1' });
      seedPlan('plan-2', { nextScheduledDate: new Date('2020-01-01'), planNumber: 'MP-2' });
      const spy = vi.spyOn(service, 'generatePlanCycle')
        .mockRejectedValueOnce(new Error('boom'))
        .mockImplementationOnce(async (planId: string) => ({
          id: 'wo-generated',
          maintenancePlanId: planId,
        }) as any);

      const result = await service.generateDueWorkOrders();

      expect(result.created).toHaveLength(1);
      expect(result.failures.map((f) => f.planNumber)).toEqual(['MP-1']);
      spy.mockRestore();
    });
  });

  describe('hours_based watermark', () => {
    it('should advance lastGeneratedHours on the plan when a work order is generated', async () => {
      seedPlan('plan-1', {
        frequency: 'hours_based',
        hoursInterval: 500,
        nextScheduledDate: new Date('2026-06-01'),
        assetId: 'asset-1',
      });
      seedAsset('asset-1', { operatingHours: 1200 });

      await service.generateWorkOrder('plan-1');

      const plan = await service.getPlanById('plan-1');
      expect(plan!.lastGeneratedHours).toBe(1200);
    });

    it('should resolve the meter through an asset tag when the plan stores a tag', async () => {
      seedPlan('plan-1', {
        frequency: 'hours_based',
        hoursInterval: 500,
        nextScheduledDate: new Date('2026-06-01'),
        assetId: 'AST-777',
      });
      seedAsset('asset-9', { assetTag: 'AST-777', operatingHours: 2400 });

      await service.generateWorkOrder('plan-1');

      const plan = await service.getPlanById('plan-1');
      expect(plan!.lastGeneratedHours).toBe(2400);
    });

    it('should not be due again until another full interval of operating hours', async () => {
      seedPlan('plan-1', {
        frequency: 'hours_based',
        hoursInterval: 500,
        lastGeneratedHours: 1000,
        nextScheduledDate: undefined,
      });
      seedAsset('asset-1', { operatingHours: 1200 });

      const result = await service.generateDueWorkOrders();

      expect(result.created).toHaveLength(0);
      expect(result.skippedPlans).toHaveLength(1);
    });

    it('should be due once the interval has elapsed since the watermark', async () => {
      seedPlan('plan-1', {
        frequency: 'hours_based',
        hoursInterval: 500,
        lastGeneratedHours: 1000,
        nextScheduledDate: new Date('2026-06-01'),
      });
      seedAsset('asset-1', { operatingHours: 1500 });

      const result = await service.generateDueWorkOrders();

      expect(result.created).toHaveLength(1);
      const plan = await service.getPlanById('plan-1');
      expect(plan!.lastGeneratedHours).toBe(1500);
    });

    it('should not be due without an interval or a readable meter', async () => {
      seedPlan('plan-1', {
        frequency: 'hours_based',
        hoursInterval: undefined,
        lastGeneratedHours: 0,
        nextScheduledDate: undefined,
      });
      seedAsset('asset-1', { operatingHours: 9000 });

      const result = await service.generateDueWorkOrders();

      expect(result.created).toHaveLength(0);
    });
  });

  describe('completeWorkOrder authorization', () => {
    async function startedWorkOrder() {
      seedAsset('asset-1', { status: 'active' });
      seedSettings();
      const wo = await createWorkOrderAsPlanner({
        assetId: 'asset-1', assetTag: 'AST-001', assetName: 'CNC',
        maintenanceType: 'corrective', priority: 'high',
        title: 'Fix', scheduledDate: mockTimestamp, estimatedDurationMinutes: 60,
        tasks: [{ description: 'Fix', stepNumber: 1 }],
      });
      await service.startWorkOrder(wo.id);
      return wo;
    }

    it('should require the maintenance:write permission in addition to assets:write', async () => {
      const wo = await startedWorkOrder();

      const { AuthorizationService } = await import('../AuthorizationService');
      vi.mocked(AuthorizationService.requireAllPermissions).mockRejectedValueOnce(
        new Error('Missing required permissions: maintenance:write'),
      );

      await expect(service.completeWorkOrder(wo.id, { completionNotes: 'done' }))
        .rejects.toThrow('Missing required permissions: maintenance:write');

      const unchanged = await service.getWorkOrderById(wo.id);
      expect(unchanged!.status).toBe('in_progress');
    });

    it('should require both permissions explicitly', async () => {
      const wo = await startedWorkOrder();
      const { AuthorizationService } = await import('../AuthorizationService');
      await service.completeWorkOrder.call(service, wo.id, {});
      expect(AuthorizationService.requireAllPermissions).toHaveBeenCalledWith(
        expect.arrayContaining(['assets:write', 'maintenance:write']),
      );
    });

    it('should refuse to complete a work order the caller created', async () => {
      const wo = await startedWorkOrder();
      mockAuthCtx.userId = (await service.getWorkOrderById(wo.id))!.createdBy;

      await expect(service.completeWorkOrder(wo.id, { completionNotes: 'mine' }))
        .rejects.toThrow('Cannot complete a work order you created');

      const unchanged = await service.getWorkOrderById(wo.id);
      expect(unchanged!.status).toBe('in_progress');
    });

    it('should let a different user complete the work order', async () => {
      const wo = await startedWorkOrder();

      await service.completeWorkOrder(wo.id, { completionNotes: 'signed off' });

      const done = await service.getWorkOrderById(wo.id);
      expect(done!.status).toBe('completed');
    });
  });

  describe('recordTaskProgress', () => {
    async function startedWorkOrder() {
      seedAsset('asset-1', { status: 'active' });
      seedSettings();
      const wo = await service.createWorkOrder({
        assetId: 'asset-1', assetTag: 'AST-001', assetName: 'CNC',
        maintenanceType: 'preventive', priority: 'medium',
        title: 'PM', scheduledDate: mockTimestamp, estimatedDurationMinutes: 30,
        tasks: [
          { description: 'Check oil', stepNumber: 1 },
          { description: 'Lubricate', stepNumber: 2 },
        ],
      } as any);
      await service.startWorkOrder(wo.id);
      return wo;
    }

    it('should record who completed the task and when', async () => {
      const wo = await startedWorkOrder();

      await service.recordTaskProgress(wo.id, 'task-1', { isCompleted: true });

      const updated = await service.getWorkOrderById(wo.id);
      const [first, second] = updated!.tasks;
      expect(first.isCompleted).toBe(true);
      expect(first.completedBy).toBe('user-9');
      expect(first.completedAt).toBeDefined();
      expect(second.isCompleted).toBe(false);
      expect(second.completedBy).toBeUndefined();
    });

    it('should clear the completion metadata when a task is un-checked', async () => {
      const wo = await startedWorkOrder();
      await service.recordTaskProgress(wo.id, 'task-1', { isCompleted: true });

      await service.recordTaskProgress(wo.id, 'task-1', { isCompleted: false });

      const updated = await service.getWorkOrderById(wo.id);
      const raw = mockStore.data[COLLECTIONS.MAINTENANCE_WORK_ORDERS]![wo.id]!;
      expect(updated!.tasks[0].isCompleted).toBe(false);
      expect('completedBy' in raw.tasks[0]).toBe(false);
      expect('completedAt' in raw.tasks[0]).toBe(false);
    });

    it('should keep the work order in progress', async () => {
      const wo = await startedWorkOrder();

      await service.recordTaskProgress(wo.id, 'task-1', { isCompleted: true });

      const updated = await service.getWorkOrderById(wo.id);
      expect(updated!.status).toBe('in_progress');
    });

    it('should write an audit entry', async () => {
      const wo = await startedWorkOrder();

      await service.recordTaskProgress(wo.id, 'task-2', { isCompleted: true });

      const audit = getAuditLogs().find((a) => a.action === 'record_task');
      expect(audit).toBeDefined();
      expect(audit!.resourceId).toBe(wo.id);
    });

    it('should reject a task that is not on the work order', async () => {
      const wo = await startedWorkOrder();

      await expect(service.recordTaskProgress(wo.id, 'task-99', { isCompleted: true }))
        .rejects.toThrow('Task not found on work order: task-99');
    });

    it('should reject a missing work order', async () => {
      await expect(service.recordTaskProgress('nope', 'task-1', { isCompleted: true }))
        .rejects.toThrow('Work order not found');
    });

    it('should reject a work order that is not in progress', async () => {
      seedAsset('asset-1', { status: 'active' });
      seedSettings();
      const wo = await service.createWorkOrder({
        assetId: 'asset-1', assetTag: 'AST-001', assetName: 'CNC',
        maintenanceType: 'preventive', priority: 'medium',
        title: 'PM', scheduledDate: mockTimestamp, estimatedDurationMinutes: 30,
        tasks: [{ description: 'Check', stepNumber: 1 }],
      } as any);

      await expect(service.recordTaskProgress(wo.id, 'task-1', { isCompleted: true }))
        .rejects.toThrow('Tasks can only be recorded on in-progress work orders');
    });
  });

  // ── Medium tranche: plan generation, work-order editing, asset lifecycle ──────

  describe('plan generation counter', () => {
    it('should start a legacy plan without a counter at 1, never NaN', async () => {
      seedPlan('plan-legacy', { planNumber: 'MP-LEGACY', workOrdersGenerated: undefined });

      await service.generateWorkOrder('plan-legacy');

      const plan = await service.getPlanById('plan-legacy');
      expect(plan!.workOrdersGenerated).toBe(1);
      expect(Number.isNaN(plan!.workOrdersGenerated)).toBe(false);
    });

    it('should read the counter from the plan inside the transaction', async () => {
      seedPlan('plan-1', { workOrdersGenerated: 7 });

      await service.generateWorkOrder('plan-1');

      const plan = await service.getPlanById('plan-1');
      expect(plan!.workOrdersGenerated).toBe(8);
    });

    it('should advance the counter by exactly one per generated cycle', async () => {
      seedPlan('plan-1', { nextScheduledDate: new Date('2020-01-01') });

      await service.generateDueWorkOrders();
      await service.generateWorkOrder('plan-1');

      const plan = await service.getPlanById('plan-1');
      expect(plan!.workOrdersGenerated).toBe(2);
    });
  });

  describe('due-cycle generation', () => {
    it('should use a deterministic work order id for one plan cycle', async () => {
      seedPlan('plan-1', { nextScheduledDate: new Date('2020-01-01') });

      const first = await service.generatePlanCycle('plan-1', { asOf: new Date() });

      expect(first!.id).toBe(`pm-plan-1-${new Date('2020-01-01').getTime()}`);
    });

    it('should not create a second work order for a cycle that was generated', async () => {
      const due = new Date('2020-01-01');
      seedPlan('plan-1', { nextScheduledDate: due });
      await service.generatePlanCycle('plan-1', { asOf: new Date() });

      // A concurrent run that read the pre-generation plan state targets the
      // same cycle: the deterministic document is already an open work order.
      mockStore.data[COLLECTIONS.MAINTENANCE_PLANS]!['plan-1']!.nextScheduledDate = due;
      const second = await service.generatePlanCycle('plan-1', { asOf: new Date() });

      expect(second).toBeNull();
      expect(Object.keys(mockStore.data[COLLECTIONS.MAINTENANCE_WORK_ORDERS]!)).toHaveLength(1);
    });

    it('should offer the next slipped cycle of an overdue plan instead of skipping it (L2)', async () => {
      seedPlan('plan-1', { frequency: 'monthly', nextScheduledDate: new Date('2026-01-15') });

      const first = await service.generatePlanCycle('plan-1', { asOf: new Date('2026-06-01') });
      const second = await service.generatePlanCycle('plan-1', { asOf: new Date('2026-06-01') });

      expect(first!.id).toBe(`pm-plan-1-${new Date('2026-01-15').getTime()}`);
      expect(second!.id).toBe(`pm-plan-1-${new Date('2026-02-15').getTime()}`);
    });

    it('should re-check the due date transactionally and create nothing when it moved', async () => {
      seedPlan('plan-1', { nextScheduledDate: new Date(Date.now() + 86_400_000 * 30) });

      const result = await service.generatePlanCycle('plan-1', { asOf: new Date() });

      expect(result).toBeNull();
      expect(Object.keys(mockStore.data[COLLECTIONS.MAINTENANCE_WORK_ORDERS] ?? {})).toHaveLength(0);
    });

    it('should refuse to generate for a plan deactivated after the sweep read it', async () => {
      seedPlan('plan-1', { nextScheduledDate: new Date('2020-01-01'), isActive: false });

      await expect(service.generatePlanCycle('plan-1', { asOf: new Date() }))
        .rejects.toThrow('Cannot generate a work order from an inactive maintenance plan');
    });

    it('should refuse manual generation from an inactive plan (L3)', async () => {
      seedPlan('plan-1', { isActive: false });

      await expect(service.generateWorkOrder('plan-1'))
        .rejects.toThrow('Cannot generate a work order from an inactive maintenance plan');
    });

    it('should anchor the next due date on the schedule the order was raised for, not now (L2)', async () => {
      const overdue = new Date('2026-01-15T00:00:00Z');
      seedPlan('plan-1', { frequency: 'monthly', nextScheduledDate: overdue, lastGeneratedDate: undefined });

      await service.generateWorkOrder('plan-1');

      const plan = await service.getPlanById('plan-1');
      const next = plan!.nextScheduledDate as unknown as Date;
      expect(next.getUTCFullYear()).toBe(2026);
      expect(next.getUTCMonth()).toBe(1);
      expect(next.getUTCDate()).toBe(15);
    });

    it('should reject an unrecognized frequency explicitly (L2)', async () => {
      seedPlan('plan-1', { frequency: 'fortnightly' as any, nextScheduledDate: new Date('2020-01-01') });

      await expect(service.generateWorkOrder('plan-1'))
        .rejects.toThrow('Unsupported maintenance frequency "fortnightly"');
    });

    it('should carry the assignee user id onto the generated work order (M14)', async () => {
      seedPlan('plan-1', { assignedTo: 'user-42', assignedToName: 'Tech B', nextScheduledDate: new Date('2020-01-01') });

      const wo = await service.generatePlanCycle('plan-1', { asOf: new Date() });

      expect(wo!.assignedTo).toBe('user-42');
      expect(wo!.assignedToName).toBe('Tech B');
    });

    it('should record the cycle anchor so a cancel can hand the cycle back (M2/M15)', async () => {
      const due = new Date('2020-01-01');
      seedPlan('plan-1', { nextScheduledDate: due, lastGeneratedDate: undefined });

      const wo = await service.generatePlanCycle('plan-1', { asOf: new Date() });

      expect(wo!.planCycleAnchor).toBe(due.getTime());
    });
  });

  describe('listWorkOrders assignedTo', () => {
    it('should filter by the assignee user id (M14)', async () => {
      seedWorkOrder('wo-1', { assignedTo: 'user-42', assignedToName: 'Tech B' });
      seedWorkOrder('wo-2', { assignedTo: 'user-7', assignedToName: 'Tech C' });

      const mine = await service.listWorkOrders({ assignedTo: 'user-42' });

      expect(mine.map((w) => w.workOrderNumber)).toEqual(['WO-20260621-001']);
    });

    it('should still list a work order whose scheduled date is missing (L5)', async () => {
      seedWorkOrder('wo-legacy', { scheduledDate: undefined });

      const rows = await service.listWorkOrders();

      expect(rows.map((w) => w.id)).toContain('wo-legacy');
    });
  });

  describe('spare part costing from the part document', () => {
    it('should price parts from the part document, not the submitted cost (M3)', async () => {
      seedAsset('asset-1', { status: 'active' });
      seedSparePart('sp-1', { unitCost: 10, stockQuantity: 20 });
      seedSettings();
      const wo = await createWorkOrderAsPlanner({
        assetId: 'asset-1', assetTag: 'AST-001', assetName: 'CNC',
        maintenanceType: 'corrective', priority: 'high',
        title: 'Fix', scheduledDate: mockTimestamp, estimatedDurationMinutes: 60,
        tasks: [{ description: 'Fix', stepNumber: 1 }],
      });
      await service.startWorkOrder(wo.id);

      await service.completeWorkOrder(wo.id, {
        partsUsed: [
          { sparePartId: 'sp-1', sparePartCode: 'SP-1', sparePartName: 'Bearing', quantity: 3, unitCost: 999_999, totalCost: 2_999_997 },
        ],
        actualCost: 1,
      });

      const completed = await service.getWorkOrderById(wo.id);
      expect(completed!.partsUsed).toEqual([
        expect.objectContaining({ sparePartId: 'sp-1', unitCost: 10, totalCost: 30 }),
      ]);
      const usage = getSparePartUsageRecords();
      expect(usage[0]!.unitCost).toBe(10);
      expect(usage[0]!.totalCost).toBe(30);
    });

    it('should keep the submitted cost for a free-text line with no part document (M3)', async () => {
      seedAsset('asset-1', { status: 'active' });
      seedSettings();
      const wo = await createWorkOrderAsPlanner({
        assetId: 'asset-1', assetTag: 'AST-001', assetName: 'CNC',
        maintenanceType: 'corrective', priority: 'high',
        title: 'Fix', scheduledDate: mockTimestamp, estimatedDurationMinutes: 60,
        tasks: [{ description: 'Fix', stepNumber: 1 }],
      });
      await service.startWorkOrder(wo.id);

      await service.completeWorkOrder(wo.id, {
        partsUsed: [
          { sparePartId: '', sparePartCode: '', sparePartName: 'Shop labour', quantity: 2, unitCost: 15, totalCost: 30 },
        ],
      });

      const completed = await service.getWorkOrderById(wo.id);
      expect(completed!.partsUsed).toEqual([
        expect.objectContaining({ sparePartName: 'Shop labour', unitCost: 15, totalCost: 30 }),
      ]);
    });
  });

  describe('completion input validation', () => {
    async function inProgressWorkOrder() {
      seedAsset('asset-1', { status: 'active' });
      seedSettings();
      const wo = await createWorkOrderAsPlanner({
        assetId: 'asset-1', assetTag: 'AST-001', assetName: 'CNC',
        maintenanceType: 'corrective', priority: 'high',
        title: 'Fix', scheduledDate: mockTimestamp, estimatedDurationMinutes: 60,
        tasks: [{ description: 'Fix', stepNumber: 1 }],
      });
      await service.startWorkOrder(wo.id);
      return wo;
    }

    it('should reject a negative actual cost (M4)', async () => {
      const wo = await inProgressWorkOrder();
      await expect(service.completeWorkOrder(wo.id, { actualCost: -1 }))
        .rejects.toThrow('Invalid actualCost: must not be negative');
      expect((await service.getWorkOrderById(wo.id))!.status).toBe('in_progress');
    });

    it('should reject a non-finite actual cost (M4)', async () => {
      const wo = await inProgressWorkOrder();
      await expect(service.completeWorkOrder(wo.id, { actualCost: Number.POSITIVE_INFINITY }))
        .rejects.toThrow('Invalid actualCost: must be a finite number');
    });

    it('should reject negative downtime and duration (M4)', async () => {
      const wo = await inProgressWorkOrder();
      await expect(service.completeWorkOrder(wo.id, { downtimeHours: -0.5 }))
        .rejects.toThrow('Invalid downtimeHours: must not be negative');
      await expect(service.completeWorkOrder(wo.id, { actualDurationMinutes: -10 }))
        .rejects.toThrow('Invalid actualDurationMinutes: must not be negative');
    });

    it('should reject downtime longer than the recorded duration (M4)', async () => {
      const wo = await inProgressWorkOrder();
      await expect(service.completeWorkOrder(wo.id, { downtimeHours: 2, actualDurationMinutes: 25 }))
        .rejects.toThrow('cannot exceed the recorded duration of 25 minutes');
    });

    it('should accept downtime equal to the recorded duration (M4)', async () => {
      const wo = await inProgressWorkOrder();
      await service.completeWorkOrder(wo.id, { downtimeHours: 1, actualDurationMinutes: 60 });
      expect((await service.getWorkOrderById(wo.id))!.status).toBe('completed');
    });
  });

  describe('updateWorkOrder', () => {
    async function scheduledWorkOrder(overrides: Record<string, unknown> = {}) {
      seedAsset('asset-1', { status: 'active' });
      const wo = await service.createWorkOrder({
        title: 'PM', description: 'Original', maintenanceType: 'preventive', priority: 'low',
        assetId: 'asset-1', assetTag: 'AST-001', assetName: 'CNC',
        scheduledDate: new Date('2026-06-01'), estimatedDurationMinutes: 60,
        tasks: [{ description: 'Check', stepNumber: 1 }],
        assignedTo: 'user-1', assignedToName: 'Tech A',
        ...overrides,
      } as any);
      return wo;
    }

    it('should reschedule and reassign a scheduled work order (M6)', async () => {
      const wo = await scheduledWorkOrder();

      await service.updateWorkOrder(wo.id, {
        title: 'PM rescheduled',
        priority: 'critical',
        scheduledDate: new Date('2026-08-15'),
        estimatedDurationMinutes: 90,
        assignedTo: 'user-9',
        assignedToName: 'Tech B',
        tasks: [{ description: 'Grease', stepNumber: 1 }, { description: 'Check', stepNumber: 2 }],
      });

      const updated = await service.getWorkOrderById(wo.id);
      expect(updated!.title).toBe('PM rescheduled');
      expect(updated!.priority).toBe('critical');
      expect(updated!.scheduledDate).toEqual(new Date('2026-08-15'));
      expect(updated!.estimatedDurationMinutes).toBe(90);
      expect(updated!.assignedTo).toBe('user-9');
      expect(updated!.tasks.map((t) => t.id)).toEqual(['task-1', 'task-2']);
      expect(updated!.status).toBe('scheduled');
    });

    it('should refuse to edit a work order that already started (M6)', async () => {
      const wo = await scheduledWorkOrder();
      await service.startWorkOrder(wo.id);

      await expect(service.updateWorkOrder(wo.id, { title: 'Too late' }))
        .rejects.toThrow('Only scheduled work orders can be edited');
    });

    it('should refuse to edit a missing work order (M6)', async () => {
      await expect(service.updateWorkOrder('nope', { title: 'x' }))
        .rejects.toThrow('Work order not found');
    });

    it('should reject a negative estimated duration and a blank title (M6/L4)', async () => {
      const wo = await scheduledWorkOrder();
      await expect(service.updateWorkOrder(wo.id, { estimatedDurationMinutes: -5 }))
        .rejects.toThrow('Invalid estimatedDurationMinutes: must not be negative');
      await expect(service.updateWorkOrder(wo.id, { title: '   ' }))
        .rejects.toThrow('Invalid title: must not be blank');
    });

    it('should write an audit entry with the before and after state', async () => {
      const wo = await scheduledWorkOrder();

      await service.updateWorkOrder(wo.id, { priority: 'high' });

      const audit = getAuditLogs().find((a) => a.action === 'update' && a.resourceId === wo.id);
      expect(audit).toBeDefined();
      const details = audit!.details as { before: MaintenanceWorkOrder; after: MaintenanceWorkOrder };
      expect(details.before.priority).toBe('low');
      expect(details.after.priority).toBe('high');
    });
  });

  describe('work order create validation', () => {
    const base = {
      title: 'PM', maintenanceType: 'preventive', priority: 'medium',
      assetId: 'asset-1', assetTag: 'AST-001', assetName: 'CNC',
      scheduledDate: new Date('2026-07-01'), estimatedDurationMinutes: 60,
      tasks: [{ description: 'Check', stepNumber: 1 }],
    };

    it('should reject a missing or blank scheduled date (L4)', async () => {
      await expect(service.createWorkOrder({ ...base, scheduledDate: undefined } as any))
        .rejects.toThrow('A scheduled date is required');
      await expect(service.createWorkOrder({ ...base, scheduledDate: '' } as any))
        .rejects.toThrow('A scheduled date is required');
    });

    it('should reject an unparseable scheduled date (L4)', async () => {
      await expect(service.createWorkOrder({ ...base, scheduledDate: new Date('nonsense') } as any))
        .rejects.toThrow('Invalid scheduledDate: must be a valid date');
    });

    it('should reject a negative estimated duration (L4)', async () => {
      await expect(service.createWorkOrder({ ...base, estimatedDurationMinutes: -1 } as any))
        .rejects.toThrow('Invalid estimatedDurationMinutes: must not be negative');
    });

    it('should reject a blank title (L4)', async () => {
      await expect(service.createWorkOrder({ ...base, title: '  ' } as any))
        .rejects.toThrow('A title is required');
    });
  });

  describe('asset status follows the work order lifecycle', () => {
    async function workOrderOfType(maintenanceType: string) {
      seedAsset('asset-1', { status: 'active' });
      seedSettings();
      const wo = await service.createWorkOrder({
        title: 'Work', maintenanceType, priority: 'high',
        assetId: 'asset-1', assetTag: 'AST-001', assetName: 'CNC',
        scheduledDate: mockTimestamp, estimatedDurationMinutes: 60,
        tasks: [{ description: 'Fix', stepNumber: 1 }],
      } as any);
      return wo;
    }

    it('should take a preventive asset into maintenance on start (M7)', async () => {
      const wo = await workOrderOfType('preventive');
      await service.startWorkOrder(wo.id);
      expect(mockStore.data[COLLECTIONS.ASSETS]!['asset-1']!.status).toBe('maintenance');
    });

    it('should mark the asset broken down for corrective and emergency work (M7)', async () => {
      for (const type of ['corrective', 'emergency']) {
        vi.clearAllMocks();
        mockStore.data = {};
        const wo = await workOrderOfType(type);
        await service.startWorkOrder(wo.id);
        expect(mockStore.data[COLLECTIONS.ASSETS]!['asset-1']!.status).toBe('breakdown');
      }
    });

    it('should leave an asset a user parked in maintenance-state alone on start (M7)', async () => {
      seedAsset('asset-1', { status: 'retired' });
      seedSettings();
      const wo = await service.createWorkOrder({
        title: 'Work', maintenanceType: 'corrective', priority: 'high',
        assetId: 'asset-1', assetTag: 'AST-001', assetName: 'CNC',
        scheduledDate: mockTimestamp, estimatedDurationMinutes: 60,
        tasks: [],
      } as any);

      await service.startWorkOrder(wo.id);

      expect(mockStore.data[COLLECTIONS.ASSETS]!['asset-1']!.status).toBe('retired');
    });

    it('should return the asset to service and stamp the corrective date on completion (M7)', async () => {
      seedAsset('asset-1', { status: 'active' });
      seedSettings();
      const wo = await createWorkOrderAsPlanner({
        title: 'Work', maintenanceType: 'corrective', priority: 'high',
        assetId: 'asset-1', assetTag: 'AST-001', assetName: 'CNC',
        scheduledDate: mockTimestamp, estimatedDurationMinutes: 60,
        tasks: [],
      });
      await service.startWorkOrder(wo.id);
      expect(mockStore.data[COLLECTIONS.ASSETS]!['asset-1']!.status).toBe('breakdown');

      await service.completeWorkOrder(wo.id, { completionNotes: 'fixed' });

      const asset = mockStore.data[COLLECTIONS.ASSETS]!['asset-1']!;
      expect(asset.status).toBe('active');
      expect(asset.lastCorrectiveMaintenance).toBeDefined();
    });

    it('should not restore an asset the work order never took out of service (M7)', async () => {
      seedAsset('asset-1', { status: 'inactive' });
      seedSettings();
      const wo = await createWorkOrderAsPlanner({
        title: 'Work', maintenanceType: 'corrective', priority: 'high',
        assetId: 'asset-1', assetTag: 'AST-001', assetName: 'CNC',
        scheduledDate: mockTimestamp, estimatedDurationMinutes: 60,
        tasks: [],
      });

      await service.startWorkOrder(wo.id);
      await service.completeWorkOrder(wo.id, { completionNotes: 'fixed' });

      expect(mockStore.data[COLLECTIONS.ASSETS]!['asset-1']!.status).toBe('inactive');
    });
  });

  describe('cancelling a generated work order', () => {
    async function generatedCycle(overrides: Record<string, unknown> = {}) {
      const due = new Date('2020-01-01');
      seedPlan('plan-1', { nextScheduledDate: due, lastGeneratedDate: undefined, ...overrides });
      const wo = await service.generatePlanCycle('plan-1', { asOf: new Date() });
      return { wo: wo!, due };
    }

    it('should hand the cycle back so the plan is due again (M15)', async () => {
      const { wo, due } = await generatedCycle();

      await service.cancelWorkOrder(wo.id);

      const plan = await service.getPlanById('plan-1');
      expect(plan!.workOrdersGenerated).toBe(0);
      expect(plan!.nextScheduledDate).toEqual(due);
      // The cycle is defined by the schedule; with no previous generation to
      // restore, lastGeneratedDate keeps the stamp of the cancelled one.
      expect(plan!.lastGeneratedDate).toBeDefined();
    });

    it('should regenerate the handed-back cycle as a new work order (M15/M2)', async () => {
      const { wo } = await generatedCycle();

      await service.cancelWorkOrder(wo.id);
      const result = await service.generateDueWorkOrders();

      expect(result.created).toHaveLength(1);
      const rows = Object.values(mockStore.data[COLLECTIONS.MAINTENANCE_WORK_ORDERS]!);
      expect(rows).toHaveLength(2);
      expect(rows.map((r) => r.status).sort()).toEqual(['cancelled', 'scheduled']);
    });

    it('should restore the previous generation date when there was one (M15)', async () => {
      const previous = new Date('2025-12-01T00:00:00Z');
      const { wo } = await generatedCycle({ lastGeneratedDate: previous });

      await service.cancelWorkOrder(wo.id);

      const plan = await service.getPlanById('plan-1');
      expect(plan!.lastGeneratedDate).toEqual(previous);
    });

    it('should roll the hours watermark back for an hours_based plan (M15)', async () => {
      seedPlan('plan-h', {
        planNumber: 'MP-H', frequency: 'hours_based', hoursInterval: 500,
        nextScheduledDate: new Date('2026-06-01'), lastGeneratedHours: 1000, lastGeneratedDate: undefined,
      });
      seedAsset('asset-1', { operatingHours: 1500 });
      const wo = (await service.generatePlanCycle('plan-h', { asOf: new Date(), assetHours: 1500 }))!;

      await service.cancelWorkOrder(wo.id);

      const plan = await service.getPlanById('plan-h');
      expect(plan!.workOrdersGenerated).toBe(0);
      expect(plan!.lastGeneratedHours).toBe(1000);
    });

    it('should hand back the plan schedule when a generated cycle is cancelled (M15)', async () => {
      // Generation refuses a plan without a schedule (integrity guard), so the
      // cycle is anchored on a seeded schedule; cancelling must hand that exact
      // anchor back to the plan and re-offer the cycle.
      const scheduledFor = new Date('2026-06-01');
      seedPlan('plan-1', { nextScheduledDate: scheduledFor, lastGeneratedDate: undefined, workOrdersGenerated: 0 });
      const wo = (await service.generatePlanCycle('plan-1', { asOf: new Date() }))!;
      expect(wo.planCycleAnchor).toBe(scheduledFor.getTime());

      await service.cancelWorkOrder(wo.id);

      const plan = await service.getPlanById('plan-1');
      expect(plan!.workOrdersGenerated).toBe(0);
      expect(plan!.nextScheduledDate).toEqual(scheduledFor);
      const result = await service.generateDueWorkOrders();
      expect(result.created).toHaveLength(1);
    });

    it('should never drive the counter below zero (M15)', async () => {
      seedPlan('plan-1', { nextScheduledDate: new Date('2020-01-01'), workOrdersGenerated: 0 });
      const wo = (await service.generatePlanCycle('plan-1', { asOf: new Date() }))!;
      await service.cancelWorkOrder(wo.id);
      const plan = await service.getPlanById('plan-1');
      expect(plan!.workOrdersGenerated).toBe(0);
    });

    it('should leave the plan untouched for an ad-hoc work order (M15)', async () => {
      seedPlan('plan-1', { nextScheduledDate: new Date('2020-01-01') });
      seedAsset('asset-1', { status: 'active' });
      const wo = await service.createWorkOrder({
        title: 'Ad hoc', maintenanceType: 'corrective', priority: 'high',
        assetId: 'asset-1', assetTag: 'AST-001', assetName: 'CNC',
        scheduledDate: mockTimestamp, estimatedDurationMinutes: 60, tasks: [],
      } as any);

      await service.cancelWorkOrder(wo.id);

      const plan = await service.getPlanById('plan-1');
      expect(plan!.workOrdersGenerated).toBe(0);
    });
  });

  describe('updatePlan', () => {
    it('should record the before and after state in the audit entry (L6)', async () => {
      const plan = await service.createPlan({
        assetId: 'asset-1', assetTag: 'AST-001', assetName: 'CNC',
        maintenanceType: 'preventive', frequency: 'monthly',
        estimatedDurationMinutes: 120,
        tasks: [{ description: 'Check', stepNumber: 1 }],
      } as any);

      await service.updatePlan(plan.id, { name: 'Renamed', estimatedDurationMinutes: 30 });

      const audit = getAuditLogs().find((a) => a.action === 'update' && a.resourceId === plan.id);
      expect(audit).toBeDefined();
      const details = audit!.details as { before: { name: string; estimatedDurationMinutes: number }; after: { name: string; estimatedDurationMinutes: number } };
      expect(details.before.name).not.toBe('Renamed');
      expect(details.after.name).toBe('Renamed');
      expect(details.after.estimatedDurationMinutes).toBe(30);
    });

    it('should not let an edit flip the active flag (L6)', async () => {
      const plan = await service.createPlan({
        assetId: 'asset-1', assetTag: 'AST-001', assetName: 'CNC',
        maintenanceType: 'preventive', frequency: 'monthly',
        estimatedDurationMinutes: 120,
        tasks: [{ description: 'Check', stepNumber: 1 }],
      } as any);
      await service.togglePlanActive(plan.id, false);

      await service.updatePlan(plan.id, { name: 'Renamed', isActive: true } as any);

      const updated = await service.getPlanById(plan.id);
      expect(updated!.isActive).toBe(false);
      expect(updated!.name).toBe('Renamed');
    });

    it('should reject a negative estimated duration and an empty patch (L6)', async () => {
      const plan = await service.createPlan({
        assetId: 'asset-1', assetTag: 'AST-001', assetName: 'CNC',
        maintenanceType: 'preventive', frequency: 'monthly',
        estimatedDurationMinutes: 120,
        tasks: [{ description: 'Check', stepNumber: 1 }],
      } as any);

      await expect(service.updatePlan(plan.id, { estimatedDurationMinutes: -1 }))
        .rejects.toThrow('Invalid estimatedDurationMinutes: must not be negative');
      await expect(service.updatePlan(plan.id, { isActive: true } as any))
        .rejects.toThrow('No maintenance plan changes to save');
    });

    it('should reject an edit to a plan that no longer exists', async () => {
      await expect(service.updatePlan('gone', { name: 'x' }))
        .rejects.toThrow('Maintenance plan not found');
    });
  });

  describe('overdue includes stuck in-progress work (M10)', () => {
    it('should count an in-progress order started in the past as overdue', async () => {
      seedWorkOrder('wo-stuck', {
        status: 'in_progress', workOrderNumber: 'WO-STUCK',
        startedDate: new Date('2026-01-05T00:00:00Z'),
        scheduledDate: new Date('2026-01-01T00:00:00Z'),
      });
      seedAsset('asset-1', { status: 'active' });

      const metrics = await service.getMetrics();

      expect(metrics.overdueWorkOrders).toBe(1);
      expect(metrics.overdueWorkOrderItems.map((w) => w.workOrderNumber)).toEqual(['WO-STUCK']);
    });

    it('should not count an in-progress order started in the future', async () => {
      seedWorkOrder('wo-fresh', {
        status: 'in_progress', workOrderNumber: 'WO-FRESH',
        startedDate: new Date(Date.now() + 3_600_000),
      });
      seedAsset('asset-1', { status: 'active' });

      const metrics = await service.getMetrics();

      expect(metrics.overdueWorkOrders).toBe(0);
      expect(metrics.overdueWorkOrderItems).toHaveLength(0);
    });

    it('should count a scheduled and a stuck order once each (disjoint sets)', async () => {
      seedWorkOrder('wo-a', { status: 'scheduled', workOrderNumber: 'WO-A', scheduledDate: new Date('2020-01-01') });
      seedWorkOrder('wo-b', { status: 'in_progress', workOrderNumber: 'WO-B', startedDate: new Date('2020-02-01') });
      seedWorkOrder('wo-c', { status: 'in_progress', workOrderNumber: 'WO-C' });
      seedAsset('asset-1', { status: 'active' });

      const metrics = await service.getMetrics();

      expect(metrics.overdueWorkOrders).toBe(2);
      expect(metrics.overdueWorkOrderItems.map((w) => w.workOrderNumber).sort()).toEqual(['WO-A', 'WO-B']);
    });
  });

  describe('metric slices state their truncation (M11/M12)', () => {
    it('should flag a truncated open slice against the exact count', async () => {
      for (let i = 0; i < 130; i++) {
        seedWorkOrder(`wo-open-${i}`, { status: 'scheduled', scheduledDate: monthDate(28) });
      }
      seedAsset('asset-1', { status: 'active' });

      const metrics = await service.getMetrics();

      expect(metrics.openWorkOrders).toBe(130);
      expect(metrics.openWorkOrderItems).toHaveLength(100);
      expect(metrics.openWorkOrdersTruncated).toBe(true);
    });

    it('should not flag a slice that covers the whole set', async () => {
      seedWorkOrder('wo-1', { status: 'scheduled', scheduledDate: monthDate(28) });
      seedAsset('asset-1', { status: 'active' });

      const metrics = await service.getMetrics();

      expect(metrics.openWorkOrdersTruncated).toBe(false);
      expect(metrics.overdueWorkOrdersTruncated).toBe(false);
    });
  });

  describe('legacy metric values stay numeric (L5)', () => {
    it('should sum string-valued costs and downtime without producing NaN', async () => {
      seedWorkOrder('wo-1', {
        status: 'completed', maintenanceType: 'corrective',
        downtimeHours: '4' as any, actualCost: '150.5' as any, completedDate: monthDate(4),
      });
      seedWorkOrder('wo-2', {
        status: 'completed', maintenanceType: 'preventive',
        downtimeHours: '1' as any, actualCost: '49.5' as any, completedDate: monthDate(6),
      });
      seedAsset('asset-1', { status: 'active' });

      const metrics = await service.getMetrics();

      expect(Number.isNaN(metrics.monthlyCost)).toBe(false);
      expect(metrics.monthlyCost).toBe(200);
      expect(metrics.downtimeHours).toBe(5);
      expect(metrics.mttr).toBe(4);
    });

    it('should ignore a non-numeric legacy cost rather than propagate it', async () => {
      seedWorkOrder('wo-1', {
        status: 'completed', maintenanceType: 'preventive',
        actualCost: 'unknown' as any, completedDate: monthDate(4),
      });
      seedAsset('asset-1', { status: 'active' });

      const metrics = await service.getMetrics();

      expect(metrics.monthlyCost).toBe(0);
    });
  });
});
