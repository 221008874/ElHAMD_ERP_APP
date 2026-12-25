/**
 * M14 / M15 / M16 — BOM and production-order creation guards.
 *
 * M14 createBom must reject an empty component list, aggregate duplicate
 *     component lines, and derive the stored total server-side as the
 *     waste-INCLUSIVE figure (quantity × unitCost × (1 + waste%)).
 * M15 createProductionOrder must reject a non-positive / non-finite quantity.
 * M16 an explicitly supplied routing must exist, be ACTIVE, belong to the
 *     order's product, and be effective on the order's start date.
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
  permissions: ['production:write', 'production:approve'] as any,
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

const { ProductionService } = await import('../ProductionService');

const MS = (iso: string) => ({ toDate: () => new Date(iso), valueOf: () => new Date(iso).getTime() });

function boms() {
  return Object.values(mockStore.data[COLLECTIONS.BOMS] ?? {}) as Record<string, unknown>[];
}

function orders() {
  return Object.values(mockStore.data[COLLECTIONS.PRODUCTION_ORDERS] ?? {}) as Record<string, unknown>[];
}

function seedBom(id: string, overrides: Record<string, unknown> = {}) {
  const col = COLLECTIONS.BOMS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col]![id] = {
    id, productId: 'prod-fg', name: 'BOM', version: '1.0', status: 'active',
    items: [{ productId: 'comp-1', productCode: 'C1', productName: 'Comp', quantity: 1, unit: 'pcs', unitCost: 1 }],
    totalCost: 1, createdAt: mockTimestamp, updatedAt: mockTimestamp,
    ...overrides,
  };
  return mockStore.data[col]![id]!;
}

function seedRouting(id: string, overrides: Record<string, unknown> = {}) {
  const col = COLLECTIONS.PRODUCTION_ROUTINGS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col]![id] = {
    id, productId: 'prod-fg', name: 'Routing', version: '1.0', status: 'active',
    steps: [{ stepNumber: 1, name: 'Cut', workCenterId: 'wc-1', setupTimeMinutes: 1, runTimeMinutes: 1, quantityPerStep: 1 }],
    totalSetupTime: 1, totalRunTime: 1, totalLeadTime: 2, estimatedCostPerUnit: 0,
    standardMaterialCostPerUnit: 10, standardLaborCostPerUnit: 0, standardOverheadCostPerUnit: 0,
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
    ...overrides,
  };
  return mockStore.data[col]![id]!;
}

describe('BOM and production-order creation guards', () => {
  let service: InstanceType<typeof ProductionService>;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    vi.clearAllMocks();
    // createBom / createProductionOrder validate the product master before
    // writing, so the recipe's own product must exist in the fixture.
    mockStore.data[COLLECTIONS.PRODUCTS] = {
      'prod-fg': { id: 'prod-fg', code: 'FG-1', name: 'Finished Good', unit: 'pcs', baseUnit: 'pcs', isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
      'prod-finished': { id: 'prod-finished', code: 'FG-2', name: 'Finished', unit: 'pcs', baseUnit: 'pcs', isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
      'p': { id: 'p', code: 'P', name: 'Free BOM Target', unit: 'pcs', baseUnit: 'pcs', isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
    };
    service = new ProductionService();
  });

  // ── M14 ──────────────────────────────────────────────────────────────────
  describe('updateBom — editing a recipe in place', () => {
    /**
     * A BOM was previously create-only: `BomUpdate` was declared but never wired
     * to anything, and the revision flow copied items verbatim so it could never
     * change them either. These pin the edit path that replaced that gap.
     *
     * Safe for work already in flight because each production order froze its own
     * `bomSnapshot` at creation and the rules block any later change to it — an
     * edit re-prices FUTURE orders only.
     */
    it('rewrites the material list and re-derives the total', async () => {
      seedBom('bom-edit');

      const updated = await service.updateBom('bom-edit', {
        items: [
          { productId: 'comp-1', productCode: 'C1', productName: 'Comp', quantity: 4, unit: 'pcs', unitCost: 5 },
          { productId: 'comp-2', productCode: 'C2', productName: 'Other', quantity: 2, unit: 'pcs', unitCost: 3 },
        ],
      });

      // 4×5 + 2×3 = 26, derived server-side.
      expect(updated.totalCost).toBe(26);
      expect(updated.items).toHaveLength(2);
      const stored = boms().find((b) => b.id === 'bom-edit')!;
      expect(stored.totalCost).toBe(26);
      expect((stored.items as unknown[]).length).toBe(2);
    });

    it('cannot persist a client-supplied total', async () => {
      // `updateBom` takes no `totalCost` parameter at all, so the derived
      // figure is the only one that can land.
      seedBom('bom-edit', {
        items: [{ productId: 'comp-1', productCode: 'C1', productName: 'C', quantity: 2, unit: 'pcs', unitCost: 7 }],
        totalCost: 14,
      });

      const updated = await service.updateBom('bom-edit', {
        items: [{ productId: 'comp-1', productCode: 'C1', productName: 'C', quantity: 2, unit: 'pcs', unitCost: 7 }],
      });

      expect(updated.totalCost).toBe(14);
    });

    it('refuses an unpriced line instead of storing it as zero', async () => {
      seedBom('bom-edit');

      await expect(service.updateBom('bom-edit', {
        items: [{ productId: 'comp-1', productCode: 'C1', productName: 'Comp', quantity: 2, unit: 'pcs' } as never],
      })).rejects.toThrow(/a unit cost is required/);

      // Untouched — the original recipe survives the refusal.
      expect(boms().find((b) => b.id === 'bom-edit')!.totalCost).toBe(1);
    });

    it('accepts an explicitly free component', async () => {
      seedBom('bom-edit');

      const updated = await service.updateBom('bom-edit', {
        items: [{ productId: 'comp-1', productCode: 'C1', productName: 'Comp', quantity: 3, unit: 'pcs', unitCost: 0 }],
      });

      expect(updated.totalCost).toBe(0);
      expect(Number.isNaN(updated.totalCost)).toBe(false);
    });

    it('refuses an ARCHIVED BOM — the recipe is frozen for the record', async () => {
      seedBom('bom-archived', { status: 'archived' });

      await expect(service.updateBom('bom-archived', {
        items: [{ productId: 'comp-1', productCode: 'C1', productName: 'Comp', quantity: 9, unit: 'pcs', unitCost: 1 }],
      })).rejects.toThrow(/archived BOM cannot be edited/);
    });

    it('never moves the lifecycle status', async () => {
      // `updateBom` takes no `status`; the guards live in activateBom/archiveBom.
      seedBom('bom-draft', { status: 'draft' });

      const updated = await service.updateBom('bom-draft', {
        items: [{ productId: 'comp-1', productCode: 'C1', productName: 'C', quantity: 1, unit: 'pcs', unitCost: 2 }],
      });

      expect(updated.status).toBe('draft');
    });

    it('keeps the version when none is supplied, and applies one when it is', async () => {
      seedBom('bom-v', { version: '1.0' });

      const kept = await service.updateBom('bom-v', {
        items: [{ productId: 'comp-1', productCode: 'C1', productName: 'C', quantity: 1, unit: 'pcs', unitCost: 2 }],
      });
      expect(kept.version).toBe('1.0');

      const bumped = await service.updateBom('bom-v', {
        items: [{ productId: 'comp-1', productCode: 'C1', productName: 'C', quantity: 1, unit: 'pcs', unitCost: 2 }],
        version: '2.0',
      });
      expect(bumped.version).toBe('2.0');
    });

    it('rejects an effective window that ends before it starts', async () => {
      seedBom('bom-w');

      await expect(service.updateBom('bom-w', {
        items: [{ productId: 'comp-1', productCode: 'C1', productName: 'C', quantity: 1, unit: 'pcs', unitCost: 1 }],
        effectiveFrom: new Date('2026-05-01'),
        effectiveTo: new Date('2026-04-01'),
      })).rejects.toThrow(/effectiveTo must be after effectiveFrom/);
    });

    it('throws for a BOM that does not exist', async () => {
      await expect(service.updateBom('nope', {
        items: [{ productId: 'comp-1', productCode: 'C1', productName: 'C', quantity: 1, unit: 'pcs', unitCost: 1 }],
      })).rejects.toThrow(/BOM not found/);
    });

    it('leaves an existing valid BOM untouched when the edit is refused', async () => {
      const before = { ...seedBom('bom-safe') };

      await expect(service.updateBom('bom-safe', {
        items: [{ productId: 'comp-1', productCode: 'C1', productName: 'C', quantity: 1, unit: 'pcs', unitCost: -5 }],
      })).rejects.toThrow(/non-negative finite number/);

      const after = boms().find((b) => b.id === 'bom-safe')!;
      expect(after.items).toEqual(before.items);
      expect(after.totalCost).toBe(before.totalCost);
    });
  });

  describe('M14 createBom integrity', () => {
    it('rejects a BOM with no component lines, committing nothing', async () => {
      await expect(service.createBom({
        productId: 'prod-fg', name: 'Empty', version: '1.0', items: [],
      })).rejects.toThrow(/at least one component line/);
      expect(boms()).toHaveLength(0);
    });

    it('rejects a line without a component product', async () => {
      await expect(service.createBom({
        productId: 'prod-fg', name: 'Bad', version: '1.0',
        items: [{ productId: '', productCode: '', productName: '', quantity: 1, unit: 'pcs', unitCost: 1 }],
      })).rejects.toThrow(/a component product is required/);
      expect(boms()).toHaveLength(0);
    });

    it('rejects a non-positive or non-finite line quantity', async () => {
      const base = { productId: 'comp-1', productCode: 'C1', productName: 'Comp', unit: 'pcs', unitCost: 1 };
      await expect(service.createBom({ productId: 'p', name: 'n', version: '1', items: [{ ...base, quantity: 0 }] }))
        .rejects.toThrow(/quantity must be a positive finite number/);
      await expect(service.createBom({ productId: 'p', name: 'n', version: '1', items: [{ ...base, quantity: Number.NaN }] }))
        .rejects.toThrow(/quantity must be a positive finite number/);
      expect(boms()).toHaveLength(0);
    });

    it('rejects a negative or non-finite line cost', async () => {
      const base = { productId: 'comp-1', productCode: 'C1', productName: 'Comp', unit: 'pcs', quantity: 1 };
      await expect(service.createBom({ productId: 'p', name: 'n', version: '1', items: [{ ...base, unitCost: -1 }] }))
        .rejects.toThrow(/unit cost must be a non-negative finite number/);
      await expect(service.createBom({ productId: 'p', name: 'n', version: '1', items: [{ ...base, unitCost: Number.POSITIVE_INFINITY }] }))
        .rejects.toThrow(/unit cost must be a non-negative finite number/);
      expect(boms()).toHaveLength(0);
    });

    /**
     * I1 / I3 — a MISSING cost must be refused; an EXPLICIT `0` must not be.
     *
     * These were conflated by `item.unitCost ?? 0`. An absent cost therefore
     * passed validation as a valid `0`, and `bomTotalCost` then read the RAW
     * field and persisted `Bom.totalCost: NaN` — a figure displayed on the BOM
     * list, the revision dialog and the production-order cost preview.
     *
     * `0` stays legal because a free / internally-supplied component is a real
     * business value, pinned independently by `MaterialCostingService.test.ts`
     * ("still allows an explicitly free component").
     */
    it('rejects a line with NO unit cost instead of coercing it to zero', async () => {
      const base = { productId: 'comp-1', productCode: 'C1', productName: 'Comp', unit: 'pcs', quantity: 2 };
      await expect(
        service.createBom({ productId: 'p', name: 'n', version: '1', items: [{ ...base } as never] }),
      ).rejects.toThrow(/a unit cost is required/);
      expect(boms()).toHaveLength(0);
    });

    it('rejects a null unit cost too', async () => {
      const base = { productId: 'comp-1', productCode: 'C1', productName: 'Comp', unit: 'pcs', quantity: 2 };
      await expect(
        service.createBom({ productId: 'p', name: 'n', version: '1', items: [{ ...base, unitCost: null } as never] }),
      ).rejects.toThrow(/a unit cost is required/);
      expect(boms()).toHaveLength(0);
    });

    it('ACCEPTS an explicit zero cost — a free component is a real value', async () => {
      const bom = await service.createBom({
        productId: 'p', name: 'Free', version: '1',
        items: [{ productId: 'comp-1', productCode: 'C1', productName: 'Comp', unit: 'pcs', quantity: 3, unitCost: 0 }],
      });
      expect(bom.totalCost).toBe(0);
      expect(Number.isNaN(bom.totalCost)).toBe(false);
    });

    it('never persists a NaN total, whatever the input', async () => {
      const cases = [
        { productId: 'comp-1', productCode: 'C1', productName: 'Comp', unit: 'pcs', quantity: 2 },            // absent
        { productId: 'comp-1', productCode: 'C1', productName: 'Comp', unit: 'pcs', quantity: 2, unitCost: Number.NaN },
        { productId: 'comp-1', productCode: 'C1', productName: 'Comp', unit: 'pcs', quantity: 2, unitCost: Number.POSITIVE_INFINITY },
      ];
      for (const item of cases) {
        await expect(
          service.createBom({ productId: 'p', name: 'n', version: '1', items: [item as never] }),
        ).rejects.toThrow();
      }
      // Nothing was written, so there is nothing whose total could be NaN.
      expect(boms()).toHaveLength(0);
    });

    it('a mixed BOM — one priced line, one unpriced — is refused whole', async () => {
      // Refusing per-line rather than silently zeroing is the point: a partial
      // BOM would look priced while costing at zero for the missing component.
      await expect(service.createBom({
        productId: 'p', name: 'Mixed', version: '1',
        items: [
          { productId: 'comp-1', productCode: 'C1', productName: 'Priced', unit: 'pcs', quantity: 1, unitCost: 5 },
          { productId: 'comp-2', productCode: 'C2', productName: 'Unpriced', unit: 'pcs', quantity: 1 } as never,
        ],
      })).rejects.toThrow(/a unit cost is required/);
      expect(boms()).toHaveLength(0);
    });

    it('aggregates duplicate component lines into one weighted-quantity line', async () => {
      const bom = await service.createBom({
        productId: 'prod-fg', name: 'Dupes', version: '1.0',
        items: [
          { productId: 'comp-1', productCode: 'C1', productName: 'Comp', quantity: 2, unit: 'pcs', unitCost: 5, wastePercentage: 0 },
          { productId: 'comp-1', productCode: 'C1', productName: 'Comp', quantity: 3, unit: 'pcs', unitCost: 5, wastePercentage: 0 },
          { productId: 'comp-2', productCode: 'C2', productName: 'Other', quantity: 1, unit: 'pcs', unitCost: 4, wastePercentage: 0 },
        ],
      });

      expect(bom.items).toHaveLength(2);
      const comp1 = bom.items.find((i) => i.productId === 'comp-1')!;
      expect(comp1.quantity).toBe(5);
      // 5 × 5 = 25, plus the other line 1 × 4 = 4.
      expect(bom.totalCost).toBe(29);
    });

    it('derives a waste-inclusive total, ignoring a client-supplied one', async () => {
      const bom = await service.createBom({
        productId: 'prod-fg', name: 'Waste', version: '1.0',
        items: [
          { productId: 'comp-1', productCode: 'C1', productName: 'Comp', quantity: 10, unit: 'pcs', unitCost: 5, wastePercentage: 10 },
        ],
        totalCost: 999999,
      });

      // 10 × 5 × 1.1 = 55
      expect(bom.totalCost).toBe(55);
      expect(boms()[0]!.totalCost).toBe(55);
    });

    it('sums waste and non-waste lines into one derived total', async () => {
      const bom = await service.createBom({
        productId: 'prod-fg', name: 'Mixed', version: '1.0',
        items: [
          { productId: 'comp-1', productCode: 'C1', productName: 'A', quantity: 2, unit: 'pcs', unitCost: 10, wastePercentage: 25 },
          { productId: 'comp-2', productCode: 'C2', productName: 'B', quantity: 3, unit: 'pcs', unitCost: 2, wastePercentage: 0 },
        ],
      });
      // 2 × 10 × 1.25 = 25, plus 3 × 2 = 6
      expect(bom.totalCost).toBe(31);
    });
  });

  // ── M15 ──────────────────────────────────────────────────────────────────
  describe('M15 createProductionOrder quantity', () => {
    it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
      'rejects a non-positive or non-finite quantity (%s), committing nothing',
      async (quantity) => {
        seedBom('bom-1');
        await expect(service.createProductionOrder({ productId: 'prod-fg', bomId: 'bom-1', quantity }))
          .rejects.toThrow(/quantity must be a positive finite number/);
        expect(orders()).toHaveLength(0);
      },
    );

    it('rejects the quantity before touching the BOM', async () => {
      await expect(service.createProductionOrder({ productId: 'prod-fg', bomId: 'bom-missing', quantity: 0 }))
        .rejects.toThrow(/quantity must be a positive finite number/);
    });

    it('accepts a positive quantity', async () => {
      seedBom('bom-1');
      const order = await service.createProductionOrder({ productId: 'prod-fg', bomId: 'bom-1', quantity: 5 });
      expect(order.quantity).toBe(5);
      expect(orders()).toHaveLength(1);
    });
  });

  // ── M16 ──────────────────────────────────────────────────────────────────
  describe('M16 createProductionOrder routing validation', () => {
    it('rejects a routing that does not exist, committing nothing', async () => {
      seedBom('bom-1');
      await expect(service.createProductionOrder({
        productId: 'prod-fg', bomId: 'bom-1', quantity: 5, routingId: 'routing-missing',
      })).rejects.toThrow('Routing not found');
      expect(orders()).toHaveLength(0);
    });

    it('rejects a draft routing', async () => {
      seedBom('bom-1');
      seedRouting('routing-1', { status: 'draft' });
      await expect(service.createProductionOrder({
        productId: 'prod-fg', bomId: 'bom-1', quantity: 5, routingId: 'routing-1',
      })).rejects.toThrow(/is draft, not active/);
      expect(orders()).toHaveLength(0);
    });

    it('rejects an archived routing', async () => {
      seedBom('bom-1');
      seedRouting('routing-1', { status: 'archived' });
      await expect(service.createProductionOrder({
        productId: 'prod-fg', bomId: 'bom-1', quantity: 5, routingId: 'routing-1',
      })).rejects.toThrow(/is archived, not active/);
      expect(orders()).toHaveLength(0);
    });

    it('rejects a routing that belongs to another product', async () => {
      seedBom('bom-1');
      seedRouting('routing-1', { productId: 'prod-other' });
      await expect(service.createProductionOrder({
        productId: 'prod-fg', bomId: 'bom-1', quantity: 5, routingId: 'routing-1',
      })).rejects.toThrow(/belongs to a different product/);
      expect(orders()).toHaveLength(0);
    });

    it('rejects a routing whose effective window does not cover the start date', async () => {
      seedBom('bom-1');
      seedRouting('routing-1', { effectiveFrom: MS('2026-01-01'), effectiveTo: MS('2026-06-30') });
      await expect(service.createProductionOrder({
        productId: 'prod-fg', bomId: 'bom-1', quantity: 5, routingId: 'routing-1',
        startDate: new Date('2026-07-15'),
      })).rejects.toThrow(/is not effective on 2026-07-15/);
      expect(orders()).toHaveLength(0);
    });

    it('accepts a routing effective on the start date and snapshots its standard costs', async () => {
      seedBom('bom-1');
      seedRouting('routing-1', { effectiveFrom: MS('2026-01-01'), effectiveTo: MS('2026-12-31') });
      const order = await service.createProductionOrder({
        productId: 'prod-fg', bomId: 'bom-1', quantity: 4, routingId: 'routing-1',
        startDate: new Date('2026-07-15'),
      });
      expect(order.routingId).toBe('routing-1');
      expect(order.expectedMaterialCost).toBe(40);
      expect(order.expectedProductionCost).toBe(40);
    });

    it('uses now as the effective instant when no start date is given', async () => {
      seedBom('bom-1');
      seedRouting('routing-1', { effectiveFrom: MS('2020-01-01'), effectiveTo: MS('2020-12-31') });
      await expect(service.createProductionOrder({
        productId: 'prod-fg', bomId: 'bom-1', quantity: 4, routingId: 'routing-1',
      })).rejects.toThrow(/is not effective on/);
      expect(orders()).toHaveLength(0);
    });

    it('auto-selects only an active, effective routing when none is supplied', async () => {
      seedBom('bom-1');
      seedRouting('routing-stale', {
        name: 'Stale', status: 'active',
        effectiveFrom: MS('2020-01-01'), effectiveTo: MS('2020-12-31'),
        standardMaterialCostPerUnit: 999,
      });
      seedRouting('routing-live', { name: 'Live', status: 'active', standardMaterialCostPerUnit: 7 });

      const order = await service.createProductionOrder({ productId: 'prod-fg', bomId: 'bom-1', quantity: 2 });
      expect(order.routingId).toBe('routing-live');
      expect(order.expectedMaterialCost).toBe(14);
    });

    it('creates no stages when the only routing for the product is not effective', async () => {
      seedBom('bom-1');
      seedRouting('routing-stale', {
        name: 'Stale', status: 'active',
        effectiveFrom: MS('2020-01-01'), effectiveTo: MS('2020-12-31'),
      });

      const order = await service.createProductionOrder({ productId: 'prod-fg', bomId: 'bom-1', quantity: 2 });
      expect(order.routingId).toBeUndefined();
      expect(Object.keys(mockStore.data[COLLECTIONS.PRODUCTION_STAGES] ?? {})).toHaveLength(0);
    });
  });

  // ── MRP release ──────────────────────────────────────────────────────────
  describe('createProductionOrder from a planned order', () => {
    function seedPlannedOrder(id: string, overrides: Record<string, unknown> = {}) {
      const col = COLLECTIONS.MRP_PLANNED_ORDERS;
      if (!mockStore.data[col]) mockStore.data[col] = {};
      mockStore.data[col]![id] = {
        id, orderNumber: 'MPO-0001', productId: 'prod-fg', productName: 'Finished Good',
        productCode: 'FG-1', quantity: 5, unit: 'pcs', unitCost: 1, totalCost: 5,
        leadTimeDays: 1, requiredByDate: mockTimestamp, suggestedOrderDate: mockTimestamp,
        status: 'approved', orderType: 'manufacturing', sourceOrderIds: [],
        createdAt: mockTimestamp, updatedAt: mockTimestamp,
        ...overrides,
      };
    }
    const plannedOrder = (id: string) =>
      mockStore.data[COLLECTIONS.MRP_PLANNED_ORDERS]![id] as Record<string, unknown>;

    it('flips the planned order to converted in the same transaction as the order', async () => {
      seedBom('bom-1');
      seedPlannedOrder('mpo-1');

      const order = await service.createProductionOrder(
        { productId: 'prod-fg', bomId: 'bom-1', quantity: 5 },
        { plannedOrderId: 'mpo-1' },
      );

      expect(plannedOrder('mpo-1').status).toBe('converted_to_production');
      expect(plannedOrder('mpo-1').productionOrderId).toBe(order.id);
      expect(orders()).toHaveLength(1);
    });

    it('refuses an already released planned order and creates no second order', async () => {
      seedBom('bom-1');
      seedPlannedOrder('mpo-1', { status: 'converted_to_production', productionOrderId: 'old-order' });

      await expect(service.createProductionOrder(
        { productId: 'prod-fg', bomId: 'bom-1', quantity: 5 },
        { plannedOrderId: 'mpo-1' },
      )).rejects.toThrow(/already released|Only pending or approved/);
      expect(orders()).toHaveLength(0);
    });

    it('refuses a quantity that differs from the planned quantity', async () => {
      seedBom('bom-1');
      seedPlannedOrder('mpo-1');

      await expect(service.createProductionOrder(
        { productId: 'prod-fg', bomId: 'bom-1', quantity: 4 },
        { plannedOrderId: 'mpo-1' },
      )).rejects.toThrow(/planned quantity/);
      expect(orders()).toHaveLength(0);
    });

    it('refuses a purchase planned order', async () => {
      seedBom('bom-1');
      seedPlannedOrder('mpo-1', { orderType: 'purchase' });

      await expect(service.createProductionOrder(
        { productId: 'prod-fg', bomId: 'bom-1', quantity: 5 },
        { plannedOrderId: 'mpo-1' },
      )).rejects.toThrow(/manufacturing planned order/);
      expect(orders()).toHaveLength(0);
    });
  });
});
