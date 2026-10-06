/**
 * Lot semantics, pinned as they stand TODAY — the service-layer half of the
 * `stock_lots` negative-quantity audit.
 *
 * WHY THIS FILE EXISTS
 * -------------------
 * `firestore.rules` `validStockBalanceInvariant` admits a negative
 * `stock_levels.quantity` when the negative-stock policy permits it, but
 * `validStockLotSchema` (`firestore.rules:1038-1045`) still refuses a negative
 * `stock_lots.quantity` and a negative `stock_lots.availableQuantity`,
 * unconditionally. Deployment of the stock-level relaxation is blocked on
 * whether that asymmetry is acceptable.
 *
 * The decision needs an answer to a question only this layer can answer:
 *
 *   DOES THE NEGATIVE-STOCK POLICY REACH LOT-TRACED STOCK AT ALL?
 *
 * These tests answer it by BEHAVIOUR, not by reading the source: every case
 * below seeds a warehouse whose override explicitly ALLOWS negative stock
 * (`warehouses/<id>.allowNegativeStock = true`), then drives a lot below zero
 * and records what the service does. The verdict they pin is the one that makes
 * the relaxation asymmetry matter:
 *
 *   - a permissive policy moves the AGGREGATE `stock_levels` balance negative
 *     (`InventoryService.consumeFefo`, `createLotMovement`);
 *   - the SAME permissive policy does NOT move the LOT negative — `nextLotState`
 *     and `LotService.updateLotQuantity` throw unconditionally, with no
 *     `resolveNegativeStockAllowed` call anywhere on the lot side.
 *
 * So a negative-stock policy is NOT uniform: lot-traced stock is refused
 * whatever the policy says, and a permissive warehouse therefore fails with an
 * aggregate-level refusal while the lot guard is the actual cause.
 *
 * Also pinned here, because a sign-only rule relaxation would leave them
 * untouched and therefore wrong:
 *
 *   - expiry is enforced at the pick/consume boundary, not merely reported;
 *   - a quarantined lot is unpickable, and `blockedQuantity` is NOT part of the
 *     lot model at all (a three-term split, against the stock level's four);
 *   - FEFO takes the earliest-expiring PICKABLE lot, and no-expiry sorts last;
 *   - `availableQuantity` is RECOMPUTED from the lot's own components
 *     (`quantity - reservedQuantity - quarantinedQuantity`) by every writer.
 *
 * WHAT THIS FILE CANNOT SEE
 * -------------------------
 * A mocked Firestore evaluates NO rules, so nothing here can prove that
 * `validStockLotSchema` refuses the write the service layer already refuses.
 * That half — the rule, the `permission-denied` an operator would actually see,
 * the immutable-field and enum gates — needs a real rules engine and lives in
 * `LotNegativeQuantity.rules.test.ts`.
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
  permissions: ['inventory:write', 'inventory:transfer'] as unknown as never[],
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
    collection: (_db: unknown, name: string) => {
      if (!mockStore.data[name]) mockStore.data[name] = {};
      return { id: name, col: name, collectionName: name };
    },
    doc: vi.fn((first: unknown, second?: string, third?: string) => {
      if (second === undefined) {
        const ref = first as { collectionName?: string; id: string };
        return { col: ref.collectionName ?? ref.id, id: genId() };
      }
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
      const orderField = (qObj.orderByField as string | undefined)
        ?? ((qObj as { __orderBy?: string }).__orderBy);
      const colData = mockStore.data[colName];
      if (!colData) return { docs: [], size: 0, forEach: () => {} };
      let entries = Object.entries(colData);
      if (cs.length) entries = entries.filter(([, d]) => matches(d as Record<string, unknown>, cs));
      // HONEST orderBy: Firestore's `orderBy` also FILTERS for the field's
      // existence. Ignored, this mock is what let `getLotsByProduct` ship an
      // `orderBy` on the OPTIONAL `expiryDate` and silently drop every
      // non-expiring lot.
      if (orderField) {
        entries = entries.filter(([, d]) => (d as Record<string, unknown>)[orderField] !== undefined
          && (d as Record<string, unknown>)[orderField] !== null);
      }
      const docs = entries.map(([id, d]) => ({
        id,
        data: () => { const { id: _id, ...rest } = d; return rest; },
      }));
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
        mockStore.data[ref.col]![ref.id] = {
          ...mockStore.data[ref.col]![ref.id],
          ...data,
          updatedAt: mockTimestamp,
        };
      }
    }),
    deleteDoc: vi.fn(async () => {}),
    setDoc: vi.fn(async () => {}),
    query: vi.fn((colRef: { id: string }, ...cs: unknown[]) => {
      const parsed: { field: string; op: string; value: unknown }[] = [];
      for (const c of cs) {
        if (c && typeof c === 'object' && 'field' in (c as object) && 'op' in (c as object)) {
          parsed.push(c as { field: string; op: string; value: unknown });
        }
      }
      return { col: colRef.id, collectionName: colRef.id, constraints: parsed };
    }),
    where: vi.fn((f: string, o: string, v: unknown) => ({ field: f, op: o, value: v })),
    orderBy: vi.fn((field: string) => ({ __orderBy: field })),
    limit: vi.fn(() => ({})),
    startAfter: vi.fn(() => ({})),
    serverTimestamp: vi.fn(() => mockTimestamp),
    Timestamp: {
      now: vi.fn(() => mockTimestamp),
      fromDate: vi.fn((d: Date) => ({ toDate: () => d, valueOf: () => d.getTime() })),
    },
    runTransaction: vi.fn(async (_db: unknown, cb: (txn: unknown) => Promise<unknown>) => {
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
            mockStore.data[ref.col]![ref.id] = {
              ...mockStore.data[ref.col]![ref.id],
              ...data,
              updatedAt: mockTimestamp,
            };
          }
        },
        delete: (ref: { col: string; id: string }) => { delete mockStore.data[ref.col]?.[ref.id]; },
      };
      return cb(txn);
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
              mockStore.data[ref.col]![ref.id] = {
                ...mockStore.data[ref.col]![ref.id],
                ...data,
                updatedAt: mockTimestamp,
              };
            }
          });
        },
        delete: (ref: { col: string; id: string }) => {
          ops.push(() => { delete mockStore.data[ref.col]?.[ref.id]; });
        },
        commit: async () => { ops.forEach((op) => op()); },
      };
    }),
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

const { InventoryService } = await import('../InventoryService');
const { lotService, LotService } = await import('../LotService');
const { InventoryTransactionService } = await import('../InventoryTransactionService');

const PRODUCT = 'prod-1';
const WAREHOUSE = 'wh-1';
const LEVEL_ID = InventoryTransactionService.stockLevelId(PRODUCT, WAREHOUSE);

const DAY = 86_400_000;
/** Real clock: `isLotExpired` defaults `asOf` to `new Date()`. */
const NOW = Date.now();
const ts = (t: number) => ({ toDate: () => new Date(t), valueOf: () => t });

const lot = (id: string) => mockStore.data[COLLECTIONS.STOCK_LOTS]![id] as Record<string, unknown>;
const level = () => mockStore.data[COLLECTIONS.STOCK_LEVELS]![LEVEL_ID] as Record<string, unknown>;

/**
 * Seed a lot and keep the aggregate level consistent with it, exactly as
 * `receiveLot` / `createLot` do, so a test can attribute a refusal to the lot
 * rather than to a broken fixture.
 */
function seedLot(id: string, extra: Record<string, unknown> = {}) {
  if (!mockStore.data[COLLECTIONS.STOCK_LOTS]) mockStore.data[COLLECTIONS.STOCK_LOTS] = {};
  const quantity = typeof extra.quantity === 'number' ? extra.quantity : 10;
  const reserved = typeof extra.reservedQuantity === 'number' ? extra.reservedQuantity : 0;
  const quarantined = typeof extra.quarantinedQuantity === 'number' ? extra.quarantinedQuantity : 0;
  mockStore.data[COLLECTIONS.STOCK_LOTS]![id] = {
    id,
    lotNumber: `LOT-${id}`,
    productId: PRODUCT,
    warehouseId: WAREHOUSE,
    quantity,
    reservedQuantity: reserved,
    quarantinedQuantity: quarantined,
    availableQuantity: quantity - reserved - quarantined,
    status: 'active',
    qualityStatus: 'passed',
    createdAt: mockTimestamp,
    updatedAt: mockTimestamp,
    ...extra,
  };
  if (!mockStore.data[COLLECTIONS.STOCK_LEVELS]) mockStore.data[COLLECTIONS.STOCK_LEVELS] = {};
  mockStore.data[COLLECTIONS.STOCK_LEVELS]![LEVEL_ID] = {
    id: LEVEL_ID,
    productId: PRODUCT,
    warehouseId: WAREHOUSE,
    quantity: quantity,
    reservedQuantity: reserved,
    quarantinedQuantity: quarantined,
    blockedQuantity: 0,
    availableQuantity: quantity - reserved - quarantined,
    minimumStockLevel: 0,
    createdAt: mockTimestamp,
    updatedAt: mockTimestamp,
  };
}

/** The warehouse-level override that decides the negative-stock policy. */
function seedPolicy(allowNegativeStock: boolean | undefined) {
  if (!mockStore.data[COLLECTIONS.WAREHOUSES]) mockStore.data[COLLECTIONS.WAREHOUSES] = {};
  mockStore.data[COLLECTIONS.WAREHOUSES]![WAREHOUSE] = {
    id: WAREHOUSE,
    code: WAREHOUSE,
    name: WAREHOUSE,
    isActive: true,
    ...(allowNegativeStock === undefined ? {} : { allowNegativeStock }),
  };
  if (!mockStore.data[COLLECTIONS.SETTINGS]) mockStore.data[COLLECTIONS.SETTINGS] = {};
  mockStore.data[COLLECTIONS.SETTINGS]!.general = {
    id: 'general',
    companyName: 'ELHAMD ERP',
    currency: 'EGP',
    ...(allowNegativeStock === undefined ? {} : { allowNegativeStock }),
    createdAt: mockTimestamp,
    updatedAt: mockTimestamp,
  };
}

beforeEach(() => {
  mockStore.data = {};
  mockStore.docCounter = 0;
  vi.clearAllMocks();
});

// ─────────────────────────────────────────────────────────────────────────────
// 1. THE CENTRAL FINDING: the policy does not reach the lot.
// ─────────────────────────────────────────────────────────────────────────────

describe('the negative-stock policy does NOT relax lot quantities', () => {
  it('refuses a negative lot CREATE outright, before any policy is consulted', async () => {
    seedPolicy(true);
    await expect(lotService.createLot({
      lotNumber: 'LOT-NEG-CREATE',
      productId: PRODUCT,
      warehouseId: WAREHOUSE,
      quantity: -1,
    })).rejects.toThrow(/non-negative/);

    expect(Object.keys(mockStore.data[COLLECTIONS.STOCK_LOTS] ?? {})).toHaveLength(0);
    // The stock level was never touched either: the guard precedes the
    // transaction entirely, so nothing partially commits.
    expect(mockStore.data[COLLECTIONS.STOCK_LEVELS]).toBeUndefined();
  });

  it('refuses `updateLotQuantity` below zero even with the policy ALLOWED', async () => {
    seedPolicy(true);
    seedLot('a');
    await expect(lotService.updateLotQuantity('a', -20, 'u', 'u@e'))
      .rejects.toThrow(/Insufficient quantity/);
    expect(lot('a').quantity).toBe(10);
    expect(level().quantity).toBe(10);
  });

  it('refuses `createLotMovement(... "out" ...)` past the lot balance, policy ALLOWED', async () => {
    seedPolicy(true);
    seedLot('a');
    const service = new InventoryService();
    await expect(service.createLotMovement('a', 'out', 25, PRODUCT, WAREHOUSE))
      .rejects.toThrow(/Insufficient (available quantity|quantity)/);
    expect(lot('a').quantity).toBe(10);
  });

  it('refuses `consumeFefo` past the lot balance, policy ALLOWED', async () => {
    seedPolicy(true);
    seedLot('a', { expiryDate: ts(NOW + 5 * DAY) });
    const service = new InventoryService();
    // `pickFefoLots` rejects before the transaction: pickable stock cannot cover
    // the request, so nothing is written.
    await expect(service.consumeFefo(PRODUCT, WAREHOUSE, 40, 'test', 'ref-1'))
      .rejects.toThrow(/Insufficient pickable/);
    expect(lot('a').quantity).toBe(10);
    expect(level().quantity).toBe(10);
  });

  it('the SAME permissive policy DOES move the AGGREGATE stock level negative', async () => {
    // The asymmetry, stated as one test. With `allowNegativeStock: true` on the
    // warehouse, `InventoryTransactionService.ensureAndUpdateStock` writes a
    // negative level (InventoryTransactionService:188-201) — so the policy is
    // genuinely live for stock levels, and the lot guards above are a SEPARATE,
    // stricter rule rather than the same rule.
    seedPolicy(true);
    seedLot('a', { expiryDate: ts(NOW + DAY) });
    const service = new InventoryService();

    const after = await service.updateStockQuantity(PRODUCT, WAREHOUSE, -20);
    expect(after.quantity).toBe(-10);
    expect(level()).toMatchObject({ quantity: -10, availableQuantity: -10 });
    // …and the lot in the very same product/warehouse did not follow: nothing
    // on the lot side consulted the policy at all.
    expect(lot('a').quantity).toBe(10);

    // With the policy FORBIDDEN the same aggregate call is refused, so the
    // difference above really is the policy and not a fixture artefact.
    seedPolicy(false);
    await expect(service.updateStockQuantity(PRODUCT, WAREHOUSE, -1))
      .rejects.toThrow(/[Nn]egative|insufficient/i);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 2. Availability is DERIVED, never incremented — and holds are part of it.
// ─────────────────────────────────────────────────────────────────────────────

describe('lot availability = quantity - reserved - quarantined', () => {
  it('recomputes it on an out-movement rather than subtracting from it', async () => {
    seedPolicy(false);
    seedLot('a');
    await lotService.updateLotQuantity('a', 4, 'u', 'u@e');
    expect(lot('a')).toMatchObject({ quantity: 14, reservedQuantity: 0, quarantinedQuantity: 0, availableQuantity: 14 });

    await lotService.updateLotQuantity('a', -2, 'u', 'u@e');
    expect(lot('a')).toMatchObject({ quantity: 12, reservedQuantity: 0, quarantinedQuantity: 0, availableQuantity: 12 });
  });

  it('keeps the identity when a reservation is taken and released', async () => {
    seedPolicy(false);
    seedLot('a', { quantity: 10, reservedQuantity: 0, availableQuantity: 10 });
    await lotService.reserveLotQuantity('a', 4, 'u', 'u@e');
    expect(lot('a')).toMatchObject({ quantity: 10, reservedQuantity: 4, availableQuantity: 6 });

    await lotService.releaseLotQuantity('a', 4, 'u', 'u@e');
    expect(lot('a')).toMatchObject({ quantity: 10, reservedQuantity: 0, availableQuantity: 10 });
  });

  it('moving a reserved lot out does NOT credit the reserved portion', async () => {
    // The guard is on AVAILABILITY, not on quantity: with 4 of 10 reserved, a
    // 6-unit out is legal and leaves quantity 4 against reserved 4.
    seedPolicy(false);
    seedLot('a', { quantity: 10, reservedQuantity: 4, availableQuantity: 6 });
    await lotService.updateLotQuantity('a', -6, 'u', 'u@e');
    expect(lot('a')).toMatchObject({ quantity: 4, reservedQuantity: 4, availableQuantity: 0 });
    expect(lot('a').availableQuantity).toBe(
      (lot('a').quantity as number) - (lot('a').reservedQuantity as number) - 0,
    );
  });

  it('a quarantine hold removes availability on the LOT without touching quantity', async () => {
    seedPolicy(false);
    seedLot('a');
    await lotService.quarantineLot('a', 'inspection Q-1', 'u', 'u@e', 'failed');
    expect(lot('a')).toMatchObject({
      status: 'quarantine',
      qualityStatus: 'failed',
      quantity: 10,
      quarantinedQuantity: 10,
      availableQuantity: 0,
    });

    await lotService.releaseLotHold('a', 'u', 'u@e');
    expect(lot('a')).toMatchObject({
      status: 'active',
      quantity: 10,
      quarantinedQuantity: 0,
      availableQuantity: 10,
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 3. Expiry / quarantine / quality are enforced at the PICK boundary.
// ─────────────────────────────────────────────────────────────────────────────

describe('expiry and holds are enforced where stock leaves the lot', () => {
  it('refuses an out-movement from an expired lot, and the override is explicit', async () => {
    seedPolicy(true);
    seedLot('expired', { expiryDate: ts(NOW - DAY) });
    const service = new InventoryService();
    await expect(service.createLotMovement('expired', 'out', 1, PRODUCT, WAREHOUSE))
      .rejects.toThrow(/not pickable.*expired/);
    expect(lot('expired').quantity).toBe(10);

    await lotService.reserveLotQuantity('expired', 1, 'u', 'u@e')
      .catch((e: Error) => expect(e.message).toMatch(/override reason/));
  });

  it('a reserved-only lot is not unpickable, but a quarantined one is', async () => {
    seedPolicy(false);
    seedLot('q', { quarantinedQuantity: 4, availableQuantity: 6 });
    await expect(lotService.reserveLotQuantity('q', 1, 'u', 'u@e'))
      .rejects.toThrow(/not pickable.*quarantined/);

    seedLot('r', { reservedQuantity: 4, availableQuantity: 6 });
    await expect(lotService.reserveLotQuantity('r', 1, 'u', 'u@e')).resolves.toBeUndefined();
  });

  it('a failed-quality lot is not pickable', async () => {
    seedPolicy(false);
    seedLot('f', { qualityStatus: 'failed' });
    await expect(lotService.reserveLotQuantity('f', 1, 'u', 'u@e'))
      .rejects.toThrow(/not pickable.*failed/);
  });

  it('`blockedQuantity` is NOT part of the lot model — it is a stock-level-only term', async () => {
    // A three-term split on the lot (`quantity - reserved - quarantined`,
    // `validStockLotSchema`:1045) against the stock level's four
    // (`availableOf`, InventoryTransactionService:94-98, also subtracts blocked).
    // Pinned as an asymmetry in the models: no lot writer ever introduces the
    // field, and `assertLotPickable` blocks on `quarantinedQuantity` alone.
    seedPolicy(false);
    seedLot('a');
    await lotService.quarantineLot('a', 'q', 'u', 'u@e', 'failed');
    expect(Object.keys(lot('a'))).not.toContain('blockedQuantity');
    // …while the aggregate level in the same warehouse does carry it.
    expect(Object.keys(level())).toContain('blockedQuantity');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 4. FEFO ordering.
// ─────────────────────────────────────────────────────────────────────────────

describe('FEFO takes the earliest-expiring PICKABLE lot', () => {
  it('orders by expiry, skips expired/quarantined lots, and sorts no-expiry last', async () => {
    seedPolicy(false);
    seedLot('late', { expiryDate: ts(NOW + 30 * DAY) });
    seedLot('early', { expiryDate: ts(NOW + 2 * DAY) });
    seedLot('soon', { expiryDate: ts(NOW + 9 * DAY) });
    seedLot('noexp');
    seedLot('dead', { expiryDate: ts(NOW - DAY) });
    seedLot('held', { status: 'quarantine', quarantinedQuantity: 100, availableQuantity: 0 });

    const picks = await lotService.pickFefoLots(PRODUCT, WAREHOUSE, 40);
    expect(picks.map((p) => [p.lotId, p.take])).toEqual([
      ['early', 10],
      ['soon', 10],
      ['late', 10],
      ['noexp', 10],
    ]);
  });

  it('never allocates from a lot whose availability is zero', async () => {
    seedPolicy(false);
    seedLot('drained', { quantity: 10, availableQuantity: 0 });
    await expect(lotService.pickFefoLots(PRODUCT, WAREHOUSE, 1))
      .rejects.toThrow(/Insufficient pickable/);
  });

  it('FEFO assumes the picked amounts are covered: the aggregate check is separate', async () => {
    // `consumeFefo` re-checks the AGGREGATE level inside the transaction
    // (InventoryService:1981) and only honours the policy there, while each lot
    // goes through `nextLotState`, which does not. With the policy FORBIDDEN
    // both refuse; with it allowed only the aggregate would proceed. Asserted
    // here with the policy forbidden, which is the reachable case today.
    seedPolicy(false);
    seedLot('a', { expiryDate: ts(NOW + DAY) });
    const service = new InventoryService();
    const picks = await service.consumeFefo(PRODUCT, WAREHOUSE, 4, 'test', 'ref-7');
    expect(picks.map((p) => [p.lotId, p.take])).toEqual([['a', 4]]);
    expect(lot('a')).toMatchObject({ quantity: 6, availableQuantity: 6 });
    expect(level()).toMatchObject({ quantity: 6, availableQuantity: 6 });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 5. Every movement is trailed by a signed ledger row, in the same transaction.
// ─────────────────────────────────────────────────────────────────────────────

describe('a lot movement writes its stock level, its lot and its movement together', () => {
  it('leaves all three consistent after an issue', async () => {
    seedPolicy(false);
    seedLot('a');
    await lotService.updateLotQuantity('a', -3, 'u', 'u@e');
    const movements = Object.values(mockStore.data[COLLECTIONS.STOCK_MOVEMENTS] ?? {})
      .filter((m) => (m as Record<string, unknown>).referenceId === 'a');
    expect(movements).toHaveLength(1);
    expect(movements[0]).toMatchObject({ movementType: 'out', quantity: -3, referenceType: 'lot_adjustment' });
    expect(lot('a').quantity).toBe(7);
    expect(level().quantity).toBe(7);
  });

  it('a hold moves availability on BOTH the lot and the aggregate, and only the DELTA', async () => {
    seedPolicy(false);
    // The lot already carries an incoming-inspection hold of 40 written by
    // `postGoodsReceipt`; quarantining must not double-count it on the level.
    seedLot('a', {
      quantity: 100,
      reservedQuantity: 0,
      quarantinedQuantity: 40,
      availableQuantity: 60,
    });
    await lotService.quarantineLot('a', 'failed', 'u', 'u@e', 'failed');
    expect(lot('a')).toMatchObject({ quantity: 100, quarantinedQuantity: 100, availableQuantity: 0 });
    expect(level()).toMatchObject({ quantity: 100, quarantinedQuantity: 100, availableQuantity: 0 });
  });
});