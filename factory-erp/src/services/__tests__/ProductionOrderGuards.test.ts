/**
 * H2 / H6 / H7 — production order + BOM activation guards.
 *
 * H2  createProductionOrder only accepts an EXISTING, ACTIVE BOM whose product
 *     matches the order's product.
 * H6  cancelProductionOrder refuses an order that already consumed material /
 *     received output, and short-close refuses an order whose cost is booked
 *     with no output (stranded WIP). Both block BEFORE any write.
 * H7  the "one active BOM per product+plant+window" invariant is enforced
 *     inside activateBom's transaction through a per-product+plant claim
 *     document, so two concurrent activations cannot both win.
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
      if (third === undefined) return { col: second };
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
    setDoc: vi.fn(async (ref: { col: string; id: string }, data: Record<string, unknown>) => {
      if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
      mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
    }),
    query: vi.fn((colRef: { id: string }, ...cs: unknown[]) => {
      const parsed: { field: string; op: string; value: unknown }[] = [];
      for (const c of cs) if (c && typeof c === 'object' && 'field' in (c as object) && 'op' in (c as object)) parsed.push(c as { field: string; op: string; value: unknown });
      return { col: colRef.id, collectionName: colRef.id, constraints: parsed };
    }),
    where: vi.fn((f: string, o: string, v: unknown) => ({ field: f, op: o, value: v })),
    orderBy: vi.fn(() => ({})), limit: vi.fn(() => ({})), startAfter: vi.fn(() => ({})),
    serverTimestamp: vi.fn(() => mockTimestamp),
    Timestamp: { now: vi.fn(() => mockTimestamp), fromDate: vi.fn((d: Date) => ({ toDate: () => d, valueOf: () => d.getTime() })) },
    // Real Firestore rejects a read that follows a write in the same
    // transaction; the mock enforces it so read-phase ordering stays honest.
    runTransaction: vi.fn(async (_db: unknown, cb: (txn: any) => Promise<unknown>) => {
      let hasWritten = false;
      const txn = {
        get: async (ref: { col: string; id: string }) => {
          if (hasWritten) throw new Error(`transaction read-after-write: ${ref.col}/${ref.id}`);
          const d = mockStore.data[ref.col]?.[ref.id];
          if (!d) return { id: ref.id, exists: () => false, data: () => undefined };
          return { id: ref.id, exists: () => true, data: () => ({ ...d }) };
        },
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          hasWritten = true;
          if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
          mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
        },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          hasWritten = true;
          if (mockStore.data[ref.col]?.[ref.id]) {
            mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp };
          }
        },
        delete: (ref: { col: string; id: string }) => { hasWritten = true; delete mockStore.data[ref.col]?.[ref.id]; },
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

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockResolvedValue(mockAuthCtx),
    requireAllPermissions: vi.fn().mockResolvedValue(mockAuthCtx),
    resolveAuthContext: vi.fn().mockResolvedValue(mockAuthCtx),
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
    }),
  },
  accountingService: { getById: vi.fn(async () => null) },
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
    resolveEntry: vi.fn(async () => ({ lines: [], currency: 'SAR' })),
    emit: vi.fn(async () => 'je-1'),
  },
}));

const { ProductionService } = await import('../ProductionService');

const MS = (iso: string) => ({ toDate: () => new Date(iso), valueOf: () => new Date(iso).getTime() });

/**
 * A seeded ACTIVE BOM.
 *
 * It carries ONE priced component line rather than an empty `items: []`. A BOM with
 * no component lines is not a recipe, and `createProductionOrder` now validates the
 * BOM it freezes onto the order — an unpriced or empty basis would produce an order
 * that can never complete. `unitCost: 0` keeps these guard assertions cost-neutral:
 * they are about which BOM is accepted or refused, not about material figures.
 */
function seedBom(id: string, overrides: Record<string, unknown> = {}) {
  if (!mockStore.data[COLLECTIONS.BOMS]) mockStore.data[COLLECTIONS.BOMS] = {};
  mockStore.data[COLLECTIONS.BOMS]![id] = {
    id, productId: 'prod-fg', name: 'BOM', version: '1.0', status: 'active',
    items: [
      { productId: 'prod-raw', productCode: 'RAW-1', productName: 'Raw', quantity: 1, unit: 'pcs', unitCost: 0, wastePercentage: 0 },
    ],
    totalCost: 0, createdAt: mockTimestamp, updatedAt: mockTimestamp,
    ...overrides,
  };
  return mockStore.data[COLLECTIONS.BOMS]![id]!;
}

function seedOrder(id: string, overrides: Record<string, unknown> = {}) {
  if (!mockStore.data[COLLECTIONS.PRODUCTION_ORDERS]) mockStore.data[COLLECTIONS.PRODUCTION_ORDERS] = {};
  mockStore.data[COLLECTIONS.PRODUCTION_ORDERS]![id] = {
    id, orderNumber: 'PO-1', productId: 'prod-fg', bomId: 'bom-1',
    quantity: 10, producedQuantity: 0, status: 'processing', createdBy: 'user-1',
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
    ...overrides,
  };
  return mockStore.data[COLLECTIONS.PRODUCTION_ORDERS]![id]!;
}

function orders() {
  return Object.values(mockStore.data[COLLECTIONS.PRODUCTION_ORDERS] ?? {}) as Record<string, unknown>[];
}

describe('production order guards', () => {
  let service: InstanceType<typeof ProductionService>;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    vi.clearAllMocks();
    service = new ProductionService();
  });

  // ── H2: BOM validation on createProductionOrder ──────────────────────────────
  describe('H2 createProductionOrder BOM validation', () => {
    it('rejects a BOM id that does not exist, committing nothing', async () => {
      await expect(service.createProductionOrder({ productId: 'prod-fg', bomId: 'bom-missing', quantity: 5 }))
        .rejects.toThrow(/BOM not found: bom-missing/);
      expect(orders()).toHaveLength(0);
    });

    it('rejects a BOM that is not active', async () => {
      seedBom('bom-draft', { status: 'draft' });
      await expect(service.createProductionOrder({ productId: 'prod-fg', bomId: 'bom-draft', quantity: 5 }))
        .rejects.toThrow(/is draft, not active/);
      expect(orders()).toHaveLength(0);
    });

    it('rejects an archived BOM', async () => {
      seedBom('bom-old', { status: 'archived' });
      await expect(service.createProductionOrder({ productId: 'prod-fg', bomId: 'bom-old', quantity: 5 }))
        .rejects.toThrow(/is archived, not active/);
      expect(orders()).toHaveLength(0);
    });

    it('rejects a BOM that belongs to a different product', async () => {
      seedBom('bom-other', { productId: 'prod-other', status: 'active' });
      await expect(service.createProductionOrder({ productId: 'prod-fg', bomId: 'bom-other', quantity: 5 }))
        .rejects.toThrow(/belongs to a different product/);
      expect(orders()).toHaveLength(0);
    });

    it('accepts an active BOM of the same product', async () => {
      seedBom('bom-ok');
      const order = await service.createProductionOrder({ productId: 'prod-fg', bomId: 'bom-ok', quantity: 5 });
      expect(order.status).toBe('pending');
      expect(order.bomId).toBe('bom-ok');
    });
  });

  // ── H6: cancel / short-close must not strand consumption ─────────────────────
  describe('H6 cancel and short-close consumption guards', () => {
    it('cancels an order that consumed nothing', async () => {
      seedOrder('order-1', { status: 'approved' });
      await service.cancelProductionOrder('order-1');
      expect(orders()[0]!.status).toBe('cancelled');
    });

    it('refuses to cancel an order that already produced output (nothing committed)', async () => {
      seedOrder('order-1', { status: 'partially_completed', producedQuantity: 4, totalMaterialCost: 40 });
      await expect(service.cancelProductionOrder('order-1'))
        .rejects.toThrow(/already consumed materials and received output/);
      expect(orders()[0]!.status).toBe('partially_completed');
      expect(orders()[0]!.cancelledBy).toBeUndefined();
    });

    it('names short-close as the accounting-correct alternative', async () => {
      seedOrder('order-1', { status: 'processing', producedQuantity: 0, totalProductionCost: 10, materialIssueEntryId: 'je-1' });
      await expect(service.cancelProductionOrder('order-1')).rejects.toThrow(/Use short-close/);
    });

    it('refuses to cancel on a booked-cost order even with zero produced quantity', async () => {
      seedOrder('order-1', { status: 'processing', producedQuantity: 0, totalProductionCost: 0, materialIssueEntryId: 'je-9' });
      await expect(service.cancelProductionOrder('order-1')).rejects.toThrow(/already consumed materials/);
      expect(orders()[0]!.status).toBe('processing');
    });

    it('short-closes a consuming order, keeping produced quantity and cost on record', async () => {
      seedOrder('order-1', {
        status: 'partially_completed', producedQuantity: 6, totalMaterialCost: 60, totalProductionCost: 60,
      });
      await service.shortCloseProductionOrder('order-1', 'machine down');
      const order = orders()[0]!;
      expect(order.status).toBe('completed');
      expect(order.shortClosed).toBe(true);
      expect(order.shortCloseReason).toBe('machine down');
      expect(order.producedQuantity).toBe(6);
      expect(order.totalProductionCost).toBe(60);
    });

    it('refuses to short-close an order whose cost is booked with no output (stranded WIP)', async () => {
      seedOrder('order-1', { status: 'processing', producedQuantity: 0, totalMaterialCost: 25 });
      await expect(service.shortCloseProductionOrder('order-1', 'give up'))
        .rejects.toThrow(/WIP would be stranded/);
      const order = orders()[0]!;
      expect(order.status).toBe('processing');
      expect(order.shortClosed).toBeUndefined();
    });
  });

  // ── H7: one active BOM per product+plant+window, enforced in the txn ─────────
  describe('H7 activateBom atomic claim', () => {
    it('activates a draft BOM and records a claim in the same transaction', async () => {
      seedBom('bom-1', { status: 'draft' });
      await service.activateBom('bom-1');

      expect((mockStore.data[COLLECTIONS.BOMS]!['bom-1'] as Record<string, unknown>).status).toBe('active');
      const claim = mockStore.data[COLLECTIONS.BOM_ACTIVATION_CLAIMS]!['prod-fg__global'] as Record<string, unknown>;
      expect(claim.claims).toHaveLength(1);
      expect((claim.claims as Array<Record<string, unknown>>)[0]).toMatchObject({ bomId: 'bom-1', version: '1.0' });
    });

    it('blocks a second overlapping BOM for the same product+plant', async () => {
      seedBom('bom-1', { status: 'draft', name: 'First' });
      seedBom('bom-2', { status: 'draft', name: 'Second' });
      await service.activateBom('bom-1');

      await expect(service.activateBom('bom-2')).rejects.toThrow(/already has an active BOM/);
      expect((mockStore.data[COLLECTIONS.BOMS]!['bom-2'] as Record<string, unknown>).status).toBe('draft');
    });

    it('enforces the claim even when the active BOM predates the claim document', async () => {
      // A legacy active BOM with no claim entry: the pre-transaction query must
      // still block the overlapping activation.
      seedBom('bom-legacy', { status: 'active', name: 'Legacy' });
      seedBom('bom-new', { status: 'draft', name: 'New' });
      await expect(service.activateBom('bom-new')).rejects.toThrow(/Legacy v1\.0/);
      expect((mockStore.data[COLLECTIONS.BOMS]!['bom-new'] as Record<string, unknown>).status).toBe('draft');
    });

    it('allows a non-overlapping effective window for the same product', async () => {
      seedBom('bom-1', { status: 'draft', effectiveFrom: MS('2026-01-01'), effectiveTo: MS('2026-06-30') });
      seedBom('bom-2', { status: 'draft', effectiveFrom: MS('2026-07-01'), effectiveTo: MS('2026-12-31') });
      await service.activateBom('bom-1');
      await service.activateBom('bom-2');
      expect((mockStore.data[COLLECTIONS.BOMS]!['bom-2'] as Record<string, unknown>).status).toBe('active');
      const claim = mockStore.data[COLLECTIONS.BOM_ACTIVATION_CLAIMS]!['prod-fg__global'] as Record<string, unknown>;
      expect(claim.claims).toHaveLength(2);
    });

    it('treats a different plant as a different scope', async () => {
      seedBom('bom-global', { status: 'draft', plantId: undefined });
      seedBom('bom-plant', { status: 'draft', plantId: 'wh-1' });
      await service.activateBom('bom-global');
      await service.activateBom('bom-plant');
      expect((mockStore.data[COLLECTIONS.BOMS]!['bom-plant'] as Record<string, unknown>).status).toBe('active');
      expect(mockStore.data[COLLECTIONS.BOM_ACTIVATION_CLAIMS]!['prod-fg__wh-1']).toBeDefined();
      expect(mockStore.data[COLLECTIONS.BOM_ACTIVATION_CLAIMS]!['prod-fg__global']).toBeDefined();
    });

    it('releases the claim on archive so the window can be reused', async () => {
      seedBom('bom-1', { status: 'draft' });
      seedBom('bom-2', { status: 'draft' });
      await service.activateBom('bom-1');
      await service.archiveBom('bom-1');

      const claim = mockStore.data[COLLECTIONS.BOM_ACTIVATION_CLAIMS]!['prod-fg__global'] as Record<string, unknown>;
      expect(claim.claims).toHaveLength(0);
      await service.activateBom('bom-2');
      expect((mockStore.data[COLLECTIONS.BOMS]!['bom-2'] as Record<string, unknown>).status).toBe('active');
    });

    it('rejects activating a non-draft BOM without touching the claim', async () => {
      seedBom('bom-1', { status: 'active' });
      await expect(service.activateBom('bom-1')).rejects.toThrow(/Only draft BOMs can be activated/);
      expect(mockStore.data[COLLECTIONS.BOM_ACTIVATION_CLAIMS]).toBeUndefined();
    });
  });
});
