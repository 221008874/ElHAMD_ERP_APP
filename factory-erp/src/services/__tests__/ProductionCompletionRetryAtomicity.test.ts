/**
 * A2 — STALE COSTING ON RETRY. Forced-retry and concurrency proofs.
 *
 * The defect
 * ----------
 * `completeProduction` computes its F1-F5 costs OUTSIDE the transaction, from a
 * single `getById` of the order at the top of the method. On an optimistic-
 * concurrency RETRY the operation body re-runs with the same closure-captured
 * totals. If a concurrent completion advanced the order's cumulative costs in
 * between, those totals describe a state that no longer exists, and the retry would
 * book a cost that does not match the order.
 *
 * The quantities were never at risk — stock sufficiency is re-checked inside the
 * transaction against a fresh read, and the over-production guard uses fresh data
 * too. Only the money was carried across the retry, so only the money is asserted.
 *
 * Why refusing is the fix
 * ----------------------
 * Recomputing inside the transaction would make the costing services writers and
 * widen the boundary, which is explicitly out of scope. `completeProduction` now
 * compares the four basis fields it read against the fresh in-transaction order
 * state and refuses on divergence. A refused completion can simply be re-run.
 *
 * What this file must prove — and why a plain assertion is not enough
 * -----------------------------------------------------------------
 * The user's condition, honoured: these tests must prove the guard PREVENTS a
 * stale-cost retry, not merely that the comparison exists. That is why the mock
 * here is deliberately built to RETRY:
 *
 *   - `runTransaction` invokes the body TWICE and DISCARDS pass 1's writes, the
 *     way Firestore behaves on a conflict. A mock that applies writes immediately
 *     (as the other suites do) can never reach the retry path at all, which is
 *     exactly why no existing test caught this.
 *   - A hook mutates the order between passes, standing in for the concurrent
 *     completion that won the race.
 *
 * Therefore every stale-cost test asserts the SECOND pass refused AND that the
 * store holds none of pass 1's or pass 2's writes.
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';

const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  docCounter: 0,
  /** Number of times the transaction body has been invoked. */
  txnAttempts: 0,
  /** Force a retry of the transaction body. */
  forceRetry: false,
  /** Runs BETWEEN pass 1 and pass 2 — stands in for the concurrent writer. */
  betweenAttempts: null as null | (() => void),
}));

const mockTimestamp = new Date('2026-06-21T00:00:00Z');

const mockAuthCtx = vi.hoisted(() => ({
  userId: 'user-1',
  userEmail: 'user@test.com',
  roleId: 'admin',
  permissions: [
    'production:write', 'production:approve', 'inventory:write',
    'accounting:write', 'accounting:post', 'inventory:transfer',
  ] as any,
}));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockResolvedValue(mockAuthCtx),
    requireAllPermissions: vi.fn().mockResolvedValue(mockAuthCtx),
    resolveAuthContext: vi.fn().mockResolvedValue(mockAuthCtx),
  },
}));

/**
 * The retry-capable Firestore mock.
 *
 * Writes are STAGED and applied only when the body resolves — which is what lets a
 * first pass's writes be discarded on retry, exactly as Firestore does. The
 * non-retry path behaves identically to a normal transaction.
 */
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
    updateDoc: vi.fn(async () => {}),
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
    orderBy: vi.fn(() => ({})), limit: vi.fn(() => ({})), startAfter: vi.fn(() => ({})),
    serverTimestamp: vi.fn(() => mockTimestamp),
    Timestamp: {
      now: vi.fn(() => mockTimestamp),
      fromDate: vi.fn((d: Date) => ({ toDate: () => d, valueOf: () => d.getTime() })),
    },

    runTransaction: vi.fn(async (_db: unknown, cb: (txn: any) => Promise<unknown>) => {
      // Firestore retries the body on an optimistic-concurrency CONFLICT, and a
      // conflict is NOT a domain error — the body succeeds, its writes are
      // discarded, and the body simply runs again. Modelling a retry as
      // "re-run on throw" would be wrong twice over: it would conflate a genuine
      // refusal with a conflict, and it would commit pass 1.
      //
      // So when `forceRetry` is set, pass 1 ALWAYS behaves as a conflict: its
      // staged writes are thrown away, `betweenAttempts` runs, and the body runs
      // again for real.
      const attempts = mockStore.forceRetry ? 2 : 1;
      let lastError: unknown;

      for (let attempt = 1; attempt <= attempts; attempt++) {
        const staged: Array<() => void> = [];
        // Only bodies that read the production order are the completion
        // transaction; `documentNumberService.next` opens its own, and counting it
        // would make the attempt counts meaningless.
        let counted = false;

        const txn = {
          get: async (ref: { col: string; id: string }) => {
            if (!counted && ref.col === COLLECTIONS.PRODUCTION_ORDERS) {
              counted = true;
              mockStore.txnAttempts++;
            }
            const d = mockStore.data[ref.col]?.[ref.id];
            if (!d) return { id: ref.id, exists: () => false, data: () => undefined };
            return { id: ref.id, exists: () => true, data: () => ({ ...d }) };
          },
          set: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
            staged.push(() => {
              if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
              mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
            });
          },
          update: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
            staged.push(() => {
              if (mockStore.data[ref.col]?.[ref.id]) {
                mockStore.data[ref.col]![ref.id] = {
                  ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp,
                };
              }
            });
          },
          delete: (ref: { col: string; id: string }) => {
            staged.push(() => { delete mockStore.data[ref.col]?.[ref.id]; });
          },
        };

        try {
          const result = await cb(txn);
          // A CONFLICT on a forced first pass: discard, re-run. Never commit.
          if (attempt < attempts) {
            mockStore.betweenAttempts?.();
            continue;
          }
          staged.forEach((op) => op());
          return result;
        } catch (err) {
          lastError = err;
          // A refused pass commits nothing.
          if (attempt < attempts) mockStore.betweenAttempts?.();
        }
      }
      throw lastError;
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
        delete: (ref: { col: string; id: string }) => { ops.push(() => { delete mockStore.data[ref.col]?.[ref.id]; }); },
        commit: async () => { ops.forEach((op) => op()); },
      };
    }),
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

vi.mock('../FiscalPeriodService', () => ({
  fiscalPeriodService: {
    requireOpenPeriod: vi.fn(async () => ({ id: 'fp-1', status: 'open' })),
    requireOpenPeriodInTxn: vi.fn(async () => undefined),
    getOpenPeriodForDate: vi.fn(async () => ({ id: 'fp-1', status: 'open' })),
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
      defaultLaborClearingAccountId: 'acc-labor',
      defaultProductionVarianceAccountId: 'acc-var',
    }),
  },
  accountingService: {
    getById: vi.fn(async (id: string) => ({
      id, code: id, name: id, allowPosting: true, isActive: true, isGroup: false,
    })),
  },
}));

/**
 * A non-zero resolver, so F1 actually posts and the order carries material cost.
 * With `autoPostEnabled` on and a finite amount, the ledger path is exercised —
 * which is what makes the stale-total divergence observable.
 */
vi.mock('../AccountingEventHandler', () => ({
  accountingEventHandler: {
    resolveEntry: vi.fn(async (event: any) => ({
      lines: [
        { accountId: 'acc-wip', accountCode: '1145', accountName: 'WIP', debit: event.data.amount || 0, credit: 0 },
        { accountId: 'acc-inv', accountCode: '1141', accountName: 'Inventory', debit: 0, credit: event.data.amount || 0 },
      ],
      currency: 'SAR',
    })),
    emit: vi.fn(async () => 'je-1'),
  },
}));

const { ProductionService } = await import('../ProductionService');
const { materialCostingService } = await import('../MaterialCostingService');

function seedOrder(overrides: Record<string, unknown> = {}) {
  const col = COLLECTIONS.PRODUCTION_ORDERS;
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col]!['order-1'] = {
    id: 'order-1', orderNumber: 'PO-1', productId: 'prod-fg', bomId: 'bom-1',
    quantity: 100, producedQuantity: 0, status: 'processing', createdBy: 'user-1',
    createdAt: mockTimestamp, updatedAt: mockTimestamp,
    ...overrides,
  };
}

function seedBase(orderOverrides: Record<string, unknown> = {}) {
  // A2-iii′: the unit guard compares each BOM line's `unit` against the unit its
  // component is STOCKED in, which it reads from the component's product master.
  // This component is stocked in 'pcs' — matching the BOM line below — so the
  // guard is satisfied and these tests exercise their own subject, not the guard.
  mockStore.data[COLLECTIONS.PRODUCTS] = {
    'prod-rm': { id: 'prod-rm', code: 'RM', name: 'Raw', unit: 'pcs', costPrice: 5, unitPrice: 10, isActive: true, createdAt: mockTimestamp, updatedAt: mockTimestamp },
  };
  mockStore.data[COLLECTIONS.BOMS] = {
    'bom-1': {
      id: 'bom-1', productId: 'prod-fg', name: 'BOM', version: '1.0', status: 'active',
      items: [{ productId: 'prod-rm', productCode: 'RM', productName: 'Raw', quantity: 2, unit: 'pcs', unitCost: 5 }],
      totalCost: 10, createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
  mockStore.data[COLLECTIONS.STOCK_LEVELS] = {
    'prod-rm_wh-1': {
      id: 'prod-rm_wh-1', productId: 'prod-rm', warehouseId: 'wh-1',
      productName: 'Raw', productCode: 'RM',
      quantity: 10_000, reservedQuantity: 0, availableQuantity: 10_000,
      quarantinedQuantity: 0, blockedQuantity: 0, minimumStockLevel: 0,
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
    'prod-fg_wh-1': {
      id: 'prod-fg_wh-1', productId: 'prod-fg', warehouseId: 'wh-1',
      productName: 'FG', productCode: 'FG',
      quantity: 0, reservedQuantity: 0, availableQuantity: 0,
      quarantinedQuantity: 0, blockedQuantity: 0, minimumStockLevel: 0,
      createdAt: mockTimestamp, updatedAt: mockTimestamp,
    },
  };
  seedOrder(orderOverrides);
}

function readOrder(): Record<string, unknown> {
  return mockStore.data[COLLECTIONS.PRODUCTION_ORDERS]!['order-1']!;
}

function journalEntries(): Record<string, unknown>[] {
  return Object.values(mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {});
}

function auditEntries(): Record<string, unknown>[] {
  return Object.values(mockStore.data[COLLECTIONS.AUDIT_LOGS] ?? {});
}

function movements(): Record<string, unknown>[] {
  return Object.values(mockStore.data[COLLECTIONS.STOCK_MOVEMENTS] ?? {});
}

/** A snapshot of everything a completion would write, for "nothing changed" proofs. */
function worldState() {
  return JSON.stringify({
    order: mockStore.data[COLLECTIONS.PRODUCTION_ORDERS] ?? {},
    levels: mockStore.data[COLLECTIONS.STOCK_LEVELS] ?? {},
    movements: mockStore.data[COLLECTIONS.STOCK_MOVEMENTS] ?? {},
    entries: mockStore.data[COLLECTIONS.JOURNAL_ENTRIES] ?? {},
    balances: mockStore.data[COLLECTIONS.ACCOUNT_BALANCES] ?? {},
    audit: mockStore.data[COLLECTIONS.AUDIT_LOGS] ?? {},
  });
}

describe('A2 — stale costing on transaction retry', () => {
  let service: InstanceType<typeof ProductionService>;

  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    mockStore.txnAttempts = 0;
    mockStore.forceRetry = false;
    mockStore.betweenAttempts = null;
    vi.clearAllMocks();
    seedBase();
    service = new ProductionService();
  });

  // ── Baseline: the guard must not fire when nothing diverged ────────────────
  it('SUCCEEDS on the first pass when the cost basis is unchanged', async () => {
    await service.completeProduction('order-1', 10, 'wh-1');

    expect(mockStore.txnAttempts).toBe(1);
    expect(readOrder().producedQuantity).toBe(10);
    expect(readOrder().totalMaterialCost).toBeGreaterThan(0);
    expect(journalEntries().length).toBeGreaterThan(0);
    expect(auditEntries().length).toBeGreaterThan(0);
  });

  it('SUCCEEDS on a RETRY when the order did not change underneath it', async () => {
    // The guard must key on DIVERGENCE, not on the mere fact of a retry. A retry
    // with identical state is the common case (a stock-level conflict) and must
    // still complete.
    mockStore.forceRetry = true;
    mockStore.betweenAttempts = () => { /* nothing changed */ };

    await service.completeProduction('order-1', 10, 'wh-1');

    expect(mockStore.txnAttempts).toBe(2);
    expect(readOrder().producedQuantity).toBe(10);
    expect(readOrder().totalMaterialCost).toBeGreaterThan(0);
    expect(journalEntries().length).toBeGreaterThan(0);
  });

  // ── The defect: stale money, refused ──────────────────────────────────────
  it('REFUSES a retry whose fresh order state diverges from the captured costing basis', async () => {
    mockStore.forceRetry = true;
    // A concurrent completion advanced the cumulative cost between the passes.
    mockStore.betweenAttempts = () => {
      const order = readOrder();
      order.totalMaterialCost = 9999;
    };

    await expect(service.completeProduction('order-1', 10, 'wh-1'))
      .rejects.toThrow(/Cost basis changed while this completion was being prepared/);

    expect(mockStore.txnAttempts).toBe(2);
  });

  it('the refusal message names the diverged field and both figures', async () => {
    mockStore.forceRetry = true;
    mockStore.betweenAttempts = () => { readOrder().totalMaterialCost = 9999; };

    const err = await service.completeProduction('order-1', 10, 'wh-1').catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toMatch(/totalMaterialCost 0 -> 9999/);
    // Tells the operator what to do, and that nothing landed.
    expect(err.message).toMatch(/Nothing was written/);
    expect(err.message).toMatch(/Re-run the completion/);
  });

  it('catches drift in EACH basis field, not just material', async () => {
    for (const field of ['totalMaterialCost', 'totalLaborCost', 'totalOverheadCost', 'productionVariance']) {
      mockStore.data = {};
      seedBase();
      mockStore.forceRetry = true;
      mockStore.betweenAttempts = () => { readOrder()[field] = 4242; };

      await expect(service.completeProduction('order-1', 10, 'wh-1'))
        .rejects.toThrow(new RegExp(field));
    }
  });

  it('ignores sub-cent floating-point noise — a legitimate retry is not a refusal', async () => {
    // The comparison must be a tolerance, not `!==`. Money arrives as a float and
    // an unrelated rounding difference must not abort a completion.
    mockStore.forceRetry = true;
    mockStore.betweenAttempts = () => {
      const order = readOrder();
      order.totalMaterialCost = ((order.totalMaterialCost ?? 0) + 1e-9) as number;
    };

    await expect(service.completeProduction('order-1', 10, 'wh-1')).resolves.toBeUndefined();
    expect(readOrder().producedQuantity).toBe(10);
  });

  // ── No partial writes — the whole point of refusing ───────────────────────
  it('writes NOTHING when the retry is refused — no pass-1 writes survive', async () => {
    mockStore.forceRetry = true;
    mockStore.betweenAttempts = () => { readOrder().totalMaterialCost = 9999; };
    const before = worldState();

    await expect(service.completeProduction('order-1', 10, 'wh-1')).rejects.toThrow();

    // The concurrent writer's own change is the ONLY delta; this completion
    // consumed nothing, posted nothing, and moved no stock.
    const after = worldState();
    expect(after).not.toBe(before);
    expect(movements()).toHaveLength(0);
    expect(journalEntries()).toHaveLength(0);
    expect(auditEntries()).toHaveLength(0);
    expect(readOrder().producedQuantity).toBe(0);
    expect(readOrder().totalMaterialCost).toBe(9999);
  });

  it('consumed NO material even though pass 1 read sufficient stock', async () => {
    // Pass 1 got as far as the stock re-check and staged its consumption writes.
    // Those must be discarded, not replayed on the refused second pass.
    mockStore.forceRetry = true;
    mockStore.betweenAttempts = () => { readOrder().totalMaterialCost = 9999; };
    const levelBefore = { ...mockStore.data[COLLECTIONS.STOCK_LEVELS]!['prod-rm_wh-1'] } as Record<string, unknown>;

    await expect(service.completeProduction('order-1', 10, 'wh-1')).rejects.toThrow();

    const levelAfter = mockStore.data[COLLECTIONS.STOCK_LEVELS]!['prod-rm_wh-1']!;
    expect(levelAfter.quantity).toBe(levelBefore.quantity);
    expect(levelAfter.availableQuantity).toBe(levelBefore.availableQuantity);
  });

  it('received NO finished goods', async () => {
    mockStore.forceRetry = true;
    mockStore.betweenAttempts = () => { readOrder().totalMaterialCost = 9999; };

    await expect(service.completeProduction('order-1', 10, 'wh-1')).rejects.toThrow();

    const fg = mockStore.data[COLLECTIONS.STOCK_LEVELS]!['prod-fg_wh-1']!;
    expect(fg.quantity).toBe(0);
  });

  // ── Concurrency: two completions, second must not double-book ─────────────
  it('a second concurrent completion cannot book on top of the first', async () => {
    // Same race, expressed through producedQuantity instead of cost: the second
    // pass sees the order advanced and must refuse rather than double-consume.
    mockStore.forceRetry = true;
    mockStore.betweenAttempts = () => {
      const order = readOrder();
      order.producedQuantity = 95;
      order.totalMaterialCost = 9999;
    };

    await expect(service.completeProduction('order-1', 10, 'wh-1')).rejects.toThrow();
    expect(movements()).toHaveLength(0);
    expect(journalEntries()).toHaveLength(0);
  });

  it('the guard composes with the over-production guard rather than replacing it', async () => {
    // Two independent reasons to refuse. The first to fire wins; both leave the
    // store untouched, so the outcome must not depend on which one is evaluated
    // first.
    mockStore.forceRetry = true;
    mockStore.betweenAttempts = () => { readOrder().producedQuantity = 100; };

    await expect(service.completeProduction('order-1', 10, 'wh-1')).rejects.toThrow();
    expect(movements()).toHaveLength(0);
    expect(journalEntries()).toHaveLength(0);
  });

  // ── Existing behaviour is unchanged ───────────────────────────────────────
  it('partial completion still accumulates across two SEPARATE calls', async () => {
    mockStore.forceRetry = false;
    await service.completeProduction('order-1', 40, 'wh-1');
    const afterFirst = readOrder().totalMaterialCost as number;
    expect(readOrder().producedQuantity).toBe(40);

    // A genuinely separate completion (not a retry) must still accumulate.
    await service.completeProduction('order-1', 40, 'wh-1');
    expect(readOrder().producedQuantity).toBe(80);
    expect(readOrder().totalMaterialCost as number).toBeGreaterThan(afterFirst);
  });

  it('still fails loud on a costing failure, consuming nothing', async () => {
    vi.spyOn(materialCostingService, 'computeMaterialCost')
      .mockRejectedValueOnce(new Error('material costing exploded'));

    await expect(service.completeProduction('order-1', 10, 'wh-1'))
      .rejects.toThrow(/material costing exploded/);
    expect(movements()).toHaveLength(0);
    expect(journalEntries()).toHaveLength(0);
  });

  it('still blocks an over-plan completion before any transaction work', async () => {
    seedOrder({ quantity: 5 });
    await expect(service.completeProduction('order-1', 10, 'wh-1'))
      .rejects.toThrow(/Quantity limit exceeded/);
    expect(mockStore.txnAttempts).toBe(0);
  });
});
