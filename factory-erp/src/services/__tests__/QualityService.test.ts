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
  permissions: ['quality:write', 'quality:read'] as any,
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
      } else if (c.op === '!=') {
        if (docVal[c.field] === c.value) return false;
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
    getCountFromServer: vi.fn(async (q: unknown) => {
      const qObj = q as Record<string, unknown>;
      const colName = (qObj.col as string) || (qObj.collectionName as string);
      activeConstraints = [];
      if (qObj.constraints && Array.isArray(qObj.constraints)) {
        activeConstraints = qObj.constraints as { field: string; op: string; value: unknown }[];
      }
      const colData = mockStore.data[colName];
      if (!colData) return { data: () => ({ count: 0 }) };
      let entries = Object.entries(colData);
      if (activeConstraints.length > 0) {
        entries = entries.filter(([, d]) => matchesConstraints(d as Record<string, unknown>));
      }
      return { data: () => ({ count: entries.length }) };
    }),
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

const { AuthorizationService } = await import('../AuthorizationService');
const { QualityService } = await import('../QualityService');
const { SURFACE_ERROR_EVENT } = await import('../../lib/surfaceError');

function getAuditLogs(): Record<string, unknown>[] {
  const col = mockStore.data[COLLECTIONS.AUDIT_LOGS];
  if (!col) return [];
  return Object.values(col);
}

describe('QualityService', () => {
  let service: InstanceType<typeof QualityService>;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    mockStore.calls = [];
    vi.clearAllMocks();
    // Parent docs the create-time reference guards now require.
    mockStore.data[COLLECTIONS.PRODUCTS] = {
      'prod-1': { id: 'prod-1', code: 'WDG-001', name: 'Widget', isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
      'prod-2': { id: 'prod-2', code: 'GDG-001', name: 'Gadget', isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
      'prod-9': { id: 'prod-9', code: 'PRD-9', name: 'Nine', isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    };
    mockStore.data[COLLECTIONS.GOODS_RECEIPTS] = {
      'gr-1': { id: 'gr-1', grNumber: 'GR-000001', isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    };
    mockStore.data[COLLECTIONS.PRODUCTION_ORDERS] = {
      'po-1': { id: 'po-1', orderNumber: 'PO-000001', isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
      'po-2': { id: 'po-2', orderNumber: 'PO-000002', isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    };
    mockStore.data[COLLECTIONS.CUSTOMERS] = {
      'cust-9': { id: 'cust-9', name: 'Customer Nine', isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    };
    service = new QualityService();
  });

  describe('createInspection', () => {
    it('should create an inspection in scheduled status with atomic audit', async () => {
      const inspection = await service.createInspection({
        inspectionType: 'incoming',
        productId: 'prod-1',
        productName: 'Widget',
        productCode: 'WDG-001',
        scheduledDate: new Date('2026-06-20'),
        inspectedQuantity: 100,
        checks: [{ name: 'Dimension', type: 'measurement', expected: '10mm', passed: false }],
      } as any);

      expect(inspection.status).toBe('scheduled');
      expect(inspection.inspectionNumber).toMatch(/^QI-/);
      expect(inspection.passedQuantity).toBe(0);
      expect(inspection.failedQuantity).toBe(0);

      const audits = getAuditLogs();
      expect(audits).toHaveLength(1);
      expect(audits[0]!.action).toBe('create');
    });
  });

  describe('startInspection', () => {
    it('should transition inspection to in_progress', async () => {
      const inspection = await service.createInspection({
        inspectionType: 'incoming',
        productId: 'prod-1',
        productName: 'Widget',
        productCode: 'WDG-001',
        scheduledDate: new Date('2026-06-20'),
        inspectedQuantity: 100,
        checks: [],
      } as any);

      await service.startInspection(inspection.id);

      const updated = await service.getInspectionById(inspection.id);
      expect(updated!.status).toBe('in_progress');

      const audits = getAuditLogs();
      expect(audits.some((a) => a.action === 'start')).toBeTruthy();
    });

    it('should reject starting an inspection that is not scheduled', async () => {
      const inspection = await service.createInspection({
        inspectionType: 'incoming',
        productId: 'prod-1',
        productName: 'Widget',
        productCode: 'WDG-001',
        scheduledDate: new Date('2026-06-20'),
        inspectedQuantity: 100,
        checks: [],
      } as any);

      await service.startInspection(inspection.id);

      await expect(service.startInspection(inspection.id)).rejects.toThrow(
        'Only scheduled inspections can be started',
      );
      const updated = await service.getInspectionById(inspection.id);
      expect(updated!.status).toBe('in_progress');
    });
  });

  describe('completeInspection', () => {
    it('should complete inspection with result and counts', async () => {
      const inspection = await service.createInspection({
        inspectionType: 'incoming',
        productId: 'prod-1',
        productName: 'Widget',
        productCode: 'WDG-001',
        scheduledDate: new Date('2026-06-20'),
        inspectedQuantity: 100,
        checks: [],
      } as any);

      await service.startInspection(inspection.id);
      await service.completeInspection(
        inspection.id,
        'pass',
        [{ name: 'Visual', type: 'visual', expected: 'No defects', passed: true }],
         100,
         0,
         0,
        'Passed with minor hold',
      );

      const updated = await service.getInspectionById(inspection.id);
      expect(updated!.status).toBe('completed');
      expect(updated!.result).toBe('pass');
       expect(updated!.passedQuantity).toBe(100);
       expect(updated!.failedQuantity).toBe(0);
       expect(updated!.holdQuantity).toBe(0);
      expect(updated!.notes).toBe('Passed with minor hold');

      const audits = getAuditLogs();
      expect(audits.some((a) => a.action === 'complete')).toBeTruthy();
    });

    it('should reject completing an inspection that is not in progress', async () => {
      const inspection = await service.createInspection({
        inspectionType: 'incoming',
        productId: 'prod-1',
        productName: 'Widget',
        productCode: 'WDG-001',
        scheduledDate: new Date('2026-06-20'),
        inspectedQuantity: 100,
        checks: [],
      } as any);

      await expect(
        service.completeInspection(inspection.id, 'pass', [], 100, 0, 0),
      ).rejects.toThrow('Only in-progress inspections can be completed');
      expect((await service.getInspectionById(inspection.id))!.status).toBe('scheduled');
    });

    it('should reject completing an already completed inspection', async () => {
      const inspection = await service.createInspection({
        inspectionType: 'incoming',
        productId: 'prod-1',
        productName: 'Widget',
        productCode: 'WDG-001',
        scheduledDate: new Date('2026-06-20'),
        inspectedQuantity: 100,
        checks: [],
      } as any);

      await service.startInspection(inspection.id);
      await service.completeInspection(inspection.id, 'pass', [], 100, 0, 0);

      await expect(
        service.completeInspection(inspection.id, 'pass', [], 100, 0, 0),
      ).rejects.toThrow('Only in-progress inspections can be completed');
      expect((await service.getInspectionById(inspection.id))!.result).toBe('pass');
    });
  });

  describe('failed-inspection linkage', () => {
    async function makeInspection(overrides: Record<string, unknown> = {}) {
      const inspection = await service.createInspection({
        inspectionType: 'incoming',
        referenceType: 'manual',
        referenceId: '',
        productId: 'prod-1',
        productName: 'Widget',
        productCode: 'WDG-001',
        inspectorId: 'insp-1',
        inspectorName: 'Inspector',
        scheduledDate: new Date('2026-06-20'),
        inspectedQuantity: 100,
        checks: [],
        ...overrides,
      } as any);
      await service.startInspection(inspection.id);
      return inspection;
    }

    function ncrsInStore() {
      return Object.values(mockStore.data[COLLECTIONS.NCRS] ?? {});
    }

    it('fail on a stock lot quarantines the lot and drafts an NCR', async () => {
      mockStore.data[COLLECTIONS.STOCK_LOTS] = {
        'lot-1': { id: 'lot-1', status: 'active', qualityStatus: 'passed', quantity: 50, reservedQuantity: 0, availableQuantity: 50 },
      };
      const inspection = await makeInspection({ referenceType: 'stock_lot', referenceId: 'lot-1', lotNumber: 'LOT-1' });

      await service.completeInspection(inspection.id, 'fail', [], 0, 40, 0, 'cracked');

      const lot = mockStore.data[COLLECTIONS.STOCK_LOTS]!['lot-1']!;
      expect(lot.status).toBe('quarantine');
      expect(lot.qualityStatus).toBe('failed');
      const ncrs = ncrsInStore();
      expect(ncrs).toHaveLength(1);
      expect(ncrs[0]).toMatchObject({ source: 'inspection', severity: 'major', status: 'open', lotNumber: 'LOT-1', affectedQuantity: 40 });
    });

    it('fail on a purchase receipt drafts an NCR carrying the GR id without quarantine', async () => {
      const inspection = await makeInspection({ referenceType: 'purchase_receipt', referenceId: 'gr-1' });

      await service.completeInspection(inspection.id, 'fail', [], 0, 10, 0);

      const ncrs = ncrsInStore();
      expect(ncrs).toHaveLength(1);
      expect(ncrs[0]).toMatchObject({ source: 'inspection', goodsReceiptId: 'gr-1', affectedQuantity: 10 });
    });

    /*
      H2. `linkFailedInspection` is additive and post-commit, so its failure
      cannot fail the completion — but it MUST NOT be silent either. The
      inspection is recorded as failed while its NCR does not exist, so the
      nonconformance vanishes from the quality system and nobody is told. The
      fix mirrors `ProcurementService`'s `surfaceError` pattern.
    */
    it('surfaces the failure to draft the NCR instead of completing silently', async () => {
      const inspection = await makeInspection({ referenceType: 'purchase_receipt', referenceId: 'gr-1' });
      vi.spyOn(service, 'createNcr').mockRejectedValueOnce(new Error('permission-denied'));
      const surfaced: Array<{ title: string; description?: string }> = [];
      const listener = (e: Event) => surfaced.push((e as CustomEvent).detail);
      window.addEventListener(SURFACE_ERROR_EVENT, listener);
      try {
        // The completion itself still succeeds — only the additive linkage failed.
        await service.completeInspection(inspection.id, 'fail', [], 0, 10, 0);
      } finally {
        window.removeEventListener(SURFACE_ERROR_EVENT, listener);
      }

      // The inspection is recorded as failed…
      expect(mockStore.data[COLLECTIONS.QUALITY_INSPECTIONS]![inspection.id]).toMatchObject({ status: 'completed', result: 'fail' });
      // …and the user is told the NCR is missing instead of believing all is well.
      expect(surfaced).toHaveLength(1);
      expect(surfaced[0]!.title).toBe('تعذّر إنشاء تقرير عدم المطابقة تلقائياً');
      expect(surfaced[0]!.description).toContain('أنشئ التقرير يدوياً');
    });

    it('does not surface anything when the NCR links successfully', async () => {
      const inspection = await makeInspection({ referenceType: 'purchase_receipt', referenceId: 'gr-1' });
      const surfaced: Array<{ title: string }> = [];
      const listener = (e: Event) => surfaced.push((e as CustomEvent).detail);
      window.addEventListener(SURFACE_ERROR_EVENT, listener);
      try {
        await service.completeInspection(inspection.id, 'fail', [], 0, 10, 0);
      } finally {
        window.removeEventListener(SURFACE_ERROR_EVENT, listener);
      }
      expect(surfaced).toHaveLength(0);
    });

    it('conditional drafts a minor NCR and quarantines the lot', async () => {
      mockStore.data[COLLECTIONS.STOCK_LOTS] = {
        'lot-1': { id: 'lot-1', status: 'active', qualityStatus: 'passed', quantity: 50, reservedQuantity: 0, availableQuantity: 50 },
      };
      const inspection = await makeInspection({ referenceType: 'stock_lot', referenceId: 'lot-1' });

      await service.completeInspection(inspection.id, 'conditional', [], 0, 0, 25);

       expect(mockStore.data[COLLECTIONS.STOCK_LOTS]!['lot-1']!.status).toBe('quarantine');
       expect(mockStore.data[COLLECTIONS.STOCK_LOTS]!['lot-1']!.qualityStatus).toBe('conditional');
       const ncrs = ncrsInStore();
      expect(ncrs).toHaveLength(1);
      expect(ncrs[0]).toMatchObject({ source: 'inspection', severity: 'minor', affectedQuantity: 25 });
    });

    it('pass drafts nothing and touches no lot', async () => {
      mockStore.data[COLLECTIONS.STOCK_LOTS] = {
        'lot-1': { id: 'lot-1', status: 'active', qualityStatus: 'passed', quantity: 50, reservedQuantity: 0, availableQuantity: 50 },
      };
      const inspection = await makeInspection({ referenceType: 'stock_lot', referenceId: 'lot-1' });

      await service.completeInspection(inspection.id, 'pass', [], 100, 0, 0);

      expect(mockStore.data[COLLECTIONS.STOCK_LOTS]!['lot-1']!.status).toBe('active');
      expect(ncrsInStore()).toHaveLength(0);
    });

    it('getOpenNcrsForGr returns only non-closed linked NCRs', async () => {
      mockStore.data[COLLECTIONS.NCRS] = {
        a: { id: 'a', goodsReceiptId: 'gr-1', status: 'open' },
        b: { id: 'b', goodsReceiptId: 'gr-1', status: 'closed' },
        c: { id: 'c', goodsReceiptId: 'gr-2', status: 'open' },
      };
      const open = await service.getOpenNcrsForGr('gr-1');
      expect(open.map((n) => n.id)).toEqual(['a']);
    });

    it('getOpenNcrsForProduct returns only non-closed NCRs for the product', async () => {
      mockStore.data[COLLECTIONS.NCRS] = {
        a: { id: 'a', productId: 'prod-1', status: 'investigating', severity: 'critical' },
        b: { id: 'b', productId: 'prod-1', status: 'cancelled', severity: 'critical' },
        c: { id: 'c', productId: 'prod-9', status: 'open', severity: 'minor' },
      };
      const open = await service.getOpenNcrsForProduct('prod-1');
      expect(open.map((n) => n.id)).toEqual(['a']);
    });
  });

  describe('quality stock holds and legal transitions', () => {
    it('holds incoming controlled stock until a passing inspection releases it', async () => {
      mockStore.data[COLLECTIONS.STOCK_LEVELS] = {
        'prod-1_wh-1': {
          id: 'prod-1_wh-1', productId: 'prod-1', warehouseId: 'wh-1',
          quantity: 10, reservedQuantity: 0, quarantinedQuantity: 10, blockedQuantity: 0, availableQuantity: 0,
        },
      };
      mockStore.data[COLLECTIONS.STOCK_LOTS] = {
        'lot-1': {
          id: 'lot-1', lotNumber: 'LOT-1', productId: 'prod-1', warehouseId: 'wh-1',
          quantity: 10, reservedQuantity: 0, quarantinedQuantity: 10, availableQuantity: 0,
          status: 'quarantine', qualityStatus: 'pending',
        },
      };
      const inspection = await service.createInspection({
        inspectionType: 'incoming', referenceType: 'purchase_receipt', referenceId: 'gr-1',
        productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', lotNumber: 'LOT-1', warehouseId: 'wh-1',
        inspectorId: 'inspector-1', inspectorName: 'Inspector', scheduledDate: mockTimestamp,
        checks: [], inspectedQuantity: 10, qualityHoldQuantity: 10,
      } as any);

      await service.startInspection(inspection.id);
      await service.completeInspection(inspection.id, 'pass', [], 10, 0, 0);

      expect(mockStore.data[COLLECTIONS.STOCK_LEVELS]!['prod-1_wh-1']).toMatchObject({ quantity: 10, quarantinedQuantity: 0, availableQuantity: 10 });
      expect(mockStore.data[COLLECTIONS.STOCK_LOTS]!['lot-1']).toMatchObject({ status: 'active', qualityStatus: 'passed', availableQuantity: 10 });
      expect((await service.getInspectionById(inspection.id))!.qualityHoldReleasedQuantity).toBe(10);
    });

    it('keeps incoming conditional stock unavailable', async () => {
      mockStore.data[COLLECTIONS.STOCK_LEVELS] = {
        'prod-1_wh-1': {
          id: 'prod-1_wh-1', productId: 'prod-1', warehouseId: 'wh-1',
          quantity: 10, reservedQuantity: 0, quarantinedQuantity: 10, blockedQuantity: 0, availableQuantity: 0,
        },
      };
      mockStore.data[COLLECTIONS.STOCK_LOTS] = {
        'lot-1': {
          id: 'lot-1', lotNumber: 'LOT-1', productId: 'prod-1', warehouseId: 'wh-1',
          quantity: 10, reservedQuantity: 0, quarantinedQuantity: 10, availableQuantity: 0,
          status: 'quarantine', qualityStatus: 'pending',
        },
      };
      const inspection = await service.createInspection({
        inspectionType: 'incoming', referenceType: 'purchase_receipt', referenceId: 'gr-1',
        productId: 'prod-1', productCode: 'PC-1', productName: 'Widget', lotNumber: 'LOT-1', warehouseId: 'wh-1',
        inspectorId: 'inspector-1', inspectorName: 'Inspector', scheduledDate: mockTimestamp,
        checks: [], inspectedQuantity: 10, qualityHoldQuantity: 10,
      } as any);

      await service.startInspection(inspection.id);
      await service.completeInspection(inspection.id, 'conditional', [], 5, 0, 5);

      expect(mockStore.data[COLLECTIONS.STOCK_LEVELS]!['prod-1_wh-1']).toMatchObject({ quantity: 10, quarantinedQuantity: 10, availableQuantity: 0 });
       expect(mockStore.data[COLLECTIONS.STOCK_LOTS]!['lot-1']).toMatchObject({ status: 'quarantine' });
    });

    it('rejects invalid inspection completion inputs without changing status', async () => {
      const inspection = await service.createInspection({
        inspectionType: 'incoming', productId: 'prod-1', productName: 'Widget', productCode: 'PC-1',
        scheduledDate: mockTimestamp, checks: [], inspectedQuantity: 10,
      } as any);
      await service.startInspection(inspection.id);

      await expect(service.completeInspection(inspection.id, 'pending', [], 0, 0, 0)).rejects.toThrow('Pending inspections cannot be completed');
      await expect(service.completeInspection(inspection.id, 'pass', [], 9, 1, 0)).rejects.toThrow('passing inspection cannot include failed');
      await expect(service.completeInspection(inspection.id, 'fail', [], 1, 9, 0)).rejects.toThrow('failed inspection cannot include passed');
      await expect(service.completeInspection(inspection.id, 'pass', [], 6, 3, 3)).rejects.toThrow('cannot exceed inspected quantity');
      await expect(service.completeInspection(inspection.id, 'pass', [], 10, 0, -1)).rejects.toThrow('non-negative finite');
      expect((await service.getInspectionById(inspection.id))!.status).toBe('in_progress');
    });

    it('rejects non-positive inspected quantity at creation', async () => {
      await expect(service.createInspection({
        inspectionType: 'incoming', productId: 'prod-1', productName: 'Widget', productCode: 'PC-1',
        scheduledDate: mockTimestamp, checks: [], inspectedQuantity: 0,
      } as any)).rejects.toThrow('positive and finite');
    });

    it('rejects illegal NCR and CAPA transitions and empty CAPA actions', async () => {
      const ncr = await service.createNcr({
        title: 'NCR', description: 'NCR', severity: 'minor', source: 'inspection', affectedQuantity: 1,
        reportedBy: 'user-1', reportedByName: 'User',
      });
      await expect(service.updateNcrStatus(ncr.id, 'closed')).rejects.toThrow('Illegal NCR transition');
      await service.updateNcrStatus(ncr.id, 'investigating');
      await expect(service.closeNcr(ncr.id)).rejects.toThrow('Illegal NCR transition');
      await service.dispositionNcr(ncr.id, 'use_as_is', 'user-1');
      await service.closeNcr(ncr.id);

      await expect(service.createCapa({
        capaType: 'corrective', priority: 'medium', title: 'CAPA', description: 'CAPA', source: 'internal_review',
        targetDate: new Date(), assignedTo: 'user-1', assignedToName: 'User', actions: [],
      })).rejects.toThrow('at least one action');
      const capa = await service.createCapa({
        capaType: 'corrective', priority: 'medium', title: 'CAPA', description: 'CAPA', source: 'internal_review',
        targetDate: new Date(), assignedTo: 'user-1', assignedToName: 'User',
        actions: [{ description: 'Action', responsiblePerson: 'user-2', responsiblePersonName: 'User 2', dueDate: new Date() }],
      });
      await expect(service.updateCapaStatus(capa.id, 'verifying')).rejects.toThrow('Illegal CAPA transition');
    });
  });

  describe('cancelInspection', () => {
    it('should cancel an inspection', async () => {
      const inspection = await service.createInspection({
        inspectionType: 'incoming',
        productId: 'prod-1',
        productName: 'Widget',
        productCode: 'WDG-001',
        scheduledDate: new Date('2026-06-20'),
        inspectedQuantity: 100,
        checks: [],
      } as any);

      await service.cancelInspection(inspection.id);

      const updated = await service.getInspectionById(inspection.id);
      expect(updated!.status).toBe('cancelled');
    });

    it('should reject cancelling a completed inspection', async () => {
      const inspection = await service.createInspection({
        inspectionType: 'incoming',
        productId: 'prod-1',
        productName: 'Widget',
        productCode: 'WDG-001',
        scheduledDate: new Date('2026-06-20'),
        inspectedQuantity: 100,
        checks: [],
      } as any);

      await service.startInspection(inspection.id);
      await service.completeInspection(inspection.id, 'pass', [], 100, 0, 0);

      await expect(service.cancelInspection(inspection.id)).rejects.toThrow(
        'Only scheduled or in-progress inspections can be cancelled',
      );
      expect((await service.getInspectionById(inspection.id))!.status).toBe('completed');
    });
  });

  describe('listInspections', () => {
    it('should filter inspections by type', async () => {
      await service.createInspection({
        inspectionType: 'incoming',
        productId: 'prod-1',
        productName: 'Widget',
        productCode: 'WDG-001',
        scheduledDate: new Date('2026-06-20'),
        inspectedQuantity: 10,
        checks: [],
      } as any);
      await service.createInspection({
        inspectionType: 'final',
        productId: 'prod-2',
        productName: 'Gadget',
        productCode: 'GDG-001',
        scheduledDate: new Date('2026-06-21'),
        inspectedQuantity: 20,
        checks: [],
      } as any);

      const incoming = await service.listInspections({ inspectionType: 'incoming' });
      expect(incoming).toHaveLength(1);
      expect(incoming[0].inspectionType).toBe('incoming');
    });
  });

  describe('listNcrs', () => {
    async function seedNcr(productionOrderId: string | undefined, title: string) {
      return service.createNcr({
        title,
        productId: 'prod-1',
        productName: 'Widget',
        productCode: 'WDG-001',
        severity: 'major',
        source: 'production',
        description: 'Defect found on the line',
        productionOrderId,
        affectedQuantity: 5,
        reportedBy: 'user-1',
        reportedByName: 'Tester',
      } as any);
    }

    it('should filter NCRs by productionOrderId', async () => {
      await seedNcr('po-1', 'NCR for order 1');
      await seedNcr('po-2', 'NCR for order 2');

      const forOrder1 = await service.listNcrs({ productionOrderId: 'po-1' });
      expect(forOrder1).toHaveLength(1);
      expect(forOrder1[0].productionOrderId).toBe('po-1');
      expect(forOrder1[0].title).toBe('NCR for order 1');
    });

    it('should return empty when the order has no NCRs', async () => {
      await seedNcr('po-1', 'NCR for order 1');

      const result = await service.listNcrs({ productionOrderId: 'po-9' });
      expect(result).toHaveLength(0);
    });

    it('should return all NCRs when no productionOrderId is given', async () => {
      await seedNcr('po-1', 'NCR for order 1');
      await seedNcr(undefined, 'NCR without order');

      const result = await service.listNcrs({});
      expect(result).toHaveLength(2);
    });
  });

  describe('createNcr', () => {
    it('should create an NCR in open status', async () => {
      const ncr = await service.createNcr({
        productId: 'prod-1',
        productName: 'Widget',
        productCode: 'WDG-001',
        severity: 'major',
        source: 'incoming_inspection',
        description: 'Dimension out of tolerance',
        affectedQuantity: 50,
      } as any);

      expect(ncr.status).toBe('open');
      expect(ncr.ncrNumber).toMatch(/^NCR-/);
      expect(ncr.severity).toBe('major');
    });

    it('should persist customer link when provided', async () => {
      const ncr = await service.createNcr({
        title: 'Customer complaint',
        productId: 'prod-1',
        productName: 'Widget',
        productCode: 'WDG-001',
        severity: 'major',
        source: 'customer',
        description: 'Scratched surface',
        customerId: 'cust-9',
        customerName: 'Acme Corp',
        affectedQuantity: 12,
        reportedBy: 'user-2',
        reportedByName: 'Laila',
      });

      expect(ncr.customerId).toBe('cust-9');
      expect(ncr.customerName).toBe('Acme Corp');
      const stored = await service.getNcrById(ncr.id);
      expect(stored!.customerId).toBe('cust-9');
      expect(stored!.customerName).toBe('Acme Corp');
    });

    it('should persist reporter identity as id + resolved name', async () => {
      const ncr = await service.createNcr({
        title: 'Reporter identity',
        productId: 'prod-1',
        productName: 'Widget',
        productCode: 'WDG-001',
        severity: 'minor',
        source: 'inspection',
        description: 'Dent found',
        affectedQuantity: 3,
        reportedBy: 'user-9',
        reportedByName: 'Omar Khaled',
      });

      expect(ncr.reportedBy).toBe('user-9');
      expect(ncr.reportedByName).toBe('Omar Khaled');
      const stored = await service.getNcrById(ncr.id);
      expect(stored!.reportedBy).toBe('user-9');
      expect(stored!.reportedByName).toBe('Omar Khaled');
    });

    it('should leave customer fields absent for old create payloads', async () => {
      const ncr = await service.createNcr({
        productId: 'prod-1',
        productName: 'Widget',
        productCode: 'WDG-001',
        severity: 'major',
        source: 'incoming_inspection',
        description: 'Dimension out of tolerance',
        affectedQuantity: 50,
      } as any);

      expect('customerId' in ncr).toBe(false);
      expect('customerName' in ncr).toBe(false);
      const stored = await service.getNcrById(ncr.id);
      expect('customerId' in stored!).toBe(false);
      expect('customerName' in stored!).toBe(false);
    });
  });

  describe('investigateNcr', () => {
    it('should set NCR to investigating with root cause', async () => {
      const ncr = await service.createNcr({
        productId: 'prod-1',
        productName: 'Widget',
        productCode: 'WDG-001',
        severity: 'major',
        source: 'incoming_inspection',
        description: 'Dimension out of tolerance',
        affectedQuantity: 50,
      } as any);

      await service.investigateNcr(ncr.id, 'Tool wear exceeded limits', 'process');

      const updated = await service.getNcrById(ncr.id);
      expect(updated!.status).toBe('investigating');
      expect(updated!.rootCause).toBe('Tool wear exceeded limits');
      expect(updated!.rootCauseCategory).toBe('process');
    });

    it('should persist optional assignee + targetDate (G04)', async () => {
      const ncr = await service.createNcr({
        productId: 'prod-1',
        productName: 'Widget',
        productCode: 'WDG-001',
        severity: 'major',
        source: 'incoming_inspection',
        description: 'Dimension out of tolerance',
        affectedQuantity: 50,
      } as any);

      const targetDate = new Date('2026-08-01T00:00:00Z');
      await service.investigateNcr(ncr.id, 'Tool wear exceeded limits', 'process', {
        assignee: 'Ahmed Hassan',
        targetDate,
      });

      const updated = await service.getNcrById(ncr.id);
      expect(updated!.status).toBe('investigating');
      expect(updated!.assignee).toBe('Ahmed Hassan');
      expect(updated!.targetDate).toEqual(targetDate);
    });

    it('should leave assignee/targetDate absent when old 3-arg call is used (G04)', async () => {
      const ncr = await service.createNcr({
        productId: 'prod-1',
        productName: 'Widget',
        productCode: 'WDG-001',
        severity: 'major',
        source: 'incoming_inspection',
        description: 'Dimension out of tolerance',
        affectedQuantity: 50,
      } as any);

      await service.investigateNcr(ncr.id, 'Tool wear exceeded limits', 'process');

      const updated = await service.getNcrById(ncr.id);
      expect(updated!.status).toBe('investigating');
      expect('assignee' in updated!).toBe(false);
      expect('targetDate' in updated!).toBe(false);
    });
  });

  describe('dispositionNcr', () => {
    it('should set disposition on NCR', async () => {
      const ncr = await service.createNcr({
        productId: 'prod-1',
        productName: 'Widget',
        productCode: 'WDG-001',
        severity: 'major',
        source: 'incoming_inspection',
        description: 'Defect found',
        affectedQuantity: 10,
      } as any);

       await service.updateNcrStatus(ncr.id, 'investigating');
       await service.dispositionNcr(ncr.id, 'rework', 'user-2', 'Rework by line 3');

      const updated = await service.getNcrById(ncr.id);
      expect(updated!.disposition).toBe('rework');
      expect(updated!.dispositionBy).toBe('user-2');
      expect(updated!.dispositionNotes).toBe('Rework by line 3');
    });
  });

  describe('closeNcr', () => {
    it('should close an NCR with optional cost', async () => {
      const ncr = await service.createNcr({
        productId: 'prod-1',
        productName: 'Widget',
        productCode: 'WDG-001',
        severity: 'minor',
        source: 'production',
        description: 'Minor defect',
        affectedQuantity: 5,
      } as any);

       await service.updateNcrStatus(ncr.id, 'investigating');
       await service.dispositionNcr(ncr.id, 'rework', 'user-2');
       await service.closeNcr(ncr.id, 250.5);

      const updated = await service.getNcrById(ncr.id);
      expect(updated!.status).toBe('closed');
      expect(updated!.actualCost).toBe(250.5);
    });
  });

  describe('createCapa', () => {
    it('should create a CAPA in open status with numbered actions', async () => {
      // Parent NCR the create-time reference guard requires.
      mockStore.data[COLLECTIONS.NCRS] = {
        'ncr-1': { id: 'ncr-1', ncrNumber: 'NCR-20260715-001', status: 'open', isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
      };
      const capa = await service.createCapa({
        capaType: 'corrective',
        priority: 'high',
        title: 'Fix tooling process',
        description: 'Root cause identified as tool wear',
        source: 'ncr',
        ncrId: 'ncr-1',
        ncrNumber: 'NCR-20260715-001',
        assignedTo: 'user-2',
        targetDate: new Date('2026-06-20'),
        actions: [
          { title: 'Replace tooling', assignedTo: 'user-3', dueDate: new Date('2026-07-01') },
          { title: 'Update SOP', assignedTo: 'user-4', dueDate: new Date('2026-07-10') },
        ],
      } as any);

      expect(capa.status).toBe('open');
      expect(capa.capaNumber).toMatch(/^CAPA-/);
      expect(capa.ncrId).toBe('ncr-1');
      expect(capa.ncrNumber).toBe('NCR-20260715-001');
      expect(capa.actions).toHaveLength(2);
      expect(capa.actions[0].id).toBe('action-1');
      expect(capa.actions[0].status).toBe('pending');
      expect(capa.actions[1].id).toBe('action-2');
    });
  });

  describe('completeCapaAction', () => {
    it('should mark action completed and advance to verifying when all done', async () => {
      const capa = await service.createCapa({
        capaType: 'corrective',
        priority: 'high',
        title: 'Fix process',
        description: 'Fix',
        assignedTo: 'user-2',
        targetDate: new Date('2026-06-20'),
        actions: [
          { title: 'Action 1', assignedTo: 'user-3', dueDate: new Date('2026-07-01') },
        ],
      } as any);

       await service.updateCapaStatus(capa.id, 'action_planned');
       await service.completeCapaAction(capa.id, 'action-1', 'Done');

      const updated = await service.getCapaById(capa.id);
      expect(updated!.actions[0].status).toBe('completed');
      expect(updated!.actions[0].completedNotes).toBe('Done');
      expect(updated!.status).toBe('verifying');
    });

     it('should keep status action_planned when not all actions are completed', async () => {
      const capa = await service.createCapa({
        capaType: 'corrective',
        priority: 'high',
        title: 'Fix process',
        description: 'Fix',
        assignedTo: 'user-2',
        targetDate: new Date('2026-06-20'),
        actions: [
          { title: 'Action 1', assignedTo: 'user-3', dueDate: new Date('2026-07-01') },
          { title: 'Action 2', assignedTo: 'user-4', dueDate: new Date('2026-07-10') },
        ],
      } as any);

       await service.updateCapaStatus(capa.id, 'action_planned');
       await service.completeCapaAction(capa.id, 'action-1', 'Done');

       const updated = await service.getCapaById(capa.id);
       expect(updated!.status).toBe('action_planned');
       expect(updated!.actions[0].status).toBe('completed');
      expect(updated!.actions[1].status).toBe('pending');
    });
  });

  describe('verifyCapa', () => {
    it('should mark effective and set effective status', async () => {
      const capa = await service.createCapa({
        capaType: 'corrective',
        priority: 'high',
        title: 'Fix',
        description: 'Fix',
        assignedTo: 'user-2',
        targetDate: new Date('2026-06-20'),
        actions: [{ title: 'Do thing', assignedTo: 'user-3', dueDate: new Date('2026-07-01') }],
      } as any);

       await service.updateCapaStatus(capa.id, 'action_planned');
       await service.completeCapaAction(capa.id, 'action-1', 'Done');
      await service.verifyCapa(capa.id, 'effective', 'user-5');

      const updated = await service.getCapaById(capa.id);
      expect(updated!.status).toBe('effective');
      expect(updated!.verificationResult).toBe('effective');
      expect(updated!.verifiedBy).toBe('user-5');
    });

    it('should reopen when verification is not effective', async () => {
      const capa = await service.createCapa({
        capaType: 'corrective',
        priority: 'high',
        title: 'Fix',
        description: 'Fix',
        assignedTo: 'user-2',
        targetDate: new Date('2026-06-20'),
        actions: [{ title: 'Do thing', assignedTo: 'user-3', dueDate: new Date('2026-07-01') }],
      } as any);

       await service.updateCapaStatus(capa.id, 'action_planned');
       await service.completeCapaAction(capa.id, 'action-1', 'Done');
       await service.verifyCapa(capa.id, 'ineffective', 'user-5');

      const updated = await service.getCapaById(capa.id);
      expect(updated!.status).toBe('open');
    });
  });

  describe('getDashboardSummary', () => {
    it('should return summary with counts and yield', async () => {
      await service.createNcr({
        productId: 'prod-1', productName: 'W', productCode: 'C',
        severity: 'critical', source: 'production', description: 'X', affectedQuantity: 1,
      } as any);

      await service.createNcr({
        productId: 'prod-2', productName: 'G', productCode: 'D',
        severity: 'major', source: 'incoming', description: 'Y', affectedQuantity: 5,
      } as any);

      const summary = await service.getDashboardSummary();
      expect(summary.openNcrs).toBe(2);
      expect(summary.criticalNcrs).toBe(1);
      expect(summary.ncrTrend).toHaveLength(6);
      expect(summary.currentYield).toBe(0);
      expect(summary.yieldNumerator).toBe(0);
      expect(summary.yieldDenominator).toBe(0);
    });

    it('should report yield numerator/denominator from completed inspections', async () => {
      const mkInspection = () => service.createInspection({
        inspectionType: 'incoming',
        productId: 'prod-1',
        productName: 'Widget',
        productCode: 'WDG-001',
        scheduledDate: new Date('2026-06-20'),
        inspectedQuantity: 10,
        checks: [],
      } as any);

      const pass = await mkInspection();
      const fail = await mkInspection();
      await service.startInspection(pass.id);
      await service.completeInspection(pass.id, 'pass', [], 10, 0, 0);
      await service.startInspection(fail.id);
      await service.completeInspection(fail.id, 'fail', [], 0, 10, 0);

      const summary = await service.getDashboardSummary();
      expect(summary.yieldDenominator).toBe(2);
      expect(summary.yieldNumerator).toBe(1);
      expect(summary.currentYield).toBe(50);
    });
  });

  /**
   * G-nc: `getDashboardSummary` must agree with the rest of the app about which
   * NCRs are open.
   *
   * `verified` means the corrective action is finished but QA has not signed the
   * goods off, and that is precisely the state in which goods must stay blocked:
   * `getOpenNcrsForGr` (posting guard) and `isOpenNcr` in
   * modules/procurement/lib/dashboardAlerts.ts (tested in dashboardAlerts.test.ts)
   * both count `verified` as OPEN. The dashboard KPI list was the only dissenter,
   * so a `verified` NCR blocked goods-receipt posting while the dashboard
   * reported 0 open NCRs.
   */
  describe('getDashboardSummary open-NCR set', () => {
    function seedNcr(id: string, status: string, severity = 'major'): void {
      const col = COLLECTIONS.NCRS;
      mockStore.data[col] = mockStore.data[col] ?? {};
      // `reportedDate` is required because getDashboardSummary also builds the
      // 6-month NCR trend, whose `reportedDate >= ...` constraint this file's
      // firebase mock does not filter on (it only implements ==, in, < and !=),
      // so every seeded row reaches the trend loop.
      mockStore.data[col]![id] = {
        ncrNumber: id, status, severity, reportedDate: mockTimestamp, createdAt: mockTimestamp,
      };
    }

    it('counts a verified NCR as open', async () => {
      seedNcr('ncr-verified', 'verified');
      seedNcr('ncr-closed', 'closed');
      seedNcr('ncr-cancelled', 'cancelled');

      const summary = await service.getDashboardSummary();
      expect(summary.openNcrs).toBe(1);
    });

    it('agrees with isOpenNcr for every NCR status', async () => {
      // The exact 7 members of Ncr['status'] (src/types/firebase/ncr.ts). A
      // pinned literal rather than an import, so the test also fails if someone
      // adds a status to the type without deciding whether it counts as open.
      const statuses = [
        'open', 'investigating', 'containment', 'corrective_action',
        'verified', 'closed', 'cancelled',
      ] as const;
      // isOpenNcr is the single tested definition of "open" (everything except
      // closed/cancelled). Seed one NCR per status and assert the KPI matches.
      const { isOpenNcr } = await import('../../modules/procurement/lib/dashboardAlerts');
      const expected = statuses.filter((s) => isOpenNcr({ status: s } as never)).length;
      expect(expected).toBe(5);

      statuses.forEach((s, i) => seedNcr(`ncr-${i}`, s));

      const summary = await service.getDashboardSummary();
      expect(summary.openNcrs).toBe(expected);
    });

    it('counts a critical verified NCR as critical-open', async () => {
      seedNcr('ncr-verified-critical', 'verified', 'critical');
      seedNcr('ncr-cancelled-critical', 'cancelled', 'critical');

      const summary = await service.getDashboardSummary();
      // The critical query used `status != 'closed'`, which also matched
      // 'cancelled' and so disagreed with the openNcrs count for the same rows.
      expect(summary.criticalNcrs).toBe(1);
    });
  });

  describe('permission check', () => {
    it('should throw if user lacks quality:write', async () => {
      vi.mocked(AuthorizationService.requirePermission).mockRejectedValueOnce(new Error('Permission denied'));

      await expect(service.createInspection({
        inspectionType: 'incoming', productId: 'p', productName: 'W', productCode: 'C',
        scheduledDate: mockTimestamp, inspectedQuantity: 1, checks: [],
      } as any)).rejects.toThrow('Permission denied');
    });
  });
});
