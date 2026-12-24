/**
 * TransactionContext tests.
 *
 * Verifies runBusinessTransaction / runBusinessBatch behavior, focusing on
 * transaction-scoped reads and writes:
 *
 *   - reads via ctx.get() are served from within the transaction (the
 *     underlying transaction.get is used, not a standalone getDoc).
 *   - ctx.set / ctx.update / ctx.delete write atomically and are visible to
 *     subsequent ctx.get() reads in the same transaction.
 *   - audit entries are written atomically inside the same transaction.
 *   - a thrown error aborts the transaction — no writes or audit are committed.
 *   - TransactionContext intentionally exposes NO query() method (the modular
 *     client Firestore SDK cannot run queries inside a transaction).
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';

const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  docCounter: 0,
  txGets: 0,
  failNextTransaction: false,
}));

const mockTimestamp = new Date('2026-06-21T00:00:00Z');

const mockAuthCtx = vi.hoisted(() => ({
  userId: 'user-1',
  userEmail: 'user@test.com',
  roleId: 'admin',
  permissions: ['accounting:write'] as any,
}));

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockResolvedValue(mockAuthCtx),
    resolveAuthContext: vi.fn().mockResolvedValue(mockAuthCtx),
  },
}));

vi.mock('firebase/firestore', () => {
  function genId() {
    mockStore.docCounter++;
    return `mock-${mockStore.docCounter}`;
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
      const colData = mockStore.data[ref.col];
      const docData = colData?.[ref.id];
      if (!docData) return { id: ref.id, exists: () => false, data: () => undefined };
      return { id: ref.id, exists: () => true, data: () => ({ ...docData }) };
    }),
    getDocs: vi.fn(async () => ({ docs: [], size: 0 })),
    addDoc: vi.fn(async (colRef: { id: string }, data: Record<string, unknown>) => {
      const id = genId();
      if (!mockStore.data[colRef.id]) mockStore.data[colRef.id] = {};
      mockStore.data[colRef.id]![id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
      return { id, col: colRef.id };
    }),
    updateDoc: vi.fn(async () => {}),
    deleteDoc: vi.fn(async () => {}),
    setDoc: vi.fn(async () => {}),
    query: vi.fn(),
    where: vi.fn(),
    orderBy: vi.fn(),
    limit: vi.fn(),
    startAfter: vi.fn(),
    serverTimestamp: vi.fn(() => mockTimestamp),
    Timestamp: {
      now: vi.fn(() => mockTimestamp),
      fromDate: vi.fn((date: Date) => ({ toDate: () => date, valueOf: () => date.getTime() })),
    },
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
    runTransaction: vi.fn(async (_db: unknown, fn: (tx: Record<string, unknown>) => Promise<unknown>) => {
      const txOps: (() => void)[] = [];
      const transaction = {
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          txOps.push(() => {
            if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
            mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
          });
        },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
          txOps.push(() => {
            if (mockStore.data[ref.col]?.[ref.id]) {
              mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp };
            }
          });
        },
        get: vi.fn(async (ref: { col: string; id: string }) => {
          mockStore.txGets++;
          const colData = mockStore.data[ref.col];
          const docData = colData?.[ref.id];
          if (!docData) return { id: ref.id, exists: () => false, data: () => undefined };
          return { id: ref.id, exists: () => true, data: () => ({ ...docData }) };
        }),
      };
      const result = await fn(transaction);
      if (mockStore.failNextTransaction) {
        mockStore.failNextTransaction = false;
        throw new Error('transaction commit failed');
      }
      txOps.forEach(op => op());
      return result;
    }),
  };
});

// Imported lazily so the mocks above are installed first.
const { runBusinessTransaction, runBusinessBatch } = await import('../TransactionContext');
const { BaseService } = await import('../BaseService');
const { BaseEntityService } = await import('../BaseEntityService');

interface TestDoc {
  id: string;
  name: string;
  deletedAt?: unknown;
}

class TestBaseService extends BaseService<TestDoc> {
  constructor() {
    super('base_docs');
  }

  createAudited(data: Partial<TestDoc> & Record<string, unknown>, userId: string, userEmail: string): Promise<TestDoc> {
    return this.createWithAudit(data, userId, userEmail);
  }

  updateAudited(id: string, data: Partial<TestDoc> & Record<string, unknown>, userId: string, userEmail: string): Promise<void> {
    return this.updateWithAudit(id, data, userId, userEmail);
  }
}

class TestEntityService extends BaseEntityService<TestDoc> {
  constructor() {
    super('entity_docs');
  }
}

function seedDoc(col: string, id: string, data: Record<string, unknown>) {
  if (!mockStore.data[col]) mockStore.data[col] = {};
  mockStore.data[col][id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
}

describe('TransactionContext', () => {
  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    mockStore.txGets = 0;
    mockStore.failNextTransaction = false;
    vi.clearAllMocks();
  });

  it('reads via ctx.get() from within the transaction', async () => {
    seedDoc('some_collection', 'doc-1', { name: 'alpha', amount: 100 });

    let readValue: any = null;
    await runBusinessTransaction({
      operation: async (ctx) => {
        readValue = await ctx.get(ctx.docRef('some_collection', 'doc-1'));
        return readValue.data();
      },
    });

    expect(readValue).not.toBeNull();
    expect(readValue.exists()).toBe(true);
    expect(readValue.data().name).toBe('alpha');
    // Reads must go through the transaction.get, never a standalone getDoc.
    expect(mockStore.txGets).toBeGreaterThan(0);
  });

  it('stages ctx.set/ctx.update writes in the transaction and commits atomically', async () => {
    seedDoc('some_collection', 'doc-1', { name: 'alpha', amount: 100 });

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef('some_collection', 'doc-1');
        // Reads inside the transaction see a consistent snapshot: in-flight
        // writes are staged and NOT visible to later reads (real Firestore
        // semantics for transactional writes + reads).
        ctx.update(ref, { amount: 250 });
        expect((await ctx.get(ref)).data().amount).toBe(100);
        ctx.set(ctx.docRef('some_collection', 'doc-2'), { name: 'beta', amount: 0 });
        expect((await ctx.get(ctx.docRef('some_collection', 'doc-2'))).exists()).toBe(false);
        return true;
      },
    });

    // After commit, both writes are durable.
    expect(mockStore.data['some_collection']['doc-1'].amount).toBe(250);
    expect(mockStore.data['some_collection']['doc-2'].name).toBe('beta');
  });

  it('records audit entries atomically inside the transaction', async () => {
    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef('some_collection', 'doc-1');
        ctx.set(ref, { name: 'gamma' });
        return { id: ref.id };
      },
      audit: {
        action: 'TEST_ACTION',
        resource: 'some_collection',
        resourceId: (r) => r.id,
        metadata: { note: 'hello' },
      },
    });

    const auditEntries = Object.values(mockStore.data[COLLECTIONS.AUDIT_LOGS] ?? {});
    expect(auditEntries.length).toBe(1);
    expect(auditEntries[0].action).toBe('TEST_ACTION');
    expect(auditEntries[0].resourceId).toBe('doc-1');
    expect(auditEntries[0].userId).toBe('user-1');
    expect(auditEntries[0].details).toEqual({ note: 'hello' });
  });

  // ── Phase 1: audit metadata redaction ──────────────────────────────────────
  // TransactionContext used to pass `entry.metadata` straight into the audit
  // document, so a `users` snapshot reached audit_logs with email/phone/contact
  // in cleartext — while BaseService, BaseEntityService and SettingsService all
  // redacted. These assert the shared auditRedaction policy is now applied, and
  // that it is scoped by the audit entry's `resource` (the collection name),
  // exactly as those services scope it by their own collectionName.
  describe('audit metadata redaction', () => {
    const PII = {
      email: 'victim@example.com',
      phone: '01000000000',
      contact: { line1: '1 Road', city: 'Cairo' },
      photoURL: 'https://example.com/p.png',
      displayName: 'Victim',
      roleId: 'admin-role',
    };

    function readDetails(): Record<string, unknown> {
      const entries = Object.values(mockStore.data[COLLECTIONS.AUDIT_LOGS] ?? {});
      expect(entries.length).toBe(1);
      return entries[0].details as Record<string, unknown>;
    }

    it('redacts users PII passed via the audit option (runBusinessTransaction)', async () => {
      await runBusinessTransaction({
        operation: async (ctx) => {
          ctx.set(ctx.docRef('users', 'u-1'), { ...PII });
          return { id: 'u-1' };
        },
        audit: {
          action: 'update',
          resource: 'users',
          resourceId: 'u-1',
          metadata: { data: PII },
        },
      });

      const details = readDetails();
      const data = details.data as Record<string, unknown>;
      for (const field of ['email', 'phone', 'contact', 'photoURL']) {
        expect(data[field]).toBe('[redacted]');
      }
      // Non-PII must survive: the trail still answers "what changed".
      expect(data.displayName).toBe('Victim');
      expect(data.roleId).toBe('admin-role');
    });

    it('redacts users PII passed via ctx.addAuditEntry (the transaction flush path)', async () => {
      await runBusinessTransaction({
        operation: async (ctx) => {
          ctx.addAuditEntry('USER_UPDATED', 'users', 'u-2', { data: PII });
          return true;
        },
      });

      const data = readDetails().data as Record<string, unknown>;
      for (const field of ['email', 'phone', 'contact', 'photoURL']) {
        expect(data[field]).toBe('[redacted]');
      }
      expect(data.displayName).toBe('Victim');
    });

    it('redacts the before/after snapshot shape BaseService-style payloads use', async () => {
      await runBusinessTransaction({
        operation: async () => true,
        audit: {
          action: 'update',
          resource: 'users',
          resourceId: 'u-3',
          metadata: { before: { ...PII }, after: { ...PII } },
        },
      });

      const details = readDetails();
      for (const side of ['before', 'after']) {
        const snap = details[side] as Record<string, unknown>;
        for (const field of ['email', 'phone', 'contact', 'photoURL']) {
          expect(snap[field]).toBe('[redacted]');
        }
        expect(snap.displayName).toBe('Victim');
      }
    });

    it('redacts users PII through runBusinessBatch too', async () => {
      await runBusinessBatch({
        operation: async (ctx) => {
          ctx.set(ctx.docRef('users', 'u-4'), { ...PII });
          return true;
        },
        audit: {
          action: 'create',
          resource: 'users',
          resourceId: 'u-4',
          metadata: { data: PII },
        },
      });

      const data = readDetails().data as Record<string, unknown>;
      for (const field of ['email', 'phone', 'contact', 'photoURL']) {
        expect(data[field]).toBe('[redacted]');
      }
    });

    it('redacts the global credential fields regardless of collection', async () => {
      await runBusinessTransaction({
        operation: async () => true,
        audit: {
          action: 'TEST',
          resource: 'not_a_sensitive_collection',
          resourceId: 'x-1',
          metadata: { password: 'hunter2', idToken: 'tok_abc', apiKey: 'k' },
        },
      });

      const details = readDetails();
      for (const field of ['password', 'idToken', 'apiKey']) {
        expect(details[field]).toBe('[redacted]');
      }
    });

    it('does NOT apply the users-only field set to an unrelated collection', async () => {
      // `email` is PII on a user but an ordinary business field on a supplier;
      // the scoping must follow `resource`, matching BaseService's behaviour.
      await runBusinessTransaction({
        operation: async () => true,
        audit: {
          action: 'TEST',
          resource: 'suppliers',
          resourceId: 'sup-1',
          metadata: { email: 'buyer@example.com', name: 'Acme' },
        },
      });

      const details = readDetails();
      expect(details.email).toBe('buyer@example.com');
      expect(details.name).toBe('Acme');
    });
  });

  // ── write-sentinel sanitisation ────────────────────────────────────────────
  // A form clearing an optional field sends `deleteField()` in the update
  // payload, and BaseService snapshots that payload into `details.after`.
  // `transaction.set()` rejects `deleteField()` without `{merge:true}`, so the
  // AUDIT write -- not the business write -- aborted the whole transaction:
  // "deleteField() cannot be used with set() unless you pass {merge:true}".
  describe('audit metadata write sentinels', () => {
    const deleteField = () => ({ _methodName: 'deleteField' });

    function readDetails(): Record<string, unknown> {
      const entries = Object.values(mockStore.data[COLLECTIONS.AUDIT_LOGS] ?? {});
      expect(entries.length).toBe(1);
      return entries[0].details as Record<string, unknown>;
    }

    it('drops a deleteField key from the audit option payload', async () => {
      await runBusinessTransaction({
        operation: async () => true,
        audit: {
          action: 'update',
          resource: 'products',
          resourceId: 'p-1',
          metadata: { before: { baseUnit: 'kg' }, after: { baseUnit: deleteField(), name: 'Widget' } },
        },
      });

      const details = readDetails() as { before: Record<string, unknown>; after: Record<string, unknown> };
      expect('baseUnit' in details.after).toBe(false);
      expect(details.after.name).toBe('Widget');
      // The before side keeps the old value, so the deletion still reads as a diff.
      expect(details.before.baseUnit).toBe('kg');
    });

    it('drops it on the ctx.addAuditEntry flush path too', async () => {
      await runBusinessTransaction({
        operation: async (ctx) => {
          ctx.addAuditEntry('PRODUCT_UPDATED', 'products', 'p-2', { after: { baseUnit: deleteField() } });
          return true;
        },
      });

      const details = readDetails() as { after: Record<string, unknown> };
      expect('baseUnit' in details.after).toBe(false);
    });

    it('drops it in runBusinessBatch as well', async () => {
      await runBusinessBatch({
        operation: async (ctx) => {
          ctx.set(ctx.docRef('products', 'p-3'), { name: 'Widget' });
          return true;
        },
        audit: {
          action: 'update',
          resource: 'products',
          resourceId: 'p-3',
          metadata: { after: { baseUnit: deleteField() } },
        },
      });

      const details = readDetails() as { after: Record<string, unknown> };
      expect('baseUnit' in details.after).toBe(false);
    });
  });

  it('aborts atomically (no writes, no audit) when the operation throws', async () => {
    await expect(
      runBusinessTransaction({
        operation: async (ctx) => {
          const ref = ctx.docRef('some_collection', 'doc-9');
          ctx.set(ref, { name: 'should-not-commit' });
          throw new Error('boom');
        },
        audit: { action: 'SHOULD_NOT_AUDIT', resource: 'some_collection' },
      }),
    ).rejects.toThrow(/boom/);

    void mockStore.txGets;
    expect(mockStore.data['some_collection']?.['doc-9']).toBeUndefined();
    expect(mockStore.data[COLLECTIONS.AUDIT_LOGS]).toBeUndefined();
  });

  it('runBusinessBatch commits writes atomically', async () => {
    await runBusinessBatch({
      operation: async (ctx) => {
        ctx.set(ctx.docRef('batch_collection', 'b-1'), { value: 10 });
        ctx.update(ctx.docRef('batch_collection', 'b-2'), { value: 99 });
        return true;
      },
    });

    expect(mockStore.data['batch_collection']['b-1'].value).toBe(10);
  });

  it('does not expose a query() method on the transaction context', async () => {
    await runBusinessTransaction({
      operation: async (ctx) => {
        // The transaction context deliberately has no query() — the modular
        // client Firestore SDK cannot read queries inside a transaction.
        expect(ctx as any).not.toHaveProperty('query');
        expect(typeof (ctx as any).get).toBe('function');
        return true;
      },
    });
  });

  it('commits BaseService create and its audit together', async () => {
    const service = new TestBaseService();

    const result = await service.createAudited({ name: 'alpha' }, 'actor-1', 'actor@example.com');

    expect(result).toEqual(expect.objectContaining({ id: 'mock-1', name: 'alpha', createdBy: 'user-1' }));
    expect(mockStore.data.base_docs['mock-1'].name).toBe('alpha');
    expect(Object.values(mockStore.data[COLLECTIONS.AUDIT_LOGS])).toEqual([
      expect.objectContaining({
        action: 'create',
        resource: 'base_docs',
        resourceId: 'mock-1',
        userId: 'actor-1',
        userEmail: 'actor@example.com',
        details: { data: { name: 'alpha' } },
      }),
    ]);
  });

  it('commits BaseService update and its audit together', async () => {
    seedDoc('base_docs', 'doc-1', { name: 'old' });
    const service = new TestBaseService();

    await service.updateAudited('doc-1', { name: 'new' }, 'actor-1', 'actor@example.com');

    expect(mockStore.data.base_docs['doc-1']).toEqual(expect.objectContaining({
      name: 'new',
      updatedBy: 'actor-1',
      updatedAt: mockTimestamp,
    }));
    expect(Object.values(mockStore.data[COLLECTIONS.AUDIT_LOGS])[0]).toEqual(expect.objectContaining({
      action: 'update',
      resourceId: 'doc-1',
      userId: 'actor-1',
      details: { before: expect.objectContaining({ id: 'doc-1', name: 'old' }), after: { name: 'new', updatedBy: 'actor-1' } },
    }));
  });

  it('commits BaseEntityService soft delete and its audit together', async () => {
    seedDoc('entity_docs', 'doc-1', { name: 'active' });
    const service = new TestEntityService();

    await service.softDeleteWithAudit('doc-1', 'actor-1', 'actor@example.com');

    expect(mockStore.data.entity_docs['doc-1']).toEqual(expect.objectContaining({
      name: 'active',
      deletedAt: mockTimestamp,
      updatedAt: mockTimestamp,
    }));
    expect(Object.values(mockStore.data[COLLECTIONS.AUDIT_LOGS])[0]).toEqual(expect.objectContaining({
      action: 'soft-delete',
      resource: 'entity_docs',
      resourceId: 'doc-1',
      userId: 'actor-1',
      details: { deleted: expect.objectContaining({ id: 'doc-1', name: 'active' }) },
    }));
  });

  it('rolls back the entity and audit when the transaction commit fails', async () => {
    seedDoc('base_docs', 'doc-1', { name: 'old' });
    const service = new TestBaseService();
    mockStore.failNextTransaction = true;

    await expect(service.updateAudited('doc-1', { name: 'new' }, 'actor-1', 'actor@example.com')).rejects.toThrow(
      'transaction commit failed',
    );

    expect(mockStore.data.base_docs['doc-1'].name).toBe('old');
    expect(Object.values(mockStore.data[COLLECTIONS.AUDIT_LOGS] ?? {})).toHaveLength(0);
  });

  describe('write metadata and error identity', () => {
    it('stamps deletedAt: null on a plain BaseService.create so active-list reads can see it', async () => {
      // listActive/getAllActive filter `where('deletedAt','==',null)`, and
      // Firestore equality on null does not match an absent field.
      const service = new TestBaseService();
      const created = await service.create({ name: 'plain' });

      expect(created.deletedAt).toBeNull();
      const stored = Object.values(mockStore.data.base_docs ?? {}).find(
        (d) => (d as Record<string, unknown>).name === 'plain',
      ) as Record<string, unknown> | undefined;
      expect(stored?.deletedAt).toBeNull();
    });

    it('keeps a domain error class and payload instead of wrapping it', async () => {
      const { AccountingPostingError } = await import('../../types/errors');
      const domain = new AccountingPostingError('cannot post', 'autoPostDisabledOrAccountMissing');

      await expect(runBusinessTransaction({
        operation: async () => { throw domain; },
      })).rejects.toBe(domain);
    });

    it('wraps a generic error as TransactionError with the original as cause', async () => {
      const { TransactionError } = await import('../../types/errors');
      const original = new Error('boom');

      try {
        await runBusinessTransaction({
          operation: async () => { throw original; },
        });
        expect.fail('expected the transaction to reject');
      } catch (error) {
        expect(error).toBeInstanceOf(TransactionError);
        expect((error as Error).message).toBe('boom');
        expect((error as Error).cause).toBe(original);
      }
    });
  });
});
