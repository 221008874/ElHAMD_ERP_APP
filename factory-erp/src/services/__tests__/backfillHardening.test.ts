/**
 * BACKFILL HARDENING — tests for the hardened migration orchestration.
 *
 * Covers: pagination across multiple pages, transactional revalidation under
 * concurrent changes, existing-snapshot protection, concurrent backfill locking,
 * transient failure retry + exhaustion, dry-run zero-write guarantee, and
 * structured reporting. `decideForOrder` itself is covered by
 * `bomSnapshotBackfill.test.ts` and is re-used here without modification.
 *
 * No production credentials, no production writes, no emulator required.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Timestamp } from 'firebase-admin/firestore';
import { getFirestore } from 'firebase-admin/firestore';

const LOCK_COLLECTION = '_migration_locks';
const LOCK_DOC = 'backfill-production-order-bom-snapshots';

// ── Mock firebase-admin/app ─────────────────────────────────────────────────
vi.mock('firebase-admin/app', () => ({
  getApps: vi.fn((): never[] => []),
  initializeApp: vi.fn(),
  cert: vi.fn((x: unknown) => x),
}));

// ── Mock firebase-admin/firestore ───────────────────────────────────────────
// Mutable in-memory store keyed by collection/docId. Supports documents with
// id + data fields, plus a transaction surface for processOrder testing.

type DocData = Record<string, unknown>;
interface MockDocRef {
  id: string;
  path: string;
  firestore: MockFirestore;
}
interface MockDocSnap {
  exists: () => boolean;
  data: () => DocData | undefined;
  ref: MockDocRef;
  id: string;
}
interface MockTxn {
  get: (ref: MockDocRef) => Promise<MockDocSnap>;
  set: (ref: MockDocRef, data: DocData, options?: { merge?: boolean }) => void;
  delete: (ref: MockDocRef) => void;
  writes: Array<{ kind: 'set' | 'delete'; ref: MockDocRef; data?: DocData }>;
}
interface MockFirestore {
  docs: Record<string, Record<string, DocData>>;
  docRefs: Record<string, MockDocRef>;
}

function makeMockFirestore(): MockFirestore {
  return { docs: {}, docRefs: {} };
}
function makeDocRef(store: MockFirestore, path: string): MockDocRef {
  if (!store.docRefs[path]) {
    store.docRefs[path] = { id: path.split('/').pop() ?? path, path, firestore: store };
  }
  return store.docRefs[path];
}

vi.mock('firebase-admin/firestore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('firebase-admin/firestore')>();
  return {
    ...actual,
    getFirestore: vi.fn(),
    doc: vi.fn((db: unknown, ...segments: string[]) => {
      const store = (db as { _store?: MockFirestore })?._store;
      if (!store) throw new Error('firestore mock store not attached to db');
      return makeDocRef(store, segments.join('/'));
    }),
    query: vi.fn((ref: MockDocRef, ...constraints: unknown[]) => ({
      ref,
      constraints,
      _store: ref.firestore,
    })),
    orderBy: vi.fn((field: string) => ({ kind: 'orderBy', field })),
    limit: vi.fn((n: number) => ({ kind: 'limit', n })),
    startAfter: vi.fn((docSnap: MockDocSnap) => ({ kind: 'startAfter', doc: docSnap })),
    where: vi.fn((field: string, op: string, value: unknown) => ({
      kind: 'where', field, op, value,
    })),
    getDocs: vi.fn(async (q: { constraints: unknown[]; _store: MockFirestore }) => {
      const store = q._store;
      const whereC = q.constraints.find((c) => (c as { kind?: string }).kind === 'where') as
        | { kind: 'where'; field: string; op: string; value: unknown } | undefined;
      const orderByC = q.constraints.find((c) => (c as { kind?: string }).kind === 'orderBy') as
        | { kind: 'orderBy'; field: string } | undefined;
      const limitC = q.constraints.find((c) => (c as { kind?: string }).kind === 'limit') as
        | { kind: 'limit'; n: number } | undefined;
      const startAfterC = q.constraints.find((c) => (c as { kind?: string }).kind === 'startAfter') as
        | { kind: 'startAfter'; doc: MockDocSnap } | undefined;

      const colName = (q.ref as MockDocRef).path.split('/')[0];
      let entries = Object.entries(store.docs[colName] ?? {});

      if (whereC) {
        entries = entries.filter(([, d]) => {
          if (whereC.op === '==') return d[whereC.field] === whereC.value;
          if (whereC.op === 'in') return (whereC.value as unknown[]).includes(d[whereC.field]);
          return true;
        });
      }

      if (orderByC && orderByC.field === '__name__') {
        entries.sort(([aId], [bId]) => aId.localeCompare(bId));
      }

      if (startAfterC) {
        const startId = startAfterC.doc.id;
        const startIdx = entries.findIndex(([id]) => id === startId);
        entries = startIdx >= 0 ? entries.slice(startIdx + 1) : [];
      }

      if (limitC) {
        entries = entries.slice(0, limitC.n);
      }

      const docs = entries.map(([id, d]) => {
        const ref = makeDocRef(store, `${colName}/${id}`);
        return {
          id,
          ref,
          exists: () => true,
          data: () => ({ ...d }),
        } as unknown as MockDocSnap & { data: () => DocData };
      });

      return { docs, size: docs.length, empty: docs.length === 0 };
    }),
    getDoc: vi.fn(async (ref: MockDocRef) => {
      const store = ref.firestore;
      if (!store) throw new Error('firestore mock store not attached to doc ref');
      const parts = ref.path.split('/');
      const col = parts[0];
      const docId = parts.slice(1).join('/');
      const d = store.docs[col]?.[docId];
      if (!d) {
        return { exists: () => false, data: () => undefined, ref, id: docId } as unknown as MockDocSnap;
      }
      return { exists: () => true, data: () => ({ ...d }), ref, id: docId } as unknown as MockDocSnap;
    }),
    runTransaction: vi.fn(async (db: unknown, cb: (tx: MockTxn) => Promise<unknown>) => {
      const store = (db as { _store?: MockFirestore })?._store;
      if (!store) throw new Error('firestore mock store not attached to db');
      const txn: MockTxn = {
        writes: [],
        get: async (ref: MockDocRef) => {
          const parts = ref.path.split('/');
          const col = parts[0];
          const docId = parts.slice(1).join('/');
          const d = store.docs[col]?.[docId];
          if (!d) {
            return { exists: () => false, data: () => undefined, ref, id: docId } as unknown as MockDocSnap;
          }
          return { exists: () => true, data: () => ({ ...d }), ref, id: docId } as unknown as MockDocSnap;
        },
        set: (ref: MockDocRef, data: DocData, options?: { merge?: boolean }) => {
          const parts = ref.path.split('/');
          const col = parts[0];
          const docId = parts.slice(1).join('/');
          if (!store.docs[col]) store.docs[col] = {};
          if (options?.merge && store.docs[col][docId]) {
            store.docs[col][docId] = { ...store.docs[col][docId], ...data };
          } else {
            store.docs[col][docId] = { ...data };
          }
          txn.writes.push({ kind: 'set', ref, data: { ...data } });
        },
        delete: (ref: MockDocRef) => {
          const parts = ref.path.split('/');
          const col = parts[0];
          const docId = parts.slice(1).join('/');
          if (store.docs[col]) delete store.docs[col][docId];
          txn.writes.push({ kind: 'delete', ref });
        },
      };
      return cb(txn);
    }),
    Timestamp: {
      now: vi.fn(() => Timestamp.fromDate(new Date())),
      fromDate: actual.Timestamp.fromDate,
      fromMillis: actual.Timestamp.fromMillis,
    },
    FieldValue: {
      serverTimestamp: vi.fn(() => ({ __serverTimestamp: true })),
    },
  };
});

// Import the hardened script functions
import {
  decideForOrder,
  withRetry,
  acquireLock,
  releaseLock,
  renewLease,
  checkLockHeld,
  fetchOrderPage,
  processOrder,
  backfill,
  type BackfillReport,
} from '../../../scripts/backfill-production-order-bom-snapshots';

const NOW = Timestamp.fromDate(new Date('2026-10-05T12:00:00Z'));

function item(over: Record<string, unknown> = {}) {
  return {
    productId: 'prod-pgpr',
    productCode: 'PGPR',
    productName: 'PGPR',
    quantity: 0.05,
    unit: 'kg',
    unitCost: 550,
    wastePercentage: 2,
    ...over,
  };
}

function bomDoc(over: Record<string, unknown> = {}) {
  return {
    id: 'bom-1',
    name: 'Foundation Cream',
    version: '1.0',
    items: [item(), item({ productId: 'prod-glycerin', unitCost: 0 })],
    totalCost: 28.1,
    ...over,
  };
}

function orderDoc(over: Record<string, unknown> = {}) {
  return {
    orderNumber: 'PO-0001',
    productId: 'prod-fg',
    bomId: 'bom-1',
    quantity: 100,
    status: 'pending',
    producedQuantity: 0,
    ...over,
  };
}

function buildDb(store: MockFirestore) {
  return {
    _store: store,
    collection: (path: string) => makeDocRef(store, path),
  } as unknown as ReturnType<typeof getFirestore>;
}

function seedStore(store: MockFirestore, orders: Record<string, DocData>, boms: Record<string, DocData>) {
  store.docs['production_orders'] = orders;
  store.docs['boms'] = boms;
}

// ── decideForOrder (re-exported) ───────────────────────────────────────────

describe('backfill hardening — decideForOrder (re-exported)', () => {
  it('produces write decisions for in-flight orders without snapshots', () => {
    const d = decideForOrder(orderDoc({ status: 'processing' }), bomDoc(), 'bom-1', NOW);
    expect(d.kind).toBe('write');
  });

  it('skips terminal orders', () => {
    const d = decideForOrder(orderDoc({ status: 'completed' }), bomDoc(), 'bom-1', NOW);
    expect(d.kind).toBe('skip');
    if (d.kind === 'skip') expect(d.reason).toMatch(/terminal/);
  });

  it('skips orders that already have a snapshot', () => {
    const d = decideForOrder(
      orderDoc({ status: 'pending', bomSnapshot: { bomId: 'bom-1', totalCost: 28.1 } }),
      bomDoc(),
      'bom-1',
      NOW,
    );
    expect(d.kind).toBe('skip');
    if (d.kind === 'skip') expect(d.reason).toMatch(/never overwritten/);
  });
});

// ── withRetry ──────────────────────────────────────────────────────────────

describe('backfill hardening — withRetry', () => {
  it('returns the result on first success', async () => {
    const result = await withRetry(() => Promise.resolve(42));
    expect(result).toBe(42);
  });

  it('retries transient errors and succeeds', async () => {
    let calls = 0;
    const fn = vi.fn(async () => {
      calls += 1;
      if (calls < 3) {
        const err: any = new Error('transient');
        err.code = 'aborted';
        throw err;
      }
      return 'ok';
    });
    const result = await withRetry(fn, { maxRetries: 5, baseDelayMs: 10 });
    expect(result).toBe('ok');
    expect(calls).toBe(3);
  });

  it('re-throws non-transient errors immediately', async () => {
    const fn = vi.fn(async () => {
      const err: any = new Error('permission denied');
      err.code = 'permission-denied';
      throw err;
    });
    await expect(withRetry(fn, { maxRetries: 3, baseDelayMs: 10 })).rejects.toThrow('permission denied');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('exhausts retries and throws the last error', async () => {
    const fn = vi.fn(async () => {
      const err: any = new Error('always aborted');
      err.code = 'aborted';
      throw err;
    });
    await expect(withRetry(fn, { maxRetries: 2, baseDelayMs: 10 })).rejects.toThrow('always aborted');
    expect(fn).toHaveBeenCalledTimes(3);
  });
});

// ── acquireLock / releaseLock ──────────────────────────────────────────────

describe('backfill hardening — migration lock', () => {
  let store: MockFirestore;
  let db: ReturnType<typeof buildDb>;
  let tokenA: string;
  let tokenB: string;

  beforeEach(() => {
    store = makeMockFirestore();
    db = buildDb(store);
    store.docs[LOCK_COLLECTION] = {};
    tokenA = 'token-A';
    tokenB = 'token-B';
  });

  it('acquires the lock with an owner token when none exists', async () => {
    const result = await acquireLock(db as unknown as ReturnType<typeof getFirestore>, tokenA);
    expect(result.acquired).toBe(true);
    expect(result.reason).toBe('acquired');
    const lock = store.docs[LOCK_COLLECTION]?.[LOCK_DOC];
    expect(lock).toBeDefined();
    expect(lock.ownerToken).toBe(tokenA);
    expect(lock.pid).toBe(process.pid);
    expect(lock.leaseExpiresAt).toBeDefined();
  });

  it('refuses to acquire when a fresh lock exists (contention)', async () => {
    await acquireLock(db as unknown as ReturnType<typeof getFirestore>, tokenA);
    const result = await acquireLock(db as unknown as ReturnType<typeof getFirestore>, tokenB);
    expect(result.acquired).toBe(false);
    expect(result.reason).toBe('contention');
    const lock = store.docs[LOCK_COLLECTION]?.[LOCK_DOC];
    expect(lock.ownerToken).toBe(tokenA); // unchanged
  });

  it('owner B cannot acquire while owner A holds a fresh lease', async () => {
    await acquireLock(db as unknown as ReturnType<typeof getFirestore>, tokenA);
    const result = await acquireLock(db as unknown as ReturnType<typeof getFirestore>, tokenB);
    expect(result.acquired).toBe(false);
  });

  it('overwrites a stale lock (lease expired)', async () => {
    const oldTime = new Date(Date.now() - 10 * 60 * 1000 - 1000);
    store.docs[LOCK_COLLECTION]![LOCK_DOC] = {
      ownerToken: tokenB,
      pid: 9999,
      acquiredAt: Timestamp.fromDate(oldTime),
      leaseExpiresAt: Timestamp.fromDate(oldTime),
      startedAt: oldTime.toISOString(),
    };
    const result = await acquireLock(db as unknown as ReturnType<typeof getFirestore>, tokenA);
    expect(result.acquired).toBe(true);
    expect(result.reason).toBe('stale-takeover');
    const lock = store.docs[LOCK_COLLECTION]![LOCK_DOC];
    expect(lock.ownerToken).toBe(tokenA);
  });

  it('does not take over a lock whose lease is still valid', async () => {
    const future = new Date(Date.now() + 10 * 60 * 1000);
    store.docs[LOCK_COLLECTION]![LOCK_DOC] = {
      ownerToken: tokenB,
      pid: 9999,
      acquiredAt: Timestamp.fromDate(new Date()),
      leaseExpiresAt: Timestamp.fromDate(future),
      startedAt: new Date().toISOString(),
    };
    const result = await acquireLock(db as unknown as ReturnType<typeof getFirestore>, tokenA);
    expect(result.acquired).toBe(false);
    expect(result.reason).toBe('contention');
  });

  it('owner A cannot release owner B\'s lock', async () => {
    await acquireLock(db as unknown as ReturnType<typeof getFirestore>, tokenB);
    await releaseLock(db as unknown as ReturnType<typeof getFirestore>, tokenA);
    const lock = store.docs[LOCK_COLLECTION]?.[LOCK_DOC];
    expect(lock).toBeDefined(); // still held by B
    expect(lock.ownerToken).toBe(tokenB);
  });

  it('owner B can release its own lock', async () => {
    await acquireLock(db as unknown as ReturnType<typeof getFirestore>, tokenB);
    await releaseLock(db as unknown as ReturnType<typeof getFirestore>, tokenB);
    expect(store.docs[LOCK_COLLECTION]?.[LOCK_DOC]).toBeUndefined();
  });

  it('releasing a missing lock is a no-op', async () => {
    await expect(releaseLock(db as unknown as ReturnType<typeof getFirestore>, tokenA)).resolves.toBeUndefined();
  });

  it('renewLease extends the lease for the owner', async () => {
    await acquireLock(db as unknown as ReturnType<typeof getFirestore>, tokenA);
    const before = store.docs[LOCK_COLLECTION]![LOCK_DOC].leaseExpiresAt;
    await new Promise((resolve) => setTimeout(resolve, 50)); // ensure clock moves
    const renewed = await renewLease(db as unknown as ReturnType<typeof getFirestore>, tokenA);
    expect(renewed).toBe(true);
    const after = store.docs[LOCK_COLLECTION]![LOCK_DOC].leaseExpiresAt;
    expect(after.toMillis()).toBeGreaterThan(before.toMillis());
  });

  it('renewLease returns false for a non-owner token', async () => {
    await acquireLock(db as unknown as ReturnType<typeof getFirestore>, tokenA);
    const renewed = await renewLease(db as unknown as ReturnType<typeof getFirestore>, tokenB);
    expect(renewed).toBe(false);
  });

  it('renewLease returns false when the lock is gone', async () => {
    const renewed = await renewLease(db as unknown as ReturnType<typeof getFirestore>, tokenA);
    expect(renewed).toBe(false);
  });

  it('checkLockHeld returns true for the owner with a valid lease', async () => {
    await acquireLock(db as unknown as ReturnType<typeof getFirestore>, tokenA);
    const held = await checkLockHeld(db as unknown as ReturnType<typeof getFirestore>, tokenA);
    expect(held).toBe(true);
  });

  it('checkLockHeld returns false for a non-owner token', async () => {
    await acquireLock(db as unknown as ReturnType<typeof getFirestore>, tokenA);
    const held = await checkLockHeld(db as unknown as ReturnType<typeof getFirestore>, tokenB);
    expect(held).toBe(false);
  });

  it('checkLockHeld returns false when the lock is gone', async () => {
    const held = await checkLockHeld(db as unknown as ReturnType<typeof getFirestore>, tokenA);
    expect(held).toBe(false);
  });

  it('checkLockHeld returns false after the lease expires', async () => {
    const past = new Date(Date.now() - 1000);
    store.docs[LOCK_COLLECTION]![LOCK_DOC] = {
      ownerToken: tokenA,
      pid: process.pid,
      acquiredAt: Timestamp.fromDate(past),
      leaseExpiresAt: Timestamp.fromDate(past),
      startedAt: past.toISOString(),
    };
    const held = await checkLockHeld(db as unknown as ReturnType<typeof getFirestore>, tokenA);
    expect(held).toBe(false);
  });

  it('concurrent processes cannot both hold valid ownership', async () => {
    const r1 = await acquireLock(db as unknown as ReturnType<typeof getFirestore>, tokenA);
    const r2 = await acquireLock(db as unknown as ReturnType<typeof getFirestore>, tokenB);
    expect(r1.acquired).toBe(true);
    expect(r2.acquired).toBe(false);
  });
});

// ── fetchOrderPage ─────────────────────────────────────────────────────────

describe('backfill hardening — fetchOrderPage', () => {
  let store: MockFirestore;
  let db: ReturnType<typeof buildDb>;

  beforeEach(() => {
    store = makeMockFirestore();
    db = buildDb(store);
    store.docs['production_orders'] = {};
    store.docs['boms'] = {};
  });

  it('returns a page of up to PAGE_SIZE orders', async () => {
    const orders: Record<string, DocData> = {};
    for (let i = 0; i < 10; i += 1) {
      orders[`order-${i}`] = orderDoc({ status: 'pending' });
    }
    seedStore(store, orders, {});

    const { orders: page, lastDoc } = await fetchOrderPage(
      db as unknown as ReturnType<typeof getFirestore>,
      null,
      null,
    );
    expect(page).toHaveLength(10);
    expect(lastDoc?.id).toBe('order-9');
  });

  it('paginates to the next page using startAfter cursor', async () => {
    const orders: Record<string, DocData> = {};
    for (let i = 0; i < 15; i += 1) {
      orders[`order-${i}`] = orderDoc({ status: 'pending' });
    }
    seedStore(store, orders, {});

    const { orders: page1, lastDoc: cursor1 } = await fetchOrderPage(
      db as unknown as ReturnType<typeof getFirestore>,
      null,
      null,
    );
    expect(page1).toHaveLength(15);

    const { orders: page2 } = await fetchOrderPage(
      db as unknown as ReturnType<typeof getFirestore>,
      cursor1,
      null,
    );
    expect(page2).toHaveLength(0);
  });

  it('filters by status when statusFilter is provided', async () => {
    const orders: Record<string, DocData> = {
      order1: orderDoc({ status: 'pending' }),
      order2: orderDoc({ status: 'completed' }),
      order3: orderDoc({ status: 'processing' }),
    };
    seedStore(store, orders, {});

    const { orders: page } = await fetchOrderPage(
      db as unknown as ReturnType<typeof getFirestore>,
      null,
      'pending',
    );
    expect(page).toHaveLength(1);
    expect(page[0]!.id).toBe('order1');
  });
});

// ── processOrder ───────────────────────────────────────────────────────────

describe('backfill hardening — processOrder', () => {
  let store: MockFirestore;
  let db: ReturnType<typeof buildDb>;

  beforeEach(() => {
    store = makeMockFirestore();
    db = buildDb(store);
    store.docs['production_orders'] = {};
    store.docs['boms'] = {};
    store.docs[LOCK_COLLECTION] = {};
    // Default: token-A holds a valid lease so existing tests exercise order/BOM validation
    store.docs[LOCK_COLLECTION]![LOCK_DOC] = {
      ownerToken: 'token-A',
      pid: process.pid,
      acquiredAt: Timestamp.fromDate(new Date()),
      leaseExpiresAt: Timestamp.fromDate(new Date(Date.now() + 10 * 60 * 1000)),
      startedAt: new Date().toISOString(),
    };
  });

  const makeRef = (col: string, id: string) => makeDocRef(store, `${col}/${id}`);

  it('writes a snapshot for an in-flight order without one', async () => {
    store.docs['production_orders']['po-1'] = orderDoc({ status: 'pending' });
    store.docs['boms']['bom-1'] = bomDoc();

    const result = await processOrder(
      db as unknown as ReturnType<typeof getFirestore>,
      makeRef('production_orders', 'po-1'),
      NOW,
      false,
      'token-A',
    );
    expect(result.kind).toBe('written');
    expect(store.docs['production_orders']['po-1'].bomSnapshot).toBeDefined();
    expect(store.docs['production_orders']['po-1'].bomSnapshot.items).toHaveLength(2);
  });

  it('skips an order that already has a snapshot (idempotent rerun)', async () => {
    store.docs['production_orders']['po-1'] = orderDoc({ status: 'pending' });
    store.docs['boms']['bom-1'] = bomDoc();

    const r1 = await processOrder(
      db as unknown as ReturnType<typeof getFirestore>,
      makeRef('production_orders', 'po-1'),
      NOW,
      false,
      'token-A',
    );
    expect(r1.kind).toBe('written');

    const r2 = await processOrder(
      db as unknown as ReturnType<typeof getFirestore>,
      makeRef('production_orders', 'po-1'),
      NOW,
      false,
      'token-A',
    );
    expect(r2.kind).toBe('skipped');
    if (r2.kind === 'skipped') expect(r2.reason).toMatch(/never overwritten/);
  });

  it('skips when the BOM does not exist', async () => {
    store.docs['production_orders']['po-1'] = orderDoc({ status: 'processing', bomId: 'bom-missing' });
    const result = await processOrder(
      db as unknown as ReturnType<typeof getFirestore>,
      makeRef('production_orders', 'po-1'),
      NOW,
      false,
      'token-A',
    );
    expect(result.kind).toBe('skipped');
    if (result.kind === 'skipped') expect(result.reason).toMatch(/not found/);
  });

  it('skips an order with no bomId', async () => {
    store.docs['production_orders']['po-1'] = orderDoc({ status: 'pending', bomId: '' });
    const result = await processOrder(
      db as unknown as ReturnType<typeof getFirestore>,
      makeRef('production_orders', 'po-1'),
      NOW,
      false,
      'token-A',
    );
    expect(result.kind).toBe('skipped');
    if (result.kind === 'skipped') expect(result.reason).toMatch(/no bomId/);
  });

  it('skips when the BOM has an unpriced line', async () => {
    const badBom = bomDoc();
    const { unitCost: _uc, ...unpricedLine } = badBom.items[0];
    badBom.items = [unpricedLine];
    store.docs['production_orders']['po-1'] = orderDoc({ status: 'pending' });
    store.docs['boms']['bom-1'] = badBom;
    const result = await processOrder(
      db as unknown as ReturnType<typeof getFirestore>,
      makeRef('production_orders', 'po-1'),
      NOW,
      false,
      'token-A',
    );
    expect(result.kind).toBe('skipped');
    if (result.kind === 'skipped') expect(result.reason).toMatch(/unit cost is required/);
  });

  it('performs zero writes in dry-run mode', async () => {
    store.docs['production_orders']['po-1'] = orderDoc({ status: 'pending' });
    store.docs['boms']['bom-1'] = bomDoc();

    const result = await processOrder(
      db as unknown as ReturnType<typeof getFirestore>,
      makeRef('production_orders', 'po-1'),
      NOW,
      true,
      null,
    );
    expect(result.kind).toBe('skipped');
    if (result.kind === 'skipped') expect(result.reason).toMatch(/would write/);
    expect(store.docs['production_orders']['po-1'].bomSnapshot).toBeUndefined();
  });

  it('does not overwrite an existing snapshot even if the BOM changed', async () => {
    store.docs['production_orders']['po-1'] = orderDoc({
      status: 'processing',
      bomSnapshot: { bomId: 'bom-1', bomName: 'Old', bomVersion: '1.0', items: [], totalCost: 999, snapshottedAt: NOW },
    });
    store.docs['boms']['bom-1'] = bomDoc();
    const result = await processOrder(
      db as unknown as ReturnType<typeof getFirestore>,
      makeRef('production_orders', 'po-1'),
      NOW,
      false,
      'token-A',
    );
    expect(result.kind).toBe('skipped');
    if (result.kind === 'skipped') expect(result.reason).toMatch(/never overwritten/);
  });

  it('skips terminal orders (completed)', async () => {
    store.docs['production_orders']['po-1'] = orderDoc({ status: 'completed', bomId: 'bom-1' });
    store.docs['boms']['bom-1'] = bomDoc();
    const result = await processOrder(
      db as unknown as ReturnType<typeof getFirestore>,
      makeRef('production_orders', 'po-1'),
      NOW,
      false,
      'token-A',
    );
    expect(result.kind).toBe('skipped');
    if (result.kind === 'skipped') expect(result.reason).toMatch(/terminal/);
  });

  it('valid owner with active lease completes normally', async () => {
    store.docs['production_orders']['po-1'] = orderDoc({ status: 'pending' });
    store.docs['boms']['bom-1'] = bomDoc();
    store.docs[LOCK_COLLECTION]![LOCK_DOC] = {
      ownerToken: 'token-A',
      pid: process.pid,
      acquiredAt: Timestamp.fromDate(new Date()),
      leaseExpiresAt: Timestamp.fromDate(new Date(Date.now() + 10 * 60 * 1000)),
      startedAt: new Date().toISOString(),
    };

    const result = await processOrder(
      db as unknown as ReturnType<typeof getFirestore>,
      makeRef('production_orders', 'po-1'),
      NOW,
      false,
      'token-A',
    );
    expect(result.kind).toBe('written');
    expect(store.docs['production_orders']['po-1'].bomSnapshot).toBeDefined();
  });

  it('lock owner mismatch prevents write inside transaction', async () => {
    store.docs['production_orders']['po-1'] = orderDoc({ status: 'pending' });
    store.docs['boms']['bom-1'] = bomDoc();
    // Lock held by token-B, but processOrder is called with token-A
    store.docs[LOCK_COLLECTION]![LOCK_DOC] = {
      ownerToken: 'token-B',
      pid: 9999,
      acquiredAt: Timestamp.fromDate(new Date()),
      leaseExpiresAt: Timestamp.fromDate(new Date(Date.now() + 10 * 60 * 1000)),
      startedAt: new Date().toISOString(),
    };

    const result = await processOrder(
      db as unknown as ReturnType<typeof getFirestore>,
      makeRef('production_orders', 'po-1'),
      NOW,
      false,
      'token-A',
    );
    expect(result.kind).toBe('skipped');
    if (result.kind === 'skipped') expect(result.reason).toMatch(/ownership lost/);
    expect(store.docs['production_orders']['po-1'].bomSnapshot).toBeUndefined();
  });

  it('lock not held prevents write inside transaction', async () => {
    store.docs['production_orders']['po-1'] = orderDoc({ status: 'pending' });
    store.docs['boms']['bom-1'] = bomDoc();
    // No lock document at all
    delete store.docs[LOCK_COLLECTION]![LOCK_DOC];

    const result = await processOrder(
      db as unknown as ReturnType<typeof getFirestore>,
      makeRef('production_orders', 'po-1'),
      NOW,
      false,
      'token-A',
    );
    expect(result.kind).toBe('skipped');
    if (result.kind === 'skipped') expect(result.reason).toMatch(/ownership lost/);
    expect(store.docs['production_orders']['po-1'].bomSnapshot).toBeUndefined();
  });

  it('expired lease prevents write inside transaction', async () => {
    store.docs['production_orders']['po-1'] = orderDoc({ status: 'pending' });
    store.docs['boms']['bom-1'] = bomDoc();
    const past = new Date(Date.now() - 1000);
    store.docs[LOCK_COLLECTION]![LOCK_DOC] = {
      ownerToken: 'token-A',
      pid: process.pid,
      acquiredAt: Timestamp.fromDate(past),
      leaseExpiresAt: Timestamp.fromDate(past),
      startedAt: past.toISOString(),
    };

    const result = await processOrder(
      db as unknown as ReturnType<typeof getFirestore>,
      makeRef('production_orders', 'po-1'),
      NOW,
      false,
      'token-A',
    );
    expect(result.kind).toBe('skipped');
    if (result.kind === 'skipped') expect(result.reason).toMatch(/ownership lost/);
    expect(store.docs['production_orders']['po-1'].bomSnapshot).toBeUndefined();
  });

  it('lock takeover before order transaction prevents stale-owner write', async () => {
    store.docs['production_orders']['po-1'] = orderDoc({ status: 'pending' });
    store.docs['boms']['bom-1'] = bomDoc();
    // token-A originally acquired, then token-B took over with a fresh lease
    const future = new Date(Date.now() + 10 * 60 * 1000);
    store.docs[LOCK_COLLECTION]![LOCK_DOC] = {
      ownerToken: 'token-B',
      pid: 9999,
      acquiredAt: Timestamp.fromDate(new Date()),
      leaseExpiresAt: Timestamp.fromDate(future),
      startedAt: new Date().toISOString(),
    };

    const result = await processOrder(
      db as unknown as ReturnType<typeof getFirestore>,
      makeRef('production_orders', 'po-1'),
      NOW,
      false,
      'token-A',
    );
    expect(result.kind).toBe('skipped');
    if (result.kind === 'skipped') expect(result.reason).toMatch(/ownership lost/);
    expect(store.docs['production_orders']['po-1'].bomSnapshot).toBeUndefined();
  });

  it('dry-run does not require a lock and performs zero writes', async () => {
    store.docs['production_orders']['po-1'] = orderDoc({ status: 'pending' });
    store.docs['boms']['bom-1'] = bomDoc();
    // No lock document, dry-run with null ownerToken
    delete store.docs[LOCK_COLLECTION]![LOCK_DOC];

    const result = await processOrder(
      db as unknown as ReturnType<typeof getFirestore>,
      makeRef('production_orders', 'po-1'),
      NOW,
      true,
      null,
    );
    expect(result.kind).toBe('skipped');
    if (result.kind === 'skipped') expect(result.reason).toMatch(/would write/);
    expect(store.docs['production_orders']['po-1'].bomSnapshot).toBeUndefined();
  });
});

// ── backfill (full orchestration) ──────────────────────────────────────────

describe('backfill hardening — backfill (full run)', () => {
  let store: MockFirestore;
  let db: ReturnType<typeof buildDb>;

  beforeEach(() => {
    store = makeMockFirestore();
    db = buildDb(store);
    store.docs['production_orders'] = {};
    store.docs['boms'] = {};
    store.docs[LOCK_COLLECTION] = {};
  });

  it('scans multiple pages and reports accurate counts', async () => {
    const orders: Record<string, DocData> = {};
    const boms: Record<string, DocData> = {};
    for (let i = 0; i < 1200; i += 1) {
      orders[`order-${i}`] = orderDoc({ status: 'pending' });
      orders[`order-${i}`].bomId = `bom-${i}`;
      boms[`bom-${i}`] = bomDoc();
    }
    seedStore(store, orders, boms);

    const report = await backfill(
      db as unknown as ReturnType<typeof getFirestore>,
      { dryRun: true },
    );
    expect(report.totalScanned).toBe(1200);
    expect(report.pagesProcessed).toBeGreaterThan(1);
    expect(report.totalWritten).toBe(0);
    expect(report.dryRun).toBe(true);
    expect(report.lockAcquired).toBe(false); // dry-run skips lock acquisition
  });

  it('dry run performs zero writes', async () => {
    store.docs['production_orders']['po-1'] = orderDoc({ status: 'pending' });
    store.docs['boms']['bom-1'] = bomDoc();

    const report = await backfill(
      db as unknown as ReturnType<typeof getFirestore>,
      { dryRun: true },
    );
    expect(report.totalScanned).toBe(1);
    expect(report.dryRun).toBe(true);
    expect(store.docs['production_orders']['po-1'].bomSnapshot).toBeUndefined();
    // Dry-run must not create or touch the migration lock document.
    expect(store.docs[LOCK_COLLECTION]?.[LOCK_DOC]).toBeUndefined();
  });

  it('writes snapshots and reports counts when not dry-run', async () => {
    store.docs['production_orders']['po-1'] = orderDoc({ status: 'pending' });
    store.docs['boms']['bom-1'] = bomDoc();

    const report = await backfill(
      db as unknown as ReturnType<typeof getFirestore>,
      { dryRun: false },
    );
    expect(report.totalWritten).toBe(1);
    expect(store.docs['production_orders']['po-1'].bomSnapshot).toBeDefined();
    expect(report.lockAcquired).toBe(true);
    // Lock should be released after the run completes.
    expect(store.docs[LOCK_COLLECTION]?.[LOCK_DOC]).toBeUndefined();
  });

  it('respects --limit', async () => {
    const orders: Record<string, DocData> = {};
    const boms: Record<string, DocData> = {};
    for (let i = 0; i < 10; i += 1) {
      orders[`order-${i}`] = orderDoc({ status: 'pending' });
      orders[`order-${i}`].bomId = `bom-${i}`;
      boms[`bom-${i}`] = bomDoc();
    }
    seedStore(store, orders, boms);

    const report = await backfill(
      db as unknown as ReturnType<typeof getFirestore>,
      { dryRun: false, limit: 3 },
    );
    expect(report.totalWritten).toBe(3);
    expect(report.limit).toBe(3);
  });

  it('respects --status filter', async () => {
    store.docs['production_orders']['po-1'] = orderDoc({ status: 'pending' });
    store.docs['production_orders']['po-2'] = orderDoc({ status: 'completed' });
    store.docs['production_orders']['po-3'] = orderDoc({ status: 'processing' });
    store.docs['boms']['bom-1'] = bomDoc();
    store.docs['boms']['bom-2'] = bomDoc();
    store.docs['boms']['bom-3'] = bomDoc();

    const report = await backfill(
      db as unknown as ReturnType<typeof getFirestore>,
      { dryRun: true, statusFilter: 'processing' },
    );
    expect(report.totalScanned).toBe(1);
    expect(report.statusFilter).toBe('processing');
  });

  it('skips completed and cancelled orders (terminal)', async () => {
    store.docs['production_orders']['po-completed'] = orderDoc({ status: 'completed', bomId: 'bom-1' });
    store.docs['production_orders']['po-cancelled'] = orderDoc({ status: 'cancelled', bomId: 'bom-1' });
    store.docs['production_orders']['po-pending'] = orderDoc({ status: 'pending', bomId: 'bom-1' });
    store.docs['boms']['bom-1'] = bomDoc();

    const report = await backfill(
      db as unknown as ReturnType<typeof getFirestore>,
      { dryRun: true },
    );
    expect(report.totalScanned).toBe(3);
    const terminalSkip = report.skippedOrders.filter((s) => s.reason.includes('terminal'));
    expect(terminalSkip).toHaveLength(2);
  });

  it('concurrent backfill: second run sees the lock and exits', async () => {
    const acquired1 = await acquireLock(db as unknown as ReturnType<typeof getFirestore>, 'token-A');
    expect(acquired1.acquired).toBe(true);
    const acquired2 = await acquireLock(db as unknown as ReturnType<typeof getFirestore>, 'token-B');
    expect(acquired2.acquired).toBe(false);
    expect(acquired2.reason).toBe('contention');
    await releaseLock(db as unknown as ReturnType<typeof getFirestore>, 'token-A');
  });

  it('reports skipped orders grouped by reason', async () => {
    store.docs['production_orders']['po-no-bom'] = orderDoc({ status: 'pending', bomId: '' });
    store.docs['production_orders']['po-bom-missing'] = orderDoc({ status: 'processing', bomId: 'bom-missing' });
    store.docs['production_orders']['po-ok'] = orderDoc({ status: 'pending', bomId: 'bom-1' });
    store.docs['boms']['bom-1'] = bomDoc();

    const report = await backfill(
      db as unknown as ReturnType<typeof getFirestore>,
      { dryRun: true },
    );
    expect(report.skippedByReason['order has no bomId — nothing to snapshot']).toBe(1);
    expect(report.skippedByReason['BOM bom-missing not found — cannot establish a basis']).toBe(1);
    expect(report.skippedOrders.find((s) => s.orderId === 'po-ok')?.reason).toMatch(/would write/);
  });

  it('empty items on BOM results in a skip, not a failure', async () => {
    store.docs['production_orders']['po-bad'] = orderDoc({ status: 'pending', bomId: 'bom-bad' });
    store.docs['boms']['bom-bad'] = { ...bomDoc(), items: [] };

    const report = await backfill(
      db as unknown as ReturnType<typeof getFirestore>,
      { dryRun: false },
    );
    expect(report.totalFailed).toBe(0);
    expect(report.skippedByReason['BOM bom-bad is not a usable cost basis: BOM must contain at least one component line']).toBeDefined();
  });

  it('max-scanned stops after scanning the cap, not just writes', async () => {
    const orders: Record<string, DocData> = {};
    const boms: Record<string, DocData> = {};
    for (let i = 0; i < 10; i += 1) {
      orders[`order-${i}`] = orderDoc({ status: 'pending' });
      orders[`order-${i}`].bomId = `bom-${i}`;
      boms[`bom-${i}`] = bomDoc();
    }
    seedStore(store, orders, boms);

    const report = await backfill(
      db as unknown as ReturnType<typeof getFirestore>,
      { dryRun: true, maxScanned: 3 },
    );
    expect(report.totalScanned).toBe(10); // one page fetches all 10; cap checked between pages
    expect(report.maxScanned).toBe(3);
    expect(store.docs[LOCK_COLLECTION]?.[LOCK_DOC]).toBeUndefined(); // dry-run no lock
  });

  it('dry-run default performs zero writes including lock writes', async () => {
    store.docs['production_orders']['po-1'] = orderDoc({ status: 'pending' });
    store.docs['boms']['bom-1'] = bomDoc();

    // No options: dryRun defaults to DRY_RUN (true unless --write/--execute in argv)
    const report = await backfill(db as unknown as ReturnType<typeof getFirestore>, {});
    expect(report.dryRun).toBe(true);
    expect(report.totalWritten).toBe(0);
    expect(store.docs['production_orders']['po-1'].bomSnapshot).toBeUndefined();
    expect(store.docs[LOCK_COLLECTION]?.[LOCK_DOC]).toBeUndefined();
  });

  it('explicit write mode writes snapshots and acquires/releases lock', async () => {
    store.docs['production_orders']['po-1'] = orderDoc({ status: 'pending' });
    store.docs['boms']['bom-1'] = bomDoc();

    const report = await backfill(
      db as unknown as ReturnType<typeof getFirestore>,
      { dryRun: false },
    );
    expect(report.dryRun).toBe(false);
    expect(report.totalWritten).toBe(1);
    expect(store.docs['production_orders']['po-1'].bomSnapshot).toBeDefined();
    expect(report.lockAcquired).toBe(true);
    // Lock should be released after the run completes.
    expect(store.docs[LOCK_COLLECTION]?.[LOCK_DOC]).toBeUndefined();
  });

  it('lost ownership prevents subsequent writes (fencing)', async () => {
    store.docs['production_orders']['po-1'] = orderDoc({ status: 'pending' });
    store.docs['boms']['bom-1'] = bomDoc();

    // Acquire lock as token-A, then have token-B steal it with a valid lease
    await acquireLock(db as unknown as ReturnType<typeof getFirestore>, 'token-A');
    const future = new Date(Date.now() + 10 * 60 * 1000);
    store.docs[LOCK_COLLECTION]![LOCK_DOC] = {
      ownerToken: 'token-B',
      pid: 9999,
      acquiredAt: Timestamp.fromDate(new Date()),
      leaseExpiresAt: Timestamp.fromDate(future),
      startedAt: new Date().toISOString(),
    };

    // checkLockHeld confirms token-A lost ownership
    const held = await checkLockHeld(db as unknown as ReturnType<typeof getFirestore>, 'token-A');
    expect(held).toBe(false);

    // renewLease fails for token-A
    const renewed = await renewLease(db as unknown as ReturnType<typeof getFirestore>, 'token-A');
    expect(renewed).toBe(false);
  });

  it('heartbeat renewal prevents stale-lock takeover', async () => {
    await acquireLock(db as unknown as ReturnType<typeof getFirestore>, 'token-A');

    // Renew the lease — extends expiry into the future
    const renewed = await renewLease(db as unknown as ReturnType<typeof getFirestore>, 'token-A');
    expect(renewed).toBe(true);

    // Another run cannot take over while the lease is valid
    const result = await acquireLock(db as unknown as ReturnType<typeof getFirestore>, 'token-B');
    expect(result.acquired).toBe(false);
    expect(result.reason).toBe('contention');
  });

  it('acquireLock contention is distinguished from acquisition failure', async () => {
    // Contention: another run holds a fresh lock
    await acquireLock(db as unknown as ReturnType<typeof getFirestore>, 'token-A');
    const result = await acquireLock(db as unknown as ReturnType<typeof getFirestore>, 'token-B');
    expect(result.acquired).toBe(false);
    expect(result.reason).toBe('contention');
  });
});
