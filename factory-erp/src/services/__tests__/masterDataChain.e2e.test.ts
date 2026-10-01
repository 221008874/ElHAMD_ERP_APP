/**
 * FINAL READINESS AUDIT - master data against a real Firestore emulator,
 * asserting PERSISTED STATE.
 *
 * Phases 1-7 covered master-data AUTHORIZATION in the service (mocked) and the
 * collection rules in isolation, but never the two together with the actual
 * documents: that an authorized create really persists with server metadata,
 * that a rejected write leaves nothing behind, and that a "delete" is a SOFT
 * delete which destroys nothing and is filtered in the browser.
 */
import { assertRealFirestoreEmulator } from '../../tests/emulatorProbe';
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} from '@firebase/rules-unit-testing';
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing';
import {
  doc, setDoc, getDoc, getDocs, collection, query, where, updateDoc, deleteDoc, serverTimestamp,
} from 'firebase/firestore';

const PROJECT_ID = 'demo-factory-erp';
const HOST = '127.0.0.1';
const PORT = Number(process.env.FACTORY_ERP_EMULATOR_PORT ?? 8081);

let testEnv: RulesTestEnvironment | undefined;

const ACTORS = {
  writer: 'p9-writer',
  reader: 'p9-reader',
  inactive: 'p9-inactive',
} as const;

const db = (actor: keyof typeof ACTORS) =>
  testEnv!.authenticatedContext(ACTORS[actor], { roleId: `p9-role-${actor}` }).firestore();

/**
 * Exactly what `MasterDataService.createWithAudit` writes.
 *
 * `deletedAt: null` is NOT optional here: `validCreateMetadata()` requires the
 * key to be PRESENT and null on create, and the service always sends it. An
 * earlier version of this fixture omitted it and every authorized write was
 * correctly refused - which is itself the useful proof that the rule is real.
 */
function product(actor: string, over: Record<string, unknown> = {}) {
  return {
    code: 'P-900',
    name: 'Audit probe bolt',
    categoryId: 'cat-1',
    unitPrice: 10,
    costPrice: 5,
    unit: 'pcs',
    isActive: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: actor,
    deletedAt: null,
    ...over,
  };
}

const CATEGORY = {
  id: 'cat-1',
  name: 'Fasteners',
  isActive: true,
  createdAt: new Date(),
  updatedAt: new Date(),
  createdBy: 'seed',
  deletedAt: null,
};

await assertRealFirestoreEmulator(PROJECT_ID);

beforeAll(async () => {
  const rulesPath = path.resolve(__dirname, '../../..', 'firestore.rules');
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: fs.readFileSync(rulesPath, 'utf8'), host: HOST, port: PORT },
  });
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    const roles: Record<string, string[]> = {
      'p9-role-writer': ['products:read', 'products:write', 'categories:read'],
      'p9-role-reader': ['products:read'],
      'p9-role-inactive': ['products:read', 'products:write'],
    };
    for (const [roleId, permissions] of Object.entries(roles)) {
      await setDoc(doc(d, 'roles', roleId), { name: roleId, permissions, isSystem: false });
    }
    for (const [key, roleId] of Object.entries({
      [ACTORS.writer]: 'p9-role-writer',
      [ACTORS.reader]: 'p9-role-reader',
      [ACTORS.inactive]: 'p9-role-inactive',
    })) {
      await setDoc(doc(d, 'users', key), {
        firebaseUid: key,
        email: `${key}@example.com`,
        displayName: key,
        roleId,
        isActive: key !== ACTORS.inactive,
        deletedAt: null,
      });
    }
    await setDoc(doc(d, 'categories', CATEGORY.id), CATEGORY);
  });
});

afterEach(async () => {
  await testEnv!.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    for (const id of ['P-900', 'P-901', 'P-902', 'legacy-no-deletedat']) {
      await deleteDoc(doc(d, 'products', id));
    }
  });
});

describe('FINAL AUDIT - master data: persisted state', () => {
  it('HAPPY PATH: an authorized create persists with server metadata', async () => {
    await assertSucceeds(setDoc(doc(db('writer'), 'products', 'P-900'), product(ACTORS.writer)));

    const stored = await getDoc(doc(db('writer'), 'products', 'P-900'));
    expect(stored.exists()).toBe(true);
    expect(stored.data()?.code).toBe('P-900');
    expect(stored.data()?.createdBy).toBe(ACTORS.writer);
    // The two timestamps are server-assigned; a forged value is refused below.
    expect(stored.data()?.createdAt).toBeTruthy();
    expect(stored.data()?.updatedAt).toBeTruthy();
  });

  it('UNAUTHORIZED: a reader cannot create, and nothing is persisted', async () => {
    await assertFails(setDoc(doc(db('reader'), 'products', 'P-901'), product(ACTORS.reader)));
    expect((await getDoc(doc(db('writer'), 'products', 'P-901'))).exists()).toBe(false);
  });

  it('UNAUTHORIZED: an INACTIVE writer cannot create, and nothing is persisted', async () => {
    await assertFails(setDoc(doc(db('inactive'), 'products', 'P-902'), product(ACTORS.inactive)));
    expect((await getDoc(doc(db('writer'), 'products', 'P-902'))).exists()).toBe(false);
  });

  it('a forged createdAt is refused (the timestamp is server-assigned)', async () => {
    await assertFails(setDoc(doc(db('writer'), 'products', 'P-901'),
      product(ACTORS.writer, { createdAt: new Date('2020-01-01T00:00:00Z') })));
  });

  it('GAP (MEDIUM, documented): an authorized writer CAN inject an unknown field', async () => {
    // None of the master-data schema functions use `keys().hasOnly(...)`; they only
    // require a key set (`hasAll`). `validAccountSchema` DOES have a whitelist
    // (Phase 1), so this is an inconsistency across collections, not a project-wide
    // convention.
    //
    // Impact today: none demonstrated. `currentBalance` (the canonical example of
    // a field you would want to forge) is read NOWHERE in production code, and the
    // caller must already hold products:write. So this grants no access and
    // corrupts no value that is trusted today.
    //
    // Left unchanged on purpose: adding a whitelist to six schemas is a behaviour
    // change with real regression risk for any legitimate optional field, and the
    // audit brief is to report real defects rather than theoretical improvements.
    // Asserted so the gap cannot silently widen.
    await assertSucceeds(setDoc(doc(db('writer'), 'products', 'P-901'),
      product(ACTORS.writer, { currentBalance: 999999 })));
    expect((await getDoc(doc(db('writer'), 'products', 'P-901'))).data()?.currentBalance).toBe(999999);
  });

  it('an authorized update persists', async () => {
    await assertSucceeds(setDoc(doc(db('writer'), 'products', 'P-900'), product(ACTORS.writer)));
    await assertSucceeds(updateDoc(doc(db('writer'), 'products', 'P-900'), {
      name: 'Renamed bolt', updatedAt: serverTimestamp(),
    }));
    expect((await getDoc(doc(db('writer'), 'products', 'P-900'))).data()?.name).toBe('Renamed bolt');
  });

  it('the product code is immutable once created', async () => {
    await assertSucceeds(setDoc(doc(db('writer'), 'products', 'P-900'), product(ACTORS.writer)));
    await assertFails(updateDoc(doc(db('writer'), 'products', 'P-900'), {
      code: 'P-CHANGED', updatedAt: serverTimestamp(),
    }));
    expect((await getDoc(doc(db('writer'), 'products', 'P-900'))).data()?.code).toBe('P-900');
  });

  // ── Soft delete: the lifecycle that actually matters ──────────────────────

  it('a hard delete is impossible: the lifecycle is a soft delete', async () => {
    await assertSucceeds(setDoc(doc(db('writer'), 'products', 'P-900'), product(ACTORS.writer)));
    await assertFails(deleteDoc(doc(db('writer'), 'products', 'P-900')));
    expect((await getDoc(doc(db('writer'), 'products', 'P-900'))).exists()).toBe(true);
  });

  it('soft delete persists deletedAt and destroys nothing', async () => {
    await assertSucceeds(setDoc(doc(db('writer'), 'products', 'P-900'), product(ACTORS.writer)));
    await assertSucceeds(updateDoc(doc(db('writer'), 'products', 'P-900'), {
      deletedAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));

    // The document is still there - soft delete hides, it does not destroy.
    const stored = await getDoc(doc(db('writer'), 'products', 'P-900'));
    expect(stored.exists()).toBe(true);
    expect(stored.data()?.deletedAt).toBeTruthy();
  });

  it('a soft-deleted record leaves the app\'s active list query but stays readable by id', async () => {
    await assertSucceeds(setDoc(doc(db('writer'), 'products', 'P-900'), product(ACTORS.writer)));
    await assertSucceeds(updateDoc(doc(db('writer'), 'products', 'P-900'), {
      deletedAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));

    // This is the exact read shape the app uses (ONE equality on deletedAt, see
    // the read-budget guard): the deleted row drops out of the list...
    const active = await getDocs(query(collection(db('writer'), 'products'), where('deletedAt', '==', null)));
    expect(active.docs.map((d) => d.id)).not.toContain('P-900');

    // ...while the record itself is still retrievable, which is what makes the
    // deletion reversible and auditable.
    expect((await getDoc(doc(db('writer'), 'products', 'P-900'))).exists()).toBe(true);
  });

  it('a LEGACY record with no deletedAt field is excluded by that query - the documented reason the filter is browser-side', async () => {
    // Written bypassing the rules, exactly as a pre-soft-delete row would be.
    await testEnv!.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'products', 'legacy-no-deletedat'), {
        code: 'P-LEGACY', name: 'Legacy row', categoryId: 'cat-1',
        unitPrice: 1, costPrice: 1, unit: 'pcs', isActive: true,
        createdAt: new Date(), updatedAt: new Date(), createdBy: 'seed',
      });
    });

    // A Firestore `== null` equality does NOT match a missing field, so this row
    // would silently vanish from the active list even though it is live. That is
    // precisely why `isSelectableReference` / `isNotSoftDeleted` treat a missing
    // field as NOT deleted and filter in the browser instead.
    const active = await getDocs(query(collection(db('writer'), 'products'), where('deletedAt', '==', null)));
    expect(active.docs.map((d) => d.id)).not.toContain('legacy-no-deletedat');

    // It is still readable by id, so the row is not lost.
    expect((await getDoc(doc(db('writer'), 'products', 'legacy-no-deletedat'))).exists()).toBe(true);
  });

  it('a reader cannot soft-delete, and the row keeps its live state', async () => {
    await assertSucceeds(setDoc(doc(db('writer'), 'products', 'P-900'), product(ACTORS.writer)));
    await assertFails(updateDoc(doc(db('reader'), 'products', 'P-900'), {
      deletedAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }));
    expect((await getDoc(doc(db('writer'), 'products', 'P-900'))).data()?.deletedAt ?? null).toBeNull();
  });

  it('references to a soft-deleted record are a SERVICE concern, and the service enforces it', async () => {
    // The database cannot correlate a product reference against its category, so
    // this is enforced by `MasterDataService.requireActiveReference` instead. The
    // service-level proof lives in MasterDataServices.test.ts; here we only record
    // that the rules do NOT pretend to enforce it.
    const rules = fs.readFileSync(path.resolve(__dirname, '../../..', 'firestore.rules'), 'utf8');
    const start = rules.indexOf('match /products/{productId}');
    expect(start).toBeGreaterThan(-1);
    const block = rules.slice(start, start + 700);
    expect(block).not.toContain('get(/databases/$(database)/documents/categories');
  });
});
