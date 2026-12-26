/**
 * تشغيلة (production lot) — the shared material load feature.
 *
 * Covered here (mocked Firestore, real service logic):
 *  - allocation math: waste-adjusted, exact, aggregated across members
 *  - createLot: shell shape, PLOT numbering, validation
 *  - createProductionOrder(lotId): membership attach — the order freezes its
 *    own allocation and the lot aggregates advance atomically; closed/cancelled
 *    lots refuse new members
 *  - cancelProductionOrder: the member's allocation leaves the lot
 *  - startLot / completeLot / cancelLot lifecycle guards
 *
 * Deliberately NOT asserted here: stock movement (the lot never moves stock —
 * the per-order completion path keeps that authority).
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
      // Range constraints: a document missing the field is excluded, exactly
      // like Firestore's single-field index behaviour.
      else if (c.op === '>=') { if (!((v[c.field] as never) >= (c.value as never))) return false; }
      else if (c.op === '<=') { if (!((v[c.field] as never) <= (c.value as never))) return false; }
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
    getCountFromServer: vi.fn(async () => ({ data: () => ({ count: 0 }) })),
    serverTimestamp: vi.fn(() => mockTimestamp),
    Timestamp: {
      now: vi.fn(() => mockTimestamp),
      fromDate: vi.fn((d: Date) => ({ toDate: () => d, valueOf: () => d.getTime() })),
    },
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

vi.mock('../DocumentNumberService', () => {
  let n = 0;
  return {
    documentNumberService: {
      next: vi.fn(async (prefix: string) => `${prefix}-${String(++n).padStart(6, '0')}`),
    },
  };
});

const { ProductionService } = await import('../ProductionService');
const { productionLotService } = await import('../ProductionLotService');
const { lotAllocatedQuantities, aggregateLotQuantities, lotWeightVariance, summarizeLotWeightVariance } = await import('../../types/firebase/production_lots');

/** Two-component spread-chocolate mix, waste on the flavour line. */
const MIX_ITEMS = [
  { productId: 'cocoa', productCode: 'C-1', productName: 'كاكاو', quantity: 2, unit: 'kg', unitCost: 10, wastePercentage: 0 },
  { productId: 'hazelnut', productCode: 'H-1', productName: 'بندق', quantity: 1, unit: 'kg', unitCost: 20, wastePercentage: 10 },
];

function seedBom(id: string, items = MIX_ITEMS) {
  if (!mockStore.data[COLLECTIONS.BOMS]) mockStore.data[COLLECTIONS.BOMS] = {};
  mockStore.data[COLLECTIONS.BOMS]![id] = {
    id, productId: 'prod-fg', name: 'شوكولاتة سبريد', version: '1.0', status: 'active',
    items,
    totalCost: 0, createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

function seedOrder(id: string, overrides: Record<string, unknown> = {}) {
  if (!mockStore.data[COLLECTIONS.PRODUCTION_ORDERS]) mockStore.data[COLLECTIONS.PRODUCTION_ORDERS] = {};
  mockStore.data[COLLECTIONS.PRODUCTION_ORDERS]![id] = {
    id, orderNumber: 'PO-1', productId: 'prod-fg', bomId: 'bom-1',
    quantity: 10, producedQuantity: 0, status: 'pending', createdBy: 'user-1',
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
    ...overrides,
  };
  return mockStore.data[COLLECTIONS.PRODUCTION_ORDERS]![id]!;
}

function lotRow(id: string): Record<string, unknown> {
  return mockStore.data[COLLECTIONS.PRODUCTION_LOTS]?.[id] ?? {};
}

describe('تشغيلة allocation math (pure)', () => {
  it('scales a member share waste-adjusted and exact (no rounding)', () => {
    const alloc = lotAllocatedQuantities(MIX_ITEMS, 700);
    expect(alloc[0]).toEqual({ productId: 'cocoa', productName: 'كاكاو', unit: 'kg', quantity: 1400 });
    expect(alloc[1]!.productId).toBe('hazelnut');
    expect(alloc[1]!.quantity).toBeCloseTo(770, 9); // 1×700×1.1 — float-exact sum, never rounded
  });

  it('keeps sub-gram precision (the A1 requirement)', () => {
    const tiny = [{ productId: 'p', productCode: '', productName: 'نكهة', quantity: 0.0018, unit: 'kg', unitCost: 0, wastePercentage: 0 }];
    expect(lotAllocatedQuantities(tiny, 1)[0]!.quantity).toBe(0.0018);
  });

  it('aggregates duplicate components across members by summing', () => {
    const a = lotAllocatedQuantities(MIX_ITEMS, 200); // 200g jars
    const b = lotAllocatedQuantities(MIX_ITEMS, 500); // 500g tubs
    const total = aggregateLotQuantities([a, b]);
    const cocoa = total.find((l) => l.productId === 'cocoa')!;
    const hazelnut = total.find((l) => l.productId === 'hazelnut')!;
    expect(cocoa.quantity).toBeCloseTo(2 * 700, 9);
    expect(hazelnut.quantity).toBeCloseTo(1 * 700 * 1.1, 9);
    expect(total).toHaveLength(2);
  });

  it('keeps quantities for the same component in different units separate', () => {
    const kg = { productId: 'cocoa', productName: 'كاكاو', unit: 'kg', quantity: 2 };
    const g = { ...kg, unit: 'g', quantity: 500 };
    expect(aggregateLotQuantities([[kg, g], [{ ...kg, quantity: 1 }]])).toEqual([
      { ...kg, quantity: 3 }, g,
    ]);
    expect(lotWeightVariance([kg, g], [kg, g])).toMatchObject([
      { unit: 'kg', planned: 2, issued: 2, difference: 0 },
      { unit: 'g', planned: 500, issued: 500, difference: 0 },
    ]);
  });
});

describe('تشغيلة weight variance (pure)', () => {
  const planned = [
    { productId: 'cocoa', productName: 'كاكاو', unit: 'kg', quantity: 200 },
    { productId: 'hazelnut', productName: 'بندق', unit: 'kg', quantity: 110 },
  ];

  it('reports the per-component difference and counts exceptions', () => {
    const rows = lotWeightVariance(planned, [
      { productId: 'cocoa', productName: 'كاكاو', unit: 'kg', quantity: 205 },
      { productId: 'hazelnut', productName: 'بندق', unit: 'kg', quantity: 110 },
    ]);
    expect(rows[0]!.difference).toBeCloseTo(5, 9);
    const summary = summarizeLotWeightVariance(rows);
    expect(summary.overIssued).toBe(1);
    expect(summary.matched).toBe(1);
    expect(summary.underIssued).toBe(0);
  });

  it('counts under-issue separately from over-issue', () => {
    const rows = lotWeightVariance(planned, [
      { productId: 'cocoa', productName: 'كاكاو', unit: 'kg', quantity: 195 },
    ]);
    const summary = summarizeLotWeightVariance(rows);
    expect(summary.underIssued).toBe(1);
    expect(summary.missingIssued).toBe(1); // hazelnut has no issued weight
  });

  it('keeps components that exist on only one side instead of dropping them', () => {
    const rows = lotWeightVariance(planned, [
      { productId: 'extra', productName: 'سكر', unit: 'kg', quantity: 5 },
    ]);
    expect(rows).toHaveLength(3);
    const summary = summarizeLotWeightVariance(rows);
    expect(summary.missingIssued).toBe(2);
    expect(summary.missingPlanned).toBe(1);
  });

  it('treats float noise as no difference', () => {
    const rows = lotWeightVariance(
      [{ productId: 'a', productName: 'A', unit: 'kg', quantity: 0.1 + 0.2 }],
      [{ productId: 'a', productName: 'A', unit: 'kg', quantity: 0.3 }],
    );
    const summary = summarizeLotWeightVariance(rows);
    expect(summary.overIssued).toBe(0);
    expect(summary.underIssued).toBe(0);
    expect(summary.matched).toBe(1);
  });

  it('adds consumed-only components and keeps consumed separate from planned/issued', () => {
    const rows = lotWeightVariance(
      [{ productId: 'cocoa', productName: 'كاكاو', unit: 'kg', quantity: 200 }],
      [],
      [{ productId: 'extra', productName: 'سكر', unit: 'kg', quantity: 3 }],
    );
    expect(rows).toHaveLength(2);
    const extra = rows.find((r) => r.productId === 'extra')!;
    expect(extra.consumed).toBe(3);
    expect(extra.planned).toBeNull();
    expect(extra.issued).toBeNull();
    expect(extra.difference).toBeNull();
    // A consumed line does not fabricate a planned/issued difference.
    expect(rows.find((r) => r.productId === 'cocoa')!.consumed).toBeNull();
  });
});

describe('تشغيلة lifecycle (ProductionLotService)', () => {
  let production: InstanceType<typeof ProductionService>;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    vi.clearAllMocks();
    production = new ProductionService();
  });

  describe('createLot', () => {
    it('creates a planned shell with the PLOT number and empty aggregates', async () => {
      const lot = await productionLotService.createLot({ name: 'تشغيلة 300 كجم' });
      expect(lot.lotNumber).toBe('PLOT-000001');
      expect(lot.status).toBe('planned');
      expect(lot.plannedQuantities).toEqual([]);
      expect(lot.orderCount).toBe(0);
      expect(lot.productionOrderIds).toEqual([]);
      expect(lotRow(lot.id).name).toBe('تشغيلة 300 كجم');
    });

    it('refuses an empty name and a negative issued weight', async () => {
      await expect(productionLotService.createLot({ name: '   ' })).rejects.toThrow('اسم التشغيلة مطلوب');
      await expect(productionLotService.createLot({
        name: 'x',
        issuedQuantities: [{ productId: 'cocoa', productName: 'كاكاو', unit: 'kg', quantity: -5 }],
      })).rejects.toThrow('رقماً غير سالب');
    });
  });

  describe('listLots search', () => {
    it('searches by lot number by default and by name when asked', async () => {
      const base = {
        status: 'planned', plannedQuantities: [], totalOrderQuantity: 0, orderCount: 0,
        productionOrderIds: [], createdAt: mockTimestamp, updatedAt: mockTimestamp,
      };
      mockStore.data[COLLECTIONS.PRODUCTION_LOTS] = {
        'lot-a': { id: 'lot-a', lotNumber: 'PLOT-000001', name: 'خلطة الشوكولاتة', ...base },
        'lot-b': { id: 'lot-b', lotNumber: 'PLOT-000002', name: 'تعبئة 200 جم', ...base },
      };

      const byNumber = await productionLotService.listLots({ search: 'PLOT-000002' });
      expect(byNumber.data.map((l) => l.lotNumber)).toEqual(['PLOT-000002']);

      // A name term finds nothing when matched against the number…
      const wrongField = await productionLotService.listLots({ search: 'خلطة' });
      expect(wrongField.data).toEqual([]);

      // …and the right row when the caller says it is a name search.
      const byName = await productionLotService.listLots({ search: 'خلطة', searchField: 'name' });
      expect(byName.data.map((l) => l.lotNumber)).toEqual(['PLOT-000001']);
    });
  });

  describe('startLot', () => {
    it('records the operator weights and flips planned -> in_progress', async () => {
      const lot = await productionLotService.createLot({ name: 'T1' });
      await productionLotService.startLot(lot.id, [
        { productId: 'cocoa', productName: 'كاكاو', unit: 'kg', quantity: 305 },
      ]);
      const after = lotRow(lot.id);
      expect(after.status).toBe('in_progress');
      expect(after.startedBy).toBe('user-1');
      expect((after.issuedQuantities as unknown[])[0]).toEqual({ productId: 'cocoa', productName: 'كاكاو', unit: 'kg', quantity: 305 });
    });

    it('defaults the issued weights to the planned aggregates when omitted', async () => {
      const lot = await productionLotService.createLot({ name: 'T2' });
      seedBom('bom-1');
      await production.createProductionOrder({ productId: 'prod-fg', bomId: 'bom-1', quantity: 100, lotId: lot.id });
      await productionLotService.startLot(lot.id);
      const after = lotRow(lot.id);
      expect(after.status).toBe('in_progress');
      // planned member allocation: cocoa 2×100 = 200, hazelnut 1×100×1.1 = 110
      expect((after.issuedQuantities as Array<{ productId: string; quantity: number }>)[0]!.quantity).toBe(200);
      expect((after.issuedQuantities as Array<{ productId: string; quantity: number }>)[1]!.quantity).toBeCloseTo(110, 9);
    });

    it('refuses an empty lot with no manual weights (nothing to issue)', async () => {
      const lot = await productionLotService.createLot({ name: 'T3' });
      await expect(productionLotService.startLot(lot.id)).rejects.toThrow('لا توجد أوزان لصرفها');
    });

    it('refuses double-start (planned -> in_progress only)', async () => {
      const lot = await productionLotService.createLot({ name: 'T4' });
      await productionLotService.startLot(lot.id, [{ productId: 'cocoa', productName: 'كاكاو', unit: 'kg', quantity: 1 }]);
      await expect(productionLotService.startLot(lot.id, [{ productId: 'cocoa', productName: 'كاكاو', unit: 'kg', quantity: 1 }]))
        .rejects.toThrow('من حالة التخطيط فقط');
    });
  });

  describe('updateIssuedQuantities', () => {
    it('corrects a running lot weights with a reason, and audits the reason', async () => {
      const lot = await productionLotService.createLot({ name: 'W1' });
      await productionLotService.startLot(lot.id, [
        { productId: 'cocoa', productName: 'كاكاو', unit: 'kg', quantity: 300 },
      ]);

      await productionLotService.updateIssuedQuantities(
        lot.id,
        [{ productId: 'cocoa', productName: 'كاكاو', unit: 'kg', quantity: 305 }],
        'تصحيح رقم مُدخل',
      );

      const after = lotRow(lot.id);
      expect((after.issuedQuantities as Array<{ quantity: number }>)[0]!.quantity).toBe(305);
      // The planned aggregates are untouched by a correction.
      expect(after.plannedQuantities).toEqual([]);
      const audits = Object.values(mockStore.data[COLLECTIONS.AUDIT_LOGS] ?? {}) as Record<string, unknown>[];
      expect(audits.some((a) => JSON.stringify(a).includes('تصحيح رقم مُدخل'))).toBe(true);
    });

    it('refuses on a planned lot (weights only exist after start)', async () => {
      const lot = await productionLotService.createLot({ name: 'W2' });
      await expect(
        productionLotService.updateIssuedQuantities(
          lot.id,
          [{ productId: 'cocoa', productName: 'كاكاو', unit: 'kg', quantity: 1 }],
          'x',
        ),
      ).rejects.toThrow('قيد التنفيذ فقط');
    });

    it('requires a reason and at least one line', async () => {
      const lot = await productionLotService.createLot({ name: 'W3' });
      await productionLotService.startLot(lot.id, [
        { productId: 'cocoa', productName: 'كاكاو', unit: 'kg', quantity: 300 },
      ]);
      await expect(
        productionLotService.updateIssuedQuantities(
          lot.id,
          [{ productId: 'cocoa', productName: 'كاكاو', unit: 'kg', quantity: 1 }],
          '   ',
        ),
      ).rejects.toThrow('سبب تعديل الأوزان مطلوب');
      await expect(productionLotService.updateIssuedQuantities(lot.id, [], 'سبب')).rejects.toThrow(
        'لا توجد أوزان لتسجيلها',
      );
    });

    it('refuses a negative weight', async () => {
      const lot = await productionLotService.createLot({ name: 'W4' });
      await productionLotService.startLot(lot.id, [
        { productId: 'cocoa', productName: 'كاكاو', unit: 'kg', quantity: 300 },
      ]);
      await expect(
        productionLotService.updateIssuedQuantities(
          lot.id,
          [{ productId: 'cocoa', productName: 'كاكاو', unit: 'kg', quantity: -1 }],
          'خطأ',
        ),
      ).rejects.toThrow('غير سالب');
    });
  });

  describe('membership via createProductionOrder', () => {
    it('freezes the member share on the order and advances the lot aggregates', async () => {
      const lot = await productionLotService.createLot({ name: 'M1' });
      seedBom('bom-1');

      const order = await production.createProductionOrder({ productId: 'prod-fg', bomId: 'bom-1', quantity: 200, lotId: lot.id });

      // Order side: frozen share + denormalized number (the lot's own minted
      // number — the counter accumulates across the file's tests).
      expect((order as unknown as { lotId?: string }).lotId).toBe(lot.id);
      expect((order as unknown as { lotNumber?: string }).lotNumber).toBe(lot.lotNumber);
      const share = (order as unknown as { lotPlannedQuantities: Array<{ productId: string; quantity: number }> }).lotPlannedQuantities;
      expect(share.find((l) => l.productId === 'cocoa')!.quantity).toBe(400);
      expect(share.find((l) => l.productId === 'hazelnut')!.quantity).toBeCloseTo(220, 9);

      // Lot side: aggregated totals and member bookkeeping.
      const after = lotRow(lot.id);
      expect(after.orderCount).toBe(1);
      expect(after.totalOrderQuantity).toBe(200);
      expect(after.productionOrderIds).toEqual([order.id]);
      const planned = after.plannedQuantities as Array<{ productId: string; quantity: number }>;
      expect(planned.find((l) => l.productId === 'cocoa')!.quantity).toBe(400);
      expect(planned.find((l) => l.productId === 'hazelnut')!.quantity).toBeCloseTo(220, 9);
    });

    it('sums two pack sizes of the same mix into one load total', async () => {
      const lot = await productionLotService.createLot({ name: 'M2' });
      seedBom('bom-1');
      await production.createProductionOrder({ productId: 'prod-fg', bomId: 'bom-1', quantity: 200, lotId: lot.id });
      await production.createProductionOrder({ productId: 'prod-fg', bomId: 'bom-1', quantity: 500, lotId: lot.id });
      const after = lotRow(lot.id);
      expect(after.orderCount).toBe(2);
      expect(after.totalOrderQuantity).toBe(700);
      const planned = after.plannedQuantities as Array<{ productId: string; quantity: number }>;
      expect(planned.find((l) => l.productId === 'cocoa')!.quantity).toBe(1400);
      expect(planned.find((l) => l.productId === 'hazelnut')!.quantity).toBeCloseTo(770, 9);
    });

    it('refuses membership in a completed or cancelled lot', async () => {
      const lot = await productionLotService.createLot({ name: 'M3' });
      seedBom('bom-1');
      await productionLotService.cancelLot(lot.id, 'خطة ملغاة');
      await expect(production.createProductionOrder({ productId: 'prod-fg', bomId: 'bom-1', quantity: 5, lotId: lot.id }))
        .rejects.toThrow('تشغيلة ملغاة');
    });

    it('refuses a lot id that does not exist', async () => {
      seedBom('bom-1');
      await expect(production.createProductionOrder({ productId: 'prod-fg', bomId: 'bom-1', quantity: 5, lotId: 'lot-missing' }))
        .rejects.toThrow('التشغيلة غير موجودة');
    });
  });

  describe('cancelProductionOrder detaches the member', () => {
    it('removes the member share and its weight from the lot aggregates', async () => {
      const lot = await productionLotService.createLot({ name: 'C1', weightKg: 1000 });
      seedBom('bom-1');
      const order = await production.createProductionOrder({ productId: 'prod-fg', bomId: 'bom-1', quantity: 200, lotId: lot.id });
      await production.cancelProductionOrder(order.id, 'تغيير خطة');

      const after = lotRow(lot.id);
      expect(after.orderCount).toBe(0);
      expect(after.totalOrderQuantity).toBe(0);
      expect(after.plannedQuantities).toEqual([]);
      expect(after.productionOrderIds).toEqual([]);
      expect(after.allocatedWeightKg).toBe(0);
    });

    it('releases only the cancelled member weight when one of two cancels', async () => {
      const lot = await productionLotService.createLot({ name: 'C2', weightKg: 3000 });
      seedBom('bom-1');
      const o1 = await production.createProductionOrder({ productId: 'prod-fg', bomId: 'bom-1', quantity: 200, lotId: lot.id });
      const o2 = await production.createProductionOrder({ productId: 'prod-fg', bomId: 'bom-1', quantity: 500, lotId: lot.id });
      await production.cancelProductionOrder(o1.id, 'خطة');

      const after = lotRow(lot.id);
      expect(after.orderCount).toBe(1);
      expect(after.productionOrderIds).toEqual([o2.id]);
      expect(after.totalOrderQuantity).toBe(500);
      // 200 units × (2 kg cocoa + 1.1 kg hazelnut) = 620 kg released; the
      // remaining 500-unit order still holds 1550 kg.
      expect(after.allocatedWeightKg).toBeCloseTo(1550, 6);
      const planned = after.plannedQuantities as Array<{ productId: string; quantity: number }>;
      expect(planned.find((l) => l.productId === 'cocoa')!.quantity).toBe(1000);
    });
  });

  describe('completeLot / cancelLot guards', () => {
    it('refuses completing a lot with open member orders, allows it after they finish', async () => {
      const lot = await productionLotService.createLot({ name: 'G1' });
      seedBom('bom-1');
      const o1 = await production.createProductionOrder({ productId: 'prod-fg', bomId: 'bom-1', quantity: 200, lotId: lot.id });
      await productionLotService.startLot(lot.id);
      await expect(productionLotService.completeLot(lot.id)).rejects.toThrow('قيد التنفيذ');

      // Approve+start+complete the member so the lot can close.
      const authed = production as unknown as { productionOrders: { updateWithAudit: (id: string, d: unknown) => Promise<void> } };
      void authed;
      // seedOrder REPLACES the document, so the membership fields must be
      // restated (a real completion updates in place and keeps them).
      seedOrder(o1.id, { status: 'completed', producedQuantity: 200, lotId: lot.id, lotNumber: lot.lotNumber });
      await productionLotService.completeLot(lot.id);
      expect(lotRow(lot.id).status).toBe('completed');
    });

    it('refuses completing an EMPTY lot (nothing was loaded)', async () => {
      const lot = await productionLotService.createLot({ name: 'G2' });
      await expect(productionLotService.completeLot(lot.id)).rejects.toThrow('لا تحتوي أوامر إنتاج');
    });

    it('refuses cancelling a lot that still holds members', async () => {
      const lot = await productionLotService.createLot({ name: 'G3' });
      seedBom('bom-1');
      const o1 = await production.createProductionOrder({ productId: 'prod-fg', bomId: 'bom-1', quantity: 10, lotId: lot.id });
      await expect(productionLotService.cancelLot(lot.id, 'سبب')).rejects.toThrow('ألغِ الأوامر أولاً');
      await production.cancelProductionOrder(o1.id, 'خطة');
      await productionLotService.cancelLot(lot.id, 'سبب');
      expect(lotRow(lot.id).status).toBe('cancelled');
      expect(lotRow(lot.id).cancelReason).toBe('سبب');
    });

    it('requires a reason to cancel', async () => {
      const lot = await productionLotService.createLot({ name: 'G4' });
      await expect(productionLotService.cancelLot(lot.id)).rejects.toThrow('سبب إلغاء التشغيلة مطلوب');
    });
  });
});
