/**
 * REGRESSION for F4-02 — manual stock-movement sign normalisation.
 *
 * Before the fix, InventoryService.createMovement passed the caller's raw
 * `quantity` through as the stock delta. A caller that sent the natural positive
 * quantity together with movementType 'out' therefore INCREASED stock, and the
 * insufficient-stock / negative-quantity guards in ensureAndUpdateStock were
 * unreachable from this path (they only trigger for delta < 0).
 *
 * Reproduced in the audit as: start 100, ten 'out' movements of 1 -> 110.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const authState = vi.hoisted(() => ({ userId: 'user-1', email: 'u@x.test' }));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn(async () => authState),
    resolveAuthContext: vi.fn(async () => authState),
  },
}));

// --- minimal in-memory Firestore + transaction harness -------------------
interface Doc { id: string; data: Record<string, unknown> }
const db = vi.hoisted(() => ({ docs: new Map<string, Doc>() }));

vi.mock('firebase/firestore', () => ({
  doc: (ref: { path: string }) => ({ path: ref.path, id: ref.path.split('/').pop() ?? '' }),
  serverTimestamp: () => ({ __ts: true }),
  where: () => ({ __w: true }),
}));

vi.mock('../TransactionContext', () => ({
  runBusinessTransaction: vi.fn(async ({ operation }: { operation: (ctx: unknown) => Promise<unknown> }) => {
    // Real Firestore transactions retry on contention; emulate a single
    // attempt with read-before-write visibility so the assertions below are
    // about the sign, not about retry semantics.
    const staged = new Map<string, Doc>();
    const snapshot = (path: string) => {
      const stagedDoc = staged.get(path);
      if (stagedDoc) return stagedDoc;
      const base = db.docs.get(path);
      return base ?? null;
    };
    const ctx = {
      docRef: (col: string, id: string) => ({ path: `${col}/${id}` }),
      collectionRef: (col: string) => ({ path: col, __col: col }),
      get: async (ref: { path: string }) => {
        const d = snapshot(ref.path);
        return { id: ref.path.split('/').pop(), exists: Boolean(d), data: () => d?.data };
      },
      set: (ref: { path: string }, data: Record<string, unknown>) => {
        staged.set(ref.path, { id: ref.path.split('/').pop() ?? '', data: { ...data } });
      },
      update: (ref: { path: string }, data: Record<string, unknown>) => {
        const cur = snapshot(ref.path);
        staged.set(ref.path, { id: ref.path.split('/').pop() ?? '', data: { ...(cur?.data ?? {}), ...data } });
      },
      delete: (ref: { path: string }) => { staged.delete(ref.path); },
      doc: (c: { path: string }) => ({ path: `${c.path}/auto-${staged.size}-${db.docs.size}` }),
    };
    const result = await operation(ctx);
    for (const [path, d] of staged) db.docs.set(path, d);
    return result;
  }),
  runBusinessBatch: vi.fn(),
}));

vi.mock('../SettingsService', () => ({
  settingsService: { getGeneralSettings: vi.fn(async () => ({ allowNegativeStock: false })) },
}));

vi.mock('../BaseService', () => ({
  BaseService: class {
    constructor(public collection: string) {}
    async getById(id: string) {
      const d = db.docs.get(`${this.collection}/${id}`);
      return d ? { id, ...d.data } : null;
    }
    async query() { return []; }
  },
}));

vi.mock('../DocumentNumberService', () => ({ documentNumberService: { next: vi.fn(async () => 'X-1') } }));
vi.mock('../NotificationFanout', () => ({ notifyUsers: vi.fn(async () => undefined) }));
vi.mock('../LotService', () => ({ LotService: {} }));
vi.mock('../SerialNumberService', () => ({ serialNumberService: {} }));

const PRODUCT = 'P-1';
const WH = 'W-1';
const LEVEL = `stock_levels/${PRODUCT}_${WH}`;

function seedLevel(quantity: number, extra: Record<string, unknown> = {}) {
  db.docs.set(LEVEL, {
    id: `${PRODUCT}_${WH}`,
    data: {
      productId: PRODUCT, warehouseId: WH, quantity,
      reservedQuantity: 0, quarantinedQuantity: 0, blockedQuantity: 0,
      minimumStockLevel: 0, availableQuantity: quantity, ...extra,
    },
  });
}
const level = () => db.docs.get(LEVEL)!.data as { quantity: number; availableQuantity: number };

beforeEach(() => { db.docs.clear(); vi.clearAllMocks(); });

describe('F4-02 regression: createMovement derives the sign from the movement type', () => {
  it("'out' with a POSITIVE quantity decreases stock (was: increased it)", async () => {
    seedLevel(100);
    const { inventoryService } = await import('../InventoryService');
    await inventoryService.createMovement({
      productId: PRODUCT, warehouseId: WH, movementType: 'out', quantity: 1,
      referenceType: 'audit', referenceId: 'R1', notes: '',
    } as never);
    expect(level().quantity).toBe(99);
    expect(level().availableQuantity).toBe(99);
  });

  it('records the SAME sign on the movement document that it applied to the stock level', async () => {
    // The delta is derived from the movement type, so the persisted ledger row
    // must carry that derived sign. It used to carry the caller's raw sign, which
    // let `stock_movements` contradict the `stock_levels` balance it produced: an
    // 'out' sent as `quantity: 5` moved stock by -5 but was recorded as +5.
    //
    // `createMovement` persists `ctx.set(ref, docData)` and returns
    // `{ id: ref.id, ...docData }` from the SAME object, so the returned value is
    // a faithful proxy for what was written.
    seedLevel(100);
    const { inventoryService } = await import('../InventoryService');

    const out = await inventoryService.createMovement({
      productId: PRODUCT, warehouseId: WH, movementType: 'out', quantity: 5,
      referenceType: 'audit', referenceId: 'R-sign-out', notes: '',
    } as never);
    expect(level().quantity).toBe(95);
    // Caller sent +5, stock moved -5: the row must say -5.
    expect(out.quantity).toBe(-5);

    const inn = await inventoryService.createMovement({
      productId: PRODUCT, warehouseId: WH, movementType: 'in', quantity: -7,
      referenceType: 'audit', referenceId: 'R-sign-in', notes: '',
    } as never);
    expect(level().quantity).toBe(102);
    expect(inn.quantity).toBe(7);

    // Ledger total must reconcile with the balance change: -5 then +7 == 100 -> 102.
    expect(level().quantity - 100).toBe(out.quantity + inn.quantity);
  });

  it("'out' with a NEGATIVE quantity (what the UI sends) still decreases stock exactly once", async () => {
    seedLevel(100);
    const { inventoryService } = await import('../InventoryService');
    await inventoryService.createMovement({
      productId: PRODUCT, warehouseId: WH, movementType: 'out', quantity: -1,
      referenceType: 'audit', referenceId: 'R2', notes: '',
    } as never);
    // Must NOT become 102 (double negative) and must not stay 100.
    expect(level().quantity).toBe(99);
  });

  it("'in' always increases stock by |q| regardless of the sign the caller sent", async () => {
    seedLevel(100);
    const { inventoryService } = await import('../InventoryService');
    await inventoryService.createMovement({
      productId: PRODUCT, warehouseId: WH, movementType: 'in', quantity: 5,
      referenceType: 'audit', referenceId: 'R3', notes: '',
    } as never);
    expect(level().quantity).toBe(105);
    // A negative 'in' is normalised by the movement type, not by its sign:
    // 'in' means increase, so the magnitude is added.
    await inventoryService.createMovement({
      productId: PRODUCT, warehouseId: WH, movementType: 'in', quantity: -5,
      referenceType: 'audit', referenceId: 'R4', notes: '',
    } as never);
    expect(level().quantity).toBe(110);
  });

  it('ten sequential out movements of 1 take 100 -> 90 (the audit scenario, sequential)', async () => {
    seedLevel(100);
    const { inventoryService } = await import('../InventoryService');
    for (let i = 0; i < 10; i++) {
      await inventoryService.createMovement({
        productId: PRODUCT, warehouseId: WH, movementType: 'out', quantity: 1,
        referenceType: 'audit', referenceId: `S-${i}`, notes: '',
      } as never);
    }
    expect(level().quantity).toBe(90);
  });

  it("the insufficient-stock guard is now REACHABLE for 'out' (it was dead code)", async () => {
    seedLevel(3);
    const { inventoryService } = await import('../InventoryService');
    await expect(inventoryService.createMovement({
      productId: PRODUCT, warehouseId: WH, movementType: 'out', quantity: 10,
      referenceType: 'audit', referenceId: 'R5', notes: '',
    } as never)).rejects.toThrow(/Insufficient unreserved stock/i);
    // and nothing was written
    expect(level().quantity).toBe(3);
  });

  it('stock can be drawn down to exactly zero but never below it', async () => {
    seedLevel(5);
    const { inventoryService } = await import('../InventoryService');
    for (let i = 0; i < 4; i++) {
      await inventoryService.createMovement({
        productId: PRODUCT, warehouseId: WH, movementType: 'out', quantity: 1,
        referenceType: 'audit', referenceId: `N-${i}`, notes: '',
      } as never);
    }
    expect(level().quantity).toBe(1);
    // consuming the LAST unit is legitimate
    await inventoryService.createMovement({
      productId: PRODUCT, warehouseId: WH, movementType: 'out', quantity: 1,
      referenceType: 'audit', referenceId: 'N-last', notes: '',
    } as never);
    expect(level().quantity).toBe(0);
    // one more must be refused, and must not go negative
    await expect(inventoryService.createMovement({
      productId: PRODUCT, warehouseId: WH, movementType: 'out', quantity: 1,
      referenceType: 'audit', referenceId: 'N-over', notes: '',
    } as never)).rejects.toBeTruthy();
    expect(level().quantity).toBe(0);
  });

  it('the availability identity still holds after out movements', async () => {
    seedLevel(50, { reservedQuantity: 10, quarantinedQuantity: 5, blockedQuantity: 5 });
    const { inventoryService } = await import('../InventoryService');
    await inventoryService.createMovement({
      productId: PRODUCT, warehouseId: WH, movementType: 'out', quantity: 20,
      referenceType: 'audit', referenceId: 'R6', notes: '',
    } as never);
    const l = level() as unknown as { quantity: number; availableQuantity: number; reservedQuantity: number; quarantinedQuantity: number; blockedQuantity: number };
    expect(l.quantity).toBe(30);
    expect(l.availableQuantity).toBe(30 - 10 - 5 - 5);
  });
});

/**
 * REGRESSION for the audit's P0-1 — the LEDGER-ONLY movement writer.
 *
 * `InventoryService.createMovement` (covered above) derives its sign, but the
 * ~13 production callers that only record ledger activity go through
 * `InventoryTransactionService.createMovement`, which persisted the caller's raw
 * `quantity` verbatim. Every one of them passes the natural positive magnitude
 * alongside movementType 'out':
 *
 *   SalesService:1901        delivery            'out', +qty
 *   ProcurementService:2139  purchase return     'out', +qty
 *   ProductionService:793    production issue    'out', +requiredQty
 *   InventoryService:1995    FEFO consumption    'out', +pick.take
 *   InventoryService:1742    lot consume         'out', +abs(quantity)
 *   InventoryService:700     transfer source     'transfer_out', +qty
 *
 * so `stock_movements.quantity` stored +5 for rows that moved stock by -5, and
 * both movement readers render a positive quantity green — a green "+5" under a
 * "صادر" (outbound) label. The ledger no longer reconciled to the balance.
 */
describe('P0-01 regression: the ledger writer derives the sign from the movement type', () => {
  /** Capture what `ctx.set` was handed, without needing a real transaction. */
  function captureCtx() {
    const written: Record<string, unknown>[] = [];
    const ctx = {
      userId: 'user-1',
      collectionRef: (col: string) => ({ path: col }),
      set: (_ref: unknown, data: Record<string, unknown>) => { written.push(data); },
    };
    return { ctx, written };
  }

  const move = (movementType: string, quantity: number) => ({
    productId: PRODUCT, warehouseId: WH, movementType,
    quantity, referenceType: 'delivery', referenceId: 'D-1', notes: '',
  });

  it("persists 'out' as NEGATIVE even when the caller sends the natural positive magnitude", async () => {
    const { InventoryTransactionService } = await import('../InventoryTransactionService');
    const { ctx, written } = captureCtx();
    InventoryTransactionService.createMovement(ctx as never, move('out', 5) as never);
    expect(written[0]!.quantity).toBe(-5);
  });

  it("persists 'transfer_out' as NEGATIVE — it moves stock out of the source warehouse too", async () => {
    const { InventoryTransactionService } = await import('../InventoryTransactionService');
    const { ctx, written } = captureCtx();
    InventoryTransactionService.createMovement(ctx as never, move('transfer_out', 12) as never);
    expect(written[0]!.quantity).toBe(-12);
  });

  it("persists 'in' and 'transfer_in' as POSITIVE", async () => {
    const { InventoryTransactionService } = await import('../InventoryTransactionService');
    const inCtx = captureCtx();
    InventoryTransactionService.createMovement(inCtx.ctx as never, move('in', 5) as never);
    expect(inCtx.written[0]!.quantity).toBe(5);

    const transferCtx = captureCtx();
    InventoryTransactionService.createMovement(transferCtx.ctx as never, move('transfer_in', 12) as never);
    expect(transferCtx.written[0]!.quantity).toBe(12);
  });

  it("normalises an already-negative 'in' to positive, so the type always wins", async () => {
    const { InventoryTransactionService } = await import('../InventoryTransactionService');
    const { ctx, written } = captureCtx();
    InventoryTransactionService.createMovement(ctx as never, move('in', -7) as never);
    expect(written[0]!.quantity).toBe(7);
  });

  it("preserves the caller's sign on 'adjustment' — there the sign IS the correction direction", async () => {
    const { InventoryTransactionService } = await import('../InventoryTransactionService');
    // A stocktake variance found MORE stock, and a write-off that removed some.
    const up = captureCtx();
    InventoryTransactionService.createMovement(up.ctx as never, move('adjustment', 4) as never);
    expect(up.written[0]!.quantity).toBe(4);

    const down = captureCtx();
    InventoryTransactionService.createMovement(down.ctx as never, move('adjustment', -9) as never);
    expect(down.written[0]!.quantity).toBe(-9);
  });

  it('a transfer pairs to zero across the two ledgers, which is the reconciliation property', async () => {
    const { InventoryTransactionService } = await import('../InventoryTransactionService');
    const { ctx, written } = captureCtx();
    InventoryTransactionService.createMovement(ctx as never, move('transfer_out', 30) as never);
    InventoryTransactionService.createMovement(ctx as never, move('transfer_in', 30) as never);
    // Source -30, destination +30 => the movement ledger nets to the same
    // total on-hand the stock levels now hold.
    expect(written[0]!.quantity + (written[1]!.quantity as number)).toBe(0);
  });

  it('the static derivation is the SAME one the manual path uses (single source of truth)', async () => {
    const { InventoryTransactionService } = await import('../InventoryTransactionService');
    const { inventoryService } = await import('../InventoryService');
    seedLevel(100);
    const manual = await inventoryService.createMovement({
      productId: PRODUCT, warehouseId: WH, movementType: 'out', quantity: 5,
      referenceType: 'audit', referenceId: 'SSOT', notes: '',
    } as never);
    const { ctx, written } = captureCtx();
    InventoryTransactionService.createMovement(ctx as never, move('out', 5) as never);
    expect(written[0]!.quantity).toBe(manual.quantity);
    expect(level().quantity).toBe(95);
  });
});
