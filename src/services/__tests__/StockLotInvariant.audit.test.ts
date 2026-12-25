/**
 * `stock_lots` invariants as the SERVICE LAYER enforces them today — the
 * service half of the negative-lot audit.
 *
 * THE QUESTION THIS FILE ANSWERS
 * ------------------------------
 * `firestore.rules` `validStockBalanceInvariant` was relaxed (staged, not
 * deployed) so a permissive warehouse can write a negative `stock_levels`
 * balance. `validStockLotSchema` was NOT relaxed, so the same policy refuses a
 * negative lot. Before anyone treats that asymmetry as cosmetic, one question
 * has to be answered by behaviour rather than by reading the source:
 *
 *     DOES THE NEGATIVE-STOCK POLICY REACH LOT-TRACED STOCK AT ALL?
 *
 * The answer these tests establish is NO, and they establish it per path:
 *
 *   - `InventoryService.createLotMovement` / `consumeFefo` DO resolve the policy,
 *     because they write a `stock_levels` document too — and they honour it
 *     there. The lot write in the very same transaction is refused
 *     unconditionally (`nextLotState`), so the aggregate goes negative while the
 *     lot does not.
 *   - `LotService.updateLotQuantity` / `reserveLotQuantity` never consult the
 *     policy for the LOT at all; the only `resolveNegativeStockAllowed` call on
 *     those paths is the one inside `ensureAndUpdateStock` for the aggregate.
 *   - `LotService.createLot` refuses a negative quantity before the policy is
 *     even resolvable.
 *
 * Also pinned, because a sign-only rule change would leave all of it untouched
 * and therefore wrong:
 *
 *   - expiry is enforced AT THE PICK BOUNDARY (`assertLotPickable`) and the
 *     boundary is inclusive (`expiry <= now` is expired);
 *   - a hold makes a lot unpickable, a reservation does not;
 *   - FEFO orders by expiry, breaks ties deterministically, and skips a lot whose
 *     availability is zero even when its on-hand is not;
 *   - `availableQuantity` is RECOMPUTED from the lot's own three components by
 *     every writer, and `blockedQuantity` is not part of the lot model at all;
 *   - the out-guard reads the STORED `availableQuantity` rather than recomputing
 *     it, so a stale lot row produces a write the database would refuse. That is
 *     the one place where the service layer and the rules disagree TODAY.
 *
 * WHAT THIS FILE CANNOT SEE
 * -------------------------
 * A mocked Firestore evaluates NO rules. Nothing here can prove that
 * `validStockLotSchema` refuses a negative lot, that `expiryDate` is immutable,
 * or that the three-term identity is enforced by the database. That half is in
 * `StockLotSignPolicy.rules.test.ts`, which needs a real rules engine.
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
      // existence. Ignoring that is what once let a non-expiring lot vanish from
      // `getLotsByProduct`.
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

const PRODUCT = 'prod-sign';
const WAREHOUSE = 'wh-sign';
const LEVEL_ID = InventoryTransactionService.stockLevelId(PRODUCT, WAREHOUSE);

const DAY = 86_400_000;
/** Real clock: `isLotExpired` defaults `asOf` to `new Date()`. */
const NOW = Date.now();
const ts = (t: number) => ({ toDate: () => new Date(t), valueOf: () => t });

const lot = (id: string) => mockStore.data[COLLECTIONS.STOCK_LOTS]![id] as Record<string, unknown>;
const level = () => mockStore.data[COLLECTIONS.STOCK_LEVELS]![LEVEL_ID] as Record<string, unknown>;

/** The invariant every lot writer maintains: available = quantity − reserved − quarantined. */
const identity = (id: string) => {
  const l = lot(id);
  return (l.quantity as number) - (l.reservedQuantity as number) - (l.quarantinedQuantity as number);
};

/**
 * Seed a lot and keep the aggregate level consistent with it, the way
 * `receiveLot` / `createLot` / `postGoodsReceipt` do, so a refusal can be
 * attributed to the lot rather than to a broken fixture. `level` overrides let a
 * test introduce a deliberate inconsistency (see the stale-availability case).
 */
function seedLot(id: string, extra: Record<string, unknown> = {}, levelOver: Record<string, unknown> = {}) {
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
    quantity,
    reservedQuantity: reserved,
    quarantinedQuantity: quarantined,
    blockedQuantity: 0,
    availableQuantity: quantity - reserved - quarantined,
    minimumStockLevel: 0,
    createdAt: mockTimestamp,
    updatedAt: mockTimestamp,
    ...levelOver,
  };
}

/** The negative-stock policy: a warehouse override, else the global setting. */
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
// 1. THE POLICY DOES NOT REACH THE LOT — established per path, not by assertion
//    that it "should not".
// ─────────────────────────────────────────────────────────────────────────────

describe('the negative-stock policy governs the aggregate, never the lot', () => {
  it('a permissive policy moves the AGGREGATE below zero and leaves the lot alone', async () => {
    seedPolicy(true);
    seedLot('a', { expiryDate: ts(NOW + DAY) });
    const service = new InventoryService();

    const after = await service.updateStockQuantity(PRODUCT, WAREHOUSE, -20);
    expect(after.quantity).toBe(-10);
    expect(level()).toMatchObject({ quantity: -10, availableQuantity: -10 });
    // The lot in the SAME product/warehouse did not follow. Nothing on the lot
    // side consulted the policy.
    expect(lot('a')).toMatchObject({ quantity: 10, availableQuantity: 10 });
    // With the policy forbidden the identical call is refused, so the difference
    // really is the policy and not a fixture artefact.
    seedPolicy(false);
    await expect(service.updateStockQuantity(PRODUCT, WAREHOUSE, -1))
      .rejects.toThrow(/[Nn]egative|insufficient/i);
  });

  it('`createLotMovement` resolves the policy — for the LEVEL, not for the lot', async () => {
    seedPolicy(true);
    seedLot('a', { expiryDate: ts(NOW + DAY) });
    const spy = vi.spyOn(InventoryTransactionService, 'resolveNegativeStockAllowed');
    const service = new InventoryService();

    // Legal for the lot: inside its own availability.
    await service.createLotMovement('a', 'out', 4, PRODUCT, WAREHOUSE);
    expect(spy).toHaveBeenCalledWith(WAREHOUSE);
    expect(lot('a')).toMatchObject({ quantity: 6, availableQuantity: 6 });
    expect(level()).toMatchObject({ quantity: 6, availableQuantity: 6 });

    // Beyond it, the lot guard refuses even though the policy is permissive and
    // the aggregate would have accepted it. The failure is the LOT's, and the lot
    // is left untouched.
    spy.mockClear();
    await expect(service.createLotMovement('a', 'out', 20, PRODUCT, WAREHOUSE))
      .rejects.toThrow(/Insufficient (available quantity|quantity)/);
    expect(lot('a')).toMatchObject({ quantity: 6, availableQuantity: 6 });
    expect(level()).toMatchObject({ quantity: 6, availableQuantity: 6 });
  });

  it('`LotService.updateLotQuantity` consults the policy ONLY inside `ensureAndUpdateStock`', async () => {
    // The lot write is guarded by `newQuantity < 0` alone. The single policy
    // resolution on this path belongs to the aggregate helper, which runs in the
    // same transaction — so the two writes in one atomic unit answer to
    // different policies.
    seedPolicy(true);
    seedLot('a', { expiryDate: ts(NOW + DAY) });
    const spy = vi.spyOn(InventoryTransactionService, 'resolveNegativeStockAllowed');

    await expect(lotService.updateLotQuantity('a', -20, 'u', 'u@e'))
      .rejects.toThrow(/Insufficient quantity/);
    expect(lot('a')).toMatchObject({ quantity: 10, availableQuantity: 10 });
    // It never reached the stock write, so the policy was never resolved.
    expect(spy).not.toHaveBeenCalled();

    // A legal adjustment resolves it exactly once, on the aggregate.
    spy.mockClear();
    await lotService.updateLotQuantity('a', -4, 'u', 'u@e');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(lot('a')).toMatchObject({ quantity: 6, availableQuantity: 6 });
    expect(level()).toMatchObject({ quantity: 6, availableQuantity: 6 });
  });

  it('`consumeFefo` refuses on the LOT even though the aggregate check honours the policy', async () => {
    // The aggregate check (InventoryService:1981) is policy-aware; the per-lot
    // write goes through `nextLotState`, which is not. `pickFefoLots` refuses
    // before the transaction even opens.
    seedPolicy(true);
    seedLot('a', { expiryDate: ts(NOW + DAY) });
    const service = new InventoryService();
    await expect(service.consumeFefo(PRODUCT, WAREHOUSE, 40, 'test', 'ref-sign'))
      .rejects.toThrow(/Insufficient pickable/);
    expect(lot('a').quantity).toBe(10);
    expect(level().quantity).toBe(10);
  });

  it('`createLot` refuses a negative quantity before any policy is resolvable', async () => {
    seedPolicy(true);
    const spy = vi.spyOn(InventoryTransactionService, 'resolveNegativeStockAllowed');
    await expect(lotService.createLot({
      lotNumber: 'LOT-NEG', productId: PRODUCT, warehouseId: WAREHOUSE, quantity: -1,
    })).rejects.toThrow(/non-negative/);
    expect(Object.keys(mockStore.data[COLLECTIONS.STOCK_LOTS] ?? {})).toHaveLength(0);
    expect(mockStore.data[COLLECTIONS.STOCK_LEVELS]).toBeUndefined();
    expect(spy).not.toHaveBeenCalled();
  });

  it('`updateLot` refuses a direct quantity edit and routes a status change through the hold', async () => {
    seedPolicy(true);
    seedLot('a');
    await expect(lotService.updateLot('a', { quantity: 3 }))
      .rejects.toThrow(/cannot be edited directly/);
    await lotService.updateLot('a', { status: 'quarantine', qualityStatus: 'failed' });
    expect(lot('a')).toMatchObject({
      status: 'quarantine', qualityStatus: 'failed',
      quantity: 10, quarantinedQuantity: 10, availableQuantity: 0,
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 2. EXPIRY IS ENFORCED AT THE PICK BOUNDARY.
// ─────────────────────────────────────────────────────────────────────────────

describe('expiry is a pick-time gate, and its boundary is inclusive', () => {
  const base = { lotNumber: 'LOT-X', status: 'active' as const, qualityStatus: 'passed' as const };

  it('`expiry <= asOf` is expired, and `expiry > asOf` is not', () => {
    const at = new Date(NOW);
    expect(LotService.isLotExpired({ ...base, expiryDate: ts(at.getTime()) }, at)).toBe(true);
    expect(LotService.isLotExpired({ ...base, expiryDate: ts(at.getTime() - 1) }, at)).toBe(true);
    expect(LotService.isLotExpired({ ...base, expiryDate: ts(at.getTime() + 1) }, at)).toBe(false);
  });

  it('`status: expired` is expired regardless of the date, and no expiry at all is never expired', () => {
    expect(LotService.isLotExpired({ ...base, status: 'expired' })).toBe(true);
    expect(LotService.isLotExpired({ ...base })).toBe(false);
    expect(LotService.isLotExpired({ ...base, expiryDate: ts(NOW - 10 * DAY) })).toBe(true);
  });

  it('an expired lot is refused at every boundary that issues stock', async () => {
    seedPolicy(false);
    seedLot('exp', { expiryDate: ts(NOW - DAY) });
    const service = new InventoryService();

    // `nextLotState` → `assertLotPickable`: the issue boundary.
    await expect(service.createLotMovement('exp', 'out', 1, PRODUCT, WAREHOUSE))
      .rejects.toThrow(/not pickable.*expired/);
    // `reserveLotQuantity` → `assertLotPickable`: the reservation boundary.
    await expect(lotService.reserveLotQuantity('exp', 1, 'u', 'u@e'))
      .rejects.toThrow(/not pickable.*expired/);
    // FEFO: silently SKIPPED rather than thrown, so a good lot still serves.
    // `pickFefoLots` is a PLAN — it allocates but writes nothing.
    seedLot('good', { expiryDate: ts(NOW + DAY) });
    const picks = await lotService.pickFefoLots(PRODUCT, WAREHOUSE, 3);
    expect(picks.map((p) => [p.lotId, p.take])).toEqual([['good', 3]]);
    expect(lot('exp')).toMatchObject({ quantity: 10, availableQuantity: 10 });
    expect(lot('good')).toMatchObject({ quantity: 10, availableQuantity: 10 });
  });

  it('the override is explicit, reasoned, and audited rather than silent', async () => {
    seedPolicy(false);
    seedLot('exp', { expiryDate: ts(NOW - DAY) });
    await expect(lotService.updateLotQuantity('exp', -1, 'u', 'u@e'))
      .rejects.toThrow(/override reason/);
    expect(lot('exp').quantity).toBe(10);

    await lotService.updateLotQuantity('exp', -1, 'u', 'u@e', { overrideReason: 'QA release 42' });
    expect(lot('exp')).toMatchObject({ quantity: 9, availableQuantity: 9 });
    const audits = Object.values(mockStore.data.audit_logs ?? {});
    expect(audits.some((a) => (a as { action?: string }).action === 'LOT_ISSUE_OVERRIDE')).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 3. A HOLD MAKES A LOT UNPICKABLE; A RESERVATION DOES NOT.
// ─────────────────────────────────────────────────────────────────────────────

describe('pickability is status + quality + hold + expiry, and nothing else', () => {
  const pickable = { lotNumber: 'LOT-P', status: 'active' as const, qualityStatus: 'passed' as const };

  it('accepts a clean lot and one that is merely RESERVED', () => {
    expect(LotService.assertLotPickable(pickable)).toEqual({ overridden: false });
    expect(LotService.assertLotPickable({
      ...pickable, reservedQuantity: 7, quantity: 10, quarantinedQuantity: 0,
    })).toEqual({ overridden: false });
  });

  it('refuses each blocking condition and names it', () => {
    const cases: Array<[Record<string, unknown>, RegExp]> = [
      [{ status: 'quarantine' }, /status is 'quarantine'/],
      [{ status: 'recalled' }, /status is 'recalled'/],
      [{ status: 'expired' }, /status is 'expired'/],
      [{ qualityStatus: 'failed' }, /quality status is failed/],
      [{ quarantinedQuantity: 3 }, /quarantined quantity/],
      [{ expiryDate: ts(NOW - 1) }, /expired/],
    ];
    for (const [over, message] of cases) {
      expect(() => LotService.assertLotPickable({ ...pickable, ...over } as never))
        .toThrow(message);
    }
  });

  it('accepts `conditional` quality — it is a verdict, not a block', () => {
    expect(LotService.assertLotPickable({ ...pickable, qualityStatus: 'conditional' }))
      .toEqual({ overridden: false });
  });

  it('an override is returned, never silently applied', () => {
    expect(() => LotService.assertLotPickable({ ...pickable, status: 'quarantine' }))
      .toThrow(/override reason/);
    expect(() => LotService.assertLotPickable(
      { ...pickable, status: 'quarantine' }, { overrideReason: '  ' },
    )).toThrow(/override reason/);
    expect(LotService.assertLotPickable(
      { ...pickable, status: 'quarantine' }, { overrideReason: 'recall released' },
    )).toEqual({ overridden: true });
  });

  it('`markAsExpired` holds the goods without removing them', async () => {
    seedPolicy(false);
    seedLot('a', { expiryDate: ts(NOW + 30 * DAY) });
    await lotService.markAsExpired('a', 'u', 'u@e');
    expect(lot('a')).toMatchObject({
      status: 'expired', quantity: 10, quarantinedQuantity: 10, availableQuantity: 0,
    });
    // On hand at the aggregate level, gone from availability at both.
    expect(level()).toMatchObject({ quantity: 10, quarantinedQuantity: 10, availableQuantity: 0 });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 4. FEFO.
// ─────────────────────────────────────────────────────────────────────────────

describe('FEFO ordering', () => {
  it('is deterministic when two lots share an expiry', async () => {
    seedPolicy(false);
    seedLot('lot-b', { expiryDate: ts(NOW + 5 * DAY) });
    seedLot('lot-a', { expiryDate: ts(NOW + 5 * DAY) });
    const first = await lotService.pickFefoLots(PRODUCT, WAREHOUSE, 15);
    const second = await lotService.pickFefoLots(PRODUCT, WAREHOUSE, 15);
    expect(first.map((p) => p.lotId)).toEqual(['lot-a', 'lot-b']);
    expect(second).toEqual(first);
  });

  it('skips a lot whose AVAILABILITY is zero even when its on-hand is not', async () => {
    // Fully reserved: 10 on hand, 0 available. `pickFefoLots` filters on
    // `availableQuantity > 0`, not on `quantity > 0`.
    seedPolicy(false);
    seedLot('reserved', { quantity: 10, reservedQuantity: 10, availableQuantity: 0 });
    seedLot('free', { expiryDate: ts(NOW + DAY) });
    const picks = await lotService.pickFefoLots(PRODUCT, WAREHOUSE, 1);
    expect(picks.map((p) => p.lotId)).toEqual(['free']);
  });

  it('takes only what it needs from each lot, in expiry order', async () => {
    seedPolicy(false);
    seedLot('early', { expiryDate: ts(NOW + 2 * DAY) });
    seedLot('late', { expiryDate: ts(NOW + 40 * DAY) });
    const picks = await lotService.pickFefoLots(PRODUCT, WAREHOUSE, 12);
    expect(picks.map((p) => [p.lotId, p.take])).toEqual([['early', 10], ['late', 2]]);
  });

  it('refuses a non-positive request before reading anything', async () => {
    seedPolicy(false);
    seedLot('a', { expiryDate: ts(NOW + DAY) });
    await expect(lotService.pickFefoLots(PRODUCT, WAREHOUSE, 0))
      .rejects.toThrow(/must be positive/);
    await expect(lotService.pickFefoLots(PRODUCT, WAREHOUSE, -1))
      .rejects.toThrow(/must be positive/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 5. AVAILABILITY IS DERIVED, AND IS A THREE-TERM SPLIT.
// ─────────────────────────────────────────────────────────────────────────────

describe('every writer recomputes availability from the lot\'s own components', () => {
  it('holds across receive, issue, reserve, release, quarantine and hold-release', async () => {
    seedPolicy(false);
    seedLot('a');

    await lotService.updateLotQuantity('a', 5, 'u', 'u@e');          // in
    expect(lot('a').availableQuantity).toBe(identity('a'));
    await lotService.updateLotQuantity('a', -2, 'u', 'u@e');         // out
    expect(lot('a').availableQuantity).toBe(identity('a'));
    await lotService.reserveLotQuantity('a', 4, 'u', 'u@e');         // reserve
    expect(lot('a').availableQuantity).toBe(identity('a'));
    await lotService.quarantineLot('a', 'QA', 'u', 'u@e', 'failed'); // hold
    expect(lot('a').availableQuantity).toBe(identity('a'));
    await lotService.releaseLotHold('a', 'u', 'u@e');               // release
    expect(lot('a').availableQuantity).toBe(identity('a'));
    await lotService.releaseLotQuantity('a', 4, 'u', 'u@e');         // unreserve
    expect(lot('a')).toMatchObject({ quantity: 13, reservedQuantity: 0, quarantinedQuantity: 0, availableQuantity: 13 });
    expect(lot('a').availableQuantity).toBe(identity('a'));
  });

  it('`receiveLot` recomputes rather than adding to the stored availability', async () => {
    // A held lot must not have its availability inflated by every receipt, and a
    // lot written before the field existed (`undefined`) must not produce NaN.
    seedPolicy(false);
    seedLot('a', { quantity: 10, reservedQuantity: 3, quarantinedQuantity: 2, availableQuantity: 5 });
    const service = new InventoryService();
    await service.receiveLot({ lotNumber: 'LOT-a', productId: PRODUCT, warehouseId: WAREHOUSE, quantity: 5 });
    expect(lot('a')).toMatchObject({ quantity: 15, availableQuantity: 10 });
    expect(lot('a').availableQuantity).toBe(identity('a'));

    seedLot('legacy', { quantity: 10, reservedQuantity: 0, quarantinedQuantity: 0, availableQuantity: undefined });
    await service.receiveLot({ lotNumber: 'LOT-legacy', productId: PRODUCT, warehouseId: WAREHOUSE, quantity: 1 });
    expect(lot('legacy')).toMatchObject({ quantity: 11, availableQuantity: 11 });
  });

  it('`blockedQuantity` is not part of the lot model, and no lot writer introduces it', async () => {
    seedPolicy(false);
    seedLot('a');
    await lotService.quarantineLot('a', 'QA', 'u', 'u@e', 'failed');
    await lotService.releaseLotHold('a', 'u', 'u@e');
    await lotService.updateLotQuantity('a', 1, 'u', 'u@e');
    expect(Object.keys(lot('a'))).not.toContain('blockedQuantity');
    // The aggregate level in the same warehouse does carry it.
    expect(Object.keys(level())).toContain('blockedQuantity');
  });

  it('the out-guard trusts the STORED availability, so a stale row yields a pair the rules would refuse', async () => {
    // `nextLotState` reads `lot.availableQuantity` for the guard but recomputes
    // the value it WRITES from the components. A stale row therefore passes the
    // guard and produces `availableQuantity: -1` with `quantity: 2` — a pair
    // `validStockLotSchema` refuses (`availableQuantity >= 0`). This is the one
    // place the service and the rules disagree today, and it is why the rule is
    // not merely a redundant second opinion.
    seedPolicy(false);
    seedLot('stale', { quantity: 10, reservedQuantity: 3, quarantinedQuantity: 0, availableQuantity: 10 },
      { reservedQuantity: 0, availableQuantity: 10 });
    const service = new InventoryService();
    await service.createLotMovement('stale', 'out', 8, PRODUCT, WAREHOUSE);
    // The pair the service produces is internally consistent but has a NEGATIVE
    // AVAILABILITY with stock still on hand — exactly what
    // `validStockLotSchema`'s `availableQuantity >= 0` clause refuses. So the rule
    // is load-bearing for the availability sign too, not only for the on-hand
    // sign, and a relaxation scoped to `data.quantity < 0` would not reach this.
    expect(lot('stale')).toMatchObject({ quantity: 2, reservedQuantity: 3, availableQuantity: -1 });
    expect(identity('stale')).toBe(-1);
    // The aggregate, whose own availability was never stale, moved to 2 as well.
    expect(level()).toMatchObject({ quantity: 2, availableQuantity: 2 });
    // A fresh row never gets there: the guard reads the same number it recomputes.
    seedLot('fresh', { quantity: 10, reservedQuantity: 3, quarantinedQuantity: 0, availableQuantity: 7 });
    await expect(service.createLotMovement('fresh', 'out', 8, PRODUCT, WAREHOUSE))
      .rejects.toThrow(/Insufficient available quantity/);
    expect(lot('fresh').quantity).toBe(10);
  });

  it('an adjustment is signed, and a negative adjustment is still refused below zero', async () => {
    seedPolicy(true);
    seedLot('a');
    const service = new InventoryService();
    await service.createLotMovement('a', 'adjustment', 4, PRODUCT, WAREHOUSE);
    expect(lot('a')).toMatchObject({ quantity: 14, availableQuantity: 14 });
    // `adjustment` is the one movement type whose sign IS the information, and
    // `nextLotState` refuses the result regardless of the policy.
    await expect(service.createLotMovement('a', 'adjustment', -30, PRODUCT, WAREHOUSE))
      .rejects.toThrow(/Insufficient (available quantity|quantity)/);
    expect(lot('a').quantity).toBe(14);
  });
});
