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
  permissions: ['inventory:write', 'inventory:transfer'] as any,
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
      if (third === undefined) return { col: second }; return { col: second, id: third };
    }),
    getDoc: vi.fn(async (ref: { col: string; id: string }) => {
      const d = mockStore.data[ref.col]?.[ref.id]; if (!d) return { id: ref.id, exists: () => false, data: () => undefined };
      return { id: ref.id, exists: () => true, data: () => ({ ...d }) };
    }),
    getDocs: vi.fn(async (q: unknown) => {
      const qObj = q as Record<string, unknown>; const colName = (qObj.col as string) || (qObj.collectionName as string);
      const cs = (qObj.constraints as { field: string; op: string; value: unknown }[]) ?? [];
      const orderField = (qObj.orderByField as string | undefined)
        ?? ((qObj as { __orderBy?: string }).__orderBy);
      const colData = mockStore.data[colName]; if (!colData) return { docs: [], size: 0, forEach: () => {} };
      let entries = Object.entries(colData);
      if (cs.length) entries = entries.filter(([, d]) => matches(d as Record<string, unknown>, cs));
      // Real Firestore: an orderBy on a field a document does not have removes
      // that document from the result. Mocking this is what let the optional
      // `expiryDate` ordering pass CI.
      if (orderField) entries = entries.filter(([, d]) => (d as Record<string, unknown>)[orderField] !== undefined && (d as Record<string, unknown>)[orderField] !== null);
      const docs = entries.map(([id, d]) => ({ id, data: () => { const { id: _id, ...rest } = d; return rest; } }));
      return { docs, size: docs.length, forEach: (fn: (d: unknown) => void) => docs.forEach(fn) };
    }),
    addDoc: vi.fn(async (colRef: { id: string }, data: Record<string, unknown>) => {
      const id = genId(); if (!mockStore.data[colRef.id]) mockStore.data[colRef.id] = {};
      mockStore.data[colRef.id]![id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
      return { id, col: colRef.id };
    }),
    updateDoc: vi.fn(async (ref: { col: string; id: string }, data: Record<string, unknown>) => {
      if (mockStore.data[ref.col]?.[ref.id]) {
        mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp };
      }
    }),
    deleteDoc: vi.fn(async () => {}), setDoc: vi.fn(async () => {}),
    query: vi.fn((colRef: { id: string }, ...cs: unknown[]) => {
      const parsed: { field: string; op: string; value: unknown }[] = [];
      for (const c of cs) if (c && typeof c === 'object' && 'field' in (c as object) && 'op' in (c as object)) parsed.push(c as { field: string; op: string; value: unknown });
      return { col: colRef.id, collectionName: colRef.id, constraints: parsed };
    }),
    where: vi.fn((f: string, o: string, v: unknown) => ({ field: f, op: o, value: v })),
    // HONEST orderBy. Firestore's `orderBy` does not only sort — it also FILTERS
    // for the field's existence, so documents missing it drop out of the result
    // entirely. The mock used to return `{}` and ignore the field, which is
    // precisely how `getLotsByProduct` shipped an `orderBy('expiryDate')` on an
    // OPTIONAL field: every non-expiring lot was silently excluded in production
    // while this suite passed. The field is recorded here and applied in
    // getDocs below.
    orderBy: vi.fn((field: string) => ({ __orderBy: field })), limit: vi.fn(() => ({})), startAfter: vi.fn(() => ({})),
    serverTimestamp: vi.fn(() => mockTimestamp),
    Timestamp: { now: vi.fn(() => mockTimestamp), fromDate: vi.fn((d: Date) => ({ toDate: () => d, valueOf: () => d.getTime() })) },
    runTransaction: vi.fn(async (_db: unknown, cb: (txn: any) => Promise<unknown>) => {
      const txn = {
        get: async (ref: { col: string; id: string }) => { const d = mockStore.data[ref.col]?.[ref.id]; if (!d) return { id: ref.id, exists: () => false, data: () => undefined }; return { id: ref.id, exists: () => true, data: () => ({ ...d }) }; },
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => { if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {}; mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp }; },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => { if (mockStore.data[ref.col]?.[ref.id]) { mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp }; } },
        delete: (ref: { col: string; id: string }) => { delete mockStore.data[ref.col]?.[ref.id]; },
      }; return cb(txn);
    }),
    writeBatch: vi.fn(() => {
      const ops: (() => void)[] = []; return {
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => { ops.push(() => { if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {}; mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp }; }); },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => { ops.push(() => { if (mockStore.data[ref.col]?.[ref.id]) { mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp }; } }); },
        delete: (ref: { col: string; id: string }) => { ops.push(() => { delete mockStore.data[ref.col]?.[ref.id]; }); },
        commit: async () => { ops.forEach((op) => op()); },
      };
    }),
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

const { InventoryService } = await import('../InventoryService');
const { lotService } = await import('../LotService');
const { InventoryTransactionService } = await import('../InventoryTransactionService');
const stockLevelId = (productId: string, warehouseId: string): string =>
  InventoryTransactionService.stockLevelId(productId, warehouseId);

const DAY = 86_400_000;
// Real clock: isLotExpired defaults asOf to new Date(), so anchor fixtures to it.
const NOW = Date.now();
const ts = (t: number) => ({ toDate: () => new Date(t), valueOf: () => t });

function seedLot(id: string, extra: Record<string, unknown> = {}) {
  if (!mockStore.data[COLLECTIONS.STOCK_LOTS]) mockStore.data[COLLECTIONS.STOCK_LOTS] = {};
  const quantity = typeof extra.quantity === 'number' ? extra.quantity : 10;
  mockStore.data[COLLECTIONS.STOCK_LOTS]![id] = {
    id, lotNumber: `LOT-${id}`, productId: 'prod-1', warehouseId: 'wh-1',
    quantity, reservedQuantity: 0, availableQuantity: quantity,
    status: 'active', qualityStatus: 'passed',
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
    ...extra,
  };
  if (!mockStore.data[COLLECTIONS.STOCK_LEVELS]) mockStore.data[COLLECTIONS.STOCK_LEVELS] = {};
  const stockId = 'prod-1_wh-1';
  const stock = mockStore.data[COLLECTIONS.STOCK_LEVELS]![stockId];
  const stockQuantity = (stock?.quantity as number | undefined) ?? 0;
  mockStore.data[COLLECTIONS.STOCK_LEVELS]![stockId] = {
    id: stockId, productId: 'prod-1', warehouseId: 'wh-1',
    quantity: stockQuantity + quantity, reservedQuantity: 0, availableQuantity: stockQuantity + quantity,
    minimumStockLevel: 0, createdAt: mockTimestamp, updatedAt: mockTimestamp,
  };
}

function getAudits(): Record<string, unknown>[] {
  return Object.values(mockStore.data[COLLECTIONS.AUDIT_LOGS] ?? {});
}

describe('lot expiry enforcement + FEFO', () => {
  let service: InventoryService;
  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    vi.clearAllMocks();
    service = new InventoryService();
  });

  it('blocks reserving expired, quarantined, and failed lots', async () => {
    seedLot('expired', { expiryDate: ts(NOW - DAY) });
    seedLot('quar', { status: 'quarantine' });
    seedLot('failed', { qualityStatus: 'failed' });
    await expect(lotService.reserveLotQuantity('expired', 1, 'u', 'u@e')).rejects.toThrow(/not pickable.*expired/);
    await expect(lotService.reserveLotQuantity('quar', 1, 'u', 'u@e')).rejects.toThrow(/not pickable/);
    await expect(lotService.reserveLotQuantity('failed', 1, 'u', 'u@e')).rejects.toThrow(/not pickable/);
    // Nothing reserved anywhere
    for (const id of ['expired', 'quar', 'failed']) {
      expect((mockStore.data[COLLECTIONS.STOCK_LOTS]![id] as Record<string, unknown>).reservedQuantity).toBe(0);
    }
  });

  it('blocks out movements on expired lots', async () => {
    seedLot('expired', { expiryDate: ts(NOW - DAY) });
    await expect(service.createLotMovement('expired', 'out', 2, 'prod-1', 'wh-1')).rejects.toThrow(/not pickable.*expired/);
    expect((mockStore.data[COLLECTIONS.STOCK_LOTS]!['expired'] as Record<string, unknown>).quantity).toBe(10);
  });

  it('FEFO picks earliest expiry first and skips unpickable lots', async () => {
    seedLot('a-late', { expiryDate: ts(NOW + 30 * DAY) });
    seedLot('b-early', { expiryDate: ts(NOW + 5 * DAY) });
    seedLot('c-noexp', {});
    seedLot('d-expired', { quantity: 100, availableQuantity: 100, expiryDate: ts(NOW - DAY) });
    seedLot('e-quar', { quantity: 100, availableQuantity: 100, status: 'quarantine' });
    const picks = await lotService.pickFefoLots('prod-1', 'wh-1', 25);
    expect(picks.map((p) => [p.lotId, p.take])).toEqual([
      ['b-early', 10],
      ['a-late', 10],
      ['c-noexp', 5],
    ]);
  });

  it('FEFO throws when pickable stock is insufficient', async () => {
    seedLot('only', { quantity: 3, availableQuantity: 3, expiryDate: ts(NOW + DAY) });
    seedLot('dead', { quantity: 100, availableQuantity: 100, expiryDate: ts(NOW - DAY) });
    await expect(lotService.pickFefoLots('prod-1', 'wh-1', 10)).rejects.toThrow(/Insufficient pickable/);
  });

  // Regression, 2026-10-04 audit (B7). `getLotsByProduct` ordered by the OPTIONAL
  // `expiryDate`, and a Firestore orderBy also filters for the field's existence,
  // so every lot created without an expiry was EXCLUDED: the product appeared to
  // have no lots, `getStockLot` returned null ("Lot not found" on goods-receipt
  // allocation), FEFO threw "Insufficient pickable stock", and the pick-detail
  // panel rendered empty while claiming lots were available. The mock above now
  // honours orderBy-existence, which is what let this ship through CI.
  it('returns lots that have NO expiry date, and sorts them last', async () => {
    seedLot('a-early', { expiryDate: ts(NOW + 5 * DAY) });
    seedLot('z-noexp', {});
    seedLot('m-late', { expiryDate: ts(NOW + 90 * DAY) });

    const lots = await lotService.getLotsByProduct('prod-1', 'wh-1');

    expect(lots.map((l) => l.id).sort()).toEqual(['a-early', 'm-late', 'z-noexp']);
    // Earliest expiry first; the non-expiring lot LAST (the behaviour the
    // service comment always claimed and an orderBy cannot express).
    expect(lots.map((l) => l.id)).toEqual(['a-early', 'm-late', 'z-noexp']);
  });

  it('a product stocked ONLY in non-expiring lots still resolves its lots', async () => {
    seedLot('n1', { quantity: 7, availableQuantity: 7 });
    seedLot('n2', { quantity: 3, availableQuantity: 3 });

    expect(await lotService.getStockLot('LOT-n1', 'prod-1', 'wh-1')).not.toBeNull();
    expect(await lotService.getStockLot('LOT-n2', 'prod-1', 'wh-1')).not.toBeNull();
    // And FEFO can still allocate from them, because "no expiry" must not mean
    // "not pickable".
    const picks = await lotService.pickFefoLots('prod-1', 'wh-1', 10);
    expect(picks.map((p) => p.lotId).sort()).toEqual(['n1', 'n2']);
  });

  it('sortLotsByExpiry is deterministic when expiries tie', async () => {
    const { sortLotsByExpiry } = await import('../LotService');
    const tie = ts(NOW + DAY);
    const rows = [
      { id: 'b', lotNumber: 'LOT-b', expiryDate: tie },
      { id: 'a', lotNumber: 'LOT-a', expiryDate: tie },
      { id: 'z', lotNumber: 'LOT-z' },
    ] as never as Parameters<typeof sortLotsByExpiry>[0];
    expect(sortLotsByExpiry(rows).map((l) => l.id)).toEqual(['a', 'b', 'z']);
  });

  it('explicit override with reason works and is audit-trailed', async () => {
    seedLot('expired', { expiryDate: ts(NOW - DAY) });
    await expect(lotService.reserveLotQuantity('expired', 2, 'u', 'u@e')).rejects.toThrow(/override reason/);
    await lotService.reserveLotQuantity('expired', 2, 'u', 'u@e', { overrideReason: 'QA waiver W-12' });
    expect((mockStore.data[COLLECTIONS.STOCK_LOTS]!['expired'] as Record<string, unknown>).reservedQuantity).toBe(2);
    expect(getAudits().some((a) => a.action === 'LOT_RESERVE_OVERRIDE')).toBe(true);

    // Movement-path override writes LOT_ISSUE_OVERRIDE in-transaction
    await service.createLotMovement('expired', 'out', 1, 'prod-1', 'wh-1', 'test', 'ref-1', undefined, { overrideReason: 'QA waiver W-12' });
    expect(getAudits().some((a) => a.action === 'LOT_ISSUE_OVERRIDE')).toBe(true);
    expect((mockStore.data[COLLECTIONS.STOCK_LOTS]!['expired'] as Record<string, unknown>).quantity).toBe(9);
    expect((mockStore.data[COLLECTIONS.STOCK_LEVELS]!['prod-1_wh-1'] as Record<string, unknown>).quantity).toBe(9);
  });

  it('consumeFefo spreads consumption across lots earliest-first', async () => {
    seedLot('a-late', { expiryDate: ts(NOW + 30 * DAY) });
    seedLot('b-early', { expiryDate: ts(NOW + 5 * DAY) });
    const picks = await service.consumeFefo('prod-1', 'wh-1', 12, 'test', 'ref-9');
    expect(picks.map((p) => [p.lotId, p.take])).toEqual([['b-early', 10], ['a-late', 2]]);
    expect((mockStore.data[COLLECTIONS.STOCK_LOTS]!['b-early'] as Record<string, unknown>).quantity).toBe(0);
    expect((mockStore.data[COLLECTIONS.STOCK_LOTS]!['a-late'] as Record<string, unknown>).quantity).toBe(8);
    expect((mockStore.data[COLLECTIONS.STOCK_LEVELS]!['prod-1_wh-1'] as Record<string, unknown>).quantity).toBe(8);
    const movements = Object.values(mockStore.data[COLLECTIONS.STOCK_MOVEMENTS] ?? {});
    expect(movements.filter((m) => (m as Record<string, unknown>).referenceId === 'ref-9')).toHaveLength(2);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// I2 — a lot verdict and its quantity hold must move together.
//
// Before this, `quarantineLot` / `updateLot({status})` / `markAsExpired` wrote
// only the lot document, so `stock_levels.availableQuantity` was untouched and the
// goods stayed fully issuable through the ten consumers that read the LEVEL.
// ─────────────────────────────────────────────────────────────────────────────
describe('I2 — lot quarantine holds quantity as well as status', () => {
  beforeEach(() => {
    mockStore.data = {};
    vi.clearAllMocks();

    mockStore.data[COLLECTIONS.STOCK_LOTS] = {
      'lot-1': {
        id: 'lot-1', lotNumber: 'LOT-1', productId: 'prod-1', warehouseId: 'wh-1',
        quantity: 100, reservedQuantity: 0, quarantinedQuantity: 0, availableQuantity: 100,
        status: 'active', qualityStatus: 'passed',
      },
    };
    mockStore.data[COLLECTIONS.STOCK_LEVELS] = {
      [stockLevelId('prod-1', 'wh-1')]: {
        id: stockLevelId('prod-1', 'wh-1'), productId: 'prod-1', warehouseId: 'wh-1',
        quantity: 100, reservedQuantity: 0, quarantinedQuantity: 0, blockedQuantity: 0,
        availableQuantity: 100,
      },
    };
  });

  const lot = () => mockStore.data[COLLECTIONS.STOCK_LOTS]!['lot-1'] as Record<string, any>;
  const level = () => mockStore.data[COLLECTIONS.STOCK_LEVELS]![stockLevelId('prod-1', 'wh-1')] as Record<string, any>;

  it('quarantineLot holds the unheld remainder on BOTH the lot and the stock level', async () => {
    await lotService.quarantineLot('lot-1', 'failed inspection Q-1', 'u', 'u@e');

    // Qualitative verdict preserved.
    expect(lot().status).toBe('quarantine');
    expect(lot().qualityStatus).toBe('failed');
    expect(lot().qualityNotes).toBe('failed inspection Q-1');

    // Quantitative hold applied, and `quantity` untouched — the goods are on hand.
    expect(lot().quantity).toBe(100);
    expect(lot().quarantinedQuantity).toBe(100);
    expect(lot().availableQuantity).toBe(0);

    expect(level().quantity).toBe(100);
    expect(level().quarantinedQuantity).toBe(100);
    // THIS is the fix: the aggregate level no longer offers the goods.
    expect(level().availableQuantity).toBe(0);
  });

  it('does not double-count a hold the lot already carried', async () => {
    // An incoming-inspection hold from goods receipt already holds 40.
    lot().quarantinedQuantity = 40;
    lot().availableQuantity = 60;
    level().quarantinedQuantity = 40;
    level().availableQuantity = 60;

    await lotService.quarantineLot('lot-1', 'failed', 'u', 'u@e');

    // 100 held, not 140: only the 60-unit delta was added to the level.
    expect(lot().quarantinedQuantity).toBe(100);
    expect(level().quarantinedQuantity).toBe(100);
    expect(level().availableQuantity).toBe(0);
  });

  it('expiry and recall hold quantity too', async () => {
    await lotService.markAsExpired('lot-1', 'u', 'u@e');
    expect(lot().status).toBe('expired');
    expect(level().availableQuantity).toBe(0);
    expect(level().quantity).toBe(100);

    await lotService.releaseLotHold('lot-1', 'u', 'u@e');
    await lotService.recallLot('lot-1', 'recall R-1', 'u', 'u@e');
    expect(lot().status).toBe('recalled');
    expect(level().availableQuantity).toBe(0);
  });

  it('only an explicit release returns the units to availability', async () => {
    await lotService.quarantineLot('lot-1', 'failed', 'u', 'u@e');
    expect(level().availableQuantity).toBe(0);

    await lotService.releaseLotHold('lot-1', 'u', 'u@e');

    expect(lot().status).toBe('active');
    expect(lot().quarantinedQuantity).toBe(0);
    expect(level().quarantinedQuantity).toBe(0);
    expect(level().availableQuantity).toBe(100);
    expect(level().quantity).toBe(100);
  });

  it('a reserved portion stays reserved and is not counted into the hold', async () => {
    lot().reservedQuantity = 30;
    lot().availableQuantity = 70;
    level().reservedQuantity = 30;
    level().availableQuantity = 70;

    await lotService.quarantineLot('lot-1', 'failed', 'u', 'u@e');

    // 70 unheld become held; the 30 reserved are untouched.
    expect(lot().quarantinedQuantity).toBe(70);
    expect(lot().reservedQuantity).toBe(30);
    expect(level().quarantinedQuantity).toBe(70);
    expect(level().availableQuantity).toBe(0);
  });

  it('updateLot cannot set a hold status while skipping the quantity', async () => {
    // The Lots page drives quarantine through updateLot; it must now take the
    // transactional path instead of writing status alone.
    await lotService.updateLot('lot-1', { status: 'quarantine', qualityStatus: 'failed' });

    expect(lot().status).toBe('quarantine');
    expect(level().availableQuantity).toBe(0);
    expect(level().quantity).toBe(100);
  });

  it('a quarantined lot is no longer pickable and FEFO skips it', async () => {
    await lotService.quarantineLot('lot-1', 'failed', 'u', 'u@e');

    await expect(lotService.reserveLotQuantity('lot-1', 1, 'u', 'u@e'))
      .rejects.toThrow(/not pickable/);
    await expect(lotService.pickFefoLots('prod-1', 'wh-1', 10))
      .rejects.toThrow(/Insufficient pickable/);
  });
});
